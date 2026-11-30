/**
 * Conflitos da sincronização do PWA (02 §11.2, CF-01 a CF-09; 05 §6.5). Função pura: recebe a
 * operação que chegou do aparelho e o estado atual no servidor, e decide se aplica, se marca para
 * conferência do ADM (`sync_review_item` com `applied = true`) ou se guarda sem aplicar
 * (`applied = false`, HTTP 409). Nada é descartado em silêncio.
 *
 * Interpretações de implementação (Etapa 6), registradas em 05 §6.5:
 * - CF-01 é detectada comparando a agenda que o aparelho tinha ao gravar a operação
 *   (`agendaVista`: técnico, data, horário) com a atual; troca de técnico é CF-01 + CF-05.
 * - CF-05: "registros" = registro de ocorrência e observação do equipamento, aceitos só se ainda
 *   não existem no servidor; foto nova só acrescenta e é aceita; iniciar, excluir foto e
 *   comprovante da visita de outro técnico não são aplicados.
 * - CF-07 não passa por aqui: técnico inativo não tem sessão (RN-141).
 * - Um só motivo por operação (`sync_review_item.idempotency_key` é UNIQUE), nesta ordem:
 *   fora do plano, equipamento inativado, agenda alterada.
 */
import type { EstadoOcorrencia } from "@/modules/cronograma";
import type { EstadoVisita } from "@/modules/visitas";

/** Nome da operação gravado em `idempotency_key.operation` e `sync_review_item.operation`. */
export type OperacaoDeSync =
  | "visit.start"
  | "occurrence_record.upsert"
  | "visit_equipment_note.upsert"
  | "photo.create"
  | "photo.delete"
  | "visit_receipt.create";

/** Enum `sync_review_reason` (03 §4). */
export type MotivoDeRevisao =
  | "AGENDA_ALTERADA_PELO_ADM"
  | "VISITA_JA_REGISTRADA"
  | "VISITA_REATRIBUIDA"
  | "EQUIPAMENTO_INATIVADO"
  | "OCORRENCIA_FORA_DO_PLANO"
  | "VISITA_CANCELADA"
  | "OCORRENCIA_JA_RESOLVIDA";

export type MotivoAplicado = Extract<
  MotivoDeRevisao,
  "AGENDA_ALTERADA_PELO_ADM" | "EQUIPAMENTO_INATIVADO" | "OCORRENCIA_FORA_DO_PLANO"
>;
export type MotivoNaoAplicado = Exclude<MotivoDeRevisao, MotivoAplicado>;

export interface AgendaDaVisita {
  tecnicoId: string | null;
  /** `YYYY-MM-DD`. */
  data: string | null;
  /** `HH:MM`. */
  horario: string | null;
}

export interface EntradaDoConflito {
  operacao: OperacaoDeSync;
  /** Técnico que enviou (sessão). */
  usuarioId: string;
  /** Agenda da visita como estava no aparelho quando a operação foi gravada. */
  agendaVista: AgendaDaVisita;
  visita: AgendaDaVisita & { estado: EstadoVisita };
  /** Equipamento da operação ativo? Irrelevante para `visit.start` e `visit_receipt.create`. */
  equipamentoAtivo: boolean;
  /** Só para `occurrence_record.upsert`. */
  ocorrencia?: {
    /** Vínculo ativo em `visit_occurrence` com esta visita. */
    naVisita: boolean;
    estado: EstadoOcorrencia;
    /** Registro já existente no servidor (de qualquer canal). */
    registro: { finalizado: boolean } | null;
  };
  /** Só para `visit_equipment_note.upsert`: já há observação do equipamento na visita. */
  observacaoExiste: boolean;
}

export type Decisao =
  | { tipo: "APLICAR"; revisao: MotivoAplicado | null }
  /** Guardar em `sync_review_item` com `applied = false` e responder 409. */
  | { tipo: "NAO_APLICAR"; motivo: MotivoNaoAplicado }
  /** Já aplicado por outro aparelho do mesmo técnico (CF-04): responde `ok` sem efeito. */
  | { tipo: "JA_FEITO" }
  /** Erro definitivo (422): para a fila da visita no aparelho (05 §6.4). */
  | { tipo: "ERRO"; codigo: "VISITA_NAO_INICIADA" };

const mesmaAgenda = (a: AgendaDaVisita, b: AgendaDaVisita) =>
  a.tecnicoId === b.tecnicoId && a.data === b.data && a.horario === b.horario;

/** Operações que gravam algo de um equipamento (CF-06, equipamento inativado). */
const DO_EQUIPAMENTO: ReadonlySet<OperacaoDeSync> = new Set([
  "occurrence_record.upsert",
  "visit_equipment_note.upsert",
  "photo.create",
]);

export function resolverConflito(e: EntradaDoConflito): Decisao {
  const { operacao: op, visita } = e;

  // CF-03 (e CF-05 "senão, CF-03") e CF-08: visita encerrada pelo escritório.
  if (visita.estado === "REGISTRADA")
    return { tipo: "NAO_APLICAR", motivo: "VISITA_JA_REGISTRADA" };
  if (visita.estado === "CANCELADA") return { tipo: "NAO_APLICAR", motivo: "VISITA_CANCELADA" };

  const reatribuida = visita.tecnicoId !== e.usuarioId;

  if (op === "visit.start") {
    if (reatribuida) return { tipo: "NAO_APLICAR", motivo: "VISITA_REATRIBUIDA" };
    if (visita.estado === "EM_ANDAMENTO") return { tipo: "JA_FEITO" };
  } else if (reatribuida) {
    // CF-05: só o que não sobrescreve nada do novo técnico.
    const aceita =
      op === "photo.create" ||
      (op === "occurrence_record.upsert" && e.ocorrencia?.registro == null) ||
      (op === "visit_equipment_note.upsert" && !e.observacaoExiste);
    if (!aceita) return { tipo: "NAO_APLICAR", motivo: "VISITA_REATRIBUIDA" };
  } else if (visita.estado !== "EM_ANDAMENTO") {
    return { tipo: "ERRO", codigo: "VISITA_NAO_INICIADA" }; // RN-164
  }

  if (op === "occurrence_record.upsert" && e.ocorrencia) {
    const o = e.ocorrencia;
    // CF-09: resolvida pelo ADM (RN-091); OK/NOK não voltam (RN-149).
    if (o.registro?.finalizado || o.estado === "OK" || o.estado === "NOK") {
      return { tipo: "NAO_APLICAR", motivo: "OCORRENCIA_JA_RESOLVIDA" };
    }
    if (!o.naVisita || o.estado === "NAO_PREVISTA") {
      return { tipo: "APLICAR", revisao: "OCORRENCIA_FORA_DO_PLANO" }; // CF-06
    }
  }
  if (DO_EQUIPAMENTO.has(op) && !e.equipamentoAtivo) {
    return { tipo: "APLICAR", revisao: "EQUIPAMENTO_INATIVADO" }; // CF-06
  }
  // CF-01 (inclui a troca de técnico aceita pela CF-05). CF-02 e CF-04: vale o que chegou por último.
  return {
    tipo: "APLICAR",
    revisao: mesmaAgenda(e.agendaVista, visita) ? null : "AGENDA_ALTERADA_PELO_ADM",
  };
}
