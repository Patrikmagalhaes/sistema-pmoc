import { describe, expect, it } from "vitest";
import { dataEsperadaDoJ01, j01Atrasado } from "./saude";

/** 06 OBS-51 e DSP-06: o J-01 do dia deve terminar até 06:00 de São Paulo (UTC−3). */
describe("prontidão: J-01 do dia (OBS-51, DSP-06)", () => {
  it("antes das 06:00 de São Paulo, o esperado é o J-01 de ontem", () => {
    // 05:59 em São Paulo = 08:59 UTC.
    expect(dataEsperadaDoJ01(new Date("2026-12-02T08:59:00Z"))).toBe("2026-12-01");
  });

  it("a partir das 06:00 de São Paulo, o esperado é o de hoje", () => {
    expect(dataEsperadaDoJ01(new Date("2026-12-02T09:00:00Z"))).toBe("2026-12-02");
  });

  it("perto da meia-noite UTC ainda vale o dia de São Paulo", () => {
    // 01:30 UTC de 03/12 = 22:30 de 02/12 em São Paulo.
    expect(dataEsperadaDoJ01(new Date("2026-12-03T01:30:00Z"))).toBe("2026-12-02");
  });

  it("virada de mês e de ano antes das 06:00", () => {
    expect(dataEsperadaDoJ01(new Date("2027-01-01T05:00:00Z"))).toBe("2026-12-31");
    expect(dataEsperadaDoJ01(new Date("2026-03-01T07:00:00Z"))).toBe("2026-02-28");
  });

  it("degraded sem nenhum J-01 com sucesso ou com o último anterior ao esperado", () => {
    const agora = new Date("2026-12-02T12:00:00Z");
    expect(j01Atrasado(agora, null)).toBe(true);
    expect(j01Atrasado(agora, "2026-12-01")).toBe(true);
    expect(j01Atrasado(agora, "2026-12-02")).toBe(false);
  });

  it("de madrugada, o J-01 de ontem basta", () => {
    expect(j01Atrasado(new Date("2026-12-02T04:00:00Z"), "2026-12-01")).toBe(false);
  });
});
