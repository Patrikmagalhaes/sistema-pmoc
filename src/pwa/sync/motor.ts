/**
 * Motor de sincronização do aparelho (05 §6.4; ADR-06; código próprio, 05 §6.3). Uma rodada:
 * 1. envia a fila em ordem `seq` (lotes do `push`; comprovante em lote próprio; foto por
 *    `photos/upload-url` + PUT + `photos/confirm`, uma por vez);
 * 2. baixa a agenda (`pull` pelo cursor, ou `bootstrap`) e aplica no aparelho.
 * Falha de rede ou do servidor: nova tentativa com espera crescente até 5 min. Sessão expirada (401):
 * a fila fica guardada até o login (05 §6.8). Nunca apaga o que o servidor não confirmou (OF-05).
 */
import type { ResultadoDaOperacao } from "@/modules/execucao";
import { type BancoLocal, gravarMeta, type ItemDaFila, lerMeta } from "../db";
import { type ApiDoAparelho, ErroDaApi, type FalhaDaApi } from "./api";
import { aplicarAgenda } from "./aplicar";
import { CONFIG_SYNC, esperaDepoisDe } from "./config";
import { proximosParaEnviar, resumoDaFila } from "./fila";
import { codigoDeSync, relatarFalhaDeSync } from "./observabilidade";

export type FalhaDaSincronizacao = FalhaDaApi["tipo"];

export interface EstadoDaSincronizacao {
  emAndamento: boolean;
  /** Última falha (`null` = a última rodada terminou bem). */
  falha: FalhaDaSincronizacao | null;
  /** Mensagem do servidor, quando houver (aparelho de outro usuário, recusa). */
  mensagem: string | null;
  falhasSeguidas: number;
  /** Hora (ms) da próxima tentativa automática depois de falha de rede ou do servidor. */
  proximaTentativaEm: number | null;
}

export interface SincronizadorDeps {
  db: BancoLocal;
  api: ApiDoAparelho;
  agora?: () => Date;
  /** Uma rodada por vez, também entre abas (Web Locks; sem suporte, só nesta aba). */
  travar?: <T>(fn: () => Promise<T>) => Promise<T>;
  /** 06 OBS-23: aviso da falha ao Sentry (padrão) só com o código; testes trocam. */
  relatar?: (codigo: string, tipo: string) => void;
  /** Aparelho com conexão? (OBS-22: falha de rede offline não é relatada). Padrão: `navigator.onLine`. */
  online?: () => boolean;
}

const ESTADO_INICIAL: EstadoDaSincronizacao = {
  emAndamento: false,
  falha: null,
  mensagem: null,
  falhasSeguidas: 0,
  proximaTentativaEm: null,
};

const travarComWebLocks = <T>(fn: () => Promise<T>): Promise<T> => {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  return locks ? locks.request("pmoc-sincronizacao", fn) : fn();
};

/** Corpo de uma operação como o servidor recebe (`operacaoSchema`, `fotoSchema`). */
function paraEnvio(i: ItemDaFila, extra: Record<string, unknown> = {}) {
  return {
    chave: i.chave,
    visitaId: i.visitaId,
    baseRowVersion: i.baseRowVersion,
    agendaVista: i.agendaVista,
    horaAparelho: i.horaAparelho,
    operacao: i.operacao,
    dados: { ...i.dados, ...extra },
  };
}

