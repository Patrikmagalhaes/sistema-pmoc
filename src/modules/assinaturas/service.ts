import "server-only";
import { createHash } from "node:crypto";
import { gravarArquivoGeradoNaTransacao, lerArquivoNaTransacao } from "@/modules/arquivos";
import { can } from "@/modules/autorizacao";
import { codigoImpresso } from "@/modules/pmoc";
import type { RequestContext } from "@/server/context";
import type { Database } from "@/server/db";
import type { EvidenciasDaAssinatura } from "@/server/pdf/evidencias";
import type { Armazenamento } from "@/server/storage";
import * as repo from "./repo";
import { assinarDocumentoSchema } from "./schemas";

/**
 * Assinatura eletrônica simples do cliente (RF-14, RF-26; FL-17; RN-122 a RN-125, RN-133; ADR-08).
 * Tudo numa transação (E-17.6: falhou, nada fica gravado): grava `document_signature` com as
 * evidências, gera o PDF final (o aceito + a página de evidências, por update incremental, decisão do
 * usuário de 02/12/2026), passa a versão a `ASSINADO_CLIENTE` e, no PMOC, o `pmoc` também (VP-5); no
 * relatório, notifica os ADMs e o técnico executor (RN-105). O banco confere de novo quem assina, o
 * estado e o hash (migração 0022).
 */

export interface AssinaturasDeps {
  db: Database;
  armazenamento?: Armazenamento;
  /** PDF final: o aceito + a página de evidências (`src/server/pdf/evidencias`). */
  gerarPdfFinal?: (aceito: Buffer, e: EvidenciasDaAssinatura) => Promise<Buffer>;
}

/** Evidências que vêm da requisição, não da tela (RN-125; o IP vem do `ctx`). */
export interface DadosDaRequisicao {
  userAgent: string | null;
}

export type CodigoErroAssinatura =
  | "SEM_PERMISSAO"
  | "NAO_ENCONTRADO"
  | "JA_ASSINADO"
  | "RETIRADO"
  | "DOCUMENTO_ATUALIZADO"
  | "NAO_VIGENTE"
  | "SEM_ACEITE"
  | "FALHOU"
  | "DADOS_INVALIDOS";

export class ErroAssinatura extends Error {
  constructor(
    readonly codigo: CodigoErroAssinatura,
    readonly status: number,
    mensagem: string,
  ) {
    super(mensagem);
  }
}

/** Textos do FL-17 (E-17.1 a E-17.6). */
export const MENSAGEM_ASSINATURA = {
  SEM_PERMISSAO: "Só o usuário do cliente assina; o administrador nunca assina pelo cliente.",
  NAO_ENCONTRADO: "Documento não encontrado.",
  JA_ASSINADO: (nome: string, quando: string) =>
    `Este documento já foi assinado por ${nome} em ${quando}.`,
  RETIRADO: "Este relatório foi retirado para correção e não está mais disponível para assinatura.",
  DOCUMENTO_ATUALIZADO: "O documento foi atualizado. Leia a nova versão antes de assinar.",
  NAO_VIGENTE: "Este PMOC não está mais vigente.",
  SEM_ACEITE: "Marque “Li o documento e concordo” para assinar.",
  FALHOU: "A assinatura não foi registrada. Tente novamente.",
  DADOS_INVALIDOS: "Confira os dados enviados.",
} as const;

/** Fuso das evidências (03 `signer_timezone`, `DEFAULT 'America/Sao_Paulo'`). */
export const FUSO_DA_ASSINATURA = "America/Sao_Paulo";
/** O user-agent [A VALIDAR] é guardado até este tamanho. */
export const USER_AGENT_MAX = 512;

const erro = (codigo: CodigoErroAssinatura, status: number, mensagem: string) =>
  new ErroAssinatura(codigo, status, mensagem);
const naoEncontrado = () => erro("NAO_ENCONTRADO", 404, MENSAGEM_ASSINATURA.NAO_ENCONTRADO);
const atualizado = () =>
  erro("DOCUMENTO_ATUALIZADO", 409, MENSAGEM_ASSINATURA.DOCUMENTO_ATUALIZADO);

const dataHora = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: FUSO_DA_ASSINATURA,
});
const jaAssinado = (a: { nome: string; assinadoEm: Date }) =>
  erro("JA_ASSINADO", 409, MENSAGEM_ASSINATURA.JA_ASSINADO(a.nome, dataHora.format(a.assinadoEm)));

