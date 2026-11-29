import { describe, expect, it } from "vitest";
import {
  acoesDaVisita,
  avisosDeAgenda,
  mudancasDeAgenda,
  textoAgendada,
  textoCancelada,
  textoRemarcada,
  textoTecnicoTrocado,
  visitaAtrasada,
} from "./agenda";

const T1 = "00000000-0000-4000-8000-000000000001";
const T2 = "00000000-0000-4000-8000-000000000002";

describe("04 TL-131: ações por estado", () => {
  it("A_AGENDAR agenda; AGENDADA remarca; as duas cancelam, dividem e incluem pendências", () => {
    expect(acoesDaVisita("A_AGENDAR")).toEqual({
      agendar: true,
      remarcar: false,
      cancelar: true,
      dividir: true,
      incluirPendencias: true,
    });
    expect(acoesDaVisita("AGENDADA")).toMatchObject({
      agendar: false,
      remarcar: true,
      cancelar: true,
    });
  });

  it("RN-071 e E-10.4: iniciada, registrada ou cancelada não tem ação de agenda", () => {
    for (const e of ["EM_ANDAMENTO", "REGISTRADA", "CANCELADA"] as const) {
      expect(Object.values(acoesDaVisita(e)).some(Boolean)).toBe(false);
    }
  });
});

describe("RN-070: mudanças gravadas no histórico, uma por campo", () => {
  it("agendar grava data, horário, técnico e o estado", () => {
    const m = mudancasDeAgenda(
      { estado: "A_AGENDAR", data: null, horario: null, tecnicoId: null },
      { data: "2026-12-10", horario: "08:30", tecnicoId: T1 },
    );
    expect(m).toEqual([
      { campo: "DATA", de: null, para: "2026-12-10" },
      { campo: "HORARIO", de: null, para: "08:30" },
      { campo: "TECNICO", de: null, para: T1 },
      { campo: "ESTADO", de: "A_AGENDAR", para: "AGENDADA" },
    ]);
  });

  it("agendar sem horário não grava HORARIO", () => {
    const m = mudancasDeAgenda(
      { estado: "A_AGENDAR", data: null, horario: null, tecnicoId: null },
      { data: "2026-12-10", horario: null, tecnicoId: T1 },
    );
    expect(m.map((x) => x.campo)).toEqual(["DATA", "TECNICO", "ESTADO"]);
  });

  it("remarcar grava só o que mudou; nada mudou → nenhuma linha", () => {
    const atual = {
      estado: "AGENDADA" as const,
      data: "2026-12-10",
      horario: "08:30",
      tecnicoId: T1,
    };
    expect(
      mudancasDeAgenda(atual, { data: "2026-12-11", horario: "08:30", tecnicoId: T2 }),
    ).toEqual([
      { campo: "DATA", de: "2026-12-10", para: "2026-12-11" },
      { campo: "TECNICO", de: T1, para: T2 },
    ]);
    expect(
      mudancasDeAgenda(atual, { data: "2026-12-10", horario: "08:30", tecnicoId: T1 }),
    ).toEqual([]);
  });
});

describe("avisos da tela (permitem, não bloqueiam)", () => {
  it("RN-072 / RN-116: data fora do mês de referência", () => {
    expect(avisosDeAgenda("2027-01-05", "2026-12-01", "2026-12-01").foraDoMes).toBe(
      "Data fora do mês de referência (12/2026). A visita continua cobrindo 12/2026.",
    );
    expect(avisosDeAgenda("2026-12-31", "2026-12-01", "2026-12-01").foraDoMes).toBeNull();
  });

  it("E-10.8: data no passado", () => {
    expect(avisosDeAgenda("2026-12-01", "2026-12-01", "2026-12-02").noPassado).toBe(
      "Data no passado.",
    );
    expect(avisosDeAgenda("2026-12-02", "2026-12-01", "2026-12-02").noPassado).toBeNull();
  });
});

describe("RN-109: visita atrasada (o estado não muda sozinho)", () => {
  it("AGENDADA com data antes de hoje", () => {
    expect(visitaAtrasada("AGENDADA", "2026-12-01", null, "2026-12-02")).toBe(true);
    expect(visitaAtrasada("AGENDADA", "2026-12-02", null, "2026-12-02")).toBe(false);
  });

  it("EM_ANDAMENTO iniciada antes de hoje", () => {
    expect(visitaAtrasada("EM_ANDAMENTO", "2026-12-05", "2026-12-01", "2026-12-02")).toBe(true);
    expect(visitaAtrasada("EM_ANDAMENTO", "2026-12-01", "2026-12-02", "2026-12-02")).toBe(false);
  });

  it("os outros estados nunca", () => {
    for (const e of ["A_AGENDAR", "REGISTRADA", "CANCELADA"] as const) {
      expect(visitaAtrasada(e, "2020-01-01", "2020-01-01", "2026-12-02")).toBe(false);
    }
  });
});

describe("textos das notificações (RN-102, RN-103; CA-19.1)", () => {
  it("agendada, com e sem horário", () => {
    expect(textoAgendada("Matriz", "2026-12-10", "08:30").corpo).toBe(
      "Visita em Matriz agendada para 10/12/2026 às 08:30.",
    );
    expect(textoAgendada("Matriz", "2026-12-10", null).corpo).toBe(
      "Visita em Matriz agendada para 10/12/2026.",
    );
  });

  it("remarcada mostra a data antiga e a nova", () => {
    expect(
      textoRemarcada(
        "Matriz",
        { data: "2026-12-10", horario: null },
        { data: "2026-12-12", horario: "14:00" },
      ),
    ).toEqual({
      titulo: "Visita remarcada",
      corpo: "A visita em Matriz passou de 10/12/2026 para 12/12/2026 às 14:00.",
    });
  });

  it("técnico trocado", () => {
    expect(textoTecnicoTrocado("Matriz", "2026-12-10", null, "Ana", "Bruno").corpo).toBe(
      "A visita em Matriz de 10/12/2026 passou de Ana para Bruno.",
    );
  });

  it("cancelada com data, e sem data (A_AGENDAR) cita o mês", () => {
    expect(textoCancelada("Matriz", "2026-12-10", "2026-12-01").corpo).toBe(
      "A visita em Matriz marcada para 10/12/2026 foi cancelada.",
    );
    expect(textoCancelada("Matriz", null, "2026-12-01").corpo).toBe(
      "A visita em Matriz do mês 12/2026 foi cancelada.",
    );
  });
});
