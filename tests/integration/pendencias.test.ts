/**
 * Etapa 7 – resolução de pendências pelo ADM (RF-30; FL-15; RN-091, RN-092, RN-149; TL-134; CA-30.1;
 * E-15.1 a E-15.5; HM-7; 02 §11.2 CF-09) e isolamento (decisão B13; RN-168: só o ADM resolve).
 * As pendências são criadas direto pelo dono (`PREVISTA` → `PENDENTE`): o processamento diário que
 * faz isso tem os próprios testes (jobs.test).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type ErroExecucao, enviarOperacoes, resolverPendencias } from "../../src/modules/execucao";
import { agendarVisita } from "../../src/modules/visitas";
import { buildContext } from "../../src/server/context";
import { type AmbienteDeEmissao, prepararEmissao } from "./fixture-emissao";
import { admCtx, clientCtx } from "./helpers";

const AGORA = new Date("2026-11-18T15:00:00Z");
const HOJE = "2026-11-18";
const REQ = "00000000-0000-4000-8000-0000000000ad";

let amb: AmbienteDeEmissao;
let tipo: { id: string; grupoId: string };
let t1: string;

const ctxTecnico = (userId: string) =>
  buildContext({ userId, role: "TECNICO", requestId: REQ, source: "PWA_TECNICO" });
const deps = () => ({ db: amb.db });
const falha = (p: Promise<unknown>) => p.then(() => null).catch((e: unknown) => e as ErroExecucao);

interface Pendencias {
  pmocId: string;
  /** Mês 1: verificação, medição (V) e com foto, todas `PENDENTE`, na visita do mês 1. */
  m1: { verificacao: string; medicao: string; foto: string };
  /** Mês 2: verificação `PENDENTE`, na visita do mês 2. */
  m2: string;
  visitaM1: string;
}

/** PMOC emitido; as ocorrências dos meses 1 e 2 viram `PENDENTE` (como o J-01 faria). */
async function pendencias(): Promise<Pendencias> {
  const c = await amb.cenario([tipo]);
  await amb.emitir(c.pmocId);
  await amb.comoSistema(
    (tx) => tx`UPDATE occurrence SET status = 'PENDENTE', pending_since = '2026-11-01'
      WHERE pmoc_id = ${c.pmocId} AND month_index IN (1, 2)`,
  );
  const linhas = await amb.owner`SELECT o.id, o.month_index, pa.nature, pa.requires_photo
    FROM occurrence o JOIN pmoc_activity pa ON pa.id = o.pmoc_activity_id
    WHERE o.pmoc_id = ${c.pmocId} AND o.month_index IN (1, 2)`;
  const mes1 = linhas.filter((l) => l.month_index === 1);
  const [v] = await amb.owner`SELECT id FROM visit
    WHERE pmoc_id = ${c.pmocId} AND reference_month_index = 1`;
  return {
    pmocId: c.pmocId,
    m1: {
      verificacao: mes1.find((l) => l.nature === "VERIFICACAO" && !l.requires_photo)?.id,
      medicao: mes1.find((l) => l.nature === "MEDICAO")?.id,
      foto: mes1.find((l) => l.requires_photo)?.id,
    },
    m2: linhas.find((l) => l.month_index === 2 && l.nature === "VERIFICACAO" && !l.requires_photo)
      ?.id,
    visitaM1: v?.id,
  };
}

const versao = async (id: string) =>
  (await amb.owner`SELECT row_version FROM occurrence WHERE id = ${id}`)[0]?.row_version as number;

async function item(ocorrenciaId: string, d: Record<string, unknown>) {
  return { ocorrenciaId, rowVersion: await versao(ocorrenciaId), ...d };
}

beforeAll(async () => {
  amb = await prepararEmissao("pmoc_pendencias", AGORA);
  tipo = await amb.novoTipo("PEN", [
    "MM",
    { periodicidade: "MM", natureza: "MEDICAO", unidade: "V" },
    { periodicidade: "MM", exigeFoto: true },
  ]);
  t1 = await amb.usuario("TECNICO");
}, 180_000);

afterAll(async () => {
  await amb.encerrar();
});

