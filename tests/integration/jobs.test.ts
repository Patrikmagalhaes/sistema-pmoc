/**
 * Etapa 5 – processamento diário (FL-18; J-01, J-02) e a fila sem worker permanente (05 §3.9; J-07;
 * S-03). RN-029, RN-106, RN-142, RN-014, RN-141; E-18.1, E-18.2; 06 OBS-10, FIN-08.
 *
 * Os testes rodam em sequência sobre o mesmo banco: cada processamento alcança todas as ocorrências
 * do banco, como o job real.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { cancelarContrato } from "../../src/modules/clientes";
import {
  notificarFalhaFinal,
  processamentoDiario,
  ultimasExecucoes,
  verificarProntidao,
} from "../../src/modules/jobs";
import {
  agendarProcessamentoDiario,
  aoFalharDeVez,
  enfileirar,
  handlersDaFila,
  processarFila,
} from "../../src/server/jobs";
import { type AmbienteDeEmissao, prepararEmissao } from "./fixture-emissao";
import { admCtx, clientCtx, sysCtx, technicianCtx } from "./helpers";

const AGORA = new Date("2026-11-10T12:00:00Z");
const NOME_DB = "pmoc_jobs";

let amb: AmbienteDeEmissao;
let appUrl: string;
/** Contrato 2026-11 a 2027-10, PMOC emitido, 1 equipamento com atividade mensal. */
let emitido: { pmocId: string; localId: string };
/** Contrato que começa em 2027-01-01 (`A_INICIAR` na criação). */
let futuro: { contratoId: string };
/** Contrato futuro cancelado: `CANCELADO` prevalece sobre as datas (RN-144). */
let cancelado: { contratoId: string };
let admInativo: string;

const dias = (d: string) => ({ hoje: d, tentativa: 1 });

async function estadosDoMes(pmocId: string, mes: number) {
  return (await amb.owner`SELECT status, to_char(pending_since, 'YYYY-MM-DD') AS desde
    FROM occurrence WHERE pmoc_id = ${pmocId} AND month_index = ${mes}`) as unknown as {
    status: string;
    desde: string | null;
  }[];
}

async function notificacoesDePendencia() {
  return (await amb.owner`SELECT recipient_user_id AS para, title, body, entity_type, entity_id,
      payload, dedupe_key FROM notification WHERE event_type = 'OCORRENCIAS_PENDENTES'
    ORDER BY dedupe_key, recipient_user_id`) as unknown as {
    para: string;
    title: string;
    body: string;
    entity_type: string;
    entity_id: string;
    payload: { mes: string; quantidade: number };
    dedupe_key: string;
  }[];
}

const situacao = async (contratoId: string) =>
  ((await amb.owner`SELECT status FROM contract WHERE id = ${contratoId}`)[0] as { status: string })
    .status;

const contratoDoPmoc = async (pmocId: string) =>
  ((await amb.owner`SELECT contract_id AS id FROM pmoc WHERE id = ${pmocId}`)[0] as { id: string })
    .id;

beforeAll(async () => {
  amb = await prepararEmissao(NOME_DB, AGORA);
  const u = new URL(inject("dbAppUrl"));
  u.pathname = `/${NOME_DB}`;
  appUrl = u.toString();

  const tipo = await amb.novoTipo("JOB", ["MM"]);
  const c1 = await amb.cenario([tipo]);
  await amb.emitir(c1.pmocId);
  emitido = { pmocId: c1.pmocId, localId: c1.localId };

  const c2 = await amb.cenario([tipo], { inicio: "2027-01-01", fim: "2027-12-31" });
  futuro = { contratoId: await contratoDoPmoc(c2.pmocId) };

  const c3 = await amb.cenario([tipo], { inicio: "2027-01-01", fim: "2027-12-31" });
  cancelado = { contratoId: await contratoDoPmoc(c3.pmocId) };
  const [rv] = (await amb.owner`SELECT row_version AS v FROM contract
    WHERE id = ${cancelado.contratoId}`) as unknown as { v: number }[];
  await cancelarContrato(
    admCtx(),
    { id: cancelado.contratoId, rowVersion: rv?.v ?? 0, data: "2027-01-01", motivo: "Desistência" },
    amb.deps,
  );

  // RN-141: ADM inativo não recebe notificação.
  admInativo = "00000000-0000-4000-8000-0000000000a2";
  await amb.comoSistema(async (tx) => {
    await tx`INSERT INTO auth_user (id, name, email) VALUES ('auth-adm2', 'ADM Inativo', 'adm2@teste.test')`;
    await tx`INSERT INTO app_user (id, name, email, auth_user_id, role, status, inactivated_at)
      VALUES (${admInativo}, 'ADM Inativo', 'adm2@teste.test', 'auth-adm2', 'ADM', 'INATIVO', now())`;
  });
}, 300_000);

