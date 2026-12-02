import { previsualizarPdf } from "@/modules/relatorios";
import { relatorioDeps } from "@/server/relatorio";
import { entradaDoSync, lerJson, respostaDeErro, SEM_CACHE } from "@/server/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * `POST /api/sync/v1/relatorio/previa` (TL-205 "Pré-visualizar PDF"; DFT-09): corpo
 * `{ visitaId, texto }`; devolve o PDF de prévia, sem gravar nada.
 */
export async function POST(req: Request) {
  const e = await entradaDoSync(req, "envio");
  if (e instanceof Response) return e;
  const corpo = await lerJson(req);
  if (corpo instanceof Response) return corpo;
  try {
    const pdf = await previsualizarPdf(
      e.ctx,
      { ...(corpo as object), canal: "APP" },
      relatorioDeps(),
    );
    return new Response(new Uint8Array(pdf), {
      headers: { ...SEM_CACHE, "content-type": "application/pdf" },
    });
  } catch (err) {
    return respostaDeErro(err);
  }
}
