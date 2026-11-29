"use client";
import { useEffect, useRef } from "react";
import { StatusBadge } from "@/components/status-badge";
import { mesDeReferencia } from "@/lib/agenda";

export interface OcorrenciaNaEscolha {
  ocorrenciaId: string;
  equipamentoId: string;
  tag: string;
  tipo: string;
  ambiente: string;
  atividade: string;
  /** `reference_month` (`YYYY-MM-DD`). */
  mes: string;
  estado: string;
  /** Informação extra da linha (ex.: em que visita a pendência está hoje). */
  detalhe?: string | null;
}

/** Caixa do equipamento: marcada, desmarcada ou parcial (`indeterminate`). */
function CaixaDoEquipamento({
  rotulo,
  marcadas,
  total,
  aoMudar,
}: {
  rotulo: string;
  marcadas: number;
  total: number;
  aoMudar: (marcar: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = marcadas > 0 && marcadas < total;
  }, [marcadas, total]);
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-body-strong text-text">
      <input
        ref={ref}
        type="checkbox"
        className="size-5 shrink-0 rounded-sm accent-action"
        checked={marcadas === total}
        onChange={(e) => aoMudar(e.target.checked)}
      />
      {rotulo}
    </label>
  );
}

/**
 * Lista de ocorrências por equipamento (FL-10: dividir, incluir pendências, visita avulsa): a caixa
 * do equipamento marca ou desmarca todas as dele; cada atividade tem a sua.
 */
export function EscolhaDeOcorrencias({
  itens,
  escolhidas,
  aoMudar,
  rotulo,
}: {
  itens: OcorrenciaNaEscolha[];
  escolhidas: ReadonlySet<string>;
  aoMudar: (novas: Set<string>) => void;
  /** Nome acessível do grupo. */
  rotulo: string;
}) {
  const grupos = new Map<string, OcorrenciaNaEscolha[]>();
  for (const i of itens) grupos.set(i.equipamentoId, [...(grupos.get(i.equipamentoId) ?? []), i]);
  const trocar = (ids: string[], marcar: boolean) => {
    const n = new Set(escolhidas);
    for (const id of ids) {
      if (marcar) n.add(id);
      else n.delete(id);
    }
    aoMudar(n);
  };

  return (
    <fieldset className="flex flex-col gap-3" aria-label={rotulo}>
      {[...grupos.values()].map((g) => {
        const e = g[0] as OcorrenciaNaEscolha;
        const ids = g.map((x) => x.ocorrenciaId);
        return (
          <div key={e.equipamentoId} className="rounded-md border border-border-subtle p-3">
            <CaixaDoEquipamento
              rotulo={`${e.tag} – ${e.tipo} – ${e.ambiente}`}
              marcadas={ids.filter((id) => escolhidas.has(id)).length}
              total={ids.length}
              aoMudar={(m) => trocar(ids, m)}
            />
            <ul className="flex flex-col pl-7">
              {g.map((i) => (
                <li key={i.ocorrenciaId}>
                  <label className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-2 gap-y-1 text-body text-text">
                    <input
                      type="checkbox"
                      className="size-5 shrink-0 rounded-sm accent-action"
                      checked={escolhidas.has(i.ocorrenciaId)}
                      onChange={(ev) => trocar([i.ocorrenciaId], ev.target.checked)}
                    />
                    <span>{i.atividade}</span>
                    <span className="text-small text-text-muted tabular-nums">
                      {mesDeReferencia(i.mes)}
                    </span>
                    <StatusBadge tipo="ocorrencia" valor={i.estado} />
                    {i.detalhe && <span className="text-small text-text-muted">{i.detalhe}</span>}
                  </label>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </fieldset>
  );
}
