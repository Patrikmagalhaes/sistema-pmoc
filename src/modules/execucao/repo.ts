import "server-only";
import { sql } from "drizzle-orm";
import type { FiltrosDoPainel } from "@/lib/painel";
import type { Tx } from "@/server/db";
import type { MotivoDeRevisao } from "./domain/resolveConflict";

/** MOD-03: único arquivo do módulo `execucao` que fala com o banco. Sempre dentro de `withTransaction`. */

// ---------------------------------------------------------------- aparelho (03 §2.11 `device`)

/**
 * Registra o aparelho na primeira chamada e atualiza versão e descrição nas seguintes. Devolve
 * `false` se o mesmo `id` já pertence a outro usuário (o servidor recusa com 409, 03 §2.11).
 */
export async function registrarAparelho(
  tx: Tx,
  a: { id: string; userId: string; versao: string; descricao: string | null },
): Promise<boolean> {
  const r = await tx.execute(sql`INSERT INTO device (id, user_id, app_version, label)
    VALUES (${a.id}, ${a.userId}, ${a.versao}, ${a.descricao})
    ON CONFLICT (id) DO UPDATE SET app_version = EXCLUDED.app_version,
      label = coalesce(EXCLUDED.label, device.label)
    WHERE device.user_id = EXCLUDED.user_id
    RETURNING id`);
  return r.length > 0;
}

/** Fila informada pelo aparelho no push (AF-03; decisão C3) e hora da última sincronização. */
export async function atualizarFilaDoAparelho(
  tx: Tx,
  id: string,
  f: { pendentes: number; maisAntigaEm: string | null; sincronizou: boolean },
): Promise<void> {
  await tx.execute(sql`UPDATE device SET pending_operations = ${f.pendentes},
      oldest_pending_at = ${f.maisAntigaEm}::timestamptz,
      last_sync_at = CASE WHEN ${f.sincronizou} THEN now() ELSE last_sync_at END
    WHERE id = ${id}`);
}

export async function marcarSincronizado(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`UPDATE device SET last_sync_at = now() WHERE id = ${id}`);
}

// ---------------------------------------------------------------- janela do técnico (05 §6.7)

export interface VisitaNaJanela {
  id: string;
  /** Maior hora de alteração da visita e do que ela carrega (para o `pull` por cursor). */
  versao: string;
}

/**
 * Visitas do técnico no aparelho (05 §6.2): `AGENDADA` com data entre `de` e `ate` e todas as
 * `EM_ANDAMENTO`. Datas `YYYY-MM-DD` de São Paulo.
 */
export async function janelaDoTecnico(
  tx: Tx,
  tecnicoId: string,
  de: string,
  ate: string,
): Promise<VisitaNaJanela[]> {
  const r = await tx.execute(sql`SELECT v.id,
      greatest(v.updated_at, s.updated_at,
        (SELECT max(greatest(vo.created_at, coalesce(vo.removed_at, vo.created_at), o.updated_at,
                e.updated_at, pa.updated_at))
           FROM visit_occurrence vo
           JOIN occurrence o ON o.id = vo.occurrence_id
           JOIN equipment e ON e.id = o.equipment_id
           JOIN pmoc_activity pa ON pa.id = o.pmoc_activity_id
          WHERE vo.visit_id = v.id),
        (SELECT max(updated_at) FROM occurrence_record WHERE visit_id = v.id),
        (SELECT max(updated_at) FROM visit_equipment_note WHERE visit_id = v.id),
        (SELECT max(updated_at) FROM photo WHERE visit_id = v.id),
        (SELECT created_at FROM visit_receipt WHERE visit_id = v.id)) AS versao
    FROM visit v JOIN site s ON s.id = v.site_id
    WHERE v.technician_user_id = ${tecnicoId} AND v.deleted_at IS NULL
      AND (v.status = 'EM_ANDAMENTO'
        OR (v.status = 'AGENDADA' AND v.scheduled_date BETWEEN ${de}::date AND ${ate}::date))
    ORDER BY v.scheduled_date, v.scheduled_time NULLS LAST, v.id`);
  return (r as unknown as { id: string; versao: Date | string }[]).map((x) => ({
    id: x.id,
    versao: new Date(x.versao).toISOString(),
  }));
}

/** Cursor do próximo `pull`: hora do banco menos uma folga para transações ainda abertas. */
export async function cursorAgora(tx: Tx, folgaSegundos: number): Promise<string> {
  const r = await tx.execute(sql`SELECT now() - make_interval(secs => ${folgaSegundos}) AS c`);
  return new Date((r[0] as { c: Date | string }).c).toISOString();
}

export interface VisitaDoAparelho {
  id: string;
  rowVersion: number;
  estado: "AGENDADA" | "EM_ANDAMENTO";
  /** Agenda atual (vai em cada operação como `agendaVista`, CF-01). */
  agenda: { tecnicoId: string; data: string; horario: string | null };
  mesReferencia: string;
  iniciadaEm: string | null;
  local: {
    id: string;
    codigo: string;
    nome: string;
    telefone: string | null;
    logradouro: string;
    numero: string | null;
    complemento: string | null;
    bairro: string | null;
    cidade: string;
    uf: string;
    cep: string;
  };
  equipamentos: {
    id: string;
    tag: string;
    tipo: string;
    grupo: string;
    ambiente: string;
    marca: string | null;
    modelo: string | null;
    ativo: boolean;
  }[];
  /** Ocorrências com vínculo ativo na visita, na ordem RN-051. */
  atividades: {
    ocorrenciaId: string;
    equipamentoId: string;
    titulo: string;
    natureza: "VERIFICACAO" | "MEDICAO";
    unidade: string | null;
    exigeFoto: boolean;
    estado: string;
    /** `YYYY-MM-DD`, 1º dia do mês da ocorrência (etiqueta "Pendente de {mês}", RN-064). */
    mesReferencia: string;
  }[];
  registros: {
    id: string;
    ocorrenciaId: string;
    resultado: "OK" | "NOK" | null;
    valorMedido: number | null;
    requerCorretiva: boolean;
    observacao: string | null;
    rowVersion: number;
  }[];
  observacoes: { id: string; equipamentoId: string; observacao: string; rowVersion: number }[];
  fotos: {
    id: string;
    equipamentoId: string;
    ocorrenciaId: string | null;
    legenda: string | null;
  }[];
  comprovanteEnviadoEm: string | null;
}

