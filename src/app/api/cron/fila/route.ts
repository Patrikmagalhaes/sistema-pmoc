import { randomUUID } from "node:crypto";
import { codigoDoErro, registrarChamadaDaFila } from "@/modules/jobs";
import { systemContext } from "@/server/context";
import { getDatabase } from "@/server/db";
import { getEnv } from "@/server/env";
import { aoFalharDeVez, handlersDaFila, processarFila, recusaCron, urlDaFila } from "@/server/jobs";
import { relatarFalha } from "@/server/observabilidade";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** 05 §3.9: limite da função; o processador para antes, em 700 s (J-07; 06 FIN-08). */
export const maxDuration = 800;

/**
 * `GET /api/cron/fila` (Vercel Cron, a cada minuto; J-07): processa a fila e encerra assim que ela
 * esvazia (FIN-08; AF-20).
 */
export async function GET(req: Request) {
  const env = getEnv();
  const recusa = recusaCron(req, env.CRON_SECRET); // SEG-29b
  if (recusa) return recusa;
  const db = getDatabase();
  const iniciadoEm = new Date();
  const ctx = systemContext(randomUUID(), "Processador da fila (J-07)");
  try {
    const r = await processarFila({
      connectionString: urlDaFila(env),
      handlers: handlersDaFila(db, { heartbeatJ01: env.HEARTBEAT_J01_URL }),
      aoFalharDeVez: aoFalharDeVez(db),
    });
    await registrarChamadaDaFila(ctx, { db }, { iniciadoEm, ...r, erro: null });
    return Response.json(r);
  } catch (e) {
    const erro = codigoDoErro(e);
    console.error(`[fila] processador falhou: ${erro}`);
    relatarFalha("processador da fila", erro, { jobName: "J-07" }); // OBS-24
    await registrarChamadaDaFila(ctx, { db }, { iniciadoEm, processados: 0, falhas: 0, erro });
    return Response.json({ codigo: "FALHA_NA_FILA" }, { status: 500 });
  }
}
