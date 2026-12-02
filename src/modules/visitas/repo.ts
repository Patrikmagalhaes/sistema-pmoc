import "server-only";
import { sql } from "drizzle-orm";
import type { Tx } from "@/server/db";
import type { CampoDeAgenda, MudancaDeAgenda } from "./domain/agenda";
import type { AcompanhamentoDasVisitas, EstadoVisita, VisitaDoPmoc } from "./domain/recalculo";

/** MOD-03: único arquivo do módulo `visitas` que fala com o banco. Sempre dentro de `withTransaction`. */

/**
 * Visitas vivas não iniciadas do PMOC, na ordem de criação, com as linhas travadas: agendar ou
 * cancelar ao mesmo tempo espera o recálculo terminar. Só elas mudam no recálculo (RN-065, RN-066).
 * `travar = false` na prévia do impacto (E-07.7), que só lê.
 */
export async function visitasNaoIniciadas(
  tx: Tx,
  pmocId: string,
  travar = true,
): Promise<VisitaDoPmoc[]> {
  const r = await tx.execute(sql`SELECT v.id, v.reference_month_index AS indice, v.status AS estado,
      to_char(v.scheduled_date, 'YYYY-MM-DD') AS data,
      ARRAY(SELECT vo.occurrence_id::text FROM visit_occurrence vo
        WHERE vo.visit_id = v.id AND vo.removed_at IS NULL ORDER BY vo.occurrence_id) AS ocorrencias
    FROM visit v
    WHERE v.pmoc_id = ${pmocId} AND v.deleted_at IS NULL AND v.status IN ('A_AGENDAR', 'AGENDADA')
    ORDER BY v.created_at, v.id
    ${travar ? sql`FOR UPDATE OF v` : sql``}`);
  return r as unknown as VisitaDoPmoc[];
}

const MOTIVO_RECALCULO = "Sem ocorrências depois do recálculo do cronograma (RN-065).";

/**
 * Grava o acompanhamento do recálculo (RN-065); a chave de cada ocorrência que entra é o id dela.
 * Devolve as visitas `AGENDADA` canceladas, para a notificação (RN-102).
 */
export async function gravarAcompanhamento(
  tx: Tx,
  pmocId: string,
  localId: string,
  a: AcompanhamentoDasVisitas,
  agora: Date,
): Promise<{ criadas: number; excluidas: number; canceladas: string[] }> {
  const em = agora.toISOString();

  if (a.retirar.length > 0) {
    const linhas = a.retirar.map((x) => ({ v: x.visitaId, o: x.ocorrenciaId }));
    await tx.execute(sql`UPDATE visit_occurrence vo
      SET removed_at = ${em}::timestamptz, removal_reason = 'RECALCULO'
      FROM jsonb_to_recordset(${JSON.stringify(linhas)}::jsonb) AS x(v uuid, o uuid)
      WHERE vo.visit_id = x.v AND vo.occurrence_id = x.o AND vo.removed_at IS NULL`);
  }

  const vinculos = a.incluir.map((x) => ({ v: x.visitaId, o: x.chave }));
  for (const n of a.novas) {
    const r = await tx.execute(sql`INSERT INTO visit (pmoc_id, site_id, reference_month_index,
        reference_month, origin)
      VALUES (${pmocId}, ${localId}, ${n.indice}, ${n.referencia}::date, 'RECALCULO') RETURNING id`);
    const visitaId = (r[0] as { id: string }).id;
    for (const c of n.chaves) vinculos.push({ v: visitaId, o: c });
  }
  if (vinculos.length > 0) {
    await tx.execute(sql`INSERT INTO visit_occurrence (visit_id, occurrence_id)
      SELECT x.v, x.o FROM jsonb_to_recordset(${JSON.stringify(vinculos)}::jsonb) AS x(v uuid, o uuid)`);
  }

  if (a.excluir.length > 0) {
    await tx.execute(sql`UPDATE visit SET deleted_at = ${em}::timestamptz,
        deletion_reason = ${MOTIVO_RECALCULO}
      WHERE id IN (SELECT jsonb_array_elements_text(${JSON.stringify(a.excluir)}::jsonb)::uuid)
        AND status = 'A_AGENDAR' AND deleted_at IS NULL`);
  }
  const canceladas: string[] = [];
  if (a.cancelar.length > 0) {
    const r = await tx.execute(sql`UPDATE visit SET status = 'CANCELADA',
        cancelled_at = ${em}::timestamptz, cancellation_reason = ${MOTIVO_RECALCULO}
      WHERE id IN (SELECT jsonb_array_elements_text(${JSON.stringify(a.cancelar.map((c) => c.visitaId))}::jsonb)::uuid)
        AND status = 'AGENDADA'
      RETURNING id`);
    canceladas.push(...(r as unknown as { id: string }[]).map((x) => x.id));
  }
  return { criadas: a.novas.length, excluidas: a.excluir.length, canceladas };
}

/**
 * RN-102: visita cancelada → notifica o técnico atribuído e os usuários `ATIVO` do cliente (só `ATIVO`
 * recebe, RN-141). Devolve quantas notificações.
 */
