/**
 * Valores da sincronização no aparelho (05 §6.4, §6.7, §6.8). Os marcados [A VALIDAR] nos docs ficam
 * isolados aqui; os demais são de implementação.
 */
export const CONFIG_SYNC = {
  /** Implementação: espera depois da última gravação antes de enviar (toques seguidos vão juntos). */
  envioDepoisDeGravarMs: 1_000,
  /** 05 §6.4 [A VALIDAR]: a cada 2 minutos com o app aberto e conectado. */
  intervaloMs: 2 * 60_000,
  /** Implementação: primeira espera depois de falha de rede ou do servidor; dobra a cada falha. */
  esperaInicialMs: 5_000,
  /** 05 §6.4: espera crescente até 5 min. */
  esperaMaximaMs: 5 * 60_000,
  /** 05 §6.8 [A VALIDAR]: permissão offline de 7 dias desde o último contato bem-sucedido. */
  permissaoOfflineDias: 7,
  /** 05 §6.4 e decisão C3 [A VALIDAR]: aviso quando o item mais antigo da fila passa de 24 h. */
  avisoPendenteHoras: 24,
  /** TL-207 "Baixar mais 7 dias" (05 §6.7). */
  maisDiasPorPedido: 7,
  /** Teto do servidor (`SINCRONIZACAO.maisDiasMax`). */
  maisDiasMax: 56,
  /** Operações por lote do `push` (`OPERACOES_POR_LOTE` do servidor). */
  operacoesPorLote: 100,
} as const;

/** Espera antes da próxima tentativa depois de `falhas` falhas seguidas (05 §6.4). */
export function esperaDepoisDe(falhas: number): number {
  if (falhas <= 0) return 0;
  return Math.min(CONFIG_SYNC.esperaMaximaMs, CONFIG_SYNC.esperaInicialMs * 2 ** (falhas - 1));
}
