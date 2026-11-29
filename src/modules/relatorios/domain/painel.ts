/** Relatórios no painel de pendências (TL-100; RF-28.3, RF-28.4). */

/** RN-111: relatório aguardando assinatura há mais de N dias aparece no painel. N = 7 [A VALIDAR]. */
export const DIAS_AGUARDANDO_ASSINATURA = 7;

/** Dias inteiros desde o envio (UI "dias aguardando"). */
export function diasAguardando(enviadoEm: string, agora: Date): number {
  return Math.floor((agora.getTime() - new Date(enviadoEm).getTime()) / 86_400_000);
}