export async function notificarCancelamento(tx: Tx, visitaIds: readonly string[]): Promise<number> {
  if (visitaIds.length === 0) return 0;
  const r =
    await tx.execute(sql`INSERT INTO notification (recipient_user_id, event_type, title, body,
      entity_type, entity_id, payload)
    SELECT u.id, 'VISITA_CANCELADA', 'Visita cancelada',
      'A visita de ' || s.name || ' marcada para ' || to_char(v.scheduled_date, 'DD/MM/YYYY')
        || ' foi cancelada.',
      'visit', v.id, jsonb_build_object('data', to_char(v.scheduled_date, 'YYYY-MM-DD'))
    FROM visit v
    JOIN site s ON s.id = v.site_id
    JOIN app_user u ON u.status = 'ATIVO' AND (
      u.id = v.technician_user_id OR (u.role = 'CLIENTE' AND u.client_id = v.client_id))
    WHERE v.id IN (SELECT jsonb_array_elements_text(${JSON.stringify(visitaIds)}::jsonb)::uuid)`);
  // Sem RETURNING: a RLS de `notification` só deixa o destinatário ler a linha (05 §4.2).
  return (r as unknown as { count: number }).count;
}

/** Visita `EM_ANDAMENTO` ou `REGISTRADA`, como o diálogo de impacto e o bloqueio a mostram. */
export interface VisitaIniciada {
  id: string;
  estado: "EM_ANDAMENTO" | "REGISTRADA";
  /** Agendada ou, sem agenda, o dia em que começou (`America/Sao_Paulo`). `YYYY-MM-DD`. */
  data: string | null;
  tecnico: string | null;
}

const visitaIniciada = sql.raw(`v.id, v.status AS estado,
  to_char(coalesce(v.scheduled_date, (v.started_at AT TIME ZONE 'America/Sao_Paulo')::date),
    'YYYY-MM-DD') AS data,
  u.name AS tecnico`);

/** E-09.2: visitas iniciadas que têm alguma das ocorrências dadas (vínculo ativo), por data. */
export async function visitasIniciadasComOcorrencias(
  tx: Tx,
  ocorrenciaIds: readonly string[],
): Promise<VisitaIniciada[]> {
  if (ocorrenciaIds.length === 0) return [];
  const r = await tx.execute(sql`SELECT DISTINCT ${visitaIniciada}, v.scheduled_date, v.started_at
    FROM visit v
    JOIN visit_occurrence vo ON vo.visit_id = v.id AND vo.removed_at IS NULL
    LEFT JOIN app_user u ON u.id = v.technician_user_id
    WHERE v.deleted_at IS NULL AND v.status IN ('EM_ANDAMENTO', 'REGISTRADA')
      AND vo.occurrence_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(ocorrenciaIds)}::jsonb)::uuid)
    ORDER BY v.scheduled_date NULLS LAST, v.started_at, v.id`);
  return (r as unknown as (VisitaIniciada & Record<string, unknown>)[]).map((v) => ({
    id: v.id,
    estado: v.estado,
    data: v.data,
    tecnico: v.tecnico,
  }));
}

/**
 * RN-183 (decisão R2 2.3 b): visita `EM_ANDAMENTO` com ocorrência da atividade do plano (vínculo
 * ativo). A mais antiga, se houver mais de uma.
 */
export async function visitaEmAndamentoDaAtividade(
  tx: Tx,
  atividadeId: string,
): Promise<VisitaIniciada | null> {
  const r = await tx.execute(sql`SELECT ${visitaIniciada}
    FROM visit v
    LEFT JOIN app_user u ON u.id = v.technician_user_id
    WHERE v.deleted_at IS NULL AND v.status = 'EM_ANDAMENTO'
      AND EXISTS (SELECT 1 FROM visit_occurrence vo JOIN occurrence o ON o.id = vo.occurrence_id
        WHERE vo.visit_id = v.id AND vo.removed_at IS NULL AND o.pmoc_activity_id = ${atividadeId})
    ORDER BY v.started_at, v.id
    LIMIT 1`);
  return (r[0] as VisitaIniciada | undefined) ?? null;
}

// ---------------------------------------------------------------------------------------------
// Agenda (RF-17, RF-18; FL-10; TL-130, TL-131)
// ---------------------------------------------------------------------------------------------

export interface VisitaDaAgenda {
  id: string;
  rowVersion: number;
  estado: EstadoVisita;
  pmocId: string;
  localId: string;
  /** `reference_month_index`. */
  indice: number;
  localNome: string;
  /** `reference_month`, `YYYY-MM-DD` (1º dia). */
  referencia: string;
  data: string | null;
  horario: string | null;
  tecnicoId: string | null;
  tecnicoNome: string | null;
}

const colunasAgenda = sql.raw(`v.id, v.row_version AS "rowVersion", v.status AS estado,
  v.pmoc_id AS "pmocId", v.site_id AS "localId", v.reference_month_index AS indice,
  s.name AS "localNome",
  to_char(v.reference_month, 'YYYY-MM-DD') AS referencia,
  to_char(v.scheduled_date, 'YYYY-MM-DD') AS data, to_char(v.scheduled_time, 'HH24:MI') AS horario,
  v.technician_user_id AS "tecnicoId", t.name AS "tecnicoNome"`);

