import "server-only";
import { z } from "zod";
import { compararVersoes, VERSAO_MINIMA_SYNC } from "@/lib/versao-app";
import { type Cabecalhos, ErroExecucao, type ExecucaoDeps } from "@/modules/execucao";
import { ErroRelatorio } from "@/modules/relatorios";
import { arquivosDeps } from "./arquivos";
import { sessaoAtual } from "./auth/sessao";
import type { RequestContext } from "./context";
import { getDatabase } from "./db";
import { gerarPdfComprovante } from "./pdf/comprovante";
import { recusaSemProtecao } from "./rota";

/**
 * Entrada comum de `/api/sync/v1/*` (05 §6.4): sessão plena do técnico (sem sessão: 401
 * `SESSAO_EXPIRADA`, e o app guarda a fila, 05 §6.8), `X-Device-Id` e `X-App-Version` válidos,
 * versão mínima (426) e, no envio, a proteção de CSRF (SEG-29a). Leitura (GET) não muda nada; os
 * cabeçalhos próprios já obrigam o pré-voo de CORS vindo de outro site.
 */
export async function entradaDoSync(
  req: Request,
  tipo: "leitura" | "envio",
): Promise<{ ctx: RequestContext; cab: Cabecalhos; deps: ExecucaoDeps } | Response> {
  if (tipo === "envio") {
    const recusa = recusaSemProtecao(req, { json: true });
    if (recusa) return recusa;
  }
  const aparelhoId = z.uuid().safeParse(req.headers.get("x-device-id"));
  const versao = req.headers.get("x-app-version")?.trim() ?? "";
  if (!aparelhoId.success || versao === "" || versao.length > 40) {
    return Response.json(
      { codigo: "CABECALHOS", mensagem: "Cabeçalhos ausentes." },
      { status: 400 },
    );
  }
  if (compararVersoes(versao, VERSAO_MINIMA_SYNC[tipo]) < 0) {
    return Response.json(
      { codigo: "VERSAO_ANTIGA", mensagem: "Atualize o aplicativo." },
      { status: 426 },
    );
  }
  const s = await sessaoAtual();
  if (s.estado !== "OK") return Response.json({ codigo: "SESSAO_EXPIRADA" }, { status: 401 });
  if (s.ctx.role !== "TECNICO") return Response.json({ codigo: "SEM_ACESSO" }, { status: 403 });
  return {
    ctx: s.ctx,
    cab: { aparelhoId: aparelhoId.data, versao, userAgent: req.headers.get("user-agent") },
    deps: { db: getDatabase(), arquivos: arquivosDeps(), gerarPdfComprovante },
  };
}

/** Erro conhecido do serviço → resposta JSON com o status dele; o resto sobe (500). */
export function respostaDeErro(e: unknown): Response {
  if (e instanceof ErroExecucao) {
    const corpo = { codigo: e.codigo, mensagem: e.message, faltantes: e.faltantes };
    return Response.json(corpo, { status: e.status });
  }
  if (e instanceof ErroRelatorio) {
    return Response.json({ codigo: e.codigo, mensagem: e.message }, { status: e.status });
  }
  throw e;
}

export const SEM_CACHE = { "cache-control": "no-store" } as const;

/**
 * Implementação: corpo máximo das chamadas JSON (lote de 100 operações de texto, ou o comprovante com a
 * assinatura em base64, até 400 KB; fotos vão à parte). O app envia o comprovante em lote próprio.
 */
const CORPO_MAX = 2 * 1024 * 1024;

/** Corpo JSON da chamada, ou a resposta de recusa (413 grande demais, 400 JSON inválido). */
export async function lerJson(req: Request): Promise<unknown> {
  const texto = await req.text();
  if (texto.length > CORPO_MAX) {
    return Response.json({ codigo: "TAMANHO", mensagem: "Envio grande demais." }, { status: 413 });
  }
  try {
    return JSON.parse(texto);
  } catch {
    return Response.json(
      { codigo: "DADOS_INVALIDOS", mensagem: "JSON inválido." },
      { status: 400 },
    );
  }
}
