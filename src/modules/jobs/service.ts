import "server-only";
import { atualizarEstadosDosContratosNaTransacao } from "@/modules/clientes";
import { marcarPendentesNaTransacao } from "@/modules/cronograma";
import type { RequestContext } from "@/server/context";
import type { Database, Tx } from "@/server/db";
import {
  chaveDeFalha,
  codigoDoErro,
  DATA_ISO,
  type FalhaFinal,
  textoDeFalhaFinal,
} from "./domain/execucao";
import { j01Atrasado, PRAZO_PRONTIDAO_MS } from "./domain/saude";
import * as repo from "./repo";

/**
 * Jobs (05 §3.9; FL-18). Rodam só com o contexto `SISTEMA` (05 §4.2, item 6); a rota de cron confere
 * o `CRON_SECRET` (SEG-29b) e o processador da fila (J-07) chama estes serviços.
 */

export interface JobsDeps {
  db: Database;
}

export type CodigoErroJobs = "SEM_PERMISSAO" | "DATA_INVALIDA" | "SEM_RESPOSTA";

export class ErroJobs extends Error {
  constructor(
    readonly codigo: CodigoErroJobs,
    message: string,
  ) {
    super(message);
    this.name = "ErroJobs";
  }
}

/** Falha fechada: jobs não têm ação na matriz de permissões; só o ator `SISTEMA` os executa. */
function exigirSistema(ctx: RequestContext): void {
  if (ctx.role !== "SISTEMA") throw new ErroJobs("SEM_PERMISSAO", "Só o sistema executa jobs.");
}

/**
 * Executa `fn` numa transação e registra a execução em `job_run` (OBS-10) em transações à parte, para
 * a falha ficar gravada mesmo quando o trabalho é desfeito. Devolve o número de itens processados.
 */
async function executarRegistrado(
  ctx: RequestContext,
  deps: JobsDeps,
  nome: string,
  tentativa: number,
  fn: (tx: Tx) => Promise<number>,
): Promise<number> {
  const id = await deps.db.withTransaction(ctx, (tx) => repo.iniciarExecucao(tx, nome, tentativa));
  try {
    const itens = await deps.db.withTransaction(ctx, fn);
    await deps.db.withTransaction(ctx, (tx) =>
      repo.finalizarExecucao(tx, id, { status: "SUCESSO", itens, erro: null }),
    );
    return itens;
  } catch (e) {
    await deps.db.withTransaction(ctx, (tx) =>
      repo.finalizarExecucao(tx, id, { status: "FALHA", itens: null, erro: codigoDoErro(e) }),
    );
    throw e;
  }
}

export interface ResultadoDiario {
  /** J-01: ocorrências que passaram a `PENDENTE` (RN-029). */
  pendentes: number;
  /** J-01: notificações `OCORRENCIAS_PENDENTES` criadas (RN-106). */
  notificacoes: number;
  /** J-02: contratos com estado recalculado (RN-142). */
  contratos: number;
  /** J-02: PMOCs que viraram `HISTORICO` com o contrato encerrado (RN-014). */
  pmocsHistoricos: number;
}

/**
 * Processamento diário (FL-18; J-01 e J-02, às 00:05 de São Paulo). J-03 não tem passo próprio: o
 * estado do certificado é calculado na leitura (RN-153, decisão C9). Cada job roda na sua transação e
 * independe do outro; se algum falhar, o erro sobe depois de os dois tentarem, e a nova tentativa da
 * fila refaz tudo sem duplicar (idempotente: RN-029 usa `due_date < hoje`; E-18.2).
 */
