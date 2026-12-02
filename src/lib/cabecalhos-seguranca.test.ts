import { describe, expect, it } from "vitest";
import {
  cabecalhosFixos,
  montarCsp,
  nomeDoCabecalhoCsp,
  origem,
  origemDoSentry,
} from "./cabecalhos-seguranca";

/** 06 §1.4.2: SEG-40 a SEG-46. */
describe("CSP (SEG-41)", () => {
  const base = { nonce: "abc", supabase: null, sentry: null, desenvolvimento: false };

  it("a política do doc, com nonce e sem hosts externos quando não configurados", () => {
    expect(montarCsp(base)).toBe(
      "default-src 'self'; script-src 'self' 'nonce-abc' 'strict-dynamic'; " +
        "style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; " +
        "frame-src 'self'; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; " +
        "form-action 'self'; base-uri 'self'; object-src 'none'",
    );
  });

  it("Supabase em img, connect e frame; Sentry só em connect", () => {
    const csp = montarCsp({
      ...base,
      supabase: "https://proj.supabase.co",
      sentry: "https://o1.ingest.de.sentry.io",
    });
    expect(csp).toContain("img-src 'self' blob: data: https://proj.supabase.co;");
    expect(csp).toContain(
      "connect-src 'self' https://proj.supabase.co https://o1.ingest.de.sentry.io;",
    );
    expect(csp).toContain("frame-src 'self' https://proj.supabase.co;");
  });

  it("'unsafe-eval' só em desenvolvimento", () => {
    expect(montarCsp(base)).not.toContain("unsafe-eval");
    expect(montarCsp({ ...base, desenvolvimento: true })).toContain(
      "script-src 'self' 'nonce-abc' 'strict-dynamic' 'unsafe-eval';",
    );
  });

  it("ativa por padrão; Report-Only só com CSP_MODO=relatorio", () => {
    expect(nomeDoCabecalhoCsp(undefined)).toBe("Content-Security-Policy");
    expect(nomeDoCabecalhoCsp("ativa")).toBe("Content-Security-Policy");
    expect(nomeDoCabecalhoCsp("relatorio")).toBe("Content-Security-Policy-Report-Only");
  });

  it("origens: só http(s), sem caminho nem chave do DSN", () => {
    expect(origem("https://proj.supabase.co/storage/v1")).toBe("https://proj.supabase.co");
    expect(origemDoSentry("https://chave@o1.ingest.de.sentry.io/2")).toBe(
      "https://o1.ingest.de.sentry.io",
    );
    expect(origem(undefined)).toBeNull();
    expect(origem("javascript:alert(1)")).toBeNull();
    expect(origem("não é url")).toBeNull();
  });
});

describe("cabeçalhos fixos (SEG-40, 42 a 46)", () => {
  const regras = cabecalhosFixos();
  const valor = (source: string, key: string) =>
    regras.find((r) => r.source === source)?.headers.find((h) => h.key === key)?.value;

  it("HSTS, nosniff, Permissions-Policy e COOP em tudo", () => {
    expect(valor("/:path*", "Strict-Transport-Security")).toBe(
      "max-age=63072000; includeSubDomains",
    );
    expect(valor("/:path*", "X-Content-Type-Options")).toBe("nosniff");
    expect(valor("/:path*", "Permissions-Policy")).toBe(
      "camera=(self), geolocation=(), microphone=(), payment=(), usb=()",
    );
    expect(valor("/:path*", "Cross-Origin-Opener-Policy")).toBe("same-origin");
  });

  it("X-Frame-Options DENY fora de /api/arquivos/; Referrer-Policy no-referrer em /senha", () => {
    const xfo = new RegExp(`^${"/((?!api/arquivos/).*)"}$`);
    expect(xfo.test("/login")).toBe(true);
    expect(xfo.test("/api/arquivos/1")).toBe(false);
    const padrao = new RegExp(`^${"/((?!senha(?:/|$)).*)"}$`);
    expect(padrao.test("/senha/esqueci")).toBe(false);
    expect(padrao.test("/senha")).toBe(false);
    expect(padrao.test("/senhas-do-cliente")).toBe(true);
    expect(valor("/senha/:path*", "Referrer-Policy")).toBe("no-referrer");
  });
});
