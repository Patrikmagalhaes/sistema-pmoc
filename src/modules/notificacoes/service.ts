import "server-only";
import { can } from "@/modules/autorizacao";
import type { RequestContext } from "@/server/context";
import type { Database } from "@/server/db";
import { destinoDaNotificacao } from "./domain/destino";
import * as repo from "./repo";

/**
 * Central de notificações (RF-19; FL-19; TL-010). Todo perfil logado recebe (`notificacao.receber`) e
 * só vê as próprias (`recipient_user_id`; RLS de `notification`, 05 §4.2). Nenhum canal externo
 * (E-19.2, CA-19.2).
 */

export interface NotificacoesDeps {
  db: Database;
}

export class ErroNotificacoes extends Error {
  constructor(
    readonly codigo: "SEM_PERMISSAO" | "NAO_ENCONTRADO",
    message: string,
  ) {
    super(message);
    this.name = "ErroNotificacoes";
  }
}

/** Usuário logado de perfil com notificações; devolve o id. `SISTEMA` não tem caixa. */
function exigirDestinatario(ctx: RequestContext): string {
  if (!ctx.userId || ctx.role === "SISTEMA" || !can(ctx, "notificacao.receber")) {
    throw new ErroNotificacoes("SEM_PERMISSAO", "Sem notificações para este acesso.");
  }
  return ctx.userId;
}

/** UL-01: 25 por página (decisão C2). */
export const NOTIFICACOES_POR_PAGINA = 25;

/** TL-010 lista, com o filtro "Não lidas" (UI) e o total de não lidas para o cabeçalho. */
export async function listarNotificacoes(
  ctx: RequestContext,
  f: { soNaoLidas?: boolean; pagina?: number | string | null },
  deps: NotificacoesDeps,
) {
  const usuarioId = exigirDestinatario(ctx);
  const pagina = Math.max(1, Math.trunc(Number(f.pagina) || 1));
  return deps.db.withTransaction(ctx, async (tx) => {
    const r = await repo.listar(tx, usuarioId, {
      soNaoLidas: f.soNaoLidas === true,
      pagina,
      porPagina: NOTIFICACOES_POR_PAGINA,
    });
    return {
      ...r,
      naoLidas: await repo.contarNaoLidas(tx, usuarioId),
      pagina,
      porPagina: NOTIFICACOES_POR_PAGINA,
    };
  });
}

/** RN-107: contador do sino (FL-19 passo 2; DFT-14). */
export async function contarNaoLidas(ctx: RequestContext, deps: NotificacoesDeps): Promise<number> {
  const usuarioId = exigirDestinatario(ctx);
  return deps.db.withTransaction(ctx, (tx) => repo.contarNaoLidas(tx, usuarioId));
}

/**
 * FL-19 passo 3 (RN-107): marca `LIDA` e devolve a tela do recurso (`null`: fica na lista). A de outro
 * usuário é como se não existisse (RN-162).
 */
export async function abrirNotificacao(
  ctx: RequestContext,
  id: string,
  deps: NotificacoesDeps,
): Promise<{ destino: string | null }> {
  const usuarioId = exigirDestinatario(ctx);
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    throw new ErroNotificacoes("NAO_ENCONTRADO", "Notificação não encontrada.");
  }
  const alvo = await deps.db.withTransaction(ctx, (tx) => repo.marcarLida(tx, usuarioId, id));
  if (!alvo) throw new ErroNotificacoes("NAO_ENCONTRADO", "Notificação não encontrada.");
  const perfil = ctx.role as "ADM" | "TECNICO" | "CLIENTE";
  return { destino: destinoDaNotificacao(perfil, alvo.entidade, alvo.entidadeId) };
}

/** TL-010 "Marcar todas como lidas" (DFT-13). */
export async function marcarTodasComoLidas(
  ctx: RequestContext,
  deps: NotificacoesDeps,
): Promise<{ marcadas: number }> {
  const usuarioId = exigirDestinatario(ctx);
  return { marcadas: await deps.db.withTransaction(ctx, (tx) => repo.marcarTodas(tx, usuarioId)) };
}
