import "server-only";
import { sql } from "drizzle-orm";
import type { Tx } from "@/server/db";
import type { TentativaLogin } from "./domain/bloqueio";
import type { Perfil } from "./domain/sessao";

/** MOD-03: único arquivo do módulo `acesso` que fala com o banco. Sempre dentro de `withTransaction`. */

export interface UsuarioAcesso {
  id: string;
  authUserId: string;
  nome: string;
  email: string;
  perfil: Perfil;
  clientId: string | null;
  situacao: "ATIVO" | "INATIVO";
  rowVersion: number;
}

const colunas = sql`id, auth_user_id AS "authUserId", name AS nome, email::text AS email,
  role AS perfil, client_id AS "clientId", status AS situacao, row_version AS "rowVersion"`;

export async function buscarPorAuthId(tx: Tx, authUserId: string): Promise<UsuarioAcesso | null> {
  const r = await tx.execute(
    sql`SELECT ${colunas} FROM app_user WHERE auth_user_id = ${authUserId}`,
  );
  return (r[0] as UsuarioAcesso | undefined) ?? null;
}

export async function buscarPorId(tx: Tx, id: string): Promise<UsuarioAcesso | null> {
  const r = await tx.execute(sql`SELECT ${colunas} FROM app_user WHERE id = ${id}`);
  return (r[0] as UsuarioAcesso | undefined) ?? null;
}

export async function buscarPorEmail(tx: Tx, email: string): Promise<UsuarioAcesso | null> {
  const r = await tx.execute(sql`SELECT ${colunas} FROM app_user WHERE email = ${email}`);
  return (r[0] as UsuarioAcesso | undefined) ?? null;
}

export async function inserirUsuario(
  tx: Tx,
  u: {
    authUserId: string;
    nome: string;
    email: string;
    perfil: Perfil;
    clientId: string | null;
    telefone: string | null;
  },
): Promise<string> {
  const r =
    await tx.execute(sql`INSERT INTO app_user (name, email, auth_user_id, role, client_id, phone)
    VALUES (${u.nome}, ${u.email}, ${u.authUserId}, ${u.perfil}, ${u.clientId}, ${u.telefone})
    RETURNING id`);
  return (r[0] as { id: string }).id;
}

/** `UPDATE` com `row_version` esperado (CLAUDE.md). Devolve `false` se outra pessoa alterou antes. */
export async function alterarSituacao(
  tx: Tx,
  id: string,
  situacao: "ATIVO" | "INATIVO",
  rowVersion: number,
): Promise<boolean> {
  const r = await tx.execute(sql`UPDATE app_user
    SET status = ${situacao},
        inactivated_at = ${situacao === "INATIVO" ? sql`now()` : sql`NULL`}
    WHERE id = ${id} AND row_version = ${rowVersion}
    RETURNING id`);
  return r.length === 1;
}

/** Algum ADM, ativo ou inativo (primeiro ADM, runbook). */
export async function existeAdm(tx: Tx): Promise<boolean> {
  const r = await tx.execute(
    sql`SELECT EXISTS (SELECT 1 FROM app_user WHERE role = 'ADM') AS existe`,
  );
  return Boolean((r[0] as { existe: boolean }).existe);
}

/** SEG-17: ADMs ativos com segundo fator ligado. */
export async function contarAdmsAtivosComSegundoFator(tx: Tx): Promise<number> {
  const r = await tx.execute(sql`SELECT count(*)::int AS n FROM app_user u
    JOIN auth_user a ON a.id = u.auth_user_id
    WHERE u.role = 'ADM' AND u.status = 'ATIVO' AND a.two_factor_enabled`);
  return (r[0] as { n: number }).n;
}

/** Segundo fator ligado no `auth_user` (leitura só; quem escreve é a biblioteca). */
export async function segundoFatorLigado(tx: Tx, authUserId: string): Promise<boolean> {
  const r = await tx.execute(
    sql`SELECT coalesce(two_factor_enabled, false) AS ligado FROM auth_user WHERE id = ${authUserId}`,
  );
  return Boolean((r[0] as { ligado: boolean } | undefined)?.ligado);
}

