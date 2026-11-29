import { getEnv } from "@/server/env";
import { agendarProcessamentoDiario, recusaCron, urlDaFila } from "@/server/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `GET /api/cron/diario` (Vercel Cron, `5 3 * * *` = 00:05 em São Paulo; FL-18, decisão C1): enfileira
 * o processamento do dia; o J-07 o executa no minuto seguinte, com novas tentativas (05 §3.9).
 */
export async function GET(req: Request) {
  const env = getEnv();
  const recusa = recusaCron(req, env.CRON_SECRET); // SEG-29b
  if (recusa) return recusa;
  const id = await agendarProcessamentoDiario(urlDaFila(env));
  return Response.json({ enfileirado: id !== null }, { status: 202 });
}
