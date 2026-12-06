/** DEC-44 (05 §3.12): fornecedor e modelo da IA do relatório; limites SEG-65 aceitos. */
import { describe, expect, it } from "vitest";
import { ESFORCO, LIMITE_POR_DIA, LIMITE_POR_VERSAO, MODELO, PROMPT, VERSAO_DO_PROMPT } from "./ia";

describe("configuração da IA (DEC-44; RNF-10.1; RN-128)", () => {
  it("Claude Sonnet 5.5, prompt relatorio-v2 (entrada sem o local), esforço low", () => {
    expect(MODELO).toBe("claude-sonnet-5-5");
    expect(VERSAO_DO_PROMPT).toBe("relatorio-v2");
    expect(ESFORCO).toBe("low");
  });

  it("SEG-65: 3 gerações por versão e 30 por dia", () => {
    expect(LIMITE_POR_VERSAO).toBe(3);
    expect(LIMITE_POR_DIA.max).toBe(30);
  });

  it("o prompt não pede dado do cliente, do local nem de pessoas (RN-172)", () => {
    // "cliente" aparece só na regra 5: a decisão de fazer a corretiva é dele (AF-13).
    expect(PROMPT).not.toMatch(/\blocal\b|cidade|endereço|\bUF\b|CNPJ|nome do técnico/i);
  });
});
