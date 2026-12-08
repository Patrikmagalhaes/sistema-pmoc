/**
 * Etapa 9 – portal do cliente (RF-27, RF-32; FL-16; TL-300 a TL-306; RN-147, RN-161 a RN-163, RN-171;
 * DFT-15, DFT-16; CA-27.1, CA-27.2, CA-32.1, CA-32.2) e isolamento entre clientes (decisão B13; 06
 * SEG-25): o cliente A só vê e só baixa o que é dele.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lerArquivo } from "../../src/modules/arquivos";
import { assinarDocumento } from "../../src/modules/assinaturas";
import { cabecalhoDoPortal } from "../../src/modules/clientes";
import { equipamentosDoPortal } from "../../src/modules/equipamentos";
import { pmocDoPortal, pmocsDoPortal } from "../../src/modules/pmoc";
import {
  type FiltrosDeRelatorioNoPortal,
  relatorioDoPortal,
  relatoriosDoPortal,
  retirarDeAssinatura,
} from "../../src/modules/relatorios";
import { agendarVisita, visitasDoPortal } from "../../src/modules/visitas";
import { buildContext } from "../../src/server/context";
import { gerarPdfComEvidencias } from "../../src/server/pdf/evidencias";
import { type AmbienteDeEmissao, prepararEmissao } from "./fixture-emissao";
import { depsRelatorio, type RelatorioEnviado, relatorioEnviado } from "./fixture-relatorio";
import { admCtx } from "./helpers";

const AGORA = new Date("2026-11-18T15:00:00Z");
const REQ = "00000000-0000-4000-8000-0000000000b1";

let amb: AmbienteDeEmissao;
let tipo: { id: string; grupoId: string };
let tecnico: string;
let a: RelatorioEnviado;
let b: RelatorioEnviado;
let usuarioA: string;
let usuarioB: string;

const ctxCliente = (userId: string, clientId: string) =>
  buildContext({
    userId,
    role: "CLIENTE",
    clientId,
    requestId: REQ,
    source: "PORTAL_CLIENTE",
    ipAddress: "203.0.113.20",
  });
const deA = () => ctxCliente(usuarioA, a.clienteId);
const deps = () => ({ db: amb.db });
const filtros: FiltrosDeRelatorioNoPortal = {
  localId: null,
  de: null,
  ate: null,
  estado: null,
  pagina: 1,
  porPagina: 20,
};

beforeAll(async () => {
  amb = await prepararEmissao("pmoc_portal", AGORA);
  tipo = await amb.novoTipo("POR", ["MM", "MM"]);
  tecnico = await amb.usuario("TECNICO");
  a = await relatorioEnviado(amb, tipo, tecnico, AGORA);
  b = await relatorioEnviado(amb, tipo, tecnico, AGORA);
  usuarioA = await amb.usuario("CLIENTE", a.clienteId);
  usuarioB = await amb.usuario("CLIENTE", b.clienteId);
}, 240_000);

afterAll(async () => {
  await amb.encerrar();
});

describe("TL-300 a TL-306: o cliente A só vê o que é dele (RN-161)", () => {
  it("cabeçalho: nome do cliente e só os locais dele (Q2)", async () => {
    const c = await cabecalhoDoPortal(deA(), deps());
    expect(c?.locais.map((l) => l.id)).toEqual([a.localId]);
  });

  it("TL-302: só o PMOC do A, com a versão atual aguardando assinatura", async () => {
    const r = await pmocsDoPortal(deA(), { localId: null }, deps());
    expect(r?.map((p) => p.id)).toEqual([a.pmocId]);
    expect(r?.[0]).toMatchObject({ estado: "EMITIDO", versaoAtual: 1, assinadoPor: null });
    expect(await pmocsDoPortal(deA(), { localId: b.localId }, deps())).toEqual([]);
  });

  it("RN-147: PMOC em RASCUNHO não aparece nem abre", async () => {
    const c = await amb.cenario([tipo]);
    const u = await amb.usuario("CLIENTE", c.clienteId);
    const ctx = ctxCliente(u, c.clienteId);
    expect(await pmocsDoPortal(ctx, { localId: null }, deps())).toEqual([]);
    expect(await pmocDoPortal(ctx, c.pmocId, deps())).toBeNull();
  });

  it("TL-303: o PMOC do B é como se não existisse (RN-162)", async () => {
    expect(await pmocDoPortal(deA(), b.pmocId, deps())).toBeNull();
    const d = await pmocDoPortal(deA(), a.pmocId, deps());
    expect(d).toMatchObject({ podeAssinar: true, anteriores: [] });
    expect(d?.atual.codigoImpresso).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{1,4})+$/);
  });

  it("TL-304 (CA-27.1): só o relatório do A; filtros por local, período e estado", async () => {
    const r = await relatoriosDoPortal(deA(), filtros, deps());
    expect(r?.linhas.map((x) => x.id)).toEqual([a.relatorioId]);
    expect(r?.linhas[0]).toMatchObject({ estado: "AGUARDANDO_ASSINATURA", versao: 1 });
    expect(r?.linhas[0]?.tecnico).toBeTruthy(); // nome do executor (0023), que a RLS esconderia
    const vazio = async (f: Partial<typeof filtros>) =>
      (await relatoriosDoPortal(deA(), { ...filtros, ...f }, deps()))?.total;
    expect(await vazio({ localId: b.localId })).toBe(0);
    expect(await vazio({ estado: "ASSINADO_CLIENTE" })).toBe(0);
    expect(await vazio({ de: "2099-01-01" })).toBe(0);
    expect(await vazio({ estado: "AGUARDANDO_ASSINATURA", de: "2000-01-01" })).toBe(1);
  });

  it("TL-305: o relatório do B é como se não existisse (RN-162)", async () => {
    expect(await relatorioDoPortal(deA(), b.relatorioId, deps())).toBeNull();
    const d = await relatorioDoPortal(deA(), a.relatorioId, deps());
    expect(d).toMatchObject({ podeAssinar: true, anteriores: [] });
    expect(d?.cabecalho).toMatchObject({ visitaId: a.visitaId, retirado: false });
    expect(d?.visivel).toMatchObject({ id: a.versaoId, estado: "AGUARDANDO_ASSINATURA" });
  });

  it("TL-301 (DFT-15): Próximas com o técnico; A_AGENDAR não aparece; Realizadas com o relatório", async () => {
    const [v2] = await amb.owner`SELECT id, row_version FROM visit
      WHERE pmoc_id = ${a.pmocId} AND reference_month_index = 2`;
    await agendarVisita(
      admCtx(),
      {
        id: v2?.id,
        rowVersion: v2?.row_version,
        data: "2026-12-15",
        horario: "08:30",
        tecnicoId: tecnico,
      },
      { db: amb.db },
      AGORA,
    );
    const aba = (x: "PROXIMAS" | "REALIZADAS" | "CANCELADAS") =>
      visitasDoPortal(deA(), { aba: x, localId: null, pagina: 1, porPagina: 20 }, deps());
    const proximas = await aba("PROXIMAS");
    expect(proximas?.linhas.map((v) => v.id)).toEqual([v2?.id]);
    expect(proximas?.linhas[0]).toMatchObject({ data: "2026-12-15", horario: "08:30" });
    expect(proximas?.linhas[0]?.tecnico).toBeTruthy();
    const realizadas = await aba("REALIZADAS");
    expect(realizadas?.linhas.map((v) => [v.id, v.relatorioId])).toEqual([
      [a.visitaId, a.relatorioId],
    ]);
    expect((await aba("CANCELADAS"))?.total).toBe(0);
    // Nenhuma visita do B em nenhuma aba.
    const ids = [...(proximas?.linhas ?? []), ...(realizadas?.linhas ?? [])].map((v) => v.id);
    expect(ids).not.toContain(b.visitaId);
  });

  it("TL-306: só os equipamentos ativos do A", async () => {
    const r = await equipamentosDoPortal(deA(), { localId: null, tipoId: null }, deps());
    const [doB] = await amb.owner`SELECT id FROM equipment WHERE site_id = ${b.localId}`;
    expect(r?.linhas.length).toBeGreaterThan(0);
    expect(r?.linhas.map((e) => e.id)).not.toContain(doB?.id);
    expect(r?.tipos.map((t) => t.id)).toEqual([tipo.id]);
  });
});

describe("downloads (RN-171; /api/arquivos/:id)", () => {
  const baixar = (ctx: ReturnType<typeof deA>, id: string) => lerArquivo(ctx, id, amb.arquivos);

  it("o cliente A baixa o PDF do PMOC e do relatório dele e recebe 404 nos do B", async () => {
    const [pa] = await amb.owner`SELECT pdf_file_id FROM pmoc_version WHERE pmoc_id = ${a.pmocId}`;
    const [pb] = await amb.owner`SELECT pdf_file_id FROM pmoc_version WHERE pmoc_id = ${b.pmocId}`;
    expect(await baixar(deA(), pa?.pdf_file_id)).not.toBeNull();
    expect(await baixar(deA(), pb?.pdf_file_id)).toBeNull();
    expect(await baixar(deA(), a.pdfArquivoId)).not.toBeNull();
    expect(await baixar(deA(), b.pdfArquivoId)).toBeNull();
  });

  it("o técnico não baixa por aqui (a rota do app é a dele)", async () => {
    const t = buildContext({
      userId: tecnico,
      role: "TECNICO",
      requestId: REQ,
      source: "PWA_TECNICO",
    });
    expect(await baixar(t, a.pdfArquivoId)).toBeNull();
  });

  it("CA-27.2: depois de assinado, o PDF final é do A e não do B", async () => {
    await assinarDocumento(
      ctxCliente(usuarioB, b.clienteId),
      { tipo: "RELATORIO", versaoId: b.versaoId, sha256: b.sha, versaoDoAceite: "2", aceite: true },
      { userAgent: null },
      {
        db: amb.db,
        armazenamento: amb.arquivos.armazenamento,
        gerarPdfFinal: gerarPdfComEvidencias,
      },
    );
    const vb = await b.versao();
    expect(
      await baixar(ctxCliente(usuarioB, b.clienteId), vb.client_signed_pdf_file_id as string),
    ).not.toBeNull();
    expect(await baixar(deA(), vb.client_signed_pdf_file_id as string)).toBeNull();
    const d = await relatorioDoPortal(ctxCliente(usuarioB, b.clienteId), b.relatorioId, deps());
    expect(d).toMatchObject({ podeAssinar: false });
    expect(d?.visivel?.pdfAssinadoArquivoId).toBe(vb.client_signed_pdf_file_id);
    expect(d?.visivel?.assinadoPor).toBeTruthy();
  }, 60_000);
});

describe("DFT-16 / RN-129: relatório retirado pelo ADM", () => {
  it("some da lista, a TL-305 mostra a E-17.2 e o PDF retirado não é mais baixado", async () => {
    await retirarDeAssinatura(
      admCtx(),
      { visitaId: a.visitaId, rowVersion: (await a.versao()).row_version as number, motivo: null },
      depsRelatorio(amb),
    );
    expect((await relatoriosDoPortal(deA(), filtros, deps()))?.total).toBe(0);
    const d = await relatorioDoPortal(deA(), a.relatorioId, deps());
    expect(d).toMatchObject({ visivel: null, podeAssinar: false });
    expect(d?.cabecalho.retirado).toBe(true);
    expect(await lerArquivo(deA(), a.pdfArquivoId, amb.arquivos)).toBeNull();
    const realizadas = await visitasDoPortal(
      deA(),
      { aba: "REALIZADAS", localId: null, pagina: 1, porPagina: 20 },
      deps(),
    );
    expect(realizadas?.linhas[0]?.relatorioId).toBeNull();
  });
});
