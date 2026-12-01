/**
 * Etapa 7 – lançamento manual e correção pelo painel do ADM (RF-29; FL-13; RN-090, RN-092; TL-132;
 * CA-29.1, CA-29.2; E-13.1 a E-13.4; DFT-08, DFT-12; HM-6; VR-1) e isolamento (decisão B13: só o
 * ADM lança). Cada cenário tem PMOC próprio: a visita do mês 1 (novembro) é a que o ADM lança.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type Cabecalhos,
  confirmarFotoDoAdm,
  type ErroExecucao,
  enviarOperacoes,
  excluirFotoDoAdm,
  finalizarLancamento,
  finalizarVisita,
  obterLancamento,
  prepararFotoDoAdm,
  salvarLancamento,
} from "../../src/modules/execucao";
import { agendarVisita, cancelarVisita } from "../../src/modules/visitas";
import { buildContext } from "../../src/server/context";
import type { ArmazenamentoLocal } from "../../src/server/storage";
import { type AmbienteDeEmissao, prepararEmissao } from "./fixture-emissao";
import { admCtx, clientCtx } from "./helpers";

const AGORA = new Date("2026-11-18T15:00:00Z");
const REQ = "00000000-0000-4000-8000-0000000000ac";

let amb: AmbienteDeEmissao;
let tipo: { id: string; grupoId: string };
let t1: string;

const ctxTecnico = (userId: string) =>
  buildContext({ userId, role: "TECNICO", requestId: REQ, source: "PWA_TECNICO" });
const cab = (): Cabecalhos => ({ aparelhoId: randomUUID(), versao: "0.1.0", userAgent: null });
const deps = () => ({ db: amb.db });
const depsFoto = () => ({ db: amb.db, arquivos: amb.arquivos });

interface Cenario {
  visitaId: string;
  oc: { verificacao: string; medicao: string; foto: string };
  equipamentoId: string;
}

/** PMOC emitido; a visita do mês 1 fica `A_AGENDAR` ou agendada para `tecnico`. */
async function cenario(tecnico: string | null = null): Promise<Cenario> {
  const c = await amb.cenario([tipo]);
  await amb.emitir(c.pmocId);
  const [v] = await amb.owner`SELECT id, row_version FROM visit
    WHERE pmoc_id = ${c.pmocId} AND reference_month_index = 1`;
  if (tecnico) {
    await agendarVisita(
      admCtx(),
      {
        id: v?.id,
        rowVersion: v?.row_version,
        data: "2026-11-17",
        horario: null,
        tecnicoId: tecnico,
      },
      amb.deps,
      AGORA,
    );
  }
  const linhas = await amb.owner`SELECT o.id, pa.nature, pa.requires_photo
    FROM occurrence o JOIN pmoc_activity pa ON pa.id = o.pmoc_activity_id
    WHERE o.pmoc_id = ${c.pmocId} AND o.month_index = 1`;
  return {
    visitaId: v?.id,
    oc: {
      verificacao: linhas.find((l) => l.nature === "VERIFICACAO" && !l.requires_photo)?.id,
      medicao: linhas.find((l) => l.nature === "MEDICAO")?.id,
      foto: linhas.find((l) => l.requires_photo)?.id,
    },
    equipamentoId: c.equipamentos[0] as string,
  };
}

const reg = (ocorrenciaId: string, d: Record<string, unknown> = {}) => ({
  ocorrenciaId,
  rowVersion: null,
  resultado: "OK",
  valorMedido: null,
  requerCorretiva: false,
  observacao: null,
  ...d,
});

/** Os três registros completos do mês 1 (verificação, medição com valor, com foto). */
const tudoOk = (c: Cenario) => [
  reg(c.oc.verificacao),
  reg(c.oc.medicao, { valorMedido: 220 }),
  reg(c.oc.foto),
];

const jpeg = (n = 2048) => {
  const b = randomBytes(n);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
};
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

