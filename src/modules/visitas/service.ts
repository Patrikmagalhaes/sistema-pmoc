import "server-only";
import { randomUUID } from "node:crypto";
import { hojeEmSaoPaulo } from "@/lib/hoje";
import { can } from "@/modules/autorizacao";
import type { RequestContext } from "@/server/context";
import type { Database, Tx } from "@/server/db";
import { restricaoViolada } from "@/server/db/errors";
import {
  type AcoesDaVisita,
  type AvisosDeAgenda,
  acoesDaVisita,
  avisosDeAgenda,
  mudancasDeAgenda,
  naoIniciadaNaAgenda,
  noMesDeReferencia,
  textoAgendada,
  textoCancelada,
  textoRemarcada,
  textoTecnicoTrocado,
  visitaAtrasada,
} from "./domain/agenda";
import { destinoDaVisitaVazia, MENSAGEM_DIVISAO, problemaNaDivisao } from "./domain/ocorrencias";
import type { AcompanhamentoDasVisitas, EstadoVisita, VisitaDoPmoc } from "./domain/recalculo";
import type { VisitaIniciada } from "./repo";
import * as repo from "./repo";
import {
  type AgendarInput,
  agendarSchema,
  avulsaSchema,
  type CancelarVisitaInput,
  type CriarVisitaAvulsaInput,
  cancelarSchema,
  type DividirVisitaInput,
  dividirSchema,
  type IncluirPendenciasInput,
  incluirPendenciasSchema,
} from "./schemas";

/**
 * Visitas no recálculo do cronograma (RN-065, RN-066, RN-102). Sem conferência de permissão: quem
 * chama (módulo `pmoc`) já conferiu e abriu a transação.
 */

export function visitasNaoIniciadasNaTransacao(
  tx: Tx,
  pmocId: string,
  travar = true,
): Promise<VisitaDoPmoc[]> {
  return repo.visitasNaoIniciadas(tx, pmocId, travar);
}

export interface ResultadoAcompanhamento {
  criadas: number;
  excluidas: number;
  canceladas: number;
  notificados: number;
}

/**
 * Grava o acompanhamento e notifica o cancelamento das visitas `AGENDADA` esvaziadas (RN-102). As
 * chaves das ocorrências que entram são os ids gravados.
 */
export async function gravarAcompanhamentoNaTransacao(
  tx: Tx,
  entrada: { pmocId: string; localId: string },
  a: AcompanhamentoDasVisitas,
  agora: Date,
): Promise<ResultadoAcompanhamento> {
  const r = await repo.gravarAcompanhamento(tx, entrada.pmocId, entrada.localId, a, agora);
  const notificados = await repo.notificarCancelamento(tx, r.canceladas);
  return {
    criadas: r.criadas,
    excluidas: r.excluidas,
    canceladas: r.canceladas.length,
    notificados,
  };
}

/** E-09.2: visitas iniciadas que o recálculo não altera (RN-066), para o diálogo de impacto. */
export function visitasIniciadasComOcorrenciasNaTransacao(
  tx: Tx,
  ocorrenciaIds: readonly string[],
): Promise<VisitaIniciada[]> {
  return repo.visitasIniciadasComOcorrencias(tx, ocorrenciaIds);
}

/** RN-183 (decisão R2 2.3 b): visita em andamento que impede remover a atividade do plano. */
export function visitaEmAndamentoDaAtividadeNaTransacao(
  tx: Tx,
  atividadeId: string,
): Promise<VisitaIniciada | null> {
  return repo.visitaEmAndamentoDaAtividade(tx, atividadeId);
}

// ---------------------------------------------------------------------------------------------
// Agenda (RF-17, RF-18; FL-10; TL-130, TL-131). Só o ADM (`visita.gerenciar`, RF-03).
// ---------------------------------------------------------------------------------------------

export interface VisitasDeps {
  db: Database;
}

export type CodigoErroVisitas =
  | "SEM_PERMISSAO"
  | "NAO_ENCONTRADO"
  | "ALTERADO_POR_OUTRO"
  | "ESTADO"
  | "TECNICO_INATIVO"
  | "VALIDACAO";

