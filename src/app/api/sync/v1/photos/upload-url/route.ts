import { prepararFoto } from "@/modules/execucao";
import { entradaDoSync, lerJson, respostaDeErro, SEM_CACHE } from "@/server/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `POST /api/sync/v1/photos/upload-url` (05 §6.4; SEG-50): URL de envio direto ao armazenamento
 * para uma foto já registrada no aparelho, ou `jaConfirmada` se ela já chegou.
 */
export async function POST(req: Request) {
  const e = await entradaDoSync(req, "envio");
  if (e instanceof Response) return e;
  const corpo = await lerJson(req);
  if (corpo instanceof Response) return corpo;
  try {
    return Response.json(await prepararFoto(e.ctx, e.cab, corpo, e.deps), { headers: SEM_CACHE });
  } catch (err) {
    return respostaDeErro(err);
  }
}
