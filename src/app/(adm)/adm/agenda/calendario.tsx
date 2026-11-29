import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { CLASSE_TOM, ESTADOS } from "@/components/status-badge/map";
import { buttonClasses } from "@/components/ui/button";
import { dataBr, nomeDoMes, outroMes, semanasDoMes } from "@/lib/agenda";
import { cn } from "@/lib/cn";
import type { LinhaDaAgendaNaTela } from "@/modules/visitas";

const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
/** Doc 08 TL-130: dia com mais de 3 visitas mostra "+{n}". */
const POR_DIA = 3;

/**
 * TL-130 visão Calendário (RF-18.7; DFT-18; doc 08: grade CSS própria, sem biblioteca): mês inteiro,
 * um chip por visita com hora e local na cor do estado; "+{n}" leva à lista daquele dia.
 */
export function Calendario({
  mes,
  hoje,
  linhas,
  total,
  limite,
  url,
}: {
  /** `YYYY-MM`. */
  mes: string;
  hoje: string;
  linhas: LinhaDaAgendaNaTela[];
  total: number;
  limite: number;
  /** URL da agenda com estes filtros e as mudanças dadas (visão, mês, período). */
  url: (mudar: Record<string, string | null>) => string;
}) {
  const porDia = new Map<string, LinhaDaAgendaNaTela[]>();
  for (const l of linhas) {
    if (!l.data) continue;
    porDia.set(l.data, [...(porDia.get(l.data) ?? []), l]);
  }
  for (const v of porDia.values()) {
    v.sort((a, b) => (a.horario ?? "99:99").localeCompare(b.horario ?? "99:99"));
  }

  return (
    <section aria-label={`Calendário de ${nomeDoMes(mes)}`} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-h3 text-text first-letter:uppercase">{nomeDoMes(mes)}</h2>
        <div className="flex gap-2">
          <Link
            href={url({ cal: outroMes(mes, -1) })}
            className={buttonClasses({ variant: "secondary", size: "sm" })}
            aria-label="Mês anterior"
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </Link>
          <Link
            href={url({ cal: hoje.slice(0, 7) })}
            className={buttonClasses({ variant: "secondary", size: "sm" })}
          >
            Hoje
          </Link>
          <Link
            href={url({ cal: outroMes(mes, 1) })}
            className={buttonClasses({ variant: "secondary", size: "sm" })}
            aria-label="Mês seguinte"
          >
            <ChevronRight size={16} aria-hidden="true" />
          </Link>
        </div>
      </div>
      {total > limite && (
        <p className="text-small text-warning-text">
          Mostrando {limite} de {total} visitas do mês. Filtre por técnico ou cliente para ver
          todas.
        </p>
      )}
      <div className="overflow-hidden rounded-lg border border-border bg-surface shadow-1">
        <div className="grid grid-cols-7 border-b border-border bg-surface-muted">
          {DIAS.map((d) => (
            <div key={d} className="px-2 py-2 text-center text-h5 text-text-label">
              {d}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {semanasDoMes(mes)
            .flat()
            .map((dia, i) => {
              const visitas = dia ? (porDia.get(dia) ?? []) : [];
              return (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: posição fixa na grade do mês.
                  key={i}
                  className={cn(
                    "flex min-h-28 flex-col gap-1 border-r border-b border-border-subtle p-1.5 [&:nth-child(7n)]:border-r-0",
                    !dia && "bg-surface-muted/50",
                  )}
                >
                  {dia && (
                    <>
                      <span
                        className={cn(
                          "self-end rounded-full px-1.5 text-small tabular-nums",
                          dia === hoje ? "bg-action font-semibold text-white" : "text-text-muted",
                        )}
                      >
                        <time dateTime={dia}>{Number(dia.slice(8, 10))}</time>
                      </span>
                      {visitas.slice(0, POR_DIA).map((v) => {
                        const e = ESTADOS.visita[v.estado];
                        return (
                          <Link
                            key={v.id}
                            href={`/adm/visitas/${v.id}`}
                            title={`${v.localNome} – ${e.rotulo}${v.tecnicoNome ? ` – ${v.tecnicoNome}` : ""}${v.atrasada ? " – Atrasada" : ""}`}
                            className={cn(
                              "block truncate rounded-sm border px-1.5 py-0.5 text-caption no-underline hover:no-underline",
                              v.atrasada ? CLASSE_TOM.danger : CLASSE_TOM[e.tom],
                            )}
                          >
                            {v.horario && <span className="tabular-nums">{v.horario} </span>}
                            {v.localNome}
                          </Link>
                        );
                      })}
                      {visitas.length > POR_DIA && (
                        <Link
                          href={url({ visao: null, cal: null, de: dia, ate: dia })}
                          className="text-caption"
                          aria-label={`Mais ${visitas.length - POR_DIA} visitas em ${dataBr(dia)}`}
                        >
                          +{visitas.length - POR_DIA}
                        </Link>
                      )}
                    </>
                  )}
                </div>
              );
            })}
        </div>
      </div>
    </section>
  );
}