afterAll(async () => {
  await amb?.encerrar();
});

describe("processamento diário (FL-18)", () => {
  it("só o SISTEMA executa; ADM, TECNICO e CLIENTE recebem SEM_PERMISSAO", async () => {
    for (const ctx of [admCtx(), technicianCtx(), clientCtx("A")]) {
      const e = await processamentoDiario(ctx, amb.deps, dias("2026-12-01")).catch((x) => x);
      expect((e as { codigo?: string }).codigo).toBe("SEM_PERMISSAO");
    }
    const e = await processamentoDiario(sysCtx(), amb.deps, dias("01/12/2026")).catch((x) => x);
    expect((e as { codigo?: string }).codigo).toBe("DATA_INVALIDA");
    expect(await estadosDoMes(emitido.pmocId, 1)).toEqual([{ status: "PREVISTA", desde: null }]);
  });

  it("no dia do vencimento nada muda (RN-029: só a partir do dia seguinte)", async () => {
    const r = await processamentoDiario(sysCtx(), amb.deps, dias("2026-11-30"));
    expect(r.pendentes).toBe(0);
    expect(await estadosDoMes(emitido.pmocId, 1)).toEqual([{ status: "PREVISTA", desde: null }]);
  });

  it("RN-029 e RN-106: vencida vira PENDENTE; uma notificação por local e mês para cada ADM ATIVO", async () => {
    const r = await processamentoDiario(sysCtx(), amb.deps, dias("2026-12-01"));
    expect(r).toMatchObject({ pendentes: 1, notificacoes: 1 });
    expect(await estadosDoMes(emitido.pmocId, 1)).toEqual([
      { status: "PENDENTE", desde: "2026-12-01" },
    ]);
    expect(await estadosDoMes(emitido.pmocId, 2)).toEqual([{ status: "PREVISTA", desde: null }]);
    const n = await notificacoesDePendencia();
    expect(n).toEqual([
      {
        para: admCtx().userId,
        title: "Ocorrências pendentes",
        body: "1 ocorrência de Unidade prevista para 11/2026 ficou pendente.",
        entity_type: "site",
        entity_id: emitido.localId,
        payload: { mes: "2026-11", quantidade: 1 },
        dedupe_key: `pendencias:${emitido.localId}:2026-11`,
      },
    ]);
    expect(n.some((x) => x.para === admInativo)).toBe(false);
  });

  it("E-18.2: reprocessar o mesmo dia não muda nada nem repete a notificação", async () => {
    const r = await processamentoDiario(sysCtx(), amb.deps, dias("2026-12-01"));
    expect(r).toMatchObject({ pendentes: 0, notificacoes: 0, contratos: 0 });
    expect(await notificacoesDePendencia()).toHaveLength(1);
  });

  it("E-18.2: pendência nova no mesmo local e mês não repete a notificação e não derruba o job", async () => {
    // Por fora (dono, sem o gatilho de transição): a ocorrência volta a PREVISTA, como se fosse nova.
    await amb.comoSistema(async (tx) => {
      await tx`ALTER TABLE occurrence DISABLE TRIGGER occurrence_status`;
      await tx`UPDATE occurrence SET status = 'PREVISTA', pending_since = NULL
        WHERE pmoc_id = ${emitido.pmocId} AND month_index = 1`;
      await tx`ALTER TABLE occurrence ENABLE TRIGGER occurrence_status`;
    });
    const r = await processamentoDiario(sysCtx(), amb.deps, dias("2026-12-01"));
    expect(r).toMatchObject({ pendentes: 1, notificacoes: 0 });
    expect(await estadosDoMes(emitido.pmocId, 1)).toEqual([
      { status: "PENDENTE", desde: "2026-12-01" },
    ]);
    expect(await notificacoesDePendencia()).toHaveLength(1);
  });

  it("RN-142: contrato A_INICIAR passa a VIGENTE no dia do início; CANCELADO não muda", async () => {
    expect(await situacao(futuro.contratoId)).toBe("A_INICIAR");
    const r = await processamentoDiario(sysCtx(), amb.deps, dias("2027-01-01"));
    expect(r.contratos).toBe(1);
    expect(r.pendentes).toBe(1); // dezembro (vence 2026-12-31)
    expect(await situacao(futuro.contratoId)).toBe("VIGENTE");
    expect(await situacao(cancelado.contratoId)).toBe("CANCELADO");
  });

  it("E-18.1: depois de dias sem rodar, alcança todas as vencidas (due_date < hoje)", async () => {
    const r = await processamentoDiario(sysCtx(), amb.deps, dias("2027-04-01"));
    // janeiro, fevereiro e março do PMOC emitido (dezembro já foi no passo anterior)
    expect(r.pendentes).toBe(3);
    for (const mes of [3, 4, 5]) {
      expect((await estadosDoMes(emitido.pmocId, mes))[0]?.status).toBe("PENDENTE");
    }
    expect((await estadosDoMes(emitido.pmocId, 6))[0]?.status).toBe("PREVISTA");
    const meses = (await notificacoesDePendencia()).map((x) => x.payload.mes);
    expect(meses).toEqual(["2026-11", "2026-12", "2027-01", "2027-02", "2027-03"]);
  });

  it("RN-014: contrato que encerra leva o PMOC vivo para HISTORICO", async () => {
    const contratoId = await contratoDoPmoc(emitido.pmocId);
    const r = await processamentoDiario(sysCtx(), amb.deps, dias("2027-11-01"));
    expect(r).toMatchObject({ pendentes: 7, contratos: 1, pmocsHistoricos: 1 });
    expect(await situacao(contratoId)).toBe("ENCERRADO");
    const [p] =
      (await amb.owner`SELECT status FROM pmoc WHERE id = ${emitido.pmocId}`) as unknown as {
        status: string;
      }[];
    expect(p?.status).toBe("HISTORICO");
  });

  it("OBS-10: cada execução fica em job_run com situação, tentativa e itens", async () => {
    const j01 = await ultimasExecucoes(sysCtx(), amb.deps, "J-01", 20);
    const j02 = await ultimasExecucoes(sysCtx(), amb.deps, "J-02", 20);
    // 30/11, 01/12 (três vezes), 01/01, 01/04 e 01/11; as recusadas não chegam a gravar
    expect(j01).toHaveLength(7);
    expect(j01.every((e) => e.status === "SUCESSO" && e.tentativa === 1)).toBe(true);
    expect(j02.every((e) => e.status === "SUCESSO")).toBe(true);
    expect(j01[0]?.itens).toBe(7);
  });

  it("falha no J-01: nada do J-01 é gravado, job_run registra FALHA e o J-02 roda mesmo assim", async () => {
    await amb.owner.unsafe(`CREATE FUNCTION teste_falha_j01() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'falha simulada no J-01'; END $$;
      CREATE TRIGGER teste_falha_j01 BEFORE UPDATE ON occurrence
        FOR EACH STATEMENT EXECUTE FUNCTION teste_falha_j01();`);
    try {
      const e = await processamentoDiario(sysCtx(), amb.deps, { hoje: "2027-11-02", tentativa: 2 })
        .then(() => null)
        .catch((x: unknown) => x);
      expect(e).not.toBeNull();
      const [j01] = await ultimasExecucoes(sysCtx(), amb.deps, "J-01", 1);
      expect(j01).toMatchObject({ status: "FALHA", tentativa: 2, erro: "PG_P0001" });
      const [j02] = await ultimasExecucoes(sysCtx(), amb.deps, "J-02", 1);
      expect(j02).toMatchObject({ status: "SUCESSO", tentativa: 2, itens: 0 });
    } finally {
      await amb.owner.unsafe(`DROP TRIGGER teste_falha_j01 ON occurrence;
        DROP FUNCTION teste_falha_j01();`);
    }
  });
});

