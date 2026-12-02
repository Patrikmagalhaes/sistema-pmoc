import "server-only";
import { sql } from "drizzle-orm";
import type { FiltrosDoPainel } from "@/lib/painel";
import type { Tx } from "@/server/db";
import type {
  AtividadeDoRelatorio,
  DadosDoRelatorioV1,
  EquipamentoDoRelatorio,
} from "./domain/dados";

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

// ---------------------------------------------------------------------------------------------
// Etapa 8 – relatório da visita (RF-24, RF-25, RF-29; FL-12, FL-14; TL-133, TL-205)
// ---------------------------------------------------------------------------------------------

export type EstadoDoRelatorio = "RASCUNHO" | "AGUARDANDO_ASSINATURA" | "ASSINADO_CLIENTE";

/** A visita e a versão atual do relatório, para a permissão e as telas. */
export interface CabecalhoDoRelatorio {
  visitaId: string;
  estadoDaVisita: string;
  clienteId: string;
  clienteNome: string;
  localNome: string;
  tecnicoId: string | null;
  finalizadaPor: string | null;
  canalDeFinalizacao: "APP_TECNICO" | "PAINEL_ADM" | null;
  dataDeExecucao: string | null;
  executorNome: string | null;
  relatorioId: string | null;
  versao: VersaoAtual | null;
}

export interface VersaoAtual {
  id: string;
  numero: number;
  estado: EstadoDoRelatorio;
  rowVersion: number;
  textoFinal: string | null;
  ia: {
    estado: "NAO_SOLICITADA" | "GERADA" | "FALHOU";
    modelo: string | null;
    versaoDoPrompt: string | null;
    texto: string | null;
    geradoEm: string | null;
    erro: string | null;
    geracoes: number;
  };
  /** Elaborador (`author_user_id`, RN-127). */
  autorId: string;
  autorNome: string;
  enviadoEm: string | null;
  enviadoPorNome: string | null;
  retiradoEm: string | null;
  pdfArquivoId: string | null;
}

const iso = (d: Date | string | null) => (d === null ? null : new Date(d).toISOString());

/** Cabeçalho do TL-133 / TL-205: visita viva, com a versão atual do relatório (se já existe). */
export async function cabecalhoDoRelatorio(
  tx: Tx,
  visitaId: string,
): Promise<CabecalhoDoRelatorio | null> {
  const r = await tx.execute(sql`SELECT v.id AS "visitaId", v.status AS "estadoDaVisita",
      v.client_id AS "clienteId", coalesce(c.trade_name, c.legal_name) AS "clienteNome",
      s.name AS "localNome", v.technician_user_id AS "tecnicoId",
      v.finalized_by_user_id AS "finalizadaPor", v.finalization_channel AS "canalDeFinalizacao",
      to_char(v.execution_date, 'YYYY-MM-DD') AS "dataDeExecucao", ex.name AS "executorNome",
      r.id AS "relatorioId",
      CASE WHEN vv.id IS NULL THEN NULL ELSE json_build_object(
        'id', vv.id, 'numero', vv.version_number, 'estado', vv.status, 'rowVersion', vv.row_version,
        'textoFinal', vv.final_text,
        'ia', json_build_object('estado', vv.ai_generation_status, 'modelo', vv.ai_model,
          'versaoDoPrompt', vv.ai_prompt_version, 'texto', vv.ai_generated_text,
          'geradoEm', vv.ai_generated_at, 'erro', vv.ai_error_message,
          'geracoes', vv.ai_generation_count),
        'autorId', vv.author_user_id, 'autorNome', au.name, 'enviadoEm', vv.sent_at, 'enviadoPorNome', sb.name,
        'retiradoEm', vv.withdrawn_at, 'pdfArquivoId', vv.pdf_file_id) END AS versao
    FROM visit v
    JOIN site s ON s.id = v.site_id
    JOIN client c ON c.id = v.client_id
    LEFT JOIN app_user ex ON ex.id = v.executed_by_user_id
    LEFT JOIN visit_report r ON r.visit_id = v.id
    LEFT JOIN visit_report_version vv ON vv.visit_report_id = r.id AND vv.is_current
    LEFT JOIN app_user au ON au.id = vv.author_user_id
    LEFT JOIN app_user sb ON sb.id = vv.sent_by_user_id
    WHERE v.id = ${visitaId} AND v.deleted_at IS NULL`);
  const c = r[0] as CabecalhoDoRelatorio | undefined;
  if (!c) return null;
  if (c.versao) {
    // json_build_object devolve timestamptz como texto: normaliza para ISO.
    c.versao.ia.geradoEm = iso(c.versao.ia.geradoEm);
    c.versao.enviadoEm = iso(c.versao.enviadoEm);
    c.versao.retiradoEm = iso(c.versao.retiradoEm);
  }
  return c;
}

