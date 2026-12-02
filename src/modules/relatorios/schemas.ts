import { z } from "zod";

/** Entradas do relatório da visita (TL-133 pelo painel; TL-205 pelo app). Validadas no serviço. */

/** Canal: `PAINEL` (TL-133, só ADM) ou `APP` (TL-205, só o técnico que finalizou, RN-167). */
export const canalSchema = z.enum(["PAINEL", "APP"]);

/** Texto do editor. Limite de implementação, folgado para um relatório (o banco não limita). */
export const TEXTO_MAX = 50_000;

const visita = z.uuid();
const rowVersion = z.number().int().positive();

export const obterRelatorioSchema = z.object({ canal: canalSchema, visitaId: visita });

export const gerarTextoSchema = z.object({
  canal: canalSchema,
  visitaId: visita,
  rowVersion,
});

export const salvarTextoSchema = z.object({
  canal: canalSchema,
  visitaId: visita,
  rowVersion,
  texto: z.string().max(TEXTO_MAX),
});

export const previaSchema = z.object({
  canal: canalSchema,
  visitaId: visita,
  texto: z.string().max(TEXTO_MAX),
});

export const enviarRelatorioSchema = z.object({
  canal: canalSchema,
  visitaId: visita,
  rowVersion,
  texto: z.string().max(TEXTO_MAX),
});

export const retirarSchema = z.object({
  visitaId: visita,
  rowVersion,
  motivo: z.string().max(500).nullish(),
});

export const observacaoSchema = z.object({
  visitaId: visita,
  nota: z.string().max(2000),
});

export const novaVersaoSchema = z.object({ visitaId: visita, rowVersion });