describe("fila sem worker permanente (J-07; S-03)", () => {
  it("o cron do mesmo dia enfileira uma vez só; o processador executa e esvazia a fila", async () => {
    const dia = new Date("2027-11-03T03:05:00Z"); // 00:05 em São Paulo
    expect(await agendarProcessamentoDiario(appUrl, dia)).toBeTruthy();
    expect(await agendarProcessamentoDiario(appUrl, dia)).toBeNull();
    // 06 §6.5 (monitor 3): o processamento diário que termina bem avisa o heartbeat uma vez.
    let batidas = 0;
    const monitor = createServer((_req, res) => {
      batidas++;
      res.end("ok");
    });
    await new Promise<void>((ok) => monitor.listen(0, "127.0.0.1", ok));
    const porta = (monitor.address() as AddressInfo).port;
    const r = await processarFila({
      connectionString: appUrl,
      handlers: handlersDaFila(amb.db, { heartbeatJ01: `http://127.0.0.1:${porta}/hb` }),
    }).finally(() => monitor.close());
    expect(r).toMatchObject({ processados: 1, falhas: 0, motivo: "FILA_VAZIA" });
    expect(batidas).toBe(1);
    const [j01] = await ultimasExecucoes(sysCtx(), amb.deps, "J-01", 1);
    expect(j01).toMatchObject({ status: "SUCESSO", tentativa: 1 });
    const vazia = await processarFila({
      connectionString: appUrl,
      handlers: handlersDaFila(amb.db),
    });
    expect(vazia).toMatchObject({ processados: 0, motivo: "FILA_VAZIA" });
    const [n] = (await amb.owner`SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE application_name = 'pmoc-fila'`) as unknown as { n: number }[];
    expect(n?.n).toBe(0);
  });
});