describe("CA-30.1 e E-15.x: o que cada escolha exige", () => {
  let p: Pendencias;

  beforeAll(async () => {
    p = await pendencias();
  }, 60_000);

  it("CA-30.1: NOK e Dispensar sem observação; OK sem data e medição sem valor (E-15.2)", async () => {
    const e = await falha(
      resolverPendencias(
        admCtx(),
        {
          itens: [
            await item(p.m1.verificacao, { acao: "NOK" }),
            await item(p.m1.foto, { acao: "DISPENSAR", observacao: "  " }),
            await item(p.m1.medicao, { acao: "OK", dataDeExecucao: null }),
          ],
        },
        deps(),
        AGORA,
      ),
    );
    expect(e?.codigo).toBe("DADOS_INVALIDOS");
    expect(e?.campos).toEqual({
      [`itens.${p.m1.verificacao}.observacao`]: "Informe a observação.",
      [`itens.${p.m1.foto}.observacao`]: "Informe a observação.",
      [`itens.${p.m1.medicao}.dataDeExecucao`]: "Informe a data de execução.",
      [`itens.${p.m1.medicao}.valorMedido`]: "Informe o valor medido.",
    });
    const [o] = await amb.owner`SELECT count(*)::int AS n FROM occurrence
      WHERE id IN ${amb.owner([p.m1.verificacao, p.m1.foto, p.m1.medicao])} AND status = 'PENDENTE'`;
    expect(o?.n).toBe(3);
  });

  it("E-13.4: data de execução futura", async () => {
    const e = await falha(
      resolverPendencias(
        admCtx(),
        { itens: [await item(p.m1.verificacao, { acao: "OK", dataDeExecucao: "2026-11-19" })] },
        deps(),
        AGORA,
      ),
    );
    expect(e?.campos).toEqual({
      [`itens.${p.m1.verificacao}.dataDeExecucao`]: "Data de execução não pode ser futura.",
    });
  });

  it("E-15.3: ocorrências de visitas diferentes não vão no mesmo lote", async () => {
    const e = await falha(
      resolverPendencias(
        admCtx(),
        {
          itens: [
            await item(p.m1.verificacao, { acao: "OK", dataDeExecucao: HOJE }),
            await item(p.m2, { acao: "OK", dataDeExecucao: HOJE }),
          ],
        },
        deps(),
        AGORA,
      ),
    );
    expect(e?.codigo).toBe("DADOS_INVALIDOS");
    expect(e?.message).toBe("Selecione ocorrências da mesma visita ou do mesmo mês.");
  });

  it("E-15.4: versão antiga é recusada (UF-07)", async () => {
    const e = await falha(
      resolverPendencias(
        admCtx(),
        {
          itens: [
            {
              ocorrenciaId: p.m1.verificacao,
              rowVersion: (await versao(p.m1.verificacao)) + 1,
              acao: "OK",
              dataDeExecucao: HOJE,
            },
          ],
        },
        deps(),
        AGORA,
      ),
    );
    expect(e?.codigo).toBe("ALTERADO_POR_OUTRO");
  });
});

describe("RN-091: OK, NOK, dispensar e cancelar em lote (FL-15 passo 3; HM-7)", () => {
  let p: Pendencias;

  beforeAll(async () => {
    p = await pendencias();
    await resolverPendencias(
      admCtx(),
      {
        itens: [
          await item(p.m1.verificacao, { acao: "OK", dataDeExecucao: "2026-11-10" }),
          await item(p.m1.medicao, {
            acao: "OK",
            dataDeExecucao: "2026-11-10",
            valorMedido: 221.5,
          }),
          await item(p.m1.foto, { acao: "DISPENSAR", observacao: " Equipamento desligado " }),
        ],
      },
      deps(),
      AGORA,
    );
  }, 60_000);

  it("OK e dispensar criam registro finalizado sem visita; pending_since fica (HM-7)", async () => {
    const regs = await amb.owner`SELECT r.occurrence_id, r.result, r.source, r.visit_id,
        r.executed_by_user_id, r.finalized_by_user_id, r.measured_value::float AS valor,
        r.measurement_unit, r.observation, to_char(r.executed_on, 'YYYY-MM-DD') AS em,
        o.status, to_char(o.pending_since, 'YYYY-MM-DD') AS desde
      FROM occurrence_record r JOIN occurrence o ON o.id = r.occurrence_id
      WHERE r.occurrence_id IN ${amb.owner([p.m1.verificacao, p.m1.medicao, p.m1.foto])}`;
    const de = (id: string) => regs.find((r) => r.occurrence_id === id);
    const comum = {
      source: "RESOLUCAO_PENDENCIA",
      visit_id: null,
      executed_by_user_id: null,
      finalized_by_user_id: admCtx().userId,
      desde: "2026-11-01",
    };
    expect(de(p.m1.verificacao)).toMatchObject({
      ...comum,
      result: "OK",
      status: "OK",
      em: "2026-11-10",
    });
    expect(de(p.m1.medicao)).toMatchObject({
      ...comum,
      result: "OK",
      status: "OK",
      valor: 221.5,
      measurement_unit: "V",
    });
    // Dispensar = NOK com observação (decisão R2 2.2 a); data = dia da resolução.
    expect(de(p.m1.foto)).toMatchObject({
      ...comum,
      result: "NOK",
      status: "NOK",
      observation: "Equipamento desligado",
      em: HOJE,
    });
  });

  it("RN-149: resolver de novo a mesma ocorrência é recusado (E-15.4)", async () => {
    const e = await falha(
      resolverPendencias(
        admCtx(),
        { itens: [await item(p.m1.verificacao, { acao: "NOK", observacao: "x" })] },
        deps(),
        AGORA,
      ),
    );
    expect(e?.codigo).toBe("ALTERADO_POR_OUTRO");
  });

  it("cancelar: NAO_PREVISTA com PENDENCIA_CANCELADA, sem registro, observação no audit_log", async () => {
    await resolverPendencias(
      admCtx(),
      { itens: [await item(p.m2, { acao: "CANCELAR", observacao: "Equipamento retirado" })] },
      deps(),
      AGORA,
    );
    const [o] = await amb.owner`SELECT status, unscheduled_reason, unscheduled_at,
        to_char(pending_since, 'YYYY-MM-DD') AS desde
      FROM occurrence WHERE id = ${p.m2}`;
    expect(o).toMatchObject({
      status: "NAO_PREVISTA",
      unscheduled_reason: "PENDENCIA_CANCELADA",
      desde: "2026-11-01",
    });
    expect(o?.unscheduled_at).toBeInstanceOf(Date);
    const [r] = await amb.owner`SELECT count(*)::int AS n FROM occurrence_record
      WHERE occurrence_id = ${p.m2}`;
    expect(r?.n).toBe(0);
    const [a] = await amb.owner`SELECT actor_user_id, reason, old_values->>'status' AS de,
        new_values->>'status' AS para
      FROM audit_log WHERE table_name = 'occurrence' AND record_id = ${p.m2}
        AND new_values->>'status' = 'NAO_PREVISTA'`;
    expect(a).toMatchObject({
      actor_user_id: admCtx().userId,
      reason: "Equipamento retirado",
      de: "PENDENTE",
      para: "NAO_PREVISTA",
    });
  });
});