/** TL-132 "Adicionar foto": preparo, envio ao armazenamento local e confirmação. */
async function fotoDoAdm(c: Cenario) {
  const bytes = jpeg();
  const preparo = await prepararFotoDoAdm(
    admCtx(),
    {
      visitaId: c.visitaId,
      equipamentoId: c.equipamentoId,
      tipo: "image/jpeg",
      tamanho: bytes.length,
      sha256: sha(bytes),
    },
    depsFoto(),
  );
  const token = new URL(preparo.url, "http://x").searchParams.get("t") ?? "";
  const armazenamento = amb.arquivos.armazenamento as ArmazenamentoLocal;
  expect(await armazenamento.receber(token, bytes, "image/jpeg")).toBe("OK");
  return confirmarFotoDoAdm(
    admCtx(),
    {
      visitaId: c.visitaId,
      equipamentoId: c.equipamentoId,
      comprovante: preparo.comprovante,
      legenda: " Placa ",
    },
    depsFoto(),
  );
}

const falha = (p: Promise<unknown>) => p.then(() => null).catch((e: unknown) => e as ErroExecucao);

beforeAll(async () => {
  amb = await prepararEmissao("pmoc_lancamento", AGORA);
  tipo = await amb.novoTipo("LAN", [
    "MM",
    { periodicidade: "MM", natureza: "MEDICAO", unidade: "V" },
    { periodicidade: "MM", exigeFoto: true },
  ]);
  t1 = await amb.usuario("TECNICO");
}, 180_000);

afterAll(async () => {
  await amb.encerrar();
});

