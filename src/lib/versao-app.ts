/** `X-App-Version` (SEG-29a; 05 §6) das chamadas do navegador aos Route Handlers. Acompanha o `package.json`. */
export const VERSAO_APP = "0.1.0";

/**
 * 05 §6.4 e §7.4: versões mínimas do PWA aceitas por `/api/sync/v1` (426 abaixo delas). Sobem só com
 * mudança incompatível da API. O `push` tem a sua, para o app antigo ainda conseguir enviar a fila
 * antes de atualizar.
 */
export const VERSAO_MINIMA_SYNC = { leitura: "0.1.0", envio: "0.1.0" } as const;

/** Compara versões `x.y.z` (partes ausentes ou não numéricas = 0). */
export function compararVersoes(a: string, b: string): number {
  const pa = a.split(".").map((x) => Number.parseInt(x, 10) || 0);
  const pb = b.split(".").map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}
