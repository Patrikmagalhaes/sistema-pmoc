import "server-only";
import { sql } from "drizzle-orm";
import type { FiltrosDoPainel } from "@/lib/painel";
import type { Tx } from "@/server/db";
import { restricaoViolada } from "@/server/db/errors";
import type { OcorrenciaExistente, Recalculo } from "./domain/cronograma";
import {
  chaveDePendencias,
  type GrupoDePendencias,
  TITULO_PENDENCIAS,
  textoDePendencias,
} from "./domain/pendencias";

/** MOD-03: único arquivo do módulo `cronograma` que fala com o banco. Sempre dentro de `withTransaction`. */

/**
 * Ocorrências do PMOC como o recálculo as enxerga. `emVisitaIniciada`: vínculo ativo com visita
 * `EM_ANDAMENTO` ou `REGISTRADA` (RN-066).
 */
export async function ocorrenciasDoPmoc(tx: Tx, pmocId: string): Promise<OcorrenciaExistente[]> {
  const r = await tx.execute(sql`SELECT o.id, o.pmoc_activity_id AS "atividadeId",
      o.equipment_id AS "equipamentoId", o.month_index AS indice, o.status AS estado,
      EXISTS (SELECT 1 FROM visit_occurrence vo JOIN visit v ON v.id = vo.visit_id
        WHERE vo.occurrence_id = o.id AND vo.removed_at IS NULL
          AND v.status IN ('EM_ANDAMENTO', 'REGISTRADA')) AS "emVisitaIniciada"
    FROM occurrence o WHERE o.pmoc_id = ${pmocId}
    ORDER BY o.pmoc_activity_id, o.equipment_id, o.month_index`);
  return r as unknown as OcorrenciaExistente[];
}

/** Ocorrência que passou a ser prevista, já gravada. */
export interface OcorrenciaGravada {
  id: string;
  indice: number;
  referencia: string;
}

/**
 * Grava o recálculo: insere as células novas, volta `NAO_PREVISTA` → `PREVISTA` na mesma linha
 * (RN-184) e passa `PREVISTA` → `NAO_PREVISTA` com o motivo. Os filtros de estado repetem os da regra:
 * linha que mudou entre a leitura e a escrita fica como está.
 */
export async function gravarRecalculo(
  tx: Tx,
  pmocId: string,
  r: Recalculo,
  agora: Date,
): Promise<{ entraram: OcorrenciaGravada[]; sairam: string[] }> {
  const entraram: OcorrenciaGravada[] = [];
  if (r.inserir.length > 0) {
    const linhas = r.inserir.map((o) => ({
      a: o.atividadeId,
      e: o.equipamentoId,
      m: o.indice,
      r: o.referencia,
      v: o.vencimento,
    }));
    const x = await tx.execute(sql`INSERT INTO occurrence (pmoc_id, pmoc_activity_id, equipment_id,
        month_index, reference_month, due_date, status)
      SELECT ${pmocId}, x.a, x.e, x.m, x.r, x.v, 'PREVISTA'
      FROM jsonb_to_recordset(${JSON.stringify(linhas)}::jsonb)
        AS x(a uuid, e uuid, m smallint, r date, v date)
      RETURNING id, month_index AS indice, to_char(reference_month, 'YYYY-MM-DD') AS referencia`);
    entraram.push(...(x as unknown as OcorrenciaGravada[]));
  }
  if (r.prever.length > 0) {
    const x = await tx.execute(sql`UPDATE occurrence
      SET status = 'PREVISTA', unscheduled_reason = NULL, unscheduled_at = NULL
      WHERE pmoc_id = ${pmocId} AND status = 'NAO_PREVISTA'
        AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(r.prever)}::jsonb)::uuid)
      RETURNING id, month_index AS indice, to_char(reference_month, 'YYYY-MM-DD') AS referencia`);
    entraram.push(...(x as unknown as OcorrenciaGravada[]));
  }
  const sairam: string[] = [];
  if (r.desprever.length > 0) {
    const linhas = r.desprever.map((d) => ({ id: d.id, motivo: d.motivo }));
    const x = await tx.execute(sql`UPDATE occurrence o
      SET status = 'NAO_PREVISTA', unscheduled_reason = x.motivo, unscheduled_at = ${agora.toISOString()}::timestamptz
      FROM jsonb_to_recordset(${JSON.stringify(linhas)}::jsonb) AS x(id uuid, motivo text)
      WHERE o.id = x.id AND o.pmoc_id = ${pmocId} AND o.status = 'PREVISTA'
      RETURNING o.id`);
    sairam.push(...(x as unknown as { id: string }[]).map((o) => o.id));
  }
  return { entraram, sairam };
}

/**
 * RN-029 (J-01, FL-18 passo 1): `PREVISTA` vencida (`due_date < hoje`) → `PENDENTE` desde hoje. Usa
 * `due_date < hoje`, não "ontem": a reexecução depois de uma falha alcança os dias atrasados (E-18.1).
 * Uma ocorrência `PREVISTA` não tem registro finalizado (finalizar já a leva a `OK`/`NOK`, RN-086).
 * Devolve as que mudaram, agrupadas por local e mês de referência (RN-106).
 */
export async function marcarPendentes(tx: Tx, hoje: string): Promise<GrupoDePendencias[]> {
  const r = await tx.execute(sql`WITH mudou AS (
      UPDATE occurrence SET status = 'PENDENTE', pending_since = ${hoje}::date
      WHERE status = 'PREVISTA' AND due_date < ${hoje}::date
      RETURNING pmoc_id, reference_month)
    SELECT s.id AS "localId", s.name AS "localNome",
      to_char(m.reference_month, 'YYYY-MM') AS mes, count(*)::int AS quantidade
    FROM mudou m
    JOIN pmoc p ON p.id = m.pmoc_id
    JOIN contract k ON k.id = p.contract_id
    JOIN site s ON s.id = k.site_id
    GROUP BY s.id, s.name, m.reference_month
    ORDER BY s.name, m.reference_month`);
  return r as unknown as GrupoDePendencias[];
}

