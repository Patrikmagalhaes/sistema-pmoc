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

/**
 * Grade do calendário mensal da agenda (TL-130; DFT-18): semanas de domingo a sábado, com a data
 * (`YYYY-MM-DD`) de cada dia do mês e `null` nos dias de fora. `mes` em `YYYY-MM`.
 */
export function semanasDoMes(mes: string): (string | null)[][] {
  const [a, m] = mes.split("-").map(Number) as [number, number];
  const primeiro = new Date(Date.UTC(a, m - 1, 1));
  const dias = new Date(Date.UTC(a, m, 0)).getUTCDate();
  const celulas: (string | null)[] = Array.from({ length: primeiro.getUTCDay() }, () => null);
  for (let d = 1; d <= dias; d++) celulas.push(`${mes}-${String(d).padStart(2, "0")}`);
  while (celulas.length % 7 !== 0) celulas.push(null);
  const semanas: (string | null)[][] = [];
  for (let i = 0; i < celulas.length; i += 7) semanas.push(celulas.slice(i, i + 7));
  return semanas;
}

/** `2026-11` ± n meses → `YYYY-MM`. */
export function outroMes(mes: string, n: number): string {
  const [a, m] = mes.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7);
}

const MESES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];

/** `2026-11` → `novembro de 2026`. */
export const nomeDoMes = (mes: string) =>
  `${MESES[Number(mes.slice(5, 7)) - 1]} de ${mes.slice(0, 4)}`;

/**
 * RN-109: `AGENDADA` com data < hoje, ou `EM_ANDAMENTO` iniciada antes de hoje, aparece como atrasada.
 * O estado não muda sozinho. `inicio` = dia do início em São Paulo. Usada também no app do técnico
 * (TL-200), que mostra a etiqueta com os dados guardados no aparelho.
 */
export function visitaAtrasada(
  estado: string,
  data: string | null,
  inicio: string | null,
  hoje: string,
): boolean {
  const referencia =
    estado === "AGENDADA" ? data : estado === "EM_ANDAMENTO" ? (inicio ?? data) : null;
  return referencia !== null && referencia < hoje;
}
