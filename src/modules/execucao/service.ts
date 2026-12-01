import "server-only";
import { createHash } from "node:crypto";
import { ASSINATURA_BYTES_MAX, textoDoComprovante } from "@/lib/comprovante";
import {
  aRegistrar,
  type FaltantesDaAtividade,
  FOTO,
  faltantesDaVisita,
  MENSAGEM_FOTO,
  problemaNaFoto,
  problemaNoRascunho,
} from "@/lib/execucao";
import { descreverDispositivo } from "@/lib/formato";
import { hojeEmSaoPaulo } from "@/lib/hoje";
import { jsonCanonico } from "@/lib/json-canonico";
import { type FiltrosDoPainel, type GrupoDoPainel, LINHAS_POR_GRUPO } from "@/lib/painel";
import {
  type ArquivosDeps,
  confirmarEnvioAutorizadoNaTransacao,
  ErroArquivos,
  gravarArquivoGeradoNaTransacao,
  type PreparoEnvio,
  pngBemFormado,
  prepararEnvioAutorizado,
} from "@/modules/arquivos";
import { can } from "@/modules/autorizacao";
import { criarRascunhoNaTransacao } from "@/modules/relatorios";
import type { RequestContext } from "@/server/context";
import type { Database, Tx } from "@/server/db";
import { restricaoViolada } from "@/server/db/errors";
import type { EntradaPdfComprovante } from "@/server/pdf/comprovante";
import { janelaDeDatas, SINCRONIZACAO } from "./domain/janela";
import {
  type Decisao,
  type EntradaDoConflito,
  type MotivoAplicado,
  type MotivoNaoAplicado,
  resolverConflito,
} from "./domain/resolveConflict";
import * as repo from "./repo";
import {
  finalizarSchema,
  fotoSchema,
  type OperacaoRecebida,
  operacaoSchema,
  prepararFotoSchema,
  pushSchema,
  resolverRevisaoSchema,
} from "./schemas";

/**
 * Sincronização do PWA do técnico (05 §6.4; RF-22; AF-03). Só o perfil `TECNICO` usa estas
 * funções. Quem pode gravar em cada visita: o técnico atual ou um técnico anterior dela (histórico
 * de agenda, RN-070); o que é aplicado decide `resolverConflito` (02 §11.2, inclui RN-164). Visita
 * que nunca foi do técnico: 404 (RN-162).
 */

export interface ExecucaoDeps {
  db: Database;
  /** Fotos (05 §6.4 `photos/*`) e comprovante (`visit_receipt.create`). */
  arquivos?: ArquivosDeps;
  /** PDF do comprovante, gerado ao receber (05 §6.9; RN-188). */
  gerarPdfComprovante?: (e: EntradaPdfComprovante) => Promise<Buffer>;
}

export interface Cabecalhos {
  aparelhoId: string;
  versao: string;
  userAgent: string | null;
}

export type CodigoErroExecucao =
  | "SEM_PERMISSAO"
  | "APARELHO_DE_OUTRO_USUARIO"
  | "DADOS_INVALIDOS"
  | "NAO_ENCONTRADA"
  | "FOTO_RECUSADA"
  | "VISITA_JA_REGISTRADA"
  | "VISITA_CANCELADA"
  | "VISITA_NAO_INICIADA"
  | "FALTANTES"
  /** UF-07: item do painel já mudou (TL-100 "Marcar como resolvido"). */
  | "ALTERADO_POR_OUTRO";

export class ErroExecucao extends Error {
  constructor(
    readonly codigo: CodigoErroExecucao,
    readonly status: number,
    mensagem: string,
    /** E-11.13: o que falta, para o TL-204 apontar cada item. */
    readonly faltantes?: FaltantesDaAtividade[],
    /** UF-02: erro por campo do TL-132 (`dataDeExecucao`, `registros.{ocorrenciaId}.observacao`, ...). */
    readonly campos?: Record<string, string>,
  ) {
    super(mensagem);
  }
}

/** Códigos de erro de uma operação: definitivos, param a fila da visita no aparelho (05 §6.4). */
export type CodigoErroDaOperacao =
  | "DADOS_INVALIDOS"
  | "NAO_ENCONTRADA"
  | "CHAVE_REUTILIZADA"
  | "VISITA_NAO_INICIADA"
  | "OBSERVACAO_VAZIA"
  | "LIMITE_DE_FOTOS"
  | "FOTO_NAO_RECEBIDA"
  | "FOTO_DIVERGENTE"
  | "COMPROVANTE_INVALIDO"
  | "COMPROVANTE_JA_ENVIADO";

