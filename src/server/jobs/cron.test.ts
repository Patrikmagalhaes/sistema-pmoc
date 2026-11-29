import { describe, expect, it } from "vitest";
import { recusaCron } from "./cron";

const SEGREDO = "s".repeat(40);
const pedido = (authorization?: string) =>
  new Request("http://localhost/api/cron/fila", {
    headers: authorization ? { authorization } : {},
  });

describe("SEG-29b: rotas /api/cron/* exigem o CRON_SECRET", () => {
  it("sem CRON_SECRET configurado, recusa tudo com 503 (falha fechada)", async () => {
    const r = recusaCron(pedido(`Bearer ${SEGREDO}`), undefined);
    expect(r?.status).toBe(503);
    expect(await r?.json()).toEqual({ codigo: "CRON_NAO_CONFIGURADO" });
  });

  it("sem cabeçalho, com segredo errado ou sem o prefixo Bearer: 401", () => {
    expect(recusaCron(pedido(), SEGREDO)?.status).toBe(401);
    expect(recusaCron(pedido(`Bearer ${SEGREDO}x`), SEGREDO)?.status).toBe(401);
    expect(recusaCron(pedido(SEGREDO), SEGREDO)?.status).toBe(401);
  });

  it("com o segredo certo, deixa passar", () => {
    expect(recusaCron(pedido(`Bearer ${SEGREDO}`), SEGREDO)).toBeNull();
  });
});
