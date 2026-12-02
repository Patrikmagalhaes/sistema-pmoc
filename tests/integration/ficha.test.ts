/**
 * Etapa 9 – ficha atualizada do PMOC (RF-16; FL-09 "ficha atualizada"; RN-131; DM-16; VP-8; CA-16.1;
 * E-09.4) e a aba "Ficha histórico" da TL-120. ADM e o próprio cliente geram; o técnico e o cliente
 * de outro PMOC recebem 404 (RN-162, RN-166).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lerArquivo } from "../../src/modules/arquivos";
import { type ErroFicha, fichaDoPmoc, gerarFichaAtualizada } from "../../src/modules/pmoc";
import { buildContext } from "../../src/server/context";
import { gerarPdfPmoc } from "../../src/server/pdf/pmoc";
import { textoDasPaginas } from "../pdf/texto";
import { type AmbienteDeEmissao, prepararEmissao } from "./fixture-emissao";
import { ctxTecnico, type RelatorioEnviado, relatorioEnviado } from "./fixture-relatorio";
import { admCtx } from "./helpers";

const AGORA = new Date("2026-11-18T15:00:00Z");
const REQ = "00000000-0000-4000-8000-0000000000b2";

let amb: AmbienteDeEmissao;
let a: RelatorioEnviado;
let tecnico: string;
let clienteA: string;

const ctxCliente = (userId: string, clientId: string) =>
  buildContext({ userId, role: "CLIENTE", clientId, requestId: REQ, source: "PORTAL_CLIENTE" });
const deps = () => ({
  db: amb.db,
  armazenamento: amb.arquivos.armazenamento,
  gerarPdf: gerarPdfPmoc,
  versaoApp: "0.1.0",
});
const falha = (p: Promise<unknown>) => p.then(() => null).catch((e: unknown) => e as ErroFicha);

beforeAll(async () => {
  amb = await prepararEmissao("pmoc_ficha", AGORA);
  const tipo = await amb.novoTipo("FIC", ["MM", "MM"]);
  tecnico = await amb.usuario("TECNICO");
  a = await relatorioEnviado(amb, tipo, tecnico, AGORA);
  clienteA = await amb.usuario("CLIENTE", a.clienteId);
}, 240_000);

afterAll(async () => {
  await amb.encerrar();
});

describe("RF-16 / RN-131: ficha atualizada", () => {
  it("CA-16.1: o cliente baixa a ficha com os registros (OK no mês 1), sem assinatura nem código", async () => {
    const r = await gerarFichaAtualizada(ctxCliente(clienteA, a.clienteId), a.pmocId, deps());
    const arquivo = await lerArquivo(ctxCliente(clienteA, a.clienteId), r.arquivoId, amb.arquivos);
    expect(arquivo?.mime).toBe("application/pdf");
    const texto = (await textoDasPaginas(arquivo?.bytes as Buffer)).join("\n");
    expect(texto).toContain("Ficha atualizada gerada em");
    expect(texto).toContain("sem assinatura");
    expect(texto).toContain("O PMOC assinado não muda.");
    expect(texto).not.toContain("Código de verificação");
    expect(texto).not.toContain("Assinado digitalmente");
    expect(texto).toMatch(/\bOK\b/);

    // DM-16: cada ficha fica registrada; o arquivo é do cliente do PMOC (SEG-22).
    const [f] = await amb.owner`SELECT f.pmoc_id, f.renderer_version, s.kind, s.client_id
      FROM pmoc_ficha_export f JOIN stored_file s ON s.id = f.file_id
      WHERE f.file_id = ${r.arquivoId}`;
    expect(f).toMatchObject({
      pmoc_id: a.pmocId,
      renderer_version: "0.1.0",
      kind: "FICHA_ATUALIZADA_PDF",
      client_id: a.clienteId,
    });
    // O PMOC assinado não muda: a versão continua com o mesmo PDF e a mesma situação.
    const [v] =
      await amb.owner`SELECT count(*)::int AS n FROM pmoc_version WHERE pmoc_id = ${a.pmocId}`;
    expect(v?.n).toBe(1);
  }, 60_000);

  it("o ADM também gera; a aba Ficha histórico mostra OK no mês 1", async () => {
    const r = await gerarFichaAtualizada(admCtx(), a.pmocId, deps());
    expect(r.arquivoId).toMatch(/^[0-9a-f-]{36}$/);
    const ficha = await fichaDoPmoc(admCtx(), a.pmocId, { db: amb.db });
    expect(ficha?.length).toBeGreaterThan(0);
    for (const e of ficha ?? []) for (const x of e.atividades) expect(x.estados[1]).toBe("OK");
  }, 60_000);

  it("RN-162 / RN-166: cliente de outro PMOC e técnico recebem 404; a ficha do A não é baixada pelo B", async () => {
    const outro = await amb.cenario([]);
    const clienteB = await amb.usuario("CLIENTE", outro.clienteId);
    const deB = ctxCliente(clienteB, outro.clienteId);
    expect((await falha(gerarFichaAtualizada(deB, a.pmocId, deps())))?.status).toBe(404);
    expect((await falha(gerarFichaAtualizada(ctxTecnico(tecnico), a.pmocId, deps())))?.status).toBe(
      404,
    );
    const r = await gerarFichaAtualizada(ctxCliente(clienteA, a.clienteId), a.pmocId, deps());
    expect(await lerArquivo(deB, r.arquivoId, amb.arquivos)).toBeNull();
    expect(
      await fichaDoPmoc(ctxCliente(clienteA, a.clienteId), a.pmocId, { db: amb.db }),
    ).toBeNull();
  }, 60_000);

  it("E-09.4: falha no PDF não grava nada", async () => {
    const antes = (await amb.owner`SELECT count(*)::int AS n FROM pmoc_ficha_export`)[0]?.n;
    const e = await falha(
      gerarFichaAtualizada(admCtx(), a.pmocId, {
        ...deps(),
        gerarPdf: async () => {
          throw new Error("falha simulada");
        },
      }),
    );
    expect(e).toMatchObject({
      codigo: "FALHOU",
      message: "Não foi possível gerar a ficha. Tente novamente.",
    });
    expect((await amb.owner`SELECT count(*)::int AS n FROM pmoc_ficha_export`)[0]?.n).toBe(antes);
  });

  it("RN-147: PMOC em RASCUNHO não tem ficha", async () => {
    const c = await amb.cenario([]);
    expect((await falha(gerarFichaAtualizada(admCtx(), c.pmocId, deps())))?.status).toBe(404);
  });
});