/** Textos mostrados no app (E-11.2, E-11.14, CF-08; os demais são da UI). */
export const MENSAGEM_SYNC: Record<CodigoErroDaOperacao | MotivoNaoAplicado, string> = {
  DADOS_INVALIDOS: "Dados inválidos. Confira e tente de novo.",
  NAO_ENCONTRADA: "Esta visita não está mais com você.",
  CHAVE_REUTILIZADA: "Envio repetido com conteúdo diferente. Fale com o escritório.",
  VISITA_NAO_INICIADA: "Inicie a visita antes de registrar.",
  OBSERVACAO_VAZIA: "A observação já enviada não pode ficar vazia.",
  LIMITE_DE_FOTOS: MENSAGEM_FOTO.LIMITE,
  FOTO_NAO_RECEBIDA: "A foto não chegou ao servidor. Ela será enviada de novo.",
  FOTO_DIVERGENTE: "A foto chegou diferente do aparelho. Ela será enviada de novo.",
  COMPROVANTE_INVALIDO: "Não foi possível enviar o comprovante. Colete de novo.", // TL-206
  COMPROVANTE_JA_ENVIADO: "Esta visita já tem um comprovante enviado.",
  VISITA_JA_REGISTRADA: "Esta visita já foi registrada pelo escritório.",
  VISITA_CANCELADA: "Esta visita foi cancelada pelo escritório.",
  VISITA_REATRIBUIDA: "Esta visita não está mais com você.",
  OCORRENCIA_JA_RESOLVIDA: "Esta atividade já foi resolvida pelo escritório.",
};

const MENSAGEM_APARELHO =
  "Este aparelho está ligado a outro usuário. Limpe os dados do app neste aparelho e entre de novo.";

function exigirTecnico(ctx: RequestContext): string {
  if (ctx.role !== "TECNICO" || ctx.userId === null) {
    throw new ErroExecucao("SEM_PERMISSAO", 403, "Só o técnico usa a sincronização.");
  }
  return ctx.userId;
}

/** 03 §2.11 `device`: registra ou atualiza o aparelho; o mesmo `id` com outro usuário é 409. */
async function registrarAparelhoNaTransacao(
  tx: Tx,
  tecnicoId: string,
  cab: Cabecalhos,
): Promise<void> {
  const ok = await repo.registrarAparelho(tx, {
    id: cab.aparelhoId,
    userId: tecnicoId,
    versao: cab.versao,
    descricao: cab.userAgent ? descreverDispositivo(cab.userAgent) : null,
  });
  if (!ok) throw new ErroExecucao("APARELHO_DE_OUTRO_USUARIO", 409, MENSAGEM_APARELHO);
}

// ---------------------------------------------------------------- bootstrap e pull

export interface AgendaDoAparelho {
  /** Passar no próximo `pull`. */
  cursor: string;
  /** Todas as visitas da janela: o aparelho remove as que não estão aqui (depois de enviar tudo). */
  ids: string[];
  /** Só as que mudaram desde o cursor (todas, sem cursor). */
  visitas: repo.VisitaDoAparelho[];
  /** Termo do comprovante vigente (TL-206). */
  termo: { versao: number; texto: string } | null;
}

/**
 * `GET bootstrap` (sem cursor) e `GET pull?cursor=` (05 §6.4): janela de trabalho do técnico
 * (05 §6.7) e o que mudou desde o cursor.
 */
export async function baixarAgenda(
  ctx: RequestContext,
  cab: Cabecalhos,
  e: { cursor: string | null; maisDias: number },
  deps: ExecucaoDeps,
  agora: Date = new Date(),
): Promise<AgendaDoAparelho> {
  const tecnicoId = exigirTecnico(ctx);
  return deps.db.withTransaction(ctx, async (tx) => {
    await registrarAparelhoNaTransacao(tx, tecnicoId, cab);
    const { de, ate } = janelaDeDatas(hojeEmSaoPaulo(agora), e.maisDias);
    const cursor = await repo.cursorAgora(tx, SINCRONIZACAO.folgaDoCursorSegundos);
    const janela = await repo.janelaDoTecnico(tx, tecnicoId, de, ate);
    const desde = e.cursor ? new Date(e.cursor).getTime() : Number.NEGATIVE_INFINITY;
    const mudaram = janela.filter((v) => new Date(v.versao).getTime() > desde).map((v) => v.id);
    const visitas = await repo.visitasParaOAparelho(tx, mudaram);
    const termo = await repo.textoVigente(tx, "TERMO_COMPROVANTE");
    await repo.marcarSincronizado(tx, cab.aparelhoId);
    return { cursor, ids: janela.map((v) => v.id), visitas, termo };
  });
}

/** Implementação: visitas por página da aba "Finalizadas" (TL-200). */
export const FINALIZADAS_POR_PAGINA = 20;

export interface FinalizadasDoTecnico {
  visitas: repo.VisitaFinalizadaDoTecnico[];
  temMais: boolean;
}

