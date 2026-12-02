import { VERSAO_APP } from "@/lib/versao-app";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `GET /api/health` (06 OBS-50): só confirma que a função responde; não toca no banco. Sem
 * autenticação, sem dado pessoal e sem versão de dependências (OBS-52).
 */
export function GET() {
  return Response.json(
    { status: "ok", version: VERSAO_APP },
    { headers: { "Cache-Control": "no-store" } },
  );
}