export async function processamentoDiario(
  ctx: RequestContext,
  deps: JobsDeps,
  entrada: { hoje: string; tentativa: number },
): Promise<ResultadoDiario> {
  exigirSistema(ctx);
  if (!DATA_ISO.test(entrada.hoje))
    throw new ErroJobs("DATA_INVALIDA", "Data do processamento inválida.");
  const { hoje, tentativa } = entrada;
  const r: ResultadoDiario = { pendentes: 0, notificacoes: 0, contratos: 0, pmocsHistoricos: 0 };
  const erros: unknown[] = [];
  try {
    await executarRegistrado(ctx, deps, "J-01", tentativa, async (tx) => {
      const p = await marcarPendentesNaTransacao(tx, hoje);
      r.pendentes = p.ocorrencias;
      r.notificacoes = p.notificacoes;
      return p.ocorrencias;
    });
  } catch (e) {
    erros.push(e);
  }
  try {
    await executarRegistrado(ctx, deps, "J-02", tentativa, async (tx) => {
      const c = await atualizarEstadosDosContratosNaTransacao(tx, hoje);
      r.contratos = c.alterados;
      r.pmocsHistoricos = c.pmocsHistoricos;
      return c.alterados;
    });
  } catch (e) {
    erros.push(e);
  }
  if (erros.length === 1) throw erros[0];
  if (erros.length > 1) throw new AggregateError(erros, "Processamento diário falhou");
  return r;
}

/** Leitura de `job_run` (testes; tela "Saúde do sistema" é Depois, OBS-11). */
export function ultimasExecucoes(
  ctx: RequestContext,
  deps: JobsDeps,
  nome: string,
  limite = 10,
): Promise<repo.Execucao[]> {
  exigirSistema(ctx);
  return deps.db.withTransaction(ctx, (tx) => repo.ultimasExecucoes(tx, nome, limite));
}

/**
 * 06 OBS-51 (`/api/health/ready`): o banco responde em até 2 s? `degraded` diz se o J-01 esperado
 * (DSP-06) já rodou; o detalhe não sai na resposta pública. Erro ou demora = exceção (a rota devolve 503).
 */
export async function verificarProntidao(
  ctx: RequestContext,
  deps: JobsDeps,
  agora: Date,
): Promise<{ degraded: boolean }> {
  exigirSistema(ctx);
  const leitura = deps.db.withTransaction(ctx, (tx) => repo.prontidao(tx, PRAZO_PRONTIDAO_MS));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<never>((_, rejeitar) => {
    timer = setTimeout(
      () => rejeitar(new ErroJobs("SEM_RESPOSTA", "O banco não respondeu a tempo.")),
      PRAZO_PRONTIDAO_MS,
    );
  });
  try {
    const { ultimoJ01 } = await Promise.race([leitura, prazo]);
    return { degraded: j01Atrasado(agora, ultimoJ01) };
  } finally {
    clearTimeout(timer);
    leitura.catch(() => {}); // a leitura que perdeu a corrida não vira rejeição solta
  }
}

/**
 * J-07 (OBS-10): registra a chamada do processador da fila que processou algum job ou teve falha. A
 * chamada que encontrou a fila vazia (FIN-08) não grava: seriam 1.440 linhas por dia sem informação.
 */
export async function registrarChamadaDaFila(
  ctx: RequestContext,
  deps: JobsDeps,
  r: { iniciadoEm: Date; processados: number; falhas: number; erro: string | null },
): Promise<boolean> {
  exigirSistema(ctx);
  if (r.processados === 0 && r.falhas === 0 && r.erro === null) return false;
  await deps.db.withTransaction(ctx, (tx) =>
    repo.registrarConcluida(tx, {
      nome: "J-07",
      iniciadoEm: r.iniciadoEm,
      status: r.falhas > 0 || r.erro !== null ? "FALHA" : "SUCESSO",
      itens: r.processados,
      erro: r.erro ?? (r.falhas > 0 ? `FALHAS_${r.falhas}` : null),
    }),
  );
  return true;
}

/**
 * 05 §3.9 / 06 OBS-36: falha final de um job da fila (esgotou as tentativas) → notificação
 * `JOB_FALHOU` aos ADMs, uma vez por job. O evento no Sentry entra quando o Sentry for configurado
 * (Etapa 10); até lá, o log de erro do processador.
 */
export async function notificarFalhaFinal(
  ctx: RequestContext,
  deps: JobsDeps,
  f: FalhaFinal,
): Promise<number> {
  exigirSistema(ctx);
  const texto = textoDeFalhaFinal(f);
  return deps.db.withTransaction(ctx, (tx) =>
    repo.notificarFalha(tx, {
      ...texto,
      payload: { fila: f.fila, jobId: f.jobId, tentativas: f.tentativas, codigo: f.codigo },
      chave: chaveDeFalha(f),
    }),
  );
}