/** TL-133 "Lista de versões": nº, estado, envio, retirada, assinatura e PDFs. */
export interface VersaoDaLista {
  id: string;
  numero: number;
  estado: EstadoDoRelatorio;
  atual: boolean;
  enviadoEm: string | null;
  enviadoPorNome: string | null;
  retiradoEm: string | null;
  retiradoPorNome: string | null;
  assinadoEm: string | null;
  assinadoPorNome: string | null;
  pdfArquivoId: string | null;
  pdfAssinadoArquivoId: string | null;
  codigoVerificacao: string | null;
}

export async function versoesDoRelatorio(tx: Tx, relatorioId: string): Promise<VersaoDaLista[]> {
  const r = (await tx.execute(sql`SELECT vv.id, vv.version_number AS numero, vv.status AS estado,
      vv.is_current AS atual, vv.sent_at AS "enviadoEm", sb.name AS "enviadoPorNome",
      vv.withdrawn_at AS "retiradoEm", wb.name AS "retiradoPorNome",
      ds.signed_at AS "assinadoEm", ds.signer_name AS "assinadoPorNome",
      CASE WHEN vv.status = 'RASCUNHO' THEN NULL ELSE vv.pdf_file_id END AS "pdfArquivoId",
      vv.client_signed_pdf_file_id AS "pdfAssinadoArquivoId",
      CASE WHEN vv.status = 'RASCUNHO' THEN NULL ELSE vv.verification_code END AS "codigoVerificacao"
    FROM visit_report_version vv
    LEFT JOIN app_user sb ON sb.id = vv.sent_by_user_id
    LEFT JOIN app_user wb ON wb.id = vv.withdrawn_by_user_id
    LEFT JOIN document_signature ds ON ds.visit_report_version_id = vv.id
    WHERE vv.visit_report_id = ${relatorioId}
    ORDER BY vv.version_number DESC`)) as unknown as VersaoDaLista[];
  return r.map((x) => ({
    ...x,
    enviadoEm: iso(x.enviadoEm),
    retiradoEm: iso(x.retiradoEm),
    assinadoEm: iso(x.assinadoEm),
  }));
}

/** Observações de acompanhamento da versão (TL-133; RN-133; `document_follow_up_note`). */
export interface ObservacaoDeAcompanhamento {
  id: string;
  versao: number;
  nota: string;
  criadaEm: string;
  autorNome: string | null;
}

export async function observacoesDoRelatorio(
  tx: Tx,
  relatorioId: string,
): Promise<ObservacaoDeAcompanhamento[]> {
  const r = (await tx.execute(sql`SELECT n.id, vv.version_number AS versao, n.note AS nota,
      n.created_at AS "criadaEm", u.name AS "autorNome"
    FROM document_follow_up_note n
    JOIN visit_report_version vv ON vv.id = n.visit_report_version_id
    LEFT JOIN app_user u ON u.id = n.created_by_user_id
    WHERE vv.visit_report_id = ${relatorioId}
    ORDER BY n.created_at DESC, n.id`)) as unknown as ObservacaoDeAcompanhamento[];
  return r.map((x) => ({ ...x, criadaEm: new Date(x.criadaEm).toISOString() }));
}

