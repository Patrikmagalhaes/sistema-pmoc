/** RN-198 a RN-203 (DEC-45): frequência e meses de visita do contrato; grade da TL-112. */
import { describe, expect, it } from "vitest";
import {
  alternarMes,
  aplicarFrequencia,
  ehFrequenciaVisitas,
  mesAnoDoIndice,
  mesesDaFrequencia,
  mesesDeVisitaValidos,
  mesesTravadosAte,
  mesTravadoAlterado,
  ROTULO_FREQUENCIA,
  rotuloDoMes,
  visitasComNovasDatas,
  visitasDaRenovacao,
  visitasDoFormulario,
} from "./frequencia-visitas";

describe("mesesDaFrequencia (RN-198)", () => {
  it.each([
    ["MENSAL", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]],
    ["BIMESTRAL", [1, 3, 5, 7, 9, 11]],
    ["TRIMESTRAL", [1, 4, 7, 10]],
    ["SEMESTRAL", [1, 7]],
    ["ANUAL", [1]],
  ] as const)("contrato de 12 meses, %s", (f, esperado) => {
    expect(mesesDaFrequencia(f, 12)).toEqual(esperado);
  });

  it("CA-07.8: trimestral de jan a dez = jan, abr, jul, out", () => {
    expect(mesesDaFrequencia("TRIMESTRAL", 12).map((m) => rotuloDoMes("2027-01-01", m))).toEqual([
      "01/27",
      "04/27",
      "07/27",
      "10/27",
    ]);
  });

  it("anual em 18 meses = 1 e 13", () => {
    expect(mesesDaFrequencia("ANUAL", 18)).toEqual([1, 13]);
  });
});

describe("mesesDeVisitaValidos (RN-198, mesmo teste do CHECK)", () => {
  it("fixa só com o padrão exato", () => {
    expect(mesesDeVisitaValidos("BIMESTRAL", [1, 3, 5, 7, 9, 11], 12)).toBe(true);
    expect(mesesDeVisitaValidos("BIMESTRAL", [1, 3, 5], 12)).toBe(false);
    expect(mesesDeVisitaValidos("MENSAL", [2, 3], 3)).toBe(false);
  });

  it("CA-07.8: personalizada aceita qualquer combinação dentro da vigência", () => {
    expect(mesesDeVisitaValidos("PERSONALIZADA", [1, 2, 3, 5, 7, 9, 11, 12], 12)).toBe(true);
    expect(mesesDeVisitaValidos("PERSONALIZADA", [4], 12)).toBe(true);
  });

  it("CA-07.9: lista vazia, fora da vigência, repetida ou fora de ordem é recusada", () => {
    expect(mesesDeVisitaValidos("PERSONALIZADA", [], 12)).toBe(false);
    expect(mesesDeVisitaValidos("PERSONALIZADA", [0, 1], 12)).toBe(false);
    expect(mesesDeVisitaValidos("PERSONALIZADA", [12, 13], 12)).toBe(false);
    expect(mesesDeVisitaValidos("PERSONALIZADA", [3, 3], 12)).toBe(false);
    expect(mesesDeVisitaValidos("PERSONALIZADA", [5, 2], 12)).toBe(false);
    expect(mesesDeVisitaValidos("PERSONALIZADA", [1.5], 12)).toBe(false);
  });
});

describe("aplicarFrequencia e alternarMes (TL-112)", () => {
  it("sem mês travado, a fixa dá o padrão inteiro", () => {
    expect(aplicarFrequencia("TRIMESTRAL", 12, [2, 5])).toEqual({
      frequencia: "TRIMESTRAL",
      meses: [1, 4, 7, 10],
    });
  });

  it("personalizada mantém o que estava marcado", () => {
    expect(aplicarFrequencia("PERSONALIZADA", 12, [5, 1, 1, 13])).toEqual({
      frequencia: "PERSONALIZADA",
      meses: [1, 5],
    });
  });

  it("CA-07.10: mensal → bimestral em maio com PMOC emitido: jan–mai travados, depois jul, set, nov", () => {
    const mensal = mesesDaFrequencia("MENSAL", 12);
    expect(aplicarFrequencia("BIMESTRAL", 12, mensal, 5)).toEqual({
      frequencia: "PERSONALIZADA",
      meses: [1, 2, 3, 4, 5, 7, 9, 11],
    });
  });

  it("RN-201: se o passado já bate com o padrão, a fixa continua fixa", () => {
    expect(aplicarFrequencia("BIMESTRAL", 12, [1, 3, 4], 3)).toEqual({
      frequencia: "BIMESTRAL",
      meses: [1, 3, 5, 7, 9, 11],
    });
  });

  it("RN-198: marcar ou desmarcar um mês troca para personalizada", () => {
    const v = { frequencia: "BIMESTRAL" as const, meses: [1, 3, 5, 7, 9, 11] };
    expect(alternarMes(v, 3, 12)).toEqual({ frequencia: "PERSONALIZADA", meses: [1, 5, 7, 9, 11] });
    expect(alternarMes(v, 2, 12)).toEqual({
      frequencia: "PERSONALIZADA",
      meses: [1, 2, 3, 5, 7, 9, 11],
    });
  });
});

