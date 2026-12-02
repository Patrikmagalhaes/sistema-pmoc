import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import {
  type EntradaDaIa,
  ESFORCO,
  type GeradorDeTexto,
  MAX_TOKENS,
  MODELO,
  PROMPT,
  type ResultadoDaIa,
  saidaDaIaSchema,
  TEMPO_MAXIMO_MS,
} from "@/modules/relatorios";

/**
 * Geração do texto do relatório pela API da Anthropic (05 §3.12; RF-24; RNF-10). Uma chamada, sem
 * ferramentas, com saída estruturada validada por Zod. Recusa por política: o servidor tenta o modelo
 * de reserva configurado por ele (`fallbacks: "default"`); se ainda assim não houver texto, vale a
 * E-12.1 (texto manual).
 *
 * LG-33: prompt e resposta nunca vão para log; o erro devolvido é um motivo curto, sem conteúdo.
 */
export function geradorAnthropic(apiKey: string | undefined): GeradorDeTexto {
  if (!apiKey) {
    return { gerar: async () => ({ ok: false, erro: "IA não configurada (ANTHROPIC_API_KEY)" }) };
  }
  const cliente = new Anthropic({ apiKey, timeout: TEMPO_MAXIMO_MS, maxRetries: 1 });
  return {
    async gerar(entrada: EntradaDaIa): Promise<ResultadoDaIa> {
      try {
        const r = await cliente.beta.messages.parse({
          model: MODELO,
          max_tokens: MAX_TOKENS,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          system: PROMPT,
          output_config: { effort: ESFORCO, format: betaZodOutputFormat(saidaDaIaSchema) },
          messages: [{ role: "user", content: JSON.stringify(entrada) }],
        });
        if (r.stop_reason === "refusal") return { ok: false, erro: "a IA recusou o pedido" };
        if (r.stop_reason === "max_tokens") return { ok: false, erro: "resposta da IA incompleta" };
        if (!r.parsed_output) return { ok: false, erro: "resposta da IA fora do formato" };
        return { ok: true, saida: r.parsed_output, modelo: r.model };
      } catch (e) {
        return { ok: false, erro: motivo(e) };
      }
    },
  };
}

/** Motivo curto para `ai_error_message` (RNF-10.4), pela classe do erro do SDK. */
function motivo(e: unknown): string {
  if (e instanceof Anthropic.APIConnectionTimeoutError) return "tempo esgotado (E-12.1)";
  if (e instanceof Anthropic.APIConnectionError) return "falha de conexão com a IA";
  if (e instanceof Anthropic.RateLimitError) return "limite de uso da IA (429)";
  if (e instanceof Anthropic.AuthenticationError) return "credencial da IA recusada (401)";
  if (e instanceof Anthropic.APIError) return `erro da IA (${e.status ?? "sem status"})`;
  return "erro inesperado ao chamar a IA";
}