/**
 * Retrato da visita (03 §2.9 `data_snapshot`; RF-25.4): empresa, cliente, local, visita, elaborador e,
 * por equipamento, as atividades com OK/NOK da visita (vínculo ativo, `visit_occurrence`), a
 * observação e as fotos vivas. `NAO_PREVISTA` fica de fora (Ø).
 */
export async function dadosDaVisita(
  tx: Tx,
  visitaId: string,
  autorId: string,
): Promise<DadosDoRelatorioV1 | null> {
  const r = await tx.execute(sql`SELECT
      json_build_object('razaoSocial', ec.legal_name, 'cnpj', ec.cnpj, 'telefone', ec.phone,
        'logoArquivoId', ec.logo_file_id) AS empresa,
      json_build_object('razaoSocial', c.legal_name, 'nomeFantasia', c.trade_name,
        'cnpj', c.cnpj) AS cliente,
      json_build_object('codigo', s.code, 'nome', s.name, 'logradouro', s.address_street,
        'numero', s.address_number, 'semNumero', s.address_without_number,
        'complemento', s.address_complement, 'bairro', s.address_neighborhood,
        'cidade', s.address_city, 'uf', s.address_state, 'cep', s.address_zip) AS local,
      json_build_object('id', v.id, 'mesReferencia', to_char(v.reference_month, 'YYYY-MM-DD'),
        'dataDeExecucao', to_char(v.execution_date, 'YYYY-MM-DD'),
        'inicio', v.started_at, 'fim', v.finished_at, 'tecnicoExecutor', ex.name) AS visita,
      (SELECT name FROM app_user WHERE id = ${autorId}) AS elaborador,
      coalesce((SELECT json_agg(eq ORDER BY eq.tag) FROM (
        SELECT e.id, e.tag, et.name AS tipo, e.location_description AS ambiente,
          e.brand AS marca, e.model AS modelo,
          (SELECT n.observation FROM visit_equipment_note n
            WHERE n.visit_id = v.id AND n.equipment_id = e.id) AS observacao,
          coalesce((SELECT json_agg(json_build_object('ocorrenciaId', o.id, 'titulo', pa.title,
                'natureza', pa.nature, 'unidade', pa.unit, 'resultado', rec.result,
                'valor', rec.measured_value, 'requerCorretiva', rec.requires_corrective,
                'observacao', rec.observation) ORDER BY pa.display_order, o.month_index, o.id)
              FROM visit_occurrence vo
              JOIN occurrence o ON o.id = vo.occurrence_id
              JOIN pmoc_activity pa ON pa.id = o.pmoc_activity_id
              JOIN occurrence_record rec ON rec.occurrence_id = o.id AND rec.finalized_at IS NOT NULL
             WHERE vo.visit_id = v.id AND vo.removed_at IS NULL AND o.equipment_id = e.id
               AND o.status IN ('OK', 'NOK')), '[]') AS atividades,
          coalesce((SELECT json_agg(json_build_object('id', p.id, 'arquivoId', p.file_id,
                'legenda', p.caption) ORDER BY p.created_at, p.id)
              FROM photo p WHERE p.visit_id = v.id AND p.equipment_id = e.id
               AND p.deleted_at IS NULL), '[]') AS fotos
        FROM equipment e
        JOIN equipment_type et ON et.id = e.equipment_type_id
        WHERE e.id IN (SELECT o.equipment_id FROM visit_occurrence vo
                         JOIN occurrence o ON o.id = vo.occurrence_id
                        WHERE vo.visit_id = v.id AND vo.removed_at IS NULL)
      ) eq), '[]') AS equipamentos
    FROM visit v
    JOIN site s ON s.id = v.site_id
    JOIN client c ON c.id = v.client_id
    LEFT JOIN app_user ex ON ex.id = v.executed_by_user_id
    CROSS JOIN executor_company ec
    WHERE v.id = ${visitaId}`);
  const x = r[0] as
    | (Omit<DadosDoRelatorioV1, "versaoDoEsquema" | "equipamentos"> & {
        equipamentos: (EquipamentoDoRelatorio & {
          atividades: (AtividadeDoRelatorio & { valor: number | string | null })[];
        })[];
      })
    | undefined;
  if (!x) return null;
  const visita = x.visita;
  return {
    versaoDoEsquema: 1,
    empresa: x.empresa,
    cliente: x.cliente,
    local: x.local,
    visita: { ...visita, inicio: iso(visita.inicio), fim: iso(visita.fim) },
    elaborador: x.elaborador,
    equipamentos: x.equipamentos
      .map((e) => ({
        ...e,
        atividades: e.atividades.map((a) => ({
          ...a,
          valor: a.valor === null ? null : Number(a.valor),
        })),
      }))
      .filter((e) => e.atividades.length > 0 || e.observacao !== null || e.fotos.length > 0),
  };
}