/** Erro de regra do módulo; `codigo` é estável e `campo` leva a mensagem ao campo (UF-02). */
export class ErroVisitas extends Error {
  constructor(
    readonly codigo: CodigoErroVisitas,
    message: string,
    readonly campo?: string,
  ) {
    super(message);
    this.name = "ErroVisitas";
  }
}

const exigirGestao = (ctx: RequestContext) => {
  if (!can(ctx, "visita.gerenciar")) {
    throw new ErroVisitas("SEM_PERMISSAO", "Sem permissão para alterar a agenda.");
  }
};

const naoEncontrada = () => new ErroVisitas("NAO_ENCONTRADO", "Visita não encontrada.");
const conflito = () =>
  new ErroVisitas(
    "ALTERADO_POR_OUTRO",
    "Esta visita foi alterada por outra pessoa. Recarregue para ver a versão atual.",
  );

/** E-10.3 / E-10.4: mensagem para a visita que já não aceita ações da agenda. */
function estadoFechado(e: EstadoVisita): ErroVisitas {
  const msg: Record<EstadoVisita, string> = {
    A_AGENDAR: "",
    AGENDADA: "",
    EM_ANDAMENTO: "Visita em andamento.",
    REGISTRADA: "A visita já foi registrada.",
    CANCELADA: "A visita foi cancelada.",
  };
  return new ErroVisitas("ESTADO", msg[e]);
}

export interface ResultadoAgenda {
  /** Nada mudou (mesma data, horário e técnico): não grava histórico nem notifica. */
  mudou: boolean;
  avisos: AvisosDeAgenda;
  notificacoes: number;
}

/**
 * FL-10 agendar (`A_AGENDAR` → `AGENDADA`, RN-069) e remarcar / trocar técnico (`AGENDADA`, RN-070).
 * Data fora do mês de referência e data no passado são permitidas, com aviso (RN-072, E-10.8). Grava o
 * histórico por campo (RN-070) e notifica (RN-102, RN-103).
 */
export async function agendarVisita(
  ctx: RequestContext,
  input: AgendarInput,
  deps: VisitasDeps,
  agora = new Date(),
): Promise<ResultadoAgenda> {
  exigirGestao(ctx);
  const v = agendarSchema.parse(input);
  return deps.db.withTransaction(ctx, async (tx) => {
    const atual = await repo.buscarVisitaDaAgenda(tx, v.id, true);
    if (!atual) throw naoEncontrada();
    if (atual.rowVersion !== v.rowVersion) throw conflito(); // E-10.5
    if (!naoIniciadaNaAgenda(atual.estado)) throw estadoFechado(atual.estado); // RN-071
    const tecnico = await repo.tecnicoAtivo(tx, v.tecnicoId);
    if (!tecnico) {
      // E-10.2
      throw new ErroVisitas(
        "TECNICO_INATIVO",
        "O técnico selecionado não está mais ativo.",
        "tecnicoId",
      );
    }
    const avisos = avisosDeAgenda(v.data, atual.referencia, hojeEmSaoPaulo(agora));
    const nova = { data: v.data, horario: v.horario, tecnicoId: tecnico.id };
    const mudancas = mudancasDeAgenda(atual, nova);
    if (mudancas.length === 0) return { mudou: false, avisos, notificacoes: 0 };

    if (!(await repo.gravarAgenda(tx, v.id, v.rowVersion, nova))) throw conflito();
    await repo.gravarHistorico(tx, v.id, ctx.userId, randomUUID(), mudancas, v.motivo);

    const campos = new Set(mudancas.map((m) => m.campo));
    const de = { data: atual.data, horario: atual.horario };
    const para = { data: v.data, horario: v.horario };
    let notificacoes = 0;
    if (atual.estado === "A_AGENDAR") {
      // RN-102: agendada → técnico atribuído e usuários do cliente.
      notificacoes += await repo.notificarVisita(
        tx,
        v.id,
        "VISITA_AGENDADA",
        textoAgendada(atual.localNome, v.data, v.horario),
        { para },
        [tecnico.id],
      );
    } else {
      if (campos.has("DATA") || campos.has("HORARIO")) {
        // RN-102 e CA-19.1: remarcada, com a data antiga e a nova.
        notificacoes += await repo.notificarVisita(
          tx,
          v.id,
          "VISITA_REMARCADA",
          textoRemarcada(atual.localNome, de, para),
          { de, para },
          [tecnico.id],
        );
      }
      if (campos.has("TECNICO")) {
        // RN-103: técnico anterior, técnico novo e usuários do cliente.
        notificacoes += await repo.notificarVisita(
          tx,
          v.id,
          "TECNICO_TROCADO",
          textoTecnicoTrocado(
            atual.localNome,
            v.data,
            v.horario,
            atual.tecnicoNome ?? "sem técnico",
            tecnico.nome,
          ),
          { anterior: atual.tecnicoId, novo: tecnico.id },
          [atual.tecnicoId, tecnico.id].filter((x): x is string => x !== null),
        );
      }
    }
    return { mudou: true, avisos, notificacoes };
  });
}

