import { describe, expect, it } from "vitest";
import { compararVersoes } from "./versao-app";

describe("05 §6.4: versão mínima do PWA", () => {
  it("compara parte a parte, numericamente", () => {
    expect(compararVersoes("0.1.0", "0.1.0")).toBe(0);
    expect(compararVersoes("0.10.0", "0.9.9")).toBe(1);
    expect(compararVersoes("0.1", "0.1.1")).toBe(-1);
    expect(compararVersoes("1.0.0-beta", "1.0.0")).toBe(0);
  });
});
