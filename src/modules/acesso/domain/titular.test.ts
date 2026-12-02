import { describe, expect, it } from "vitest";
import { errosDoPedido, pedidoEmDestaque, prazoDoPedido, somarDias } from "./titular";

/** TL-140; 06 LG-20 (prazo de 15 dias); 03 `data_subject_request.due_on`. */
describe("pedido de titular (TL-140)", () => {
  it("prazo = recebido em + 15 dias, atravessando mês e ano", () => {
    expect(prazoDoPedido("2026-12-02")).toBe("2026-12-17");
    expect(prazoDoPedido("2026-12-20")).toBe("2027-01-04");
    expect(prazoDoPedido("2027-02-20")).toBe("2027-03-07");
  });

  it("destaque: aberto com prazo em até 3 dias, inclusive vencido; respondido nunca", () => {
    const hoje = "2026-12-10";
    expect(pedidoEmDestaque({ situacao: "ABERTO", prazo: "2026-12-13" }, hoje)).toBe(true);
    expect(pedidoEmDestaque({ situacao: "ABERTO", prazo: "2026-12-14" }, hoje)).toBe(false);
    expect(pedidoEmDestaque({ situacao: "ABERTO", prazo: "2026-12-01" }, hoje)).toBe(true);
    expect(pedidoEmDestaque({ situacao: "CONCLUIDO", prazo: "2026-12-11" }, hoje)).toBe(false);
  });

  it("campos obrigatórios, e-mail, tipo do enum e data não futura", () => {
    const hoje = "2026-12-10";
    expect(errosDoPedido({ nome: " ", email: "", tipo: "X", recebidoEm: "" }, hoje)).toEqual({
      nome: "Informe o nome do titular.",
      email: "Informe o e-mail.",
      tipo: "Escolha o tipo.",
      recebidoEm: "Informe a data do pedido.",
    });
    expect(
      errosDoPedido(
        { nome: "Ana", email: "ana@", tipo: "CORRECAO", recebidoEm: "2026-12-11" },
        hoje,
      ),
    ).toEqual({ email: "E-mail inválido.", recebidoEm: "A data não pode ser futura." });
    expect(
      errosDoPedido(
        { nome: "Ana", email: "ana@x.com.br", tipo: "PORTABILIDADE", recebidoEm: hoje },
        hoje,
      ),
    ).toEqual({});
  });

  it("somarDias lida com ano bissexto", () => {
    expect(somarDias("2028-02-28", 1)).toBe("2028-02-29");
  });
});