/** Dados das visitas para o aparelho (05 §6.2): local, equipamentos, atividades e o já gravado. */
export async function visitasParaOAparelho(tx: Tx, ids: string[]): Promise<VisitaDoAparelho[]> {
  if (ids.length === 0) return [];
  const r = await tx.execute(sql`SELECT v.id, v.row_version AS "rowVersion", v.status AS estado,
      json_build_object('tecnicoId', v.technician_user_id,
        'data', to_char(v.scheduled_date, 'YYYY-MM-DD'),
        'horario', to_char(v.scheduled_time, 'HH24:MI')) AS agenda,
      to_char(v.reference_month, 'YYYY-MM-DD') AS "mesReferencia",
      v.started_at AS "iniciadaEm",
      json_build_object('id', s.id, 'codigo', s.code, 'nome', s.name, 'telefone', s.phone,
        'logradouro', s.address_street, 'numero', s.address_number,
        'complemento', s.address_complement, 'bairro', s.address_neighborhood,
        'cidade', s.address_city, 'uf', s.address_state, 'cep', s.address_zip) AS local,
      coalesce((SELECT json_agg(json_build_object('id', e.id, 'tag', e.tag, 'tipo', et.name,
            'grupo', eg.name, 'ambiente', e.location_description, 'marca', e.brand,
            'modelo', e.model, 'ativo', e.status = 'ATIVO') ORDER BY e.tag)
          FROM equipment e
          JOIN equipment_type et ON et.id = e.equipment_type_id
          JOIN equipment_group eg ON eg.id = e.equipment_group_id
         WHERE e.id IN (SELECT o.equipment_id FROM visit_occurrence vo
                          JOIN occurrence o ON o.id = vo.occurrence_id
                         WHERE vo.visit_id = v.id AND vo.removed_at IS NULL)), '[]') AS equipamentos,
      coalesce((SELECT json_agg(json_build_object('ocorrenciaId', o.id,
            'equipamentoId', o.equipment_id, 'titulo', pa.title, 'natureza', pa.nature,
            'unidade', pa.unit, 'exigeFoto', pa.requires_photo, 'estado', o.status,
            'mesReferencia', to_char(o.reference_month, 'YYYY-MM-DD'))
            ORDER BY e.tag, pa.display_order, o.month_index)
          FROM visit_occurrence vo
          JOIN occurrence o ON o.id = vo.occurrence_id
          JOIN equipment e ON e.id = o.equipment_id
          JOIN pmoc_activity pa ON pa.id = o.pmoc_activity_id
         WHERE vo.visit_id = v.id AND vo.removed_at IS NULL), '[]') AS atividades,
      coalesce((SELECT json_agg(json_build_object('id', r.id, 'ocorrenciaId', r.occurrence_id,
            'resultado', r.result, 'valorMedido', r.measured_value,
            'requerCorretiva', r.requires_corrective, 'observacao', r.observation,
            'rowVersion', r.row_version))
          FROM occurrence_record r WHERE r.visit_id = v.id), '[]') AS registros,
      coalesce((SELECT json_agg(json_build_object('id', n.id, 'equipamentoId', n.equipment_id,
            'observacao', n.observation, 'rowVersion', n.row_version))
          FROM visit_equipment_note n WHERE n.visit_id = v.id), '[]') AS observacoes,
      coalesce((SELECT json_agg(json_build_object('id', p.id, 'equipamentoId', p.equipment_id,
            'ocorrenciaId', p.occurrence_id, 'legenda', p.caption) ORDER BY p.created_at)
          FROM photo p WHERE p.visit_id = v.id AND p.deleted_at IS NULL), '[]') AS fotos,
      (SELECT created_at FROM visit_receipt WHERE visit_id = v.id) AS "comprovanteEnviadoEm"
    FROM visit v JOIN site s ON s.id = v.site_id
    WHERE v.id IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid)
    ORDER BY v.scheduled_date, v.scheduled_time NULLS LAST, v.id`);
  return (r as unknown as VisitaDoAparelho[]).map((v) => ({
    ...v,
    iniciadaEm: v.iniciadaEm ? new Date(v.iniciadaEm).toISOString() : null,
    comprovanteEnviadoEm: v.comprovanteEnviadoEm
      ? new Date(v.comprovanteEnviadoEm).toISOString()
      : null,
    registros: v.registros.map((x) => ({
      ...x,
      valorMedido: x.valorMedido === null ? null : Number(x.valorMedido),
    })),
  }));
}

/** TL-200 aba "Finalizadas": visita registrada que o técnico finalizou (RN-165, decisão B12). */
export interface VisitaFinalizadaDoTecnico {
  id: string;
  /** `execution_date` (`YYYY-MM-DD`). */
  dataDeExecucao: string;
  local: { codigo: string; nome: string; bairro: string | null; cidade: string; uf: string };
  equipamentos: number;
  /** `visit_report.status` ("Relatório não enviado" = `RASCUNHO`). */
  relatorio: "RASCUNHO" | "AGUARDANDO_ASSINATURA" | "ASSINADO_CLIENTE" | null;
}

/** Sem limite de tempo (B12), da mais recente para a mais antiga, em páginas. */
export async function finalizadasDoTecnico(
  tx: Tx,
  tecnicoId: string,
  p: { limite: number; deslocamento: number },
): Promise<VisitaFinalizadaDoTecnico[]> {
  const r = await tx.execute(sql`SELECT v.id,
      to_char(v.execution_date, 'YYYY-MM-DD') AS "dataDeExecucao",
      json_build_object('codigo', s.code, 'nome', s.name, 'bairro', s.address_neighborhood,
        'cidade', s.address_city, 'uf', s.address_state) AS local,
      (SELECT count(DISTINCT o.equipment_id)::int FROM visit_occurrence vo
         JOIN occurrence o ON o.id = vo.occurrence_id
        WHERE vo.visit_id = v.id AND vo.removed_at IS NULL) AS equipamentos,
      vr.status AS relatorio
    FROM visit v
    JOIN site s ON s.id = v.site_id
    LEFT JOIN visit_report vr ON vr.visit_id = v.id
    WHERE v.status = 'REGISTRADA' AND v.finalized_by_user_id = ${tecnicoId}
      AND v.deleted_at IS NULL
    ORDER BY v.execution_date DESC, v.finished_at DESC, v.id
    LIMIT ${p.limite} OFFSET ${p.deslocamento}`);
  return r as unknown as VisitaFinalizadaDoTecnico[];
}

/** Texto padrão vigente (maior versão; 03 §2.11 `standard_text`). */
export async function textoVigente(
  tx: Tx,
  codigo: "TERMO_COMPROVANTE",
): Promise<{ versao: number; texto: string } | null> {
  const r = await tx.execute(sql`SELECT version AS versao, body AS texto FROM standard_text
    WHERE code = ${codigo} ORDER BY version DESC LIMIT 1`);
  return (r[0] as { versao: number; texto: string } | undefined) ?? null;
}

// ---------------------------------------------------------------- idempotência (03 §2.11; DM-22)

export type ChaveReservada =
  | { tipo: "NOVA" }
  | {
      tipo: "EXISTENTE";
      userId: string;
      operacao: string;
      sha256: string;
      status: number;
      resposta: unknown;
    };

/**
 * Reserva a chave na transação da operação. Duas requisições com a mesma chave: a segunda espera
 * a primeira terminar (índice único) e então lê a resposta gravada.
 */
export async function reservarChave(
  tx: Tx,
  c: { chave: string; userId: string; operacao: string; sha256: string; diasDeValidade: number },
): Promise<ChaveReservada> {
  const r = await tx.execute(sql`INSERT INTO idempotency_key (key, user_id, operation,
      request_sha256, response_status, expires_at)
    VALUES (${c.chave}, ${c.userId}, ${c.operacao}, ${c.sha256}, 0,
      now() + make_interval(days => ${c.diasDeValidade}))
    ON CONFLICT (key) DO NOTHING RETURNING key`);
  if (r.length > 0) return { tipo: "NOVA" };
  const e = await tx.execute(sql`SELECT user_id AS "userId", operation AS operacao,
      request_sha256 AS sha256, response_status AS status, response_body AS resposta
    FROM idempotency_key WHERE key = ${c.chave}`);
  const x = e[0] as Omit<Extract<ChaveReservada, { tipo: "EXISTENTE" }>, "tipo">;
  return { tipo: "EXISTENTE", ...x };
}

