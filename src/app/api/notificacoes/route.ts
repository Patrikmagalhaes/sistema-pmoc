import { contarNaoLidas } from "@/modules/notificacoes";
import { sessaoAtual } from "@/server/auth/sessao";
import { getDatabase } from "@/server/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `GET /api/notificacoes` (FL-19 passo 2; DFT-14): contador de não lidas do próprio usuário, que o
 * sino consulta a cada 60 s e ao voltar para a aba. Só leitura; sem sessão plena, 401.
 */
export async function GET() {
  const s = await sessaoAtual();
  if (s.estado !== "OK") return Response.json({ codigo: "SESSAO_EXPIRADA" }, { status: 401 });
  const naoLidas = await contarNaoLidas(s.ctx, { db: getDatabase() });
  return Response.json({ naoLidas }, { headers: { "cache-control": "no-store" } });
}
