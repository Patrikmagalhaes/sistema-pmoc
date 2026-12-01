import { z } from "zod";
import {
  ASSINATURA_BYTES_MAX,
  type ConteudoDoComprovante,
  NOME_DO_RESPONSAVEL,
} from "@/lib/comprovante";
import { LEGENDA_MAX, TEXTO_MAX } from "@/lib/execucao";

/**
 * Corpo de `/api/sync/v1/*` (05 §6.4). Cada operação leva a chave de idempotência (DM-22), o
 * `base_row_version` (OF-03), a hora do aparelho (06 INT-20) e a agenda da visita como estava no
 * aparelho ao gravar (CF-01). Os dados de cada tipo são validados aqui; as regras de domínio, no
 * serviço.
 */

/** Limites de texto (observações e legenda) ficam em `@/lib/execucao`, usados também no aparelho. */
export { LEGENDA_MAX, TEXTO_MAX };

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

const curto = z.string().max(200);

/**
 * TL-206 / 05 §6.9: o conteúdo exibido ao responsável, como o aparelho montou
 * (`montarConteudoDoComprovante`). Sem transformação: o `sha256` é conferido sobre ele.
 */
const conteudoSchema = z
  .object({
    formato: z.literal(1),
    visitaId: z.uuid(),
    inicio: z.iso.datetime({ offset: true }),
    fim: z.iso.datetime({ offset: true }),
    tecnico: curto,
    local: z.object({ codigo: curto, nome: curto, endereco: z.string().max(1000) }).strict(),
    equipamentos: z
      .array(
        z
          .object({
            tag: curto,
            tipo: curto,
            ambiente: curto,
            atividades: z
              .array(
                z
                  .object({
                    titulo: curto,
                    resultado: z.enum(["OK", "NOK"]),
                    requerCorretiva: z.boolean(),
                  })
                  .strict(),
              )
              .max(1000),
          })
          .strict(),
      )
      .max(1000),
    fotos: z.number().int().min(0),
  })
  .strict() satisfies z.ZodType<ConteudoDoComprovante>;

/** PNG em base64 de até `ASSINATURA_BYTES_MAX` bytes. */
const BASE64_MAX = Math.ceil(ASSINATURA_BYTES_MAX / 3) * 4;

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
  /** RN-189, AF-10: comprovante coletado no aparelho (TL-206); o PDF é gerado ao receber. */
  z.object({
    ...base,
    operacao: z.literal("visit_receipt.create"),
    dados: z
      .object({
        responsavel: z.string().trim().min(NOME_DO_RESPONSAVEL.min).max(NOME_DO_RESPONSAVEL.max),
        assinaturaPng: z.base64().max(BASE64_MAX),
        conteudo: conteudoSchema,
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
        termoVersao: z.number().int().positive(),
        assinadoEm: z.iso.datetime({ offset: true }),
      })
      .strict(),
  }),
]);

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

/** `POST finalize` (FL-11 passo 11; DFT-07: só com conexão, fora da fila). */
export const finalizarSchema = z.object({ visitaId: z.uuid() }).strict();

/** Cabeçalhos de toda chamada (05 §6.4). */
export const cabecalhosSchema = z.object({
  aparelhoId: z.uuid(),
  versao: z.string().min(1).max(40),
});

/** TL-100 "Marcar como resolvido" (03 §2.11 `sync_review_item`): observação opcional. */
export const resolverRevisaoSchema = z.object({
  id: z.uuid(),
  rowVersion: z.number().int().positive(),
  nota: texto.nullish(),
});

// ---------------------------------------------------------------- lançamento do ADM (TL-132)

/**
 * Um registro do TL-132 que o ADM mudou na tela. `rowVersion` é a versão que a tela leu (`null` =
 * ainda não havia registro): se o técnico enviou algo depois, a gravação é recusada (UF-07; DFT-08:
 * no mesmo item, o envio do técnico prevalece sobre o rascunho do ADM).
 */
const registroDoAdm = z
  .object({
    ocorrenciaId: z.uuid(),
    rowVersion: z.number().int().positive().nullable(),
    resultado: z.enum(["OK", "NOK"]).nullable(),
    valorMedido: z.number().nullable(),
    requerCorretiva: z.boolean(),
    observacao: texto.nullable(),
  })
  .strict();

/** Observação geral do equipamento na visita (`visit_equipment_note`), como o TL-203. */
const observacaoDoAdm = z
  .object({
    equipamentoId: z.uuid(),
    rowVersion: z.number().int().positive().nullable(),
    observacao: texto,
  })
  .strict();

/**
 * TL-132 "Salvar rascunho" (visita não registrada) e "Salvar correção" (visita `REGISTRADA`): só o
 * que mudou. Na correção, data de execução e técnico executor também podem mudar; o motivo é
 * opcional (UF-10) e vai para `audit_log.reason`.
 */
export const salvarLancamentoSchema = z
  .object({
    visitaId: z.uuid(),
    registros: z.array(registroDoAdm).max(2000),
    observacoes: z.array(observacaoDoAdm).max(1000),
    dataDeExecucao: z.string().max(10).nullish(),
    executorId: z.uuid().nullish(),
    motivo: texto.nullish(),
  })
  .strict();
export type SalvarLancamentoInput = z.infer<typeof salvarLancamentoSchema>;

/** TL-132 "Finalizar visita" (FL-13 passos 4 e 5): grava o que mudou e finaliza. */
export const finalizarLancamentoSchema = salvarLancamentoSchema
  .extend({ dataDeExecucao: z.string().max(10), executorId: z.uuid() })
  .strict();
export type FinalizarLancamentoInput = z.infer<typeof finalizarLancamentoSchema>;

/** TL-132 "Fotos": preparo do envio direto ao armazenamento (SEG-50), como o app (RN-185). */
export const prepararFotoDoAdmSchema = z
  .object({
    visitaId: z.uuid(),
    equipamentoId: z.uuid(),
    tipo: z.string().max(100),
    tamanho: z.number().int().positive(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();

/** Confirmação do envio: cria `stored_file` e `photo` (03 §2.8). */
export const confirmarFotoDoAdmSchema = z
  .object({
    visitaId: z.uuid(),
    equipamentoId: z.uuid(),
    comprovante: z.string().min(1).max(4000),
    legenda: z.string().max(LEGENDA_MAX).nullish(),
  })
  .strict();

/** Exclusão lógica da foto (`photo` [L]); motivo opcional (UF-10). */
export const excluirFotoDoAdmSchema = z
  .object({ fotoId: z.uuid(), motivo: texto.nullish() })
  .strict();

// ---------------------------------------------------------------- resolução de pendências (TL-134)

/**
 * TL-134 "Confirmar" (FL-15; RN-091): uma escolha por ocorrência, com a versão lida (UF-07; E-15.4).
 * O que cada escolha exige é conferido no serviço (`errosDaResolucao`, `@/lib/pendencias`).
 */
export const resolverPendenciasSchema = z
  .object({
    itens: z
      .array(
        z
          .object({
            ocorrenciaId: z.uuid(),
            rowVersion: z.number().int().positive(),
            acao: z.enum(["OK", "NOK", "DISPENSAR", "CANCELAR"]),
            dataDeExecucao: z.string().max(10).nullish(),
            valorMedido: z.number().nullish(),
            observacao: texto.nullish(),
          })
          .strict(),
      )
      .min(1)
      .max(200),
  })
  .strict();
