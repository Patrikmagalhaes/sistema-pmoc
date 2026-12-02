import type { Metadata } from "next";
import { PaginaDeTextoLegal } from "@/components/textos-legais";
import { POLITICA_DE_PRIVACIDADE } from "@/lib/textos-legais";
import { getEnv } from "@/server/env";

export const metadata: Metadata = { title: "Política de privacidade – Sistema PMOC" };

/**
 * Política de privacidade (06 LG-50, LG-42, LG-25; GL-30; RNF-05.4). Pública, sem login. Rascunho
 * [A VALIDAR – advogado] por decisão do usuário (02/12/2026).
 */
export default function PrivacidadePage() {
  return (
    <PaginaDeTextoLegal
      titulo="Política de privacidade"
      secoes={POLITICA_DE_PRIVACIDADE}
      canal={getEnv().PRIVACIDADE_EMAIL ?? null}
    />
  );
}
