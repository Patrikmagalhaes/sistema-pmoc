/**
 * Spike S-03 (docs/05 §3.9, J-07; 06 FIN-08; AF-20): processador da fila acionado pelo cron, sem worker
 * permanente. Cada chamada liga o pg-boss sem manutenção nem agendador próprios, busca jobs até a fila
 * esvaziar (ou até o prazo de 700 s), conclui ou falha cada um e desliga, fechando as conexões.
 */
import { type Job, PgBoss } from "pg-boss";

export const SCHEMA_FILA = "pgboss";
export const APP_NAME_FILA = "pmoc-fila";

export type Handler = (job: Job<Record<string, unknown>>) => Promise<void>;

export type Resultado = {
  processados: number;
  falhas: number;
  ms: number;
  motivo: "FILA_VAZIA" | "PRAZO";
};

export async function processarFila(opcoes: {
  connectionString: string;
  handlers: Record<string, Handler>;
  prazoMs?: number;
}): Promise<Resultado> {
  const inicio = Date.now();
  const prazo = inicio + (opcoes.prazoMs ?? 700_000);
  const boss = new PgBoss({
    connectionString: opcoes.connectionString,
    schema: SCHEMA_FILA,
    application_name: APP_NAME_FILA,
    max: 2,
    // Sem worker permanente: nada de timers de manutenção, agendador ou LISTEN.
    supervise: false,
    schedule: false,
    // O esquema vem de migração (MG-01), nunca da aplicação em execução.
    migrate: false,
    createSchema: false,
  });
  const erros: unknown[] = [];
  boss.on("error", (e) => erros.push(e));
  await boss.start();
  let processados = 0;
  let falhas = 0;
  let motivo: Resultado["motivo"] = "FILA_VAZIA";
  try {
    // Manutenção sob demanda (com `supervise: false` ninguém mais a roda): devolve à fila o job que
    // expirou em `active` (chamada anterior derrubada no meio) e limpa os antigos.
    for (const fila of Object.keys(opcoes.handlers)) await boss.supervise(fila);
    for (;;) {
      if (Date.now() >= prazo) {
        motivo = "PRAZO";
        break;
      }
      let algum = false;
      for (const [fila, handler] of Object.entries(opcoes.handlers)) {
        const [job] = await boss.fetch<Record<string, unknown>>(fila, { batchSize: 1 });
        if (!job) continue;
        algum = true;
        try {
          await handler(job);
          await boss.complete(fila, job.id);
          processados++;
        } catch (e) {
          await boss.fail(fila, job.id, { message: e instanceof Error ? e.message : String(e) });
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
