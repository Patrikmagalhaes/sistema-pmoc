import { describe, expect, it } from "vitest";
import { avisosDeAgenda, nomeDoMes, outroMes, semanasDoMes } from "./agenda";

describe("calendário mensal da agenda (TL-130; DFT-18)", () => {
  it("novembro de 2026 começa num domingo e tem 5 semanas", () => {
    const s = semanasDoMes("2026-11");
    expect(s).toHaveLength(5);
    expect(s[0]?.[0]).toBe("2026-11-01");
    expect(s[4]?.slice(0, 2)).toEqual(["2026-11-29", "2026-11-30"]);
    expect(s[4]?.slice(2).every((d) => d === null)).toBe(true);
  });

  it("fevereiro de 2027 (28 dias) começa numa segunda: dia vazio no domingo", () => {
    const s = semanasDoMes("2027-02");
    expect(s[0]?.[0]).toBeNull();
    expect(s[0]?.[1]).toBe("2027-02-01");
    expect(s.flat().filter(Boolean)).toHaveLength(28);
    expect(s.every((w) => w.length === 7)).toBe(true);
  });

  it("mês anterior e seguinte, virando o ano", () => {
    expect(outroMes("2026-12", 1)).toBe("2027-01");
    expect(outroMes("2027-01", -1)).toBe("2026-12");
  });

  it("nome do mês", () => {
    expect(nomeDoMes("2026-03")).toBe("março de 2026");
  });

  it("os avisos do diálogo continuam no mesmo lugar (RN-072, E-10.8)", () => {
    expect(avisosDeAgenda("2026-12-05", "2026-12-01", "2026-12-01")).toEqual({
      foraDoMes: null,
      noPassado: null,
    });
  });
});
