import { pdfDoRelatorio } from "@/modules/relatorios";
import { relatorioDeps } from "@/server/relatorio";
import { entradaDoSync, respostaDeErro, SEM_CACHE } from "@/server/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `GET /api/sync/v1/relatorio/pdf?visita=` (TL-205 "Baixar PDF"; FL-12 passo 8): o PDF da versão atual
 * enviada ou assinada. Rascunho ou visita de outro técnico: 404 (RN-162).
 */
export async function GET(req: Request) {
  const e = await entradaDoSync(req, "leitura");
  if (e instanceof Response) return e;
  const visitaId = new URL(req.url).searchParams.get("visita");
  try {
    const a = await pdfDoRelatorio(e.ctx, { canal: "APP", visitaId }, relatorioDeps());
    return new Response(new Uint8Array(a.bytes), {
      headers: {
        ...SEM_CACHE,
        "content-type": a.mime,
        "content-disposition": 'attachment; filename="relatorio.pdf"',
      },
    });
  } catch (err) {
    return respostaDeErro(err);
  }
}