/** Visita viva para uma ação da agenda. `travar`: espera o recálculo ou o início pelo técnico. */
export async function buscarVisitaDaAgenda(
  tx: Tx,
  id: string,
  travar: boolean,
): Promise<VisitaDaAgenda | null> {
  const r = await tx.execute(sql`SELECT ${colunasAgenda}
    FROM visit v JOIN site s ON s.id = v.site_id
    LEFT JOIN app_user t ON t.id = v.technician_user_id
    WHERE v.id = ${id} AND v.deleted_at IS NULL
    ${travar ? sql`FOR UPDATE OF v` : sql``}`);
  return (r[0] as VisitaDaAgenda | undefined) ?? null;
}

/** RN-073: técnico `TECNICO` `ATIVO` (a seleção e a gravação conferem). */
export async function tecnicoAtivo(
  tx: Tx,
  id: string,
): Promise<{ id: string; nome: string } | null> {
  const r = await tx.execute(sql`SELECT id, name AS nome FROM app_user
    WHERE id = ${id} AND role = 'TECNICO' AND status = 'ATIVO'`);
  return (r[0] as { id: string; nome: string } | undefined) ?? null;
}

/** TL-131 diálogo Agendar: só `TECNICO` `ATIVO` (RN-073), por nome. */
export async function tecnicosAtivos(tx: Tx): Promise<{ id: string; nome: string }[]> {
  return (await tx.execute(sql`SELECT id, name AS nome FROM app_user
    WHERE role = 'TECNICO' AND status = 'ATIVO' ORDER BY lower(name), id`)) as unknown as {
    id: string;
    nome: string;
  }[];
}

/** RN-069 / RN-070: grava data, horário e técnico; `A_AGENDAR` vai a `AGENDADA`. */
export async function gravarAgenda(
  tx: Tx,
  id: string,
  rowVersion: number,
  a: { data: string; horario: string | null; tecnicoId: string },
): Promise<boolean> {
  const r = await tx.execute(sql`UPDATE visit SET scheduled_date = ${a.data}::date,
      scheduled_time = ${a.horario}::time, technician_user_id = ${a.tecnicoId}, status = 'AGENDADA'
    WHERE id = ${id} AND row_version = ${rowVersion} AND deleted_at IS NULL
      AND status IN ('A_AGENDAR', 'AGENDADA')
    RETURNING id`);
  return r.length === 1;
}

/** RN-070 / 03 `visit_schedule_change`: uma linha por campo, todas com o mesmo grupo. */
export async function gravarHistorico(
  tx: Tx,
  visitaId: string,
  usuarioId: string | null,
  grupo: string,
  mudancas: readonly MudancaDeAgenda[],
  motivo: string | null,
): Promise<void> {
  if (mudancas.length === 0) return;
  const linhas = mudancas.map((m) => ({ f: m.campo, de: m.de, para: m.para }));
  await tx.execute(sql`INSERT INTO visit_schedule_change (created_by_user_id, visit_id,
      change_group_id, field, old_value, new_value, reason)
    SELECT ${usuarioId}, ${visitaId}, ${grupo}::uuid, x.f, x.de, x.para, ${motivo}
    FROM jsonb_to_recordset(${JSON.stringify(linhas)}::jsonb) AS x(f text, de text, para text)`);
}

export type EventoDeVisita =
  | "VISITA_AGENDADA"
  | "VISITA_REMARCADA"
  | "VISITA_CANCELADA"
  | "TECNICO_TROCADO";

/**
 * RN-102 / RN-103: a notificação vai aos técnicos dados e a todos os usuários `CLIENTE` do cliente da
 * visita; só `ATIVO` recebe (RN-141). Devolve quantas foram criadas.
 */
export async function notificarVisita(
  tx: Tx,
  visitaId: string,
  evento: EventoDeVisita,
  texto: { titulo: string; corpo: string },
  payload: Record<string, unknown>,
  tecnicoIds: readonly string[],
): Promise<number> {
  const r =
    await tx.execute(sql`INSERT INTO notification (recipient_user_id, event_type, title, body,
      entity_type, entity_id, payload)
    SELECT u.id, ${evento}, ${texto.titulo}, ${texto.corpo}, 'visit', v.id, ${JSON.stringify(payload)}::jsonb
    FROM visit v
    JOIN app_user u ON u.status = 'ATIVO' AND (
      (u.role = 'TECNICO'
        AND u.id IN (SELECT jsonb_array_elements_text(${JSON.stringify(tecnicoIds)}::jsonb)::uuid))
      OR (u.role = 'CLIENTE' AND u.client_id = v.client_id))
    WHERE v.id = ${visitaId}`);
  // Sem RETURNING: a RLS de `notification` só deixa o destinatário ler a linha (05 §4.2).
  return (r as unknown as { count: number }).count;
}

/**
 * RN-070 / RN-075: `CANCELADA` pelo ADM; os vínculos ativos são encerrados (`VISITA_CANCELADA`) e as
 * ocorrências seguem o fluxo normal.
 */
