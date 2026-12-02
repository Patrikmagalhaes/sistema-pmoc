import { randomUUID } from "node:crypto";
import { codigoDoErro, verificarProntidao } from "@/modules/jobs";
import { systemContext } from "@/server/context";
import { getDatabase } from "@/server/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SEM_CACHE = { "Cache-Control": "no-store" };

/**
 * `GET /api/health/ready` (06 OBS-51; monitor 2 do Better Stack): 200 se o banco responde em até 2 s,
 * 503 se não. O J-01 só aparece como `degraded` (OBS-51). Sem autenticação e sem dado pessoal (OBS-52).
 */
export async function GET() {
  try {
    const r = await verificarProntidao(
      systemContext(randomUUID(), "Prontidão (OBS-51)"),
      { db: getDatabase() },
      new Date(),
    );
    return Response.json({ status: "ok", degraded: r.degraded }, { headers: SEM_CACHE });
  } catch (e) {
    console.error(`[health] banco indisponível: ${codigoDoErro(e)}`);
    return Response.json({ status: "indisponivel" }, { status: 503, headers: SEM_CACHE });
  }
}
