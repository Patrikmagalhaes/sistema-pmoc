"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { abrirNotificacao, ErroNotificacoes, marcarTodasComoLidas } from "@/modules/notificacoes";
import { sessionAction } from "@/server/action";
import { getDatabase } from "@/server/db";

/** Resultado das actions da TL-010 (todos os perfis, sobre as próprias notificações). */
export type Resultado<T = object> =
  | ({ ok: true } & T)
  | { ok: false; codigo: string; mensagem: string };

async function executar<T extends object>(fn: () => Promise<T>): Promise<Resultado<T>> {
  try {
    const r = await fn();
    for (const a of ["/adm", "/tecnico", "/cliente"]) revalidatePath(`${a}/notificacoes`);
    return { ok: true, ...r };
  } catch (e) {
    if (e instanceof ErroNotificacoes) return { ok: false, codigo: e.codigo, mensagem: e.message };
    throw e;
  }
}

const deps = () => ({ db: getDatabase() });

/** TL-010 "Abrir notificação" (FL-19 passo 3; RN-107): marca lida e devolve a tela do recurso. */
export const abrirNotificacaoAction = sessionAction
  .inputSchema(z.object({ id: z.string() }))
  .action(async ({ parsedInput, ctx }) =>
    executar(() => abrirNotificacao(ctx.req, parsedInput.id, deps())),
  );

/** TL-010 "Marcar todas como lidas" (DFT-13; RN-107). */
export const marcarTodasComoLidasAction = sessionAction.action(async ({ ctx }) =>
  executar(() => marcarTodasComoLidas(ctx.req, deps())),
);
