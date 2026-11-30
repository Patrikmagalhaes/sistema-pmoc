import { baixarAgenda } from "@/modules/execucao";
import { entradaDoSync, respostaDeErro, SEM_CACHE } from "@/server/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** `GET /api/sync/v1/bootstrap?maisDias=` (05 §6.4): janela de trabalho inteira do técnico (05 §6.7). */
export async function GET(req: Request) {
  const e = await entradaDoSync(req, "leitura");
  if (e instanceof Response) return e;
  const maisDias = Number(new URL(req.url).searchParams.get("maisDias") ?? 0) || 0;
  try {
    const agenda = await baixarAgenda(e.ctx, e.cab, { cursor: null, maisDias }, e.deps);
    return Response.json(agenda, { headers: SEM_CACHE });
  } catch (err) {
    return respostaDeErro(err);
  }
}