export async function responderChave(
  tx: Tx,
  chave: string,
  status: number,
  resposta: unknown,
): Promise<void> {
  await tx.execute(sql`UPDATE idempotency_key SET response_status = ${status},
      response_body = ${JSON.stringify(resposta)}::jsonb
    WHERE key = ${chave}`);
}

// ---------------------------------------------------------------- estado no servidor (push)

export interface VisitaParaSync {
  id: string;
  estado: "A_AGENDAR" | "AGENDADA" | "EM_ANDAMENTO" | "REGISTRADA" | "CANCELADA";
  tecnicoId: string | null;
  data: string | null;
  horario: string | null;
  /** Dono dos arquivos da visita (AF-06). */
  clienteId: string;
  /** O técnico da sessão é ou já foi o técnico desta visita (histórico TECNICO, RN-070). */
  foiDoTecnico: boolean;
}

/** Visita da operação, travada até o fim da transação. `null` = não existe ou excluída. */
export async function visitaParaSync(
  tx: Tx,
  visitaId: string,
  tecnicoId: string,
): Promise<VisitaParaSync | null> {
  const r = await tx.execute(sql`SELECT v.id, v.status AS estado,
      v.technician_user_id AS "tecnicoId", v.client_id AS "clienteId",
      to_char(v.scheduled_date, 'YYYY-MM-DD') AS data,
      to_char(v.scheduled_time, 'HH24:MI') AS horario,
      (v.technician_user_id = ${tecnicoId} OR EXISTS (
        SELECT 1 FROM visit_schedule_change h
         WHERE h.visit_id = v.id AND h.field = 'TECNICO' AND h.new_value = ${tecnicoId}::text
      )) AS "foiDoTecnico"
    FROM visit v WHERE v.id = ${visitaId} AND v.deleted_at IS NULL
    FOR UPDATE OF v`);
  return (r[0] as VisitaParaSync | undefined) ?? null;
}

export interface OcorrenciaParaSync {
  /** Vínculo ativo com esta visita. */
  naVisita: boolean;
  estado: "NAO_PREVISTA" | "PREVISTA" | "PENDENTE" | "OK" | "NOK";
  equipamentoId: string;
  equipamentoAtivo: boolean;
  natureza: "VERIFICACAO" | "MEDICAO";
  registro: { id: string; finalizado: boolean } | null;
}

/**
 * Ocorrência que esteve (ou está) nesta visita. `null` = nunca esteve: o aparelho não pode gravar
 * nela (a resposta é 404, como recurso alheio, RN-162).
 */
export async function ocorrenciaParaSync(
  tx: Tx,
  visitaId: string,
  ocorrenciaId: string,
): Promise<OcorrenciaParaSync | null> {
  const r = await tx.execute(sql`SELECT
      EXISTS (SELECT 1 FROM visit_occurrence vo WHERE vo.visit_id = ${visitaId}
               AND vo.occurrence_id = o.id AND vo.removed_at IS NULL) AS "naVisita",
      o.status AS estado, e.id AS "equipamentoId", e.status = 'ATIVO' AS "equipamentoAtivo",
      pa.nature AS natureza,
      (SELECT json_build_object('id', r.id, 'finalizado', r.finalized_at IS NOT NULL)
         FROM occurrence_record r WHERE r.occurrence_id = o.id) AS registro
    FROM occurrence o
    JOIN equipment e ON e.id = o.equipment_id
    JOIN pmoc_activity pa ON pa.id = o.pmoc_activity_id
    WHERE o.id = ${ocorrenciaId}
      AND EXISTS (SELECT 1 FROM visit_occurrence vo
                   WHERE vo.visit_id = ${visitaId} AND vo.occurrence_id = o.id)
    FOR UPDATE OF o`);
  return (r[0] as OcorrenciaParaSync | undefined) ?? null;
}

/**
 * Equipamento que tem (ou teve) ocorrência nesta visita, com a observação já gravada. `null` = não
 * é da visita (404).
 */
export async function equipamentoParaSync(
  tx: Tx,
  visitaId: string,
  equipamentoId: string,
): Promise<{ ativo: boolean; observacaoId: string | null } | null> {
  const r = await tx.execute(sql`SELECT e.status = 'ATIVO' AS ativo,
      (SELECT n.id FROM visit_equipment_note n
        WHERE n.visit_id = ${visitaId} AND n.equipment_id = e.id) AS "observacaoId"
    FROM equipment e
    WHERE e.id = ${equipamentoId}
      AND EXISTS (SELECT 1 FROM visit_occurrence vo JOIN occurrence o ON o.id = vo.occurrence_id
                   WHERE vo.visit_id = ${visitaId} AND o.equipment_id = e.id)`);
  return (r[0] as { ativo: boolean; observacaoId: string | null } | undefined) ?? null;
}

/** Foto viva da visita, com o equipamento. `null` = não é desta visita ou já excluída. */
export async function fotoParaSync(
  tx: Tx,
  visitaId: string,
  fotoId: string,
): Promise<{ equipamentoAtivo: boolean } | null> {
  const r = await tx.execute(sql`SELECT e.status = 'ATIVO' AS "equipamentoAtivo"
    FROM photo p JOIN equipment e ON e.id = p.equipment_id
    WHERE p.id = ${fotoId} AND p.visit_id = ${visitaId} AND p.deleted_at IS NULL
    FOR UPDATE OF p`);
  return (r[0] as { equipamentoAtivo: boolean } | undefined) ?? null;
}

// ---------------------------------------------------------------- gravações (push)

/** RN-080: `AGENDADA` → `EM_ANDAMENTO`; `started_at` é a hora do servidor; a do aparelho é informativa. */
export async function iniciarVisita(
  tx: Tx,
  visitaId: string,
  tecnicoId: string,
  horaAparelho: string,
): Promise<number> {
  const r = await tx.execute(sql`UPDATE visit SET status = 'EM_ANDAMENTO', started_at = now(),
      started_by_user_id = ${tecnicoId}, device_started_at = ${horaAparelho}::timestamptz,
      updated_by_user_id = ${tecnicoId}
    WHERE id = ${visitaId} AND status = 'AGENDADA' RETURNING row_version`);
  return (r[0] as { row_version: number }).row_version;
}

/**
 * Registro em rascunho (RN-084), um por ocorrência (DM-06). O `id` do aparelho vale só na criação;
 * natureza e unidade vêm do plano (trigger da migração 0020).
 */
export async function gravarRegistro(
  tx: Tx,
  g: {
    id: string;
    ocorrenciaId: string;
    visitaId: string;
    natureza: "VERIFICACAO" | "MEDICAO";
    resultado: "OK" | "NOK" | null;
    valorMedido: number | null;
    requerCorretiva: boolean;
    observacao: string | null;
    horaAparelho: string;
    tecnicoId: string;
  },
): Promise<{ id: string; rowVersion: number }> {
  const r = await tx.execute(sql`INSERT INTO occurrence_record (id, occurrence_id, visit_id,
      result, activity_nature, measured_value, requires_corrective, observation, source,
      device_updated_at, created_by_user_id, updated_by_user_id)
    VALUES (${g.id}, ${g.ocorrenciaId}, ${g.visitaId}, ${g.resultado}, ${g.natureza},
      ${g.valorMedido}, ${g.requerCorretiva}, ${g.observacao}, 'APP_TECNICO',
      ${g.horaAparelho}::timestamptz, ${g.tecnicoId}, ${g.tecnicoId})
    ON CONFLICT (occurrence_id) DO UPDATE SET visit_id = EXCLUDED.visit_id,
      result = EXCLUDED.result, measured_value = EXCLUDED.measured_value,
      requires_corrective = EXCLUDED.requires_corrective, observation = EXCLUDED.observation,
      source = EXCLUDED.source, device_updated_at = EXCLUDED.device_updated_at,
      updated_by_user_id = EXCLUDED.updated_by_user_id
    RETURNING id, row_version AS "rowVersion"`);
  return r[0] as { id: string; rowVersion: number };
}

