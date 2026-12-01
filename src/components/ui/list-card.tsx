import { ChevronRight } from "lucide-react";
import type { MouseEventHandler, ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * ListCard (doc 08 §3.6): item de lista no celular. Linha 1: título + estado; linha 2: metadados;
 * linha 3 opcional: etiquetas. Com `href`, a área toda é o alvo de toque (mín. 64 px), com
 * `ChevronRight`; `aoClicar` permite navegar sem ir ao servidor (app do técnico).
 */
export function ListCard({
  titulo,
  estado,
  metadados,
  etiquetas,
  href,
  aoClicar,
}: {
  titulo: ReactNode;
  estado?: ReactNode;
  metadados?: ReactNode;
  etiquetas?: ReactNode;
  href?: string;
  aoClicar?: MouseEventHandler<HTMLAnchorElement>;
}) {
  const conteudo = (
    <>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <span className="min-w-0 text-body-strong text-text">{titulo}</span>
          {estado}
        </div>
        {metadados && <div className="text-small text-text-muted">{metadados}</div>}
        {etiquetas && <div className="flex flex-wrap gap-2">{etiquetas}</div>}
      </div>
      {href && <ChevronRight size={20} className="shrink-0 text-text-muted" aria-hidden="true" />}
    </>
  );
  const classe =
    "flex min-h-16 items-center gap-3 rounded-lg border border-border bg-surface p-4 shadow-1";
  if (!href) return <div className={classe}>{conteudo}</div>;
  return (
    <a
      href={href}
      onClick={aoClicar}
      className={cn(
        classe,
        "text-text no-underline transition-transform duration-(--duration-fast) hover:no-underline active:scale-[0.98]",
      )}
    >
      {conteudo}
    </a>
  );
}