/**
 * Conta uma geração da IA (SEG-65, AF-18) na versão em rascunho lida pela tela. `null` = a versão
 * mudou, saiu de rascunho ou já usou o limite (o serviço lê de novo para dizer qual).
 */
export async function contarGeracao(
  tx: Tx,
  v: { versaoId: string; rowVersion: number; limite: number; userId: string },
): Promise<{ rowVersion: number; geracoes: number } | null> {
  const r = await tx.execute(sql`UPDATE visit_report_version
       SET ai_generation_count = ai_generation_count + 1, updated_by_user_id = ${v.userId}
     WHERE id = ${v.versaoId} AND row_version = ${v.rowVersion} AND status = 'RASCUNHO'
       AND is_current AND ai_generation_count < ${v.limite}
     RETURNING row_version AS "rowVersion", ai_generation_count AS geracoes`);
  return (r[0] as { rowVersion: number; geracoes: number } | undefined) ?? null;
}

/**
 * FL-12 passo 3 (VR-2): grava a geração e copia o texto para o editor. A geração anterior da mesma
 * versão fica no `audit_log` (trigger). `null` = a versão mudou enquanto a IA gerava (E-12.7).
 */
export async function gravarGeracao(
  tx: Tx,
  v: {
    versaoId: string;
    rowVersion: number;
    userId: string;
    modelo: string;
    versaoDoPrompt: string;
    texto: string;
  },
): Promise<{ rowVersion: number } | null> {
  const r = await tx.execute(sql`UPDATE visit_report_version
       SET ai_generation_status = 'GERADA', ai_model = ${v.modelo},
           ai_prompt_version = ${v.versaoDoPrompt}, ai_generated_text = ${v.texto},
           ai_generated_at = now(), ai_error_message = NULL, final_text = ${v.texto},
           updated_by_user_id = ${v.userId}
     WHERE id = ${v.versaoId} AND row_version = ${v.rowVersion} AND status = 'RASCUNHO'
     RETURNING row_version AS "rowVersion"`);
  return (r[0] as { rowVersion: number } | undefined) ?? null;
}

/** E-12.1 (RNF-10.4): a geração falhou; o texto do editor fica como estava. */
export async function gravarFalhaDaGeracao(
  tx: Tx,
  v: { versaoId: string; rowVersion: number; userId: string; erro: string },
): Promise<{ rowVersion: number } | null> {
  const r = await tx.execute(sql`UPDATE visit_report_version
       SET ai_generation_status = 'FALHOU', ai_error_message = ${v.erro},
           updated_by_user_id = ${v.userId}
     WHERE id = ${v.versaoId} AND row_version = ${v.rowVersion} AND status = 'RASCUNHO'
     RETURNING row_version AS "rowVersion"`);
  return (r[0] as { rowVersion: number } | undefined) ?? null;
}

