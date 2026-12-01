/**
 * Lançamento manual e correção pelo painel do ADM (RF-29; FL-13; RN-090; TL-132): o que o ADM pode
 * fazer em cada estado da visita. A regra da data de execução (E-13.4) fica em `@/lib/execucao`,
 * usada também na tela.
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
