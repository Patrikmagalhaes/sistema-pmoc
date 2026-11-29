import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * SegmentedControl (doc 08 §3.3): alterna **visões** da mesma tela (ex.: Lista/Calendário na TL-130),
 * por link na URL. 2–3 segmentos, altura 40 px.
 */
export function SegmentedControl({
  rotulo,
  opcoes,
  ativa,
  className,
}: {
  rotulo: string;
  opcoes: { id: string; rotulo: string; href: string; icone?: ReactNode }[];
  ativa: string;
  className?: string;
}) {
  return (
    <nav aria-label={rotulo} className={className}>
      <ul className="inline-flex rounded-md border border-border bg-surface-muted p-0.5">
        {opcoes.map((o) => {
          const atual = o.id === ativa;
          return (
            <li key={o.id}>
              <Link
                href={o.href}
                aria-current={atual ? "page" : undefined}
                className={cn(
                  "inline-flex h-10 items-center gap-2 rounded-sm px-4 text-body-strong no-underline hover:no-underline",
                  atual
                    ? "bg-surface text-text shadow-1"
                    : "text-text-muted hover:bg-surface hover:text-text",
                )}
              >
                {o.icone}
                {o.rotulo}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
