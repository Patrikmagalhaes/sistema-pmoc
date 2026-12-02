"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assinarDocumento, ErroAssinatura } from "@/modules/assinaturas";
import { ErroFicha, gerarFichaAtualizada } from "@/modules/pmoc";
import { sessionAction } from "@/server/action";
import { assinaturasDeps } from "@/server/assinaturas";
import { fichaDeps } from "@/server/emissao";

/** Resultado da TL-307: erro de regra com código estável e mensagem (UF-02; E-17.x). */
export type Resultado<T = object> =
  | ({ ok: true } & T)
  | { ok: false; codigo: string; mensagem: string };

/** A entrada é validada no serviço (schema do módulo `assinaturas`); aqui só o formato geral. */
const entrada = z.record(z.string(), z.unknown());

/**
 * TL-307 "Confirmar assinatura" (FL-17 passo 5; RN-122 a RN-125). O IP vem da sessão e o user-agent
 * [A VALIDAR] do cabeçalho da requisição, nunca da tela (RN-125).
 */
export const assinarDocumentoAction = sessionAction
  .inputSchema(entrada)
  .action(
    async ({ parsedInput, ctx }): Promise<Resultado<{ nome: string; assinadoEm: string }>> => {
      try {
        const r = await assinarDocumento(
          ctx.req,
          parsedInput,
          { userAgent: ctx.headers.get("user-agent") },
          assinaturasDeps(),
        );
        revalidatePath("/cliente", "layout");
        return { ok: true, ...r };
      } catch (e) {
        if (e instanceof ErroAssinatura)
          return { ok: false, codigo: e.codigo, mensagem: e.message };
        throw e;
      }
    },
  );

/** TL-303 "Baixar ficha atualizada" (RF-16.2; RN-131; E-09.4). */
export const gerarFichaAction = sessionAction
  .inputSchema(z.object({ pmocId: z.string() }))
  .action(async ({ parsedInput, ctx }): Promise<Resultado<{ arquivoId: string }>> => {
    try {
      return {
        ok: true,
        ...(await gerarFichaAtualizada(ctx.req, parsedInput.pmocId, fichaDeps())),
      };
    } catch (e) {
      if (e instanceof ErroFicha) return { ok: false, codigo: e.codigo, mensagem: e.message };
      throw e;
    }
  });