/** FL-12 passo 4: o texto revisado (`final_text`). `null` = a versão mudou (E-12.7). */
export async function salvarTexto(
  tx: Tx,
  v: { versaoId: string; rowVersion: number; userId: string; texto: string | null },
): Promise<{ rowVersion: number } | null> {
  const r = await tx.execute(sql`UPDATE visit_report_version
       SET final_text = ${v.texto}, updated_by_user_id = ${v.userId}
     WHERE id = ${v.versaoId} AND row_version = ${v.rowVersion} AND status = 'RASCUNHO'
     RETURNING row_version AS "rowVersion"`);
  return (r[0] as { rowVersion: number } | undefined) ?? null;
}

/** Hora do banco: a mesma do `sent_at` e da data de geração impressa no PDF. */
export async function agora(tx: Tx): Promise<Date> {
  const r = await tx.execute(sql`SELECT now() AS agora`);
  return new Date((r[0] as { agora: Date | string }).agora);
}

/**
 * FL-12 passo 7 (VR-3; RN-127): grava o envio. Reenvio depois da retirada troca PDF, hash e código
 * (DM-15). `null` = a versão mudou (E-12.7).
 */
export async function gravarEnvio(
  tx: Tx,
  v: {
    versaoId: string;
    rowVersion: number;
    userId: string;
    texto: string;
    retrato: DadosDoRelatorioV1;
    pdfArquivoId: string;
    pdfSha256: string;
    versaoDoApp: string;
    codigo: string;
    enviadoEm: Date;
  },
): Promise<{ rowVersion: number } | null> {
  const r = await tx.execute(sql`UPDATE visit_report_version
       SET status = 'AGUARDANDO_ASSINATURA', final_text = ${v.texto},
           data_snapshot = ${JSON.stringify(v.retrato)}::jsonb, pdf_file_id = ${v.pdfArquivoId},
           pdf_sha256 = ${v.pdfSha256}, renderer_version = ${v.versaoDoApp},
           verification_code = ${v.codigo}, sent_at = ${v.enviadoEm.toISOString()}::timestamptz,
           sent_by_user_id = ${v.userId}, updated_by_user_id = ${v.userId}
     WHERE id = ${v.versaoId} AND row_version = ${v.rowVersion} AND status = 'RASCUNHO'
     RETURNING row_version AS "rowVersion"`);
  return (r[0] as { rowVersion: number } | undefined) ?? null;
}

/** RN-104: "Relatório aguardando assinatura" para cada usuário `ATIVO` do cliente. */
export async function notificarClientes(
  tx: Tx,
  n: {
    relatorioId: string;
    clienteId: string;
    localNome: string;
    dataDeExecucao: string;
    versao: number;
  },
): Promise<number> {
  const [ano, mes, dia] = n.dataDeExecucao.split("-");
  const corpo = `O relatório da visita de ${dia}/${mes}/${ano} em ${n.localNome} está aguardando a sua assinatura.`;
  const r =
    await tx.execute(sql`INSERT INTO notification (recipient_user_id, event_type, title, body,
      entity_type, entity_id, payload)
    SELECT u.id, 'RELATORIO_AGUARDANDO_ASSINATURA', 'Relatório aguardando assinatura', ${corpo},
      'visit_report', ${n.relatorioId}, ${JSON.stringify({ versao: n.versao })}::jsonb
    FROM app_user u
    WHERE u.role = 'CLIENTE' AND u.client_id = ${n.clienteId} AND u.status = 'ATIVO'`);
  // Sem RETURNING: a RLS de `notification` só deixa o destinatário ler a linha (05 §4.2).
  return (r as unknown as { count: number }).count;
}

