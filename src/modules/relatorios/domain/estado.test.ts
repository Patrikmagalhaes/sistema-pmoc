import { describe, expect, it } from "vitest";
import { acoesDoRelatorio } from "./estado";
import { LIMITE_POR_VERSAO } from "./ia";

const ligadas = (a: ReturnType<typeof acoesDoRelatorio>) =>
  Object.entries(a)
    .filter(([, v]) => v)
    .map(([k]) => k)
    .sort();

describe("acoesDoRelatorio (doc 02 §7.6; FL-12, FL-14; TL-133, TL-205)", () => {
  it("visita não registrada: nenhuma ação", () => {
    expect(
      ligadas(acoesDoRelatorio({ canal: "PAINEL", escreve: true, estado: null, geracoes: 0 })),
    ).toEqual([]);
  });

  it.each(["PAINEL", "APP"] as const)(
    "%s em rascunho: gerar, editar, pré-visualizar e enviar",
    (canal) => {
      expect(
        ligadas(acoesDoRelatorio({ canal, escreve: true, estado: "RASCUNHO", geracoes: 0 })),
      ).toEqual(["editar", "enviar", "gerar", "previsualizar"]);
    },
  );

  it("SEG-65: depois de 3 gerações na versão, só o texto manual", () => {
    const a = acoesDoRelatorio({
      canal: "APP",
      escreve: true,
      estado: "RASCUNHO",
      geracoes: LIMITE_POR_VERSAO,
    });
    expect(a.gerar).toBe(false);
    expect(a.editar).toBe(true);
  });

  it("FL-14: aguardando assinatura, o ADM retira ou registra observação (RN-129, RN-133)", () => {
    expect(
      ligadas(
        acoesDoRelatorio({
          canal: "PAINEL",
          escreve: true,
          estado: "AGUARDANDO_ASSINATURA",
          geracoes: 1,
        }),
      ),
    ).toEqual(["baixarPdf", "registrarObservacao", "retirar"]);
  });

  it("FL-14: assinado, o ADM cria nova versão (RN-130)", () => {
    expect(
      ligadas(
        acoesDoRelatorio({
          canal: "PAINEL",
          escreve: true,
          estado: "ASSINADO_CLIENTE",
          geracoes: 0,
        }),
      ),
    ).toEqual(["baixarPdf", "criarNovaVersao"]);
  });

  it.each(["AGUARDANDO_ASSINATURA", "ASSINADO_CLIENTE"] as const)(
    "TL-205 %s: técnico só baixa o PDF (FL-12 passo 8)",
    (estado) => {
      expect(
        ligadas(acoesDoRelatorio({ canal: "APP", escreve: true, estado, geracoes: 0 })),
      ).toEqual(["baixarPdf"]);
    },
  );

  it("E-12.8: visita finalizada pelo ADM é só leitura para o técnico", () => {
    expect(
      ligadas(acoesDoRelatorio({ canal: "APP", escreve: false, estado: "RASCUNHO", geracoes: 0 })),
    ).toEqual([]);
    expect(
      ligadas(
        acoesDoRelatorio({
          canal: "APP",
          escreve: false,
          estado: "AGUARDANDO_ASSINATURA",
          geracoes: 0,
        }),
      ),
    ).toEqual(["baixarPdf"]);
  });
});
