/**
 * Spike S-03 (docs/05 §10.4): pg-boss acionado por cron, sem worker permanente. Critério: job executa uma
 * vez, com novas tentativas, sem conexões penduradas. Parte local (Postgres do global-setup); a parte com a
 * conexão direta do Supabase fica pendente até existir o projeto.
 *
 * Desenho conferido: o esquema `pgboss` e as filas são criados pelo dono do banco (como numa migração,
 * MG-01); o processador roda como `app_rw` com `supervise`, `schedule` e `migrate` desligados (J-07,
 * FIN-08: encerra ao esvaziar a fila).
 */
import { execFileSync } from "node:child_process";
import { getConstructionPlans, PgBoss, type Queue } from "pg-boss";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { APP_NAME_FILA, type Handler, processarFila, SCHEMA_FILA } from "./s03/fila";

const ownerUrl = inject("dbOwnerUrl");
const appUrl = inject("dbAppUrl");
const admin = postgres(inject("dbAdminUrl"), { max: 1, onnotice: () => {} });

const esperar = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Instância de curta duração, como a de uma Server Action que só enfileira. */
async function comBoss<T>(url: string, fn: (b: PgBoss) => Promise<T>): Promise<T> {
  const b = new PgBoss({
    connectionString: url,
    schema: SCHEMA_FILA,
    application_name: "pmoc-produtor",
    max: 1,
    supervise: false,
    schedule: false,
    migrate: false,
    createSchema: false,
  });
  await b.start();
  try {
    return await fn(b);
  } finally {
    await b.stop({ graceful: true, close: true, timeout: 5_000 });
  }
}

let seq = 0;
/** Fila nova por teste (criada pelo dono, como uma migração faria). */
async function novaFila(opcoes: Omit<Queue, "name"> = {}): Promise<string> {
  const nome = `s03_${++seq}_${Date.now()}`;
  await comBoss(ownerUrl, (b) => b.createQueue(nome, opcoes));
  return nome;
}

const conexoesFila = async () =>
  Number(
    (
      await admin`SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = ${APP_NAME_FILA}`
    )[0]?.n,
  );

beforeAll(async () => {
  const owner = postgres(ownerUrl, { max: 1, onnotice: () => {} });
  try {
    await owner.unsafe(getConstructionPlans(SCHEMA_FILA));
    await owner.unsafe(`
      GRANT USAGE ON SCHEMA ${SCHEMA_FILA} TO app_rw;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${SCHEMA_FILA} TO app_rw;
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${SCHEMA_FILA} TO app_rw;
      GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA ${SCHEMA_FILA} TO app_rw;
      ALTER DEFAULT PRIVILEGES IN SCHEMA ${SCHEMA_FILA}
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_rw;
    `);
  } finally {
    await owner.end();
  }
});

afterAll(async () => {
  await admin.end();
});