export async function cancelarVisita(
  tx: Tx,
  id: string,
  rowVersion: number,
  usuarioId: string | null,
  motivo: string | null,
): Promise<boolean> {
  const r = await tx.execute(sql`UPDATE visit SET status = 'CANCELADA', cancelled_at = now(),
      cancelled_by_user_id = ${usuarioId}, cancellation_reason = ${motivo}
    WHERE id = ${id} AND row_version = ${rowVersion} AND deleted_at IS NULL
      AND status IN ('A_AGENDAR', 'AGENDADA')
    RETURNING id`);
  if (r.length !== 1) return false;
  await tx.execute(sql`UPDATE visit_occurrence SET removed_at = now(),
      removed_by_user_id = ${usuarioId}, removal_reason = 'VISITA_CANCELADA'
    WHERE visit_id = ${id} AND removed_at IS NULL`);
  return true;
}

// ---- leitura (TL-130, TL-131) ----------------------------------------------------------------

export interface FiltrosDaAgenda {
  estados: readonly EstadoVisita[];
  tecnicoId: string | null;
  clienteId: string | null;
  localId: string | null;
  /** Período da data agendada (`YYYY-MM-DD`). */
  de: string | null;
  ate: string | null;
  /** Mês de referência (`YYYY-MM`). */
  mes: string | null;
  /** RN-109: só atrasadas, em relação a `hoje`. */
  soAtrasadas: boolean;
  hoje: string;
  pagina: number;
  porPagina: number;
}

export interface LinhaDaAgenda {
  id: string;
  rowVersion: number;
  tecnicoId: string | null;
  estado: EstadoVisita;
  data: string | null;
  horario: string | null;
  localCodigo: string;
  localNome: string;
  clienteNome: string;
  referencia: string;
  tecnicoNome: string | null;
  equipamentos: number;
  /** Dia do início em São Paulo (RN-109). */
  inicio: string | null;
}

const inicioSp = sql.raw(
  `to_char((v.started_at AT TIME ZONE 'America/Sao_Paulo')::date, 'YYYY-MM-DD')`,
);

/** TL-130 lista: colunas do doc 04, paginada no servidor (UL-01). */
export async function listarAgenda(
  tx: Tx,
  f: FiltrosDaAgenda,
): Promise<{ linhas: LinhaDaAgenda[]; total: number }> {
  const conds = [sql`v.deleted_at IS NULL`];
  if (f.estados.length > 0) {
    conds.push(
      sql`v.status IN (SELECT jsonb_array_elements_text(${JSON.stringify(f.estados)}::jsonb))`,
    );
  }
  if (f.tecnicoId) conds.push(sql`v.technician_user_id = ${f.tecnicoId}`);
  if (f.clienteId) conds.push(sql`v.client_id = ${f.clienteId}`);
  if (f.localId) conds.push(sql`v.site_id = ${f.localId}`);
  if (f.de) conds.push(sql`v.scheduled_date >= ${f.de}::date`);
  if (f.ate) conds.push(sql`v.scheduled_date <= ${f.ate}::date`);
  if (f.mes) conds.push(sql`v.reference_month = ${`${f.mes}-01`}::date`);
  if (f.soAtrasadas) {
    conds.push(sql`((v.status = 'AGENDADA' AND v.scheduled_date < ${f.hoje}::date)
      OR (v.status = 'EM_ANDAMENTO' AND coalesce((v.started_at AT TIME ZONE 'America/Sao_Paulo')::date,
        v.scheduled_date) < ${f.hoje}::date))`);
  }
  const where = sql.join(conds, sql` AND `);
  const total = (
    (await tx.execute(sql`SELECT count(*)::int AS n FROM visit v WHERE ${where}`))[0] as {
      n: number;
    }
  ).n;
  const r = await tx.execute(sql`SELECT v.id, v.row_version AS "rowVersion",
      v.technician_user_id AS "tecnicoId", v.status AS estado,
      to_char(v.scheduled_date, 'YYYY-MM-DD') AS data,
      to_char(v.scheduled_time, 'HH24:MI') AS horario,
      s.id AS "localId", s.code AS "localCodigo", s.name AS "localNome",
      coalesce(c.trade_name, c.legal_name) AS "clienteNome",
      to_char(v.reference_month, 'YYYY-MM-DD') AS referencia, t.name AS "tecnicoNome",
      (SELECT count(DISTINCT o.equipment_id)::int FROM visit_occurrence vo
        JOIN occurrence o ON o.id = vo.occurrence_id
        WHERE vo.visit_id = v.id AND vo.removed_at IS NULL) AS equipamentos,
      ${inicioSp} AS inicio
    FROM visit v
    JOIN site s ON s.id = v.site_id
    JOIN client c ON c.id = v.client_id
    LEFT JOIN app_user t ON t.id = v.technician_user_id
    WHERE ${where}
    ORDER BY v.reference_month, v.scheduled_date NULLS LAST, v.scheduled_time NULLS LAST,
      lower(s.name), v.id
    LIMIT ${f.porPagina} OFFSET ${(f.pagina - 1) * f.porPagina}`);
  return { linhas: r as unknown as LinhaDaAgenda[], total };
}

export interface EnderecoDoLocal {
  logradouro: string;
  numero: string | null;
  semNumero: boolean;
  complemento: string | null;
  bairro: string;
  cidade: string;
  uf: string;
  cep: string;
}

