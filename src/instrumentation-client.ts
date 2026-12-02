import * as Sentry from "@sentry/nextjs";
import { ambienteSentry, ehRuido, limparEvento, opcoesComuns } from "@/lib/sentry";

/**
 * 06 OBS-20: Sentry no navegador, inclusive no app do técnico (PWA). Só liga com
 * `NEXT_PUBLIC_SENTRY_DSN` (o DSN é público por natureza). Sem Session Replay (LG-07, OBS-21).
 */
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
if (dsn) {
  Sentry.init({
    ...opcoesComuns(
      dsn,
      ambienteSentry(
        process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT,
        process.env.NEXT_PUBLIC_VERCEL_ENV,
      ),
    ),
    beforeSend: (evento, hint) =>
      ehRuido(evento, hint, navigator.onLine) ? null : limparEvento(evento),
  });
}

/** Rastreamento das navegações do App Router (10% das transações, OBS-21). */
export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