/** Observação geral do equipamento na visita (RF-21.5), uma por equipamento. */
export async function gravarObservacao(
  tx: Tx,
  g: {
    id: string;
    visitaId: string;
    equipamentoId: string;
    observacao: string;
    horaAparelho: string;
    tecnicoId: string;
  },
): Promise<{ id: string; rowVersion: number }> {
  const r = await tx.execute(sql`INSERT INTO visit_equipment_note (id, visit_id, equipment_id,
      observation, device_updated_at, created_by_user_id, updated_by_user_id)
    VALUES (${g.id}, ${g.visitaId}, ${g.equipamentoId}, ${g.observacao},
      ${g.horaAparelho}::timestamptz, ${g.tecnicoId}, ${g.tecnicoId})
    ON CONFLICT (visit_id, equipment_id) DO UPDATE SET observation = EXCLUDED.observation,
      device_updated_at = EXCLUDED.device_updated_at,
      updated_by_user_id = EXCLUDED.updated_by_user_id
    RETURNING id, row_version AS "rowVersion"`);
  return r[0] as { id: string; rowVersion: number };
}

/** TL-203 e TL-132 "Excluir foto": exclusão lógica (`photo` [L]). */
export async function excluirFoto(
  tx: Tx,
  fotoId: string,
  userId: string,
  motivo = "Excluída pelo técnico no app.",
): Promise<boolean> {
  const r = await tx.execute(sql`UPDATE photo SET deleted_at = now(),
      deleted_by_user_id = ${userId}, updated_by_user_id = ${userId}, deletion_reason = ${motivo}
    WHERE id = ${fotoId} AND deleted_at IS NULL RETURNING id`);
  return r.length > 0;
}

/** 02 §11.2 (AF-03): o que o ADM confere no painel; nada é descartado em silêncio. */
export async function gravarRevisao(
  tx: Tx,
  g: {
    visitaId: string;
    userId: string;
    aparelhoId: string;
    chave: string;
    operacao: string;
    payload: unknown;
    baseRowVersion: number | null;
    motivo: MotivoDeRevisao;
    aplicado: boolean;
  },
): Promise<void> {
  await tx.execute(sql`INSERT INTO sync_review_item (visit_id, user_id, device_id,
      idempotency_key, operation, payload, base_row_version, reason, applied,
      created_by_user_id, updated_by_user_id)
    VALUES (${g.visitaId}, ${g.userId}, ${g.aparelhoId}, ${g.chave}, ${g.operacao},
      ${JSON.stringify(g.payload)}::jsonb, ${g.baseRowVersion}, ${g.motivo}, ${g.aplicado},
      ${g.userId}, ${g.userId})`);
}

// ---------------------------------------------------------------- fotos (RN-185)

/** Uma foto com este id já existe (confirmada antes, viva ou excluída). */
export async function fotoExiste(tx: Tx, fotoId: string): Promise<boolean> {
  const r = await tx.execute(sql`SELECT 1 FROM photo WHERE id = ${fotoId}`);
  return r.length > 0;
}

/** Fotos vivas do equipamento na visita (limite de 10, RN-185). */
export async function fotosDoEquipamento(
  tx: Tx,
  visitaId: string,
  equipamentoId: string,
): Promise<number> {
  const r = await tx.execute(sql`SELECT count(*)::int AS n FROM photo
    WHERE visit_id = ${visitaId} AND equipment_id = ${equipamentoId} AND deleted_at IS NULL`);
  return (r[0] as { n: number }).n;
}

/** `photo` (03 §2.8); `captured_at` é a hora do aparelho (RNF-11; 06 INT-20). */
export async function inserirFoto(
  tx: Tx,
  f: {
    id: string;
    visitaId: string;
    equipamentoId: string;
    ocorrenciaId: string | null;
    arquivoId: string;
    capturadaEm: string | null;
    legenda: string | null;
    tecnicoId: string;
  },
): Promise<void> {
  await tx.execute(sql`INSERT INTO photo (id, visit_id, equipment_id, occurrence_id, file_id,
      captured_at, caption, created_by_user_id, updated_by_user_id)
    VALUES (${f.id}, ${f.visitaId}, ${f.equipamentoId}, ${f.ocorrenciaId}, ${f.arquivoId},
      ${f.capturadaEm}::timestamptz, ${f.legenda}, ${f.tecnicoId}, ${f.tecnicoId})`);
}

// ---------------------------------------------------------------- comprovante (RN-189; AF-10)

/** Hora do banco nesta transação (`now()`, a mesma de `created_at`; 06 INT-20). */
export async function agoraNoBanco(tx: Tx): Promise<Date> {
  const r = await tx.execute(sql`SELECT now() AS agora`);
  return new Date((r[0] as { agora: Date | string }).agora);
}

/** Texto de uma versão de um texto padrão (03 §2.11 `standard_text`). */
export async function textoDaVersao(
  tx: Tx,
  codigo: "TERMO_COMPROVANTE",
  versao: number,
): Promise<string | null> {
  const r = await tx.execute(sql`SELECT body AS texto FROM standard_text
    WHERE code = ${codigo} AND version = ${versao}`);
  return (r[0] as { texto: string } | undefined)?.texto ?? null;
}

/** Comprovante já recebido da visita (um por visita, 03 §2.11). */
export async function comprovanteDaVisita(
  tx: Tx,
  visitaId: string,
): Promise<{ sha256: string; responsavel: string; assinadoEm: string } | null> {
  const r = await tx.execute(sql`SELECT content_sha256 AS sha256, signer_name AS responsavel,
      device_signed_at AS "assinadoEm"
    FROM visit_receipt WHERE visit_id = ${visitaId}`);
  const c = r[0] as { sha256: string; responsavel: string; assinadoEm: Date | string } | undefined;
  return c ? { ...c, assinadoEm: new Date(c.assinadoEm).toISOString() } : null;
}

/** `visit_receipt` (03 §2.11); `client_id` vem da visita (trigger, AF-06); `created_at` = `now()`. */
export async function inserirComprovante(
  tx: Tx,
  c: {
    visitaId: string;
    tecnicoId: string;
    responsavel: string;
    assinaturaArquivoId: string;
    conteudo: unknown;
    sha256: string;
    termoVersao: number;
    assinadoEm: string;
    pdfArquivoId: string;
  },
): Promise<void> {
  await tx.execute(sql`INSERT INTO visit_receipt (created_by_user_id, visit_id, signer_name,
      signature_image_file_id, content_snapshot, content_sha256, acceptance_text_version,
      device_signed_at, pdf_file_id)
    VALUES (${c.tecnicoId}, ${c.visitaId}, ${c.responsavel}, ${c.assinaturaArquivoId},
      ${JSON.stringify(c.conteudo)}::jsonb, ${c.sha256}, ${c.termoVersao},
      ${c.assinadoEm}::timestamptz, ${c.pdfArquivoId})`);
}

