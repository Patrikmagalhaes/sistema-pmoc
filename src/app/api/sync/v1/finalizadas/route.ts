import { listarFinalizadas } from "@/modules/execucao";
import { entradaDoSync, respostaDeErro, SEM_CACHE } from "@/server/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `GET /api/sync/v1/finalizadas?pagina=` (TL-200 aba "Finalizadas"; RN-165): visitas que o técnico
 * finalizou, da mais recente para a mais antiga. Só com conexão (05 §6.2).
 */
export async function GET(req: Request) {
  const e = await entradaDoSync(req, "leitura");
  if (e instanceof Response) return e;
  const pagina = Number(new URL(req.url).searchParams.get("pagina") ?? 1) || 1;
  try {
    return Response.json(await listarFinalizadas(e.ctx, e.cab, { pagina }, e.deps), {
      headers: SEM_CACHE,
    });
  } catch (err) {
    return respostaDeErro(err);
  }
}