/** RN-129 (VR-4): mesma versão volta a `RASCUNHO`. `null` = a versão mudou ou não está aguardando. */
export async function retirar(
  tx: Tx,
  v: { versaoId: string; rowVersion: number; userId: string },
): Promise<{ rowVersion: number } | null> {
  const r = await tx.execute(sql`UPDATE visit_report_version
       SET status = 'RASCUNHO', withdrawn_at = now(), withdrawn_by_user_id = ${v.userId},
           updated_by_user_id = ${v.userId}
     WHERE id = ${v.versaoId} AND row_version = ${v.rowVersion}
       AND status = 'AGUARDANDO_ASSINATURA'
     RETURNING row_version AS "rowVersion"`);
  return (r[0] as { rowVersion: number } | undefined) ?? null;
}

/** Quem assinou a versão (E-14.1), se assinou. */
export async function assinanteDaVersao(tx: Tx, versaoId: string): Promise<string | null> {
  const r = await tx.execute(sql`SELECT signer_name AS nome FROM document_signature
    WHERE visit_report_version_id = ${versaoId}`);
  return (r[0] as { nome: string } | undefined)?.nome ?? null;
}

/** RN-133 / FL-14: observação do ADM sobre o relatório aguardando assinatura. */
export async function inserirObservacao(
  tx: Tx,
  o: { versaoId: string; nota: string; userId: string },
): Promise<void> {
  await tx.execute(sql`INSERT INTO document_follow_up_note (document_type,
      visit_report_version_id, note, created_by_user_id)
    VALUES ('RELATORIO_VERSAO', ${o.versaoId}, ${o.nota}, ${o.userId})`);
}

/**
 * RN-130 (VR-6): a versão assinada deixa de ser a atual e nasce a `n+1` em `RASCUNHO`, com o texto
 * final da anterior (FL-14) e o ADM como elaborador. `null` = a versão mudou ou não está assinada.
 */
export async function criarNovaVersao(
  tx: Tx,
  v: { versaoId: string; rowVersion: number; userId: string },
): Promise<{ versaoId: string; numero: number } | null> {
  const r = await tx.execute(sql`UPDATE visit_report_version
       SET is_current = false, superseded_at = now(), updated_by_user_id = ${v.userId}
     WHERE id = ${v.versaoId} AND row_version = ${v.rowVersion} AND status = 'ASSINADO_CLIENTE'
       AND is_current
     RETURNING visit_report_id AS "relatorioId", version_number AS numero, final_text AS texto`);
  const anterior = r[0] as { relatorioId: string; numero: number; texto: string } | undefined;
  if (!anterior) return null;
  const n = await tx.execute(sql`INSERT INTO visit_report_version (visit_report_id, version_number,
      status, is_current, final_text, author_user_id, created_by_user_id, updated_by_user_id)
    VALUES (${anterior.relatorioId}, ${anterior.numero + 1}, 'RASCUNHO', true, ${anterior.texto},
      ${v.userId}, ${v.userId}, ${v.userId})
    RETURNING id`);
  return { versaoId: (n[0] as { id: string }).id, numero: anterior.numero + 1 };
}

/**
 * TL-007 (RN-187; INT-14): a versão enviada ou assinada com o código. A versão em rascunho (retirada,
 * RN-129) não é encontrada: o PDF dela não vale mais, e o reenvio troca o código.
 */
export interface VersaoPorCodigo {
  numero: number;
  estado: "AGUARDANDO_ASSINATURA" | "ASSINADO_CLIENTE";
  atual: boolean;
  enviadoEm: Date;
  assinadoEm: Date | null;
  sha256: string;
  sha256AssinadoCliente: string | null;
}

