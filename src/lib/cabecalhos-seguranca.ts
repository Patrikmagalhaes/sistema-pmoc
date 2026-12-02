/**
 * Cabeçalhos de segurança (06 §1.4.2; SEG-40 a SEG-47). Os fixos vão em `next.config.ts` (`headers()`)
 * e valem para páginas e APIs; a CSP com nonce é montada a cada requisição no `proxy.ts` (só páginas).
 */

/** SEG-40: 2 anos. `preload` só depois de 1 mês estável [A VALIDAR]. */
export const HSTS = "max-age=63072000; includeSubDomains";

/** SEG-45: câmera só no próprio sistema (fotos do PWA); geolocalização desligada até parecer (ARQ-13). */
export const PERMISSIONS_POLICY =
  "camera=(self), geolocation=(), microphone=(), payment=(), usb=()";

/**
 * `/api/arquivos/:id` mostra o PDF dentro do portal (TL-303/TL-305, iframe): essa rota aceita ser
 * emoldurada pelo próprio sistema; todo o resto, por ninguém (SEG-43, `frame-ancestors 'none'`).
 */
export const ROTA_EMOLDURAVEL = "/api/arquivos/";

/** Cabeçalhos fixos de todas as respostas (SEG-40, 42, 43, 44, 45, 46), no formato do `next.config`. */
export function cabecalhosFixos(): {
  source: string;
  headers: { key: string; value: string }[];
}[] {
  return [
    {
      source: "/:path*",
      headers: [
        { key: "Strict-Transport-Security", value: HSTS },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Permissions-Policy", value: PERMISSIONS_POLICY },
        { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      ],
    },
    // SEG-43: tudo menos a rota de arquivos (que leva SAMEORIGIN na própria resposta).
    { source: "/((?!api/arquivos/).*)", headers: [{ key: "X-Frame-Options", value: "DENY" }] },
    // SEG-44: `no-referrer` nas páginas de senha (SEG-16); o padrão no resto.
    {
      source: "/((?!senha(?:/|$)).*)",
      headers: [{ key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }],
    },
    { source: "/senha/:path*", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
    { source: "/senha", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
  ];
}

/** Origem (`https://host`) de uma URL; `null` se ausente ou inválida. */
export function origem(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : null;
  } catch {
    return null;
  }
}

/** Origem de envio do Sentry a partir do DSN (`https://chave@o1.ingest.de.sentry.io/2`). */
export const origemDoSentry = (dsn: string | undefined) => origem(dsn);

export interface OpcoesCsp {
  nonce: string;
  /** Projeto do Supabase (Storage: fotos enviadas direto do aparelho e PDFs por URL assinada). */
  supabase: string | null;
  /** Origem de envio do Sentry (eventos do navegador e do PWA). */
  sentry: string | null;
  /** `next dev`: React precisa de `eval` para montar a pilha de erros. Nunca em produção. */
  desenvolvimento: boolean;
}

/** SEG-41: a política exata do doc, com os hosts do projeto. */
export function montarCsp(o: OpcoesCsp): string {
  const externos = [o.supabase].filter(Boolean);
  const envio = [o.supabase, o.sentry].filter(Boolean);
  const script = ["'self'", `'nonce-${o.nonce}'`, "'strict-dynamic'"];
  if (o.desenvolvimento) script.push("'unsafe-eval'");
  const diretivas: [string, string[]][] = [
    ["default-src", ["'self'"]],
    ["script-src", script],
    ["style-src", ["'self'", "'unsafe-inline'"]],
    ["img-src", ["'self'", "blob:", "data:", ...externos] as string[]],
    ["connect-src", ["'self'", ...envio] as string[]],
    // PDF no portal: iframe de `/api/arquivos/:id`, que no Storage redireciona para a URL assinada.
    ["frame-src", ["'self'", ...externos] as string[]],
    ["worker-src", ["'self'"]],
    ["manifest-src", ["'self'"]],
    ["frame-ancestors", ["'none'"]],
    ["form-action", ["'self'"]],
    ["base-uri", ["'self'"]],
    ["object-src", ["'none'"]],
  ];
  return diretivas.map(([nome, valores]) => `${nome} ${valores.join(" ")}`).join("; ");
}

/**
 * SEG-41: `ativa` (padrão; GL-08 exige) ou `relatorio` (`Content-Security-Policy-Report-Only`, para o
 * período de observação no preview [A VALIDAR]).
 */
export const nomeDoCabecalhoCsp = (modo: string | undefined) =>
  modo === "relatorio" ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy";