describe("CA-29.1: visita sem registro do técnico lançada pelo ADM (FL-13; RN-090; VR-1)", () => {
  let c: Cenario;

  beforeAll(async () => {
    c = await cenario(); // A_AGENDAR: o técnico nem foi definido (02 §7.5)
  }, 60_000);

  it("obterLancamento mostra o modo LANCAR, as atividades editáveis e os técnicos", async () => {
    const l = await obterLancamento(admCtx(), c.visitaId, deps(), AGORA);
    expect(l?.modo).toBe("LANCAR");
    expect(l?.hoje).toBe("2026-11-18");
    expect(l?.atividades).toHaveLength(3);
    expect(l?.atividades.every((a) => a.editavel)).toBe(true);
    expect(l?.tecnicos.some((t) => t.id === t1)).toBe(true);
  });

  it("rascunho do ADM grava com source PAINEL_ADM e não muda o estado (RN-084)", async () => {
    await salvarLancamento(
      admCtx(),
      { visitaId: c.visitaId, registros: [reg(c.oc.verificacao)], observacoes: [] },
      deps(),
      AGORA,
    );
    const [r] = await amb.owner`SELECT source, finalized_at, result FROM occurrence_record
      WHERE occurrence_id = ${c.oc.verificacao}`;
    expect(r).toMatchObject({ source: "PAINEL_ADM", finalized_at: null, result: "OK" });
    const [o] = await amb.owner`SELECT status FROM occurrence WHERE id = ${c.oc.verificacao}`;
    expect(o?.status).toBe("PREVISTA");
  });

  it("E-13.2: finalizar sem a foto exigida aponta o que falta e não grava nada", async () => {
    const l = await obterLancamento(admCtx(), c.visitaId, deps(), AGORA);
    const versao = l?.registros.find((r) => r.ocorrenciaId === c.oc.verificacao)?.rowVersion;
    const e = await falha(
      finalizarLancamento(
        admCtx(),
        {
          visitaId: c.visitaId,
          registros: [
            reg(c.oc.verificacao, { rowVersion: versao, observacao: "rascunho novo" }),
            reg(c.oc.medicao, { valorMedido: 220 }),
            reg(c.oc.foto),
          ],
          observacoes: [],
          dataDeExecucao: "2026-11-17",
          executorId: t1,
        },
        deps(),
        AGORA,
      ),
    );
    expect(e?.codigo).toBe("FALTANTES");
    expect(e?.faltantes?.map((f) => f.faltantes)).toEqual([["SEM_FOTO"]]);
    const [r] = await amb.owner`SELECT observation FROM occurrence_record
      WHERE occurrence_id = ${c.oc.verificacao}`;
    expect(r?.observation).toBeNull(); // a transação foi desfeita
  });

  it("E-13.4 e DFT-12: data futura e executor que não é técnico voltam no campo", async () => {
    const e = await falha(
      finalizarLancamento(
        admCtx(),
        {
          visitaId: c.visitaId,
          registros: [],
          observacoes: [],
          dataDeExecucao: "2026-11-19",
          executorId: admCtx().userId as string,
        },
        deps(),
        AGORA,
      ),
    );
    expect(e?.codigo).toBe("DADOS_INVALIDOS");
    expect(e?.campos).toEqual({
      dataDeExecucao: "Data de execução não pode ser futura.",
      executorId: "Escolha o técnico executor.",
    });
  });

  it("com foto, finaliza: REGISTRADA pelo painel, ocorrências OK, relatório do ADM", async () => {
    const foto = await fotoDoAdm(c);
    const [p] = await amb.owner`SELECT p.caption, p.created_by_user_id, s.kind,
        s.client_id = v.client_id AS "doCliente"
      FROM photo p JOIN stored_file s ON s.id = p.file_id JOIN visit v ON v.id = p.visit_id
      WHERE p.id = ${foto.id}`;
    expect(p).toMatchObject({
      caption: "Placa",
      created_by_user_id: admCtx().userId,
      kind: "FOTO",
      doCliente: true,
    });

    const l = await obterLancamento(admCtx(), c.visitaId, deps(), AGORA);
    const versao = l?.registros.find((r) => r.ocorrenciaId === c.oc.verificacao)?.rowVersion;
    const r = await finalizarLancamento(
      admCtx(),
      {
        visitaId: c.visitaId,
        registros: [
          reg(c.oc.medicao, { valorMedido: 220 }),
          reg(c.oc.foto, { requerCorretiva: true, observacao: "Filtro rasgado" }),
        ],
        observacoes: [{ equipamentoId: c.equipamentoId, rowVersion: null, observacao: "Ok" }],
        dataDeExecucao: "2026-11-17",
        executorId: t1,
      },
      deps(),
      AGORA,
    );
    expect(r.visitaId).toBe(c.visitaId);
    expect(versao).toBeTypeOf("number");

    const [v] = await amb.owner`SELECT status, finalization_channel, finalized_by_user_id,
        executed_by_user_id, to_char(execution_date, 'YYYY-MM-DD') AS data, finished_at
      FROM visit WHERE id = ${c.visitaId}`;
    expect(v).toMatchObject({
      status: "REGISTRADA",
      finalization_channel: "PAINEL_ADM",
      finalized_by_user_id: admCtx().userId,
      executed_by_user_id: t1,
      data: "2026-11-17",
    });
    const regs = await amb.owner`SELECT r.source, r.finalized_by_user_id, r.executed_by_user_id,
        to_char(r.executed_on, 'YYYY-MM-DD') AS em, o.status
      FROM occurrence_record r JOIN occurrence o ON o.id = r.occurrence_id
      WHERE r.visit_id = ${c.visitaId}`;
    expect(regs).toHaveLength(3);
    for (const x of regs) {
      expect(x).toMatchObject({
        source: "PAINEL_ADM",
        finalized_by_user_id: admCtx().userId,
        executed_by_user_id: t1,
        em: "2026-11-17",
        status: "OK",
      });
    }
    const [rel] = await amb.owner`SELECT vr.status, vrv.author_user_id
      FROM visit_report vr JOIN visit_report_version vrv ON vrv.visit_report_id = vr.id
      WHERE vr.visit_id = ${c.visitaId}`;
    expect(rel).toMatchObject({ status: "RASCUNHO", author_user_id: admCtx().userId });
  });

  it("finalizar de novo: 409 VISITA_JA_REGISTRADA", async () => {
    const e = await falha(
      finalizarLancamento(
        admCtx(),
        {
          visitaId: c.visitaId,
          registros: [],
          observacoes: [],
          dataDeExecucao: "2026-11-17",
          executorId: t1,
        },
        deps(),
        AGORA,
      ),
    );
    expect(e?.codigo).toBe("VISITA_JA_REGISTRADA");
  });
});

