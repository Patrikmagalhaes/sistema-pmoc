import { describe, expect, it } from "vitest";
import { janelaDeDatas, somarDias } from "./janela";

describe("05 §6.7: janela da agenda no aparelho", () => {
  it("de ontem até +7 dias", () => {
    expect(janelaDeDatas("2026-11-30", 0)).toEqual({ de: "2026-11-29", ate: "2026-12-07" });
  });

  it("TL-207 'Baixar mais 7 dias' amplia o fim, com teto de 56 dias extras", () => {
    expect(janelaDeDatas("2026-11-30", 7).ate).toBe("2026-12-14");
    expect(janelaDeDatas("2026-11-30", 9999).ate).toBe(somarDias("2026-12-07", 56));
    expect(janelaDeDatas("2026-11-30", -3).ate).toBe("2026-12-07");
  });

  it("vira mês e ano", () => {
    expect(somarDias("2026-12-31", 1)).toBe("2027-01-01");
    expect(somarDias("2027-03-01", -1)).toBe("2027-02-28");
  });
});
