import { confirmarFoto } from "@/modules/execucao";
import { entradaDoSync, lerJson, respostaDeErro, SEM_CACHE } from "@/server/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `POST /api/sync/v1/photos/confirm` (05 §6.4; SEG-53): confere o arquivo enviado e cria
 * `stored_file` + `photo` (operação `photo.create`, com idempotência e conflitos como no `push`).
 */
export async function POST(req: Request) {
  const e = await entradaDoSync(req, "envio");
  if (e instanceof Response) return e;
  const corpo = await lerJson(req);
  if (corpo instanceof Response) return corpo;
  try {
    return Response.json(await confirmarFoto(e.ctx, e.cab, corpo, e.deps), { headers: SEM_CACHE });
  } catch (err) {
    return respostaDeErro(err);
  }
}
