import "server-only";
import { VERSAO_APP } from "@/lib/versao-app";
import type { RelatorioDeps } from "@/modules/relatorios";
import { geradorAnthropic } from "./ai/relatorio";
import { getDatabase } from "./db";
import { getEnv } from "./env";
import { gerarPdfRelatorio } from "./pdf/relatorio";
import { getArmazenamento } from "./storage";

/**
 * Dependências do relatório da visita (RF-24, RF-25): banco, armazenamento, IA, gerador do PDF, link da
 * TL-007 no rodapé e a versão do app (INT-21).
 */
export function relatorioDeps(): RelatorioDeps {
  const env = getEnv();
  return {
    db: getDatabase(),
    armazenamento: getArmazenamento(),
    ia: geradorAnthropic(env.ANTHROPIC_API_KEY),
    gerarPdf: gerarPdfRelatorio,
    urlVerificacao: (codigo) => new URL(`/verificar/${codigo}`, env.APP_URL).toString(),
    versaoApp: VERSAO_APP,
  };
}
