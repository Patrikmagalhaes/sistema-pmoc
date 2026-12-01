import { describe, expect, it } from "vitest";
import {
  type AtividadeDaVisita,
  aRegistrar,
  FOTO,
  faltantesDaVisita,
  faltantesDoRegistro,
  MENSAGEM_FALTANTE,
  MENSAGEM_FOTO,
  problemaNaDataDeExecucao,
  problemaNaFoto,
  problemaNoRascunho,
  type RegistroLocal,
} from "./execucao";

const verificacao: AtividadeDaVisita = {
  ocorrenciaId: "o1",
  equipamentoId: "e1",
  natureza: "VERIFICACAO",
  exigeFoto: false,
};
const medicao: AtividadeDaVisita = { ...verificacao, ocorrenciaId: "o2", natureza: "MEDICAO" };
const vazio: RegistroLocal = {
  resultado: null,
  valorMedido: null,
  requerCorretiva: false,
  observacao: null,
};

describe("RN-085 / CA-23.1: o que falta para finalizar, por atividade (TL-204)", () => {
  it("sem registro ou sem marcação", () => {
    expect(faltantesDoRegistro(verificacao, null, 0)).toEqual(["SEM_MARCACAO"]);
    expect(faltantesDoRegistro(verificacao, vazio, 0)).toEqual(["SEM_MARCACAO"]);
  });

  it("RN-082 / CA-21.1: MEDICAO + OK exige valor; MEDICAO + NOK não", () => {
    expect(faltantesDoRegistro(medicao, { ...vazio, resultado: "OK" }, 0)).toEqual(["SEM_VALOR"]);
    expect(faltantesDoRegistro(medicao, { ...vazio, resultado: "OK", valorMedido: 0 }, 0)).toEqual(
      [],
    );
    expect(
      faltantesDoRegistro(medicao, { ...vazio, resultado: "NOK", observacao: "sem acesso" }, 0),
    ).toEqual([]);
  });

  it("RN-083 / CA-21.2: NOK exige observação (espaços não contam)", () => {
    expect(faltantesDoRegistro(verificacao, { ...vazio, resultado: "NOK" }, 0)).toEqual([
      "NOK_SEM_OBSERVACAO",
    ]);
    expect(
      faltantesDoRegistro(verificacao, { ...vazio, resultado: "NOK", observacao: "   " }, 0),
    ).toEqual(["NOK_SEM_OBSERVACAO"]);
  });

  it("RN-193: 'requer corretiva' exige observação", () => {
    const r: RegistroLocal = { ...vazio, resultado: "OK", requerCorretiva: true };
    expect(faltantesDoRegistro(verificacao, r, 0)).toEqual(["CORRETIVA_SEM_OBSERVACAO"]);
    expect(faltantesDoRegistro(verificacao, { ...r, observacao: "vazamento" }, 0)).toEqual([]);
  });

  it("RN-185: atividade que exige foto precisa de ≥ 1 foto do equipamento na visita", () => {
    const comFoto = { ...verificacao, exigeFoto: true };
    const ok: RegistroLocal = { ...vazio, resultado: "OK" };
    expect(faltantesDoRegistro(comFoto, ok, 0)).toEqual(["SEM_FOTO"]);
    expect(faltantesDoRegistro(comFoto, ok, 1)).toEqual([]);
    // NOK também exige a foto: a regra é da atividade, não do resultado.
    expect(faltantesDoRegistro(comFoto, { ...vazio, resultado: "NOK" }, 0)).toEqual([
      "NOK_SEM_OBSERVACAO",
      "SEM_FOTO",
    ]);
  });

  it("textos do TL-204", () => {
    expect(MENSAGEM_FALTANTE.SEM_MARCACAO).toBe("sem marcação");
    expect(MENSAGEM_FALTANTE.SEM_FOTO).toBe("sem foto");
  });
});

describe("RN-085: faltantes da visita inteira, agrupados por equipamento", () => {
  it("uma foto do equipamento vale para todas as atividades dele que exigem foto", () => {
    const atividades: AtividadeDaVisita[] = [
      { ...verificacao, exigeFoto: true },
      { ...medicao, exigeFoto: true },
      { ocorrenciaId: "o3", equipamentoId: "e2", natureza: "VERIFICACAO", exigeFoto: true },
    ];
    const registros = new Map<string, RegistroLocal>([
      ["o1", { ...vazio, resultado: "OK" }],
      ["o2", { ...vazio, resultado: "OK", valorMedido: 220 }],
      ["o3", { ...vazio, resultado: "OK" }],
    ]);
    const fotos = new Map([["e1", 1]]);
    expect(faltantesDaVisita(atividades, registros, fotos)).toEqual([
      { ocorrenciaId: "o3", equipamentoId: "e2", faltantes: ["SEM_FOTO"] },
    ]);
  });

  it("visita completa não tem faltantes", () => {
    const registros = new Map([["o1", { ...vazio, resultado: "OK" as const }]]);
    expect(faltantesDaVisita([verificacao], registros, new Map())).toEqual([]);
  });

  it("RN-086: registra PREVISTA e PENDENTE; resolvida (CF-09) ou fora do plano (CF-06) não conta", () => {
    expect(["PREVISTA", "PENDENTE"].every(aRegistrar)).toBe(true);
    expect(["OK", "NOK", "NAO_PREVISTA"].some(aRegistrar)).toBe(false);
  });
});