export interface VisitaDetalhada extends VisitaDaAgenda {
  origem: "AUTOMATICA" | "RECALCULO" | "DIVISAO" | "AVULSA";
  visitaDeOrigemId: string | null;
  localCodigo: string;
  clienteId: string;
  clienteNome: string;
  endereco: EnderecoDoLocal;
  /** Dia do início em São Paulo (RN-109). */
  inicio: string | null;
  iniciadaEm: string | null;
  finalizadaEm: string | null;
  executorNome: string | null;
  canal: "APP_TECNICO" | "PAINEL_ADM" | null;
  dataDeExecucao: string | null;
  canceladaEm: string | null;
  canceladaPor: string | null;
  motivoDoCancelamento: string | null;
}

const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

/** TL-131 cabeçalho e seção Execução. */
export async function obterVisitaDetalhada(tx: Tx, id: string): Promise<VisitaDetalhada | null> {
  const r = await tx.execute(sql`SELECT ${colunasAgenda},
      v.origin AS origem, v.split_from_visit_id AS "visitaDeOrigemId",
      s.code AS "localCodigo", c.id AS "clienteId",
      coalesce(c.trade_name, c.legal_name) AS "clienteNome",
      jsonb_build_object('logradouro', s.address_street, 'numero', s.address_number,
        'semNumero', s.address_without_number, 'complemento', s.address_complement,
        'bairro', s.address_neighborhood, 'cidade', s.address_city, 'uf', s.address_state,
        'cep', s.address_zip) AS endereco,
      ${inicioSp} AS inicio, v.started_at AS "iniciadaEm", v.finished_at AS "finalizadaEm",
      ex.name AS "executorNome", v.finalization_channel AS canal,
      to_char(v.execution_date, 'YYYY-MM-DD') AS "dataDeExecucao",
      v.cancelled_at AS "canceladaEm", cb.name AS "canceladaPor",
      v.cancellation_reason AS "motivoDoCancelamento"
    FROM visit v
    JOIN site s ON s.id = v.site_id
    JOIN client c ON c.id = v.client_id
    LEFT JOIN app_user t ON t.id = v.technician_user_id
    LEFT JOIN app_user ex ON ex.id = v.executed_by_user_id
    LEFT JOIN app_user cb ON cb.id = v.cancelled_by_user_id
    WHERE v.id = ${id} AND v.deleted_at IS NULL`);
  const v = r[0] as VisitaDetalhada | undefined;
  if (!v) return null;
  return {
    ...v,
    iniciadaEm: iso(v.iniciadaEm),
    finalizadaEm: iso(v.finalizadaEm),
    canceladaEm: iso(v.canceladaEm),
  };
}

export interface ItemDaVisita {
  ocorrenciaId: string;
  equipamentoId: string;
  tag: string;
  ambiente: string;
  tipo: string;
  atividade: string;
  /** Mês da ocorrência (`YYYY-MM-DD`); difere do mês da visita numa pendência incluída (RN-064). */
  mes: string;
  estado: "NAO_PREVISTA" | "PREVISTA" | "PENDENTE" | "OK" | "NOK";
}

/** TL-131 Itens: ocorrências com vínculo ativo, por equipamento e atividade. */
export async function itensDaVisita(tx: Tx, id: string): Promise<ItemDaVisita[]> {
  return (await tx.execute(sql`SELECT o.id AS "ocorrenciaId", e.id AS "equipamentoId", e.tag,
      e.location_description AS ambiente, et.name AS tipo, a.title AS atividade,
      to_char(o.reference_month, 'YYYY-MM-DD') AS mes, o.status AS estado
    FROM visit_occurrence vo
    JOIN occurrence o ON o.id = vo.occurrence_id
    JOIN equipment e ON e.id = o.equipment_id
    JOIN equipment_type et ON et.id = e.equipment_type_id
    JOIN pmoc_activity a ON a.id = o.pmoc_activity_id
    WHERE vo.visit_id = ${id} AND vo.removed_at IS NULL
    ORDER BY e.tag, o.reference_month, a.display_order, a.id`)) as unknown as ItemDaVisita[];
}

export interface EventoDoHistorico {
  grupo: string;
  em: string;
  autor: string | null;
  campo: CampoDeAgenda;
  de: string | null;
  para: string | null;
  motivo: string | null;
}

/** TL-131 Histórico (`visit_schedule_change`), do mais recente ao mais antigo (08 §3.14). */
export async function historicoDaVisita(tx: Tx, id: string): Promise<EventoDoHistorico[]> {
  const r = (await tx.execute(sql`SELECT h.change_group_id AS grupo, h.created_at AS em,
      u.name AS autor, h.field AS campo,
      CASE WHEN h.field = 'TECNICO' THEN coalesce(td.name, h.old_value) ELSE h.old_value END AS de,
      CASE WHEN h.field = 'TECNICO' THEN coalesce(tp.name, h.new_value) ELSE h.new_value END AS para,
      h.reason AS motivo
    FROM visit_schedule_change h
    LEFT JOIN app_user u ON u.id = h.created_by_user_id
    LEFT JOIN app_user td ON h.field = 'TECNICO' AND td.id::text = h.old_value
    LEFT JOIN app_user tp ON h.field = 'TECNICO' AND tp.id::text = h.new_value
    WHERE h.visit_id = ${id}
    ORDER BY h.created_at DESC, h.id`)) as unknown as EventoDoHistorico[];
  return r.map((x) => ({ ...x, em: iso(x.em) as string }));
}