/**
 * `GET finalizadas?pagina=` (TL-200 aba "Finalizadas"; RN-165, decisão B12): as visitas que o
 * técnico finalizou, sem limite de tempo. Não ficam no aparelho (05 §6.2): só com conexão.
 */
export async function listarFinalizadas(
  ctx: RequestContext,
  cab: Cabecalhos,
  e: { pagina: number },
  deps: ExecucaoDeps,
): Promise<FinalizadasDoTecnico> {
  const tecnicoId = exigirTecnico(ctx);
  const pagina = Math.max(1, Math.trunc(e.pagina) || 1);
  return deps.db.withTransaction(ctx, async (tx) => {
    await registrarAparelhoNaTransacao(tx, tecnicoId, cab);
    const linhas = await repo.finalizadasDoTecnico(tx, tecnicoId, {
      limite: FINALIZADAS_POR_PAGINA + 1,
      deslocamento: (pagina - 1) * FINALIZADAS_POR_PAGINA,
    });
    return {
      visitas: linhas.slice(0, FINALIZADAS_POR_PAGINA),
      temMais: linhas.length > FINALIZADAS_POR_PAGINA,
    };
  });
}

// ---------------------------------------------------------------- push

export type ResultadoDaOperacao =
  | {
      chave: string;
      status: "ok";
      /** `row_version` do que foi gravado (visita, registro ou observação). */
      rowVersion: number | null;
      /** Marcado para o ADM conferir (CF-01, CF-06). */
      revisao: MotivoAplicado | null;
      duplicada: boolean;
    }
  | {
      chave: string;
      status: "conflito";
      motivo: MotivoNaoAplicado;
      mensagem: string;
      duplicada: boolean;
    }
  | { chave: string | null; status: "erro"; codigo: CodigoErroDaOperacao; mensagem: string }
  /** Não processada porque uma operação anterior da mesma visita deu erro neste lote. */
  | { chave: string; status: "adiada" };

export interface ResultadoDoEnvio {
  resultados: ResultadoDaOperacao[];
}

class ErroNaOperacao extends Error {
  constructor(readonly codigo: CodigoErroDaOperacao) {
    super(codigo);
  }
}

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

/**
 * `POST push` (05 §6.4): aplica as operações em ordem, cada uma em sua transação. Erro definitivo
 * para as operações seguintes da mesma visita ("adiada"); as outras visitas continuam.
 */
export async function enviarOperacoes(
  ctx: RequestContext,
  cab: Cabecalhos,
  corpo: unknown,
  deps: ExecucaoDeps,
): Promise<ResultadoDoEnvio> {
  const tecnicoId = exigirTecnico(ctx);
  const lote = pushSchema.safeParse(corpo);
  if (!lote.success) throw new ErroExecucao("DADOS_INVALIDOS", 422, MENSAGEM_SYNC.DADOS_INVALIDOS);
  await deps.db.withTransaction(ctx, (tx) => registrarAparelhoNaTransacao(tx, tecnicoId, cab));

  const resultados: ResultadoDaOperacao[] = [];
  const visitasComErro = new Set<string>();
  for (const bruto of lote.data.operacoes) {
    const op = operacaoSchema.safeParse(bruto);
    if (!op.success) {
      const chave = (bruto as { chave?: unknown })?.chave;
      resultados.push({
        chave: typeof chave === "string" ? chave : null,
        status: "erro",
        codigo: "DADOS_INVALIDOS",
        mensagem: MENSAGEM_SYNC.DADOS_INVALIDOS,
      });
      const visita = (bruto as { visitaId?: unknown })?.visitaId;
      if (typeof visita === "string") visitasComErro.add(visita);
      continue;
    }
    if (visitasComErro.has(op.data.visitaId)) {
      resultados.push({ chave: op.data.chave, status: "adiada" });
      continue;
    }
    const r = await aplicarOperacao(ctx, tecnicoId, cab.aparelhoId, op.data, deps);
    if (r.status === "erro") visitasComErro.add(op.data.visitaId);
    resultados.push(r);
  }

  const resolvidas = resultados.filter((r) => r.status === "ok" || r.status === "conflito").length;
  const pendentes = Math.max(0, lote.data.pendentes - resolvidas);
  await deps.db.withTransaction(ctx, (tx) =>
    repo.atualizarFilaDoAparelho(tx, cab.aparelhoId, {
      pendentes,
      maisAntigaEm: pendentes === 0 ? null : lote.data.maisAntigaEm,
      sincronizou: !resultados.some((r) => r.status === "erro" || r.status === "adiada"),
    }),
  );
  return { resultados };
}

