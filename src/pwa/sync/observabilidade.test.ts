import { describe, expect, it } from "vitest";
import { codigoDeSync } from "./observabilidade";

/** 06 OBS-22 e OBS-23. */
describe("código da falha de sincronização para o Sentry (OBS-23)", () => {
  it("recusa e erro do servidor levam o status", () => {
    const recusa = { tipo: "RECUSADA", status: 422, codigo: null, mensagem: null } as const;
    expect(codigoDeSync(recusa, true)).toBe("SYNC-422");
    expect(codigoDeSync({ tipo: "SERVIDOR", status: 503 }, true)).toBe("SYNC-503");
  });

  it("aparelho de outro usuário é SYNC-409", () => {
    expect(codigoDeSync({ tipo: "APARELHO_DE_OUTRO_USUARIO", mensagem: "x" }, true)).toBe(
      "SYNC-409",
    );
  });

  it("rede: SYNC-NET só com o aparelho online (offline é ruído, OBS-22)", () => {
    expect(codigoDeSync({ tipo: "REDE" }, true)).toBe("SYNC-NET");
    expect(codigoDeSync({ tipo: "REDE" }, false)).toBeNull();
  });

  it("sessão expirada e versão antiga não vão (têm tela própria)", () => {
    expect(codigoDeSync({ tipo: "SESSAO_EXPIRADA" }, true)).toBeNull();
    expect(codigoDeSync({ tipo: "VERSAO_ANTIGA" }, true)).toBeNull();
  });

  it("exceção fora da API é SYNC-ERRO", () => {
    expect(codigoDeSync(null, true)).toBe("SYNC-ERRO");
  });
});