describe("CA-29.2: correção de visita registrada (FL-13 corrigir; RN-092; HM-6)", () => {
  let c: Cenario;

  beforeAll(async () => {
    c = await cenario();
    await fotoDoAdm(c);
    await finalizarLancamento(
      admCtx(),
      {
        visitaId: c.visitaId,
        registros: tudoOk(c),
        observacoes: [],
        dataDeExecucao: "2026-11-16",
        executorId: t1,
      },
      deps(),
      AGORA,
    );
  }, 60_000);

  it("obterLancamento mostra o modo CORRIGIR", async () => {
    const l = await obterLancamento(admCtx(), c.visitaId, deps(), AGORA);
    expect(l?.modo).toBe("CORRIGIR");
    expect(l?.visita).toMatchObject({ estado: "REGISTRADA", relatorio: "RASCUNHO" });
    expect(l?.atividades.every((a) => a.editavel)).toBe(true);
  });

  it("NOK sem observação e OK de medição sem valor voltam no campo (E-13.2)", async () => {
    const l = await obterLancamento(admCtx(), c.visitaId, deps(), AGORA);
    const v = (id: string) => l?.registros.find((r) => r.ocorrenciaId === id)?.rowVersion;
    const e = await falha(
      salvarLancamento(
        admCtx(),
        {
          visitaId: c.visitaId,
          registros: [
            reg(c.oc.verificacao, { rowVersion: v(c.oc.verificacao), resultado: "NOK" }),
            reg(c.oc.medicao, { rowVersion: v(c.oc.medicao), valorMedido: null }),
          ],
          observacoes: [],
        },
        deps(),
        AGORA,
      ),
    );
    expect(e?.codigo).toBe("DADOS_INVALIDOS");
    expect(e?.campos).toEqual({
      [`registros.${c.oc.verificacao}.observacao`]:
        "Descreva por que a atividade não foi efetuada.",
      [`registros.${c.oc.medicao}.valorMedido`]: "Informe o valor medido.",
    });
  });

  it("OK → NOK: ocorrência NOK e auditoria com usuário, data/hora, valor anterior, novo e motivo", async () => {
    const l = await obterLancamento(admCtx(), c.visitaId, deps(), AGORA);
    const versao = l?.registros.find((r) => r.ocorrenciaId === c.oc.verificacao)?.rowVersion;
    await salvarLancamento(
      admCtx(),
      {
        visitaId: c.visitaId,
        registros: [
          reg(c.oc.verificacao, {
            rowVersion: versao,
            resultado: "NOK",
            observacao: "Sem acesso ao forro",
          }),
        ],
        observacoes: [],
        motivo: "Técnico informou por telefone",
      },
      deps(),
      AGORA,
    );
    const [o] = await amb.owner`SELECT status FROM occurrence WHERE id = ${c.oc.verificacao}`;
    expect(o?.status).toBe("NOK");
    const [a] = await amb.owner`SELECT a.actor_user_id, a.occurred_at, a.source, a.reason,
        a.old_values->>'result' AS de, a.new_values->>'result' AS para
      FROM audit_log a JOIN occurrence_record r ON r.id::text = a.record_id
      WHERE a.table_name = 'occurrence_record' AND r.occurrence_id = ${c.oc.verificacao}
        AND a.action = 'UPDATE' AND a.new_values->>'result' = 'NOK'`;
    expect(a).toMatchObject({
      actor_user_id: admCtx().userId,
      source: "WEB_ADM",
      reason: "Técnico informou por telefone",
      de: "OK",
      para: "NOK",
    });
    expect(a?.occurred_at).toBeInstanceOf(Date);
  });

  it("UF-07: corrigir com a versão antiga é recusado", async () => {
    const e = await falha(
      salvarLancamento(
        admCtx(),
        {
          visitaId: c.visitaId,
          registros: [reg(c.oc.verificacao, { rowVersion: 1 })],
          observacoes: [],
        },
        deps(),
        AGORA,
      ),
    );
    expect(e?.codigo).toBe("ALTERADO_POR_OUTRO");
  });

  it("troca de data e executor vale na visita e nos registros dela", async () => {
    const t2 = await amb.usuario("TECNICO");
    await salvarLancamento(
      admCtx(),
      {
        visitaId: c.visitaId,
        registros: [],
        observacoes: [],
        dataDeExecucao: "2026-11-15",
        executorId: t2,
      },
      deps(),
      AGORA,
    );
    const [v] =
      await amb.owner`SELECT executed_by_user_id, to_char(execution_date, 'YYYY-MM-DD') AS d
      FROM visit WHERE id = ${c.visitaId}`;
    expect(v).toMatchObject({ executed_by_user_id: t2, d: "2026-11-15" });
    const regs = await amb.owner`SELECT DISTINCT executed_by_user_id,
        to_char(executed_on, 'YYYY-MM-DD') AS d
      FROM occurrence_record WHERE visit_id = ${c.visitaId}`;
    expect(regs).toEqual([{ executed_by_user_id: t2, d: "2026-11-15" }]);
  });

  it("RN-085: a última foto do equipamento com atividade que exige foto não sai", async () => {
    const [f] = await amb.owner`SELECT id FROM photo WHERE visit_id = ${c.visitaId}`;
    const e = await falha(excluirFotoDoAdm(admCtx(), { fotoId: f?.id }, deps()));
    expect(e?.message).toBe("Esta visita exige ao menos uma foto deste equipamento.");
  });
});