/**
 * FL-10 cancelar (`A_AGENDAR` ou `AGENDADA` → `CANCELADA`; RN-070, RN-075). Motivo opcional. As
 * ocorrências saem da visita e seguem o fluxo normal. Grava `ESTADO` no histórico e notifica (RN-102).
 */
export async function cancelarVisita(
  ctx: RequestContext,
  input: CancelarVisitaInput,
  deps: VisitasDeps,
): Promise<{ notificacoes: number }> {
  exigirGestao(ctx);
  const v = cancelarSchema.parse(input);
  return deps.db.withTransaction(ctx, async (tx) => {
    const atual = await repo.buscarVisitaDaAgenda(tx, v.id, true);
    if (!atual) throw naoEncontrada();
    if (atual.rowVersion !== v.rowVersion) throw conflito();
    if (!naoIniciadaNaAgenda(atual.estado)) throw estadoFechado(atual.estado); // E-10.4
    if (!(await repo.cancelarVisita(tx, v.id, v.rowVersion, ctx.userId, v.motivo))) {
      throw conflito();
    }
    await repo.gravarHistorico(
      tx,
      v.id,
      ctx.userId,
      randomUUID(),
      [{ campo: "ESTADO", de: atual.estado, para: "CANCELADA" }],
      v.motivo,
    );
    const notificacoes = await repo.notificarVisita(
      tx,
      v.id,
      "VISITA_CANCELADA",
      textoCancelada(atual.localNome, atual.data, atual.referencia),
      { data: atual.data },
      atual.tecnicoId ? [atual.tecnicoId] : [],
    );
    return { notificacoes };
  });
}

/** RN-073: técnicos `ATIVO` para o diálogo de agendar. */
export async function listarTecnicosAtivos(
  ctx: RequestContext,
  deps: VisitasDeps,
): Promise<{ id: string; nome: string }[]> {
  exigirGestao(ctx);
  return deps.db.withTransaction(ctx, (tx) => repo.tecnicosAtivos(tx));
}

/** UL-01: 25 por página (decisão C2). */
export const VISITAS_POR_PAGINA = 25;

const ESTADOS: readonly EstadoVisita[] = [
  "A_AGENDAR",
  "AGENDADA",
  "EM_ANDAMENTO",
  "REGISTRADA",
  "CANCELADA",
];

const uuidOuNulo = (v: string | null | undefined) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
const dataOuNula = (v: string | null | undefined) =>
  v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;

export interface FiltrosBrutosDaAgenda {
  estados?: readonly string[] | null;
  tecnicoId?: string | null;
  clienteId?: string | null;
  localId?: string | null;
  de?: string | null;
  ate?: string | null;
  mes?: string | null;
  soAtrasadas?: boolean | null;
  pagina?: number | string | null;
}