// ---------------------------------------------------------------- finalização (RN-085, RN-086)

export interface VisitaParaFinalizar {
  estado: VisitaParaSync["estado"];
  tecnicoId: string | null;
  canal: "APP_TECNICO" | "PAINEL_ADM" | null;
  finalizadaPor: string | null;
  rowVersion: number;
  dataDeExecucao: string | null;
}

/** Visita a finalizar, travada até o fim da transação. `null` = não existe ou excluída. */
export async function visitaParaFinalizar(
  tx: Tx,
  visitaId: string,
): Promise<VisitaParaFinalizar | null> {
  const r = await tx.execute(sql`SELECT status AS estado, technician_user_id AS "tecnicoId",
      finalization_channel AS canal, finalized_by_user_id AS "finalizadaPor",
      row_version AS "rowVersion", to_char(execution_date, 'YYYY-MM-DD') AS "dataDeExecucao"
    FROM visit WHERE id = ${visitaId} AND deleted_at IS NULL
    FOR UPDATE`);
  return (r[0] as VisitaParaFinalizar | undefined) ?? null;
}

export interface DadosDaFinalizacao {
  /** Ocorrências com vínculo ativo na visita, na ordem RN-051, com o que a atividade exige. */
  atividades: {
    ocorrenciaId: string;
    equipamentoId: string;
    natureza: "VERIFICACAO" | "MEDICAO";
    exigeFoto: boolean;
    estado: string;
  }[];
  /** Registro de cada uma dessas ocorrências (DM-06: um por ocorrência). */
  registros: {
    ocorrenciaId: string;
    resultado: "OK" | "NOK" | null;
    valorMedido: number | null;
    requerCorretiva: boolean;
    observacao: string | null;
  }[];
  /** Fotos vivas por equipamento na visita (RN-185). */
  fotos: { equipamentoId: string; n: number }[];
}

/** O que a finalização confere no servidor (RN-085, E-11.13). */
export async function dadosParaFinalizar(tx: Tx, visitaId: string): Promise<DadosDaFinalizacao> {
  const atividades = await tx.execute(sql`SELECT o.id AS "ocorrenciaId",
      o.equipment_id AS "equipamentoId", pa.nature AS natureza,
      pa.requires_photo AS "exigeFoto", o.status AS estado
    FROM visit_occurrence vo
    JOIN occurrence o ON o.id = vo.occurrence_id
    JOIN equipment e ON e.id = o.equipment_id
    JOIN pmoc_activity pa ON pa.id = o.pmoc_activity_id
    WHERE vo.visit_id = ${visitaId} AND vo.removed_at IS NULL
    ORDER BY e.tag, pa.display_order, o.month_index`);
  const registros = await tx.execute(sql`SELECT r.occurrence_id AS "ocorrenciaId",
      r.result AS resultado, r.measured_value AS "valorMedido",
      r.requires_corrective AS "requerCorretiva", r.observation AS observacao
    FROM occurrence_record r
    JOIN visit_occurrence vo ON vo.occurrence_id = r.occurrence_id
    WHERE vo.visit_id = ${visitaId} AND vo.removed_at IS NULL`);
  const fotos = await tx.execute(sql`SELECT equipment_id AS "equipamentoId", count(*)::int AS n
    FROM photo WHERE visit_id = ${visitaId} AND deleted_at IS NULL
    GROUP BY equipment_id`);
  return {
    atividades: atividades as unknown as DadosDaFinalizacao["atividades"],
    registros: (registros as unknown as DadosDaFinalizacao["registros"]).map((x) => ({
      ...x,
      valorMedido: x.valorMedido === null ? null : Number(x.valorMedido),
    })),
    fotos: fotos as unknown as DadosDaFinalizacao["fotos"],
  };
}

/**
 * RN-086 (FL-11 passo 11): visita → `REGISTRADA` pelo app. `execution_date` = data, em
 * `America/Sao_Paulo`, do início da visita na hora do servidor (`started_at`; 06 INT-20).
 */
export async function registrarVisita(
  tx: Tx,
  visitaId: string,
  tecnicoId: string,
): Promise<{ rowVersion: number; dataDeExecucao: string }> {
  const r = await tx.execute(sql`UPDATE visit SET status = 'REGISTRADA', finished_at = now(),
      finalized_by_user_id = ${tecnicoId}, finalization_channel = 'APP_TECNICO',
      executed_by_user_id = ${tecnicoId},
      execution_date = (started_at AT TIME ZONE 'America/Sao_Paulo')::date,
      updated_by_user_id = ${tecnicoId}
    WHERE id = ${visitaId} AND status = 'EM_ANDAMENTO'
    RETURNING row_version AS "rowVersion", to_char(execution_date, 'YYYY-MM-DD') AS "dataDeExecucao"`);
  return r[0] as { rowVersion: number; dataDeExecucao: string };
}

/**
 * RN-086: finaliza os registros das ocorrências; o trigger da migração 0020 leva cada ocorrência a
 * `OK`/`NOK`. `executed_on` = data de execução da visita (RN-031).
 */
export async function finalizarRegistros(
  tx: Tx,
  ocorrenciaIds: string[],
  finalizadoPor: string,
  dataDeExecucao: string,
  /** Técnico executor: no app é quem finaliza; no painel, o ADM informa (FL-13 passo 2). */
  executorId: string = finalizadoPor,
): Promise<void> {
  if (ocorrenciaIds.length === 0) return;
  await tx.execute(sql`UPDATE occurrence_record SET finalized_at = now(),
      finalized_by_user_id = ${finalizadoPor}, executed_by_user_id = ${executorId},
      executed_on = ${dataDeExecucao}::date, updated_by_user_id = ${finalizadoPor}
    WHERE occurrence_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(ocorrenciaIds)}::jsonb)::uuid)
      AND finalized_at IS NULL`);
}

// ---------------------------------------------------------------- painel do ADM (TL-100; AF-03)

export interface RevisaoAberta {
  id: string;
  rowVersion: number;
  visitaId: string;
  tecnicoNome: string;
  localNome: string;
  clienteNome: string;
  /** `visit.scheduled_date` (`YYYY-MM-DD`) ou `null` se não agendada. */
  visitaData: string | null;
  /** `visit.reference_month` (`YYYY-MM-DD`). */
  visitaReferencia: string;
  operacao: string;
  motivo: MotivoDeRevisao;
  aplicado: boolean;
  /** `created_at`, ISO. */
  recebidoEm: string;
}

/**
 * TL-100 "Sincronização para revisar" (02 §11.2): `sync_review_item` `ABERTO`, do mais antigo para
 * o mais novo. Filtros do RN-117: cliente e local da visita, técnico que enviou e dia (em São Paulo)
 * em que chegou.
 */
