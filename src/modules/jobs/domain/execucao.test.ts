import { describe, expect, it } from "vitest";
import { chaveDeFalha, codigoDoErro, DATA_ISO, textoDeFalhaFinal } from "./execucao";

describe("OBS-10: job_run.error_code guarda só um código, nunca a mensagem", () => {
  it("SQLSTATE do Postgres", () => {
    expect(codigoDoErro(Object.assign(new Error("valor 'x' inválido"), { code: "23514" }))).toBe(
      "PG_23514",
    );
  });

  it("erro do Drizzle que embrulha o do banco: usa a causa", () => {
    const banco = Object.assign(new Error("detalhe com dado"), { code: "P0001" });
    expect(codigoDoErro(new Error("Failed query", { cause: banco }))).toBe("PG_P0001");
  });

  it("código do erro de domínio", () => {
    expect(codigoDoErro(Object.assign(new Error("x"), { codigo: "SEM_PERMISSAO" }))).toBe(
      "SEM_PERMISSAO",
    );
  });

  it("vários erros juntos", () => {
    expect(codigoDoErro(new AggregateError([new Error("a"), new Error("b")]))).toBe("MULTIPLOS");
  });

  it("nome do erro; Error genérico, texto ou nada viram ERRO", () => {
    expect(codigoDoErro(new TypeError("x"))).toBe("TypeError");
    expect(codigoDoErro(new Error("mensagem com e-mail fulano@x.com"))).toBe("ERRO");
    expect(codigoDoErro("texto")).toBe("ERRO");
    expect(codigoDoErro(null)).toBe("ERRO");
    expect(codigoDoErro({ code: "não é sqlstate" })).toBe("ERRO");
  });

  it("data de negócio YYYY-MM-DD", () => {
    expect(DATA_ISO.test("2026-12-01")).toBe(true);
    expect(DATA_ISO.test("01/12/2026")).toBe(false);
  });
});

describe("06 OBS-36: notificação de falha final do job", () => {
  it("texto com a fila, as tentativas e o código, sem a mensagem do erro", () => {
    expect(
      textoDeFalhaFinal({ fila: "diario", jobId: "j1", tentativas: 3, codigo: "PG_P0001" }),
    ).toEqual({
      titulo: "Falha em tarefa automática",
      corpo:
        "Processamento diário (pendências e estado dos contratos) falhou depois de 3 tentativas (código PG_P0001). A próxima execução programada tenta de novo.",
    });
    expect(
      textoDeFalhaFinal({ fila: "outra", jobId: "j1", tentativas: 1, codigo: "ERRO" }).corpo,
    ).toContain("outra falhou depois de 1 tentativa (código ERRO)");
  });

  it("uma por job", () => {
    expect(chaveDeFalha({ fila: "diario", jobId: "abc" })).toBe("job:diario:abc");
  });
});
