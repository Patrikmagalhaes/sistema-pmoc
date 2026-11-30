/**
 * PDF do comprovante de visita (05 §3.11: snapshot de texto). RN-189, RN-132; 05 §6.9; AF-10: só o
 * conteúdo exibido, o termo, o nome digitado, a assinatura, as horas e o SHA-256; sem CPF nem cargo.
 */
import { describe, expect, it } from "vitest";
import { montarConteudoDoComprovante, textoDoComprovante } from "../../src/lib/comprovante";
import { gerarPdfComprovante } from "../../src/server/pdf/comprovante";
import { pngDeTeste } from "../fixtures/png";
import { textoDasPaginas } from "./texto";

const conteudo = montarConteudoDoComprovante({
  visitaId: "00000000-0000-4000-8000-000000000001",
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
  registros: new Map([
    ["o1", { resultado: "OK" as const, requerCorretiva: true }],
    ["o2", { resultado: "NOK" as const, requerCorretiva: false }],
  ]),
  fotos: 3,
});
const SHA = "a".repeat(64);

describe("RN-189 / 05 §6.9: PDF do comprovante", () => {
  it("imprime conteúdo, termo, responsável, horas, SHA-256 e o rodapé de RN-132", async () => {
    const pdf = await gerarPdfComprovante({
      conteudo,
      termo: "Declaro que acompanhei a visita técnica descrita acima.",
      responsavel: "Maria Responsável",
      assinatura: pngDeTeste(),
      assinadoEm: new Date("2026-11-20T17:31:00Z"),
      recebidoEm: new Date("2026-11-20T18:02:00Z"),
      sha256: SHA,
    });
    const paginas = await textoDasPaginas(pdf);
    expect(paginas).toHaveLength(1);
    const p = paginas[0] as string;
    expect(p).toContain("Comprovante de visita");
    expect(p).toContain("Unidade Centro (L001)");
    expect(p).toContain("Técnico: Ana Técnica");
    expect(p).toContain("Início: 20/11/2026, 09:00");
    expect(p).toContain("Fim: 20/11/2026, 11:30");
    expect(p).toContain("Fotos: 3");
    expect(p).toContain("AC-001 · Split · Sala 1");
    expect(p).toContain("Limpar filtro (requer corretiva)");
    expect(p).toContain("Medir tensão");
    expect(p).not.toContain("AC-002"); // sem atividade marcada: não foi atendido
    expect(p).toContain("Declaro que acompanhei a visita técnica descrita acima.");
    expect(p).toContain("Maria Responsável");
    expect(p).toContain("Assinado em 20/11/2026, 14:31 (hora do aparelho)");
    expect(p).toContain("Comprovante gerado digitalmente em 20/11/2026, 15:02");
    expect(p).toContain(`SHA-256 do conteúdo: ${SHA}`);
    expect(p).toContain("Página 1 de 1");
    expect(p).not.toMatch(/\b(null|undefined|NaN|CPF|Cargo)\b/);
    expect(textoDoComprovante(conteudo)).toContain('"fotos":3');
  });
});
