/**
 * Agenda da visita (RF-17, RF-18; FL-10; doc 02 §7.5). Regras puras: ações por estado (04 TL-131),
 * mudanças gravadas no histórico (RN-070), avisos da tela (RN-072, RN-116, E-10.8), "atrasada"
 * (RN-109) e os textos das notificações (RN-102, RN-103; texto da UI). Datas de negócio em
 * `YYYY-MM-DD`, horário em `HH:MM`.
 */
import type { EstadoVisita } from "./recalculo";

/** Ações da agenda (04 TL-131 "Ações por estado"). Lançamento manual e correção: Etapa 7. */
export interface AcoesDaVisita {
  agendar: boolean;
  remarcar: boolean;
  cancelar: boolean;
  dividir: boolean;
  incluirPendencias: boolean;
}

/** RN-070: só antes de a visita ser iniciada. RN-071 [A VALIDAR]: `EM_ANDAMENTO` não remarca. */
export const naoIniciadaNaAgenda = (e: EstadoVisita) => e === "A_AGENDAR" || e === "AGENDADA";

export function acoesDaVisita(e: EstadoVisita): AcoesDaVisita {
  const livre = naoIniciadaNaAgenda(e);
  return {
    agendar: e === "A_AGENDAR",
    remarcar: e === "AGENDADA",
    cancelar: livre,
    dividir: livre,
    incluirPendencias: livre,
  };
}

/** Enum `schedule_field` (03 §4). */
export type CampoDeAgenda = "DATA" | "HORARIO" | "TECNICO" | "ESTADO";

export interface MudancaDeAgenda {
  campo: CampoDeAgenda;
  de: string | null;
  para: string | null;
}

export interface AgendaDaVisita {
  estado: EstadoVisita;
  data: string | null;
  horario: string | null;
  tecnicoId: string | null;
}

/**
 * RN-070 e 03 `visit_schedule_change`: uma linha por campo que mudou, no formato da coluna (data ISO,
 * `HH:MM`, uuid do técnico, estado). Agendar grava também `ESTADO` (`A_AGENDAR` → `AGENDADA`).
 */
export function mudancasDeAgenda(
  atual: AgendaDaVisita,
  nova: { data: string; horario: string | null; tecnicoId: string },
): MudancaDeAgenda[] {
  const m: MudancaDeAgenda[] = [];
  if (atual.data !== nova.data) m.push({ campo: "DATA", de: atual.data, para: nova.data });
  if (atual.horario !== nova.horario) {
    m.push({ campo: "HORARIO", de: atual.horario, para: nova.horario });
  }
  if (atual.tecnicoId !== nova.tecnicoId) {
    m.push({ campo: "TECNICO", de: atual.tecnicoId, para: nova.tecnicoId });
  }
  if (atual.estado === "A_AGENDAR") m.push({ campo: "ESTADO", de: "A_AGENDAR", para: "AGENDADA" });
  return m;
}

/** `2026-11-01` (1º dia do mês de referência) e uma data → a data cai nesse mês? */
export const noMesDeReferencia = (data: string, referencia: string) =>
  data.slice(0, 7) === referencia.slice(0, 7);

/** `2026-11-01` → `11/2026`. */
export const mesDeReferencia = (referencia: string) =>
  `${referencia.slice(5, 7)}/${referencia.slice(0, 4)}`;

/** `2026-11-25` → `25/11/2026`. */
export const dataBr = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

export interface AvisosDeAgenda {
  /** RN-072 / RN-116: permitido, com aviso; a visita continua cobrindo o mês de referência. */
  foraDoMes: string | null;
  /** E-10.8 [A VALIDAR]: permitido, com aviso. */
  noPassado: string | null;
}

export function avisosDeAgenda(data: string, referencia: string, hoje: string): AvisosDeAgenda {
  const mes = mesDeReferencia(referencia);
  return {
    foraDoMes: noMesDeReferencia(data, referencia)
      ? null
      : `Data fora do mês de referência (${mes}). A visita continua cobrindo ${mes}.`,
    noPassado: data < hoje ? "Data no passado." : null,
  };
}

/**
 * RN-109: `AGENDADA` com data < hoje, ou `EM_ANDAMENTO` iniciada antes de hoje, aparece como atrasada.
 * O estado não muda sozinho. `inicio` = dia do início em São Paulo.
 */
export function visitaAtrasada(
  estado: EstadoVisita,
  data: string | null,
  inicio: string | null,
  hoje: string,
): boolean {
  const referencia =
    estado === "AGENDADA" ? data : estado === "EM_ANDAMENTO" ? (inicio ?? data) : null;
  return referencia !== null && referencia < hoje;
}

/** `HH:MM` 24 h. */
export const HORARIO = /^([01]\d|2[0-3]):[0-5]\d$/;

const quando = (data: string | null, horario: string | null) =>
  data ? `${dataBr(data)}${horario ? ` às ${horario}` : ""}` : "sem data";

export interface TextoDeNotificacao {
  titulo: string;
  corpo: string;
}

/** RN-102: agendada. */
export const textoAgendada = (local: string, data: string, horario: string | null) => ({
  titulo: "Visita agendada",
  corpo: `Visita em ${local} agendada para ${quando(data, horario)}.`,
});

/** RN-102 e CA-19.1: remarcada, com a data antiga e a nova. */
export const textoRemarcada = (
  local: string,
  antes: { data: string | null; horario: string | null },
  depois: { data: string; horario: string | null },
) => ({
  titulo: "Visita remarcada",
  corpo: `A visita em ${local} passou de ${quando(antes.data, antes.horario)} para ${quando(depois.data, depois.horario)}.`,
});

/** RN-103: técnico trocado (o anterior, o novo e o cliente recebem o mesmo texto). */
export const textoTecnicoTrocado = (
  local: string,
  data: string,
  horario: string | null,
  anterior: string,
  novo: string,
) => ({
  titulo: "Técnico trocado",
  corpo: `A visita em ${local} de ${quando(data, horario)} passou de ${anterior} para ${novo}.`,
});

/** RN-102: cancelada. Sem data (visita `A_AGENDAR`), cita o mês de referência. */
export const textoCancelada = (local: string, data: string | null, referencia: string) => ({
  titulo: "Visita cancelada",
  corpo: data
    ? `A visita em ${local} marcada para ${dataBr(data)} foi cancelada.`
    : `A visita em ${local} do mês ${mesDeReferencia(referencia)} foi cancelada.`,
});
