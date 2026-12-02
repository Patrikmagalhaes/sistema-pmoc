import type { ErrorEvent } from "@sentry/nextjs";
import { describe, expect, it } from "vitest";
import { ehRuido, limparEvento, opcoesComuns, semQuery } from "./sentry";

/** 06 LG-07, LG-35, OBS-21 e OBS-22. */
describe("Sentry sem dados pessoais (LG-07, LG-35)", () => {
  it("remove corpo, cookies, cabeçalhos sensíveis e query string da requisição", () => {
    const e = limparEvento({
      type: undefined,
      request: {
        url: "https://pmoc.exemplo/senha/definir?token=segredo",
        query_string: "token=segredo",
        data: { password: "x" },
        cookies: { sessao: "y" },
        headers: {
          Cookie: "sessao=y",
          authorization: "Bearer z",
          "X-Device-Id": "aparelho",
          Referer: "https://pmoc.exemplo/login?email=a@b.c",
          "user-agent": "Navegador",
        },
      },
    } as ErrorEvent);
    expect(e.request).toEqual({
      url: "https://pmoc.exemplo/senha/definir",
      headers: { Referer: "https://pmoc.exemplo/login", "user-agent": "Navegador" },
    });
  });

  it("do usuário fica só o id; trilhas de console saem e URLs perdem a query", () => {
    const e = limparEvento({
      type: undefined,
      user: { id: "u1", email: "a@b.c", ip_address: "1.2.3.4", username: "Ana" },
      breadcrumbs: [
        { category: "console", message: "email a@b.c" },
        { category: "fetch", data: { url: "/api/x?nome=Ana", method: "GET" } },
        { category: "navigation", data: { from: "/a?x=1", to: "/b#c" } },
      ],
    } as ErrorEvent);
    expect(e.user).toEqual({ id: "u1" });
    expect(e.breadcrumbs).toEqual([
      { category: "fetch", data: { url: "/api/x", method: "GET" } },
      { category: "navigation", data: { from: "/a", to: "/b" } },
    ]);
  });

  it("usuário sem id fica vazio", () => {
    expect(limparEvento({ type: undefined, user: { email: "a@b.c" } } as ErrorEvent).user).toEqual(
      {},
    );
  });

  it("semQuery tira query e fragmento", () => {
    expect(semQuery("/a/b?c=1#d")).toBe("/a/b");
    expect(semQuery("/a/b")).toBe("/a/b");
  });

  it("opções: sem PII, 10% de rastreamento, versão do app", () => {
    expect(opcoesComuns("https://k@o.ingest.sentry.io/1", "production")).toMatchObject({
      sendDefaultPii: false,
      tracesSampleRate: 0.1,
      environment: "production",
      release: "0.1.0",
    });
  });
});

describe("ruído que não vai ao Sentry (OBS-22)", () => {
  const erro = (type: string, value: string) =>
    ({ type: undefined, exception: { values: [{ type, value }] } }) as ErrorEvent;

  it("AbortError nunca vai", () => {
    expect(ehRuido(erro("AbortError", "aborted"), {}, true)).toBe(true);
  });

  it("falha de rede do fetch só é ruído quando o aparelho está offline", () => {
    for (const m of ["Failed to fetch", "Load failed"]) {
      expect(ehRuido(erro("TypeError", m), {}, false)).toBe(true);
      expect(ehRuido(erro("TypeError", m), {}, true)).toBe(false);
    }
  });

  it("usa a exceção original quando existe", () => {
    const original = Object.assign(new Error("x"), { name: "AbortError" });
    expect(ehRuido(erro("Error", "x"), { originalException: original }, true)).toBe(true);
  });

  it("outros erros vão", () => {
    expect(ehRuido(erro("TypeError", "x is undefined"), {}, false)).toBe(false);
  });
});
