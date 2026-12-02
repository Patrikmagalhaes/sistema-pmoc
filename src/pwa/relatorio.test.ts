import { afterEach, describe, expect, it } from "vitest";
import { bancoDeTeste } from "../../tests/fixtures/pwa";
import type { BancoLocal } from "./db";
import { apagarRascunho, gravarRascunho, lerRascunho, textoInicial } from "./relatorio";

let db: BancoLocal;
afterEach(async () => {
  await db?.delete();
});

describe("rascunho do relatório no aparelho (TL-205; PW-01; E-12.4)", () => {
  it("grava, lê por visita e apaga só a visita pedida", async () => {
    db = await bancoDeTeste();
    const agora = new Date("2026-12-01T12:00:00Z");
    await gravarRascunho(db, "v1", { texto: "A", rowVersion: 3 }, agora);
    await gravarRascunho(db, "v2", { texto: "B", rowVersion: 1 }, agora);
    expect(await lerRascunho(db, "v1")).toEqual({
      texto: "A",
      rowVersion: 3,
      em: "2026-12-01T12:00:00.000Z",
    });
    await apagarRascunho(db, "v1");
    expect(await lerRascunho(db, "v1")).toBeNull();
    expect((await lerRascunho(db, "v2"))?.texto).toBe("B");
  });
});

describe("textoInicial (E-12.7)", () => {
  const servidor = { texto: "Do servidor", rowVersion: 5 };

  it("sem rascunho: o texto do servidor", () => {
    expect(textoInicial(null, servidor)).toEqual({
      texto: "Do servidor",
      doAparelho: false,
      descartado: false,
    });
  });

  it("rascunho da mesma versão: o do aparelho prevalece", () => {
    expect(textoInicial({ texto: "Editado", rowVersion: 5, em: "" }, servidor)).toEqual({
      texto: "Editado",
      doAparelho: true,
      descartado: false,
    });
  });

  it("a versão do servidor mudou: o do servidor, com aviso de que o do aparelho não vale", () => {
    expect(textoInicial({ texto: "Velho", rowVersion: 4, em: "" }, servidor)).toEqual({
      texto: "Do servidor",
      doAparelho: false,
      descartado: true,
    });
  });
});
