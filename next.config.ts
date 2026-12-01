import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Testes E2E em `next dev`: pasta própria, para rodar junto com a demonstração local (o Next não
  // aceita dois `next dev` na mesma pasta de build). Sem a variável, o padrão.
  distDir: process.env.PMOC_NEXT_DIST || ".next",
  // `forbidden()` para o estado SEM_ACESSO com status 403 (04 §1.1 regra 2; CA-01.3).
  experimental: { authInterrupts: true },
};

export default nextConfig;
