import "server-only";

/** Tempo máximo da chamada ao monitor; o job não espera mais que isso. */
const PRAZO_MS = 5_000;

/**
 * Heartbeat do Better Stack (06 §6.5, monitores 3 e 5; DSP-06; 05 §3.9): chamada `GET` à URL do
 * monitor quando o job terminou bem. Sem URL configurada, não faz nada. A falha do monitor nunca
 * derruba o job: só vira aviso no log, sem a URL (ela funciona como segredo).
 */
export async function enviarHeartbeat(url: string | undefined, nome: string): Promise<boolean> {
  if (!url) return false;
  try {
    const r = await fetch(url, { method: "GET", signal: AbortSignal.timeout(PRAZO_MS) });
    if (!r.ok) console.warn(`[heartbeat] ${nome}: monitor respondeu ${r.status}`);
    return r.ok;
  } catch (e) {
    console.warn(`[heartbeat] ${nome}: falha ao avisar o monitor (${(e as Error).name})`);
    return false;
  }
}
