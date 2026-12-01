import { describe, expect, it } from "vitest";
import { modoDoLancamento } from "./lancamento";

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
