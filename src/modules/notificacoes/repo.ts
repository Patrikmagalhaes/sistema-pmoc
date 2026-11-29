import "server-only";
import { sql } from "drizzle-orm";
import type { Tx } from "@/server/db";

/**
 * MOD-03: único arquivo do módulo `notificacoes` que fala com o banco. Sempre dentro de
 * `withTransaction`; a RLS de `notification` já restringe ao destinatário (05 §4.2), e toda consulta
 * filtra também pelo usuário.
 */

export interface Notificacao {
  id: string;
  titulo: string;
  corpo: string;
  /** `created_at` em ISO. */
  em: string;
  lida: boolean;
  entidade: string | null;
  entidadeId: string | null;
}

/** TL-010: as do usuário, da mais recente à mais antiga, paginadas (UL-01). */
export async function listar(
  tx: Tx,
  usuarioId: string,
  f: { soNaoLidas: boolean; pagina: number; porPagina: number },
): Promise<{ linhas: Notificacao[]; total: number }> {
  const filtro = f.soNaoLidas ? sql` AND status = 'NAO_LIDA'` : sql``;
  const total = (
    (
      await tx.execute(sql`SELECT count(*)::int AS n FROM notification
      WHERE recipient_user_id = ${usuarioId}${filtro}`)
    )[0] as { n: number }
  ).n;
  const r = (await tx.execute(sql`SELECT id, title AS titulo, body AS corpo, created_at AS em,
      status = 'LIDA' AS lida, entity_type AS entidade, entity_id AS "entidadeId"
    FROM notification WHERE recipient_user_id = ${usuarioId}${filtro}
    ORDER BY created_at DESC, id
    LIMIT ${f.porPagina} OFFSET ${(f.pagina - 1) * f.porPagina}`)) as unknown as (Notificacao & {
    em: Date | string;
  })[];
  return { linhas: r.map((x) => ({ ...x, em: new Date(x.em).toISOString() })), total };
}

/** RN-107: o contador mostra as `NAO_LIDA`. */
export async function contarNaoLidas(tx: Tx, usuarioId: string): Promise<number> {
  return (
    (
      await tx.execute(sql`SELECT count(*)::int AS n FROM notification
      WHERE recipient_user_id = ${usuarioId} AND status = 'NAO_LIDA'`)
    )[0] as { n: number }
  ).n;
}

/**
 * RN-107: abrir marca `LIDA` (a primeira leitura fica em `read_at`). Devolve o recurso, ou `null` se a
 * notificação não é do usuário.
 */
export async function marcarLida(
  tx: Tx,
  usuarioId: string,
  id: string,
): Promise<{ entidade: string | null; entidadeId: string | null } | null> {
  const r = await tx.execute(sql`UPDATE notification
    SET status = 'LIDA', read_at = coalesce(read_at, now())
    WHERE id = ${id} AND recipient_user_id = ${usuarioId}
    RETURNING entity_type AS entidade, entity_id AS "entidadeId"`);
  return (r[0] as { entidade: string | null; entidadeId: string | null } | undefined) ?? null;
}

/** TL-010 "Marcar todas como lidas" (DFT-13). Devolve quantas mudaram. */
export async function marcarTodas(tx: Tx, usuarioId: string): Promise<number> {
  const r = await tx.execute(sql`UPDATE notification SET status = 'LIDA', read_at = now()
    WHERE recipient_user_id = ${usuarioId} AND status = 'NAO_LIDA'`);
  return (r as unknown as { count: number }).count;
}
