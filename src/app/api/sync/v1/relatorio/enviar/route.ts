import { enviarRelatorio } from "@/modules/relatorios";
import { relatorioDeps } from "@/server/relatorio";
import { entradaDoSync, lerJson, respostaDeErro, SEM_CACHE } from "@/server/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * `POST /api/sync/v1/relatorio/enviar` (TL-205 "Enviar para assinatura"; FL-12 passos 6–7; RN-127):
 * corpo `{ visitaId, rowVersion, texto }`. Vai direto ao cliente, sem aprovação do ADM (CA-25.1).
 * Erros: 404, 409 (E-12.7), 422 (E-12.3); falha no PDF desfaz tudo (E-12.5, 500).
 */
export async function POST(req: Request) {
  const e = await entradaDoSync(req, "envio");
  if (e instanceof Response) return e;
  const corpo = await lerJson(req);
  if (corpo instanceof Response) return corpo;
  try {
    return Response.json(
      await enviarRelatorio(e.ctx, { ...(corpo as object), canal: "APP" }, relatorioDeps()),
      { headers: SEM_CACHE },
    );
  } catch (err) {
    return respostaDeErro(err);
  }
}