export async function revisoesAbertas(
  tx: Tx,
  f: FiltrosDoPainel,
  limite: number,
): Promise<{ total: number; linhas: RevisaoAberta[] }> {
  const recebido = sql`(r.created_at AT TIME ZONE 'America/Sao_Paulo')::date`;
  const conds = [sql`r.status = 'ABERTO'`];
  if (f.clienteId) conds.push(sql`v.client_id = ${f.clienteId}`);
  if (f.localId) conds.push(sql`v.site_id = ${f.localId}`);
  if (f.tecnicoId) conds.push(sql`r.user_id = ${f.tecnicoId}`);
  if (f.de) conds.push(sql`${recebido} >= ${f.de}::date`);
  if (f.ate) conds.push(sql`${recebido} <= ${f.ate}::date`);
  const where = sql.join(conds, sql` AND `);
  const total = (
    (
      await tx.execute(sql`SELECT count(*)::int AS n
      FROM sync_review_item r JOIN visit v ON v.id = r.visit_id WHERE ${where}`)
    )[0] as {
      n: number;
    }
  ).n;
  const linhas = (await tx.execute(sql`SELECT r.id, r.row_version AS "rowVersion",
      r.visit_id AS "visitaId", u.name AS "tecnicoNome", s.name AS "localNome",
      coalesce(c.trade_name, c.legal_name) AS "clienteNome",
      to_char(v.scheduled_date, 'YYYY-MM-DD') AS "visitaData",
      to_char(v.reference_month, 'YYYY-MM-DD') AS "visitaReferencia",
      r.operation AS operacao, r.reason AS motivo, r.applied AS aplicado,
      r.created_at AS "recebidoEm"
    FROM sync_review_item r
    JOIN visit v ON v.id = r.visit_id
    JOIN site s ON s.id = v.site_id
    JOIN client c ON c.id = v.client_id
    JOIN app_user u ON u.id = r.user_id
    WHERE ${where}
    ORDER BY r.created_at, r.id
    LIMIT ${limite}`)) as unknown as RevisaoAberta[];
  return {
    total,
    linhas: linhas.map((l) => ({ ...l, recebidoEm: new Date(l.recebidoEm).toISOString() })),
  };
}

/**
 * "Marcar como resolvido" (03 §2.11): só o item ainda `ABERTO` e na versão vista (UF-07). Nada é
 * reaplicado: o ADM lança pelo painel, se quiser. `false` = não mudou (outro resolveu, versão velha).
 */
export async function resolverRevisao(
  tx: Tx,
  r: { id: string; rowVersion: number; nota: string | null },
  admId: string,
): Promise<boolean> {
  const x = await tx.execute(sql`UPDATE sync_review_item SET status = 'RESOLVIDO',
      resolved_at = now(), resolved_by_user_id = ${admId}, resolution_note = ${r.nota},
      updated_by_user_id = ${admId}
    WHERE id = ${r.id} AND row_version = ${r.rowVersion} AND status = 'ABERTO'
    RETURNING id`);
  return x.length > 0;
}

export async function revisaoExiste(tx: Tx, id: string): Promise<boolean> {
  return (await tx.execute(sql`SELECT 1 FROM sync_review_item WHERE id = ${id}`)).length > 0;
}

export interface AparelhoComEnvioPendente {
  id: string;
  tecnicoNome: string;
  /** `device.label` (ex.: "iPhone · Safari"). */
  aparelho: string | null;
  pendentes: number;
  /** `oldest_pending_at`, ISO (hora do aparelho). */
  pendenteDesde: string;
  /** `last_sync_at`, ISO. */
  ultimaSincronizacao: string | null;
}

/**
 * TL-100 "Técnicos com envio pendente há mais de 24 h" (decisão C3): `device.oldest_pending_at`
 * antes de `limite`. Do aparelho só o técnico se aplica como filtro (RN-117): não tem cliente nem
 * local.
 */
export async function aparelhosComEnvioPendente(
  tx: Tx,
  tecnicoId: string | null,
  antesDe: Date,
  limite: number,
): Promise<{ total: number; linhas: AparelhoComEnvioPendente[] }> {
  const conds = [sql`d.oldest_pending_at < ${antesDe.toISOString()}::timestamptz`];
  if (tecnicoId) conds.push(sql`d.user_id = ${tecnicoId}`);
  const where = sql.join(conds, sql` AND `);
  const total = (
    (await tx.execute(sql`SELECT count(*)::int AS n FROM device d WHERE ${where}`))[0] as {
      n: number;
    }
  ).n;
  const linhas = (await tx.execute(sql`SELECT d.id, u.name AS "tecnicoNome", d.label AS aparelho,
      d.pending_operations AS pendentes, d.oldest_pending_at AS "pendenteDesde",
      d.last_sync_at AS "ultimaSincronizacao"
    FROM device d JOIN app_user u ON u.id = d.user_id
    WHERE ${where}
    ORDER BY d.oldest_pending_at, d.id
    LIMIT ${limite}`)) as unknown as AparelhoComEnvioPendente[];
  return {
    total,
    linhas: linhas.map((l) => ({
      ...l,
      pendenteDesde: new Date(l.pendenteDesde).toISOString(),
      ultimaSincronizacao: l.ultimaSincronizacao
        ? new Date(l.ultimaSincronizacao).toISOString()
        : null,
    })),
  };
}

// ---------------------------------------------------------------- lançamento do ADM (TL-132; RF-29)

export interface CabecalhoDoLancamento {
  id: string;
  rowVersion: number;
  estado: VisitaParaSync["estado"];
  clienteId: string;
  clienteNome: string;
  local: { id: string; codigo: string; nome: string };
  /** `YYYY-MM-DD`, 1º dia do mês de referência. */
  mesReferencia: string;
  /** Técnico atribuído (agenda). */
  tecnico: { id: string; nome: string } | null;
  executorId: string | null;
  /** `execution_date` (`YYYY-MM-DD`). */
  dataDeExecucao: string | null;
  canal: "APP_TECNICO" | "PAINEL_ADM" | null;
  /** `visit_report.status` (HM-6). */
  relatorio: "RASCUNHO" | "AGUARDANDO_ASSINATURA" | "ASSINADO_CLIENTE" | null;
}

/** Cabeçalho do TL-132. `null` = não existe ou excluída. */
export async function cabecalhoDoLancamento(
  tx: Tx,
  visitaId: string,
): Promise<CabecalhoDoLancamento | null> {
  const r = await tx.execute(sql`SELECT v.id, v.row_version AS "rowVersion", v.status AS estado,
      v.client_id AS "clienteId", coalesce(c.trade_name, c.legal_name) AS "clienteNome",
      json_build_object('id', s.id, 'codigo', s.code, 'nome', s.name) AS local,
      to_char(v.reference_month, 'YYYY-MM-DD') AS "mesReferencia",
      CASE WHEN t.id IS NULL THEN NULL ELSE json_build_object('id', t.id, 'nome', t.name) END AS tecnico,
      v.executed_by_user_id AS "executorId",
      to_char(v.execution_date, 'YYYY-MM-DD') AS "dataDeExecucao",
      v.finalization_channel AS canal, vr.status AS relatorio
    FROM visit v
    JOIN site s ON s.id = v.site_id
    JOIN client c ON c.id = v.client_id
    LEFT JOIN app_user t ON t.id = v.technician_user_id
    LEFT JOIN visit_report vr ON vr.visit_id = v.id
    WHERE v.id = ${visitaId} AND v.deleted_at IS NULL`);
  return (r[0] as CabecalhoDoLancamento | undefined) ?? null;
}

export interface FotoDoLancamento {
  id: string;
  equipamentoId: string;
  ocorrenciaId: string | null;
  arquivoId: string;
  legenda: string | null;
  enviadaEm: string;
  enviadaPor: string | null;
}

