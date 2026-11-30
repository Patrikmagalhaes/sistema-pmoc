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

/** Implementação: tamanho da legenda da foto. */
export const LEGENDA_MAX = 500;

/**
 * `POST photos/confirm` (05 §6.4): a foto já enviada ao armazenamento vira `stored_file` + `photo`.
 * É a operação `photo.create`, com chave e conflitos como as do `push`, mas por rota própria: o
 * arquivo precisa ter chegado antes.
 */
export const fotoSchema = z.object({
  ...base,
  operacao: z.literal("photo.create"),
  dados: z
    .object({
      id: z.uuid(),
      equipamentoId: z.uuid(),
      ocorrenciaId: z.uuid().nullable(),
      legenda: z.string().max(LEGENDA_MAX).nullable(),
      capturadaEm: z.iso.datetime({ offset: true }).nullable(),
      /** Devolvido por `photos/upload-url`. */
      comprovante: z.string().min(1).max(4000),
    })
    .strict(),
});

export type OperacaoRecebida = z.infer<typeof operacaoSchema> | z.infer<typeof fotoSchema>;

/** `POST photos/upload-url` (05 §6.4): URL de envio para uma foto já registrada no aparelho. */
export const prepararFotoSchema = z.object({
  visitaId: z.uuid(),
  fotoId: z.uuid(),
  equipamentoId: z.uuid(),
  tipo: z.string().min(1).max(100),
  tamanho: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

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
