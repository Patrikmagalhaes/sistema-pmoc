import "server-only";
import { gravarArquivoGeradoNaTransacao } from "@/modules/arquivos";
import { can } from "@/modules/autorizacao";
import type { RequestContext } from "@/server/context";
import type { Database } from "@/server/db";
import type { EntradaPdfPmoc } from "@/server/pdf/pmoc";
import type { Armazenamento } from "@/server/storage";
import type { EstadoDaCelula } from "./domain/documento";
import type { SnapshotPmocV1 } from "./domain/snapshot";
import * as repo from "./repo";

/**
 * Ficha atualizada do PMOC (RF-16.2; FL-09 "ficha atualizada"; RN-131; DM-16; VP-8). ADM ou o próprio
 * cliente geram um PDF novo, sem assinatura, com o retrato da versão atual e o estado gravado de cada
 * ocorrência até agora (CA-16.1); o PMOC assinado não muda e não é reassinado. Cada ficha gerada fica
 * em `pmoc_ficha_export`. Falhou: nada é gravado (E-09.4).
 */

export interface FichaDeps {
  db: Database;
  armazenamento: Armazenamento;
  gerarPdf(e: EntradaPdfPmoc): Promise<Buffer>;
  /** `APP_VERSION` (INT-21). */
  versaoApp: string;
}

export class ErroFicha extends Error {
  constructor(
    readonly codigo: "NAO_ENCONTRADO" | "FALHOU",
    readonly status: number,
    mensagem: string,
  ) {
    super(mensagem);
  }
}

export const MENSAGEM_FICHA = {
  NAO_ENCONTRADO: "PMOC não encontrado.",
  FALHOU: "Não foi possível gerar a ficha. Tente novamente.",
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ESTADOS = new Set<EstadoDaCelula>(["NAO_PREVISTA", "PREVISTA", "PENDENTE", "OK", "NOK"]);

/** Gera a ficha e devolve o arquivo para download (`/api/arquivos/:id`). PMOC alheio ou em rascunho: 404. */
export async function gerarFichaAtualizada(
  ctx: RequestContext,
  pmocId: string,
  deps: FichaDeps,
): Promise<{ arquivoId: string }> {
  const naoEncontrado = () => new ErroFicha("NAO_ENCONTRADO", 404, MENSAGEM_FICHA.NAO_ENCONTRADO);
  // RF-16: ADM e o cliente; o técnico não vê o PMOC (RN-166).
  if (!ctx.userId || (ctx.role !== "ADM" && ctx.role !== "CLIENTE") || !UUID.test(pmocId)) {
    throw naoEncontrado();
  }
  const userId = ctx.userId;
  try {
    return await deps.db.withTransaction(ctx, async (tx) => {
      const p = await repo.pmocParaFicha(tx, pmocId);
      if (!p || !can(ctx, "pmoc.ler", { clientId: p.clienteId })) throw naoEncontrado();
      const snapshot = p.snapshot as SnapshotPmocV1;
      const estados = new Map(
        (await repo.estadosDasOcorrencias(tx, pmocId)).map((o) => [
          `${o.equipamentoId}|${o.atividadeId}|${o.mes}`,
          o.estado as EstadoDaCelula,
        ]),
      );
      const logoId = snapshot.empresa.logoArquivoId;
      const logo = logoId ? await repo.logoParaPdf(tx, logoId) : null;
      const logoBytes = logo ? await deps.armazenamento.ler(logo.chave) : null;
      const agora = new Date();
      const pdf = await deps.gerarPdf({
        snapshot,
        versao: p.versao,
        codigoVerificacao: null,
        urlVerificacao: null,
        geradoEm: agora,
        logo:
          logo && logoBytes
            ? { dados: logoBytes, formato: logo.mime === "image/png" ? "png" : "jpg" }
            : null,
        assinaturaRt: null,
        estadoDaCelula: (equipamento, atividade, mes) => {
          const e = estados.get(`${equipamento}|${atividade}|${mes}`);
          return e && ESTADOS.has(e) ? e : "NAO_PREVISTA";
        },
      });
      const arquivo = await gravarArquivoGeradoNaTransacao(
        tx,
        { tipo: "FICHA_ATUALIZADA_PDF", clienteId: p.clienteId, bytes: pdf },
        deps.armazenamento,
        agora,
      );
      await repo.registrarFicha(tx, {
        pmocId,
        ate: agora,
        arquivoId: arquivo.id,
        versaoApp: deps.versaoApp,
        userId,
      });
      return { arquivoId: arquivo.id };
    });
  } catch (e) {
    if (e instanceof ErroFicha) throw e;
    throw new ErroFicha("FALHOU", 500, MENSAGEM_FICHA.FALHOU);
  }
}

export interface EquipamentoDaFicha {
  id: string;
  tag: string;
  tipo: string;
  atividades: { id: string; titulo: string; estados: Record<number, EstadoDaCelula> }[];
}

/**
 * Aba "Ficha histórico" da TL-120 (RF-16.1; RN-150; 04 TL-120): grade por equipamento com o estado
 * gravado de cada ocorrência. Só ADM; PMOC sem emissão: lista vazia.
 */
export async function fichaDoPmoc(
  ctx: RequestContext,
  pmocId: string,
  deps: { db: Database },
): Promise<EquipamentoDaFicha[] | null> {
  if (ctx.role !== "ADM" || !UUID.test(pmocId)) return null;
  const linhas = await deps.db.withTransaction(ctx, (tx) => repo.fichaHistorico(tx, pmocId));
  const porEquipamento = new Map<string, EquipamentoDaFicha>();
  for (const l of linhas) {
    let e = porEquipamento.get(l.equipamentoId);
    if (!e) {
      e = { id: l.equipamentoId, tag: l.tag, tipo: l.tipo, atividades: [] };
      porEquipamento.set(l.equipamentoId, e);
    }
    let a = e.atividades.find((x) => x.id === l.atividadeId);
    if (!a) {
      a = { id: l.atividadeId, titulo: l.titulo, estados: {} };
      e.atividades.push(a);
    }
    if (ESTADOS.has(l.estado as EstadoDaCelula)) a.estados[l.mes] = l.estado as EstadoDaCelula;
  }
  return [...porEquipamento.values()];
}