export interface LinhaDaAgendaNaTela extends repo.LinhaDaAgenda {
  /** RN-109. */
  atrasada: boolean;
  /** RN-072: data agendada fora do mês de referência (ícone na lista). */
  foraDoMes: boolean;
}

/** TL-130 lista (só ADM). Filtros inválidos da URL são ignorados. */
export async function listarAgenda(
  ctx: RequestContext,
  f: FiltrosBrutosDaAgenda,
  deps: VisitasDeps,
  agora = new Date(),
): Promise<{ linhas: LinhaDaAgendaNaTela[]; total: number; pagina: number; porPagina: number }> {
  exigirGestao(ctx);
  const hoje = hojeEmSaoPaulo(agora);
  const pagina = Math.max(1, Math.trunc(Number(f.pagina) || 1));
  const filtros: repo.FiltrosDaAgenda = {
    estados: (f.estados ?? []).filter((e): e is EstadoVisita =>
      ESTADOS.includes(e as EstadoVisita),
    ),
    tecnicoId: uuidOuNulo(f.tecnicoId),
    clienteId: uuidOuNulo(f.clienteId),
    localId: uuidOuNulo(f.localId),
    de: dataOuNula(f.de),
    ate: dataOuNula(f.ate),
    mes: f.mes && /^\d{4}-(0[1-9]|1[0-2])$/.test(f.mes) ? f.mes : null,
    soAtrasadas: f.soAtrasadas === true,
    hoje,
    pagina,
    porPagina: VISITAS_POR_PAGINA,
  };
  const r = await deps.db.withTransaction(ctx, (tx) => repo.listarAgenda(tx, filtros));
  return {
    total: r.total,
    pagina,
    porPagina: VISITAS_POR_PAGINA,
    linhas: r.linhas.map((l) => ({
      ...l,
      atrasada: visitaAtrasada(l.estado, l.data, l.inicio, hoje),
      foraDoMes: l.data !== null && !noMesDeReferencia(l.data, l.referencia),
    })),
  };
}

export interface VisitaNaTela extends repo.VisitaDetalhada {
  acoes: AcoesDaVisita;
  atrasada: boolean;
  /** RN-072: aviso de data fora do mês (null se dentro ou sem data). */
  foraDoMes: string | null;
  itens: repo.ItemDaVisita[];
  historico: repo.EventoDoHistorico[];
}

