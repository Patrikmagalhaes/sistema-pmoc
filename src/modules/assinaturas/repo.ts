import "server-only";
import { sql } from "drizzle-orm";
import type { Tx } from "@/server/db";

/** MOD-03: único arquivo do módulo `assinaturas` que fala com o banco. Sempre dentro de `withTransaction`. */

export type TipoDeDocumento = "PMOC" | "RELATORIO";

export async function agora(tx: Tx): Promise<Date> {
  const r = await tx.execute(sql`SELECT now() AS agora`);
  return new Date((r[0] as { agora: Date | string }).agora);
}

/** Versão vigente do texto do aceite (`standard_text`, maior `version`; AF-16). */
export async function aceiteVigente(tx: Tx): Promise<{ texto: string; versao: string } | null> {
  const r = await tx.execute(sql`SELECT body AS texto, version::text AS versao FROM standard_text
    WHERE code = 'ACEITE_ASSINATURA' ORDER BY version DESC LIMIT 1`);
  return (r[0] as { texto: string; versao: string } | undefined) ?? null;
}

export async function assinante(
  tx: Tx,
  userId: string,
): Promise<{ nome: string; email: string; ativo: boolean } | null> {
  const r =
    await tx.execute(sql`SELECT name AS nome, email::text AS email, status = 'ATIVO' AS ativo
    FROM app_user
    WHERE id = ${userId}`);
  return (r[0] as { nome: string; email: string; ativo: boolean } | undefined) ?? null;
}

export interface DocumentoParaAssinar {
  versaoId: string;
  clienteId: string;
  /** `AGUARDANDO_ASSINATURA`, `ASSINADO_CLIENTE`, `SUBSTITUIDA` (PMOC) ou `RASCUNHO` (relatório). */
  estado: string;
  atual: boolean;
  numero: number;
  pdfArquivoId: string | null;
  pdfSha256: string | null;
  codigo: string | null;
  /** PMOC: `pmoc.id`; relatório: `visit_report.id`. */
  documentoId: string;
  /** Só PMOC: `pmoc.status` (E-17.4). */
  estadoDoPmoc: string | null;
  /** Só relatório. */
  visitaId: string | null;
  localNome: string;
  localCodigo: string;
  /** PMOC: início e fim do contrato; relatório: data de execução da visita. */
  inicio: string | null;
  fim: string | null;
  dataDaVisita: string | null;
}

/** A versão pelo id; a RLS esconde a de outro cliente (RN-162). */
export async function documento(
  tx: Tx,
  tipo: TipoDeDocumento,
  versaoId: string,
): Promise<DocumentoParaAssinar | null> {
  const r =
    tipo === "PMOC"
      ? await tx.execute(sql`SELECT pv.id AS "versaoId", pv.client_id AS "clienteId",
          pv.status AS estado, pv.is_current AS atual, pv.version_number AS numero,
          pv.pdf_file_id AS "pdfArquivoId", pv.pdf_sha256 AS "pdfSha256", pv.verification_code AS codigo,
          p.id AS "documentoId", p.status AS "estadoDoPmoc", NULL::uuid AS "visitaId",
          s.name AS "localNome", s.code AS "localCodigo",
          c.start_date::text AS inicio, c.end_date::text AS fim, NULL::text AS "dataDaVisita"
        FROM pmoc_version pv
        JOIN pmoc p ON p.id = pv.pmoc_id
        JOIN contract c ON c.id = p.contract_id
        JOIN site s ON s.id = c.site_id
        WHERE pv.id = ${versaoId}`)
      : await tx.execute(sql`SELECT rv.id AS "versaoId", rv.client_id AS "clienteId",
          rv.status AS estado, rv.is_current AS atual, rv.version_number AS numero,
          rv.pdf_file_id AS "pdfArquivoId", rv.pdf_sha256 AS "pdfSha256", rv.verification_code AS codigo,
          r.id AS "documentoId", NULL::text AS "estadoDoPmoc", v.id AS "visitaId",
          s.name AS "localNome", s.code AS "localCodigo",
          NULL::text AS inicio, NULL::text AS fim, v.execution_date::text AS "dataDaVisita"
        FROM visit_report_version rv
        JOIN visit_report r ON r.id = rv.visit_report_id
        JOIN visit v ON v.id = r.visit_id
        JOIN site s ON s.id = v.site_id
        WHERE rv.id = ${versaoId}`);
  return (r[0] as DocumentoParaAssinar | undefined) ?? null;
}

