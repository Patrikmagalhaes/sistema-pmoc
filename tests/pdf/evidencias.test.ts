/**
 * PDF final assinado pelo cliente (RN-125; ADR-08; 06 INT-12; CA-14.1, CA-26.1). Decisão do usuário
 * de 02/12/2026: a página de evidências entra por update incremental, o documento aceito fica intacto
 * no começo do arquivo e a assinatura PAdES do RT continua válida para a revisão que cobre.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { montarSnapshot } from "../../src/modules/pmoc";
import { assinarPdfComA1 } from "../../src/server/pdf/assinar";
import {
  ErroAnexoPdf,
  type EvidenciasDaAssinatura,
  gerarPdfComEvidencias,
} from "../../src/server/pdf/evidencias";
import { anexarPaginas } from "../../src/server/pdf/evidencias/anexar";
import { gerarPdfPmoc } from "../../src/server/pdf/pmoc";
import { gerarPkcs12 } from "../fixtures/certificado";
import { verificarPades } from "../fixtures/verificar-pades";
import { dadosFicticios } from "./dados";
import { abrirPdf, textoDasPaginas } from "./texto";

const QUANDO = new Date("2026-11-18T15:00:00Z");
const ASSINADO = new Date("2026-12-02T13:45:07Z");
const SENHA = "s3nh@-de-teste";

const pmocAssinadoPeloRt = async () => {
  const original = await gerarPdfPmoc({
    snapshot: montarSnapshot(dadosFicticios(1)),
    versao: 1,
    codigoVerificacao: "ABCD",
    urlVerificacao: "https://pmoc.exemplo.test/verificar/ABCD",
    geradoEm: QUANDO,
    logo: null,
    assinaturaRt: { em: QUANDO },
  });
  return assinarPdfComA1(
    original,
    {
      pkcs12: gerarPkcs12({
        nome: "RT FICTICIO",
        senha: SENHA,
        validoDe: new Date("2026-01-01T00:00:00Z"),
        validoAte: new Date("2027-12-31T00:00:00Z"),
      }),
      senha: SENHA,
    },
    {
      nome: "RT FICTICIO",
      motivo: "Responsável técnico pelo PMOC",
      local: "Joinville/SC",
      quando: QUANDO,
    },
  );
};

const evidencias = (sha: string): EvidenciasDaAssinatura => ({
  tipoDoDocumento: "PMOC",
  identificacao: [
    { rotulo: "Local", valor: "Unidade Centro (L001)" },
    { rotulo: "Versão", valor: "v1" },
  ],
  codigoVerificacao: "ABCD-EFGH",
  assinante: { nome: "Maria Cliente Fictícia", email: "maria@cliente.test" },
  assinadoEm: ASSINADO,
  fuso: "America/Sao_Paulo",
  ip: "203.0.113.7",
  userAgent: "Mozilla/5.0 (Teste)",
  sha256Aceito: sha,
  aceite: { texto: "Texto de aceite de teste, com acentuação: ação e ciência.", versao: "1" },
});

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

describe("PDF final com a página de evidências (update incremental)", () => {
  it("o PDF aceito fica intacto no começo, com o mesmo hash, e ganha uma página no fim", async () => {
    const aceito = await pmocAssinadoPeloRt();
    const final = await gerarPdfComEvidencias(aceito, evidencias(sha256(aceito)));

    expect(final.subarray(0, aceito.length).equals(aceito)).toBe(true);
    expect(sha256(final.subarray(0, aceito.length))).toBe(sha256(aceito));
    const antes = await textoDasPaginas(aceito);
    const depois = await textoDasPaginas(final);
    expect(depois).toHaveLength(antes.length + 1);
    expect(depois.slice(0, antes.length)).toEqual(antes);
  });

  it("RN-120: a assinatura do RT continua válida para a revisão que ela cobre", async () => {
    const aceito = await pmocAssinadoPeloRt();
    const final = await gerarPdfComEvidencias(aceito, evidencias(sha256(aceito)));
    expect(verificarPades(final)).toMatchObject({
      digestConfere: true,
      assinaturaConfere: true,
      certHashConfere: true,
      // Houve alteração depois da assinatura: a página de evidências.
      byteRangeCobreTudo: false,
    });
    const { doc, fechar } = await abrirPdf(final);
    try {
      expect((await doc.getMetadata()).info).toMatchObject({ IsSignaturesPresent: true });
    } finally {
      await fechar();
    }
  });

  it("CA-14.1 / CA-26.1 / INT-12: nome, e-mail, data e hora com fuso, IP, user-agent, hash, código e aceite", async () => {
    const aceito = await pmocAssinadoPeloRt();
    // Hash fixo: o do arquivo muda a cada execução (o certificado de teste é gerado na hora).
    const sha = "0123456789abcdef".repeat(4);
    const final = await gerarPdfComEvidencias(aceito, evidencias(sha));
    const ultima = (await textoDasPaginas(final)).at(-1) ?? "";
    expect(ultima).toContain("Evidências da assinatura eletrônica");
    expect(ultima).toContain("Maria Cliente Fictícia");
    expect(ultima).toContain("maria@cliente.test");
    expect(ultima).toContain("02/12/2026 10:45:07");
    expect(ultima).toContain("America/Sao_Paulo");
    expect(ultima).toContain("203.0.113.7");
    expect(ultima).toContain("Mozilla/5.0 (Teste)");
    expect(ultima).toContain("Este é o resumo SHA-256 do documento aceito");
    expect(ultima).toContain(sha);
    expect(ultima).toContain("ABCD-EFGH");
    expect(ultima).toContain("Texto de aceite de teste, com acentuação: ação e ciência.");
    expect(ultima).toContain("(versão 1)");
    expect(ultima).toMatchSnapshot();
  });

  it("sem user-agent, a linha não aparece", async () => {
    const aceito = await pmocAssinadoPeloRt();
    const final = await gerarPdfComEvidencias(aceito, {
      ...evidencias(sha256(aceito)),
      userAgent: null,
    });
    expect((await textoDasPaginas(final)).at(-1)).not.toContain("user-agent");
  });

  it("recusa o que não é PDF, em vez de gerar arquivo inválido", () => {
    expect(() => anexarPaginas(Buffer.from("não é PDF"), Buffer.from("x"))).toThrow(ErroAnexoPdf);
  });
});