describe("S-03 – pg-boss sob demanda (J-07)", () => {
  it("fila vazia: a chamada do cron encerra na hora (FIN-08)", async () => {
    const fila = await novaFila();
    const r = await processarFila({
      connectionString: appUrl,
      handlers: { [fila]: async () => {} },
    });
    console.log(`S-03 fila vazia: ${r.ms} ms`);
    expect(r).toMatchObject({ processados: 0, falhas: 0, motivo: "FILA_VAZIA" });
    expect(r.ms).toBeLessThan(3_000);
  });

  it("cada job executa uma vez, mesmo com duas chamadas do cron ao mesmo tempo", async () => {
    const fila = await novaFila();
    await comBoss(appUrl, async (b) => {
      for (let i = 0; i < 30; i++) await b.send(fila, { i });
    });
    const vezes = new Map<number, number>();
    const h: Handler = async (job) => {
      const i = job.data.i as number;
      vezes.set(i, (vezes.get(i) ?? 0) + 1);
      await esperar(10);
    };
    const [a, b] = await Promise.all([
      processarFila({ connectionString: appUrl, handlers: { [fila]: h } }),
      processarFila({ connectionString: appUrl, handlers: { [fila]: h } }),
    ]);
    console.log(`S-03 concorrência: ${a.processados} + ${b.processados} jobs`);
    expect(a.processados + b.processados).toBe(30);
    expect(vezes.size).toBe(30);
    expect([...vezes.values()].every((n) => n === 1)).toBe(true);
  });

  it("singletonKey numa fila exclusive: o mesmo job enfileirado duas vezes vira um só", async () => {
    const fila = await novaFila({ policy: "exclusive" });
    const chave = "visit_report:00000000-0000-0000-0000-000000000001";
    const [id1, id2] = await comBoss(appUrl, async (b) => [
      await b.send(fila, {}, { singletonKey: chave }),
      await b.send(fila, {}, { singletonKey: chave }),
    ]);
    expect(id1).toBeTruthy();
    expect(id2).toBeNull();
    const r = await processarFila({
      connectionString: appUrl,
      handlers: { [fila]: async () => {} },
    });
    expect(r.processados).toBe(1);
    // Depois de concluído, a chave volta a aceitar um job novo.
    const id3 = await comBoss(appUrl, (b) => b.send(fila, {}, { singletonKey: chave }));
    expect(id3).toBeTruthy();
  });

  it("até 3 tentativas com espera crescente; depois o job fica failed", async () => {
    const fila = await novaFila({
      retryLimit: 2,
      retryDelay: 1,
      retryBackoff: true,
      retryDelayMax: 4,
    });
    const id = await comBoss(appUrl, (b) => b.send(fila, {}));
    if (!id) throw new Error("job não enfileirado");
    const tentativas: number[] = [];
    const h: Handler = async () => {
      tentativas.push(Date.now());
      throw new Error("falha simulada");
    };
    const limite = Date.now() + 30_000;
    let estado: string | undefined;
    while (Date.now() < limite) {
      await processarFila({ connectionString: appUrl, handlers: { [fila]: h } });
      const job = await comBoss(appUrl, (b) => b.getJobById(fila, id));
      estado = job?.state;
      if (estado === "failed") break;
      await esperar(250); // o cron real chama a cada minuto
    }
    const esperas = tentativas.slice(1).map((t, i) => t - (tentativas[i] as number));
    console.log(`S-03 tentativas: ${tentativas.length}, esperas ${esperas.join(" / ")} ms`);
    expect(estado).toBe("failed");
    expect(tentativas).toHaveLength(3);
    for (const e of esperas) expect(e).toBeGreaterThanOrEqual(900);
  });

  it("falha uma vez e depois conclui: completed com retryCount 1", async () => {
    const fila = await novaFila({ retryLimit: 2, retryDelay: 1 });
    const id = await comBoss(appUrl, (b) => b.send(fila, {}));
    if (!id) throw new Error("job não enfileirado");
    let chamadas = 0;
    const h: Handler = async () => {
      if (++chamadas === 1) throw new Error("falha passageira");
    };
    const limite = Date.now() + 15_000;
    let job: Awaited<ReturnType<PgBoss["getJobById"]>> = null;
    while (Date.now() < limite) {
      await processarFila({ connectionString: appUrl, handlers: { [fila]: h } });
      job = await comBoss(appUrl, (b) => b.getJobById(fila, id));
      if (job?.state === "completed") break;
      await esperar(250);
    }
    expect(job?.state).toBe("completed");
    expect(job?.retryCount).toBe(1);
    expect(chamadas).toBe(2);
  });

  it("prazo: para no limite e deixa o resto para a próxima chamada", async () => {
    const fila = await novaFila();
    await comBoss(appUrl, async (b) => {
      for (let i = 0; i < 20; i++) await b.send(fila, { i });
    });
    const h: Handler = () => esperar(100);
    const r1 = await processarFila({
      connectionString: appUrl,
      handlers: { [fila]: h },
      prazoMs: 500,
    });
    expect(r1.motivo).toBe("PRAZO");
    expect(r1.processados).toBeGreaterThan(0);
    expect(r1.processados).toBeLessThan(20);
    const r2 = await processarFila({ connectionString: appUrl, handlers: { [fila]: h } });
    expect(r2.motivo).toBe("FILA_VAZIA");
    expect(r1.processados + r2.processados).toBe(20);
  });

  it("job pego por uma chamada que morreu: volta à fila depois de expirar", async () => {
    const fila = await novaFila({ expireInSeconds: 1, retryLimit: 2, retryDelay: 0 });
    const id = await comBoss(appUrl, (b) => b.send(fila, {}));
    // Simula a função derrubada no meio: busca o job e nunca conclui.
    await comBoss(appUrl, (b) => b.fetch(fila));
    await esperar(2_500);
    let feitos = 0;
    const limite = Date.now() + 15_000;
    let estado: string | undefined;
    while (Date.now() < limite) {
      const r = await processarFila({
        connectionString: appUrl,
        handlers: { [fila]: async () => {} },
      });
      feitos += r.processados;
      estado = (await comBoss(appUrl, (b) => b.getJobById(fila, id as string)))?.state;
      if (estado === "completed") break;
      await esperar(500);
    }
    console.log(`S-03 job expirado: estado final ${estado}`);
    expect(estado).toBe("completed");
    expect(feitos).toBe(1);
  });

  it("sem conexões penduradas: nenhuma conexão do processador depois de cada chamada", async () => {
    const fila = await novaFila();
    for (let i = 0; i < 5; i++) {
      await comBoss(appUrl, (b) => b.send(fila, { i }));
      await processarFila({ connectionString: appUrl, handlers: { [fila]: async () => {} } });
    }
    await esperar(200);
    expect(await conexoesFila()).toBe(0);
  });

  it("o processo da chamada termina sozinho (nenhum timer segura o event loop)", async () => {
    const fila = await novaFila();
    await comBoss(appUrl, (b) => b.send(fila, {}));
    const inicio = Date.now();
    const saida = execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/spikes/s03/rodar.ts", appUrl, fila],
      { encoding: "utf8", timeout: 30_000 },
    );
    const ms = Date.now() - inicio;
    console.log(`S-03 processo próprio: terminou em ${ms} ms; ${saida.trim()}`);
    expect(JSON.parse(saida.trim().split("\n").at(-1) as string)).toMatchObject({ processados: 1 });
    expect(await conexoesFila()).toBe(0);
  });
});