async function aplicarOperacao(
  ctx: RequestContext,
  tecnicoId: string,
  aparelhoId: string,
  op: OperacaoRecebida,
  deps: ExecucaoDeps,
): Promise<ResultadoDaOperacao> {
  const hash = sha256(jsonCanonico(op));
  try {
    return await deps.db.withTransaction(ctx, async (tx) => {
      const k = await repo.reservarChave(tx, {
        chave: op.chave,
        userId: tecnicoId,
        operacao: op.operacao,
        sha256: hash,
        diasDeValidade: SINCRONIZACAO.validadeDaChaveDias,
      });
      if (k.tipo === "EXISTENTE") {
        // 03 §2.11: mesma chave com corpo diferente (ou de outro usuário) = 422.
        if (k.userId !== tecnicoId || k.sha256 !== hash || k.operacao !== op.operacao) {
          throw new ErroNaOperacao("CHAVE_REUTILIZADA");
        }
        return { ...(k.resposta as ResultadoDaOperacao), duplicada: true } as ResultadoDaOperacao;
      }

      const visita = await repo.visitaParaSync(tx, op.visitaId, tecnicoId);
      if (!visita?.foiDoTecnico) throw new ErroNaOperacao("NAO_ENCONTRADA"); // RN-162

      const situacao = await situacaoDaOperacao(tx, op, visita);
      const decisao = resolverConflito({
        operacao: op.operacao,
        usuarioId: tecnicoId,
        agendaVista: op.agendaVista,
        visita,
        ...situacao.entrada,
      });
      const resultado = await executarDecisao(
        { tx, ctx, tecnicoId, aparelhoId, deps },
        op,
        decisao,
        situacao,
      );
      await repo.responderChave(tx, op.chave, resultado.status === "ok" ? 200 : 409, resultado);
      return resultado;
    });
  } catch (e) {
    if (e instanceof ErroNaOperacao) {
      return {
        chave: op.chave,
        status: "erro",
        codigo: e.codigo,
        mensagem: MENSAGEM_SYNC[e.codigo],
      };
    }
    if (restricaoViolada(e)) {
      return {
        chave: op.chave,
        status: "erro",
        codigo: "DADOS_INVALIDOS",
        mensagem: MENSAGEM_SYNC.DADOS_INVALIDOS,
      };
    }
    throw e;
  }
}

/** O que as gravações de uma operação recebem. */
interface Execucao {
  tx: Tx;
  ctx: RequestContext;
  tecnicoId: string;
  aparelhoId: string;
  deps: ExecucaoDeps;
}

interface Situacao {
  visita: repo.VisitaParaSync;
  entrada: Pick<EntradaDoConflito, "equipamentoAtivo" | "ocorrencia" | "observacaoExiste">;
  ocorrencia?: repo.OcorrenciaParaSync;
  fotoExiste?: boolean;
}

/** Estado no servidor de que a regra de conflito precisa; o que nunca foi da visita é 404. */
async function situacaoDaOperacao(
  tx: Tx,
  op: OperacaoRecebida,
  visita: repo.VisitaParaSync,
): Promise<Situacao> {
  switch (op.operacao) {
    case "visit.start":
      return { visita, entrada: { equipamentoAtivo: true, observacaoExiste: false } };
    case "occurrence_record.upsert": {
      const o = await repo.ocorrenciaParaSync(tx, op.visitaId, op.dados.ocorrenciaId);
      if (!o) throw new ErroNaOperacao("NAO_ENCONTRADA");
      return {
        visita,
        entrada: {
          equipamentoAtivo: o.equipamentoAtivo,
          observacaoExiste: false,
          ocorrencia: { naVisita: o.naVisita, estado: o.estado, registro: o.registro },
        },
        ocorrencia: o,
      };
    }
    case "visit_equipment_note.upsert": {
      const e = await repo.equipamentoParaSync(tx, op.visitaId, op.dados.equipamentoId);
      if (!e) throw new ErroNaOperacao("NAO_ENCONTRADA");
      return {
        visita,
        entrada: { equipamentoAtivo: e.ativo, observacaoExiste: e.observacaoId !== null },
      };
    }
    case "photo.create": {
      const e = await repo.equipamentoParaSync(tx, op.visitaId, op.dados.equipamentoId);
      if (!e) throw new ErroNaOperacao("NAO_ENCONTRADA");
      const ocorrencia = op.dados.ocorrenciaId;
      if (ocorrencia) {
        const o = await repo.ocorrenciaParaSync(tx, op.visitaId, ocorrencia);
        if (o?.equipamentoId !== op.dados.equipamentoId) throw new ErroNaOperacao("NAO_ENCONTRADA");
      }
      return { visita, entrada: { equipamentoAtivo: e.ativo, observacaoExiste: false } };
    }
    case "visit_receipt.create":
      return { visita, entrada: { equipamentoAtivo: true, observacaoExiste: false } };
    case "photo.delete": {
      const f = await repo.fotoParaSync(tx, op.visitaId, op.dados.fotoId);
      return {
        visita,
        entrada: { equipamentoAtivo: f?.equipamentoAtivo ?? true, observacaoExiste: false },
        fotoExiste: f !== null,
      };
    }
  }
}

