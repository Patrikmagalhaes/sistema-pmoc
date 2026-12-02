import {
  AlertTriangle,
  Archive,
  Ban,
  CalendarCheck,
  CalendarClock,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  CloudCheck,
  CloudOff,
  FileCheck,
  FileClock,
  FilePen,
  HardDrive,
  Loader2,
  type LucideIcon,
  Minus,
  Play,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  X,
} from "lucide-react";

/**
 * Tabela central de estados (doc 08 §2.3). Rótulos do doc 04 §1.5; o chamador nunca passa cor.
 * Só os enums que as telas atuais exibem; os demais (relatório) entram com as telas deles, nesta
 * mesma tabela.
 */
export type TomEstado = "neutral" | "info" | "success" | "warning" | "danger" | "brand";
export type EntradaEstado = { rotulo: string; tom: TomEstado; icone: LucideIcon };

export const ESTADOS = {
  situacao: {
    ATIVO: { rotulo: "Ativo", tom: "success", icone: CheckCircle2 },
    INATIVO: { rotulo: "Inativo", tom: "neutral", icone: Ban },
  },
  contrato: {
    A_INICIAR: { rotulo: "A iniciar", tom: "info", icone: CalendarClock },
    VIGENTE: { rotulo: "Vigente", tom: "success", icone: CheckCircle2 },
    ENCERRADO: { rotulo: "Encerrado", tom: "neutral", icone: Archive },
    CANCELADO: { rotulo: "Cancelado", tom: "neutral", icone: Ban },
  },
  pmoc: {
    RASCUNHO: { rotulo: "Rascunho", tom: "neutral", icone: FilePen },
    EMITIDO: { rotulo: "Aguardando assinatura do cliente", tom: "warning", icone: FileClock },
    ASSINADO_CLIENTE: { rotulo: "Assinado", tom: "success", icone: FileCheck },
    HISTORICO: { rotulo: "Histórico", tom: "neutral", icone: Archive },
  },
  versaoPmoc: {
    AGUARDANDO_ASSINATURA: { rotulo: "Aguardando assinatura", tom: "warning", icone: FileClock },
    ASSINADO_CLIENTE: { rotulo: "Assinado", tom: "success", icone: FileCheck },
    SUBSTITUIDA: { rotulo: "Substituída", tom: "neutral", icone: Archive },
  },
  /** `report_status` (04 §1.5), do relatório e da versão (TL-133, TL-205). */
  relatorio: {
    RASCUNHO: { rotulo: "Rascunho", tom: "neutral", icone: FilePen },
    AGUARDANDO_ASSINATURA: { rotulo: "Aguardando assinatura", tom: "warning", icone: FileClock },
    ASSINADO_CLIENTE: { rotulo: "Assinado", tom: "success", icone: FileCheck },
  },
  visita: {
    A_AGENDAR: { rotulo: "A agendar", tom: "neutral", icone: CalendarClock },
    AGENDADA: { rotulo: "Agendada", tom: "info", icone: CalendarCheck },
    EM_ANDAMENTO: { rotulo: "Em andamento", tom: "brand", icone: Play },
    REGISTRADA: { rotulo: "Registrada", tom: "success", icone: CheckCircle2 },
    CANCELADA: { rotulo: "Cancelada", tom: "neutral", icone: Ban },
  },
  /** Derivado (RN-109): etiqueta adicional, não substitui o estado. */
  visitaAtrasada: {
    ATRASADA: { rotulo: "Atrasada", tom: "danger", icone: AlertTriangle },
  },
  ocorrencia: {
    NAO_PREVISTA: { rotulo: "Ø", tom: "neutral", icone: Minus },
    PREVISTA: { rotulo: "Prevista", tom: "neutral", icone: Circle },
    PENDENTE: { rotulo: "Pendente", tom: "warning", icone: Clock },
    OK: { rotulo: "OK", tom: "success", icone: Check },
    NOK: { rotulo: "NOK", tom: "danger", icone: X },
  },
  /** Sincronização do PWA (PW-03). `ENVIANDO` gira o ícone. */
  envio: {
    SALVO_NO_APARELHO: { rotulo: "Salvo no aparelho", tom: "neutral", icone: HardDrive },
    ENVIANDO: { rotulo: "Enviando…", tom: "info", icone: Loader2 },
    ENVIADO: { rotulo: "Enviado", tom: "success", icone: CloudCheck },
    NAO_ENVIADO: {
      rotulo: "Não enviado – nova tentativa automática",
      tom: "warning",
      icone: CloudOff,
    },
  },
  /** TL-140 (03 `data_subject_request_status`); rótulos (UI). */
  pedidoTitular: {
    ABERTO: { rotulo: "Aberto", tom: "info", icone: Clock },
    CONCLUIDO: { rotulo: "Concluído", tom: "success", icone: CheckCircle2 },
    RECUSADO: { rotulo: "Recusado", tom: "neutral", icone: X },
  },
  certificado: {
    VALIDO: { rotulo: "Válido", tom: "success", icone: ShieldCheck },
    A_VENCER: { rotulo: "Vence em {n} dias", tom: "warning", icone: ShieldAlert },
    VENCIDO: { rotulo: "Vencido", tom: "danger", icone: ShieldX },
  },
} as const satisfies Record<string, Record<string, EntradaEstado>>;

export type TipoEstado = keyof typeof ESTADOS;

export const CLASSE_TOM: Record<TomEstado, string> = {
  neutral: "border-border bg-surface-muted text-text-label",
  info: "border-info-border bg-info-bg text-info-text",
  success: "border-success-border bg-success-bg text-success-text",
  warning: "border-warning-border bg-warning-bg text-warning-text",
  danger: "border-danger-border bg-danger-bg text-danger-text",
  brand: "border-action-border bg-action-strong-bg text-action-strong-text",
};
