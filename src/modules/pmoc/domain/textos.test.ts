/**
 * Anexo 1 do PMOC (RF-12.2; DEC-19; PRD P3). Texto oficial da Portaria MS nº 3.523/1998 (Saúde Legis),
 * aprovado pelo usuário em 08/12/2026, com os erros C1 a C3 da transcrição antiga corrigidos (análise C4).
 */
import { describe, expect, it } from "vitest";
import { ANEXO1 } from "./textos";

describe("Anexo 1: Portaria MS 3.523/1998 (texto oficial)", () => {
  it("tem versão, que vai no retrato da emissão", () => {
    expect(ANEXO1.versao).toBe("oficial-1");
    expect(ANEXO1.titulo).toContain("3.523");
  });

  it("sem aviso de rascunho [A VALIDAR]", () => {
    expect(ANEXO1.paragrafos.some((p) => p.includes("A VALIDAR"))).toBe(false);
  });

  it("C1: o texto do Art. 2º não se repete dentro do Art. 6º", () => {
    const inicioArt2 = "Determinar que serão objeto de Regulamento Técnico";
    expect(ANEXO1.paragrafos.filter((p) => p.includes(inicioArt2))).toHaveLength(1);
  });

  it('C2: sem o "a. a." no Art. 5º', () => {
    expect(ANEXO1.paragrafos.some((p) => p.includes("a. a."))).toBe(false);
  });

  it("C3: uma nota avisa que os Anexos I e II não são reproduzidos", () => {
    expect(ANEXO1.paragrafos.at(-1)).toMatch(/^Nota: os Anexos I e II .* não são reproduzidos/);
  });

  it("artigos 1º a 10 em ordem, uma vez cada", () => {
    const artigos = ANEXO1.paragrafos
      .map((p) => /^Art\. (\d+)/.exec(p)?.[1])
      .filter((n): n is string => n !== undefined)
      .map(Number);
    expect(artigos).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("Art. 4º com as nove definições do texto oficial (a até i)", () => {
    const i = ANEXO1.paragrafos.findIndex((p) => p.startsWith("Art. 4º"));
    const letras = ANEXO1.paragrafos.slice(i + 1, i + 10).map((p) => p.slice(0, 2));
    expect(letras).toEqual(["a)", "b)", "c)", "d)", "e)", "f)", "g)", "h)", "i)"]);
    expect(ANEXO1.paragrafos[i + 6]).toMatch(/^f\) filtro absoluto/);
  });

  it("parágrafo único do Art. 3º presente", () => {
    const i = ANEXO1.paragrafos.findIndex((p) => p.startsWith("Art. 3º"));
    expect(ANEXO1.paragrafos[i + 1]).toMatch(/^Parágrafo Único - Para os ambientes climatizados/);
  });
});