/** Quem assinou a versão (E-17.1, CA-14.2). */
export async function assinaturaDaVersao(
  tx: Tx,
  tipo: TipoDeDocumento,
  versaoId: string,
): Promise<{ nome: string; assinadoEm: Date } | null> {
  const r =
    tipo === "PMOC"
      ? await tx.execute(sql`SELECT signer_name AS nome, signed_at AS "assinadoEm"
          FROM document_signature WHERE pmoc_version_id = ${versaoId}`)
      : await tx.execute(sql`SELECT signer_name AS nome, signed_at AS "assinadoEm"
          FROM document_signature WHERE visit_report_version_id = ${versaoId}`);
  const a = r[0] as { nome: string; assinadoEm: Date | string } | undefined;
  return a ? { nome: a.nome, assinadoEm: new Date(a.assinadoEm) } : null;
}

/** RN-125: a assinatura com as evidências. O trigger confere RN-122, RN-124 e o hash (0022). */
export async function inserirAssinatura(
  tx: Tx,
  a: {
    tipo: TipoDeDocumento;
    versaoId: string;
    userId: string;
    clienteId: string;
    nome: string;
    email: string;
    assinadoEm: Date;
    fuso: string;
    ip: string;
    userAgent: string | null;
    sha256: string;
    aceite: string;
    versaoDoAceite: string;
  },
): Promise<string> {
  const pmoc = a.tipo === "PMOC" ? a.versaoId : null;
  const relatorio = a.tipo === "RELATORIO" ? a.versaoId : null;
  const r = await tx.execute(sql`INSERT INTO document_signature (created_by_user_id, document_type,
      pmoc_version_id, visit_report_version_id, signer_user_id, client_id, signer_name, signer_email,
      signed_at, signer_timezone, ip_address, user_agent, document_sha256, acceptance_text,
      acceptance_text_version)
    VALUES (${a.userId}, ${a.tipo === "PMOC" ? "PMOC_VERSAO" : "RELATORIO_VERSAO"}, ${pmoc},
      ${relatorio}, ${a.userId}, ${a.clienteId}, ${a.nome}, ${a.email}, ${a.assinadoEm.toISOString()},
      ${a.fuso}, ${a.ip}::inet, ${a.userAgent}, ${a.sha256}, ${a.aceite}, ${a.versaoDoAceite})
    RETURNING id`);
  return (r[0] as { id: string }).id;
}

/** VR-5 / VP-5: versão `ASSINADO_CLIENTE` com o PDF final. `false` = não estava aguardando. */
export async function marcarVersaoAssinada(
  tx: Tx,
  v: { tipo: TipoDeDocumento; versaoId: string; userId: string; arquivoId: string; sha256: string },
): Promise<boolean> {
  const r =
    v.tipo === "PMOC"
      ? await tx.execute(sql`UPDATE pmoc_version SET status = 'ASSINADO_CLIENTE',
            client_signed_pdf_file_id = ${v.arquivoId}, client_signed_pdf_sha256 = ${v.sha256},
            updated_by_user_id = ${v.userId}
          WHERE id = ${v.versaoId} AND status = 'AGUARDANDO_ASSINATURA' AND is_current
          RETURNING id`)
      : await tx.execute(sql`UPDATE visit_report_version SET status = 'ASSINADO_CLIENTE',
            client_signed_pdf_file_id = ${v.arquivoId}, client_signed_pdf_sha256 = ${v.sha256},
            updated_by_user_id = ${v.userId}
          WHERE id = ${v.versaoId} AND status = 'AGUARDANDO_ASSINATURA' AND is_current
          RETURNING id`);
  return r.length === 1;
}

/** VP-5: `pmoc.status` acompanha a assinatura da versão atual. */
export async function marcarPmocAssinado(tx: Tx, pmocId: string, userId: string): Promise<boolean> {
  const r =
    await tx.execute(sql`UPDATE pmoc SET status = 'ASSINADO_CLIENTE', updated_by_user_id = ${userId}
    WHERE id = ${pmocId} AND status = 'EMITIDO' RETURNING id`);
  return r.length === 1;
}

/** RN-105: "Relatório assinado" para os ADMs e o técnico executor (destinatários da 0022). */
export async function notificarRelatorioAssinado(
  tx: Tx,
  n: {
    assinaturaId: string;
    visitaId: string;
    localNome: string;
    dataDaVisita: string;
    nome: string;
  },
): Promise<number> {
  const [ano, mes, dia] = n.dataDaVisita.split("-");
  const corpo = `O relatório da visita de ${dia}/${mes}/${ano} em ${n.localNome} foi assinado por ${n.nome}.`;
  const r =
    await tx.execute(sql`INSERT INTO notification (recipient_user_id, event_type, title, body,
      entity_type, entity_id)
    SELECT d, 'RELATORIO_ASSINADO', 'Relatório assinado', ${corpo}, 'visit', ${n.visitaId}
    FROM app_destinatarios_relatorio_assinado(${n.assinaturaId}) AS d`);
  // Sem RETURNING: a RLS de `notification` só deixa o destinatário ler a linha (05 §4.2).
  return (r as unknown as { count: number }).count;
}
