import { cn } from "@/lib/cn";

/**
 * ProgressBar (doc 08 §3.15 `Stepper`/`ProgressBar`): progresso de execução "{x} de {y}", barra de
 * 8 px `action` sobre `neutral-200`, `role="progressbar"`. Não é wizard. O texto "{x} de {y}" fica
 * ao lado, visível (a barra sozinha não informa).
 */
export function ProgressBar({
  valor,
  total,
  rotulo,
  className,
}: {
  valor: number;
  total: number;
  /** Nome acessível (ex.: "Atividades feitas"). */
  rotulo: string;
  className?: string;
}) {
  const pct = total <= 0 ? 100 : Math.min(100, Math.round((valor / total) * 100));
  return (
    <div
      role="progressbar"
      aria-label={rotulo}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={valor}
      className={cn("h-2 w-full overflow-hidden rounded-full bg-neutral-200", className)}
    >
      <div className="h-full rounded-full bg-action" style={{ width: `${pct}%` }} />
    </div>
  );
}
