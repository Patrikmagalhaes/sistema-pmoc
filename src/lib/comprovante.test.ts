import { describe, expect, it } from "vitest";
import { montarConteudoDoComprovante, textoDoComprovante } from "./comprovante";

const base = {
  visitaId: "v1",
  inicio: "2026-11-20T12:00:00.000Z",
  fim: "2026-11-20T14:30:00.000Z",
  tecnico: "Ana Técnica",
  local: { codigo: "L001", nome: "Unidade Centro", endereco: "Rua A, 1 – Joinville/SC" },
  equipamentos: [
    { id: "e1", tag: "AC-001", tipo: "Split", ambiente: "Sala 1" },
    { id: "e2", tag: "AC-002", tipo: "Split", ambiente: "Sala 2" },
  ],
  atividades: [
    { ocorrenciaId: "o1", equipamentoId: "e1", titulo: "Limpar filtro" },
    { ocorrenciaId: "o2", equipamentoId: "e1", titulo: "Medir tensão" },
    { ocorrenciaId: "o3", equipamentoId: "e2", titulo: "Limpar filtro" },
  ],
  fotos: 3,
};

describe("RN-189 / 05 §6.9: conteúdo do comprovante", () => {
  it("equipamentos atendidos com OK/NOK por atividade e a quantidade de fotos", () => {
    const c = montarConteudoDoComprovante({
      ...base,
      registros: new Map([
        ["o1", { resultado: "OK" as const, requerCorretiva: true }],
        ["o2", { resultado: "NOK" as const, requerCorretiva: false }],
      ]),
    });
    expect(c.equipamentos).toEqual([
      {
        tag: "AC-001",
        tipo: "Split",
        ambiente: "Sala 1",
        atividades: [
          { titulo: "Limpar filtro", resultado: "OK", requerCorretiva: true },
          { titulo: "Medir tensão", resultado: "NOK", requerCorretiva: false },
        ],
      },
    ]);
    expect(c).toMatchObject({ formato: 1, fotos: 3, tecnico: "Ana Técnica" });
  });

  it("o texto do hash não depende da ordem das chaves", () => {
    const c = montarConteudoDoComprovante({ ...base, registros: new Map() });
    const embaralhado = JSON.parse(JSON.stringify({ ...c, fotos: c.fotos }));
    expect(textoDoComprovante(embaralhado)).toBe(textoDoComprovante(c));
  });
});
