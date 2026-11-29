"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  agendarVisita,
  cancelarVisita,
  criarVisitaAvulsa,
  dividirVisita,
  ErroVisitas,
  incluirPendencias,
} from "@/modules/visitas";
import { sessionAction } from "@/server/action";
import { getDatabase } from "@/server/db";

/** Resultado das actions de TL-130/TL-131: erro de regra com código estável e mensagem da tela. */
export type Resultado<T = object> =
  | ({ ok: true } & T)
  | { ok: false; codigo: string; mensagem: string; campos?: Record<string, string> };

async function executar<T extends object>(fn: () => Promise<T>): Promise<Resultado<T>> {
  try {
    const r = await fn();
    revalidatePath("/adm/agenda");
    revalidatePath("/adm/visitas");
    return { ok: true, ...r };
  } catch (e) {
    if (e instanceof ErroVisitas) {
      const campos = e.campo ? { [e.campo]: e.message } : undefined;
      return { ok: false, codigo: e.codigo, mensagem: e.message, campos };
    }
    if (e instanceof z.ZodError) {
      // UF-02: erro de validação do servidor vai para o campo.
      const campos = Object.fromEntries(e.issues.map((i) => [i.path.join("."), i.message]));
      return { ok: false, codigo: "VALIDACAO", mensagem: "Confira os campos.", campos };
    }
    throw e;
  }
}

const deps = () => ({ db: getDatabase() });
const comVersao = { id: z.uuid(), rowVersion: z.number().int() };

/** TL-130 atalho "Agendar" e TL-131 "Agendar" / "Remarcar" / "Trocar técnico" (FL-10). */
export const agendarVisitaAction = sessionAction
  .inputSchema(
    z.object({
      ...comVersao,
      data: z.string(),
      horario: z.string().nullish(),
      tecnicoId: z.string(),
      motivo: z.string().nullish(),
    }),
  )
  .action(async ({ parsedInput, ctx }) =>
    executar(async () => {
      const r = await agendarVisita(ctx.req, parsedInput, deps());
      return { mudou: r.mudou };
    }),
  );

/** TL-131 "Cancelar visita" (FL-10; RN-070, RN-075). */
export const cancelarVisitaAction = sessionAction
  .inputSchema(z.object({ ...comVersao, motivo: z.string().nullish() }))
  .action(async ({ parsedInput, ctx }) =>
    executar(async () => {
      await cancelarVisita(ctx.req, parsedInput, deps());
      return {};
    }),
  );

const ocorrencias = z.array(z.string()).max(5000);

/** TL-131 "Dividir visita" (FL-10; RN-062): devolve a visita nova. */
export const dividirVisitaAction = sessionAction
  .inputSchema(z.object({ ...comVersao, ocorrencias }))
  .action(async ({ parsedInput, ctx }) =>
    executar(() => dividirVisita(ctx.req, parsedInput, deps())),
  );

/** TL-131 "Incluir pendências" (FL-10; RN-064). */
export const incluirPendenciasAction = sessionAction
  .inputSchema(z.object({ ...comVersao, ocorrencias }))
  .action(async ({ parsedInput, ctx }) =>
    executar(() => incluirPendencias(ctx.req, parsedInput, deps())),
  );

/** TL-130 "Nova visita avulsa" (FL-10; RN-063): devolve a visita criada. */
export const criarVisitaAvulsaAction = sessionAction
  .inputSchema(z.object({ localId: z.string(), indice: z.number().int(), ocorrencias }))
  .action(async ({ parsedInput, ctx }) =>
    executar(() => criarVisitaAvulsa(ctx.req, parsedInput, deps())),
  );
