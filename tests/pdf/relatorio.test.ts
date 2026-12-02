/**
 * PDF do relatório da visita (05 §3.11: snapshot de texto). RF-25.3, RF-25.4, RN-127, RN-132, RN-187:
 * dados do cliente e do local, data e horário, técnico, elaborador, tabela por equipamento com valor e
 * unidade, texto revisado, fotos, campo de assinatura e rodapé com versão e código; a prévia (DFT-09)
 * sai sem código.
 */
import { describe, expect, it } from "vitest";
import type { DadosDoRelatorioV1 } from "../../src/modules/relatorios";
import { gerarPdfRelatorio } from "../../src/server/pdf/relatorio";
import { pngDeTeste } from "../fixtures/png";
import { textoDasPaginas } from "./texto";

const GERADO = new Date("2026-11-20T18:02:00Z");
const CODIGO = "ABCDEFGHJKMNPQRSTVWXYZ0123";

const dados: DadosDoRelatorioV1 = {
  versaoDoEsquema: 1,
  empresa: {
    razaoSocial: "Frio Bom Climatização Ltda",
    cnpj: "11222333000181",
    telefone: "4733334444",
    logoArquivoId: null,
  },
  cliente: {
    razaoSocial: "Cliente Fictício S.A.",
    nomeFantasia: "Loja Fictícia",
    cnpj: "11444777000161",
  },
  local: {
    codigo: "L001",
    nome: "Unidade Centro",
    logradouro: "Rua das Palmeiras",
    numero: "100",
    semNumero: false,
    complemento: null,
    bairro: "Centro",
    cidade: "Joinville",
    uf: "SC",
    cep: "89201000",
  },
  visita: {
    id: "00000000-0000-4000-8000-000000000001",
    mesReferencia: "2026-11-01",
    dataDeExecucao: "2026-11-20",
    inicio: "2026-11-20T12:00:00.000Z",
    fim: "2026-11-20T14:30:00.000Z",
    tecnicoExecutor: "Ana Técnica",
  },
  elaborador: "Ana Técnica",
  equipamentos: [
    {
      id: "e1",
      tag: "AC-001",
      tipo: "Split",
      ambiente: "Recepção",
      marca: "Marca",
      modelo: "X1",
      observacao: "Unidade com ruído leve.",
      atividades: [
        {
          ocorrenciaId: "o1",
          titulo: "Limpar filtros de ar",
          natureza: "VERIFICACAO",
          unidade: null,
          resultado: "OK",
          valor: null,
          requerCorretiva: true,
          observacao: "Filtro rasgado",
        },
        {
          ocorrenciaId: "o2",
          titulo: "Medir tensão de alimentação",
          natureza: "MEDICAO",
          unidade: "V",
          resultado: "OK",
          valor: 220.5,
          requerCorretiva: false,
          observacao: null,
        },
        {
          ocorrenciaId: "o3",
          titulo: "Verificar dreno",
          natureza: "VERIFICACAO",
          unidade: null,
          resultado: "NOK",
          valor: null,
          requerCorretiva: false,
          observacao: "Sem acesso",
        },
      ],
      fotos: [{ id: "f1", arquivoId: "a1", legenda: "Filtro" }],
    },
  ],
};

const TEXTO = [
  "Resumo da visita",
  "Visita preventiva realizada.",
  "",
  "Necessidades de manutenção corretiva",
  "- AC-001 – Verificar dreno (não efetuada): sem acesso ao dreno.",
].join("\n");

const gerar = (previa: boolean) =>
  gerarPdfRelatorio({
    dados,
    texto: TEXTO,
    versao: 2,
    codigoVerificacao: previa ? null : CODIGO,
    urlVerificacao: previa ? null : `https://pmoc.exemplo.test/verificar/${CODIGO}`,
    geradoEm: GERADO,
    logo: null,
    fotos: [{ arquivoId: "a1", imagem: { dados: pngDeTeste(), formato: "png" } }],
    previa,
  });

describe("RF-25.4 / RN-132: PDF do relatório", () => {
  it("imprime os dados da visita, a tabela, o texto, as fotos, a assinatura e o rodapé", async () => {
    const t = (await textoDasPaginas(await gerar(false))).join("\n");
    expect(t).toContain("Frio Bom Climatização Ltda");
    expect(t).toContain("CNPJ 11.222.333/0001-81 · Telefone (47) 3333-4444");
    expect(t).toContain("Relatório da visita");
    expect(t).toContain("Cliente: Cliente Fictício S.A. · CNPJ 11.444.777/0001-61");
    expect(t).toContain("Local: Unidade Centro (L001)");
    expect(t).toContain("Endereço: Rua das Palmeiras, 100, Centro, Joinville/SC");
    expect(t).toContain("Data da visita: 20/11/2026");
    expect(t).toContain("Horário: 09:00 às 11:30");
    expect(t).toContain("Técnico responsável: Ana Técnica"); // RF-25.3
    expect(t).toContain("Elaborado por: Ana Técnica"); // RN-127
    expect(t).toContain("AC-001 · Split · Recepção · Marca X1");
    expect(t).toContain("Limpar filtros de ar (requer corretiva)");
    expect(t).toContain("220,5 V");
    expect(t).toContain("NOK");
    expect(t).toContain("Sem acesso");
    expect(t).toContain("Observação do equipamento: Unidade com ruído leve.");
    expect(t).toContain("Visita preventiva realizada.");
    expect(t).toContain("- AC-001 – Verificar dreno (não efetuada): sem acesso ao dreno.");
    expect(t).toContain("Fotos");
    expect(t).toContain("AC-001 · Filtro");
    expect(t).toContain("Assinatura do cliente");
    expect(t).toContain("Relatório gerado digitalmente em 20/11/2026, 15:02 · v2");
    expect(t).toContain("Código de verificação: ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-23");
    expect(t).toMatch(/Página 1 de \d/);
    expect(t).not.toContain("Prévia");
    expect(t).not.toMatch(/\b(null|undefined|NaN)\b/);
  });

  it("DFT-09: a prévia tem a faixa e não tem código de verificação", async () => {
    const t = (await textoDasPaginas(await gerar(true))).join("\n");
    expect(t).toContain("Prévia – este relatório ainda não foi enviado ao cliente");
    expect(t).toContain("Prévia sem código de verificação");
    expect(t).not.toContain("Código de verificação:");
  });

  it("RN-132: sem horário registrado, a linha não sai (nunca rótulo vazio)", async () => {
    const semHorario = { ...dados, visita: { ...dados.visita, inicio: null, fim: null } };
    const pdf = await gerarPdfRelatorio({
      dados: semHorario,
      texto: TEXTO,
      versao: 1,
      codigoVerificacao: CODIGO,
      urlVerificacao: "https://pmoc.exemplo.test/x",
      geradoEm: GERADO,
      logo: null,
      fotos: [],
      previa: false,
    });
    const t = (await textoDasPaginas(pdf)).join("\n");
    expect(t).not.toContain("Horário:");
    expect(t).not.toContain("Fotos\n");
  });
});
