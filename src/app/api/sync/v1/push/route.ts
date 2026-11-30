import { enviarOperacoes } from "@/modules/execucao";
import { entradaDoSync, lerJson, respostaDeErro, SEM_CACHE } from "@/server/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `POST /api/sync/v1/push` (05 §6.4): operações da fila do aparelho, em ordem; cada uma devolve
 * `ok`, `conflito` (guardada para o ADM, 02 §11.2), `erro` (definitivo) ou `adiada`.
 */
export async function POST(req: Request) {
  const e = await entradaDoSync(req, "envio");
  if (e instanceof Response) return e;
  const corpo = await lerJson(req);
  if (corpo instanceof Response) return corpo;
  try {
    return Response.json(await enviarOperacoes(e.ctx, e.cab, corpo, e.deps), {
      headers: SEM_CACHE,
    });
  } catch (err) {
    return respostaDeErro(err);
  }
}