/** TL-131 (só ADM). `null` quando não existe ou o perfil não pode ver (a tela devolve 404, RN-162). */
export async function obterVisita(
  ctx: RequestContext,
  id: string,
  deps: VisitasDeps,
  agora = new Date(),
): Promise<VisitaNaTela | null> {
  if (!can(ctx, "visita.gerenciar") || !uuidOuNulo(id)) return null;
  const hoje = hojeEmSaoPaulo(agora);
  return deps.db.withTransaction(ctx, async (tx) => {
    const v = await repo.obterVisitaDetalhada(tx, id);
    if (!v) return null;
    return {
      ...v,
      acoes: acoesDaVisita(v.estado),
      atrasada: visitaAtrasada(v.estado, v.data, v.inicio, hoje),
      foraDoMes: v.data ? avisosDeAgenda(v.data, v.referencia, hoje).foraDoMes : null,
      itens: await repo.itensDaVisita(tx, id),
      historico: await repo.historicoDaVisita(tx, id),
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Ocorrências entre visitas (FL-10: dividir, avulsa, incluir pendências). Só o ADM.
// ---------------------------------------------------------------------------------------------

const MOTIVO_VAZIA = "Sem ocorrências depois de as pendências irem para outra visita (RN-064).";

/** RN-061: corrida em que outra visita pegou a ocorrência primeiro (índice único parcial). */
const ocorrenciaOcupada = () =>
  new ErroVisitas(
    "VALIDACAO",
    "Uma das ocorrências escolhidas entrou em outra visita. Recarregue a página.",
    "ocorrencias",
  );

async function comRestricoes<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (restricaoViolada(e) === "visit_occurrence_active_uq") throw ocorrenciaOcupada();
    throw e;
  }
}

/** Visita travada, na versão vista e ainda não iniciada (E-10.3, E-10.5). */
async function visitaParaMudar(tx: Tx, id: string, rowVersion: number) {
  const v = await repo.buscarVisitaDaAgenda(tx, id, true);
  if (!v) throw naoEncontrada();
  if (v.rowVersion !== rowVersion) throw conflito();
  if (!naoIniciadaNaAgenda(v.estado)) throw estadoFechado(v.estado);
  return v;
}

/**
 * FL-10 dividir (RN-062 [A VALIDAR]; CA-17.2): as ocorrências escolhidas saem para uma visita nova
 * `A_AGENDAR` do mesmo mês (`origin = 'DIVISAO'`, DM-21); as outras ficam. Nenhuma fica vazia (E-10.6).
 */
export async function dividirVisita(
  ctx: RequestContext,
  input: DividirVisitaInput,
  deps: VisitasDeps,
): Promise<{ novaVisitaId: string }> {
  exigirGestao(ctx);
  const v = dividirSchema.parse(input);
  return comRestricoes(() =>
    deps.db.withTransaction(ctx, async (tx) => {
      const atual = await visitaParaMudar(tx, v.id, v.rowVersion);
      const problema = problemaNaDivisao(await repo.ocorrenciasDaVisita(tx, v.id), v.ocorrencias);
      if (problema) throw new ErroVisitas("VALIDACAO", MENSAGEM_DIVISAO[problema], "ocorrencias");
      const mover = [...new Set(v.ocorrencias)];
      const novaVisitaId = await repo.criarVisita(tx, {
        pmocId: atual.pmocId,
        localId: atual.localId,
        indice: atual.indice,
        referencia: atual.referencia,
        origem: "DIVISAO",
        origemId: atual.id,
        usuarioId: ctx.userId,
      });
      await repo.encerrarVinculos(tx, mover, "DIVISAO", ctx.userId);
      await repo.vincular(tx, novaVisitaId, mover);
      return { novaVisitaId };
    }),
  );
}

/**
 * FL-10 incluir pendências (RN-064, D-06 a): ocorrências `PENDENTE` do mesmo PMOC entram nesta visita
 * e saem da visita não iniciada em que estavam; continuam no mês previsto original (RN-031). A visita
 * que fica vazia segue o RN-065 (inferido): `A_AGENDAR` é excluída, `AGENDADA` é cancelada e notificada.
 */
export async function incluirPendencias(
  ctx: RequestContext,
  input: IncluirPendenciasInput,
  deps: VisitasDeps,
): Promise<{ incluidas: number; visitasEsvaziadas: number }> {
  exigirGestao(ctx);
  const v = incluirPendenciasSchema.parse(input);
  const escolhidas = [...new Set(v.ocorrencias)];
  if (escolhidas.length === 0) {
    throw new ErroVisitas("VALIDACAO", "Escolha ao menos uma pendência.", "ocorrencias");
  }
  return comRestricoes(() =>
    deps.db.withTransaction(ctx, async (tx) => {
      const atual = await visitaParaMudar(tx, v.id, v.rowVersion);
      const disponiveis = new Map(
        (await repo.pendenciasIncluiveis(tx, atual.pmocId, atual.id)).map((p) => [
          p.ocorrenciaId,
          p,
        ]),
      );
      if (escolhidas.some((o) => !disponiveis.has(o))) {
        throw new ErroVisitas(
          "VALIDACAO",
          "Uma das pendências escolhidas não está mais disponível. Recarregue a página.",
          "ocorrencias",
        );
      }
      // As visitas de origem travadas: o técnico não pode iniciá-las no meio da troca.
      const origens = [
        ...new Set(
          escolhidas.map((o) => disponiveis.get(o)?.visitaAtualId).filter((x): x is string => !!x),
        ),
      ];
      if ((await repo.travarNaoIniciadas(tx, origens)) !== origens.length) throw conflito();

      await repo.encerrarVinculos(tx, escolhidas, "MOVIDA_PARA_OUTRA_VISITA", ctx.userId);
      await repo.vincular(tx, atual.id, escolhidas);

      const vazias = await repo.visitasEsvaziadas(tx, origens);
      for (const x of vazias) {
        const destino = destinoDaVisitaVazia(x.estado);
        if (destino === "EXCLUIR")
          await repo.excluirVisitaVazia(tx, x.id, ctx.userId, MOTIVO_VAZIA);
        if (destino === "CANCELAR") {
          await repo.cancelarVisitaVazia(tx, x.id, MOTIVO_VAZIA);
          await repo.gravarHistorico(
            tx,
            x.id,
            null, // cancelamento automático (03 `visit.cancelled_by_user_id`)
            randomUUID(),
            [{ campo: "ESTADO", de: "AGENDADA", para: "CANCELADA" }],
            MOTIVO_VAZIA,
          );
          await repo.notificarVisita(
            tx,
            x.id,
            "VISITA_CANCELADA",
            textoCancelada(x.localNome, x.data, x.referencia),
            { data: x.data },
            x.tecnicoId ? [x.tecnicoId] : [],
          );
        }
      }
      return { incluidas: escolhidas.length, visitasEsvaziadas: vazias.length };
    }),
  );
}

/**
 * FL-10 visita avulsa (RN-063 [A VALIDAR]): visita `A_AGENDAR` (`origin = 'AVULSA'`) do PMOC emitido
 * do local, num mês de referência, com ocorrências desse mês sem visita ativa.
 */
export async function criarVisitaAvulsa(
  ctx: RequestContext,
  input: CriarVisitaAvulsaInput,
  deps: VisitasDeps,
): Promise<{ id: string }> {
  exigirGestao(ctx);
  const v = avulsaSchema.parse(input);
  const escolhidas = [...new Set(v.ocorrencias)];
  if (escolhidas.length === 0) {
    throw new ErroVisitas("VALIDACAO", "Escolha ao menos uma ocorrência.", "ocorrencias");
  }
  return comRestricoes(() =>
    deps.db.withTransaction(ctx, async (tx) => {
      const p = await repo.pmocEmitidoDoLocal(tx, v.localId);
      if (!p) throw new ErroVisitas("ESTADO", "Este local não tem PMOC emitido.", "localId");
      const referencia = await repo.referenciaDoMes(tx, p.pmocId, v.indice);
      if (!referencia) throw new ErroVisitas("VALIDACAO", "Mês de referência inválido.", "indice");
      const livres = new Set(
        (await repo.ocorrenciasLivresDoMes(tx, p.pmocId, v.indice)).map((o) => o.ocorrenciaId),
      );
      if (escolhidas.some((o) => !livres.has(o))) throw ocorrenciaOcupada();
      const id = await repo.criarVisita(tx, {
        pmocId: p.pmocId,
        localId: v.localId,
        indice: v.indice,
        referencia,
        origem: "AVULSA",
        origemId: null,
        usuarioId: ctx.userId,
      });
      await repo.vincular(tx, id, escolhidas);
      return { id };
    }),
  );
}

/** TL-131 "Incluir pendências": as que podem entrar nesta visita (só ADM). */
export async function listarPendenciasParaIncluir(
  ctx: RequestContext,
  visitaId: string,
  deps: VisitasDeps,
): Promise<repo.OcorrenciaParaEscolher[]> {
  exigirGestao(ctx);
  return deps.db.withTransaction(ctx, async (tx) => {
    const v = await repo.buscarVisitaDaAgenda(tx, visitaId, false);
    if (!v || !naoIniciadaNaAgenda(v.estado)) return [];
    return repo.pendenciasIncluiveis(tx, v.pmocId, v.id);
  });
}

/** TL-130 "Nova visita avulsa": locais com PMOC emitido e os meses de cada um (só ADM). */
export async function listarLocaisParaAvulsa(
  ctx: RequestContext,
  deps: VisitasDeps,
): Promise<repo.LocalParaAvulsa[]> {
  exigirGestao(ctx);
  return deps.db.withTransaction(ctx, (tx) => repo.locaisParaAvulsa(tx));
}

/** RN-063: ocorrências do mês sem visita ativa, para a visita avulsa (só ADM). */
export async function listarOcorrenciasParaAvulsa(
  ctx: RequestContext,
  f: { localId: string; indice: number },
  deps: VisitasDeps,
): Promise<repo.OcorrenciaParaEscolher[]> {
  exigirGestao(ctx);
  if (!uuidOuNulo(f.localId) || !Number.isInteger(f.indice) || f.indice < 1) return [];
  return deps.db.withTransaction(ctx, async (tx) => {
    const p = await repo.pmocEmitidoDoLocal(tx, f.localId);
    return p ? repo.ocorrenciasLivresDoMes(tx, p.pmocId, f.indice) : [];
  });
}

/** Teto de visitas no calendário de um mês (UI): acima disso, a tela pede para filtrar. */
export const VISITAS_NO_CALENDARIO = 1000;

/**
 * TL-130 visão Calendário (RF-18.7; DFT-18: mensal, filtrável por técnico): as visitas agendadas no
 * mês (`YYYY-MM`), com os mesmos filtros da lista exceto o período, que é o próprio mês.
 */
export async function listarAgendaDoMes(
  ctx: RequestContext,
  f: Omit<FiltrosBrutosDaAgenda, "de" | "ate" | "pagina">,
  mes: string,
  deps: VisitasDeps,
  agora = new Date(),
): Promise<{ linhas: LinhaDaAgendaNaTela[]; total: number; mes: string }> {
  exigirGestao(ctx);
  const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(mes) ? mes : hojeEmSaoPaulo(agora).slice(0, 7);
  const [a, n] = m.split("-").map(Number) as [number, number];
  const ultimo = new Date(Date.UTC(a, n, 0)).toISOString().slice(0, 10);
  const hoje = hojeEmSaoPaulo(agora);
  const r = await deps.db.withTransaction(ctx, (tx) =>
    repo.listarAgenda(tx, {
      estados: (f.estados ?? []).filter((e): e is EstadoVisita =>
        ESTADOS.includes(e as EstadoVisita),
      ),
      tecnicoId: uuidOuNulo(f.tecnicoId),
      clienteId: uuidOuNulo(f.clienteId),
      localId: uuidOuNulo(f.localId),
      de: `${m}-01`,
      ate: ultimo,
      mes: f.mes && /^\d{4}-(0[1-9]|1[0-2])$/.test(f.mes) ? f.mes : null,
      soAtrasadas: f.soAtrasadas === true,
      hoje,
      pagina: 1,
      porPagina: VISITAS_NO_CALENDARIO,
    }),
  );
  return {
    mes: m,
    total: r.total,
    linhas: r.linhas.map((l) => ({
      ...l,
      atrasada: visitaAtrasada(l.estado, l.data, l.inicio, hoje),
      foraDoMes: l.data !== null && !noMesDeReferencia(l.data, l.referencia),
    })),
  };
}

/** TL-300 / TL-301 (RF-32.1; FL-16): somente leitura, só o próprio CLIENTE (RN-161; CA-32.2). */
export async function visitasDoPortal(
  ctx: RequestContext,
  f: { aba: repo.AbaDoPortal; localId: string | null; pagina: number; porPagina: number },
  deps: VisitasDeps,
): Promise<{ total: number; linhas: repo.VisitaDoPortal[] } | null> {
  if (ctx.role !== "CLIENTE" || !ctx.clientId) return null;
  if (!can(ctx, "visita.ler", { clientId: ctx.clientId })) return null;
  return deps.db.withTransaction(ctx, (tx) =>
    repo.visitasDoPortal(tx, {
      aba: f.aba,
      localId: f.localId,
      limite: f.porPagina,
      deslocamento: (f.pagina - 1) * f.porPagina,
    }),
  );
}
