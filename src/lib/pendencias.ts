/**
 * Resolução de pendências pelo ADM (RF-30; FL-15; RN-091; TL-134). Regras puras usadas no diálogo e
 * no servidor: o que cada escolha exige e quais ocorrências podem ir no mesmo lote. Sem banco.
 */
import { MENSAGEM_DATA_DE_EXECUCAO, problemaNaDataDeExecucao } from "./execucao";

/**
 * `OK` (esquecimento do técnico) e `NOK` gravam o registro com `source = 'RESOLUCAO_PENDENCIA'`;
 * `DISPENSAR` = `NOK` com observação obrigatória (decisão R2 2.2 a); `CANCELAR` = a ocorrência vira
 * `NAO_PREVISTA` com `unscheduled_reason = 'PENDENCIA_CANCELADA'` (AF-02), sem registro.
 */
export type AcaoDaPendencia = "OK" | "NOK" | "DISPENSAR" | "CANCELAR";

/** Rótulos do TL-134 (doc 04 §4.5). */
export const ROTULO_ACAO_DA_PENDENCIA: Record<AcaoDaPendencia, string> = {
  OK: "OK",
  NOK: "NOK – não efetuado",
  DISPENSAR: "Dispensar",
  CANCELAR: "Cancelar pendência",
};

export interface ResolucaoDaPendencia {
  acao: AcaoDaPendencia | null;
  /** `YYYY-MM-DD`; obrigatória em `OK` (RN-091). */
  dataDeExecucao: string | null;
  /** Obrigatório em `OK` de medição (E-15.2). */
  valorMedido: number | null;
  /** Obrigatória em `NOK` e `DISPENSAR` (CA-30.1); opcional em `CANCELAR` (vai ao `audit_log`). */
  observacao: string | null;
}

export type CampoDaResolucao = "acao" | "dataDeExecucao" | "valorMedido" | "observacao";

const temTexto = (s: string | null | undefined) => (s ?? "").trim() !== "";

/** `numeric(14,4)`: até 10 dígitos inteiros (como `problemaNoRascunho`). */
const LIMITE_DO_VALOR = 1e10;

/** RN-091, CA-30.1, E-15.1, E-15.2, E-13.4: mensagem por campo; vazio = pode gravar. */
export function errosDaResolucao(
  r: ResolucaoDaPendencia,
  natureza: "VERIFICACAO" | "MEDICAO",
  hoje: string,
): Partial<Record<CampoDaResolucao, string>> {
  const e: Partial<Record<CampoDaResolucao, string>> = {};
  if (r.acao === null) {
    e.acao = "Escolha o resultado.";
    return e;
  }
  if (r.acao === "OK") {
    const p = problemaNaDataDeExecucao(r.dataDeExecucao, hoje);
    if (p) e.dataDeExecucao = MENSAGEM_DATA_DE_EXECUCAO[p];
  }
  if (r.valorMedido !== null) {
    if (natureza !== "MEDICAO" || r.acao === "CANCELAR") {
      e.valorMedido = "Esta atividade não tem valor.";
    } else if (!Number.isFinite(r.valorMedido) || Math.abs(r.valorMedido) >= LIMITE_DO_VALOR) {
      e.valorMedido = "Valor inválido.";
    }
  } else if (r.acao === "OK" && natureza === "MEDICAO") {
    e.valorMedido = "Informe o valor medido."; // E-15.2
  }
  if ((r.acao === "NOK" || r.acao === "DISPENSAR") && !temTexto(r.observacao)) {
    e.observacao = "Informe a observação."; // CA-30.1
  }
  return e;
}

/** Onde a ocorrência pendente está: a visita ativa dela ou, sem visita, o PMOC e o mês previsto. */
export interface LugarDaPendencia {
  visitaId: string | null;
  pmocId: string;
  /** `reference_month` (`YYYY-MM-DD`). */
  mes: string;
}

/**
 * RN-091 / FL-15 passo 1 (lote [A VALIDAR]): só ocorrências da mesma visita; sem visita, do mesmo
 * PMOC e mês previsto. Interpretação de "mesma visita/mês" registrada em 04 §4.5 TL-134.
 */
export const chaveDoLote = (l: LugarDaPendencia) => l.visitaId ?? `${l.pmocId}:${l.mes}`;

export function mesmoLote(itens: readonly LugarDaPendencia[]): boolean {
  return itens.length > 0 && new Set(itens.map(chaveDoLote)).size === 1;
}

/** E-15.3 (UI): motivo do botão desabilitado. */
export const MENSAGEM_LOTE = "Selecione ocorrências da mesma visita ou do mesmo mês.";
