import "server-only";
import { VERSAO_APP } from "@/lib/versao-app";
import type { GeradorDeTexto, RelatorioDeps } from "@/modules/relatorios";
import { geradorDeDemonstracao } from "./ai/demonstracao";
import { geradorAnthropic } from "./ai/relatorio";
import { getDatabase } from "./db";
import { type Env, getEnv } from "./env";
import { gerarPdfRelatorio } from "./pdf/relatorio";
import { getArmazenamento } from "./storage";

/**
 * Gerador do texto conforme `IA_RELATORIO`. O de demonstração nunca vale em produção: lá a geração
 * falha com a E-12.1 (texto manual), em vez de gravar um texto que não veio da IA.
 */
export function geradorDoRelatorio(
  env: Pick<Env, "IA_RELATORIO" | "ANTHROPIC_API_KEY">,
  producao = process.env.NODE_ENV === "production",
): GeradorDeTexto {
  if (env.IA_RELATORIO === "demonstracao") {
    return producao
      ? { gerar: async () => ({ ok: false, erro: "IA de demonstração não vale em produção" }) }
      : geradorDeDemonstracao();
  }
  return geradorAnthropic(env.ANTHROPIC_API_KEY);
}

/**
 * Dependências do relatório da visita (RF-24, RF-25): banco, armazenamento, IA, gerador do PDF, link da
 * TL-007 no rodapé e a versão do app (INT-21).
 */
export function relatorioDeps(): RelatorioDeps {
  const env = getEnv();
  return {
    db: getDatabase(),
    armazenamento: getArmazenamento(),
    ia: geradorDoRelatorio(env),
    gerarPdf: gerarPdfRelatorio,
    urlVerificacao: (codigo) => new URL(`/verificar/${codigo}`, env.APP_URL).toString(),
    versaoApp: VERSAO_APP,
  };
}
