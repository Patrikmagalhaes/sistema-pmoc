import { describe, expect, it } from "vitest";
import { jsonCanonico } from "./json-canonico";

describe("AF-10: JSON canônico do conteúdo do comprovante", () => {
  it("ordena as chaves em qualquer nível e não tem espaços", () => {
    expect(jsonCanonico({ b: 1, a: { d: [3, { z: true, y: null }], c: "x" } })).toBe(
      '{"a":{"c":"x","d":[3,{"y":null,"z":true}]},"b":1}',
    );
  });

  it("mesma estrutura, ordem diferente de chaves, mesmo texto", () => {
    expect(jsonCanonico({ nome: "Ana", fotos: 2 })).toBe(jsonCanonico({ fotos: 2, nome: "Ana" }));
  });

  it("acentos ficam como estão (UTF-8), aspas escapadas", () => {
    expect(jsonCanonico({ local: 'Sala "Térreo"' })).toBe('{"local":"Sala \\"Térreo\\""}');
  });

  it("recusa o que o JSON não representa", () => {
    expect(() => jsonCanonico({ a: undefined })).toThrow(TypeError);
    expect(() => jsonCanonico(Number.NaN)).toThrow(TypeError);
  });
});