// ---------------------------------------------------------------------------------------------
// Ocorrências entre visitas (FL-10: dividir, avulsa, incluir pendências; RN-061 a RN-064)
// ---------------------------------------------------------------------------------------------

const lista = (ids: readonly string[]) =>
  sql`(SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid)`;

/** Ocorrências com vínculo ativo na visita. */
export async function ocorrenciasDaVisita(tx: Tx, visitaId: string): Promise<string[]> {
  const r = (await tx.execute(sql`SELECT occurrence_id AS id FROM visit_occurrence
    WHERE visit_id = ${visitaId} AND removed_at IS NULL`)) as unknown as { id: string }[];
  return r.map((x) => x.id);
}

export interface DadosDaVisitaNova {
  pmocId: string;
  localId: string;
  indice: number;
  /** `reference_month` (`YYYY-MM-DD`). */
  referencia: string;
  origem: "DIVISAO" | "AVULSA";
  /** `split_from_visit_id` (DM-21), só na divisão. */
  origemId: string | null;
  usuarioId: string | null;
}

/** Visita nova `A_AGENDAR` (RN-062, RN-063). O cliente vem do local, por trigger (AF-06). */
export async function criarVisita(tx: Tx, v: DadosDaVisitaNova): Promise<string> {
  const r = await tx.execute(sql`INSERT INTO visit (created_by_user_id, pmoc_id, site_id,
      reference_month_index, reference_month, origin, split_from_visit_id)
    VALUES (${v.usuarioId}, ${v.pmocId}, ${v.localId}, ${v.indice}, ${v.referencia}::date,
      ${v.origem}, ${v.origemId})
    RETURNING id`);
  return (r[0] as { id: string }).id;
}

/** Encerra os vínculos ativos das ocorrências; devolve as visitas de onde elas saíram. */
export async function encerrarVinculos(
  tx: Tx,
  ocorrencias: readonly string[],
  motivo: "DIVISAO" | "MOVIDA_PARA_OUTRA_VISITA",
  usuarioId: string | null,
): Promise<string[]> {
  if (ocorrencias.length === 0) return [];
  const r = (await tx.execute(sql`UPDATE visit_occurrence SET removed_at = now(),
      removed_by_user_id = ${usuarioId}, removal_reason = ${motivo}
    WHERE occurrence_id IN ${lista(ocorrencias)} AND removed_at IS NULL
    RETURNING visit_id AS id`)) as unknown as { id: string }[];
  return [...new Set(r.map((x) => x.id))];
}

/** Vínculos novos; o índice único parcial garante uma visita ativa por ocorrência (RN-061). */
export async function vincular(
  tx: Tx,
  visitaId: string,
  ocorrencias: readonly string[],
): Promise<void> {
  if (ocorrencias.length === 0) return;
  await tx.execute(sql`INSERT INTO visit_occurrence (visit_id, occurrence_id)
    SELECT ${visitaId}::uuid, o FROM ${lista(ocorrencias)} AS x(o)`);
}

/** Das visitas dadas, as vivas que ficaram sem vínculo ativo, travadas. */
export async function visitasEsvaziadas(tx: Tx, ids: readonly string[]): Promise<VisitaDaAgenda[]> {
  if (ids.length === 0) return [];
  return (await tx.execute(sql`SELECT ${colunasAgenda}
    FROM visit v JOIN site s ON s.id = v.site_id
    LEFT JOIN app_user t ON t.id = v.technician_user_id
    WHERE v.id IN ${lista(ids)} AND v.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM visit_occurrence vo
        WHERE vo.visit_id = v.id AND vo.removed_at IS NULL)
    FOR UPDATE OF v`)) as unknown as VisitaDaAgenda[];
}

/** 03 `visit` [L]: exclusão lógica da `A_AGENDAR` vazia (inferido de RN-065). */
export async function excluirVisitaVazia(
  tx: Tx,
  id: string,
  usuarioId: string | null,
  motivo: string,
): Promise<void> {
  await tx.execute(sql`UPDATE visit SET deleted_at = now(), deleted_by_user_id = ${usuarioId},
      deletion_reason = ${motivo}
    WHERE id = ${id} AND status = 'A_AGENDAR' AND deleted_at IS NULL`);
}

/** `AGENDADA` vazia → `CANCELADA` automática (`cancelled_by_user_id` nulo; inferido de RN-065). */
export async function cancelarVisitaVazia(tx: Tx, id: string, motivo: string): Promise<void> {
  await tx.execute(sql`UPDATE visit SET status = 'CANCELADA', cancelled_at = now(),
      cancellation_reason = ${motivo}
    WHERE id = ${id} AND status = 'AGENDADA' AND deleted_at IS NULL`);
}