const dataBr = (iso: string | null) => {
  if (!iso) return "—";
  const [a, m, d] = iso.split("-");
  return `${d}/${m}/${a}`;
};

/** Texto do aceite vigente, para o TL-307 (RN-123; P5 [A VALIDAR]). */
export async function aceiteParaAssinar(
  ctx: RequestContext,
  deps: AssinaturasDeps,
): Promise<{ texto: string; versao: string }> {
  if (ctx.role !== "CLIENTE") throw erro("SEM_PERMISSAO", 403, MENSAGEM_ASSINATURA.SEM_PERMISSAO);
  const a = await deps.db.withTransaction(ctx, (tx) => repo.aceiteVigente(tx));
  if (!a) throw new Error("texto ACEITE_ASSINATURA ausente (migração 0022)");
  return a;
}

/** Linhas que identificam o documento na página de evidências. */
function identificacao(d: repo.DocumentoParaAssinar, tipo: repo.TipoDeDocumento) {
  const local = { rotulo: "Local", valor: `${d.localNome} (${d.localCodigo})` };
  const versao = { rotulo: "Versão", valor: `v${d.numero}` };
  return tipo === "PMOC"
    ? [local, { rotulo: "Vigência", valor: `${dataBr(d.inicio)} a ${dataBr(d.fim)}` }, versao]
    : [local, { rotulo: "Data da visita", valor: dataBr(d.dataDaVisita) }, versao];
}

/**
 * FL-17 passo 5. Devolve quem assinou e quando (passo 7). Erros: E-17.1 (`JA_ASSINADO`), E-17.2
 * (`RETIRADO`), E-17.3 (`DOCUMENTO_ATUALIZADO`), E-17.4 (`NAO_VIGENTE`), E-17.5 (`SEM_ACEITE`), E-17.6
 * (`FALHOU`); documento de outro cliente ou inexistente: 404 (RN-162).
 */
