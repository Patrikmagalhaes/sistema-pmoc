"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ErroExecucao, resolverRevisaoDaSincronizacao } from "@/modules/execucao";
import { sessionAction } from "@/server/action";
import { getDatabase } from "@/server/db";

/** Resultado das actions do TL-100: erro de regra com código estável e mensagem da tela. */
export type Resultado = { ok: true } | { ok: false; codigo: string; mensagem: string };

/** TL-100 "Sincronização para revisar" → "Marcar como resolvido" (03 §2.11; AF-03). */
export const resolverRevisaoAction = sessionAction
  .inputSchema(z.object({ id: z.uuid(), rowVersion: z.number().int(), nota: z.string().nullish() }))
  .action(async ({ parsedInput, ctx }): Promise<Resultado> => {
    try {
      await resolverRevisaoDaSincronizacao(ctx.req, parsedInput, { db: getDatabase() });
      revalidatePath("/adm");
      return { ok: true };
    } catch (e) {
      if (e instanceof ErroExecucao) return { ok: false, codigo: e.codigo, mensagem: e.message };
      throw e;
    }
  });