export async function versaoPorCodigo(tx: Tx, codigo: string): Promise<VersaoPorCodigo | null> {
  const r = await tx.execute(sql`SELECT vv.version_number AS numero, vv.status AS estado,
      vv.is_current AS atual, vv.sent_at AS "enviadoEm", ds.signed_at AS "assinadoEm",
      vv.pdf_sha256 AS sha256, vv.client_signed_pdf_sha256 AS "sha256AssinadoCliente"
    FROM visit_report_version vv
    LEFT JOIN document_signature ds ON ds.visit_report_version_id = vv.id
    WHERE vv.verification_code = ${codigo} AND vv.status <> 'RASCUNHO'`);
  const v = r[0] as VersaoPorCodigo | undefined;
  return v
    ? {
        ...v,
        enviadoEm: new Date(v.enviadoEm),
        assinadoEm: v.assinadoEm ? new Date(v.assinadoEm) : null,
      }
    : null;
}

// ---------------------------------------------------------------- portal do cliente (Etapa 9)

export type EstadoNoPortal = "AGUARDANDO_ASSINATURA" | "ASSINADO_CLIENTE";

export interface RelatorioDoPortal {
  /** `visit_report.id` (rota da TL-305). */
  id: string;
  visitaId: string;
  dataDaVisita: string;
  localNome: string;
  /** Técnico executor (app_nomes_da_visita, 0023). */
  tecnico: string | null;
  /** Versão enviada mais recente (DFT-16: a retirada some até ser reenviada). */
  versaoId: string;
  versao: number;
  estado: EstadoNoPortal;
  assinadoPor: string | null;
  assinadoEm: Date | null;
}

/** Última versão enviada de cada relatório (aguardando ou assinada). */
const VISIVEIS = sql`SELECT DISTINCT ON (rv.visit_report_id) rv.visit_report_id, rv.id,
    rv.version_number, rv.status
  FROM visit_report_version rv
  WHERE rv.status IN ('AGUARDANDO_ASSINATURA', 'ASSINADO_CLIENTE')
  ORDER BY rv.visit_report_id, rv.version_number DESC`;

/**
 * TL-304 e os blocos da TL-300 (RF-27, RF-32.3; CA-27.1): relatórios com versão enviada do cliente da
 * requisição (a RLS limita, RN-161), por local, período (data da visita) e estado.
 */
export async function relatoriosDoPortal(
  tx: Tx,
  f: {
    localId: string | null;
    de: string | null;
    ate: string | null;
    estado: EstadoNoPortal | null;
    limite: number;
    deslocamento: number;
  },
): Promise<{ total: number; linhas: RelatorioDoPortal[] }> {
  const filtro = sql`v.deleted_at IS NULL
    ${f.localId ? sql`AND v.site_id = ${f.localId}` : sql``}
    ${f.de ? sql`AND v.execution_date >= ${f.de}` : sql``}
    ${f.ate ? sql`AND v.execution_date <= ${f.ate}` : sql``}
    ${f.estado ? sql`AND vis.status = ${f.estado}` : sql``}`;
  const base = sql`FROM visit_report r
    JOIN (${VISIVEIS}) vis ON vis.visit_report_id = r.id
    JOIN visit v ON v.id = r.visit_id
    JOIN site s ON s.id = v.site_id`;
  const [t] = (await tx.execute(
    sql`SELECT count(*)::int AS total ${base} WHERE ${filtro}`,
  )) as unknown as { total: number }[];
  const linhas = (await tx.execute(sql`SELECT r.id, v.id AS "visitaId",
      v.execution_date::text AS "dataDaVisita", s.name AS "localNome",
      coalesce(n.executor, n.tecnico) AS tecnico, vis.id AS "versaoId",
      vis.version_number AS versao, vis.status AS estado,
      ds.signer_name AS "assinadoPor", ds.signed_at AS "assinadoEm"
    ${base}
    LEFT JOIN LATERAL app_nomes_da_visita(v.id) n ON true
    LEFT JOIN document_signature ds ON ds.visit_report_version_id = vis.id
    WHERE ${filtro}
    ORDER BY v.execution_date DESC, r.id
    LIMIT ${f.limite} OFFSET ${f.deslocamento}`)) as unknown as RelatorioDoPortal[];
  // O driver devolve `timestamptz` como texto nas consultas cruas.
  return {
    total: t?.total ?? 0,
    linhas: linhas.map((l) => ({ ...l, assinadoEm: l.assinadoEm && new Date(l.assinadoEm) })),
  };
}

