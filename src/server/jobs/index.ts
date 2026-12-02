import "server-only";
import { randomUUID } from "node:crypto";
import { hojeEmSaoPaulo } from "@/lib/hoje";
import { type FalhaFinal, notificarFalhaFinal, processamentoDiario } from "@/modules/jobs";
import { systemContext } from "../context";
import type { Database } from "../db";
import type { Env } from "../env";
import { enviarHeartbeat } from "../heartbeat";
import { enfileirar, FILAS, type Fila, type HandlerDeJob } from "./fila";

export { recusaCron } from "./cron";
export {
  APP_NAME_FILA,
  enfileirar,
  FILAS,
  type Fila,
  type HandlerDeJob,
  PRAZO_FILA_MS,
  processarFila,
  type ResultadoFila,
  SCHEMA_FILA,
} from "./fila";

/** 05 §3.9 (S-03): o pg-boss usa a conexão direta; sem ela (desenvolvimento), a mesma do app. */
export const urlDaFila = (env: Pick<Env, "DATABASE_DIRECT_URL" | "DATABASE_URL">) =>
  env.DATABASE_DIRECT_URL ?? env.DATABASE_URL;

/**
 * Cron diário (J-01, 00:05 de São Paulo): enfileira o processamento do dia. A `singletonKey` com a
 * data, numa fila `exclusive`, faz o cron repetido no mesmo dia não duplicar (S-03).
 */
export function agendarProcessamentoDiario(
  url: string,
  agora = new Date(),
): Promise<string | null> {
  const hoje = hojeEmSaoPaulo(agora);
  return enfileirar(url, FILAS.DIARIO, { hoje }, { singletonKey: `diario:${hoje}` });
}

/**
 * O que cada fila executa (J-07). Cada job roda com o contexto `SISTEMA` (05 §4.2, item 6). O
 * processamento diário avisa o monitor do J-01 (06 §6.5, monitor 3) só quando termina sem erro.
 */
export function handlersDaFila(
  db: Database,
  opcoes: { heartbeatJ01?: string } = {},
): Record<Fila, HandlerDeJob> {
  return {
    [FILAS.DIARIO]: async (job) => {
      await processamentoDiario(
        systemContext(randomUUID(), "Processamento diário (FL-18)"),
        { db },
        { hoje: String(job.data.hoje), tentativa: job.retryCount + 1 },
      );
      await enviarHeartbeat(opcoes.heartbeatJ01, "J-01");
    },
  };
}

/** 05 §3.9 / 06 OBS-36: falha final de um job → `JOB_FALHOU` aos ADMs (como `SISTEMA`). */
export function aoFalharDeVez(db: Database) {
  return (f: FalhaFinal) =>
    notificarFalhaFinal(systemContext(randomUUID(), "Falha final de job (OBS-36)"), { db }, f);
}
