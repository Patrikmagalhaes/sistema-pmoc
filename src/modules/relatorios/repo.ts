import "server-only";
import { sql } from "drizzle-orm";
import type { FiltrosDoPainel } from "@/lib/painel";
import type { Tx } from "@/server/db";

/** MOD-03: único arquivo do módulo `relatorios` que fala com o banco. Sempre dentro de `withTransaction`. */

export interface RegistradaSemRelatorio {
  visitaId: string;
  localNome: string;
  clienteNome: string;
  dataDeExecucao: string;
  executorNome: string | null;
}

/**
 * TL-100 grupo "Registradas sem relatório enviado" (RN-110): visita `REGISTRADA` sem relatório ou com
 * o relatório ainda em `RASCUNHO`. Período pela data de execução; técnico, o executor.
 */
export async function registradasSemRelatorio(
  tx: Tx,
  f: FiltrosDoPainel,
  limite: number,
): Promise<{ total: number; linhas: RegistradaSemRelatorio[] }> {
  const conds = [
    sql`v.status = 'REGISTRADA' AND v.deleted_at IS NULL`,
    sql`NOT EXISTS (SELECT 1 FROM visit_report r WHERE r.visit_id = v.id AND r.status <> 'RASCUNHO')`,
  ];
  if (f.clienteId) conds.push(sql`v.client_id = ${f.clienteId}`);
  if (f.localId) conds.push(sql`v.site_id = ${f.localId}`);
  if (f.tecnicoId) conds.push(sql`v.executed_by_user_id = ${f.tecnicoId}`);
  if (f.de) conds.push(sql`v.execution_date >= ${f.de}::date`);
  if (f.ate) conds.push(sql`v.execution_date <= ${f.ate}::date`);
  const where = sql.join(conds, sql` AND `);
  const total = (
    (await tx.execute(sql`SELECT count(*)::int AS n FROM visit v WHERE ${where}`))[0] as {
      n: number;
    }
  ).n;
  const linhas = (await tx.execute(sql`SELECT v.id AS "visitaId", s.name AS "localNome",
      coalesce(c.trade_name, c.legal_name) AS "clienteNome",
      to_char(v.execution_date, 'YYYY-MM-DD') AS "dataDeExecucao", u.name AS "executorNome"
    FROM visit v
    JOIN site s ON s.id = v.site_id
    JOIN client c ON c.id = v.client_id
    LEFT JOIN app_user u ON u.id = v.executed_by_user_id
    WHERE ${where}
    ORDER BY v.execution_date, lower(s.name), v.id
    LIMIT ${limite}`)) as unknown as RegistradaSemRelatorio[];
  return { total, linhas };
}

export interface RelatorioAguardando {
  visitaId: string;
  localNome: string;
  clienteNome: string;
  /** `sent_at` da versão atual, ISO. */
  enviadoEm: string;
}

/**
 * TL-100 grupo "Relatórios aguardando assinatura há mais de N dias" (RN-111): relatório
 * `AGUARDANDO_ASSINATURA` cuja versão atual foi enviada antes de `limiteEnvio`. Período pelo envio.
 */
export async function relatoriosAguardando(
  tx: Tx,
  f: FiltrosDoPainel,
  limiteEnvio: Date,
  limite: number,
): Promise<{ total: number; linhas: RelatorioAguardando[] }> {
  const conds = [
    sql`r.status = 'AGUARDANDO_ASSINATURA' AND vv.is_current`,
    sql`vv.sent_at < ${limiteEnvio.toISOString()}::timestamptz`,
    sql`v.deleted_at IS NULL`,
  ];
  if (f.clienteId) conds.push(sql`v.client_id = ${f.clienteId}`);
  if (f.localId) conds.push(sql`v.site_id = ${f.localId}`);
  if (f.tecnicoId) conds.push(sql`v.executed_by_user_id = ${f.tecnicoId}`);
  if (f.de) conds.push(sql`(vv.sent_at AT TIME ZONE 'America/Sao_Paulo')::date >= ${f.de}::date`);
  if (f.ate) conds.push(sql`(vv.sent_at AT TIME ZONE 'America/Sao_Paulo')::date <= ${f.ate}::date`);
  const where = sql.join(conds, sql` AND `);
  const de = sql`FROM visit_report r
    JOIN visit_report_version vv ON vv.visit_report_id = r.id
    JOIN visit v ON v.id = r.visit_id
    JOIN site s ON s.id = v.site_id
    JOIN client c ON c.id = v.client_id`;
  const total = (
    (await tx.execute(sql`SELECT count(*)::int AS n ${de} WHERE ${where}`))[0] as {
      n: number;
    }
  ).n;
  const r = (await tx.execute(sql`SELECT v.id AS "visitaId", s.name AS "localNome",
      coalesce(c.trade_name, c.legal_name) AS "clienteNome", vv.sent_at AS "enviadoEm"
    ${de} WHERE ${where}
    ORDER BY vv.sent_at, v.id
    LIMIT ${limite}`)) as unknown as (RelatorioAguardando & { enviadoEm: Date | string })[];
  return {
    total,
    linhas: r.map((x) => ({ ...x, enviadoEm: new Date(x.enviadoEm).toISOString() })),
  };
}

/**
 * VR-1 (03 §6.3): `visit_report` + `visit_report_version` 1 em `RASCUNHO`, atual, com o autor = quem
 * finalizou. `client_id` da versão vem da visita (trigger, AF-06).
 */
export async function criarRascunho(tx: Tx, visitaId: string, autorId: string): Promise<void> {
  const r = await tx.execute(sql`INSERT INTO visit_report (visit_id, status,
      current_version_number, created_by_user_id, updated_by_user_id)
    VALUES (${visitaId}, 'RASCUNHO', 1, ${autorId}, ${autorId})
    RETURNING id`);
  const relatorioId = (r[0] as { id: string }).id;
  await tx.execute(sql`INSERT INTO visit_report_version (visit_report_id, version_number, status,
      is_current, author_user_id, created_by_user_id, updated_by_user_id)
    VALUES (${relatorioId}, 1, 'RASCUNHO', true, ${autorId}, ${autorId}, ${autorId})`);
}
