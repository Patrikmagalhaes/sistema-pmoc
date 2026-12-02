import "server-only";
import { sql } from "drizzle-orm";
import type { Tx } from "@/server/db";
import { restricaoViolada } from "@/server/db/errors";

/** MOD-03: único arquivo do módulo `jobs` que fala com o banco. Sempre dentro de `withTransaction`. */

export type SituacaoJob = "EM_EXECUCAO" | "SUCESSO" | "FALHA";

/** OBS-10: abre a linha de `job_run` numa transação própria (sobrevive à falha do job). */
export async function iniciarExecucao(tx: Tx, nome: string, tentativa: number): Promise<string> {
  const [r] = (await tx.execute(sql`INSERT INTO job_run (job_name, status, attempt)
    VALUES (${nome}, 'EM_EXECUCAO', ${tentativa}) RETURNING id`)) as unknown as { id: string }[];
  if (!r) throw new Error("job_run não gravado");
  return r.id;
}

export async function finalizarExecucao(
  tx: Tx,
  id: string,
  fim: { status: Exclude<SituacaoJob, "EM_EXECUCAO">; itens: number | null; erro: string | null },
): Promise<void> {
  await tx.execute(sql`UPDATE job_run SET status = ${fim.status}, finished_at = clock_timestamp(),
      duration_ms = (extract(epoch FROM clock_timestamp() - started_at) * 1000)::int,
      items_processed = ${fim.itens}, error_code = ${fim.erro}
    WHERE id = ${id}`);
}

export interface Execucao {
  nome: string;
  status: SituacaoJob;
  tentativa: number;
  itens: number | null;
  erro: string | null;
}

/** Últimas execuções de um job (testes e, depois, a tela de saúde do sistema). */
export async function ultimasExecucoes(tx: Tx, nome: string, limite: number): Promise<Execucao[]> {
  return (await tx.execute(sql`SELECT job_name AS nome, status, attempt AS tentativa,
      items_processed AS itens, error_code AS erro
    FROM job_run WHERE job_name = ${nome} ORDER BY started_at DESC LIMIT ${limite}`)) as unknown as Execucao[];
}

/**
 * OBS-51: `SELECT 1` com tempo máximo e a data (São Paulo) do início do último J-01 com sucesso. O
 * `statement_timeout` vale só nesta transação (`set_config(..., true)`).
 */
export async function prontidao(tx: Tx, prazoMs: number): Promise<{ ultimoJ01: string | null }> {
  await tx.execute(sql`SELECT set_config('statement_timeout', ${String(prazoMs)}, true)`);
  await tx.execute(sql`SELECT 1`);
  const [r] = (await tx.execute(sql`SELECT to_char(max(started_at) AT TIME ZONE 'America/Sao_Paulo',
      'YYYY-MM-DD') AS ultimo
    FROM job_run WHERE job_name = 'J-01' AND status = 'SUCESSO'`)) as unknown as {
    ultimo: string | null;
  }[];
  return { ultimoJ01: r?.ultimo ?? null };
}

/** OBS-10: execução já terminada, registrada de uma vez (J-07, que só grava quando fez algo). */
export async function registrarConcluida(
  tx: Tx,
  e: {
    nome: string;
    iniciadoEm: Date;
    status: Exclude<SituacaoJob, "EM_EXECUCAO">;
    itens: number;
    erro: string | null;
  },
): Promise<void> {
  await tx.execute(sql`INSERT INTO job_run (job_name, started_at, finished_at, status, attempt,
      error_code, duration_ms, items_processed)
    VALUES (${e.nome}, ${e.iniciadoEm.toISOString()}::timestamptz, clock_timestamp(), ${e.status}, 1,
      ${e.erro}, (extract(epoch FROM clock_timestamp() - ${e.iniciadoEm.toISOString()}::timestamptz) * 1000)::int,
      ${e.itens})`);
}

/**
 * 05 §3.9 / 06 OBS-36: `JOB_FALHOU` para cada ADM `ATIVO` (RN-141), uma vez por job. Cada inserção num
 * savepoint: a repetida viola `notification_dedupe_uq` e só ela é desfeita (a RLS de `notification` não
 * deixa o `SISTEMA` ler a linha, então nem `ON CONFLICT` nem `NOT EXISTS` servem).
 */
export async function notificarFalha(
  tx: Tx,
  n: { titulo: string; corpo: string; payload: Record<string, unknown>; chave: string },
): Promise<number> {
  const adms = (await tx.execute(sql`SELECT id FROM app_user
    WHERE role = 'ADM' AND status = 'ATIVO'`)) as unknown as { id: string }[];
  let criadas = 0;
  for (const adm of adms) {
    try {
      await tx.transaction((sp) =>
        sp.execute(sql`INSERT INTO notification (recipient_user_id, event_type, title, body,
          payload, dedupe_key)
        VALUES (${adm.id}, 'JOB_FALHOU', ${n.titulo}, ${n.corpo},
          ${JSON.stringify(n.payload)}::jsonb, ${n.chave})`),
      );
      criadas++;
    } catch (e) {
      if (restricaoViolada(e) !== "notification_dedupe_uq") throw e;
    }
  }
  return criadas;
}
