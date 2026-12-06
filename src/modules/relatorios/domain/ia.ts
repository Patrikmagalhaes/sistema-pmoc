/**
 * Configuração da IA do relatório (RF-24; RN-128; RNF-10; 05 §3.12; 06 SEG-65). Tudo que os docs
 * deixam `[A VALIDAR]` fica aqui, num lugar só (CLAUDE.md, "Sempre").
 */
import { z } from "zod";

/**
 * Versão do prompt, gravada em `ai_prompt_version` (RN-128, RNF-10.3). Mudou o texto de `PROMPT` ou o
 * esquema da saída: nova versão.
 */
export const VERSAO_DO_PROMPT = "relatorio-v2"; // v2: entrada sem o bloco `local` (DEC-44; RN-172)

/**
 * 05 §3.12: Claude Sonnet 5.5, decidido pelo usuário em 06/12/2026 (DEC-44; fecha ARQ-11). Aceita o
 * modelo de reserva do servidor (`fallbacks: "default"`), que o gerador mantém.
 */
export const MODELO = "claude-sonnet-5-5";

/**
 * Esforço do raciocínio [A VALIDAR]: o texto é um resumo de dados já estruturados; `low` mantém o
 * custo perto da estimativa da 05 §3.12 (FIN-22).
 */
export const ESFORCO = "low" as const;

/** Limite de saída da chamada (o texto tem algumas centenas de palavras). */
export const MAX_TOKENS = 8000;

/** RNF-10.5 / E-12.1: tempo máximo da geração [A VALIDAR]; a função tem até 300 s (05 §3.12). */
export const TEMPO_MAXIMO_MS = 90_000;

/** 06 SEG-65 / AF-18: 3 gerações por versão do relatório e 30 por dia por usuário (aceitos, DEC-44). */
export const LIMITE_POR_VERSAO = 3;
export const LIMITE_POR_DIA = { janelaMs: 24 * 60 * 60 * 1000, max: 30 } as const;
/** Prefixo da chave em `rate_limit_counter` (03 §2.11). */
export const CHAVE_LIMITE_DIA = "ia-relatorio";

/** Saída estruturada (05 §3.12: JSON validado por Zod). */
export const saidaDaIaSchema = z.object({
  resumo: z.string(),
  equipamentos: z.array(z.object({ ref: z.string(), situacao: z.string() })),
  necessidadesDeCorretiva: z.array(z.object({ ref: z.string(), descricao: z.string() })),
});

/**
 * Prompt do relatório [A VALIDAR: P6 do PRD, estrutura e redação]. Regras de RN-128 e RNF-10.2: só os
 * dados enviados; NOK = não efetuada (decisão F1); a corretiva é apontada, e quem decide é o cliente
 * (DEC-11 emendada, AF-13).
 */
export const PROMPT = `Você redige o texto do relatório de uma visita de manutenção preventiva de sistemas de ar-condicionado (PMOC), a partir dos registros da visita, enviados em JSON.

Regras:
1. Use somente os dados do JSON. Não invente equipamentos, atividades, medições, valores, datas, peças, causas ou recomendações que os registros não sustentem.
2. Cite um valor medido somente se ele estiver no campo "valor" da atividade, com a unidade informada. Se uma medição não foi registrada, não escreva valor para ela.
3. Resultado "OK" quer dizer que a atividade preventiva foi executada. Resultado "NOK" quer dizer que a atividade não foi efetuada; diga isso e use a observação registrada para explicar.
4. Toda atividade com resultado "NOK" ou com "requerCorretiva" igual a true deve ter um item em "necessidadesDeCorretiva", com o "ref" da atividade. Uma observação que aponte um problema também pode gerar um item, com o "ref" da atividade ou do equipamento.
5. O relatório aponta a necessidade de manutenção corretiva; a decisão de fazê-la é do cliente. Não diga que a corretiva foi feita nem que será feita.
6. "resumo": um parágrafo sobre o que foi feito na visita. "equipamentos": um item por equipamento, com o "ref" dele e a situação em uma ou duas frases. "descricao": uma ou duas frases.
7. Escreva em português do Brasil, em tom técnico e objetivo, sem markdown, sem títulos e sem listas dentro dos textos. Não cite os "ref" no texto.`;

/** Mensagens da geração (E-12.1; SEG-65). */
export const MENSAGEM_IA = {
  FALHOU: "Não foi possível gerar o texto. Tente de novo ou escreva o texto.",
  LIMITE: "Limite de gerações atingido; escreva o texto manualmente.",
} as const;
