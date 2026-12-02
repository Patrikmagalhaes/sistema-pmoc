import { acessarArquivo } from "@/modules/arquivos";
import { arquivosDeps } from "@/server/arquivos";
import { sessaoAtual } from "@/server/auth/sessao";

export const runtime = "nodejs";

const PRIVADO = { "cache-control": "private, no-store" } as const;

/**
 * `/api/arquivos/:id` (05 §3.7; RN-171): confere sessão e permissão e entrega o arquivo. Sem acesso ou
 * inexistente: 404 (RN-162). Com o Supabase Storage, redireciona para a URL assinada de 5 minutos [A
 * VALIDAR]; no armazenamento local, entrega os bytes.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await sessaoAtual();
  if (s.estado !== "OK") return new Response(null, { status: 401 });
  const a = await acessarArquivo(s.ctx, (await params).id, arquivosDeps());
  if (!a) return new Response(null, { status: 404 });
  if ("url" in a) {
    return new Response(null, { status: 302, headers: { location: a.url, ...PRIVADO } });
  }
  return new Response(new Uint8Array(a.bytes), {
    headers: {
      "content-type": a.mime,
      "content-disposition": "inline",
      "x-content-type-options": "nosniff",
      ...PRIVADO,
      // O PDF aparece num iframe do portal (TL-303/TL-305): só o próprio sistema emoldura (SEG-43).
      "x-frame-options": "SAMEORIGIN",
      "content-security-policy": "frame-ancestors 'self'",
    },
  });
}
