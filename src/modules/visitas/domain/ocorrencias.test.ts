import { describe, expect, it } from "vitest";
import { destinoDaVisitaVazia, MENSAGEM_DIVISAO, problemaNaDivisao } from "./ocorrencias";

describe("RN-062 / CA-17.2 / E-10.6: divisão da visita", () => {
  const daVisita = ["a", "b", "c"];

  it("parte das ocorrências vai para a nova visita", () => {
    expect(problemaNaDivisao(daVisita, ["a", "c"])).toBeNull();
    expect(problemaNaDivisao(daVisita, ["a", "a"])).toBeNull(); // repetida conta uma vez
  });

  it("nenhuma ou todas deixariam uma visita vazia", () => {
    expect(problemaNaDivisao(daVisita, [])).toBe("NENHUMA");
    expect(problemaNaDivisao(daVisita, ["a", "b", "c"])).toBe("TODAS");
    expect(MENSAGEM_DIVISAO.TODAS).toBe("Cada visita precisa de ao menos uma ocorrência.");
  });

  it("ocorrência que não está mais na visita é recusada", () => {
    expect(problemaNaDivisao(daVisita, ["a", "x"])).toBe("FORA_DA_VISITA");
  });
});

describe("visita não iniciada que fica vazia (inferido de RN-065)", () => {
  it("A_AGENDAR é excluída, AGENDADA é cancelada, as outras não mudam", () => {
    expect(destinoDaVisitaVazia("A_AGENDAR")).toBe("EXCLUIR");
    expect(destinoDaVisitaVazia("AGENDADA")).toBe("CANCELAR");
    for (const e of ["EM_ANDAMENTO", "REGISTRADA", "CANCELADA"] as const) {
      expect(destinoDaVisitaVazia(e)).toBeNull();
    }
  });
});
