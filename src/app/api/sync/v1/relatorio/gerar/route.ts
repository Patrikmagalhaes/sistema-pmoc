import { gerarTextoComIa } from "@/modules/relatorios";
import { relatorioDeps } from "@/server/relatorio";
import { entradaDoSync, lerJson, respostaDeErro, SEM_CACHE } from "@/server/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** 05 §3.12: a IA roda na requisição, com até 300 s. */
export const maxDuration = 300;

/**
 * `POST /api/sync/v1/relatorio/gerar` (TL-205 "Gerar texto com IA"; FL-12 passos 2–3; RN-128): corpo
 * `{ visitaId, rowVersion }`. Erros: 404, 409 (E-12.7), 429 (SEG-65); a falha da IA volta 200 com
 * `estado: "FALHOU"` (E-12.1).
 */
export async function POST(req: Request) {
  const e = await entradaDoSync(req, "envio");
  if (e instanceof Response) return e;
  const corpo = await lerJson(req);
  if (corpo instanceof Response) return corpo;
  try {
    return Response.json(
      await gerarTextoComIa(e.ctx, { ...(corpo as object), canal: "APP" }, relatorioDeps()),
      { headers: SEM_CACHE },
    );
  } catch (err) {
    return respostaDeErro(err);
  }
}
