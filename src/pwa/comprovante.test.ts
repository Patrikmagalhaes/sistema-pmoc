import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { textoDoComprovante } from "@/lib/comprovante";
import { existe, visitaDoServidor } from "../../tests/fixtures/pwa";
import { base64DoBlob, conteudoDoComprovante, sha256DoConteudo } from "./comprovante";
import type { FotoNoAparelho, RegistroNoAparelho, VisitaNoAparelho } from "./db";

const base = visitaDoServidor(1, {
  estado: "EM_ANDAMENTO",
  iniciadaEm: "2026-12-01T11:05:00.000Z",
});
const visita: VisitaNoAparelho = {
  ...base,
  // A primeira atividade foi resolvida pelo escritório (CF-09): não é do técnico.
  atividades: base.atividades.map((a, i) => (i === 0 ? { ...a, estado: "OK" } : a)),
  baixadaEm: "2026-12-01T11:00:00Z",
  iniciadaNoAparelhoEm: null,
};
const ativ = (i: number) => existe(visita.atividades[i]);
const registro = (i: number, o: Partial<RegistroNoAparelho>): RegistroNoAparelho => ({
  id: `r-${i}`,
  visitaId: visita.id,
  ocorrenciaId: ativ(i).ocorrenciaId,
  equipamentoId: ativ(i).equipamentoId,
  resultado: "OK",
  valorMedido: null,
  requerCorretiva: false,
  observacao: null,
  rowVersion: 1,
  ...o,
});
const foto = (id: string, excluida: boolean) =>
  ({ id, visitaId: visita.id, equipamentoId: ativ(0).equipamentoId, excluida }) as FotoNoAparelho;

describe("conteudoDoComprovante (TL-206; 05 §6.9)", () => {
  const c = conteudoDoComprovante(
    {
      visita,
      registros: [
        registro(0, { resultado: "NOK" }), // resolvida pelo escritório: fora
        registro(1, { valorMedido: 220, requerCorretiva: true }),
        registro(2, { resultado: "NOK", observacao: "Sem acesso" }),
      ],
      observacoes: [],
      fotos: [foto("f1", false), foto("f2", true)],
      fila: [],
    },
    "Paula Técnica",
    new Date("2026-12-01T12:30:00.000Z"),
  );

  it("traz o que o técnico registrou, por equipamento, e as fotos ativas", () => {
    expect(c).toMatchObject({
      formato: 1,
      visitaId: visita.id,
      inicio: "2026-12-01T11:05:00.000Z",
      fim: "2026-12-01T12:30:00.000Z",
      tecnico: "Paula Técnica",
      local: { codigo: "L1", nome: "Local 1" },
      fotos: 1,
    });
    expect(c.local.endereco).toContain("Rua Fictícia, 1");
    expect(c.equipamentos.map((e) => [e.tag, e.atividades])).toEqual([
      ["TAG-1-0", [{ titulo: "Medir tensão", resultado: "OK", requerCorretiva: true }]],
      ["TAG-1-1", [{ titulo: "Limpar filtro", resultado: "NOK", requerCorretiva: false }]],
    ]);
  });

  it("sha256 igual ao que o servidor calcula sobre o JSON canônico", async () => {
    const servidor = createHash("sha256").update(textoDoComprovante(c)).digest("hex");
    expect(await sha256DoConteudo(c)).toBe(servidor);
  });
});

describe("base64DoBlob", () => {
  it("codifica os bytes (assinatura PNG no push)", async () => {
    const bytes = new Uint8Array(70_000).map((_, i) => i % 256);
    const b64 = await base64DoBlob(new Blob([bytes]));
    expect(Buffer.from(b64, "base64").equals(Buffer.from(bytes))).toBe(true);
  });
});
