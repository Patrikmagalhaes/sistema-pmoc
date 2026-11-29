/**
 * Etapa 5 – agenda do ADM (FL-10; RF-17, RF-18; TL-130, TL-131). RN-069 a RN-073, RN-075, RN-102,
 * RN-103, RN-109, RN-141; CA-18.1, CA-18.2, CA-18.3, CA-19.1; E-10.1 a E-10.5.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  agendarVisita,
  cancelarVisita,
  criarVisitaAvulsa,
  dividirVisita,
  incluirPendencias,
  listarAgenda,
  listarAgendaDoMes,
  listarLocaisParaAvulsa,
  listarOcorrenciasParaAvulsa,
  listarPendenciasParaIncluir,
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

describe("TL-130 calendário (DFT-18)", () => {
  it("o mês traz só as visitas agendadas nele; filtra por técnico; mês inválido vira o atual", async () => {
    const jan = await listarAgendaDoMes(admCtx(), {}, "2027-01", amb.deps, AGORA);
    expect(jan.mes).toBe("2027-01");
    expect(jan.linhas.length).toBeGreaterThan(0);
    expect(jan.linhas.every((l) => l.data?.startsWith("2027-01-"))).toBe(true);
    const doB = await listarAgendaDoMes(admCtx(), { tecnicoId: tecB }, "2027-01", amb.deps, AGORA);
    expect(doB.linhas.every((l) => l.tecnicoId === tecB)).toBe(true);
    expect((await listarAgendaDoMes(admCtx(), {}, "x", amb.deps, AGORA)).mes).toBe("2026-11");
    const e = await erro(listarAgendaDoMes(comoTecnico(), {}, "2027-01", amb.deps));
    expect(e?.codigo).toBe("SEM_PERMISSAO");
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

describe("FL-10 dividir, visita avulsa e incluir pendências (RN-061 a RN-064)", () => {
  /** 2 equipamentos × 2 atividades mensais: 4 ocorrências por mês. */
  let p2: { pmocId: string; localId: string; equipamentos: string[] };

  const visitasDoMes = async (mes: number) =>
    (await amb.owner`SELECT id, row_version AS "rowVersion", status, origin
      FROM visit WHERE pmoc_id = ${p2.pmocId} AND reference_month_index = ${mes}
        AND deleted_at IS NULL ORDER BY created_at`) as unknown as {
      id: string;
      rowVersion: number;
      status: string;
      origin: string;
    }[];
  const vinculosAtivos = async (visitaId: string) =>
    (await amb.owner`SELECT o.id, o.equipment_id AS equipamento FROM visit_occurrence vo
      JOIN occurrence o ON o.id = vo.occurrence_id
      WHERE vo.visit_id = ${visitaId} AND vo.removed_at IS NULL
      ORDER BY o.equipment_id, o.id`) as unknown as { id: string; equipamento: string }[];

  beforeAll(async () => {
    const tipo = await amb.novoTipo("DIV", ["MM", "MM"]);
    const c = await amb.cenario([tipo, tipo]);
    await amb.emitir(c.pmocId);
    p2 = { pmocId: c.pmocId, localId: c.localId, equipamentos: c.equipamentos };
  }, 300_000);

  it("RN-062 e CA-17.2: divide por equipamento; cada ocorrência fica em uma só das duas", async () => {
    const [v] = await visitasDoMes(1);
    if (!v) throw new Error("sem visita");
    const antes = await vinculosAtivos(v.id);
    expect(antes).toHaveLength(4);
    const doSegundo = antes.filter((x) => x.equipamento === p2.equipamentos[1]).map((x) => x.id);
    const { novaVisitaId } = await dividirVisita(
      admCtx(),
      { id: v.id, rowVersion: v.rowVersion, ocorrencias: doSegundo },
      amb.deps,
    );
    const nova = await obterVisita(admCtx(), novaVisitaId, amb.deps, AGORA);
    expect(nova).toMatchObject({
      estado: "A_AGENDAR",
      origem: "DIVISAO",
      visitaDeOrigemId: v.id,
      referencia: "2026-11-01",
      indice: 1,
    });
    expect((await vinculosAtivos(novaVisitaId)).map((x) => x.id).sort()).toEqual(doSegundo.sort());
    const ficaram = await vinculosAtivos(v.id);
    expect(ficaram).toHaveLength(2);
    expect(ficaram.every((x) => x.equipamento === p2.equipamentos[0])).toBe(true);
    const motivos = (await amb.owner`SELECT removal_reason AS m FROM visit_occurrence
      WHERE visit_id = ${v.id} AND removed_at IS NOT NULL`) as unknown as { m: string }[];
    expect(motivos.map((x) => x.m)).toEqual(["DIVISAO", "DIVISAO"]);
  });

  it("E-10.6: nenhuma, todas ou ocorrência de outra visita são recusadas", async () => {
    const [v, nova] = await visitasDoMes(1);
    if (!v || !nova) throw new Error("sem visitas");
    const minhas = (await vinculosAtivos(v.id)).map((x) => x.id);
    const outra = (await vinculosAtivos(nova.id)).map((x) => x.id);
    const casos: [string[], string][] = [
      [[], "Escolha ao menos uma ocorrência para a nova visita."],
      [minhas, "Cada visita precisa de ao menos uma ocorrência."],
      [[minhas[0] as string, outra[0] as string], "não está mais nesta visita"],
    ];
    for (const [ocorrencias, msg] of casos) {
      const e = await erro(
        dividirVisita(admCtx(), { id: v.id, rowVersion: v.rowVersion, ocorrencias }, amb.deps),
      );
      expect(e?.codigo).toBe("VALIDACAO");
      expect(e?.message).toContain(msg);
    }
    expect(await visitasDoMes(1)).toHaveLength(2);
  });

  it("RN-063: visita avulsa só com ocorrências do mês sem visita ativa", async () => {
    const locais = await listarLocaisParaAvulsa(admCtx(), amb.deps);
    const local = locais.find((l) => l.localId === p2.localId);
    expect(local?.meses.slice(0, 2)).toEqual([
      { indice: 1, referencia: "2026-11-01" },
      { indice: 2, referencia: "2026-12-01" },
    ]);
    // Com a visita automática do mês 3, nada está livre; cancelada, as 4 ficam livres (RN-075).
    const livresAntes = await listarOcorrenciasParaAvulsa(
      admCtx(),
      { localId: p2.localId, indice: 3 },
      amb.deps,
    );
    expect(livresAntes).toEqual([]);
    const [m3] = await visitasDoMes(3);
    if (!m3) throw new Error("sem visita");
    await cancelarVisita(admCtx(), { id: m3.id, rowVersion: m3.rowVersion }, amb.deps);
    const livres = await listarOcorrenciasParaAvulsa(
      admCtx(),
      { localId: p2.localId, indice: 3 },
      amb.deps,
    );
    expect(livres).toHaveLength(4);
    const escolhidas = livres.slice(0, 2).map((o) => o.ocorrenciaId);
    const { id } = await criarVisitaAvulsa(
      admCtx(),
      { localId: p2.localId, indice: 3, ocorrencias: escolhidas },
      amb.deps,
    );
    expect(await obterVisita(admCtx(), id, amb.deps, AGORA)).toMatchObject({
      estado: "A_AGENDAR",
      origem: "AVULSA",
      referencia: "2027-01-01",
    });
    const restantes = await listarOcorrenciasParaAvulsa(
      admCtx(),
      { localId: p2.localId, indice: 3 },
      amb.deps,
    );
    expect(restantes).toHaveLength(2);
    const ocupada = await erro(
      criarVisitaAvulsa(
        admCtx(),
        { localId: p2.localId, indice: 3, ocorrencias: escolhidas },
        amb.deps,
      ),
    );
    expect(ocupada).toMatchObject({ codigo: "VALIDACAO", campo: "ocorrencias" });
  });

  it("RN-063: local sem PMOC emitido não recebe visita avulsa", async () => {
    const tipo = await amb.novoTipo("AVS", ["MM"]);
    const rascunho = await amb.cenario([tipo]);
    const e = await erro(
      criarVisitaAvulsa(
        admCtx(),
        { localId: rascunho.localId, indice: 1, ocorrencias: [rascunho.equipamentos[0] as string] },
        amb.deps,
      ),
    );
    expect(e).toMatchObject({ codigo: "ESTADO", message: "Este local não tem PMOC emitido." });
  });

  it("RN-064: inclui pendências; a A_AGENDAR esvaziada é excluída e a AGENDADA, cancelada e notificada", async () => {
    // Pendências do mês 1 (nas duas visitas da divisão) e do mês 2 (numa visita já iniciada).
    const [m2] = await visitasDoMes(2);
    if (!m2) throw new Error("sem visita");
    await amb.comoSistema(async (tx) => {
      await tx`UPDATE occurrence SET status = 'PENDENTE', pending_since = '2026-12-01'
        WHERE pmoc_id = ${p2.pmocId} AND month_index IN (1, 2)`;
      await tx`UPDATE visit SET scheduled_date = '2026-12-05', technician_user_id = ${tecA},
        status = 'AGENDADA' WHERE id = ${m2.id}`;
      await tx`UPDATE visit SET status = 'EM_ANDAMENTO', started_at = now() WHERE id = ${m2.id}`;
    });
    const [original, dividida] = await visitasDoMes(1);
    if (!original || !dividida) throw new Error("sem visitas");
    await agendarVisita(
      admCtx(),
      { id: original.id, rowVersion: original.rowVersion, data: "2026-11-20", tecnicoId: tecA },
      amb.deps,
      AGORA,
    );
    const [m4] = await visitasDoMes(4);
    if (!m4) throw new Error("sem visita");

    const opcoes = await listarPendenciasParaIncluir(admCtx(), m4.id, amb.deps);
    // Só as do mês 1: as do mês 2 estão numa visita iniciada.
    expect(opcoes).toHaveLength(4);
    expect(opcoes.every((o) => o.mes === "2026-11-01" && o.estado === "PENDENTE")).toBe(true);

    const daDividida = opcoes
      .filter((o) => o.visitaAtualId === dividida.id)
      .map((o) => o.ocorrenciaId);
    const r1 = await incluirPendencias(
      admCtx(),
      { id: m4.id, rowVersion: m4.rowVersion, ocorrencias: daDividida },
      amb.deps,
    );
    expect(r1).toEqual({ incluidas: 2, visitasEsvaziadas: 1 });
    const [excluida] = (await amb.owner`SELECT deleted_at IS NOT NULL AS excluida
      FROM visit WHERE id = ${dividida.id}`) as unknown as { excluida: boolean }[];
    expect(excluida?.excluida).toBe(true);

    const daOriginal = opcoes
      .filter((o) => o.visitaAtualId === original.id)
      .map((o) => o.ocorrenciaId);
    await incluirPendencias(
      admCtx(),
      { id: m4.id, rowVersion: m4.rowVersion, ocorrencias: daOriginal },
      amb.deps,
    );
    const cancelada = await obterVisita(admCtx(), original.id, amb.deps, AGORA);
    expect(cancelada).toMatchObject({ estado: "CANCELADA", canceladaPor: null });
    expect(cancelada?.historico[0]).toMatchObject({
      campo: "ESTADO",
      para: "CANCELADA",
      autor: null,
    });
    const avisados = (await notificacoes(original.id, "VISITA_CANCELADA")).map((n) => n.para);
    expect(avisados).toContain(tecA);

    // RN-031: a pendência continua no mês previsto original dentro da visita do mês 4.
    const tela = await obterVisita(admCtx(), m4.id, amb.deps, AGORA);
    expect(tela?.itens.filter((i) => i.mes === "2026-11-01")).toHaveLength(4);
    expect(tela?.itens.filter((i) => i.mes === "2027-02-01")).toHaveLength(4);
    expect(await listarPendenciasParaIncluir(admCtx(), m4.id, amb.deps)).toEqual([]);
  });

  it("TECNICO e CLIENTE não dividem, não criam avulsa nem incluem pendências", async () => {
    const [m5] = await visitasDoMes(5);
    if (!m5) throw new Error("sem visita");
    for (const ctx of [comoTecnico(), comoCliente()]) {
      const chamadas: Promise<unknown>[] = [
        dividirVisita(ctx, { id: m5.id, rowVersion: m5.rowVersion, ocorrencias: [] }, amb.deps),
        incluirPendencias(
          ctx,
          { id: m5.id, rowVersion: m5.rowVersion, ocorrencias: [m5.id] },
          amb.deps,
        ),
        criarVisitaAvulsa(ctx, { localId: p2.localId, indice: 5, ocorrencias: [m5.id] }, amb.deps),
        listarPendenciasParaIncluir(ctx, m5.id, amb.deps),
        listarLocaisParaAvulsa(ctx, amb.deps),
      ];
      for (const c of chamadas) expect((await erro(c))?.codigo).toBe("SEM_PERMISSAO");
    }
  });
});
