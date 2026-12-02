import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";
import { cabecalhosFixos } from "./src/lib/cabecalhos-seguranca";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Testes E2E em `next dev`: pasta própria, para rodar junto com a demonstração local (o Next não
  // aceita dois `next dev` na mesma pasta de build). Sem a variável, o padrão.
  distDir: process.env.PMOC_NEXT_DIST || ".next",
  // `forbidden()` para o estado SEM_ACESSO com status 403 (04 §1.1 regra 2; CA-01.3).
  experimental: { authInterrupts: true },
  // 06 §1.4.2: cabeçalhos fixos de páginas e APIs; a CSP com nonce sai do `proxy.ts`.
  headers: async () => cabecalhosFixos(),
};

/**
 * 06 OBS-20: mapas de código enviados ao Sentry no build e **apagados** depois (não publicados). Só
 * envia com `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` e `SENTRY_PROJECT` (variáveis de build da Vercel); sem
 * eles, o build segue normal. Telemetria do plugin desligada.
 */
export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  telemetry: false,
  sourcemaps: {
    disable: !process.env.SENTRY_AUTH_TOKEN,
    deleteSourcemapsAfterUpload: true,
  },
});
