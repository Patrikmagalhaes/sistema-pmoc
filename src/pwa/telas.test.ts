import { describe, expect, it } from "vitest";
import { visitaDoServidor } from "../../tests/fixtures/pwa";
import type { ItemDaFila, VisitaNoAparelho } from "./db";
import { descreverItem, estadoDeEnvio, pendenteHaMuitoTempo } from "./envio";
import { caminho, rotaDe, telaAcima } from "./rotas";
import { atrasada, enderecoCompleto, enderecoResumido, proximas } from "./visitas";

const ID = "10000000-0000-4000-8000-000000000001";
const EQ = "20000000-0000-4000-8000-000000000100";

const naoAparelho = (
  v: ReturnType<typeof visitaDoServidor>,
  o: Partial<VisitaNoAparelho> = {},
): VisitaNoAparelho => ({ ...v, baixadaEm: "", iniciadaNoAparelhoEm: null, ...o });

describe("rotas do app (04 §4.0)", () => {
  it.each([
    ["/tecnico", null, { tela: "TL-200", aba: "proximas" }],
    ["/tecnico/", "finalizadas", { tela: "TL-200", aba: "finalizadas" }],
    ["/tecnico/envios", null, { tela: "TL-207" }],
    [`/tecnico/visitas/${ID}`, null, { tela: "TL-201", visitaId: ID }],
    [`/tecnico/visitas/${ID}/execucao`, null, { tela: "TL-202", visitaId: ID }],
    [
      `/tecnico/visitas/${ID}/equipamentos/${EQ}`,
      null,
      { tela: "TL-203", visitaId: ID, equipamentoId: EQ },
    ],
    [`/tecnico/visitas/${ID}/finalizar`, null, { tela: "TL-204", visitaId: ID }],
    [`/tecnico/visitas/${ID}/comprovante`, null, { tela: "TL-206", visitaId: ID }],
    [`/tecnico/visitas/${ID}/relatorio`, null, { tela: "TL-205", visitaId: ID }],
    ["/tecnico/visitas/abc", null, { tela: "NAO_ENCONTRADA" }],
    [`/tecnico/visitas/${ID}/outra`, null, { tela: "NAO_ENCONTRADA" }],
    ["/adm", null, { tela: "NAO_ENCONTRADA" }],
  ] as const)("%s", (c, aba, esperado) => {
    expect(rotaDe(c, aba)).toEqual(esperado);
  });

  it("voltar sem histórico leva à tela acima", () => {
    expect(telaAcima({ tela: "TL-201", visitaId: ID })).toBe(caminho.minhasVisitas());
    expect(telaAcima({ tela: "TL-203", visitaId: ID, equipamentoId: EQ })).toBe(
      caminho.execucao(ID),
    );
  });
});

describe("visitas no aparelho (TL-200, TL-201)", () => {
  it("Próximas: agendadas e em andamento, por data e horário (sem horário por último)", () => {
    const v = (
      i: number,
      data: string,
      horario: string | null,
      estado: "AGENDADA" | "EM_ANDAMENTO" = "AGENDADA",
    ) => naoAparelho(visitaDoServidor(i, { estado, agenda: { tecnicoId: "t", data, horario } }));
    const lista = proximas([
      v(1, "2026-12-02", null),
      v(2, "2026-12-02", "07:00"),
      v(3, "2026-12-01", "15:00", "EM_ANDAMENTO"),
    ]);
    expect(lista.map((x) => x.agenda.horario)).toEqual(["15:00", "07:00", null]);
  });

  it("RN-109: agendada antes de hoje ou iniciada antes de hoje (também só no aparelho)", () => {
    const base = visitaDoServidor(1, {
      agenda: { tecnicoId: "t", data: "2026-11-30", horario: null },
    });
    expect(atrasada(naoAparelho(base), "2026-12-01")).toBe(true);
    expect(atrasada(naoAparelho(base), "2026-11-30")).toBe(false);
    const iniciadaHoje = naoAparelho(base, { iniciadaNoAparelhoEm: "2026-12-01T12:00:00Z" });
    expect(atrasada(iniciadaHoje, "2026-12-01")).toBe(false);
    const iniciadaOntem = naoAparelho(
      { ...base, estado: "EM_ANDAMENTO", iniciadaEm: "2026-11-30T12:00:00Z" },
      {},
    );
    expect(atrasada(iniciadaOntem, "2026-12-01")).toBe(true);
  });

  it("endereço resumido e completo (s/n quando não há número)", () => {
    const l = {
      ...visitaDoServidor(1).local,
      numero: null,
      bairro: "Centro",
      complemento: "Sala 2",
    };
    expect(enderecoResumido(l)).toBe("Rua Fictícia, s/n – Centro, São Paulo");
    expect(enderecoCompleto(l)).toBe(
      "Rua Fictícia, s/n, Sala 2, Centro, São Paulo/SP, CEP 01000-000",
    );
  });
});

describe("estado de envio (PW-03) e TL-207", () => {
  const item = (o: Partial<ItemDaFila>): ItemDaFila =>
    ({
      operacao: "visit.start",
      dados: {},
      chave: "k",
      visitaId: ID,
      alvoId: ID,
      baseRowVersion: null,
      agendaVista: { tecnicoId: null, data: null, horario: null },
      horaAparelho: "2026-12-01T10:00:00.000Z",
      estado: "PENDENTE",
      tentativas: 0,
      codigo: null,
      mensagem: null,
      ...o,
    }) as ItemDaFila;

  it.each([
    [[], "ENVIADO"],
    [[item({ estado: "CONFLITO" })], "ENVIADO"],
    [[item({})], "SALVO_NO_APARELHO"],
    [[item({}), item({ estado: "ENVIANDO" })], "ENVIANDO"],
    [[item({ tentativas: 1 })], "NAO_ENVIADO"],
    [[item({ estado: "ERRO", tentativas: 1 })], "NAO_ENVIADO"],
  ] as const)("%# → %s", (itens, esperado) => {
    expect(estadoDeEnvio(itens)).toBe(esperado);
  });

  it("descreve o registro pela atividade e TAG", () => {
    const v = naoAparelho(visitaDoServidor(1));
    const a = v.atividades[0];
    const i = item({
      operacao: "occurrence_record.upsert",
      dados: {
        id: "x",
        ocorrenciaId: a?.ocorrenciaId ?? "",
        resultado: "OK",
        valorMedido: null,
        requerCorretiva: false,
        observacao: null,
      },
    });
    expect(descreverItem(i, v)).toBe("Limpar filtro – TAG-1-0");
  });

  it("decisão C3: aviso com item pendente há mais de 24 h", () => {
    const agora = new Date("2026-12-02T10:00:01.000Z");
    expect(pendenteHaMuitoTempo([item({})], agora)).toBe(true);
    expect(pendenteHaMuitoTempo([item({ estado: "CONFLITO" })], agora)).toBe(false);
    expect(pendenteHaMuitoTempo([item({})], new Date("2026-12-02T09:59:59.000Z"))).toBe(false);
  });
});