describe("DFT-08: ADM e técnico na mesma visita em andamento", () => {
  let c: Cenario;

  beforeAll(async () => {
    c = await cenario(t1);
    const agenda = { tecnicoId: t1, data: "2026-11-17", horario: null };
    await enviarOperacoes(
      ctxTecnico(t1),
      cab(),
      {
        pendentes: 0,
        maisAntigaEm: null,
        operacoes: [
          {
            chave: randomUUID(),
            visitaId: c.visitaId,
            baseRowVersion: null,
            agendaVista: agenda,
            horaAparelho: "2026-11-17T09:00:00-03:00",
            operacao: "visit.start",
            dados: {},
          },
          {
            chave: randomUUID(),
            visitaId: c.visitaId,
            baseRowVersion: null,
            agendaVista: agenda,
            horaAparelho: "2026-11-17T09:05:00-03:00",
            operacao: "occurrence_record.upsert",
            dados: {
              id: randomUUID(),
              ocorrenciaId: c.oc.verificacao,
              resultado: "NOK",
              valorMedido: null,
              requerCorretiva: false,
              observacao: "do técnico",
            },
          },
        ],
      },
      depsFoto(),
    );
  }, 60_000);

  it("registro que o técnico enviou depois da leitura do ADM prevalece (409 para o ADM)", async () => {
    const e = await falha(
      salvarLancamento(
        admCtx(),
        { visitaId: c.visitaId, registros: [reg(c.oc.verificacao)], observacoes: [] },
        deps(),
        AGORA,
      ),
    );
    expect(e?.codigo).toBe("ALTERADO_POR_OUTRO");
    const [r] = await amb.owner`SELECT result, source FROM occurrence_record
      WHERE occurrence_id = ${c.oc.verificacao}`;
    expect(r).toMatchObject({ result: "NOK", source: "APP_TECNICO" });
  });

  it("ADM finaliza a visita em andamento; o app recebe E-11.14 ao finalizar depois", async () => {
    await fotoDoAdm(c);
    const l = await obterLancamento(admCtx(), c.visitaId, deps(), AGORA);
    expect(l?.visita.tecnico?.id).toBe(t1);
    await finalizarLancamento(
      admCtx(),
      {
        visitaId: c.visitaId,
        registros: [reg(c.oc.medicao, { valorMedido: 220 }), reg(c.oc.foto)],
        observacoes: [],
        dataDeExecucao: "2026-11-17",
        executorId: t1,
      },
      deps(),
      AGORA,
    );
    const [r] = await amb.owner`SELECT result, source, finalized_by_user_id FROM occurrence_record
      WHERE occurrence_id = ${c.oc.verificacao}`;
    expect(r).toMatchObject({
      result: "NOK",
      source: "APP_TECNICO",
      finalized_by_user_id: admCtx().userId,
    });
    const e = await falha(finalizarVisita(ctxTecnico(t1), cab(), { visitaId: c.visitaId }, deps()));
    expect(e?.codigo).toBe("VISITA_JA_REGISTRADA");
  });
});

