import { describe, expect, it } from "vitest";
import { dimensoesFinais, MINIATURA, sha256Hex } from "./photos";

describe("dimensoesFinais (PW-05; 05 §6.7)", () => {
  it("reduz o lado maior para 1600 px mantendo a proporção (resultado do S-06)", () => {
    expect(dimensoesFinais(3000, 2000)).toEqual({ largura: 1600, altura: 1067 });
    expect(dimensoesFinais(3024, 4032)).toEqual({ largura: 1200, altura: 1600 });
  });

  it("nunca amplia", () => {
    expect(dimensoesFinais(800, 600)).toEqual({ largura: 800, altura: 600 });
  });

  it("miniatura com o lado maior de MINIATURA", () => {
    expect(dimensoesFinais(1600, 1067, MINIATURA.ladoMaior)).toEqual({ largura: 320, altura: 213 });
  });
});

describe("sha256Hex", () => {
  it("hash do conteúdo em hexadecimal (conferido em photos/upload-url e photos/confirm)", async () => {
    expect(await sha256Hex(new Blob(["abc"]))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});
