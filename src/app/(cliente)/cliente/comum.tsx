import { Download } from "lucide-react";
import { buttonClasses } from "@/components/ui/button";
import { formatarDataIso } from "@/lib/formato";
import { localDoFiltro } from "@/lib/portal";

/** Utilidades das telas do portal (TL-300 a TL-306). */

export type SP = Record<string, string | string[] | undefined>;
export const um = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

/** Local do seletor do cabeçalho, da URL (04 §4.4; UL-02). */
export const localDaUrl = (sp: SP) => localDoFiltro(um(sp.local));

/** Link que mantém o local do seletor (UL-02). */
export const comLocal = (href: string, local: string | null) =>
  local ? `${href}${href.includes("?") ? "&" : "?"}local=${local}` : href;

/** Mês de referência `YYYY-MM-01` → "11/2026". */
export const mesDeReferencia = (d: string) => `${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** Data e, quando houver, horário da visita. */
export const dataEHorario = (data: string | null, horario: string | null) =>
  data ? `${formatarDataIso(data)}${horario ? ` às ${horario}` : ""}` : "—";

/** Download autenticado (RN-171; `/api/arquivos/:id`). */
export function BaixarPdf({
  arquivoId,
  rotulo = "Baixar PDF",
  variante = "secondary",
}: {
  arquivoId: string;
  rotulo?: string;
  variante?: "primary" | "secondary" | "tertiary";
}) {
  return (
    <a
      href={`/api/arquivos/${arquivoId}`}
      target="_blank"
      rel="noopener"
      className={buttonClasses({ variant: variante })}
    >
      <Download size={18} aria-hidden="true" />
      {rotulo}
    </a>
  );
}

/**
 * Visualizador do PDF (doc 08 TL-303/TL-305: iframe no desktop; no celular, "Baixar PDF" e a
 * visualização embutida quando o navegador permite). Sem visualização: "Não foi possível exibir.
 * Baixe o arquivo." (04 TL-303 Erro).
 */
export function VisualizadorPdf({ arquivoId, titulo }: { arquivoId: string; titulo: string }) {
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface shadow-1">
      <object
        data={`/api/arquivos/${arquivoId}`}
        type="application/pdf"
        title={titulo}
        className="hidden h-[75vh] w-full md:block"
      >
        <p className="p-4 text-body">Não foi possível exibir. Baixe o arquivo.</p>
      </object>
      <p className="p-4 text-body md:hidden">
        No celular, use “Baixar PDF” para ler o documento antes de assinar.
      </p>
    </div>
  );
}
