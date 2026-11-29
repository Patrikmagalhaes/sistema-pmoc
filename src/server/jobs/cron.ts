import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

/**
 * SEG-29b: `/api/cron/*` exige `Authorization: Bearer ${CRON_SECRET}` comparado em tempo constante, sem
 * sessão de usuário. Compara os SHA-256 (tamanho fixo), para o tempo não depender do tamanho enviado.
 * Sem segredo configurado, recusa tudo (falha fechada). Devolve a resposta de recusa ou `null`.
 */
export function recusaCron(req: Request, segredo: string | undefined): Response | null {
  if (!segredo) return Response.json({ codigo: "CRON_NAO_CONFIGURADO" }, { status: 503 });
  const enviado = createHash("sha256")
    .update(req.headers.get("authorization") ?? "")
    .digest();
  const esperado = createHash("sha256").update(`Bearer ${segredo}`).digest();
  return timingSafeEqual(enviado, esperado)
    ? null
    : Response.json({ codigo: "NAO_AUTORIZADO" }, { status: 401 });
}
