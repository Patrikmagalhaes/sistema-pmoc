import { describe, expect, it } from "vitest";
import { errosDaResolucao, mesmoLote, type ResolucaoDaPendencia } from "./pendencias";

const hoje = "2026-12-01";
const r = (p: Partial<ResolucaoDaPendencia>): ResolucaoDaPendencia => ({
  acao: "OK",
  dataDeExecucao: "2026-11-30",
  valorMedido: null,
  observacao: null,
  ...p,
});

describe("errosDaResolucao (RN-091; RF-30)", () => {
  it("OK de verificação com data passada: sem erro", () => {
    expect(errosDaResolucao(r({}), "VERIFICACAO", hoje)).toEqual({});
  });

  it("OK exige data de execução não futura (RN-091; E-13.4)", () => {
    expect(errosDaResolucao(r({ dataDeExecucao: null }), "VERIFICACAO", hoje)).toEqual({
      dataDeExecucao: "Informe a data de execução.",
    });
    expect(errosDaResolucao(r({ dataDeExecucao: "2026-12-02" }), "VERIFICACAO", hoje)).toEqual({
      dataDeExecucao: "Data de execução não pode ser futura.",
    });
  });

  it("E-15.2: OK de medição sem valor", () => {
    expect(errosDaResolucao(r({}), "MEDICAO", hoje)).toEqual({
      valorMedido: "Informe o valor medido.",
    });
    expect(errosDaResolucao(r({ valorMedido: 220 }), "MEDICAO", hoje)).toEqual({});
  });

  it("CA-30.1: NOK e Dispensar sem observação são rejeitados; a data não é pedida", () => {
    for (const acao of ["NOK", "DISPENSAR"] as const) {
      expect(errosDaResolucao(r({ acao, dataDeExecucao: null }), "VERIFICACAO", hoje)).toEqual({
        observacao: "Informe a observação.",
      });
      expect(
        errosDaResolucao(r({ acao, dataDeExecucao: null, observacao: "  " }), "MEDICAO", hoje),
      ).toEqual({ observacao: "Informe a observação." });
      expect(
        errosDaResolucao(
          r({ acao, dataDeExecucao: null, observacao: "Sem acesso" }),
          "MEDICAO",
          hoje,
        ),
      ).toEqual({});
    }
  });

  it("Cancelar pendência: observação opcional, nada mais exigido", () => {
    expect(
      errosDaResolucao(r({ acao: "CANCELAR", dataDeExecucao: null }), "MEDICAO", hoje),
    ).toEqual({});
  });

  it("sem resultado escolhido e valor em verificação", () => {
    expect(errosDaResolucao(r({ acao: null }), "VERIFICACAO", hoje)).toEqual({
      acao: "Escolha o resultado.",
    });
    expect(errosDaResolucao(r({ valorMedido: 1 }), "VERIFICACAO", hoje)).toEqual({
      valorMedido: "Esta atividade não tem valor.",
    });
  });
});

describe("mesmoLote (FL-15 passo 1; E-15.3)", () => {
  const p = "pmoc-1";
  it("mesma visita: ocorrências de meses diferentes podem ir juntas", () => {
    expect(
      mesmoLote([
        { visitaId: "v1", pmocId: p, mes: "2026-10-01" },
        { visitaId: "v1", pmocId: p, mes: "2026-11-01" },
      ]),
    ).toBe(true);
  });

  it("sem visita: mesmo PMOC e mês", () => {
    expect(
      mesmoLote([
        { visitaId: null, pmocId: p, mes: "2026-10-01" },
        { visitaId: null, pmocId: p, mes: "2026-10-01" },
      ]),
    ).toBe(true);
    expect(
      mesmoLote([
        { visitaId: null, pmocId: p, mes: "2026-10-01" },
        { visitaId: null, pmocId: p, mes: "2026-11-01" },
      ]),
    ).toBe(false);
  });

  it("visitas diferentes, ou com e sem visita, não", () => {
    expect(
      mesmoLote([
        { visitaId: "v1", pmocId: p, mes: "2026-10-01" },
        { visitaId: "v2", pmocId: p, mes: "2026-10-01" },
      ]),
    ).toBe(false);
    expect(
      mesmoLote([
        { visitaId: "v1", pmocId: p, mes: "2026-10-01" },
        { visitaId: null, pmocId: p, mes: "2026-10-01" },
      ]),
    ).toBe(false);
    expect(mesmoLote([])).toBe(false);
  });
});