export interface OcorrenciaParaEscolher {
  ocorrenciaId: string;
  equipamentoId: string;
  tag: string;
  tipo: string;
  ambiente: string;
  atividade: string;
  /** `reference_month` da ocorrência (`YYYY-MM-DD`). */
  mes: string;
  estado: "PREVISTA" | "PENDENTE";
  /** Visita não iniciada em que ela está hoje (incluir pendências tira de lá, RN-064). */
  visitaAtualId: string | null;
  visitaAtualData: string | null;
}

const colunasEscolha = sql.raw(`o.id AS "ocorrenciaId", e.id AS "equipamentoId", e.tag,
  et.name AS tipo, e.location_description AS ambiente, a.title AS atividade,
  to_char(o.reference_month, 'YYYY-MM-DD') AS mes, o.status AS estado`);

const juntarEscolha = sql.raw(`JOIN equipment e ON e.id = o.equipment_id
  JOIN equipment_type et ON et.id = e.equipment_type_id
  JOIN pmoc_activity a ON a.id = o.pmoc_activity_id`);

/**
 * FL-10 incluir pendências (RN-064, D-06 a): ocorrências `PENDENTE` do PMOC que não estão nesta visita
 * nem numa visita já iniciada; as que estão numa visita não iniciada vêm com ela.
 */
export async function pendenciasIncluiveis(
  tx: Tx,
  pmocId: string,
  visitaId: string,
): Promise<OcorrenciaParaEscolher[]> {
  return (await tx.execute(sql`SELECT ${colunasEscolha},
      va.id AS "visitaAtualId", to_char(va.scheduled_date, 'YYYY-MM-DD') AS "visitaAtualData"
    FROM occurrence o
    ${juntarEscolha}
    LEFT JOIN visit_occurrence vo ON vo.occurrence_id = o.id AND vo.removed_at IS NULL
    LEFT JOIN visit va ON va.id = vo.visit_id
    WHERE o.pmoc_id = ${pmocId} AND o.status = 'PENDENTE'
      AND (va.id IS NULL OR (va.id <> ${visitaId} AND va.status IN ('A_AGENDAR', 'AGENDADA')))
    ORDER BY o.reference_month, e.tag, a.display_order, a.id`)) as unknown as OcorrenciaParaEscolher[];
}

/** RN-063: ocorrências do mês do PMOC (`PREVISTA` ou `PENDENTE`) sem visita ativa. */
export async function ocorrenciasLivresDoMes(
  tx: Tx,
  pmocId: string,
  indice: number,
): Promise<OcorrenciaParaEscolher[]> {
  return (await tx.execute(sql`SELECT ${colunasEscolha},
      NULL::uuid AS "visitaAtualId", NULL::text AS "visitaAtualData"
    FROM occurrence o
    ${juntarEscolha}
    WHERE o.pmoc_id = ${pmocId} AND o.month_index = ${indice}
      AND o.status IN ('PREVISTA', 'PENDENTE')
      AND NOT EXISTS (SELECT 1 FROM visit_occurrence vo
        WHERE vo.occurrence_id = o.id AND vo.removed_at IS NULL)
    ORDER BY e.tag, a.display_order, a.id`)) as unknown as OcorrenciaParaEscolher[];
}

export interface LocalParaAvulsa {
  localId: string;
  localCodigo: string;
  localNome: string;
  clienteNome: string;
  pmocId: string;
  /** Meses do PMOC com ocorrências (`indice`, `referencia` `YYYY-MM-DD`). */
  meses: { indice: number; referencia: string }[];
}

/** TL-130 "Nova visita avulsa": locais com PMOC emitido vivo (`EMITIDO` ou `ASSINADO_CLIENTE`). */
export async function locaisParaAvulsa(tx: Tx): Promise<LocalParaAvulsa[]> {
  return (await tx.execute(sql`SELECT s.id AS "localId", s.code AS "localCodigo",
      s.name AS "localNome", coalesce(c.trade_name, c.legal_name) AS "clienteNome",
      p.id AS "pmocId",
      coalesce((SELECT jsonb_agg(jsonb_build_object('indice', m.month_index,
          'referencia', to_char(m.reference_month, 'YYYY-MM-DD')) ORDER BY m.month_index)
        FROM (SELECT DISTINCT o.month_index, o.reference_month FROM occurrence o
          WHERE o.pmoc_id = p.id) m), '[]'::jsonb) AS meses
    FROM pmoc p
    JOIN contract k ON k.id = p.contract_id AND k.deleted_at IS NULL
    JOIN site s ON s.id = k.site_id AND s.deleted_at IS NULL
    JOIN client c ON c.id = s.client_id
    WHERE p.deleted_at IS NULL AND p.status IN ('EMITIDO', 'ASSINADO_CLIENTE')
    ORDER BY lower(c.legal_name), s.code`)) as unknown as LocalParaAvulsa[];
}

