import { enviarOperacoes } from "@/modules/execucao";
import { entradaDoSync, respostaDeErro, SEM_CACHE } from "@/server/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Implementação: corpo máximo do lote (100 operações de texto; fotos vão por outro caminho). */
const CORPO_MAX = 1024 * 1024;

/**
 * `POST /api/sync/v1/push` (05 §6.4): operações da fila do aparelho, em ordem; cada uma devolve
 * `ok`, `conflito` (guardada para o ADM, 02 §11.2), `erro` (definitivo) ou `adiada`.
 */
export async function POST(req: Request) {
  const e = await entradaDoSync(req, "envio");
  if (e instanceof Response) return e;
  const texto = await req.text();
  if (texto.length > CORPO_MAX) {
    return Response.json({ codigo: "TAMANHO", mensagem: "Lote grande demais." }, { status: 413 });
  }
  let corpo: unknown;
  try {
    corpo = JSON.parse(texto);
  } catch {
    return Response.json(
      { codigo: "DADOS_INVALIDOS", mensagem: "JSON inválido." },
      { status: 400 },
    );
  }
  try {
    return Response.json(await enviarOperacoes(e.ctx, e.cab, corpo, e.deps), {
      headers: SEM_CACHE,
    });
  } catch (err) {
    return respostaDeErro(err);
  }
}
