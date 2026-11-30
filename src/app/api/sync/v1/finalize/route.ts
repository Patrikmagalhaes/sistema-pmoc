import { finalizarVisita } from "@/modules/execucao";
import { entradaDoSync, lerJson, respostaDeErro, SEM_CACHE } from "@/server/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `POST /api/sync/v1/finalize` (FL-11 passo 11; TL-204): finaliza a visita, só com conexão e fora da
 * fila (DFT-07). Rota do PWA, não Server Action (05 §3.0: o app instalado roda versões antigas).
 * Erros: 404 (E-11.2), 409 (E-11.14), 422 `FALTANTES` com os itens (E-11.13).
 */
export async function POST(req: Request) {
  const e = await entradaDoSync(req, "envio");
  if (e instanceof Response) return e;
  const corpo = await lerJson(req);
  if (corpo instanceof Response) return corpo;
  try {
    return Response.json(await finalizarVisita(e.ctx, e.cab, corpo, e.deps), {
      headers: SEM_CACHE,
    });
  } catch (err) {
    return respostaDeErro(err);
  }
}
