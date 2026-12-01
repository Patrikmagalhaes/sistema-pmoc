/**
 * Painel de pendências (TL-100; RF-28; FL-20). Tipos comuns aos módulos que entregam um grupo cada um
 * (MOD-02: o painel junta os grupos pelo `index.ts` de cada módulo).
 */

/** RN-117: cliente, local, técnico e período. `null` = sem filtro. Datas `YYYY-MM-DD`. */
export interface FiltrosDoPainel {
  clienteId: string | null;
  localId: string | null;
  tecnicoId: string | null;
  de: string | null;
  ate: string | null;
}

export const SEM_FILTRO: FiltrosDoPainel = {
  clienteId: null,
  localId: null,
  tecnicoId: null,
  de: null,
  ate: null,
};

/** Linhas mostradas por grupo; o total aparece no título do grupo (UI). */
export const LINHAS_POR_GRUPO = 20;

export interface GrupoDoPainel<T> {
  total: number;
  linhas: T[];
}

/**
 * RN-115: destaque da visita a agendar quando o mês de referência é o corrente ou um anterior
 * (destaque [A VALIDAR]). `referencia` e `hoje` em `YYYY-MM-DD`.
 */
export const destacarAAgendar = (referencia: string, hoje: string) =>
  referencia.slice(0, 7) <= hoje.slice(0, 7);

/**
 * TL-100 "Sincronização para revisar": motivo (03 §4 `sync_review_reason`; 02 §11.2) e operação
 * (05 §6.4) como o ADM lê (UI).
 */
export const ROTULO_MOTIVO_DE_REVISAO: Record<string, string> = {
  AGENDA_ALTERADA_PELO_ADM: "Agenda alterada pelo escritório (CF-01)",
  VISITA_JA_REGISTRADA: "Visita já registrada pelo escritório (CF-03)",
  VISITA_REATRIBUIDA: "Visita passou para outro técnico (CF-05)",
  EQUIPAMENTO_INATIVADO: "Equipamento inativado (CF-06)",
  OCORRENCIA_FORA_DO_PLANO: "Atividade saiu do plano (CF-06)",
  VISITA_CANCELADA: "Visita cancelada (CF-08)",
  OCORRENCIA_JA_RESOLVIDA: "Pendência já resolvida pelo escritório (CF-09)",
};

export const ROTULO_OPERACAO_DE_SYNC: Record<string, string> = {
  "visit.start": "Início da visita",
  "occurrence_record.upsert": "Registro de atividade",
  "visit_equipment_note.upsert": "Observação do equipamento",
  "photo.create": "Foto",
  "photo.delete": "Exclusão de foto",
  "visit_receipt.create": "Comprovante",
};
