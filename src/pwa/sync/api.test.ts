import { describe, expect, it, vi } from "vitest";
import { VERSAO_APP } from "@/lib/versao-app";
import { existe } from "../../../tests/fixtures/pwa";
import { criarApi, ErroDaApi, ehTransitorio, type FalhaDaApi } from "./api";

const APARELHO = "90000000-0000-4000-8000-000000000001";

function comResposta(r: Response | Error) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => {
    if (r instanceof Error) throw r;
    return r.clone();
  });
  return { fetch, api: criarApi({ fetch: fetch as never, aparelhoId: async () => APARELHO }) };
}

const json = (corpo: unknown, status = 200) => Response.json(corpo, { status });

async function falha(p: Promise<unknown>): Promise<FalhaDaApi> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDaApi) return e.falha;
    throw e;
  }
  throw new Error("não falhou");
}

describe("chamadas a /api/sync/v1 (05 §6.4; SEG-29a)", () => {
  it("leva X-Device-Id e X-App-Version; bootstrap sem cursor, pull com cursor", async () => {
    const { fetch, api } = comResposta(json({ cursor: "c", ids: [], visitas: [], termo: null }));
    await api.baixar({ cursor: null, maisDias: 7 });
    await api.baixar({ cursor: "2026-12-01T10:00:00.000Z", maisDias: 0 });
    const [url1, init1] = existe(fetch.mock.calls[0]);
    const [url2] = existe(fetch.mock.calls[1]);
    expect(url1).toBe("/api/sync/v1/bootstrap?maisDias=7");
    expect(url2).toBe("/api/sync/v1/pull?maisDias=0&cursor=2026-12-01T10%3A00%3A00.000Z");
    const h = new Headers(init1?.headers);
    expect(h.get("x-device-id")).toBe(APARELHO);
    expect(h.get("x-app-version")).toBe(VERSAO_APP);
    expect(h.get("content-type")).toBeNull();
  });

  it("envio em JSON", async () => {
    const { fetch, api } = comResposta(json({ resultados: [] }));
    await api.enviar({ pendentes: 0, maisAntigaEm: null, operacoes: [] });
    const init = existe(fetch.mock.calls[0])[1];
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
  });

  it.each([
    [new TypeError("Failed to fetch"), { tipo: "REDE" }],
    [new Response("x", { status: 503 }), { tipo: "SERVIDOR", status: 503 }],
    [json({ codigo: "SESSAO_EXPIRADA" }, 401), { tipo: "SESSAO_EXPIRADA" }],
    [json({ codigo: "VERSAO_ANTIGA" }, 426), { tipo: "VERSAO_ANTIGA" }],
    [
      json({ codigo: "APARELHO_DE_OUTRO_USUARIO", mensagem: "Outro usuário." }, 409),
      { tipo: "APARELHO_DE_OUTRO_USUARIO", mensagem: "Outro usuário." },
    ],
    [
      json({ codigo: "FALTANTES", mensagem: "Faltam dados.", faltantes: [] }, 422),
      {
        tipo: "RECUSADA",
        status: 422,
        codigo: "FALTANTES",
        mensagem: "Faltam dados.",
        faltantes: [],
      },
    ],
  ] as const)("classifica a falha %#", async (resposta, esperado) => {
    const { api } = comResposta(resposta as Response | Error);
    expect(await falha(api.finalizar(APARELHO))).toEqual(esperado);
  });

  it("só rede e servidor são transitórios", () => {
    expect(ehTransitorio(new ErroDaApi({ tipo: "REDE" }))).toBe(true);
    expect(ehTransitorio(new ErroDaApi({ tipo: "SERVIDOR", status: 500 }))).toBe(true);
    expect(ehTransitorio(new ErroDaApi({ tipo: "SESSAO_EXPIRADA" }))).toBe(false);
  });
});

describe("PUT da foto na URL de envio (SEG-50)", () => {
  const blob = new Blob(["abc"], { type: "image/jpeg" });

  it("armazenamento local recebe a versão do app; o Storage externo, sem cookie", async () => {
    const { fetch, api } = comResposta(new Response(null, { status: 204 }));
    expect(await api.enviarArquivo("/api/arquivos/envio?t=1", blob)).toBe("OK");
    expect(await api.enviarArquivo("https://storage.exemplo/obj?token=1", blob)).toBe("OK");
    const local = existe(fetch.mock.calls[0])[1];
    const externo = existe(fetch.mock.calls[1])[1];
    expect(local?.headers).toMatchObject({
      "content-type": "image/jpeg",
      "x-app-version": VERSAO_APP,
    });
    expect(externo?.headers).toEqual({ "content-type": "image/jpeg" });
    expect(externo?.credentials).toBe("omit");
  });

  it("link já usado = arquivo já chegou; link expirado = pedir outro; 5xx = tentar de novo", async () => {
    expect(await comResposta(json({}, 409)).api.enviarArquivo("/x", blob)).toBe("JA_ENVIADO");
    expect(await comResposta(json({}, 403)).api.enviarArquivo("/x", blob)).toBe("REFAZER");
    expect(await falha(comResposta(json({}, 502)).api.enviarArquivo("/x", blob))).toEqual({
      tipo: "SERVIDOR",
      status: 502,
    });
  });
});