async function executarDecisao(
  x: Execucao,
  op: OperacaoRecebida,
  decisao: Decisao,
  situacao: Situacao,
): Promise<ResultadoDaOperacao> {
  const { tx, tecnicoId, aparelhoId } = x;
  const revisar = (motivo: Parameters<typeof repo.gravarRevisao>[1]["motivo"], aplicado: boolean) =>
    repo.gravarRevisao(tx, {
      visitaId: op.visitaId,
      userId: tecnicoId,
      aparelhoId,
      chave: op.chave,
      operacao: op.operacao,
      payload: op,
      baseRowVersion: op.baseRowVersion,
      motivo,
      aplicado,
    });

  switch (decisao.tipo) {
    case "ERRO":
      throw new ErroNaOperacao(decisao.codigo);
    case "NAO_APLICAR":
      await revisar(decisao.motivo, false);
      return {
        chave: op.chave,
        status: "conflito",
        motivo: decisao.motivo,
        mensagem: MENSAGEM_SYNC[decisao.motivo],
        duplicada: false,
      };
    case "JA_FEITO":
      return { chave: op.chave, status: "ok", rowVersion: null, revisao: null, duplicada: false };
    case "APLICAR": {
      const rowVersion = await aplicar(x, op, situacao);
      if (decisao.revisao) await revisar(decisao.revisao, true);
      return {
        chave: op.chave,
        status: "ok",
        rowVersion,
        revisao: decisao.revisao,
        duplicada: false,
      };
    }
  }
}

async function aplicar(
  x: Execucao,
  op: OperacaoRecebida,
  situacao: Situacao,
): Promise<number | null> {
  const { tx, tecnicoId } = x;
  switch (op.operacao) {
    case "visit.start":
      return repo.iniciarVisita(tx, op.visitaId, tecnicoId, op.horaAparelho);
    case "occurrence_record.upsert": {
      const natureza = situacao.ocorrencia?.natureza ?? "VERIFICACAO";
      const d = op.dados;
      const observacao = d.observacao?.trim() ? d.observacao.trim() : null;
      const registro = {
        resultado: d.resultado,
        valorMedido: d.valorMedido,
        requerCorretiva: d.requerCorretiva,
        observacao,
      };
      if (problemaNoRascunho(natureza, registro)) throw new ErroNaOperacao("DADOS_INVALIDOS");
      const r = await repo.gravarRegistro(tx, {
        id: d.id,
        ocorrenciaId: d.ocorrenciaId,
        visitaId: op.visitaId,
        natureza,
        ...registro,
        horaAparelho: op.horaAparelho,
        tecnicoId,
      });
      return r.rowVersion;
    }
    case "visit_equipment_note.upsert": {
      const texto = op.dados.observacao.trim();
      if (texto === "") {
        // 03 §2.8: a linha só existe com texto e não há exclusão física; antes de enviar, nada a gravar.
        if (situacao.entrada.observacaoExiste) throw new ErroNaOperacao("OBSERVACAO_VAZIA");
        return null;
      }
      const r = await repo.gravarObservacao(tx, {
        id: op.dados.id,
        visitaId: op.visitaId,
        equipamentoId: op.dados.equipamentoId,
        observacao: texto,
        horaAparelho: op.horaAparelho,
        tecnicoId,
      });
      return r.rowVersion;
    }
    case "photo.delete":
      if (situacao.fotoExiste) await repo.excluirFoto(tx, op.dados.fotoId, tecnicoId);
      return null;
    case "photo.create":
      return criarFoto(x, op, situacao.visita);
    case "visit_receipt.create":
      return criarComprovante(x, op, situacao.visita);
  }
}

/** RN-185: foto do equipamento na visita; o arquivo já está no armazenamento (SEG-50, SEG-53). */
async function criarFoto(
  x: Execucao,
  op: Extract<OperacaoRecebida, { operacao: "photo.create" }>,
  visita: repo.VisitaParaSync,
): Promise<null> {
  const { tx, deps } = x;
  if (!deps.arquivos) throw new Error("photo.create sem as dependências de arquivos");
  if (await repo.fotoExiste(tx, op.dados.id)) return null; // outro aparelho já confirmou
  const ja = await repo.fotosDoEquipamento(tx, op.visitaId, op.dados.equipamentoId);
  if (ja >= FOTO.porEquipamento) throw new ErroNaOperacao("LIMITE_DE_FOTOS"); // E-11.11
  let arquivo: { id: string };
  try {
    arquivo = await confirmarEnvioAutorizadoNaTransacao(
      tx,
      x.ctx,
      op.dados.comprovante,
      "FOTO",
      visita.clienteId,
      deps.arquivos,
    );
  } catch (e) {
    if (e instanceof ErroArquivos) {
      throw new ErroNaOperacao(e.codigo === "DIVERGENTE" ? "FOTO_DIVERGENTE" : "FOTO_NAO_RECEBIDA");
    }
    throw e;
  }
  await repo.inserirFoto(tx, {
    id: op.dados.id,
    visitaId: op.visitaId,
    equipamentoId: op.dados.equipamentoId,
    ocorrenciaId: op.dados.ocorrenciaId,
    arquivoId: arquivo.id,
    capturadaEm: op.dados.capturadaEm,
    legenda: op.dados.legenda?.trim() || null,
    tecnicoId: x.tecnicoId,
  });
  return null;
}

