import { z } from "zod";
import { baixarAgenda } from "@/modules/execucao";
import { entradaDoSync, respostaDeErro, SEM_CACHE } from "@/server/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `GET /api/sync/v1/pull?cursor=&maisDias=` (05 §6.4): o que mudou desde o cursor, dentro da janela,
 * e a lista completa de ids da janela (para o app remover as visitas que saíram).
 */
export async function GET(req: Request) {
  const e = await entradaDoSync(req, "leitura");
  if (e instanceof Response) return e;
  const q = new URL(req.url).searchParams;
  const cursor = z.iso.datetime({ offset: true }).safeParse(q.get("cursor"));
  if (!cursor.success) {
    return Response.json({ codigo: "CURSOR", mensagem: "Cursor inválido." }, { status: 400 });
  }
  const maisDias = Number(q.get("maisDias") ?? 0) || 0;
  try {
    const agenda = await baixarAgenda(e.ctx, e.cab, { cursor: cursor.data, maisDias }, e.deps);
    return Response.json(agenda, { headers: SEM_CACHE });
  } catch (err) {
    return respostaDeErro(err);
  }
}