/**
 * SEG-17: a redefinição do segundo fator vai para o `audit_log` com o motivo. As tabelas `auth_*` não
 * têm o trigger genérico (AF-04), então a linha é gravada aqui, com o mesmo contexto `app.*` que o
 * trigger leria.
 */
export async function auditarRedefinicaoSegundoFator(tx: Tx, authUserId: string): Promise<void> {
  await tx.execute(sql`INSERT INTO audit_log (actor_user_id, actor_role, source, action, table_name,
      record_id, changed_fields, old_values, new_values, reason, request_id, ip_address)
    VALUES (nullif(current_setting('app.actor_user_id', true), '')::uuid,
      nullif(current_setting('app.actor_role', true), ''),
      current_setting('app.source', true), 'UPDATE', 'auth_user', ${authUserId},
      ARRAY['two_factor_enabled'], '{"two_factor_enabled": true}'::jsonb,
      '{"two_factor_enabled": false}'::jsonb,
      nullif(current_setting('app.reason', true), ''),
      nullif(current_setting('app.request_id', true), '')::uuid,
      nullif(current_setting('app.ip_address', true), '')::inet)`);
}

export type TipoEventoSeguranca =
  | "LOGIN_OK"
  | "LOGIN_FALHA"
  | "CONTA_BLOQUEADA"
  | "SENHA_ALTERADA"
  | "SENHA_REDEFINIDA"
  | "MFA_ATIVADO"
  | "MFA_REMOVIDO"
  | "SESSAO_REVOGADA"
  | "ACESSO_NEGADO"
  | "EXPORT_TITULAR";

export interface EventoSeguranca {
  tipo: TipoEventoSeguranca;
  userId: string | null;
  emailHash: string | null;
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  /** Registro afetado (ex.: `EXPORT_TITULAR` aponta o usuário exportado). */
  entidade?: { tipo: string; id: string };
}

/** 06 §3.3.3: só inclusão. Nunca grava e-mail em claro, senha nem token (LG-30 a LG-33). */
export async function inserirEventoSeguranca(tx: Tx, e: EventoSeguranca): Promise<void> {
  await tx.execute(sql`INSERT INTO security_event (event_type, user_id, email_hash, ip_address, user_agent,
      request_id, entity_type, entity_id)
    VALUES (${e.tipo}, ${e.userId}, ${e.emailHash}, ${e.ip}::inet, ${e.userAgent}, ${e.requestId},
      ${e.entidade?.tipo ?? null}, ${e.entidade?.id ?? null})`);
}

/**
 * Limite de uso da aplicação (03 §2.11 `rate_limit_counter`; AF-18). `chave` já vem com o identificador
 * em hash. Janela fixa: ao vencer, recomeça em 1. Devolve `true` se o uso cabe no limite.
 */
export async function consumirLimite(
  tx: Tx,
  chave: string,
  janelaMs: number,
  max: number,
): Promise<boolean> {
  const r = await tx.execute(sql`INSERT INTO rate_limit_counter AS c (key, window_start, count)
    VALUES (${chave}, now(), 1)
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN c.window_start <= now() - ${janelaMs} * INTERVAL '1 millisecond' THEN 1 ELSE c.count + 1 END,
      window_start = CASE WHEN c.window_start <= now() - ${janelaMs} * INTERVAL '1 millisecond' THEN now() ELSE c.window_start END
    RETURNING count`);
  return (r[0] as { count: number }).count <= max;
}

/** Tentativas de login da conta desde `desde`, em ordem cronológica (SEG-07). */
export async function listarTentativasLogin(
  tx: Tx,
  emailHash: string,
  desde: Date,
): Promise<TentativaLogin[]> {
  const r = await tx.execute(sql`SELECT event_type AS tipo, occurred_at AS em FROM security_event
    WHERE email_hash = ${emailHash} AND event_type IN ('LOGIN_OK', 'LOGIN_FALHA')
      AND occurred_at >= ${desde.toISOString()}::timestamptz
    ORDER BY occurred_at, id`);
  return (r as unknown as { tipo: TentativaLogin["tipo"]; em: string | Date }[]).map((x) => ({
    tipo: x.tipo,
    em: new Date(x.em),
  }));
}