export interface CabecalhoNoPortal {
  id: string;
  visitaId: string;
  dataDaVisita: string;
  horario: string | null;
  localNome: string;
  localCodigo: string;
  tecnico: string | null;
  /** A versão atual foi retirada pelo ADM e não há versão enviada depois (E-17.2; DFT-16). */
  retirado: boolean;
}

/** Cabeçalho da TL-305; `null` se o relatório nunca foi enviado (ou é de outro cliente, RN-162). */
export async function cabecalhoNoPortal(
  tx: Tx,
  relatorioId: string,
): Promise<CabecalhoNoPortal | null> {
  const r = await tx.execute(sql`SELECT r.id, v.id AS "visitaId",
      v.execution_date::text AS "dataDaVisita", to_char(v.scheduled_time, 'HH24:MI') AS horario,
      s.name AS "localNome", s.code AS "localCodigo", coalesce(n.executor, n.tecnico) AS tecnico,
      (cur.status = 'RASCUNHO' AND cur.withdrawn_at IS NOT NULL) AS retirado
    FROM visit_report r
    JOIN visit v ON v.id = r.visit_id AND v.deleted_at IS NULL
    JOIN site s ON s.id = v.site_id
    JOIN visit_report_version cur ON cur.visit_report_id = r.id AND cur.is_current
    LEFT JOIN LATERAL app_nomes_da_visita(v.id) n ON true
    WHERE r.id = ${relatorioId}
      AND (cur.withdrawn_at IS NOT NULL OR EXISTS (SELECT 1 FROM visit_report_version x
        WHERE x.visit_report_id = r.id AND x.status IN ('AGUARDANDO_ASSINATURA', 'ASSINADO_CLIENTE')))`);
  return (r[0] as CabecalhoNoPortal | undefined) ?? null;
}

export interface VersaoNoPortal {
  id: string;
  numero: number;
  estado: EstadoNoPortal;
  atual: boolean;
  enviadoEm: Date;
  pdfArquivoId: string;
  pdfSha256: string;
  pdfAssinadoArquivoId: string | null;
  codigo: string;
  assinadoPor: string | null;
  assinadoEm: Date | null;
}

/** TL-305: versões enviadas, da mais nova (a retirada não entra, DFT-16). */
export async function versoesNoPortal(tx: Tx, relatorioId: string): Promise<VersaoNoPortal[]> {
  const r = await tx.execute(sql`SELECT rv.id, rv.version_number AS numero, rv.status AS estado,
      rv.is_current AS atual, rv.sent_at AS "enviadoEm", rv.pdf_file_id AS "pdfArquivoId",
      rv.pdf_sha256 AS "pdfSha256", rv.client_signed_pdf_file_id AS "pdfAssinadoArquivoId",
      rv.verification_code AS codigo, ds.signer_name AS "assinadoPor", ds.signed_at AS "assinadoEm"
    FROM visit_report_version rv
    LEFT JOIN document_signature ds ON ds.visit_report_version_id = rv.id
    WHERE rv.visit_report_id = ${relatorioId}
      AND rv.status IN ('AGUARDANDO_ASSINATURA', 'ASSINADO_CLIENTE')
    ORDER BY rv.version_number DESC`);
  return (r as unknown as VersaoNoPortal[]).map((v) => ({
    ...v,
    enviadoEm: new Date(v.enviadoEm),
    assinadoEm: v.assinadoEm && new Date(v.assinadoEm),
  }));
}
