import { cn } from "@/lib/cn";

/** Skeleton (doc 08 §3.11): bloco na forma do conteúdo final, com pulso suave. */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-pulse rounded-md bg-skeleton motion-reduce:animate-none", className)}
    />
  );
}

/** Contêiner do carregamento: `aria-busy` e "Carregando…" para o leitor de tela (§3.11). */
export function Carregando({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div aria-busy="true" className={className}>
      <span className="sr-only">Carregando…</span>
      {children}
    </div>
  );
}
