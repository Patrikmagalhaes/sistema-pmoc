/**
 * Etapa 5 – agenda do ADM (FL-10; RF-17, RF-18; TL-130, TL-131). RN-069 a RN-073, RN-075, RN-102,
 * RN-103, RN-109, RN-141; CA-18.1, CA-18.2, CA-18.3, CA-19.1; E-10.1 a E-10.5.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  agendarVisita,
  cancelarVisita,
  listarAgenda,
  listarTecnicosAtivos,
  obterVisita,
} from "../../src/modules/visitas";
import { buildContext } from "../../src/server/context";
import { type AmbienteDeEmissao, prepararEmissao } from "./fixture-emissao";
import { admCtx, failureText } from "./helpers";

const AGORA = new Date("2026-11-10T12:00:00Z");
let amb: AmbienteDeEmissao;
let pmocId: string;
let clienteId: string;
let tecA: string;
let tecB: string;
let tecInativo: string;
let usuarioCliente: string;

const REQ = "00000000-0000-4000-8000-0000000000f1";
const comoTecnico = () =>
  buildContext({ userId: tecA, role: "TECNICO", requestId: REQ, source: "PWA_TECNICO" });
const comoCliente = () =>
  buildContext({
    userId: usuarioCliente,
    role: "CLIENTE",
    clientId: clienteId,
    requestId: REQ,
    source: "PORTAL_CLIENTE",
  });

async function visitaDoMes(mes: number) {
  const [v] = (await amb.owner`SELECT id, row_version AS "rowVersion", status
    FROM visit WHERE pmoc_id = ${pmocId} AND reference_month_index = ${mes}
      AND deleted_at IS NULL`) as unknown as { id: string; rowVersion: number; status: string }[];
  if (!v) throw new Error(`sem visita no mês ${mes}`);
  return v;
}

async function notificacoes(visitaId: string, evento: string) {
  return (await amb.owner`SELECT recipient_user_id AS para, body, payload FROM notification
    WHERE entity_id = ${visitaId} AND event_type = ${evento}
    ORDER BY recipient_user_id`) as unknown as {
    para: string;
    body: string;
    payload: Record<string, unknown>;
  }[];
}

async function historico(visitaId: string) {
  return (await amb.owner`SELECT change_group_id AS grupo, field AS campo, old_value AS de,
      new_value AS para, reason AS motivo, created_by_user_id AS autor
    FROM visit_schedule_change WHERE visit_id = ${visitaId}
    ORDER BY created_at, field`) as unknown as {
    grupo: string;
    campo: string;
    de: string | null;
    para: string | null;
    motivo: string | null;
    autor: string | null;
  }[];
}

const erro = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => e as { codigo?: string; campo?: string; message: string },
  );

beforeAll(async () => {
  amb = await prepararEmissao("pmoc_agenda", AGORA);
  const tipo = await amb.novoTipo("AGD", ["MM"]);
  const c = await amb.cenario([tipo]);
  pmocId = c.pmocId;
  clienteId = c.clienteId;
  await amb.emitir(pmocId);
  tecA = await amb.usuario("TECNICO");
  tecB = await amb.usuario("TECNICO");
  tecInativo = await amb.usuario("TECNICO");
  usuarioCliente = await amb.usuario("CLIENTE", clienteId);
  await amb.comoSistema(async (tx) => {
    await tx`UPDATE app_user SET status = 'INATIVO', inactivated_at = now() WHERE id = ${tecInativo}`;
  });
}, 300_000);

afterAll(async () => {
  await amb?.encerrar();
});

describe("TL-130 agenda", () => {
  it("as 12 visitas geradas na emissão aparecem A_AGENDAR, com o nº de equipamentos", async () => {
    const r = await listarAgenda(admCtx(), {}, amb.deps, AGORA);
    expect(r.total).toBe(12);
    expect(r.linhas.every((l) => l.estado === "A_AGENDAR" && l.equipamentos === 1)).toBe(true);
    expect(r.linhas[0]).toMatchObject({ referencia: "2026-11-01", localNome: "Unidade" });
    const mes = await listarAgenda(admCtx(), { mes: "2026-12" }, amb.deps, AGORA);
    expect(mes.linhas.map((l) => l.referencia)).toEqual(["2026-12-01"]);
    const filtroInvalido = await listarAgenda(admCtx(), { mes: "dez", estados: ["X"] }, amb.deps);
    expect(filtroInvalido.total).toBe(12);
  });

  it("RN-073: só técnicos ATIVO para escolher", async () => {
    const ids = (await listarTecnicosAtivos(admCtx(), amb.deps)).map((t) => t.id);
    expect(ids).toEqual(expect.arrayContaining([tecA, tecB]));
    expect(ids).not.toContain(tecInativo);
  });

  it("TECNICO e CLIENTE não usam a agenda do ADM (SEM_PERMISSAO; TL-131 é 404)", async () => {
    const v = await visitaDoMes(1);
    for (const ctx of [comoTecnico(), comoCliente()]) {
      expect((await erro(listarAgenda(ctx, {}, amb.deps)))?.codigo).toBe("SEM_PERMISSAO");
      expect(await obterVisita(ctx, v.id, amb.deps)).toBeNull();
      const agendar = agendarVisita(
        ctx,
        { id: v.id, rowVersion: v.rowVersion, data: "2026-11-20", tecnicoId: tecA },
        amb.deps,
      );
      expect((await erro(agendar))?.codigo).toBe("SEM_PERMISSAO");
      const cancelar = cancelarVisita(ctx, { id: v.id, rowVersion: v.rowVersion }, amb.deps);
      expect((await erro(cancelar))?.codigo).toBe("SEM_PERMISSAO");
    }
    expect((await visitaDoMes(1)).status).toBe("A_AGENDAR");
  });
});

describe("FL-10 agendar, remarcar e trocar técnico", () => {
  it("E-10.1: sem data ou sem técnico, erro no campo", async () => {
    const v = await visitaDoMes(2);
    const semData = await erro(
      agendarVisita(
        admCtx(),
        { id: v.id, rowVersion: v.rowVersion, data: "", tecnicoId: tecA },
        amb.deps,
      ),
    );
    expect(JSON.stringify(semData)).toContain("Informe a data.");
    const semTecnico = await erro(
      agendarVisita(
        admCtx(),
        { id: v.id, rowVersion: v.rowVersion, data: "2026-12-10", tecnicoId: "" },
        amb.deps,
      ),
    );
    expect(JSON.stringify(semTecnico)).toContain("Escolha o técnico.");
  });

  it("RN-069 e RN-102: agenda, grava o histórico num grupo e notifica técnico e cliente", async () => {
    const v = await visitaDoMes(2); // dezembro
    const r = await agendarVisita(
      admCtx(),
      { id: v.id, rowVersion: v.rowVersion, data: "2026-12-10", horario: "08:30", tecnicoId: tecA },
      amb.deps,
      AGORA,
    );
    expect(r).toEqual({
      mudou: true,
      avisos: { foraDoMes: null, noPassado: null },
      notificacoes: 2,
    });
    expect((await visitaDoMes(2)).status).toBe("AGENDADA");
    const h = await historico(v.id);
    expect(h.map((x) => [x.campo, x.de, x.para])).toEqual([
      ["DATA", null, "2026-12-10"],
      ["ESTADO", "A_AGENDAR", "AGENDADA"],
      ["HORARIO", null, "08:30"],
      ["TECNICO", null, tecA],
    ]);
    expect(new Set(h.map((x) => x.grupo)).size).toBe(1);
    expect(h.every((x) => x.autor === admCtx().userId)).toBe(true);
    const n = await notificacoes(v.id, "VISITA_AGENDADA");
    expect(n.map((x) => x.para).sort()).toEqual([tecA, usuarioCliente].sort());
    expect(n[0]?.body).toBe("Visita em Unidade agendada para 10/12/2026 às 08:30.");
  });

  it("mesma data, horário e técnico: nada muda, nada é notificado", async () => {
    const v = await visitaDoMes(2);
    const r = await agendarVisita(
      admCtx(),
      { id: v.id, rowVersion: v.rowVersion, data: "2026-12-10", horario: "08:30", tecnicoId: tecA },
      amb.deps,
      AGORA,
    );
    expect(r.mudou).toBe(false);
    expect((await visitaDoMes(2)).rowVersion).toBe(v.rowVersion);
    expect(await historico(v.id)).toHaveLength(4);
  });

  it("CA-18.3, RN-072 e CA-19.1: remarca fora do mês, com aviso e notificação com data antiga e nova", async () => {
    const v = await visitaDoMes(2);
    const r = await agendarVisita(
      admCtx(),
      {
        id: v.id,
        rowVersion: v.rowVersion,
        data: "2027-01-05",
        horario: "08:30",
        tecnicoId: tecA,
        motivo: "Cliente pediu",
      },
      amb.deps,
      AGORA,
    );
    expect(r.avisos.foraDoMes).toBe(
      "Data fora do mês de referência (12/2026). A visita continua cobrindo 12/2026.",
    );
    const tela = await obterVisita(admCtx(), v.id, amb.deps, AGORA);
    expect(tela).toMatchObject({ referencia: "2026-12-01", data: "2027-01-05", indice: 2 });
    expect(tela?.foraDoMes).not.toBeNull();
    const n = await notificacoes(v.id, "VISITA_REMARCADA");
    expect(n.map((x) => x.para).sort()).toEqual([tecA, usuarioCliente].sort());
    expect(n[0]?.body).toBe(
      "A visita em Unidade passou de 10/12/2026 às 08:30 para 05/01/2027 às 08:30.",
    );
    expect(n[0]?.payload).toEqual({
      de: { data: "2026-12-10", horario: "08:30" },
      para: { data: "2027-01-05", horario: "08:30" },
    });
    expect((await historico(v.id)).at(-1)).toMatchObject({
      campo: "DATA",
      motivo: "Cliente pediu",
    });
  });

  it("CA-18.1 e RN-103: troca o técnico; o anterior, o novo e o cliente são notificados", async () => {
    const v = await visitaDoMes(2);
    await agendarVisita(
      admCtx(),
      { id: v.id, rowVersion: v.rowVersion, data: "2027-01-05", horario: "08:30", tecnicoId: tecB },
      amb.deps,
      AGORA,
    );
    const n = await notificacoes(v.id, "TECNICO_TROCADO");
    expect(n.map((x) => x.para).sort()).toEqual([tecA, tecB, usuarioCliente].sort());
    expect(await notificacoes(v.id, "VISITA_REMARCADA")).toHaveLength(2); // só a da remarcação
    const tela = await obterVisita(admCtx(), v.id, amb.deps, AGORA);
    expect(tela?.tecnicoId).toBe(tecB);
    // Histórico mostra nomes (03: o valor gravado é o uuid).
    expect(tela?.historico[0]).toMatchObject({ campo: "TECNICO", de: "TECNICO", para: "TECNICO" });
    expect((await historico(v.id)).at(-1)).toMatchObject({
      campo: "TECNICO",
      de: tecA,
      para: tecB,
    });
  });

  it("E-10.2: técnico inativo é recusado e nada é gravado", async () => {
    const v = await visitaDoMes(3);
    const e = await erro(
      agendarVisita(
        admCtx(),
        { id: v.id, rowVersion: v.rowVersion, data: "2027-01-10", tecnicoId: tecInativo },
        amb.deps,
      ),
    );
    expect(e).toMatchObject({ codigo: "TECNICO_INATIVO", campo: "tecnicoId" });
    expect((await visitaDoMes(3)).status).toBe("A_AGENDAR");
    expect(await historico(v.id)).toHaveLength(0);
  });

  it("E-10.5: row_version velho → ALTERADO_POR_OUTRO", async () => {
    const v = await visitaDoMes(2);
    const e = await erro(
      agendarVisita(
        admCtx(),
        { id: v.id, rowVersion: v.rowVersion - 1, data: "2027-01-06", tecnicoId: tecB },
        amb.deps,
      ),
    );
    expect(e?.codigo).toBe("ALTERADO_POR_OUTRO");
  });

  it("RN-071 e CA-18.2: visita EM_ANDAMENTO não remarca, não troca técnico nem cancela", async () => {
    const v = await visitaDoMes(4);
    await amb.comoSistema(async (tx) => {
      await tx`UPDATE visit SET scheduled_date = '2027-02-10', technician_user_id = ${tecA},
        status = 'AGENDADA' WHERE id = ${v.id}`;
      await tx`UPDATE visit SET status = 'EM_ANDAMENTO', started_at = now(),
        started_by_user_id = ${tecA} WHERE id = ${v.id}`;
    });
    const atual = await visitaDoMes(4);
    const remarcar = await erro(
      agendarVisita(
        admCtx(),
        { id: v.id, rowVersion: atual.rowVersion, data: "2027-02-11", tecnicoId: tecB },
        amb.deps,
      ),
    );
    expect(remarcar).toMatchObject({ codigo: "ESTADO", message: "Visita em andamento." });
    const cancelar = await erro(
      cancelarVisita(admCtx(), { id: v.id, rowVersion: atual.rowVersion }, amb.deps),
    );
    expect(cancelar?.codigo).toBe("ESTADO");
    const tela = await obterVisita(admCtx(), v.id, amb.deps, AGORA);
    expect(Object.values(tela?.acoes ?? {}).some(Boolean)).toBe(false);
  });
});

describe("FL-10 cancelar (RN-070, RN-075)", () => {
  it("A_AGENDAR cancelada: vínculos encerrados, ocorrências seguem PREVISTA, cliente notificado", async () => {
    const v = await visitaDoMes(5);
    const r = await cancelarVisita(admCtx(), { id: v.id, rowVersion: v.rowVersion }, amb.deps);
    expect(r.notificacoes).toBe(1); // sem técnico: só o usuário do cliente
    expect((await visitaDoMes(5)).status).toBe("CANCELADA");
    const vinculos = (await amb.owner`SELECT removal_reason AS motivo, removed_by_user_id AS por,
        o.status FROM visit_occurrence vo JOIN occurrence o ON o.id = vo.occurrence_id
      WHERE vo.visit_id = ${v.id}`) as unknown as { motivo: string; por: string; status: string }[];
    expect(vinculos.length).toBeGreaterThan(0);
    expect(
      vinculos.every(
        (x) =>
          x.motivo === "VISITA_CANCELADA" && x.por === admCtx().userId && x.status === "PREVISTA",
      ),
    ).toBe(true);
    const [n] = await notificacoes(v.id, "VISITA_CANCELADA");
    expect(n).toMatchObject({
      para: usuarioCliente,
      body: "A visita em Unidade do mês 03/2027 foi cancelada.",
    });
    expect(await historico(v.id)).toMatchObject([
      { campo: "ESTADO", de: "A_AGENDAR", para: "CANCELADA", motivo: null },
    ]);
    const tela = await obterVisita(admCtx(), v.id, amb.deps, AGORA);
    expect(tela).toMatchObject({ estado: "CANCELADA", canceladaPor: "ADM Teste", itens: [] });
  });

  it("AGENDADA cancelada com motivo: técnico e cliente notificados com a data", async () => {
    const v = await visitaDoMes(6);
    await agendarVisita(
      admCtx(),
      { id: v.id, rowVersion: v.rowVersion, data: "2027-04-15", tecnicoId: tecA },
      amb.deps,
      AGORA,
    );
    const atual = await visitaDoMes(6);
    await cancelarVisita(
      admCtx(),
      { id: v.id, rowVersion: atual.rowVersion, motivo: "Local fechado" },
      amb.deps,
    );
    const n = await notificacoes(v.id, "VISITA_CANCELADA");
    expect(n.map((x) => x.para).sort()).toEqual([tecA, usuarioCliente].sort());
    expect(n[0]?.body).toBe("A visita em Unidade marcada para 15/04/2027 foi cancelada.");
    const tela = await obterVisita(admCtx(), v.id, amb.deps, AGORA);
    expect(tela?.motivoDoCancelamento).toBe("Local fechado");
    const de2 = await erro(
      cancelarVisita(
        admCtx(),
        { id: v.id, rowVersion: (await visitaDoMes(6)).rowVersion },
        amb.deps,
      ),
    );
    expect(de2).toMatchObject({ codigo: "ESTADO", message: "A visita foi cancelada." });
  });
});

describe("TL-131 e banco", () => {
  it("itens, ações e atrasada (RN-109) na tela da visita", async () => {
    const v = await visitaDoMes(7);
    await agendarVisita(
      admCtx(),
      { id: v.id, rowVersion: v.rowVersion, data: "2027-05-03", tecnicoId: tecA },
      amb.deps,
      AGORA,
    );
    const depois = new Date("2027-05-04T12:00:00Z");
    const tela = await obterVisita(admCtx(), v.id, amb.deps, depois);
    expect(tela).toMatchObject({ estado: "AGENDADA", atrasada: true, origem: "AUTOMATICA" });
    expect(tela?.acoes).toMatchObject({ agendar: false, remarcar: true, cancelar: true });
    expect(tela?.itens.length).toBeGreaterThan(0);
    expect(tela?.itens.every((i) => i.mes === "2027-05-01" && i.estado === "PREVISTA")).toBe(true);
    const atrasadas = await listarAgenda(admCtx(), { soAtrasadas: true }, amb.deps, depois);
    expect(atrasadas.linhas.map((l) => l.id)).toContain(v.id);
  });

  it("RN-073 no banco: atribuir quem não é TECNICO ATIVO é recusado", async () => {
    const v = await visitaDoMes(8);
    const falha = await failureText(
      amb.comoSistema(
        (tx) => tx`UPDATE visit SET technician_user_id = ${usuarioCliente} WHERE id = ${v.id}`,
      ),
    );
    expect(falha).toContain("precisa ser TECNICO ATIVO (RN-073)");
  });
});
