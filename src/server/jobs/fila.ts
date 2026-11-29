import "server-only";
import { type Job, PgBoss, type SendOptions } from "pg-boss";
import { codigoDoErro } from "@/modules/jobs";

/**
 * Fila de jobs (05 §3.9; ADR-01) no próprio Postgres, sem worker permanente (S-03). O esquema e as
 * filas vêm da migração `0017_fila.sql`; aqui a instância liga sempre com `migrate: false`.
 */

export const SCHEMA_FILA = "pgboss";
export const APP_NAME_FILA = "pmoc-fila";

/** Filas criadas por migração (`0017_fila.sql`). */
export const FILAS = { DIARIO: "diario" } as const;
export type Fila = (typeof FILAS)[keyof typeof FILAS];

export type HandlerDeJob = (job: Job<Record<string, unknown>>) => Promise<void>;

function novaInstancia(connectionString: string, appName: string, max: number): PgBoss {
  return new PgBoss({
    connectionString,
    schema: SCHEMA_FILA,
    application_name: appName,
    max,
    // Sem worker permanente: nada de timers de manutenção, agendador próprio ou LISTEN (S-03).
    supervise: false,
    schedule: false,
    migrate: false,
    createSchema: false,
  });
}

/** Enfileira um job numa conexão de curta duração. Devolve `null` se a `singletonKey` já está na fila. */
export async function enfileirar(
  connectionString: string,
  fila: Fila,
  dados: Record<string, unknown>,
  opcoes: SendOptions = {},
): Promise<string | null> {
  const boss = novaInstancia(connectionString, "pmoc-produtor", 1);
  await boss.start();
  try {
    return await boss.send(fila, dados, opcoes);
  } finally {
    await boss.stop({ graceful: true, close: true, timeout: 5_000 });
  }
}

export interface ResultadoFila {
  processados: number;
  falhas: number;
  ms: number;
  motivo: "FILA_VAZIA" | "PRAZO";
}

/** J-07: prazo de cada chamada (06 FIN-08; AF-20), abaixo dos 800 s da função. */
export const PRAZO_FILA_MS = 700_000;

/**
 * J-07 (05 §3.9; 06 FIN-08; AF-20): uma chamada do cron. Roda a manutenção (devolve à fila o job que
 * ficou `active` numa chamada derrubada; S-03), busca um job por vez em cada fila até todas
 * esvaziarem ou até o prazo, conclui ou registra a falha (o pg-boss faz as novas tentativas) e
 * desliga, fechando as conexões.
 */
export async function processarFila(opcoes: {
  connectionString: string;
  handlers: Partial<Record<Fila, HandlerDeJob>>;
  prazoMs?: number;
}): Promise<ResultadoFila> {
  const inicio = Date.now();
  const prazo = inicio + (opcoes.prazoMs ?? PRAZO_FILA_MS);
  const boss = novaInstancia(opcoes.connectionString, APP_NAME_FILA, 2);
  const erros: unknown[] = [];
  boss.on("error", (e) => erros.push(e));
  await boss.start();
  let processados = 0;
  let falhas = 0;
  let motivo: ResultadoFila["motivo"] = "FILA_VAZIA";
  const filas = Object.entries(opcoes.handlers) as [Fila, HandlerDeJob][];
  try {
    for (const [fila] of filas) await boss.supervise(fila);
    for (;;) {
      if (Date.now() >= prazo) {
        motivo = "PRAZO";
        break;
      }
      let algum = false;
      for (const [fila, handler] of filas) {
        const [job] = await boss.fetch<Record<string, unknown>>(fila, { batchSize: 1 });
        if (!job) continue;
        algum = true;
        try {
          await handler(job);
          await boss.complete(fila, job.id);
          processados++;
        } catch (e) {
          // Só o código do erro vai para o pg-boss e o log: a mensagem pode trazer dado pessoal.
          const codigo = codigoDoErro(e);
          await boss.fail(fila, job.id, { erro: codigo });
          console.error(
            `[fila] job ${fila} ${job.id} falhou: ${codigo} (tentativa ${job.retryCount + 1})`,
          );
          falhas++;
        }
      }
      if (!algum) break; // FIN-08: fila vazia → encerra na hora
    }
  } finally {
    await boss.stop({ graceful: true, close: true, timeout: 5_000 });
  }
  if (erros.length > 0) throw new AggregateError(erros, "pg-boss emitiu erro");
  return { processados, falhas, ms: Date.now() - inicio, motivo };
}