export async function assinarDocumento(
  ctx: RequestContext,
  entrada: unknown,
  requisicao: DadosDaRequisicao,
  deps: AssinaturasDeps,
): Promise<{ nome: string; assinadoEm: string }> {
  // RN-122 / RN-133: só CLIENTE; o ADM e o técnico nunca assinam, antes de qualquer leitura (MOD-04).
  if (ctx.role !== "CLIENTE" || !ctx.userId || !ctx.clientId) {
    throw erro("SEM_PERMISSAO", 403, MENSAGEM_ASSINATURA.SEM_PERMISSAO);
  }
  const bruto = entrada as { aceite?: unknown } | null;
  if (bruto && typeof bruto === "object" && bruto.aceite !== true) {
    throw erro("SEM_ACEITE", 422, MENSAGEM_ASSINATURA.SEM_ACEITE);
  }
  const p = assinarDocumentoSchema.safeParse(entrada);
  if (!p.success) throw erro("DADOS_INVALIDOS", 422, MENSAGEM_ASSINATURA.DADOS_INVALIDOS);
  const e = p.data;
  const { armazenamento, gerarPdfFinal } = deps;
  if (!armazenamento || !gerarPdfFinal) throw new Error("assinatura sem armazenamento ou gerador");
  const ip = ctx.ipAddress;
  // RN-125: o IP é evidência obrigatória (03 `ip_address NOT NULL`).
  if (!ip) throw erro("FALHOU", 500, MENSAGEM_ASSINATURA.FALHOU);
  const userId = ctx.userId;
  const userAgent = requisicao.userAgent?.slice(0, USER_AGENT_MAX) || null;
  const acao = e.tipo === "PMOC" ? "pmoc.assinar" : "relatorio.assinar";

  try {
    return await deps.db.withTransaction(ctx, async (tx) => {
      const d = await repo.documento(tx, e.tipo, e.versaoId);
      if (!d || !can(ctx, acao, { clientId: d.clienteId })) throw naoEncontrado();
      // RN-163 / RN-147: o cliente só vê versão enviada ou emitida.
      if (!d.pdfArquivoId || !d.pdfSha256 || !d.codigo) {
        throw e.tipo === "RELATORIO"
          ? erro("RETIRADO", 409, MENSAGEM_ASSINATURA.RETIRADO)
          : naoEncontrado();
      }
      if (d.estado === "ASSINADO_CLIENTE") {
        const a = await repo.assinaturaDaVersao(tx, e.tipo, d.versaoId);
        if (a) throw jaAssinado(a);
      }
      if (e.tipo === "RELATORIO" && d.estado === "RASCUNHO") {
        throw erro("RETIRADO", 409, MENSAGEM_ASSINATURA.RETIRADO);
      }
      if (e.tipo === "PMOC" && d.estadoDoPmoc === "HISTORICO") {
        throw erro("NAO_VIGENTE", 409, MENSAGEM_ASSINATURA.NAO_VIGENTE);
      }
      if (d.estado !== "AGUARDANDO_ASSINATURA" || !d.atual || d.pdfSha256 !== e.sha256) {
        throw atualizado();
      }
      const aceite = await repo.aceiteVigente(tx);
      if (!aceite) throw new Error("texto ACEITE_ASSINATURA ausente (migração 0022)");
      if (aceite.versao !== e.versaoDoAceite) throw atualizado();
      const pessoa = await repo.assinante(tx, userId);
      // RN-122: só usuário `ATIVO` assina.
      if (!pessoa?.ativo) throw erro("SEM_PERMISSAO", 403, MENSAGEM_ASSINATURA.SEM_PERMISSAO);

      const assinadoEm = await repo.agora(tx);
      const assinaturaId = await repo.inserirAssinatura(tx, {
        tipo: e.tipo,
        versaoId: d.versaoId,
        userId,
        clienteId: d.clienteId,
        nome: pessoa.nome,
        email: pessoa.email,
        assinadoEm,
        fuso: FUSO_DA_ASSINATURA,
        ip,
        userAgent,
        sha256: d.pdfSha256,
        aceite: aceite.texto,
        versaoDoAceite: aceite.versao,
      });

      // O PDF exibido e aceito; o hash precisa conferir com o gravado na versão (INT-12 a).
      const aceito = await lerArquivoNaTransacao(tx, d.pdfArquivoId, armazenamento);
      if (!aceito) throw new Error("PDF da versão não encontrado no armazenamento");
      if (createHash("sha256").update(aceito.bytes).digest("hex") !== d.pdfSha256) {
        throw new Error("PDF da versão não confere com o pdf_sha256 gravado");
      }
      const final = await gerarPdfFinal(aceito.bytes, {
        tipoDoDocumento: e.tipo === "PMOC" ? "PMOC" : "Relatório da visita",
        identificacao: identificacao(d, e.tipo),
        codigoVerificacao: codigoImpresso(d.codigo),
        assinante: { nome: pessoa.nome, email: pessoa.email },
        assinadoEm,
        fuso: FUSO_DA_ASSINATURA,
        ip,
        userAgent,
        sha256Aceito: d.pdfSha256,
        aceite,
      });
      const arquivo = await gravarArquivoGeradoNaTransacao(
        tx,
        {
          tipo: e.tipo === "PMOC" ? "PMOC_PDF_ASSINADO_CLIENTE" : "RELATORIO_PDF_ASSINADO_CLIENTE",
          clienteId: d.clienteId,
          bytes: final,
        },
        armazenamento,
        assinadoEm,
      );
      const marcada = await repo.marcarVersaoAssinada(tx, {
        tipo: e.tipo,
        versaoId: d.versaoId,
        userId,
        arquivoId: arquivo.id,
        sha256: arquivo.sha256,
      });
      if (!marcada) throw atualizado();
      if (e.tipo === "PMOC") {
        if (!(await repo.marcarPmocAssinado(tx, d.documentoId, userId))) throw atualizado();
      } else {
        await repo.notificarRelatorioAssinado(tx, {
          assinaturaId,
          visitaId: d.visitaId as string,
          localNome: d.localNome,
          dataDaVisita: d.dataDaVisita as string,
          nome: pessoa.nome,
        });
      }
      return { nome: pessoa.nome, assinadoEm: assinadoEm.toISOString() };
    });
  } catch (x) {
    if (x instanceof ErroAssinatura) throw x;
    // Outro usuário assinou entre a leitura e a gravação: o UNIQUE parcial ou o trigger recusam
    // (E-17.1). Relê fora da transação desfeita para dizer quem assinou.
    const a = await deps.db
      .withTransaction(ctx, (tx) => repo.assinaturaDaVersao(tx, e.tipo, e.versaoId))
      .catch(() => null);
    if (a) throw jaAssinado(a);
    throw erro("FALHOU", 500, MENSAGEM_ASSINATURA.FALHOU);
  }
}