/**
 * RN-189, AF-10 (05 §6.9): comprovante coletado no aparelho. Confere o `sha256` do conteúdo exibido
 * (diferença = 422, 03 §2.11), a imagem PNG e a versão do termo; grava a imagem e o PDF, gerado aqui
 * na mesma requisição, com o cliente da visita (AF-06), e o `visit_receipt`.
 */
async function criarComprovante(
  x: Execucao,
  op: Extract<OperacaoRecebida, { operacao: "visit_receipt.create" }>,
  visita: repo.VisitaParaSync,
): Promise<null> {
  const { tx, deps, tecnicoId } = x;
  const arquivos = deps.arquivos;
  const gerarPdf = deps.gerarPdfComprovante;
  if (!arquivos || !gerarPdf) {
    throw new Error("visit_receipt.create sem as dependências de arquivos e PDF");
  }
  const d = op.dados;
  const ja = await repo.comprovanteDaVisita(tx, op.visitaId);
  if (ja) {
    const mesmo =
      ja.sha256 === d.sha256 &&
      ja.responsavel === d.responsavel &&
      ja.assinadoEm === new Date(d.assinadoEm).toISOString();
    if (mesmo) return null; // o mesmo comprovante, por outra chave
    throw new ErroNaOperacao("COMPROVANTE_JA_ENVIADO"); // um por visita (03 §2.11)
  }
  const assinatura = Buffer.from(d.assinaturaPng, "base64");
  const termo = await repo.textoDaVersao(tx, "TERMO_COMPROVANTE", d.termoVersao);
  if (
    d.conteudo.visitaId !== op.visitaId ||
    sha256(textoDoComprovante(d.conteudo)) !== d.sha256 ||
    assinatura.length > ASSINATURA_BYTES_MAX ||
    !pngBemFormado(assinatura) ||
    termo === null
  ) {
    throw new ErroNaOperacao("COMPROVANTE_INVALIDO");
  }
  const recebidoEm = await repo.agoraNoBanco(tx);
  const pdf = await gerarPdf({
    conteudo: d.conteudo,
    termo,
    responsavel: d.responsavel,
    assinatura,
    assinadoEm: new Date(d.assinadoEm),
    recebidoEm,
    sha256: d.sha256,
  });
  const gravar = (tipo: "COMPROVANTE_ASSINATURA_IMG" | "COMPROVANTE_PDF", bytes: Buffer) =>
    gravarArquivoGeradoNaTransacao(
      tx,
      { tipo, clienteId: visita.clienteId, bytes },
      arquivos.armazenamento,
      recebidoEm,
    );
  const imagem = await gravar("COMPROVANTE_ASSINATURA_IMG", assinatura);
  const arquivoPdf = await gravar("COMPROVANTE_PDF", pdf);
  await repo.inserirComprovante(tx, {
    visitaId: op.visitaId,
    tecnicoId,
    responsavel: d.responsavel,
    assinaturaArquivoId: imagem.id,
    conteudo: d.conteudo,
    sha256: d.sha256,
    termoVersao: d.termoVersao,
    assinadoEm: d.assinadoEm,
    pdfArquivoId: arquivoPdf.id,
  });
  return null;
}

// ---------------------------------------------------------------- fotos (05 §6.4)

export type PreparoDeFoto = PreparoEnvio | { jaConfirmada: true };

/**
 * `POST photos/upload-url` (05 §6.4): URL de envio direto ao armazenamento (SEG-50) para uma foto
 * já registrada no aparelho, depois de conferir a visita, o equipamento, tipo, tamanho e o limite
 * por equipamento (RN-185). Os conflitos da visita são decididos na confirmação.
 */
