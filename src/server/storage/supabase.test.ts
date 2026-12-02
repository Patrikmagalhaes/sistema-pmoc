import { describe, expect, it, vi } from "vitest";
import { armazenamentoSupabase, ErroDoStorage } from "./supabase";

/** 05 §3.7 (Supabase Storage pela API HTTP); SEG-50; RN-126. */
const CHAVE = "foto/2026/12/0b6c1f7e-1f0a-4c4e-9a59-3b1d2c3e4f50.jpg";
const BASE = "https://proj.supabase.co/storage/v1";

function comRespostas(...respostas: Response[]) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => {
    const r = respostas.shift();
    if (!r) throw new Error("chamada a mais");
    return r;
  });
  const s = armazenamentoSupabase({
    url: "https://proj.supabase.co/",
    chave: "sb_secret_abc",
    bucket: "arquivos",
    fetch: fetch as never,
  });
  return { s, fetch };
}

const json = (corpo: unknown, status = 200) => Response.json(corpo, { status });

describe("Supabase Storage (05 §3.7)", () => {
  it("URL de envio assinada, sem sobrescrever (x-upsert false); chave nova só no apikey", async () => {
    const { s, fetch } = comRespostas(
      json({ url: `/object/upload/sign/arquivos/${CHAVE}?token=t1` }),
    );
    expect(await s.urlDeEnvio(CHAVE, { mime: "image/jpeg", tamanho: 10, segundos: 600 })).toBe(
      `${BASE}/object/upload/sign/arquivos/${CHAVE}?token=t1`,
    );
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(`${BASE}/object/upload/sign/arquivos/${CHAVE}`);
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({ apikey: "sb_secret_abc", "x-upsert": "false" });
  });

  it("chave antiga (JWT) vai também no Authorization", async () => {
    const fetch = vi.fn(async () => new Response(new Uint8Array([1])));
    const s = armazenamentoSupabase({
      url: "https://p.supabase.co",
      chave: "eyJabc",
      bucket: "b",
      fetch,
    });
    await s.ler(CHAVE);
    expect((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toEqual({
      apikey: "eyJabc",
      authorization: "Bearer eyJabc",
    });
  });

  it("ler: bytes; inexistente (404, ou 400 com statusCode 404) é null; outro erro sobe", async () => {
    const { s } = comRespostas(
      new Response(new Uint8Array([1, 2, 3])),
      new Response(null, { status: 404 }),
      json({ statusCode: "404", error: "not_found" }, 400),
      json({ statusCode: "500", error: "internal" }, 500),
    );
    expect(await s.ler(CHAVE)).toEqual(Buffer.from([1, 2, 3]));
    expect(await s.ler(CHAVE)).toBeNull();
    expect(await s.ler(CHAVE)).toBeNull();
    await expect(s.ler(CHAVE)).rejects.toBeInstanceOf(ErroDoStorage);
  });

  it("gravar: POST com o tipo e sem sobrescrever; chave já usada falha (RN-126)", async () => {
    const { s, fetch } = comRespostas(
      json({ Key: `arquivos/${CHAVE}` }),
      json({ statusCode: "409", error: "Duplicate" }, 409),
    );
    await s.gravar(CHAVE, new Uint8Array([9]), "application/pdf");
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(`${BASE}/object/arquivos/${CHAVE}`);
    expect(init?.headers).toMatchObject({ "content-type": "application/pdf", "x-upsert": "false" });
    const e = await s.gravar(CHAVE, new Uint8Array([9]), "application/pdf").catch((x) => x);
    expect(e).toBeInstanceOf(ErroDoStorage);
    expect((e as Error).message).not.toContain("sb_secret");
  });

  it("URL de leitura assinada com a validade pedida", async () => {
    const { s, fetch } = comRespostas(
      json({ signedURL: `/object/sign/arquivos/${CHAVE}?token=t2` }),
    );
    expect(await s.urlDeLeitura?.(CHAVE, 300)).toBe(
      `${BASE}/object/sign/arquivos/${CHAVE}?token=t2`,
    );
    expect(fetch.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ expiresIn: 300 }));
  });

  it("SEG-50: chave fora do formato nunca vira caminho", async () => {
    const { s, fetch } = comRespostas();
    await expect(s.ler("../segredo")).rejects.toThrow("Chave de armazenamento inválida.");
    expect(fetch).not.toHaveBeenCalled();
  });
});
