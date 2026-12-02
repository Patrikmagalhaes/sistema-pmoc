/** Prontidão do sistema para o monitor externo (06 OBS-51; DSP-06). Regras puras. */

/**
 * DSP-06: o J-01 deve estar concluído até as 06:00 de São Paulo. Antes desse horário, o esperado é o
 * do dia anterior. Meta interna, isolada aqui para mudar fácil.
 */
export const HORA_LIMITE_J01 = 6;

/** OBS-51: tempo máximo da checagem do banco. */
export const PRAZO_PRONTIDAO_MS = 2_000;

const PARTES = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
});

/** Data (`YYYY-MM-DD`, São Paulo) do J-01 que já deveria ter terminado no instante `agora`. */
export function dataEsperadaDoJ01(agora: Date): string {
  const p = Object.fromEntries(PARTES.formatToParts(agora).map((x) => [x.type, x.value]));
  const hoje = `${p.year}-${p.month}-${p.day}`;
  if (Number(p.hour) >= HORA_LIMITE_J01) return hoje;
  const d = new Date(`${hoje}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * OBS-51: `degraded` quando o último J-01 com sucesso (data de São Paulo do início) é anterior ao
 * esperado. Sem nenhum J-01 com sucesso, também é `degraded`.
 */
export function j01Atrasado(agora: Date, ultimoSucesso: string | null): boolean {
  return ultimoSucesso === null || ultimoSucesso < dataEsperadaDoJ01(agora);
}