/** Fotos vivas da visita, com o arquivo para a miniatura (`/api/arquivos/:id`). */
export async function fotosDoLancamento(tx: Tx, visitaId: string): Promise<FotoDoLancamento[]> {
  const r = await tx.execute(sql`SELECT p.id, p.equipment_id AS "equipamentoId",
      p.occurrence_id AS "ocorrenciaId", p.file_id AS "arquivoId", p.caption AS legenda,
      p.created_at AS "enviadaEm", u.name AS "enviadaPor"
    FROM photo p LEFT JOIN app_user u ON u.id = p.created_by_user_id
    WHERE p.visit_id = ${visitaId} AND p.deleted_at IS NULL
    ORDER BY p.created_at, p.id`);
  return (r as unknown as FotoDoLancamento[]).map((f) => ({
    ...f,
    enviadaEm: new Date(f.enviadaEm).toISOString(),
  }));
}

/** DFT-12: qualquer `TECNICO`, ativo ou inativo (a execução pode ser anterior à inativação). */
export async function tecnicosParaExecutor(
  tx: Tx,
): Promise<{ id: string; nome: string; ativo: boolean }[]> {
  return (await tx.execute(sql`SELECT id, name AS nome, status = 'ATIVO' AS ativo FROM app_user
    WHERE role = 'TECNICO' ORDER BY status = 'ATIVO' DESC, lower(name), id`)) as unknown as {
    id: string;
    nome: string;
    ativo: boolean;
  }[];
}

export async function ehTecnico(tx: Tx, userId: string): Promise<boolean> {
  const r = await tx.execute(sql`SELECT 1 FROM app_user WHERE id = ${userId} AND role = 'TECNICO'`);
  return r.length > 0;
}

export interface RegistroDoAdm {
  ocorrenciaId: string;
  visitaId: string;
  natureza: "VERIFICACAO" | "MEDICAO";
  resultado: "OK" | "NOK" | null;
  valorMedido: number | null;
  requerCorretiva: boolean;
  observacao: string | null;
  admId: string;
}

/**
 * Rascunho do ADM (RN-084, RN-090; `source = 'PAINEL_ADM'`). `versao = null`: cria, se ninguém criou
 * antes; senão atualiza só se a versão ainda é a lida e o registro não foi finalizado. `false` =
 * mudou desde a leitura (UF-07; DFT-08).
 */
export async function gravarRascunhoDoAdm(
  tx: Tx,
  g: RegistroDoAdm,
  versao: number | null,
): Promise<boolean> {
  if (versao === null) {
    const r = await tx.execute(sql`INSERT INTO occurrence_record (occurrence_id, visit_id, result,
        activity_nature, measured_value, requires_corrective, observation, source,
        created_by_user_id, updated_by_user_id)
      VALUES (${g.ocorrenciaId}, ${g.visitaId}, ${g.resultado}, ${g.natureza}, ${g.valorMedido},
        ${g.requerCorretiva}, ${g.observacao}, 'PAINEL_ADM', ${g.admId}, ${g.admId})
      ON CONFLICT (occurrence_id) DO NOTHING RETURNING id`);
    return r.length > 0;
  }
  const r = await tx.execute(sql`UPDATE occurrence_record SET visit_id = ${g.visitaId},
      result = ${g.resultado}, measured_value = ${g.valorMedido},
      requires_corrective = ${g.requerCorretiva}, observation = ${g.observacao},
      source = 'PAINEL_ADM', device_updated_at = NULL, updated_by_user_id = ${g.admId}
    WHERE occurrence_id = ${g.ocorrenciaId} AND row_version = ${versao} AND finalized_at IS NULL
    RETURNING id`);
  return r.length > 0;
}

/**
 * Correção de registro finalizado desta visita (FL-13 "corrigir"; HM-6): o trigger da 0020 leva a
 * ocorrência a `OK`/`NOK`; o valor anterior fica no `audit_log` (RN-092). `false` = mudou desde a
 * leitura (UF-07).
 */
export async function corrigirRegistro(
  tx: Tx,
  g: RegistroDoAdm & { resultado: "OK" | "NOK" },
  versao: number,
): Promise<boolean> {
  const r = await tx.execute(sql`UPDATE occurrence_record SET result = ${g.resultado},
      measured_value = ${g.valorMedido}, requires_corrective = ${g.requerCorretiva},
      observation = ${g.observacao}, updated_by_user_id = ${g.admId}
    WHERE occurrence_id = ${g.ocorrenciaId} AND visit_id = ${g.visitaId}
      AND row_version = ${versao} AND finalized_at IS NOT NULL
    RETURNING id`);
  return r.length > 0;
}

/** Registro da ocorrência, se houver: versão, se está finalizado e de que visita (TL-132). */
export async function registroDaOcorrencia(
  tx: Tx,
  ocorrenciaId: string,
): Promise<{ rowVersion: number; finalizado: boolean; visitaId: string | null } | null> {
  const r = await tx.execute(sql`SELECT row_version AS "rowVersion",
      finalized_at IS NOT NULL AS finalizado, visit_id AS "visitaId"
    FROM occurrence_record WHERE occurrence_id = ${ocorrenciaId}`);
  return (r[0] as { rowVersion: number; finalizado: boolean; visitaId: string | null }) ?? null;
}

/**
 * Observação geral do equipamento gravada pelo ADM (`visit_equipment_note`). `versao = null`: cria,
 * se não existe; senão só atualiza a versão lida. `false` = mudou desde a leitura (UF-07).
 */
export async function gravarObservacaoDoAdm(
  tx: Tx,
  g: { visitaId: string; equipamentoId: string; observacao: string; admId: string },
  versao: number | null,
): Promise<boolean> {
  const r =
    versao === null
      ? await tx.execute(sql`INSERT INTO visit_equipment_note (visit_id, equipment_id, observation,
          created_by_user_id, updated_by_user_id)
        VALUES (${g.visitaId}, ${g.equipamentoId}, ${g.observacao}, ${g.admId}, ${g.admId})
        ON CONFLICT (visit_id, equipment_id) DO NOTHING RETURNING id`)
      : await tx.execute(sql`UPDATE visit_equipment_note SET observation = ${g.observacao},
          device_updated_at = NULL, updated_by_user_id = ${g.admId}
        WHERE visit_id = ${g.visitaId} AND equipment_id = ${g.equipamentoId}
          AND row_version = ${versao}
        RETURNING id`);
  return r.length > 0;
}

/**
 * RN-090 (FL-13 passo 5): visita → `REGISTRADA` pelo painel, a partir de `A_AGENDAR`, `AGENDADA` ou
 * `EM_ANDAMENTO` (02 §7.5). `null` = o estado mudou (outra transação registrou ou cancelou).
 */
export async function registrarVisitaPeloPainel(
  tx: Tx,
  g: { visitaId: string; admId: string; executorId: string; dataDeExecucao: string },
): Promise<{ rowVersion: number } | null> {
  const r = await tx.execute(sql`UPDATE visit SET status = 'REGISTRADA', finished_at = now(),
      finalized_by_user_id = ${g.admId}, finalization_channel = 'PAINEL_ADM',
      executed_by_user_id = ${g.executorId}, execution_date = ${g.dataDeExecucao}::date,
      updated_by_user_id = ${g.admId}
    WHERE id = ${g.visitaId} AND status IN ('A_AGENDAR', 'AGENDADA', 'EM_ANDAMENTO')
    RETURNING row_version AS "rowVersion"`);
  return (r[0] as { rowVersion: number } | undefined) ?? null;
}

