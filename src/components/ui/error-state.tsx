import { CloudOff } from "lucide-react";
import type { ReactNode } from "react";

/**
 * ErrorState (doc 08 §3.11; 04 §1.2 `ERRO`): falha ao carregar, sem detalhe técnico, com
 * "Tentar novamente".
 */
export function ErrorState({ acao }: { acao: ReactNode }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 px-4 py-12 text-center">
      <CloudOff size={48} strokeWidth={1.5} className="text-text-muted" aria-hidden="true" />
      <p className="text-h3 text-text">Não foi possível carregar. Tente novamente.</p>
      <div className="mt-2">{acao}</div>
    </div>
  );
}
