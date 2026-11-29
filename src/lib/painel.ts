/**
 * Painel de pendências (TL-100; RF-28; FL-20). Tipos comuns aos módulos que entregam um grupo cada um
 * (MOD-02: o painel junta os grupos pelo `index.ts` de cada módulo).
 */

/** RN-117: cliente, local, técnico e período. `null` = sem filtro. Datas `YYYY-MM-DD`. */
export interface FiltrosDoPainel {
  clienteId: string | null;
  localId: string | null;
  tecnicoId: string | null;
  de: string | null;
  ate: string | null;
}

export const SEM_FILTRO: FiltrosDoPainel = {
  clienteId: null,
  localId: null,
  tecnicoId: null,
  de: null,
  ate: null,
};

/** Linhas mostradas por grupo; o total aparece no título do grupo (UI). */
export const LINHAS_POR_GRUPO = 20;

export interface GrupoDoPainel<T> {
  total: number;
  linhas: T[];
}

/**
 * RN-115: destaque da visita a agendar quando o mês de referência é o corrente ou um anterior
 * (destaque [A VALIDAR]). `referencia` e `hoje` em `YYYY-MM-DD`.
 */
export const destacarAAgendar = (referencia: string, hoje: string) =>
  referencia.slice(0, 7) <= hoje.slice(0, 7);
