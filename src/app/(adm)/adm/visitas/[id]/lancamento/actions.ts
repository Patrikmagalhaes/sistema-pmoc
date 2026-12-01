"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { FaltantesDaAtividade } from "@/lib/execucao";
import {
  confirmarFotoDoAdm,
  ErroExecucao,
  excluirFotoDoAdm,
  finalizarLancamento,
  prepararFotoDoAdm,
  salvarLancamento,
} from "@/modules/execucao";
import { sessionAction } from "@/server/action";
import { arquivosDeps } from "@/server/arquivos";
import { getDatabase } from "@/server/db";

/** Resultado das actions do TL-132: erro de regra com código estável, mensagem e campos (UF-02). */
export type Resultado<T = object> =
  | ({ ok: true } & T)
  | {
      ok: false;
      codigo: string;
      mensagem: string;
      campos?: Record<string, string>;
      /** E-13.2: o que falta para finalizar. */
      faltantes?: FaltantesDaAtividade[];
    };

async function executar<T extends object>(
  visitaId: string | null,
  fn: () => Promise<T>,
): Promise<Resultado<T>> {
  try {
    const r = await fn();
    if (visitaId) {
      revalidatePath(`/adm/visitas/${visitaId}`);
      revalidatePath("/adm");
    }
    return { ok: true, ...r };
  } catch (e) {
    if (e instanceof ErroExecucao) {
      return {
        ok: false,
        codigo: e.codigo,
        mensagem: e.message,
        campos: e.campos,
        faltantes: e.faltantes,
      };
    }
    throw e;
  }
}

/** A entrada é validada no serviço (schemas do módulo `execucao`); aqui só o formato geral. */
const entrada = z.record(z.string(), z.unknown());
const visitaDe = (x: Record<string, unknown>) =>
  typeof x.visitaId === "string" ? x.visitaId : null;

/** TL-132 "Salvar rascunho" e "Salvar correção" (FL-13; RN-084, RN-092). */
export const salvarLancamentoAction = sessionAction
  .inputSchema(entrada)
  .action(async ({ parsedInput, ctx }) =>
    executar(visitaDe(parsedInput), () =>
      salvarLancamento(ctx.req, parsedInput, { db: getDatabase() }),
    ),
  );

/** TL-132 "Finalizar visita" (FL-13 passos 4 e 5; RN-090). */
export const finalizarLancamentoAction = sessionAction
  .inputSchema(entrada)
  .action(async ({ parsedInput, ctx }) =>
    executar(visitaDe(parsedInput), () =>
      finalizarLancamento(ctx.req, parsedInput, { db: getDatabase() }),
    ),
  );

/** TL-132 "Adicionar foto": URL de envio direto (SEG-50; RN-185). */
export const prepararFotoAction = sessionAction
  .inputSchema(entrada)
  .action(async ({ parsedInput, ctx }) =>
    executar(null, () =>
      prepararFotoDoAdm(ctx.req, parsedInput, { db: getDatabase(), arquivos: arquivosDeps() }),
    ),
  );

/** Confirma a foto enviada (SEG-53): `stored_file` e `photo`. */
export const confirmarFotoAction = sessionAction
  .inputSchema(entrada)
  .action(async ({ parsedInput, ctx }) =>
    executar(visitaDe(parsedInput), () =>
      confirmarFotoDoAdm(ctx.req, parsedInput, { db: getDatabase(), arquivos: arquivosDeps() }),
    ),
  );

/** TL-132 "Excluir foto" (`photo` [L]; motivo opcional, UF-10). */
export const excluirFotoAction = sessionAction
  .inputSchema(entrada)
  .action(async ({ parsedInput, ctx }) =>
    executar(null, async () => {
      await excluirFotoDoAdm(ctx.req, parsedInput, { db: getDatabase() });
      return {};
    }),
  );
