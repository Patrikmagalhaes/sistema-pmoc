import { describe, expect, it } from "vitest";
import { chaveDePendencias, mesAno, textoDePendencias } from "./pendencias";

describe("RN-106: notificação agrupada de pendências", () => {
  it("dedupe_key por local e mês (doc 03; E-18.2)", () => {
    expect(chaveDePendencias("abc", "2026-11")).toBe("pendencias:abc:2026-11");
  });

  it("mês no formato da tela", () => {
    expect(mesAno("2027-01")).toBe("01/2027");
  });

  it("texto com a quantidade, no singular e no plural", () => {
    const g = { localId: "x", localNome: "Matriz", mes: "2026-11" };
    expect(textoDePendencias({ ...g, quantidade: 1 })).toBe(
      "1 ocorrência de Matriz prevista para 11/2026 ficou pendente.",
    );
    expect(textoDePendencias({ ...g, quantidade: 3 })).toBe(
      "3 ocorrências de Matriz previstas para 11/2026 ficaram pendentes.",
    );
  });
});
