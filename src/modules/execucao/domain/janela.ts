/**
 * Valores da sincronização (05 §6.4, §6.7; 03 §2.11 `idempotency_key`). Os marcados [A VALIDAR] nos
 * docs ficam isolados aqui; os demais são de implementação.
 */
export const SINCRONIZACAO = {
  /** 05 §6.7 [A VALIDAR]: agenda de ontem até +7 dias. */
  diasAntes: 1,
  diasDepois: 7,
  /** TL-207 "Baixar mais 7 dias" (05 §6.7). */
  maisDiasPorPedido: 7,
  /** Implementação: teto do "Baixar mais 7 dias" repetido (8 semanas além da janela padrão). */
  maisDiasMax: 56,
  /** Implementação: folga do cursor do `pull` para transações ainda abertas (reenvia, não perde). */
  folgaDoCursorSegundos: 300,
  /** 03 §2.11 [A VALIDAR]: `expires_at = created_at + 30 dias`. */
  validadeDaChaveDias: 30,
  /** Decisão C3 [A VALIDAR]: TL-100 lista o aparelho com envio pendente há mais de 24 h. */
  envioPendenteHoras: 24,
} as const;

/** Soma dias a uma data `YYYY-MM-DD` (sem fuso). */
export function somarDias(data: string, dias: number): string {
  const d = new Date(`${data}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Janela de datas das visitas `AGENDADA` no aparelho; `maisDias` vem do "Baixar mais 7 dias". */
export function janelaDeDatas(hoje: string, maisDias: number): { de: string; ate: string } {
  const extra = Math.min(Math.max(0, Math.trunc(maisDias)), SINCRONIZACAO.maisDiasMax);
  return {
    de: somarDias(hoje, -SINCRONIZACAO.diasAntes),
    ate: somarDias(hoje, SINCRONIZACAO.diasDepois + extra),
  };
}