describe("mesTravadoAlterado (RN-201, E-06.13)", () => {
  it("só olha os meses até o travado", () => {
    expect(mesTravadoAlterado([1, 2, 3, 4, 5], [1, 2, 3, 4, 5, 7], 5)).toBeNull();
    expect(mesTravadoAlterado([1, 2, 3, 4, 5], [1, 3, 4, 5], 5)).toBe(2);
    expect(mesTravadoAlterado([1, 2], [1], 0)).toBeNull();
  });
});

describe("visitasDaRenovacao (RN-202)", () => {
  it("CA-15.3: personalizada de 2027 vira os mesmos meses do calendário em 2028", () => {
    const v = visitasDaRenovacao(
      {
        inicio: "2027-01-01",
        frequencia: "PERSONALIZADA",
        meses: [1, 2, 3, 5, 7, 9, 11, 12],
        n: 12,
      },
      { inicio: "2028-01-01", n: 12 },
    );
    expect(v).toEqual({ frequencia: "PERSONALIZADA", meses: [1, 2, 3, 5, 7, 9, 11, 12] });
  });

  it("início em outro mês: segue o mês do calendário, não o índice", () => {
    // Anterior jan–dez com visita em jan, fev, mar; novo começa em mar.
    const v = visitasDaRenovacao(
      { inicio: "2027-01-01", frequencia: "PERSONALIZADA", meses: [1, 2, 3], n: 12 },
      { inicio: "2028-03-01", n: 12 },
    );
    // mar/28 (1), jan/29 (11), fev/29 (12).
    expect(v.meses).toEqual([1, 11, 12]);
  });

  it("vale a última vez que o mês aparece; mês ausente no anterior fica desmarcado", () => {
    const v = visitasDaRenovacao(
      // 18 meses de jan/27 a jun/28: jan/27 com visita, jan/28 (13) sem; mar/28 (15) com.
      { inicio: "2027-01-01", frequencia: "PERSONALIZADA", meses: [1, 15], n: 18 },
      { inicio: "2028-07-01", n: 12 },
    );
    // jan/29 é o índice 7 do novo: a última vez de janeiro (jan/28) não tinha visita.
    expect(v.meses).toEqual([9]); // mar/29
    const curto = visitasDaRenovacao(
      { inicio: "2027-01-01", frequencia: "PERSONALIZADA", meses: [1], n: 3 },
      { inicio: "2027-04-01", n: 12 },
    );
    expect(curto.meses).toEqual([10]); // só jan/28; abr a dez não existiam no anterior
  });

  it("fixa refaz o padrão para o N novo", () => {
    expect(
      visitasDaRenovacao(
        { inicio: "2027-01-01", frequencia: "SEMESTRAL", meses: [1, 7], n: 12 },
        { inicio: "2028-01-01", n: 18 },
      ),
    ).toEqual({ frequencia: "SEMESTRAL", meses: [1, 7, 13] });
  });
});

describe("visitasComNovasDatas (RN-203)", () => {
  it("personalizada mantém os meses do calendário que continuam e descarta os que saíram", () => {
    const v = visitasComNovasDatas(
      { frequencia: "PERSONALIZADA", meses: [1, 2, 6] }, // jan, fev, jun/27
      { inicio: "2027-01-01" },
      { inicio: "2027-02-01", n: 12 }, // fev/27 a jan/28
    );
    expect(v).toEqual({ frequencia: "PERSONALIZADA", meses: [1, 5] });
  });

  it("fixa refaz o padrão", () => {
    expect(
      visitasComNovasDatas(
        { frequencia: "TRIMESTRAL", meses: [1, 4, 7, 10] },
        { inicio: "2027-01-01" },
        { inicio: "2027-01-01", n: 6 },
      ),
    ).toEqual({ frequencia: "TRIMESTRAL", meses: [1, 4] });
  });
});

describe("rótulos", () => {
  it("frequências e meses", () => {
    expect(ROTULO_FREQUENCIA.PERSONALIZADA).toBe("Personalizada");
    expect(ehFrequenciaVisitas("BIMESTRAL")).toBe(true);
    expect(ehFrequenciaVisitas("MB")).toBe(false);
    expect(rotuloDoMes("2026-11-14", 3)).toBe("01/27");
    expect(mesAnoDoIndice("2026-11-14", 3)).toBe("01/2027");
  });
});

describe("mesesTravadosAte e visitasDoFormulario (RN-198, RN-201)", () => {
  it("trava até o mês corrente só com PMOC emitido, limitado à vigência", () => {
    expect(mesesTravadosAte("2027-01-01", "2027-05-10", 12, true)).toBe(5);
    expect(mesesTravadosAte("2027-01-01", "2027-05-10", 12, false)).toBe(0);
    expect(mesesTravadosAte("2027-01-01", "2026-12-31", 12, true)).toBe(0);
    expect(mesesTravadosAte("2027-01-01", "2028-03-01", 12, true)).toBe(12);
  });

  it("fixa ignora a lista recebida; personalizada ordena e tira repetidos", () => {
    expect(visitasDoFormulario("SEMESTRAL", [2, 3], 12)).toEqual({
      frequencia: "SEMESTRAL",
      meses: [1, 7],
    });
    expect(visitasDoFormulario("PERSONALIZADA", [7, 1, 7], 12)).toEqual({
      frequencia: "PERSONALIZADA",
      meses: [1, 7],
    });
    expect(visitasDoFormulario("PERSONALIZADA", null, 12).meses).toEqual([]);
  });
});
