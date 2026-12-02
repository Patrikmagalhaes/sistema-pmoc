import type { Metadata } from "next";
import { PaginaDeTextoLegal } from "@/components/textos-legais";
import { TERMO_DE_USO } from "@/lib/textos-legais";
import { getEnv } from "@/server/env";

export const metadata: Metadata = { title: "Termo de uso – Sistema PMOC" };

/** Termo de uso (06 LG-50; GL-30; RNF-05.4). Público, sem login. Rascunho [A VALIDAR – advogado]. */
export default function TermosPage() {
  return (
    <PaginaDeTextoLegal
      titulo="Termo de uso"
      secoes={TERMO_DE_USO}
      canal={getEnv().PRIVACIDADE_EMAIL ?? null}
    />
  );
}
