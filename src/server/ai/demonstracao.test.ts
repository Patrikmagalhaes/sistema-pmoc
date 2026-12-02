import { describe, expect, it } from "vitest";
import { type DadosDoRelatorioV1, entradaDaIa, montarTexto, SECOES } from "@/modules/relatorios";
import { geradorDoRelatorio } from "../relatorio";
import { geradorDeDemonstracao, MODELO_DEMONSTRACAO } from "./demonstracao";

const dados: DadosDoRelatorioV1 = {
  versaoDoEsquema: 1,
  empresa: {
    razaoSocial: "E",
    cnpj: "11222333000181",
    telefone: "4733334444",
    logoArquivoId: null,
  },
  cliente: { razaoSocial: "C", nomeFantasia: null, cnpj: "11444777000161" },
  local: {
    codigo: "L1",
    nome: "Loja Centro",
    logradouro: "Rua A",
    numero: "1",
    semNumero: false,
    complemento: null,
    bairro: null,
    cidade: "Joinville",
    uf: "SC",
    cep: "89201000",
  },
  visita: {
    id: "v",
    mesReferencia: "2026-12-01",
    dataDeExecucao: "2026-12-01",
    inicio: null,
    fim: null,
    tecnicoExecutor: "T",
  },
  elaborador: "T",
  equipamentos: [
    {
      id: "e1",
      tag: "AC-001",
      tipo: "Split",
      ambiente: "Sala",
      marca: null,
      modelo: null,
      observacao: null,
      atividades: [
        {
          ocorrenciaId: "o1",
          titulo: "Medir tensão",
          natureza: "MEDICAO",
          unidade: "V",
          resultado: "OK",
          valor: 220.5,
          requerCorretiva: false,
          observacao: null,
        },
        {
          ocorrenciaId: "o2",
          titulo: "Verificar dreno",
          natureza: "VERIFICACAO",
          unidade: null,
          resultado: "NOK",
          valor: null,
          requerCorretiva: false,
          observacao: "Sem acesso",
        },
      ],
      fotos: [],
    },
  ],
};

describe("gerador de demonstração (IA_RELATORIO=demonstracao; sem API, sem custo)", () => {
  it("monta o texto só dos registros e se identifica como demonstração", async () => {
    const r = await geradorDeDemonstracao(0).gerar(entradaDaIa(dados));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.modelo).toBe(MODELO_DEMONSTRACAO);
    const t = montarTexto(dados, r.saida);
    expect(t).toContain(`${SECOES.RESUMO}\n[Texto de demonstração, gerado sem IA]`);
    expect(t).toContain("Medições: Medir tensão: 220,5 V.");
    expect(t).toContain(
      "- AC-001 – Verificar dreno (não efetuada): Atividade não efetuada nesta visita. Sem acesso",
    );
  });

  it("em produção, o modo de demonstração cai na E-12.1 em vez de gravar texto que não é da IA", async () => {
    const g = geradorDoRelatorio(
      { IA_RELATORIO: "demonstracao", ANTHROPIC_API_KEY: undefined },
      true,
    );
    expect(await g.gerar(entradaDaIa(dados))).toEqual({
      ok: false,
      erro: "IA de demonstração não vale em produção",
    });
  });

  it("anthropic sem chave: falha com a E-12.1, sem chamar nada", async () => {
    const g = geradorDoRelatorio({ IA_RELATORIO: "anthropic", ANTHROPIC_API_KEY: "" }, false);
    expect((await g.gerar(entradaDaIa(dados))).ok).toBe(false);
  });
});
