/**
 * Ocorrências entre visitas (FL-10: dividir, avulsa, incluir pendências; RN-061 a RN-064). Regras
 * puras: o que a divisão aceita (RN-062, E-10.6) e o que acontece com a visita não iniciada que fica
 * sem ocorrências (inferido de RN-065: a TL-131 diz que visita vazia "não deveria ocorrer").
 */
import type { EstadoVisita } from "./recalculo";

export type ProblemaNaDivisao = "NENHUMA" | "TODAS" | "FORA_DA_VISITA";

/**
 * RN-062 / CA-17.2 / E-10.6: as escolhidas vão para a visita nova e as outras ficam; cada ocorrência
 * fica em exatamente uma, e nenhuma das duas fica vazia. Repetidas contam uma vez.
 */
export function problemaNaDivisao(
  daVisita: readonly string[],
  escolhidas: readonly string[],
): ProblemaNaDivisao | null {
  const naVisita = new Set(daVisita);
  const mover = new Set(escolhidas);
  if (mover.size === 0) return "NENHUMA";
  for (const o of mover) if (!naVisita.has(o)) return "FORA_DA_VISITA";
  if (mover.size === naVisita.size) return "TODAS";
  return null;
}

export const MENSAGEM_DIVISAO: Record<ProblemaNaDivisao, string> = {
  NENHUMA: "Escolha ao menos uma ocorrência para a nova visita.",
  TODAS: "Cada visita precisa de ao menos uma ocorrência.",
  FORA_DA_VISITA: "Uma das ocorrências escolhidas não está mais nesta visita. Recarregue a página.",
};

/**
 * Visita não iniciada que ficou sem ocorrências ao ceder pendências para outra (RN-064), tratada como
 * no RN-065 (inferido): `A_AGENDAR` é excluída; `AGENDADA` é cancelada, com notificação (RN-102).
 */
export function destinoDaVisitaVazia(e: EstadoVisita): "EXCLUIR" | "CANCELAR" | null {
  if (e === "A_AGENDAR") return "EXCLUIR";
  if (e === "AGENDADA") return "CANCELAR";
  return null;
}
