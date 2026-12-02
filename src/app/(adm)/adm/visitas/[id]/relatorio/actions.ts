"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  criarNovaVersaoDoRelatorio,
  ErroRelatorio,
  enviarRelatorio,
  gerarTextoComIa,
  previsualizarPdf,
  registrarObservacaoDoRelatorio,
  retirarDeAssinatura,
  salvarTexto,
} from "@/modules/relatorios";
import { sessionAction } from "@/server/action";
import { relatorioDeps } from "@/server/relatorio";

/** Resultado das actions do TL-133: erro de regra com código estável e mensagem (UF-02). */
export type Resultado<T = object> =
  | ({ ok: true } & T)
  | { ok: false; codigo: string; mensagem: string };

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
    if (e instanceof ErroRelatorio) return { ok: false, codigo: e.codigo, mensagem: e.message };
    throw e;
  }
}

/** A entrada é validada no serviço (schemas do módulo `relatorios`); aqui só o formato geral. */
const entrada = z.record(z.string(), z.unknown());
const visitaDe = (x: Record<string, unknown>) =>
  typeof x.visitaId === "string" ? x.visitaId : null;
/** O canal do painel é fixo: o navegador não escolhe (TL-133 é só do ADM). */
const doPainel = (x: Record<string, unknown>) => ({ ...x, canal: "PAINEL" });

/** TL-133 "Gerar com IA" (FL-12 passos 1–3; RN-128; SEG-65). */
export const gerarTextoAction = sessionAction
  .inputSchema(entrada)
  .action(async ({ parsedInput, ctx }) =>
    executar(visitaDe(parsedInput), () =>
      gerarTextoComIa(ctx.req, doPainel(parsedInput), relatorioDeps()),
    ),
  );

/** TL-133 "Salvar texto" (FL-12 passo 4). */
export const salvarTextoAction = sessionAction
  .inputSchema(entrada)
  .action(async ({ parsedInput, ctx }) =>
    executar(null, () => salvarTexto(ctx.req, doPainel(parsedInput), relatorioDeps())),
  );

/** TL-133 "Pré-visualizar PDF" (DFT-09): o PDF em base64, sem gravar nada. */
export const previaAction = sessionAction
  .inputSchema(entrada)
  .action(async ({ parsedInput, ctx }) =>
    executar(null, async () => {
      const pdf = await previsualizarPdf(ctx.req, doPainel(parsedInput), relatorioDeps());
      return { pdf: pdf.toString("base64") };
    }),
  );

/** TL-133 "Enviar para assinatura do cliente" (FL-12 passo 7; RN-127, RF-29.2). */
export const enviarRelatorioAction = sessionAction
  .inputSchema(entrada)
  .action(async ({ parsedInput, ctx }) =>
    executar(visitaDe(parsedInput), () =>
      enviarRelatorio(ctx.req, doPainel(parsedInput), relatorioDeps()),
    ),
  );

/** TL-133 "Retirar de assinatura" (FL-14; RN-129; motivo opcional, UF-10). */
export const retirarAction = sessionAction
  .inputSchema(entrada)
  .action(async ({ parsedInput, ctx }) =>
    executar(visitaDe(parsedInput), () =>
      retirarDeAssinatura(ctx.req, parsedInput, relatorioDeps()),
    ),
  );

/** TL-133 "Registrar observação" (FL-14; RN-133). */
export const registrarObservacaoAction = sessionAction
  .inputSchema(entrada)
  .action(async ({ parsedInput, ctx }) =>
    executar(visitaDe(parsedInput), () =>
      registrarObservacaoDoRelatorio(ctx.req, parsedInput, relatorioDeps()),
    ),
  );

/** TL-133 "Criar nova versão para correção" (FL-14; RN-130). */
export const criarNovaVersaoAction = sessionAction
  .inputSchema(entrada)
  .action(async ({ parsedInput, ctx }) =>
    executar(visitaDe(parsedInput), () =>
      criarNovaVersaoDoRelatorio(ctx.req, parsedInput, relatorioDeps()),
    ),
  );