export function criarSincronizador(deps: SincronizadorDeps) {
  const { db, api } = deps;
  const agora = deps.agora ?? (() => new Date());
  const travar = deps.travar ?? travarComWebLocks;
  const relatar = deps.relatar ?? relatarFalhaDeSync;
  const online =
    deps.online ?? (() => (typeof navigator === "undefined" ? true : navigator.onLine));

  let estado = ESTADO_INICIAL;
  const ouvintes = new Set<() => void>();
  let atual: Promise<void> | null = null;
  let deNovo = false;
  let completo = false;

  function mudar(p: Partial<EstadoDaSincronizacao>) {
    estado = { ...estado, ...p };
    for (const f of ouvintes) f();
  }

  // ------------------------------------------------------------------ envio da fila

  /** Marca como `ENVIANDO` relendo cada item: o corpo enviado é o que está gravado agora. */
  async function marcarEnviando(seqs: number[]): Promise<ItemDaFila[]> {
    return db.transaction("rw", db.outbox, async () => {
      const itens = (await db.outbox.bulkGet(seqs)).filter(
        (i): i is ItemDaFila => i?.estado === "PENDENTE",
      );
      for (const i of itens) {
        i.estado = "ENVIANDO";
        i.tentativas += 1;
      }
      await db.outbox.bulkPut(itens);
      return itens;
    });
  }

  async function voltarParaPendente(itens: ItemDaFila[]): Promise<void> {
    await db.transaction("rw", db.outbox, async () => {
      for (const i of itens) {
        const atual = await db.outbox.get(i.seq as number);
        if (atual?.estado === "ENVIANDO")
          await db.outbox.update(i.seq as number, { estado: "PENDENTE" });
      }
    });
  }

  /** Resultado de uma operação no aparelho. `false` = a fila desta visita espera a próxima rodada. */
  async function aplicarResultado(
    i: ItemDaFila,
    r: ResultadoDaOperacao | undefined,
  ): Promise<boolean> {
    const seq = i.seq as number;
    if (!r || r.status === "adiada") {
      await db.outbox.update(seq, { estado: "PENDENTE" });
      return false;
    }
    if (r.status === "ok") {
      await db.outbox.delete(seq);
      if (r.rowVersion !== null) {
        if (i.operacao === "occurrence_record.upsert") {
          await db.records.update(i.alvoId, { rowVersion: r.rowVersion });
        } else if (i.operacao === "visit_equipment_note.upsert") {
          await db.notes.update(i.alvoId, { rowVersion: r.rowVersion });
        }
      }
      if (i.operacao === "visit_receipt.create") {
        // 05 §6.9 (OF-05): imagem e conteúdo saíram com o item da fila; do comprovante fica só a
        // marca de enviado (TL-204 "Comprovante enviado em {data}"), sem o nome do responsável.
        await db.receipts.update(i.alvoId, {
          estado: "ENVIADO",
          enviadoEm: agora().toISOString(),
          responsavel: "",
        });
      }
      if (i.operacao === "photo.create") {
        // OF-05: o arquivo sai na mesma transação em que a foto vira enviada (S-06).
        await db.photos.update(i.alvoId, { envio: "ENVIADA" });
        await db.photoFiles.delete(i.alvoId);
      }
      return true;
    }
    if (r.status === "conflito") {
      // Guardada pelo servidor para o escritório conferir (02 §11.2; TL-207 "Erro definitivo").
      await db.outbox.update(seq, { estado: "CONFLITO", codigo: r.motivo, mensagem: r.mensagem });
      return true;
    }
    // Erro definitivo (05 §6.4), com as exceções que se resolvem no aparelho.
    switch (r.codigo) {
      case "FOTO_NAO_RECEBIDA":
      case "FOTO_DIVERGENTE":
        // "Ela será enviada de novo": outra URL de envio na próxima rodada.
        await db.outbox.update(seq, { estado: "PENDENTE", codigo: r.codigo, mensagem: r.mensagem });
        return false;
      case "COMPROVANTE_INVALIDO":
        // TL-206: "Colete de novo." O comprovante local fica marcado e sai da fila.
        await db.outbox.delete(seq);
        await db.receipts.update(i.alvoId, { estado: "INVALIDO" });
        return true;
      case "COMPROVANTE_JA_ENVIADO":
        // A visita já tem comprovante no servidor; o local não vale mais.
        await db.outbox.delete(seq);
        await db.receipts.delete(i.alvoId);
        return true;
      default:
        await db.outbox.update(seq, { estado: "ERRO", codigo: r.codigo, mensagem: r.mensagem });
        return true;
    }
  }

  const TABELAS_DO_RESULTADO = () => [
    db.outbox,
    db.records,
    db.notes,
    db.receipts,
    db.photos,
    db.photoFiles,
  ];

  async function enviarLote(lote: ItemDaFila[]): Promise<Set<string>> {
    const itens = await marcarEnviando(lote.map((i) => i.seq as number));
    const adiadas = new Set<string>();
    if (itens.length === 0) return adiadas;
    const resumo = await resumoDaFila(db);
    let resposta: Awaited<ReturnType<ApiDoAparelho["enviar"]>>;
    try {
      resposta = await api.enviar({ ...resumo, operacoes: itens.map((i) => paraEnvio(i)) });
    } catch (e) {
      await voltarParaPendente(itens);
      throw e;
    }
    const porChave = new Map(resposta.resultados.map((r) => [r.chave, r]));
    await db.transaction("rw", TABELAS_DO_RESULTADO(), async () => {
      for (const i of itens) {
        if (!(await aplicarResultado(i, porChave.get(i.chave)))) adiadas.add(i.visitaId);
      }
    });
    return adiadas;
  }

  /** Foto: URL de envio, PUT do arquivo e confirmação (05 §6.4). `false` = tentar na próxima rodada. */
  async function enviarFoto(item: ItemDaFila): Promise<boolean> {
    const [i] = await marcarEnviando([item.seq as number]);
    if (i?.operacao !== "photo.create") return true;
    const foto = await db.photos.get(i.alvoId);
    const arquivo = await db.photoFiles.get(i.alvoId);
    if (!foto?.tipo || !foto.sha256 || !foto.bytes || !arquivo) {
      await db.outbox.update(i.seq as number, {
        estado: "ERRO",
        codigo: "FOTO_AUSENTE",
        mensagem: "A foto não está mais no aparelho.",
      });
      return true;
    }
    let resultado: ResultadoDaOperacao;
    try {
      const preparo = await api.prepararFoto({
        visitaId: i.visitaId,
        fotoId: foto.id,
        equipamentoId: foto.equipamentoId,
        tipo: foto.tipo,
        tamanho: foto.bytes,
        sha256: foto.sha256,
      });
      if ("jaConfirmada" in preparo) {
        resultado = {
          chave: i.chave,
          status: "ok",
          rowVersion: null,
          revisao: null,
          duplicada: true,
        };
      } else {
        const envio = await api.enviarArquivo(preparo.url, arquivo.blob);
        if (envio === "REFAZER") {
          await voltarParaPendente([i]);
          return false;
        }
        resultado = await api.confirmarFoto(paraEnvio(i, { comprovante: preparo.comprovante }));
      }
    } catch (e) {
      if (e instanceof ErroDaApi && e.falha.tipo === "RECUSADA") {
        // Recusa definitiva da foto (404 visita ou equipamento; 422 tipo, tamanho ou limite).
        const f = e.falha;
        await db.outbox.update(i.seq as number, {
          estado: "ERRO",
          codigo: f.codigo,
          mensagem: f.mensagem,
        });
        return true;
      }
      await voltarParaPendente([i]);
      throw e;
    }
    return db.transaction("rw", TABELAS_DO_RESULTADO(), () => aplicarResultado(i, resultado));
  }

  async function enviarFila(): Promise<void> {
    // Rodada anterior interrompida (app fechado no meio): volta a pendente, com as tentativas.
    await db.outbox.where("estado").equals("ENVIANDO").modify({ estado: "PENDENTE" });
    const paradas = new Set<string>(); // visitas que esperam a próxima rodada
    const tentados = new Set<number>();
    for (;;) {
      const fila = (await proximosParaEnviar(db)).filter(
        (i) => !paradas.has(i.visitaId) && !tentados.has(i.seq as number),
      );
      const primeiro = fila[0];
      if (!primeiro) return;
      if (primeiro.operacao === "photo.create") {
        tentados.add(primeiro.seq as number);
        if (!(await enviarFoto(primeiro))) paradas.add(primeiro.visitaId);
        continue;
      }
      const lote: ItemDaFila[] = [];
      if (primeiro.operacao === "visit_receipt.create") {
        lote.push(primeiro); // lote próprio: a assinatura vai em base64 (05 §6.4)
      } else {
        for (const i of fila) {
          if (i.operacao === "photo.create" || i.operacao === "visit_receipt.create") break;
          if (lote.length === CONFIG_SYNC.operacoesPorLote) break;
          lote.push(i);
        }
      }
      for (const i of lote) tentados.add(i.seq as number);
      for (const v of await enviarLote(lote)) paradas.add(v);
    }
  }

  // ------------------------------------------------------------------ download

  async function baixar(): Promise<void> {
    const maisDias = (await lerMeta<number>(db, "maisDias")) ?? 0;
    const cursor = completo ? null : ((await lerMeta<string>(db, "cursor")) ?? null);
    const agenda = await api.baixar({ cursor, maisDias });
    const r = await aplicarAgenda(db, agenda, agora());
    if (cursor !== null && r.faltando.length > 0) {
      // Visita que entrou na janela sem mudar (o dia virou): o `pull` não a traz.
      await aplicarAgenda(db, await api.baixar({ cursor: null, maisDias }), agora());
    }
    completo = false;
  }

  // ------------------------------------------------------------------ rodada

  async function rodar(): Promise<void> {
    mudar({ emAndamento: true });
    try {
      await enviarFila();
      await baixar();
      const fim = agora();
      await gravarMeta(db, "ultimaSincronizacao", fim.toISOString());
      const permissao = new Date(fim.getTime() + CONFIG_SYNC.permissaoOfflineDias * 86_400_000);
      await gravarMeta(db, "permissaoOfflineAte", permissao.toISOString());
      mudar({ falha: null, mensagem: null, falhasSeguidas: 0, proximaTentativaEm: null });
    } catch (e) {
      const falha: FalhaDaApi = e instanceof ErroDaApi ? e.falha : { tipo: "REDE" };
      if (!(e instanceof ErroDaApi)) console.error("Sincronização interrompida", e);
      const codigo = codigoDeSync(e instanceof ErroDaApi ? e.falha : null, online());
      if (codigo) relatar(codigo, falha.tipo);
      const transitoria =
        falha.tipo === "REDE" || falha.tipo === "SERVIDOR" || falha.tipo === "RECUSADA";
      const falhas = estado.falhasSeguidas + 1;
      mudar({
        falha: falha.tipo,
        mensagem: "mensagem" in falha ? falha.mensagem : null,
        falhasSeguidas: falhas,
        proximaTentativaEm: transitoria ? agora().getTime() + esperaDepoisDe(falhas) : null,
      });
    } finally {
      mudar({ emAndamento: false });
    }
  }

  return {
    estado: () => estado,
    ouvir(f: () => void): () => void {
      ouvintes.add(f);
      return () => ouvintes.delete(f);
    },

    /** Uma rodada (05 §6.4). Chamada durante outra: repete ao terminar. `completo` = `bootstrap`. */
    sincronizar(o: { completo?: boolean } = {}): Promise<void> {
      if (o.completo) completo = true;
      if (atual) {
        deNovo = true;
        return atual;
      }
      atual = (async () => {
        try {
          do {
            deNovo = false;
            await travar(rodar);
          } while (deNovo);
        } finally {
          atual = null;
        }
      })();
      return atual;
    },

    /** TL-207 "Baixar mais 7 dias" (05 §6.7): amplia a janela e baixa tudo de novo. */
    async baixarMaisDias(): Promise<void> {
      const atuais = (await lerMeta<number>(db, "maisDias")) ?? 0;
      const novos = Math.min(CONFIG_SYNC.maisDiasMax, atuais + CONFIG_SYNC.maisDiasPorPedido);
      await gravarMeta(db, "maisDias", novos);
      await this.sincronizar({ completo: true });
    },
  };
}

export type Sincronizador = ReturnType<typeof criarSincronizador>;
