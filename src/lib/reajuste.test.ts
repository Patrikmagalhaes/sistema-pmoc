/** RN-195 (DEC-43): valor total e % de reajuste do contrato; máscaras da TL-112 (UF-03). */
import { describe, expect, it } from "vitest";
import {
  campoParaDecimal,
  decimalParaMascara,
  ehIndiceReajuste,
  exigePercentual,
  formatarMoeda,
  formatarPercentual,
  mascararMoeda,
  mascararPercentual,
  percentualReajusteValido,
  ROTULO_INDICE,
  valorTotalValido,
} from "./reajuste";

describe("RN-195 / CA-07.4: valor total", () => {
  it.each(["12000", "12000.5", "12000.00", "0.01", "9999999999.99"])("%s é válido", (v) => {
    expect(valorTotalValido(v)).toBe(true);
  });
  it.each(["", "0", "0.00", "-1", "12000.001", "12.000,00", "1e3", "99999999999", null, undefined])(
    "%s é recusado (E-06.8)",
    (v) => {
      expect(valorTotalValido(v)).toBe(false);
    },
  );
});

describe("RN-195 / CA-07.5: % de reajuste fixo", () => {
  it.each(["5", "5.00", "6.5", "0.01", "100", "100.00"])("%s é válido", (v) => {
    expect(percentualReajusteValido(v)).toBe(true);
  });
  it.each(["", "0", "0.00", "100.01", "101", "5.001", "-5", "5,00", null])(
    "%s é recusado (E-06.10)",
    (v) => {
      expect(percentualReajusteValido(v)).toBe(false);
    },
  );
  it("só o índice PERCENTUAL_FIXO exige %", () => {
    expect(exigePercentual("PERCENTUAL_FIXO")).toBe(true);
    for (const i of ["IGP_M", "IPCA", "INPC", "SEM_REAJUSTE", "", null]) {
      expect(exigePercentual(i)).toBe(false);
    }
  });
});

describe("enum contract_adjustment_index (03 §5)", () => {
  it("rótulos da tela (DEC-43)", () => {
    expect(Object.values(ROTULO_INDICE)).toEqual([
      "IGP-M",
      "IPCA",
      "INPC",
      "Sem reajuste",
      "Percentual fixo",
    ]);
  });
  it("reconhece só os valores do enum", () => {
    expect(ehIndiceReajuste("IPCA")).toBe(true);
    expect(ehIndiceReajuste("IGP-M")).toBe(false);
    expect(ehIndiceReajuste(undefined)).toBe(false);
  });
});

describe("máscaras da TL-112 (UF-03)", () => {
  it.each([
    ["", ""],
    ["0", "0,00"],
    ["5", "0,05"],
    ["1200000", "12.000,00"],
    ["R$ 12.000,00", "12.000,00"],
    ["00012", "0,12"],
    ["99999999999999", "9.999.999.999,99"],
  ])("moeda %s → %s", (v, m) => {
    expect(mascararMoeda(v)).toBe(m);
  });
  it.each([
    ["500", "5,00"],
    ["650", "6,50"],
    ["10000", "100,00"],
    ["999999", "999,99"],
  ])("percentual %s → %s", (v, m) => {
    expect(mascararPercentual(v)).toBe(m);
  });
  it("campo → decimal e decimal → campo", () => {
    expect(campoParaDecimal("12.000,00")).toBe("12000.00");
    expect(campoParaDecimal("6,50")).toBe("6.50");
    expect(campoParaDecimal("")).toBe("");
    expect(decimalParaMascara("12000.00")).toBe("12.000,00");
    expect(decimalParaMascara("12000.5")).toBe("12.000,50");
    expect(decimalParaMascara("12000")).toBe("12.000,00");
    expect(decimalParaMascara(null)).toBe("");
    expect(valorTotalValido(campoParaDecimal(mascararMoeda("1260000")))).toBe(true);
  });
  it("exibição", () => {
    expect(formatarMoeda("12600.00")).toBe("R$ 12.600,00");
    expect(formatarPercentual("5.00")).toBe("5,00 %");
    expect(formatarMoeda(null)).toBe("—");
    expect(formatarPercentual(null)).toBe("—");
  });
});
