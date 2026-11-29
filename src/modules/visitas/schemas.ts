import { z } from "zod";
import { HORARIO } from "./domain/agenda";

const id = z.uuid();
const versao = z.number().int().min(1);
const opcional = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v ? v : null));

/** Data válida no calendário, `YYYY-MM-DD` (rejeita 2026-02-30). */
function dataValida(d: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const [a, m, dia] = d.split("-").map(Number) as [number, number, number];
  const x = new Date(Date.UTC(a, m - 1, dia));
  return x.getUTCFullYear() === a && x.getUTCMonth() === m - 1 && x.getUTCDate() === dia;
}

/** FL-10 agendar / remarcar / trocar técnico (04 TL-131 diálogo; E-10.1). */
export const agendarSchema = z.object({
  id,
  rowVersion: versao,
  data: z
    .string({ error: "Informe a data." })
    .trim()
    .min(1, "Informe a data.")
    .refine(dataValida, "Data inválida."),
  horario: z
    .string()
    .trim()
    .nullish()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || HORARIO.test(v), "Horário inválido (use HH:MM)."),
  tecnicoId: z.uuid({ error: "Escolha o técnico." }),
  motivo: opcional,
});
export type AgendarInput = z.input<typeof agendarSchema>;

/** FL-10 cancelar: motivo opcional (RN-070, decisão R2 2.5). */
export const cancelarSchema = z.object({ id, rowVersion: versao, motivo: opcional });
export type CancelarVisitaInput = z.input<typeof cancelarSchema>;

const ocorrencias = z.array(z.uuid()).max(5000);

/** FL-10 dividir: as ocorrências escolhidas vão para a visita nova (RN-062). */
export const dividirSchema = z.object({ id, rowVersion: versao, ocorrencias });
export type DividirVisitaInput = z.input<typeof dividirSchema>;

/** FL-10 incluir pendências (RN-064). */
export const incluirPendenciasSchema = z.object({ id, rowVersion: versao, ocorrencias });
export type IncluirPendenciasInput = z.input<typeof incluirPendenciasSchema>;

/** FL-10 visita avulsa (RN-063): local, mês de referência (índice do contrato) e ocorrências. */
export const avulsaSchema = z.object({
  localId: z.uuid({ error: "Escolha o local." }),
  indice: z.number({ error: "Escolha o mês de referência." }).int().min(1),
  ocorrencias,
});
export type CriarVisitaAvulsaInput = z.input<typeof avulsaSchema>;
