import { obterRelatorio } from "@/modules/relatorios";
import { relatorioDeps } from "@/server/relatorio";
import { entradaDoSync, respostaDeErro, SEM_CACHE } from "@/server/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `GET /api/sync/v1/relatorio?visita=` (TL-205; FL-12): o relatório da visita que o técnico finalizou
 * (RN-167), com as ações do estado. Só com conexão (E-12.4). Visita de outro técnico: 404 (RN-162).
 */
export async function GET(req: Request) {
  const e = await entradaDoSync(req, "leitura");
  if (e instanceof Response) return e;
  const visitaId = new URL(req.url).searchParams.get("visita");
  try {
    return Response.json(await obterRelatorio(e.ctx, { canal: "APP", visitaId }, relatorioDeps()), {
      headers: SEM_CACHE,
    });
  } catch (err) {
    return respostaDeErro(err);
  }
}
