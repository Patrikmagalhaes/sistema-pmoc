/**
 * Etapa 9 – assinatura eletrônica simples do cliente (RF-14, RF-26; FL-17; RN-105, RN-122 a RN-125,
 * RN-133; VR-5, VP-5; ADR-08; 06 INT-12; CA-14.1, CA-14.2, CA-26.1; E-17.1 a E-17.6) e as travas da
 * migração 0022 (quem assina, estado, hash, versão só assinada com a assinatura gravada).
 */
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type AssinaturasDeps,
  assinarDocumento,
  type ErroAssinatura,
} from "../../src/modules/assinaturas";
import { type ErroPmoc, obterPmoc, registrarObservacaoDoPmoc } from "../../src/modules/pmoc";
import { relatorioPorCodigoNaTransacao, retirarDeAssinatura } from "../../src/modules/relatorios";
import { buildContext } from "../../src/server/context";
import { gerarPdfComEvidencias } from "../../src/server/pdf/evidencias";
import { type AmbienteDeEmissao, prepararEmissao } from "./fixture-emissao";
import {
  ctxTecnico,
  depsRelatorio as depsDoRelatorio,
  relatorioEnviado as fixtureRelatorio,
} from "./fixture-relatorio";
import { admCtx } from "./helpers";

const AGORA = new Date("2026-11-18T15:00:00Z");
const REQ = "00000000-0000-4000-8000-0000000000af";
const IP = "203.0.113.9";
const UA = { userAgent: "Mozilla/5.0 (Teste de integração)" };

let amb: AmbienteDeEmissao;
let tipo: { id: string; grupoId: string };
let t1: string;
let t2: string;

const ctxCliente = (userId: string, clientId: string, ipAddress: string | null = IP) =>
  buildContext({
    userId,
    role: "CLIENTE",
    clientId,
    requestId: REQ,
    source: "PORTAL_CLIENTE",
    ipAddress,
  });

const deps = (gerarPdfFinal = gerarPdfComEvidencias): AssinaturasDeps => ({
  db: amb.db,
  armazenamento: amb.arquivos.armazenamento,
  gerarPdfFinal,
});
const depsRelatorio = () => depsDoRelatorio(amb);

const falha = (p: Promise<unknown>) =>
  p.then(() => null).catch((e: unknown) => e as ErroAssinatura);

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

const lerObjeto = async (arquivoId: string) => {
  const [f] = await amb.owner`SELECT storage_key FROM stored_file WHERE id = ${arquivoId}`;
  const bytes = await amb.arquivos.armazenamento.ler(f?.storage_key);
  if (!bytes) throw new Error("arquivo ausente");
  return bytes;
};

interface PmocEmitido {
  clienteId: string;
  pmocId: string;
  versaoId: string;
  sha: string;
}

async function pmocEmitido(): Promise<PmocEmitido> {
  const c = await amb.cenario([tipo]);
  await amb.emitir(c.pmocId);
  const [v] = await amb.owner`SELECT id, pdf_sha256 FROM pmoc_version
    WHERE pmoc_id = ${c.pmocId} AND is_current`;
  return { clienteId: c.clienteId, pmocId: c.pmocId, versaoId: v?.id, sha: v?.pdf_sha256 };
}

const assinarPmoc = (userId: string, p: PmocEmitido, extra: Record<string, unknown> = {}) =>
  assinarDocumento(
    ctxCliente(userId, p.clienteId),
    {
      tipo: "PMOC",
      versaoId: p.versaoId,
      sha256: p.sha,
      versaoDoAceite: "2",
      aceite: true,
      ...extra,
    },
    UA,
    deps(),
  );

const relatorioEnviado = (tecnico: string) => fixtureRelatorio(amb, tipo, tecnico, AGORA);

beforeAll(async () => {
  amb = await prepararEmissao("pmoc_assinatura", AGORA);
  tipo = await amb.novoTipo("ASS", ["MM", "MM"]);
  t1 = await amb.usuario("TECNICO");
  t2 = await amb.usuario("TECNICO");
}, 180_000);

afterAll(async () => {
  await amb.encerrar();
});

