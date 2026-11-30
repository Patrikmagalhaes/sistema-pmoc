import { z } from "zod";

/**
 * Corpo de `/api/sync/v1/*` (05 §6.4). Cada operação leva a chave de idempotência (DM-22), o
 * `base_row_version` (OF-03), a hora do aparelho (06 INT-20) e a agenda da visita como estava no
 * aparelho ao gravar (CF-01). Os dados de cada tipo são validados aqui; as regras de domínio, no
 * serviço.
 */

/** Limite de texto livre (observações) para proteger o banco e o PDF (implementação). */
export const TEXTO_MAX = 5000;

const texto = z.string().max(TEXTO_MAX, `Até ${TEXTO_MAX} caracteres.`);

const agenda = z.object({
  tecnicoId: z.uuid().nullable(),
  data: z.iso.date().nullable(),
  horario: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .nullable(),
});

const base = {
  chave: z.uuid(),
  visitaId: z.uuid(),
  baseRowVersion: z.number().int().positive().nullable(),
  agendaVista: agenda,
  horaAparelho: z.iso.datetime({ offset: true }),
};

export const operacaoSchema = z.discriminatedUnion("operacao", [
  z.object({ ...base, operacao: z.literal("visit.start"), dados: z.object({}).strict() }),
  z.object({
    ...base,
    operacao: z.literal("occurrence_record.upsert"),
    dados: z
      .object({
        id: z.uuid(),
        ocorrenciaId: z.uuid(),
        resultado: z.enum(["OK", "NOK"]).nullable(),
        valorMedido: z.number().nullable(),
        requerCorretiva: z.boolean(),
        observacao: texto.nullable(),
      })
      .strict(),
  }),
  z.object({
    ...base,
    operacao: z.literal("visit_equipment_note.upsert"),
    dados: z.object({ id: z.uuid(), equipamentoId: z.uuid(), observacao: texto }).strict(),
  }),
  z.object({
    ...base,
    operacao: z.literal("photo.delete"),
    dados: z.object({ fotoId: z.uuid() }).strict(),
  }),
]);

export type OperacaoRecebida = z.infer<typeof operacaoSchema>;

/** Operações por lote: o aparelho envia em ordem `seq` e repete o restante no próximo lote. */
export const OPERACOES_POR_LOTE = 100;

export const pushSchema = z.object({
  /** Itens na fila do aparelho antes deste envio (`device.pending_operations`). */
  pendentes: z.number().int().min(0),
  /** Hora do aparelho do item mais antigo da fila (`device.oldest_pending_at`). */
  maisAntigaEm: z.iso.datetime({ offset: true }).nullable(),
  operacoes: z.array(z.unknown()).max(OPERACOES_POR_LOTE),
});

export type PushInput = z.infer<typeof pushSchema>;

/** Cabeçalhos de toda chamada (05 §6.4). */
export const cabecalhosSchema = z.object({
  aparelhoId: z.uuid(),
  versao: z.string().min(1).max(40),
});