/** Data do último evento do tipo para o usuário (ex.: "ativo desde", TL-004). */
export async function ultimoEvento(
  tx: Tx,
  userId: string,
  tipo: TipoEventoSeguranca,
): Promise<Date | null> {
  const r = await tx.execute(sql`SELECT max(occurred_at) AS em FROM security_event
    WHERE user_id = ${userId} AND event_type = ${tipo}`);
  const em = (r[0] as { em: string | Date | null } | undefined)?.em;
  return em ? new Date(em) : null;
}

export interface FiltroUsuarios {
  perfil: Perfil | null;
  situacao: "ATIVO" | "INATIVO" | null;
  clientId: string | null;
  /** Busca por nome ou e-mail (contém, sem diferenciar maiúsculas). */
  busca: string | null;
  pagina: number;
  porPagina: number;
}

export interface LinhaUsuario extends UsuarioAcesso {
  telefone: string | null;
  inativadoEm: Date | null;
  /** 03 §2.1 regra 7: último `LOGIN_OK` em `security_event`. */
  ultimoLogin: Date | null;
}

/** Escapa `\`, `%` e `_` para o `ILIKE` (busca literal, "contém"). */
const like = (v: string) => `%${v.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** TL-106: lista paginada no servidor (UL-01), ordenada por nome. */
export async function listarUsuarios(
  tx: Tx,
  f: FiltroUsuarios,
): Promise<{ linhas: LinhaUsuario[]; total: number }> {
  const conds = [sql`TRUE`];
  if (f.perfil) conds.push(sql`u.role = ${f.perfil}`);
  if (f.situacao) conds.push(sql`u.status = ${f.situacao}`);
  if (f.clientId) conds.push(sql`u.client_id = ${f.clientId}`);
  if (f.busca)
    conds.push(sql`(u.name ILIKE ${like(f.busca)} OR u.email::text ILIKE ${like(f.busca)})`);
  const where = sql.join(conds, sql` AND `);
  const total = (
    (await tx.execute(sql`SELECT count(*)::int AS n FROM app_user u WHERE ${where}`))[0] as {
      n: number;
    }
  ).n;
  const r = await tx.execute(sql`SELECT u.id, u.auth_user_id AS "authUserId", u.name AS nome,
      u.email::text AS email, u.role AS perfil, u.client_id AS "clientId", u.status AS situacao,
      u.row_version AS "rowVersion", u.phone AS telefone, u.inactivated_at AS "inativadoEm",
      (SELECT max(e.occurred_at) FROM security_event e
        WHERE e.user_id = u.id AND e.event_type = 'LOGIN_OK') AS "ultimoLogin"
    FROM app_user u WHERE ${where}
    ORDER BY u.name, u.id
    LIMIT ${f.porPagina} OFFSET ${(f.pagina - 1) * f.porPagina}`);
  const linhas = (r as unknown as LinhaUsuario[]).map((l) => ({
    ...l,
    inativadoEm: l.inativadoEm ? new Date(l.inativadoEm) : null,
    ultimoLogin: l.ultimoLogin ? new Date(l.ultimoLogin) : null,
  }));
  return { linhas, total };
}

export interface DetalheUsuario extends LinhaUsuario {
  segundoFatorAtivo: boolean;
}

export async function buscarDetalhe(tx: Tx, id: string): Promise<DetalheUsuario | null> {
  const r =
    await tx.execute(sql`SELECT ${colunas}, phone AS telefone, inactivated_at AS "inativadoEm",
      (SELECT max(e.occurred_at) FROM security_event e
        WHERE e.user_id = app_user.id AND e.event_type = 'LOGIN_OK') AS "ultimoLogin",
      coalesce((SELECT a.two_factor_enabled FROM auth_user a WHERE a.id = app_user.auth_user_id),
        false) AS "segundoFatorAtivo"
    FROM app_user WHERE id = ${id}`);
  const l = r[0] as DetalheUsuario | undefined;
  if (!l) return null;
  return {
    ...l,
    inativadoEm: l.inativadoEm ? new Date(l.inativadoEm) : null,
    ultimoLogin: l.ultimoLogin ? new Date(l.ultimoLogin) : null,
  };
}

/** TL-107 "Salvar" na edição: nome e telefone (perfil fixo, RN-179; e-mail só pelo fluxo próprio, SEG-12). */
export async function atualizarDados(
  tx: Tx,
  id: string,
  d: { nome: string; telefone: string | null },
  rowVersion: number,
): Promise<boolean> {
  const r = await tx.execute(sql`UPDATE app_user SET name = ${d.nome}, phone = ${d.telefone}
    WHERE id = ${id} AND row_version = ${rowVersion} RETURNING id`);
  return r.length === 1;
}

// ---------------------------------------------------------------------------------------------
// Pedidos de titular (TL-140; 06 §2.5; 03 `data_subject_request`)
// ---------------------------------------------------------------------------------------------

export interface PedidoDeTitular {
  id: string;
  rowVersion: number;
  nome: string;
  email: string;
  usuarioId: string | null;
  usuarioNome: string | null;
  tipo: string;
  recebidoEm: string;
  prazo: string;
  situacao: "ABERTO" | "CONCLUIDO" | "RECUSADO";
  respondidoEm: string | null;
  resposta: string | null;
}

const colunasDoPedido = sql`p.id, p.row_version AS "rowVersion", p.requester_name AS nome,
  p.requester_email::text AS email, p.user_id AS "usuarioId", u.name AS "usuarioNome",
  p.request_type AS tipo, to_char(p.received_on, 'YYYY-MM-DD') AS "recebidoEm",
  to_char(p.due_on, 'YYYY-MM-DD') AS prazo, p.status AS situacao,
  to_char(p.answered_on, 'YYYY-MM-DD') AS "respondidoEm", p.response_summary AS resposta`;

/** TL-140: abertos primeiro, pelo prazo; depois os respondidos, do mais recente. */
export async function listarPedidos(
  tx: Tx,
  f: { situacao: string | null; limite: number; deslocamento: number },
): Promise<{ linhas: PedidoDeTitular[]; total: number }> {
  const filtro = f.situacao ? sql`WHERE p.status = ${f.situacao}` : sql``;
  const linhas = (await tx.execute(sql`SELECT ${colunasDoPedido}
    FROM data_subject_request p LEFT JOIN app_user u ON u.id = p.user_id ${filtro}
    ORDER BY (p.status = 'ABERTO') DESC,
      CASE WHEN p.status = 'ABERTO' THEN p.due_on END ASC,
      p.answered_on DESC NULLS LAST, p.created_at DESC
    LIMIT ${f.limite} OFFSET ${f.deslocamento}`)) as unknown as PedidoDeTitular[];
  const [t] = (await tx.execute(sql`SELECT count(*)::int AS n FROM data_subject_request p
    ${filtro}`)) as unknown as { n: number }[];
  return { linhas, total: t?.n ?? 0 };
}

export async function buscarPedido(tx: Tx, id: string): Promise<PedidoDeTitular | null> {
  const r = await tx.execute(sql`SELECT ${colunasDoPedido}
    FROM data_subject_request p LEFT JOIN app_user u ON u.id = p.user_id WHERE p.id = ${id}`);
  return (r[0] as PedidoDeTitular | undefined) ?? null;
}

export async function inserirPedido(
  tx: Tx,
  p: {
    nome: string;
    email: string;
    usuarioId: string | null;
    tipo: string;
    recebidoEm: string;
    prazo: string;
  },
): Promise<string> {
  const [r] = (await tx.execute(sql`INSERT INTO data_subject_request (requester_name,
      requester_email, user_id, request_type, received_on, due_on)
    VALUES (${p.nome}, ${p.email}, ${p.usuarioId}, ${p.tipo}, ${p.recebidoEm}::date,
      ${p.prazo}::date)
    RETURNING id`)) as unknown as { id: string }[];
  if (!r) throw new Error("pedido não gravado");
  return r.id;
}

/** Concluir ou recusar um pedido ainda `ABERTO`, na versão esperada (UF-07). */
export async function responderPedido(
  tx: Tx,
  p: {
    id: string;
    rowVersion: number;
    situacao: "CONCLUIDO" | "RECUSADO";
    hoje: string;
    resposta: string;
  },
): Promise<boolean> {
  const r = await tx.execute(sql`UPDATE data_subject_request SET status = ${p.situacao},
      answered_on = ${p.hoje}::date, response_summary = ${p.resposta}
    WHERE id = ${p.id} AND row_version = ${p.rowVersion} AND status = 'ABERTO' RETURNING id`);
  return r.length === 1;
}

/**
 * 06 LG-20: os dados do titular que é usuário do sistema, conforme o inventário (06 §2.2). Sem senha,
 * token, segredo do segundo fator nem valores do `audit_log` (que podem trazer dados de terceiros):
 * da autoria vai a contagem por tabela e ação, com a primeira e a última data.
 */
export async function dadosDoTitular(tx: Tx, usuarioId: string) {
  const [cadastro] = (await tx.execute(sql`SELECT u.name AS nome, u.email::text AS email,
      u.phone AS telefone, u.role AS perfil, u.status AS situacao, c.legal_name AS cliente,
      u.created_at AS "criadoEm", u.inactivated_at AS "inativadoEm",
      coalesce(a.two_factor_enabled, false) AS "segundoFatorAtivo"
    FROM app_user u LEFT JOIN client c ON c.id = u.client_id
      LEFT JOIN auth_user a ON a.id = u.auth_user_id
    WHERE u.id = ${usuarioId}`)) as unknown as Record<string, unknown>[];
  if (!cadastro) return null;
  const sessoes = await tx.execute(sql`SELECT s.created_at AS "criadaEm",
      s.updated_at AS "ultimoUso", s.expires_at AS "expiraEm", s.ip_address AS ip,
      s.user_agent AS navegador
    FROM auth_session s JOIN app_user u ON u.auth_user_id = s.user_id
    WHERE u.id = ${usuarioId} ORDER BY s.created_at`);
  const eventos = await tx.execute(sql`SELECT event_type AS tipo, occurred_at AS em,
      host(ip_address) AS ip, user_agent AS navegador
    FROM security_event WHERE user_id = ${usuarioId} ORDER BY occurred_at`);
  const assinaturas = await tx.execute(sql`SELECT document_type AS documento,
      coalesce(pmoc_version_id, visit_report_version_id) AS "versaoId", signer_name AS nome,
      signer_email::text AS email, signed_at AS "assinadoEm", signer_timezone AS fuso,
      host(ip_address) AS ip, user_agent AS navegador, document_sha256 AS "hashDoDocumento",
      acceptance_text_version AS "versaoDoAceite"
    FROM document_signature WHERE signer_user_id = ${usuarioId} ORDER BY signed_at`);
  const visitas = await tx.execute(sql`SELECT v.id, to_char(v.scheduled_date, 'YYYY-MM-DD') AS
      "dataAgendada", v.status AS situacao, v.started_at AS "iniciadaEm",
      v.device_started_at AS "iniciadaNoAparelhoEm", v.finished_at AS "finalizadaEm",
      s.name AS local, c.legal_name AS cliente
    FROM visit v JOIN site s ON s.id = v.site_id JOIN client c ON c.id = v.client_id
    WHERE v.deleted_at IS NULL AND (v.technician_user_id = ${usuarioId}
      OR v.started_by_user_id = ${usuarioId} OR v.finalized_by_user_id = ${usuarioId})
    ORDER BY v.scheduled_date NULLS LAST, v.created_at`);
  const autoria = await tx.execute(sql`SELECT table_name AS tabela, action AS acao,
      count(*)::int AS registros, min(occurred_at) AS primeira, max(occurred_at) AS ultima
    FROM audit_log WHERE actor_user_id = ${usuarioId}
    GROUP BY table_name, action ORDER BY table_name, action`);
  return { cadastro, sessoes, eventos, assinaturas, visitas, autoria };
}

/** TL-140 "Usuário do sistema": todos os usuários (ativos e inativos), pelo nome. */
export async function usuariosParaSelecao(
  tx: Tx,
): Promise<{ id: string; nome: string; email: string; situacao: "ATIVO" | "INATIVO" }[]> {
  return (await tx.execute(sql`SELECT id, name AS nome, email::text AS email, status AS situacao
    FROM app_user ORDER BY name, email`)) as unknown as {
    id: string;
    nome: string;
    email: string;
    situacao: "ATIVO" | "INATIVO";
  }[];
}
