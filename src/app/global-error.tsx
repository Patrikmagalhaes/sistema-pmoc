"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import { buttonClasses } from "@/components/ui/button";
import "./globals.css";

/**
 * Erro que derrubou o layout raiz: vai ao Sentry (OBS-20) e mostra o texto de erro inesperado do doc 08
 * §8, sem detalhe técnico (04 §1.2). Precisa de `<html>` e `<body>` próprios (substitui o layout).
 */
export default function GlobalError({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);
  return (
    <html lang="pt-BR">
      <body>
        <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-page px-4 py-8">
          <div className="flex w-full max-w-content-auth flex-col items-center gap-4 rounded-lg border border-border bg-surface p-8 text-center shadow-1">
            <h1 className="text-h3 text-text">
              Algo deu errado. Tente novamente. Se continuar, avise o escritório.
            </h1>
            <button
              type="button"
              onClick={reset}
              className={buttonClasses({ variant: "primary", className: "w-full" })}
            >
              Tentar novamente
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