describe("E-15.5 e CF-09: pendência na visita em andamento do técnico", () => {
  it("o ADM resolve; o rascunho do técnico é substituído e o envio seguinte não é aplicado", async () => {
    const p = await pendencias();
    const [v] = await amb.owner`SELECT row_version FROM visit WHERE id = ${p.visitaM1}`;
    await agendarVisita(
      admCtx(),
      { id: p.visitaM1, rowVersion: v?.row_version, data: HOJE, horario: null, tecnicoId: t1 },
      amb.deps,
      AGORA,
    );
    const agenda = { tecnicoId: t1, data: HOJE, horario: null };
    const op = (operacao: string, dados: Record<string, unknown>) => ({
      chave: randomUUID(),
      visitaId: p.visitaM1,
      baseRowVersion: null,
      agendaVista: agenda,
      horaAparelho: "2026-11-18T09:00:00-03:00",
      operacao,
      dados,
    });
    const registro = (resultado: string) =>
      op("occurrence_record.upsert", {
        id: randomUUID(),
        ocorrenciaId: p.m1.verificacao,
        resultado,
        valorMedido: null,
        requerCorretiva: false,
        observacao: resultado === "NOK" ? "do técnico" : null,
      });
    const cab = () => ({ aparelhoId: randomUUID(), versao: "0.1.0", userAgent: null });
    const lote = (operacoes: unknown[]) => ({ pendentes: 0, maisAntigaEm: null, operacoes });
    await enviarOperacoes(
      ctxTecnico(t1),
      cab(),
      lote([op("visit.start", {}), registro("NOK")]),
      deps(),
    );

    await resolverPendencias(
      admCtx(),
      { itens: [await item(p.m1.verificacao, { acao: "OK", dataDeExecucao: HOJE })] },
      deps(),
      AGORA,
    );
    const [r] = await amb.owner`SELECT result, source, visit_id, observation FROM occurrence_record
      WHERE occurrence_id = ${p.m1.verificacao}`;
    expect(r).toMatchObject({
      result: "OK",
      source: "RESOLUCAO_PENDENCIA",
      visit_id: null,
      observation: null,
    });

    const depois = await enviarOperacoes(ctxTecnico(t1), cab(), lote([registro("OK")]), deps());
    expect(depois.resultados[0]).toMatchObject({
      status: "conflito",
      motivo: "OCORRENCIA_JA_RESOLVIDA",
    });
  }, 60_000);
});

describe("isolamento (decisão B13; RN-168): só o ADM resolve pendência", () => {
  it.each([
    ["TECNICO", () => ctxTecnico(t1)],
    ["CLIENTE", () => clientCtx("A")],
  ])(
    "%s: recusado e nada muda",
    async (_, ctx) => {
      const p = await pendencias();
      const e = await falha(
        resolverPendencias(
          ctx(),
          { itens: [await item(p.m1.verificacao, { acao: "OK", dataDeExecucao: HOJE })] },
          deps(),
          AGORA,
        ),
      );
      expect(e?.codigo).toBe("SEM_PERMISSAO");
      const [o] = await amb.owner`SELECT status FROM occurrence WHERE id = ${p.m1.verificacao}`;
      expect(o?.status).toBe("PENDENTE");
    },
    60_000,
  );
});