export async function prepararFoto(
  ctx: RequestContext,
  cab: Cabecalhos,
  corpo: unknown,
  deps: ExecucaoDeps,
): Promise<PreparoDeFoto> {
  const tecnicoId = exigirTecnico(ctx);
  const arquivos = deps.arquivos;
  if (!arquivos) throw new Error("prepararFoto sem as dependências de arquivos");
  const p = prepararFotoSchema.safeParse(corpo);
  if (!p.success) throw new ErroExecucao("DADOS_INVALIDOS", 422, MENSAGEM_SYNC.DADOS_INVALIDOS);
  const f = p.data;
  const pronto = await deps.db.withTransaction(ctx, async (tx) => {
    await registrarAparelhoNaTransacao(tx, tecnicoId, cab);
    const visita = await repo.visitaParaSync(tx, f.visitaId, tecnicoId);
    const equipamento =
      visita?.foiDoTecnico && (await repo.equipamentoParaSync(tx, f.visitaId, f.equipamentoId));
    if (!equipamento) {
      throw new ErroExecucao("NAO_ENCONTRADA", 404, MENSAGEM_SYNC.NAO_ENCONTRADA);
    }
    if (await repo.fotoExiste(tx, f.fotoId)) return true;
    const problema = problemaNaFoto({
      tipo: f.tipo,
      bytes: f.tamanho,
      jaNoEquipamento: await repo.fotosDoEquipamento(tx, f.visitaId, f.equipamentoId),
    });
    if (problema) throw new ErroExecucao("FOTO_RECUSADA", 422, MENSAGEM_FOTO[problema]);
    return false;
  });
  if (pronto) return { jaConfirmada: true };
  return prepararEnvioAutorizado(
    ctx,
    { finalidade: "FOTO", nome: null, mime: f.tipo, tamanho: f.tamanho, sha256: f.sha256 },
    arquivos,
  );
}

/**
 * `POST photos/confirm` (05 §6.4): a operação `photo.create`, com chave de idempotência e conflitos
 * (02 §11.2) como as do `push`; cria `stored_file` (cliente da visita, AF-06) e `photo`.
 */
export async function confirmarFoto(
  ctx: RequestContext,
  cab: Cabecalhos,
  corpo: unknown,
  deps: ExecucaoDeps,
): Promise<ResultadoDaOperacao> {
  const tecnicoId = exigirTecnico(ctx);
  const op = fotoSchema.safeParse(corpo);
  if (!op.success) throw new ErroExecucao("DADOS_INVALIDOS", 422, MENSAGEM_SYNC.DADOS_INVALIDOS);
  await deps.db.withTransaction(ctx, (tx) => registrarAparelhoNaTransacao(tx, tecnicoId, cab));
  return aplicarOperacao(ctx, tecnicoId, cab.aparelhoId, op.data, deps);
}

// ---------------------------------------------------------------- finalização (FL-11 passo 11)

/** Textos do TL-204 (E-11.13; os de E-11.2 e E-11.14 estão em `MENSAGEM_SYNC`). */
export const MENSAGEM_FALTANTES = "Faltam dados para finalizar. Confira os itens apontados.";

export interface VisitaFinalizada {
  visitaId: string;
  rowVersion: number;
  /** `execution_date` (`YYYY-MM-DD`). */
  dataDeExecucao: string;
}

/**
 * `POST finalize` (FL-11 passo 11; RN-085 a RN-087; VR-1): só com conexão e fora da fila (DFT-07). Em
 * uma transação: confere com os dados do servidor o que falta (E-11.13), registra a visita pelo app,
 * finaliza os registros das ocorrências a registrar (o trigger leva cada uma a `OK`/`NOK`, inclusive
 * `PENDENTE`) e cria o relatório em rascunho. Só o técnico atual da visita (404 para os demais,
 * RN-162). Repetir depois de finalizar pelo app devolve o mesmo resultado (resposta perdida na rede).
 */