describe("falha final de job (05 §3.9; 06 OBS-24, OBS-36)", () => {
  it("só a última tentativa notifica JOB_FALHOU, a cada ADM ATIVO e uma vez por job", async () => {
    // Fila de teste criada pelo dono, como a migração faz: 2 tentativas, sem espera entre elas.
    await amb.comoSistema(
      (tx) => tx`SELECT pgboss.create_queue('teste_falha', '{"policy":"standard",
        "retryLimit":1,"retryDelay":0}'::jsonb)`,
    );
    const jobId = await enfileirar(appUrl, "teste_falha" as never, {});
    let chamadas = 0;
    const handlers = {
      teste_falha: async () => {
        chamadas++;
        throw Object.assign(new Error("detalhe que não pode ir para a tela"), { code: "P0001" });
      },
    } as never;
    const r = await processarFila({
      connectionString: appUrl,
      handlers,
      aoFalharDeVez: aoFalharDeVez(amb.db),
    });
    expect(r).toMatchObject({ processados: 0, falhas: 2, motivo: "FILA_VAZIA" });
    expect(chamadas).toBe(2);
    const n = (await amb.owner`SELECT recipient_user_id AS para, title, body, entity_type,
        payload, dedupe_key FROM notification WHERE event_type = 'JOB_FALHOU'`) as unknown as {
      para: string;
      title: string;
      body: string;
      entity_type: string | null;
      payload: Record<string, unknown>;
      dedupe_key: string;
    }[];
    expect(n).toEqual([
      {
        para: admCtx().userId,
        title: "Falha em tarefa automática",
        body: "teste_falha falhou depois de 2 tentativas (código PG_P0001). A próxima execução programada tenta de novo.",
        entity_type: null,
        payload: { fila: "teste_falha", jobId, tentativas: 2, codigo: "PG_P0001" },
        dedupe_key: `job:teste_falha:${jobId}`,
      },
    ]);
    // A mesma falha avisada de novo não duplica (dedupe_key).
    expect(
      await notificarFalhaFinal(sysCtx(), amb.deps, {
        fila: "teste_falha",
        jobId: jobId as string,
        tentativas: 2,
        codigo: "PG_P0001",
      }),
    ).toBe(0);
    const depois = await processarFila({ connectionString: appUrl, handlers });
    expect(depois).toMatchObject({ processados: 0, falhas: 0 }); // `failed`: não volta à fila
  });

  it("só o SISTEMA notifica a falha (jobs não têm ação na matriz)", async () => {
    const e = await notificarFalhaFinal(admCtx(), amb.deps, {
      fila: "diario",
      jobId: "x",
      tentativas: 3,
      codigo: "ERRO",
    }).catch((x: unknown) => x);
    expect((e as { codigo?: string }).codigo).toBe("SEM_PERMISSAO");
  });
});

describe("prontidão para o monitor (06 OBS-51; DSP-06)", () => {
  it("só o SISTEMA consulta", async () => {
    for (const ctx of [admCtx(), technicianCtx(), clientCtx("A")]) {
      const e = await verificarProntidao(ctx, amb.deps, new Date()).catch((x: unknown) => x);
      expect((e as { codigo?: string }).codigo).toBe("SEM_PERMISSAO");
    }
  });

  it("banco responde; degraded só quando o J-01 esperado ainda não rodou com sucesso", async () => {
    // Os testes acima rodaram o J-01 agora (job_run usa a hora real).
    expect(await verificarProntidao(sysCtx(), amb.deps, new Date())).toEqual({ degraded: false });
    const daquiATresDias = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    expect(await verificarProntidao(sysCtx(), amb.deps, daquiATresDias)).toEqual({
      degraded: true,
    });
  });
});
