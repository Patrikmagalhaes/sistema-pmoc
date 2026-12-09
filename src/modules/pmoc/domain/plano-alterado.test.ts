import { describe, expect, it } from "vitest";
import { planoAlteradoDesdeAVersao, planoComparavel } from "./plano-alterado";

const plano = [
  { id: "a1", tipoId: "t1", periodicidade: "MT", removida: false },
  { id: "a2", tipoId: "t1", periodicidade: "MM", removida: false },
  { id: "a3", tipoId: "t2", periodicidade: "MS", removida: false },
];
const ativos = [
  { id: "e1", tipoId: "t1" },
  { id: "e2", tipoId: "t1" },
];
const N = 12;
const todos = Array.from({ length: N }, (_, i) => i + 1);
const retrato = { atividades: ["a1:MT", "a2:MM"], equipamentos: ["e1", "e2"], visitas: todos };

describe("planoComparavel (FL-09 passo 4)", () => {
  it("deixa de fora as removidas e as dos tipos sem equipamento ativo, como o retrato", () => {
    const p = planoComparavel(
      [...plano, { id: "a4", tipoId: "t1", periodicidade: "MA", removida: true }],
      ativos,
      todos,
    );
    expect(p).toEqual(retrato);
  });
});

describe("planoAlteradoDesdeAVersao (D-07 a; RN-015; RN-201)", () => {
  it("igual ao retrato, em qualquer ordem: sem faixa", () => {
    expect(
      planoAlteradoDesdeAVersao(
        retrato,
        { atividades: ["a2:MM", "a1:MT"], equipamentos: ["e2", "e1"], visitas: todos },
        N,
      ),
    ).toBe(false);
  });

  it.each([
    [
      "periodicidade mudou",
      { atividades: ["a1:MS", "a2:MM"], equipamentos: ["e1", "e2"], visitas: todos },
    ],
    ["atividade saiu", { atividades: ["a1:MT"], equipamentos: ["e1", "e2"], visitas: todos }],
    [
      "atividade entrou",
      { atividades: ["a1:MT", "a2:MM", "a5:MA"], equipamentos: ["e1", "e2"], visitas: todos },
    ],
    [
      "equipamento inativado",
      { atividades: ["a1:MT", "a2:MM"], equipamentos: ["e1"], visitas: todos },
    ],
    [
      "equipamento incluído",
      { atividades: ["a1:MT", "a2:MM"], equipamentos: ["e1", "e2", "e3"], visitas: todos },
    ],
    [
      "RN-201: meses de visita mudaram",
      { atividades: ["a1:MT", "a2:MM"], equipamentos: ["e1", "e2"], visitas: [1, 3, 5] },
    ],
  ])("%s: mostra a faixa", (_, atual) => {
    expect(planoAlteradoDesdeAVersao(retrato, atual, N)).toBe(true);
  });

  it("retrato anterior à DEC-45 (sem meses de visita) vale como todos os meses", () => {
    const antigo = { ...retrato, visitas: null };
    expect(planoAlteradoDesdeAVersao(antigo, planoComparavel(plano, ativos, todos), N)).toBe(false);
    expect(planoAlteradoDesdeAVersao(antigo, planoComparavel(plano, ativos, [1, 7]), N)).toBe(true);
  });

  it("voltar ao que estava no PDF apaga a faixa", () => {
    const mudou = planoComparavel(
      plano.map((a) => (a.id === "a1" ? { ...a, periodicidade: "MS" } : a)),
      ativos,
      todos,
    );
    expect(planoAlteradoDesdeAVersao(retrato, mudou, N)).toBe(true);
    expect(planoAlteradoDesdeAVersao(retrato, planoComparavel(plano, ativos, todos), N)).toBe(
      false,
    );
  });
});
