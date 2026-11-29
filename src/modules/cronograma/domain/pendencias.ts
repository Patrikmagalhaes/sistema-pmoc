/**
 * Notificação agrupada de pendências (RN-106; FL-18 passo 2): uma por local e mês, com a quantidade.
 * Texto da notificação (UI); o agrupamento por local e mês está marcado [A VALIDAR] no doc 02.
 */

export interface GrupoDePendencias {
  localId: string;
  localNome: string;
  /** Mês de referência das ocorrências, `YYYY-MM`. */
  mes: string;
  quantidade: number;
}

/** Doc 03 `notification.dedupe_key`: `pendencias:{site_id}:{yyyy-mm}` (E-18.2). */
export const chaveDePendencias = (localId: string, mes: string) => `pendencias:${localId}:${mes}`;

/** `2026-11` → `11/2026`. */
export function mesAno(mes: string): string {
  const [a, m] = mes.split("-");
  return `${m}/${a}`;
}

export const TITULO_PENDENCIAS = "Ocorrências pendentes";

export function textoDePendencias(g: GrupoDePendencias): string {
  const um = g.quantidade === 1;
  return `${g.quantidade} ${um ? "ocorrência" : "ocorrências"} de ${g.localNome} prevista${um ? "" : "s"} para ${mesAno(g.mes)} ${um ? "ficou pendente" : "ficaram pendentes"}.`;
}