export async function finalizarVisita(
  ctx: RequestContext,
  cab: Cabecalhos,
  corpo: unknown,
  deps: ExecucaoDeps,
): Promise<VisitaFinalizada> {
  const tecnicoId = exigirTecnico(ctx);
  const p = finalizarSchema.safeParse(corpo);
  if (!p.success) throw new ErroExecucao("DADOS_INVALIDOS", 422, MENSAGEM_SYNC.DADOS_INVALIDOS);
  const { visitaId } = p.data;
  return deps.db.withTransaction(ctx, async (tx) => {
    await registrarAparelhoNaTransacao(tx, tecnicoId, cab);
    const v = await repo.visitaParaFinalizar(tx, visitaId);
    if (v?.estado === "REGISTRADA" && v.canal === "APP_TECNICO" && v.finalizadaPor === tecnicoId) {
      return { visitaId, rowVersion: v.rowVersion, dataDeExecucao: v.dataDeExecucao ?? "" };
    }
    if (!v || v.tecnicoId !== tecnicoId) {
      throw new ErroExecucao("NAO_ENCONTRADA", 404, MENSAGEM_SYNC.NAO_ENCONTRADA); // E-11.2
    }
    if (v.estado === "REGISTRADA") {
      // E-11.14 (DFT-08): o ADM finalizou pelo painel.
      throw new ErroExecucao("VISITA_JA_REGISTRADA", 409, MENSAGEM_SYNC.VISITA_JA_REGISTRADA);
    }
    if (v.estado === "CANCELADA") {
      throw new ErroExecucao("VISITA_CANCELADA", 409, MENSAGEM_SYNC.VISITA_CANCELADA);
    }
    if (v.estado !== "EM_ANDAMENTO") {
      throw new ErroExecucao("VISITA_NAO_INICIADA", 422, MENSAGEM_SYNC.VISITA_NAO_INICIADA);
    }
    const d = await repo.dadosParaFinalizar(tx, visitaId);
    const abertas = d.atividades.filter((a) => aRegistrar(a.estado));
    const faltantes = faltantesDaVisita(
      abertas,
      new Map(d.registros.map((r) => [r.ocorrenciaId, r])),
      new Map(d.fotos.map((f) => [f.equipamentoId, f.n])),
    );
    if (faltantes.length > 0) {
      throw new ErroExecucao("FALTANTES", 422, MENSAGEM_FALTANTES, faltantes); // E-11.13
    }
    const r = await repo.registrarVisita(tx, visitaId, tecnicoId);
    await repo.finalizarRegistros(
      tx,
      abertas.map((a) => a.ocorrenciaId),
      tecnicoId,
      r.dataDeExecucao,
    );
    await criarRascunhoNaTransacao(tx, visitaId, tecnicoId); // VR-1
    return { visitaId, rowVersion: r.rowVersion, dataDeExecucao: r.dataDeExecucao };
  });
}

// ---------------------------------------------------------------- painel do ADM (TL-100; AF-03)

const GRUPO_VAZIO = { total: 0, linhas: [] };
const podeRevisar = (ctx: RequestContext) => ctx.role === "ADM" && can(ctx, "pendencia.resolver");

/** TL-100 "Sincronização para revisar" (02 §11.2; RF-28 item 8; D7.9). Só ADM. */
export async function listarRevisoesDaSincronizacao(
  ctx: RequestContext,
  f: FiltrosDoPainel,
  deps: { db: Database },
): Promise<GrupoDoPainel<repo.RevisaoAberta>> {
  if (!podeRevisar(ctx)) return GRUPO_VAZIO;
  return deps.db.withTransaction(ctx, (tx) => repo.revisoesAbertas(tx, f, LINHAS_POR_GRUPO));
}

/** TL-100 "Técnicos com envio pendente há mais de 24 h" (decisão C3 [A VALIDAR]). Só ADM. */
export async function listarAparelhosComEnvioPendente(
  ctx: RequestContext,
  f: FiltrosDoPainel,
  deps: { db: Database },
  agora = new Date(),
): Promise<GrupoDoPainel<repo.AparelhoComEnvioPendente>> {
  if (!podeRevisar(ctx)) return GRUPO_VAZIO;
  const antesDe = new Date(agora.getTime() - SINCRONIZACAO.envioPendenteHoras * 3_600_000);
  return deps.db.withTransaction(ctx, (tx) =>
    repo.aparelhosComEnvioPendente(tx, f.tecnicoId, antesDe, LINHAS_POR_GRUPO),
  );
}

/**
 * TL-100 "Marcar como resolvido" (03 §2.11): o ADM conferiu o item. Nada do aparelho é reaplicado;
 * se for preciso, o ADM lança pelo painel (FL-13). A mudança fica no `audit_log`.
 */
export async function resolverRevisaoDaSincronizacao(
  ctx: RequestContext,
  entrada: unknown,
  deps: { db: Database },
): Promise<void> {
  if (!podeRevisar(ctx) || ctx.userId === null) {
    throw new ErroExecucao("SEM_PERMISSAO", 403, "Só o administrador resolve estes itens.");
  }
  const p = resolverRevisaoSchema.safeParse(entrada);
  if (!p.success) throw new ErroExecucao("DADOS_INVALIDOS", 422, MENSAGEM_SYNC.DADOS_INVALIDOS);
  const nota = p.data.nota?.trim() ? p.data.nota.trim() : null;
  const admId = ctx.userId;
  await deps.db.withTransaction(ctx, async (tx) => {
    if (await repo.resolverRevisao(tx, { ...p.data, nota }, admId)) return;
    if (!(await repo.revisaoExiste(tx, p.data.id))) {
      throw new ErroExecucao("NAO_ENCONTRADA", 404, "Item não encontrado.");
    }
    // UF-07: já resolvido por outro ADM ou versão antiga na tela.
    throw new ErroExecucao(
      "ALTERADO_POR_OUTRO",
      409,
      "Este item foi alterado por outra pessoa. Recarregue a página.",
    );
  });
}