describe("RF-14: assinatura do PMOC pelo cliente (FL-17)", () => {
  let p: PmocEmitido;
  let maria: string;
  let joao: string;

  beforeAll(async () => {
    p = await pmocEmitido();
    maria = await amb.usuario("CLIENTE", p.clienteId);
    joao = await amb.usuario("CLIENTE", p.clienteId);
  }, 90_000);

  it("E-17.5: sem o aceite marcado, nada é gravado", async () => {
    expect((await falha(assinarPmoc(maria, p, { aceite: false })))?.codigo).toBe("SEM_ACEITE");
    const [n] = await amb.owner`SELECT count(*)::int AS n FROM document_signature`;
    expect(n?.n).toBe(0);
  });

  it("E-17.3: hash diferente do PDF da versão atual", async () => {
    const e = await falha(assinarPmoc(maria, p, { sha256: "0".repeat(64) }));
    expect(e?.codigo).toBe("DOCUMENTO_ATUALIZADO");
    expect(e?.message).toBe("O documento foi atualizado. Leia a nova versão antes de assinar.");
  });

  it("E-17.6: falha ao gerar o PDF final não grava nada", async () => {
    const e = await falha(
      assinarDocumento(
        ctxCliente(maria, p.clienteId),
        { tipo: "PMOC", versaoId: p.versaoId, sha256: p.sha, versaoDoAceite: "2", aceite: true },
        UA,
        deps(async () => {
          throw new Error("falha simulada no PDF");
        }),
      ),
    );
    expect(e?.codigo).toBe("FALHOU");
    expect(e?.message).toBe("A assinatura não foi registrada. Tente novamente.");
    const [v] = await amb.owner`SELECT status FROM pmoc_version WHERE id = ${p.versaoId}`;
    expect(v?.status).toBe("AGUARDANDO_ASSINATURA");
    const [n] = await amb.owner`SELECT count(*)::int AS n FROM document_signature`;
    expect(n?.n).toBe(0);
  });

  it("CA-14.1 / RN-125: grava usuário, nome, e-mail, data e hora com fuso, IP, user-agent, hash e aceite; PDF final com evidências", async () => {
    const r = await assinarPmoc(maria, p);
    const [u] = await amb.owner`SELECT name, email::text FROM app_user WHERE id = ${maria}`;
    expect(r.nome).toBe(u?.name);

    const [a] =
      await amb.owner`SELECT * FROM document_signature WHERE pmoc_version_id = ${p.versaoId}`;
    const [texto] = await amb.owner`SELECT body FROM standard_text
      WHERE code = 'ACEITE_ASSINATURA' AND version = 2`;
    expect(a).toMatchObject({
      document_type: "PMOC_VERSAO",
      signer_user_id: maria,
      client_id: p.clienteId,
      signer_name: u?.name,
      signer_email: u?.email,
      signer_timezone: "America/Sao_Paulo",
      ip_address: IP,
      user_agent: UA.userAgent,
      document_sha256: p.sha,
      acceptance_text: texto?.body,
      acceptance_text_version: "2",
    });
    expect(new Date(a?.signed_at).toISOString()).toBe(r.assinadoEm);

    // VR-5 / VP-5: versão e PMOC assinados; o PDF final começa pelo PDF aceito, intacto (INT-12).
    const [v] = await amb.owner`SELECT * FROM pmoc_version WHERE id = ${p.versaoId}`;
    expect(v?.status).toBe("ASSINADO_CLIENTE");
    const [pm] = await amb.owner`SELECT status FROM pmoc WHERE id = ${p.pmocId}`;
    expect(pm?.status).toBe("ASSINADO_CLIENTE");
    const aceito = await lerObjeto(v?.pdf_file_id);
    const final = await lerObjeto(v?.client_signed_pdf_file_id);
    expect(sha256(aceito)).toBe(p.sha);
    expect(sha256(final)).toBe(v?.client_signed_pdf_sha256);
    expect(final.subarray(0, aceito.length).equals(aceito)).toBe(true);
    expect(final.length).toBeGreaterThan(aceito.length);
    const [f] = await amb.owner`SELECT kind, client_id FROM stored_file
      WHERE id = ${v?.client_signed_pdf_file_id}`;
    expect(f).toMatchObject({ kind: "PMOC_PDF_ASSINADO_CLIENTE", client_id: p.clienteId });

    // RF-31: a assinatura fica na auditoria.
    const [log] = await amb.owner`SELECT actor_user_id, source FROM audit_log
      WHERE table_name = 'document_signature' AND record_id = ${a?.id}`;
    expect(log).toMatchObject({ actor_user_id: maria, source: "PORTAL_CLIENTE" });
  });

  it("CA-14.2 / E-17.1: outro usuário do cliente vê quem assinou e não assina de novo", async () => {
    const e = await falha(assinarPmoc(joao, p));
    expect(e?.codigo).toBe("JA_ASSINADO");
    const [u] = await amb.owner`SELECT name FROM app_user WHERE id = ${maria}`;
    expect(e?.message).toMatch(new RegExp(`^Este documento já foi assinado por ${u?.name} em `));
    const [n] = await amb.owner`SELECT count(*)::int AS n FROM document_signature
      WHERE pmoc_version_id = ${p.versaoId}`;
    expect(n?.n).toBe(1);
  });
});