/** PMOC emitido vivo do local, para a visita avulsa (o mesmo filtro de `locaisParaAvulsa`). */
export async function pmocEmitidoDoLocal(
  tx: Tx,
  localId: string,
): Promise<{ pmocId: string; localNome: string } | null> {
  const r = await tx.execute(sql`SELECT p.id AS "pmocId", s.name AS "localNome"
    FROM pmoc p
    JOIN contract k ON k.id = p.contract_id AND k.deleted_at IS NULL
    JOIN site s ON s.id = k.site_id AND s.deleted_at IS NULL
    WHERE s.id = ${localId} AND p.deleted_at IS NULL
      AND p.status IN ('EMITIDO', 'ASSINADO_CLIENTE')
    FOR SHARE OF p`);
  return (r[0] as { pmocId: string; localNome: string } | undefined) ?? null;
}

/** Mês de referência do PMOC (`reference_month` das ocorrências daquele índice). */
export async function referenciaDoMes(
  tx: Tx,
  pmocId: string,
  indice: number,
): Promise<string | null> {
  const r = await tx.execute(sql`SELECT to_char(reference_month, 'YYYY-MM-DD') AS referencia
    FROM occurrence WHERE pmoc_id = ${pmocId} AND month_index = ${indice} LIMIT 1`);
  return (r[0] as { referencia: string } | undefined)?.referencia ?? null;
}

/** Trava as visitas dadas que continuam não iniciadas; devolve quantas são. */
export async function travarNaoIniciadas(tx: Tx, ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const r = await tx.execute(sql`SELECT id FROM visit
    WHERE id IN ${lista(ids)} AND deleted_at IS NULL AND status IN ('A_AGENDAR', 'AGENDADA')
    FOR UPDATE`);
  return r.length;
}

/** Abas da TL-301 (DFT-15): `A_AGENDAR` nunca aparece (sem data). */
export type AbaDoPortal = "PROXIMAS" | "REALIZADAS" | "CANCELADAS";

export interface VisitaDoPortal {
  id: string;
  estado: EstadoVisita;
  data: string | null;
  horario: string | null;
  dataDeExecucao: string | null;
  mesDeReferencia: string;
  localNome: string;
  /** Técnico atribuído; na aba Realizadas, o executor (app_nomes_da_visita, 0023). */
  tecnico: string | null;
  /** `visit_report.id` quando há versão enviada (TL-305); `null` sem versão visível (DFT-16). */
  relatorioId: string | null;
  /** PDF do comprovante de visita (AF-10). */
  comprovanteArquivoId: string | null;
}

const ESTADOS_DA_ABA: Record<AbaDoPortal, string[]> = {
  PROXIMAS: ["AGENDADA", "EM_ANDAMENTO"],
  REALIZADAS: ["REGISTRADA"],
  CANCELADAS: ["CANCELADA"],
};

/**
 * TL-300 "Próximas visitas" e TL-301 (RF-32.1; DFT-15; CA-32.1): visitas do cliente da requisição (a
 * RLS limita, RN-161), por aba e local. Próximas pela data agendada; as demais, da mais recente.
 */
export async function visitasDoPortal(
  tx: Tx,
  f: { aba: AbaDoPortal; localId: string | null; limite: number; deslocamento: number },
): Promise<{ total: number; linhas: VisitaDoPortal[] }> {
  const estados = ESTADOS_DA_ABA[f.aba];
  const filtro = sql`v.deleted_at IS NULL
    AND v.status IN (SELECT jsonb_array_elements_text(${JSON.stringify(estados)}::jsonb))
    ${f.localId ? sql`AND v.site_id = ${f.localId}` : sql``}`;
  const ordem =
    f.aba === "PROXIMAS"
      ? sql`v.scheduled_date, v.scheduled_time NULLS LAST, v.id`
      : f.aba === "REALIZADAS"
        ? sql`v.execution_date DESC, v.id`
        : sql`v.scheduled_date DESC NULLS LAST, v.cancelled_at DESC, v.id`;
  const [t] = (await tx.execute(
    sql`SELECT count(*)::int AS total FROM visit v WHERE ${filtro}`,
  )) as unknown as { total: number }[];
  const linhas = (await tx.execute(sql`SELECT v.id, v.status AS estado,
      v.scheduled_date::text AS data, to_char(v.scheduled_time, 'HH24:MI') AS horario,
      v.execution_date::text AS "dataDeExecucao", v.reference_month::text AS "mesDeReferencia",
      s.name AS "localNome",
      CASE WHEN v.status = 'REGISTRADA' THEN coalesce(n.executor, n.tecnico) ELSE n.tecnico END AS tecnico,
      (SELECT r.id FROM visit_report r WHERE r.visit_id = v.id AND EXISTS (
         SELECT 1 FROM visit_report_version rv WHERE rv.visit_report_id = r.id
           AND rv.status IN ('AGUARDANDO_ASSINATURA', 'ASSINADO_CLIENTE'))) AS "relatorioId",
      (SELECT rc.pdf_file_id FROM visit_receipt rc WHERE rc.visit_id = v.id) AS "comprovanteArquivoId"
    FROM visit v
    JOIN site s ON s.id = v.site_id
    LEFT JOIN LATERAL app_nomes_da_visita(v.id) n ON true
    WHERE ${filtro}
    ORDER BY ${ordem}
    LIMIT ${f.limite} OFFSET ${f.deslocamento}`)) as unknown as VisitaDoPortal[];
  return { total: t?.total ?? 0, linhas };
}
