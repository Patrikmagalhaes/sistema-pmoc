import { describe, expect, it } from "vitest";
import { modoDoLancamento, problemaNaDataDeExecucao } from "./lancamento";

describe("modoDoLancamento (FL-13; RN-090; E-13.1)", () => {
  it("visita não registrada é lançada; registrada é corrigida", () => {
    expect(modoDoLancamento("A_AGENDAR")).toBe("LANCAR");
    expect(modoDoLancamento("AGENDADA")).toBe("LANCAR");
    expect(modoDoLancamento("EM_ANDAMENTO")).toBe("LANCAR");
    expect(modoDoLancamento("REGISTRADA")).toBe("CORRIGIR");
  });

  it("E-13.1: visita cancelada não tem lançamento", () => {
    expect(modoDoLancamento("CANCELADA")).toBeNull();
  });
});

describe("problemaNaDataDeExecucao (E-13.4; RN-031)", () => {
  const hoje = "2026-12-01";

  it("hoje e datas passadas valem", () => {
    expect(problemaNaDataDeExecucao("2026-12-01", hoje)).toBeNull();
    expect(problemaNaDataDeExecucao("2026-11-20", hoje)).toBeNull();
  });

  it("data futura é recusada", () => {
    expect(problemaNaDataDeExecucao("2026-12-02", hoje)).toBe("FUTURA");
  });

  it("vazia ou inexistente é inválida", () => {
    expect(problemaNaDataDeExecucao(null, hoje)).toBe("INVALIDA");
    expect(problemaNaDataDeExecucao("", hoje)).toBe("INVALIDA");
    expect(problemaNaDataDeExecucao("2026-02-30", hoje)).toBe("INVALIDA");
    expect(problemaNaDataDeExecucao("01/12/2026", hoje)).toBe("INVALIDA");
  });
});