/**
 * Correção da data de execução e do técnico executor de visita `REGISTRADA` (RN-090; FL-13
 * "corrigir"): na visita e nos registros finalizados dela (RN-031).
 */
export async function corrigirExecucao(
  tx: Tx,
  g: { visitaId: string; admId: string; executorId: string; dataDeExecucao: string },
): Promise<void> {
  await tx.execute(sql`UPDATE visit SET executed_by_user_id = ${g.executorId},
      execution_date = ${g.dataDeExecucao}::date, updated_by_user_id = ${g.admId}
    WHERE id = ${g.visitaId} AND status = 'REGISTRADA'
      AND (executed_by_user_id IS DISTINCT FROM ${g.executorId}
        OR execution_date IS DISTINCT FROM ${g.dataDeExecucao}::date)`);
  await tx.execute(sql`UPDATE occurrence_record SET executed_by_user_id = ${g.executorId},
      executed_on = ${g.dataDeExecucao}::date, updated_by_user_id = ${g.admId}
    WHERE visit_id = ${g.visitaId} AND finalized_at IS NOT NULL
      AND (executed_by_user_id IS DISTINCT FROM ${g.executorId}
        OR executed_on IS DISTINCT FROM ${g.dataDeExecucao}::date)`);
}

/** Foto viva e a visita dela, travada (TL-132 "Excluir foto"). */
export async function fotoDoAdm(
  tx: Tx,
  fotoId: string,
): Promise<{ visitaId: string; equipamentoId: string; estado: VisitaParaSync["estado"] } | null> {
  const r = await tx.execute(sql`SELECT p.visit_id AS "visitaId", p.equipment_id AS "equipamentoId",
      v.status AS estado
    FROM photo p JOIN visit v ON v.id = p.visit_id
    WHERE p.id = ${fotoId} AND p.deleted_at IS NULL AND v.deleted_at IS NULL
    FOR UPDATE OF p, v`);
  return (
    (r[0] as
      | { visitaId: string; equipamentoId: string; estado: VisitaParaSync["estado"] }
      | undefined) ?? null
  );
}

/**
 * RN-085/RN-185 na correção: o equipamento tem, nesta visita, registro finalizado de atividade que
 * exige foto (a última foto dele não pode sair).
 */
export async function equipamentoExigeFotoNaVisita(
  tx: Tx,
  visitaId: string,
  equipamentoId: string,
): Promise<boolean> {
  const r = await tx.execute(sql`SELECT 1 FROM occurrence_record r
    JOIN occurrence o ON o.id = r.occurrence_id
    JOIN pmoc_activity pa ON pa.id = o.pmoc_activity_id
    WHERE r.visit_id = ${visitaId} AND r.finalized_at IS NOT NULL
      AND o.equipment_id = ${equipamentoId} AND pa.requires_photo
    LIMIT 1`);
  return r.length > 0;
}

// ---------------------------------------------------------------- resolução de pendências (TL-134; RN-091)

export interface PendenciaParaResolver {
  ocorrenciaId: string;
  estado: OcorrenciaParaSync["estado"];
  rowVersion: number;
  pmocId: string;
  /** `reference_month` (`YYYY-MM-DD`). */
  mes: string;
  natureza: "VERIFICACAO" | "MEDICAO";
  /** Visita ativa em que a ocorrência está, se houver. */
  visitaId: string | null;
}

/** Ocorrências a resolver, travadas até o fim da transação. */
export async function pendenciasParaResolver(
  tx: Tx,
  ids: string[],
): Promise<PendenciaParaResolver[]> {
  const r = await tx.execute(sql`SELECT o.id AS "ocorrenciaId", o.status AS estado,
      o.row_version AS "rowVersion", o.pmoc_id AS "pmocId",
      to_char(o.reference_month, 'YYYY-MM-DD') AS mes, pa.nature AS natureza,
      (SELECT vo.visit_id FROM visit_occurrence vo
        WHERE vo.occurrence_id = o.id AND vo.removed_at IS NULL) AS "visitaId"
    FROM occurrence o JOIN pmoc_activity pa ON pa.id = o.pmoc_activity_id
    WHERE o.id IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid)
    FOR UPDATE OF o`);
  return r as unknown as PendenciaParaResolver[];
}

/**
 * `audit_log.reason` das próximas gravações desta transação (UF-10): cada item do lote pode ter o
 * seu (AF-05: `set_config` com parâmetro, local à transação).
 */
export async function definirMotivo(tx: Tx, motivo: string | null): Promise<void> {
  await tx.execute(sql`SELECT set_config('app.reason', ${motivo ?? ""}, true)`);
}

/**
 * FL-15 passo 3: registro finalizado com `source = 'RESOLUCAO_PENDENCIA'`, sem visita e sem técnico
 * executor (03 §2.7). O trigger da 0020 leva a ocorrência a `OK`/`NOK`; `pending_since` fica (HM-7).
 * Rascunho que o técnico tinha gravado numa visita é substituído (CF-09 recusa o que chegar depois).
 * `false` = já havia registro finalizado.
 */
export async function resolverComRegistro(
  tx: Tx,
  g: {
    ocorrenciaId: string;
    natureza: "VERIFICACAO" | "MEDICAO";
    resultado: "OK" | "NOK";
    valorMedido: number | null;
    observacao: string | null;
    executadoEm: string;
    admId: string;
  },
): Promise<boolean> {
  const r = await tx.execute(sql`INSERT INTO occurrence_record (occurrence_id, visit_id, result,
      activity_nature, measured_value, requires_corrective, observation, executed_on, source,
      finalized_at, finalized_by_user_id, created_by_user_id, updated_by_user_id)
    VALUES (${g.ocorrenciaId}, NULL, ${g.resultado}, ${g.natureza}, ${g.valorMedido}, false,
      ${g.observacao}, ${g.executadoEm}::date, 'RESOLUCAO_PENDENCIA', now(), ${g.admId},
      ${g.admId}, ${g.admId})
    ON CONFLICT (occurrence_id) DO UPDATE SET visit_id = NULL, result = EXCLUDED.result,
      measured_value = EXCLUDED.measured_value, requires_corrective = false,
      observation = EXCLUDED.observation, executed_on = EXCLUDED.executed_on,
      executed_by_user_id = NULL, source = 'RESOLUCAO_PENDENCIA', device_updated_at = NULL,
      finalized_at = EXCLUDED.finalized_at, finalized_by_user_id = EXCLUDED.finalized_by_user_id,
      updated_by_user_id = EXCLUDED.updated_by_user_id
    WHERE occurrence_record.finalized_at IS NULL
    RETURNING id`);
  return r.length > 0;
}

/** RN-091 "cancelar": `PENDENTE` → `NAO_PREVISTA` (`PENDENCIA_CANCELADA`, AF-02); a ficha mostra Ø. */
export async function cancelarPendencia(
  tx: Tx,
  g: { ocorrenciaId: string; rowVersion: number; admId: string },
): Promise<boolean> {
  const r = await tx.execute(sql`UPDATE occurrence SET status = 'NAO_PREVISTA',
      unscheduled_reason = 'PENDENCIA_CANCELADA', unscheduled_at = now(),
      updated_by_user_id = ${g.admId}
    WHERE id = ${g.ocorrenciaId} AND row_version = ${g.rowVersion} AND status = 'PENDENTE'
    RETURNING id`);
  return r.length > 0;
}