/**
 * RN-106 (FL-18 passo 2): uma notificação `OCORRENCIAS_PENDENTES` por local e mês para cada ADM
 * `ATIVO` (RN-141). O `UNIQUE (recipient_user_id, event_type, dedupe_key)` impede repetir no
 * reprocessamento (E-18.2). Devolve quantas foram criadas.
 */
export async function notificarPendencias(tx: Tx, grupos: GrupoDePendencias[]): Promise<number> {
  if (grupos.length === 0) return 0;
  const adms = (await tx.execute(sql`SELECT id FROM app_user
    WHERE role = 'ADM' AND status = 'ATIVO'`)) as unknown as { id: string }[];
  let criadas = 0;
  for (const g of grupos) {
    const payload = JSON.stringify({ mes: g.mes, quantidade: g.quantidade });
    for (const adm of adms) {
      // Cada uma num savepoint: a repetida (E-18.2) viola o índice único e só ela é desfeita. Não dá
      // para usar `ON CONFLICT` nem `NOT EXISTS`: a RLS de `notification` só deixa o destinatário
      // enxergar a linha (05 §4.2), e o `ON CONFLICT` exige essa leitura. Sem RETURNING pelo mesmo motivo.
      try {
        await tx.transaction((sp) =>
          sp.execute(sql`INSERT INTO notification (recipient_user_id, event_type, title, body,
            entity_type, entity_id, payload, dedupe_key)
          VALUES (${adm.id}, 'OCORRENCIAS_PENDENTES', ${TITULO_PENDENCIAS}, ${textoDePendencias(g)},
            'site', ${g.localId}, ${payload}::jsonb, ${chaveDePendencias(g.localId, g.mes)})`),
        );
        criadas++;
      } catch (e) {
        if (restricaoViolada(e) !== "notification_dedupe_uq") throw e;
      }
    }
  }
  return criadas;
}

export interface PendenciaNoPainel {
  ocorrenciaId: string;
  clienteNome: string;
  localId: string;
  localNome: string;
  tag: string;
  atividade: string;
  /** `reference_month` (`YYYY-MM-DD`). */
  mes: string;
  pendenteDesde: string;
  /** Visita ativa em que ela está (TL-131 "Incluir pendências" / lançamento), se houver. */
  visitaId: string | null;
  /** TL-134 (Etapa 7): versão lida (E-15.4), lote (E-15.3), natureza e unidade (E-15.2). */
  rowVersion: number;
  pmocId: string;
  natureza: "VERIFICACAO" | "MEDICAO";
  unidade: string | null;
  /** Estado e técnico da visita ativa (aviso E-15.5). */
  visitaEstado: string | null;
  tecnicoNome: string | null;
}

/**
 * TL-100 grupo "Ocorrências pendentes" (RN-108; RN-117): período pelo mês previsto; técnico, pela
 * visita ativa em que ela está.
 */
export async function pendenciasDoPainel(
  tx: Tx,
  f: FiltrosDoPainel,
  limite: number,
): Promise<{ total: number; linhas: PendenciaNoPainel[] }> {
  const conds = [sql`o.status = 'PENDENTE'`];
  if (f.clienteId) conds.push(sql`s.client_id = ${f.clienteId}`);
  if (f.localId) conds.push(sql`s.id = ${f.localId}`);
  if (f.tecnicoId) conds.push(sql`v.technician_user_id = ${f.tecnicoId}`);
  if (f.de) conds.push(sql`o.reference_month >= date_trunc('month', ${f.de}::date)`);
  if (f.ate) conds.push(sql`o.reference_month <= ${f.ate}::date`);
  const where = sql.join(conds, sql` AND `);
  const de = sql`FROM occurrence o
    JOIN pmoc p ON p.id = o.pmoc_id
    JOIN contract k ON k.id = p.contract_id
    JOIN site s ON s.id = k.site_id
    JOIN client c ON c.id = s.client_id
    JOIN equipment e ON e.id = o.equipment_id
    JOIN pmoc_activity a ON a.id = o.pmoc_activity_id
    LEFT JOIN visit_occurrence vo ON vo.occurrence_id = o.id AND vo.removed_at IS NULL
    LEFT JOIN visit v ON v.id = vo.visit_id
    LEFT JOIN app_user t ON t.id = v.technician_user_id`;
  const total = (
    (await tx.execute(sql`SELECT count(*)::int AS n ${de} WHERE ${where}`))[0] as {
      n: number;
    }
  ).n;
  const linhas = (await tx.execute(sql`SELECT o.id AS "ocorrenciaId",
      coalesce(c.trade_name, c.legal_name) AS "clienteNome", s.id AS "localId", s.name AS "localNome",
      e.tag, a.title AS atividade, to_char(o.reference_month, 'YYYY-MM-DD') AS mes,
      to_char(o.pending_since, 'YYYY-MM-DD') AS "pendenteDesde", v.id AS "visitaId",
      o.row_version AS "rowVersion", o.pmoc_id AS "pmocId", a.nature AS natureza,
      a.unit AS unidade, v.status AS "visitaEstado", t.name AS "tecnicoNome"
    ${de} WHERE ${where}
    ORDER BY o.pending_since, o.reference_month, lower(s.name), e.tag, a.display_order
    LIMIT ${limite}`)) as unknown as PendenciaNoPainel[];
  return { total, linhas };
}