describe("RN-122 / RN-133 / RN-162: quem pode assinar", () => {
  let p: PmocEmitido;
  let cliente: string;

  beforeAll(async () => {
    p = await pmocEmitido();
    cliente = await amb.usuario("CLIENTE", p.clienteId);
  }, 90_000);

  const entrada = () => ({
    tipo: "PMOC",
    versaoId: p.versaoId,
    sha256: p.sha,
    versaoDoAceite: "2",
    aceite: true,
  });

  it("RN-133: o ADM e o técnico nunca assinam (403, antes de ler)", async () => {
    expect((await falha(assinarDocumento(admCtx(), entrada(), UA, deps())))?.status).toBe(403);
    expect((await falha(assinarDocumento(ctxTecnico(t1), entrada(), UA, deps())))?.status).toBe(
      403,
    );
  });

  it("RN-162: usuário de outro cliente recebe 404", async () => {
    const outro = await amb.cenario([tipo]);
    const alheio = await amb.usuario("CLIENTE", outro.clienteId);
    const e = await falha(
      assinarDocumento(ctxCliente(alheio, outro.clienteId), entrada(), UA, deps()),
    );
    expect(e?.status).toBe(404);
  });

  it("RN-122: usuário INATIVO do cliente não assina", async () => {
    const inativo = await amb.usuario("CLIENTE", p.clienteId);
    await amb.comoSistema(
      (tx) =>
        tx`UPDATE app_user SET status = 'INATIVO', inactivated_at = now() WHERE id = ${inativo}`,
    );
    const e = await falha(
      assinarDocumento(ctxCliente(inativo, p.clienteId), entrada(), UA, deps()),
    );
    expect(e?.codigo).toBe("SEM_PERMISSAO");
  });

  it("0022: o banco recusa assinatura gravada pelo ADM em nome do cliente", async () => {
    const e = await amb.db
      .withTransaction(admCtx(), (tx) =>
        tx.execute(sql`INSERT INTO document_signature (document_type, pmoc_version_id,
          signer_user_id, client_id, signer_name, signer_email, signed_at, ip_address,
          document_sha256, acceptance_text, acceptance_text_version)
        VALUES ('PMOC_VERSAO', ${p.versaoId}, ${cliente}, ${p.clienteId}, 'X', 'x@x.test', now(),
          '203.0.113.1', ${p.sha}, 'aceite', '1')`),
      )
      .then(() => null)
      .catch((x: unknown) => x);
    expect(String((e as { cause?: unknown })?.cause ?? e)).toMatch(/RN-122, RN-133/);
  });

  it("0022: a versão não vira ASSINADO_CLIENTE sem a assinatura gravada", async () => {
    const e = await amb
      .comoSistema(
        (tx) => tx`UPDATE pmoc_version SET status = 'ASSINADO_CLIENTE',
          client_signed_pdf_file_id = pdf_file_id, client_signed_pdf_sha256 = pdf_sha256
          WHERE id = ${p.versaoId}`,
      )
      .then(() => null)
      .catch((x: unknown) => x);
    expect(String(e)).toMatch(/VR-5/);
  });

  it("E-17.1: dois usuários ao mesmo tempo; um assina e o outro vê quem assinou", async () => {
    const outro = await amb.usuario("CLIENTE", p.clienteId);
    const r = await Promise.allSettled([
      assinarDocumento(ctxCliente(cliente, p.clienteId), entrada(), UA, deps()),
      assinarDocumento(ctxCliente(outro, p.clienteId), entrada(), UA, deps()),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const recusada = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect((recusada.reason as ErroAssinatura).codigo).toBe("JA_ASSINADO");
    const [n] = await amb.owner`SELECT count(*)::int AS n FROM document_signature
      WHERE pmoc_version_id = ${p.versaoId}`;
    expect(n?.n).toBe(1);
  });
});

describe("E-17.4: PMOC histórico", () => {
  it("não é assinado", async () => {
    const p = await pmocEmitido();
    const cliente = await amb.usuario("CLIENTE", p.clienteId);
    await amb.comoSistema(
      (tx) =>
        tx`UPDATE pmoc SET status = 'HISTORICO', historic_since = now() WHERE id = ${p.pmocId}`,
    );
    const e = await falha(assinarPmoc(cliente, p));
    expect(e?.codigo).toBe("NAO_VIGENTE");
    expect(e?.message).toBe("Este PMOC não está mais vigente.");
  }, 90_000);
});

describe("RF-26: assinatura do relatório pelo cliente", () => {
  it("CA-26.1 / RN-105 / VR-5: assina, o cabeçalho acompanha, notifica ADMs e o executor e a TL-007 mostra assinado", async () => {
    const r = await relatorioEnviado(t1);
    const cliente = await amb.usuario("CLIENTE", r.clienteId);
    const res = await assinarDocumento(
      ctxCliente(cliente, r.clienteId),
      { tipo: "RELATORIO", versaoId: r.versaoId, sha256: r.sha, versaoDoAceite: "2", aceite: true },
      UA,
      deps(),
    );
    const v = await r.versao();
    expect(v.status).toBe("ASSINADO_CLIENTE");
    const [cabecalho] =
      await amb.owner`SELECT status FROM visit_report WHERE visit_id = ${r.visitaId}`;
    expect(cabecalho?.status).toBe("ASSINADO_CLIENTE");
    const final = await lerObjeto(v.client_signed_pdf_file_id as string);
    const aceito = await lerObjeto(v.pdf_file_id as string);
    expect(final.subarray(0, aceito.length).equals(aceito)).toBe(true);

    // RN-105: ADMs e o técnico executor; o outro técnico, não.
    const avisados = await amb.owner`SELECT n.recipient_user_id, u.role FROM notification n
      JOIN app_user u ON u.id = n.recipient_user_id
      WHERE n.event_type = 'RELATORIO_ASSINADO' AND n.entity_id = ${r.visitaId}`;
    const ids = avisados.map((x) => x.recipient_user_id);
    expect(ids).toContain(t1);
    expect(ids).not.toContain(t2);
    expect(avisados.some((x) => x.role === "ADM")).toBe(true);
    const [n] = await amb.owner`SELECT body FROM notification
      WHERE event_type = 'RELATORIO_ASSINADO' AND recipient_user_id = ${t1}`;
    const [visita] = await amb.owner`SELECT s.name, to_char(v.execution_date, 'DD/MM/YYYY') AS data
      FROM visit v JOIN site s ON s.id = v.site_id WHERE v.id = ${r.visitaId}`;
    expect(n?.body).toBe(
      `O relatório da visita de ${visita?.data} em ${visita?.name} foi assinado por ${res.nome}.`,
    );

    // TL-007 (INT-12, INT-14): assinado, com o hash do PDF final.
    const verificado = await amb.db.withTransaction(admCtx(), (tx) =>
      relatorioPorCodigoNaTransacao(tx, v.verification_code as string),
    );
    expect(verificado).toMatchObject({
      situacao: "ASSINADO",
      sha256: r.sha,
      sha256AssinadoCliente: v.client_signed_pdf_sha256,
    });
  }, 120_000);

  it("E-17.2: relatório retirado pelo ADM não é assinado", async () => {
    const r = await relatorioEnviado(t2);
    const cliente = await amb.usuario("CLIENTE", r.clienteId);
    await retirarDeAssinatura(
      admCtx(),
      { visitaId: r.visitaId, rowVersion: (await r.versao()).row_version as number, motivo: null },
      depsRelatorio(),
    );
    const e = await falha(
      assinarDocumento(
        ctxCliente(cliente, r.clienteId),
        {
          tipo: "RELATORIO",
          versaoId: r.versaoId,
          sha256: r.sha,
          versaoDoAceite: "2",
          aceite: true,
        },
        UA,
        deps(),
      ),
    );
    expect(e?.codigo).toBe("RETIRADO");
    expect(e?.message).toBe(
      "Este relatório foi retirado para correção e não está mais disponível para assinatura.",
    );
  }, 120_000);
});

describe("RN-133: observação de acompanhamento do PMOC aguardando assinatura (TL-120)", () => {
  const depsPmoc = () => ({ db: amb.db });
  const falhaPmoc = (p: Promise<unknown>) =>
    p.then(() => null).catch((e: unknown) => e as ErroPmoc);
  const notas = async (pmocId: string) =>
    (
      await amb.owner`SELECT n.note FROM document_follow_up_note n
      JOIN pmoc_version v ON v.id = n.pmoc_version_id WHERE v.pmoc_id = ${pmocId}`
    ).map((r) => r.note as string);

  it("grava na versão atual sem mudar o estado; a TL-120 lista com autor e versão", async () => {
    const p = await pmocEmitido();
    expect((await obterPmoc(admCtx(), p.pmocId, depsPmoc()))?.podeRegistrarObservacao).toBe(true);

    await registrarObservacaoDoPmoc(
      admCtx(),
      { pmocId: p.pmocId, nota: "  Cliente pediu mais prazo.  " },
      depsPmoc(),
    );

    const [n] = await amb.owner`SELECT * FROM document_follow_up_note
      WHERE pmoc_version_id = ${p.versaoId}`;
    expect(n).toMatchObject({ document_type: "PMOC_VERSAO", note: "Cliente pediu mais prazo." });
    const [v] = await amb.owner`SELECT status FROM pmoc_version WHERE id = ${p.versaoId}`;
    expect(v?.status).toBe("AGUARDANDO_ASSINATURA");
    const [pm] = await amb.owner`SELECT status FROM pmoc WHERE id = ${p.pmocId}`;
    expect(pm?.status).toBe("EMITIDO");

    const tela = await obterPmoc(admCtx(), p.pmocId, depsPmoc());
    expect(tela?.observacoes).toHaveLength(1);
    expect(tela?.observacoes[0]).toMatchObject({ versao: 1, nota: "Cliente pediu mais prazo." });
    // Nota interna do ADM: o cliente não a vê.
    const cliente = await amb.usuario("CLIENTE", p.clienteId);
    const doCliente = await obterPmoc(ctxCliente(cliente, p.clienteId), p.pmocId, depsPmoc());
    expect(doCliente?.observacoes).toEqual([]);
    expect(doCliente?.podeRegistrarObservacao).toBe(false);
  }, 90_000);

  it("observação em branco é recusada no campo, nada gravado", async () => {
    const p = await pmocEmitido();
    const e = await falhaPmoc(
      registrarObservacaoDoPmoc(admCtx(), { pmocId: p.pmocId, nota: "   " }, depsPmoc()),
    );
    expect(e).toMatchObject({ codigo: "VALIDACAO", campo: "nota" });
    expect(await notas(p.pmocId)).toEqual([]);
  }, 90_000);

  it("depois da assinatura do cliente não aceita mais; as notas anteriores continuam", async () => {
    const p = await pmocEmitido();
    await registrarObservacaoDoPmoc(admCtx(), { pmocId: p.pmocId, nota: "Antes" }, depsPmoc());
    await assinarPmoc(await amb.usuario("CLIENTE", p.clienteId), p);

    const e = await falhaPmoc(
      registrarObservacaoDoPmoc(admCtx(), { pmocId: p.pmocId, nota: "Depois" }, depsPmoc()),
    );
    expect(e?.codigo).toBe("ESTADO");
    expect(await notas(p.pmocId)).toEqual(["Antes"]);
    const tela = await obterPmoc(admCtx(), p.pmocId, depsPmoc());
    expect(tela?.podeRegistrarObservacao).toBe(false);
    expect(tela?.observacoes.map((o) => o.nota)).toEqual(["Antes"]);
  }, 90_000);

  it("PMOC histórico é somente leitura (RN-146)", async () => {
    const p = await pmocEmitido();
    await amb.comoSistema(
      (tx) =>
        tx`UPDATE pmoc SET status = 'HISTORICO', historic_since = now() WHERE id = ${p.pmocId}`,
    );
    const e = await falhaPmoc(
      registrarObservacaoDoPmoc(admCtx(), { pmocId: p.pmocId, nota: "x" }, depsPmoc()),
    );
    expect(e?.codigo).toBe("ESTADO");
    expect((await obterPmoc(admCtx(), p.pmocId, depsPmoc()))?.podeRegistrarObservacao).toBe(false);
  }, 90_000);

  it("RN-133: técnico e cliente não registram (SEM_PERMISSAO)", async () => {
    const p = await pmocEmitido();
    const cliente = await amb.usuario("CLIENTE", p.clienteId);
    for (const ctx of [ctxTecnico(t1), ctxCliente(cliente, p.clienteId)]) {
      const e = await falhaPmoc(
        registrarObservacaoDoPmoc(ctx, { pmocId: p.pmocId, nota: "x" }, depsPmoc()),
      );
      expect(e?.codigo).toBe("SEM_PERMISSAO");
    }
    expect(await notas(p.pmocId)).toEqual([]);
  }, 90_000);
});
