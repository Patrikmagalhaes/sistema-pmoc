import * as Sentry from "@sentry/nextjs";
import { ambienteSentry, limparEvento, opcoesComuns } from "@/lib/sentry";

/**
 * 06 OBS-20: Sentry no servidor (Node.js; o sistema não usa o runtime edge). Só liga com `SENTRY_DSN`.
 * Lê `process.env` direto: aqui o `getEnv()` (com `server-only`) ainda não pode ser importado.
 */
export function register() {
  const dsn = process.env.SENTRY_DSN;
  if (process.env.NEXT_RUNTIME !== "nodejs" || !dsn) return;
  Sentry.init({
    ...opcoesComuns(dsn, ambienteSentry(process.env.SENTRY_ENVIRONMENT, process.env.VERCEL_ENV)),
    // LG-35: nada de corpo, cookie, cabeçalho de autenticação ou query string.
    beforeSend: (evento) => limparEvento(evento),
  });
}

/** Erros de Server Components, Route Handlers e Server Actions (Next.js `onRequestError`). */
export const onRequestError = Sentry.captureRequestError;