describe("DFT-12 e E-13.1: executor inativo e visita cancelada", () => {
  it("técnico inativo pode ser o executor", async () => {
    const c = await cenario();
    const inativo = await amb.usuario("TECNICO");
    await amb.comoSistema(
      (tx) =>
        tx`UPDATE app_user SET status = 'INATIVO', inactivated_at = now() WHERE id = ${inativo}`,
    );
    await fotoDoAdm(c);
    await finalizarLancamento(
      admCtx(),
      {
        visitaId: c.visitaId,
        registros: tudoOk(c),
        observacoes: [],
        dataDeExecucao: "2026-11-18",
        executorId: inativo,
      },
      deps(),
      AGORA,
    );
    const [v] = await amb.owner`SELECT executed_by_user_id FROM visit WHERE id = ${c.visitaId}`;
    expect(v?.executed_by_user_id).toBe(inativo);
  }, 60_000);

  it("visita cancelada não tem lançamento", async () => {
    const c = await cenario();
    const [v] = await amb.owner`SELECT row_version FROM visit WHERE id = ${c.visitaId}`;
    await cancelarVisita(
      admCtx(),
      { id: c.visitaId, rowVersion: v?.row_version, motivo: null },
      amb.deps,
    );
    expect(await obterLancamento(admCtx(), c.visitaId, deps(), AGORA)).toBeNull();
    const e = await falha(
      salvarLancamento(
        admCtx(),
        { visitaId: c.visitaId, registros: [reg(c.oc.verificacao)], observacoes: [] },
        deps(),
        AGORA,
      ),
    );
    expect(e?.codigo).toBe("VISITA_CANCELADA");
  }, 60_000);
});

describe("isolamento (decisão B13; RN-168): só o ADM lança ou corrige", () => {
  let c: Cenario;

  beforeAll(async () => {
    c = await cenario(t1);
  }, 60_000);

  it.each([
    ["TECNICO da visita", () => ctxTecnico(t1)],
    ["CLIENTE", () => clientCtx("A")],
  ])("%s: leitura vazia e gravações recusadas", async (_, ctx) => {
    expect(await obterLancamento(ctx(), c.visitaId, deps(), AGORA)).toBeNull();
    const entrada = { visitaId: c.visitaId, registros: [reg(c.oc.verificacao)], observacoes: [] };
    for (const p of [
      salvarLancamento(ctx(), entrada, deps(), AGORA),
      finalizarLancamento(
        ctx(),
        { ...entrada, dataDeExecucao: "2026-11-17", executorId: t1 },
        deps(),
        AGORA,
      ),
      excluirFotoDoAdm(ctx(), { fotoId: randomUUID() }, deps()),
      prepararFotoDoAdm(
        ctx(),
        {
          visitaId: c.visitaId,
          equipamentoId: c.equipamentoId,
          tipo: "image/jpeg",
          tamanho: 10,
          sha256: "0".repeat(64),
        },
        depsFoto(),
      ),
    ]) {
      expect((await falha(p))?.codigo).toBe("SEM_PERMISSAO");
    }
    const [r] = await amb.owner`SELECT count(*)::int AS n FROM occurrence_record
      WHERE visit_id = ${c.visitaId}`;
    expect(r?.n).toBe(0);
  });
});
