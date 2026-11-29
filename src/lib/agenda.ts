/**
 * Regras puras da agenda usadas também no navegador (aviso imediato do diálogo de agendar, RN-116).
 * O módulo `visitas` as reexporta; a tela não pode importar o módulo (MOD-02, e o serviço é só
 * servidor). Datas de negócio em `YYYY-MM-DD`, horário em `HH:MM`.
 */

/** `2026-11-01` (1º dia do mês de referência) e uma data → a data cai nesse mês? */
export const noMesDeReferencia = (data: string, referencia: string) =>
  data.slice(0, 7) === referencia.slice(0, 7);

/** `2026-11-01` → `11/2026`. */
export const mesDeReferencia = (referencia: string) =>
  `${referencia.slice(5, 7)}/${referencia.slice(0, 4)}`;

/** `2026-11-25` → `25/11/2026`. */
export const dataBr = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** `HH:MM` 24 h. */
export const HORARIO = /^([01]\d|2[0-3]):[0-5]\d$/;

export interface AvisosDeAgenda {
  /** RN-072 / RN-116: permitido, com aviso; a visita continua cobrindo o mês de referência. */
  foraDoMes: string | null;
  /** E-10.8 [A VALIDAR]: permitido, com aviso. */
  noPassado: string | null;
}

export function avisosDeAgenda(data: string, referencia: string, hoje: string): AvisosDeAgenda {
  const mes = mesDeReferencia(referencia);
  return {
    foraDoMes: noMesDeReferencia(data, referencia)
      ? null
      : `Data fora do mês de referência (${mes}). A visita continua cobrindo ${mes}.`,
    noPassado: data < hoje ? "Data no passado." : null,
  };
}
