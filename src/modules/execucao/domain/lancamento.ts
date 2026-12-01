/**
 * Lançamento manual e correção pelo painel do ADM (RF-29; FL-13; RN-090; TL-132). Regras puras: o
 * que o ADM pode fazer em cada estado da visita e a data de execução informada.
 */
import type { EstadoVisita } from "@/modules/visitas";

/**
 * `LANCAR`: visita não registrada (`A_AGENDAR`, `AGENDADA` ou `EM_ANDAMENTO`, FL-13 "lançar"); o ADM
 * preenche, salva rascunho e finaliza. `CORRIGIR`: visita `REGISTRADA` (FL-13 "corrigir"); o ADM altera
 * os registros já finalizados. `null`: visita `CANCELADA` não tem lançamento (E-13.1).
 */
export type ModoDoLancamento = "LANCAR" | "CORRIGIR";

export function modoDoLancamento(estado: EstadoVisita): ModoDoLancamento | null {
  if (estado === "CANCELADA") return null;
  return estado === "REGISTRADA" ? "CORRIGIR" : "LANCAR";
}

export type ProblemaNaDataDeExecucao = "INVALIDA" | "FUTURA";

/** Mensagens do campo "Data de execução" (E-13.4; a de data inválida é da UI). */
export const MENSAGEM_DATA_DE_EXECUCAO: Record<ProblemaNaDataDeExecucao, string> = {
  INVALIDA: "Informe a data de execução.",
  FUTURA: "Data de execução não pode ser futura.",
};

const DATA = /^(\d{4})-(\d{2})-(\d{2})$/;

/** E-13.4 (RN-031: data real): `YYYY-MM-DD` válida e não depois de hoje em São Paulo. */
export function problemaNaDataDeExecucao(
  data: string | null | undefined,
  hoje: string,
): ProblemaNaDataDeExecucao | null {
  const m = data ? DATA.exec(data) : null;
  if (!m || !data) return "INVALIDA";
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (d.toISOString().slice(0, 10) !== data) return "INVALIDA";
  return data > hoje ? "FUTURA" : null;
}
