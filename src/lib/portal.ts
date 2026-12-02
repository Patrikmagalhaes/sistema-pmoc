/**
 * Portal do cliente (RF-32; FL-16; TL-300 a TL-306). Tipos e regras comuns aos módulos que entregam
 * uma lista cada um (MOD-02: as telas juntam pelo `index.ts` de cada módulo).
 */

/** Linhas por página nas listas do portal (UI). */
export const LINHAS_POR_PAGINA_DO_PORTAL = 20;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ehUuidDoPortal = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

/**
 * Seletor de local do cabeçalho (04 §4.4; UL-02; Q2): "Todos os locais" = `null`. Valor inválido da URL
 * é ignorado; local de outro cliente não aparece porque a RLS o esconde (RN-161).
 */
export const localDoFiltro = (v: unknown): string | null => (ehUuidDoPortal(v) ? v : null);

/** Página da URL (1 em diante); inválida = 1. */
export function paginaDoFiltro(v: unknown): number {
  const n = typeof v === "string" ? Number.parseInt(v, 10) : Number.NaN;
  return Number.isInteger(n) && n > 0 ? n : 1;
}

/** Data `YYYY-MM-DD` válida da URL, ou `null`. */
export function dataDoFiltro(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v;
}

export interface PaginaDoPortal<T> {
  total: number;
  pagina: number;
  porPagina: number;
  linhas: T[];
}