describe("rascunho: o que nunca pode ser gravado (CHECKs sempre válidos de occurrence_record)", () => {
  it("'requer corretiva' só com OK (RN-193)", () => {
    expect(problemaNoRascunho("VERIFICACAO", { ...vazio, requerCorretiva: true })).toBe(
      "CORRETIVA_SEM_OK",
    );
    expect(
      problemaNoRascunho("VERIFICACAO", { ...vazio, resultado: "NOK", requerCorretiva: true }),
    ).toBe("CORRETIVA_SEM_OK");
    expect(
      problemaNoRascunho("VERIFICACAO", { ...vazio, resultado: "OK", requerCorretiva: true }),
    ).toBeNull();
  });

  it("valor medido só em MEDICAO (RN-082)", () => {
    expect(problemaNoRascunho("VERIFICACAO", { ...vazio, valorMedido: 1 })).toBe(
      "VALOR_EM_VERIFICACAO",
    );
    expect(problemaNoRascunho("MEDICAO", { ...vazio, valorMedido: 1 })).toBeNull();
  });

  it("valor que não cabe em numeric(14,4) ou não é número (E-11.7)", () => {
    expect(problemaNoRascunho("MEDICAO", { ...vazio, valorMedido: Number.NaN })).toBe(
      "VALOR_INVALIDO",
    );
    expect(problemaNoRascunho("MEDICAO", { ...vazio, valorMedido: 1e10 })).toBe("VALOR_INVALIDO");
    expect(problemaNoRascunho("MEDICAO", { ...vazio, valorMedido: -9999999999.9999 })).toBeNull();
  });
});

describe("RN-185 / AF-17: fotos", () => {
  it("valores do tratamento no aparelho e dos limites", () => {
    expect(FOTO).toMatchObject({
      ladoMaior: 1600,
      qualidade: 0.7,
      porEquipamento: 10,
      bytesMaximos: 10 * 1024 * 1024,
    });
  });

  it("aceita JPEG, PNG e WebP até 10 MB, no máximo 10 por equipamento", () => {
    expect(problemaNaFoto({ tipo: "image/jpeg", bytes: 300_000, jaNoEquipamento: 9 })).toBeNull();
    expect(problemaNaFoto({ tipo: "image/png", bytes: 1, jaNoEquipamento: 0 })).toBeNull();
    expect(problemaNaFoto({ tipo: "image/webp", bytes: 1, jaNoEquipamento: 0 })).toBeNull();
    expect(problemaNaFoto({ tipo: "image/heic", bytes: 1, jaNoEquipamento: 0 })).toBe("FORMATO");
    expect(problemaNaFoto({ tipo: "image/jpeg", bytes: 0, jaNoEquipamento: 0 })).toBe("TAMANHO");
    expect(
      problemaNaFoto({ tipo: "image/jpeg", bytes: 10 * 1024 * 1024 + 1, jaNoEquipamento: 0 }),
    ).toBe("TAMANHO");
    expect(problemaNaFoto({ tipo: "image/jpeg", bytes: 1, jaNoEquipamento: 10 })).toBe("LIMITE");
  });

  it("mensagens E-11.11 e RN-185", () => {
    expect(MENSAGEM_FOTO.LIMITE).toBe("Limite de 10 fotos por equipamento.");
    expect(MENSAGEM_FOTO.FORMATO).toBe("Formato de foto não aceito. Use a câmera pelo app.");
  });
});

describe("problemaNaDataDeExecucao (E-13.4; RN-031)", () => {
  const hoje = "2026-12-01";

  it("hoje e datas passadas valem", () => {
    expect(problemaNaDataDeExecucao("2026-12-01", hoje)).toBeNull();
    expect(problemaNaDataDeExecucao("2026-11-20", hoje)).toBeNull();
  });

  it("data futura é recusada", () => {
    expect(problemaNaDataDeExecucao("2026-12-02", hoje)).toBe("FUTURA");
  });

  it("vazia ou inexistente é inválida", () => {
    expect(problemaNaDataDeExecucao(null, hoje)).toBe("INVALIDA");
    expect(problemaNaDataDeExecucao("", hoje)).toBe("INVALIDA");
    expect(problemaNaDataDeExecucao("2026-02-30", hoje)).toBe("INVALIDA");
    expect(problemaNaDataDeExecucao("01/12/2026", hoje)).toBe("INVALIDA");
  });
});
