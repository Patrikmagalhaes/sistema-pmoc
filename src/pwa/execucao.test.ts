import { describe, expect, it } from "vitest";
import { existe, visitaDoServidor } from "../../tests/fixtures/pwa";
import type { FotoNoAparelho, ItemDaFila, RegistroNoAparelho, VisitaNoAparelho } from "./db";
import { type DadosDaExecucao, progresso, situacaoDaExecucao } from "./execucao";

const servidor = visitaDoServidor(1, { estado: "EM_ANDAMENTO" });
const visita: VisitaNoAparelho = {
  ...servidor,
  baixadaEm: "2026-12-01T09:00:00Z",
  iniciadaNoAparelhoEm: null,
};
const [eq0, eq1] = [existe(visita.equipamentos[0]), existe(visita.equipamentos[1])];
const ativ = (i: number) => existe(visita.atividades[i]);

const registro = (i: number, o: Partial<RegistroNoAparelho> = {}): RegistroNoAparelho => ({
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

const foto = (id: string, o: Partial<FotoNoAparelho> = {}): FotoNoAparelho => ({
  id,
  visitaId: visita.id,
  equipamentoId: eq0.id,
  ocorrenciaId: null,
  legenda: null,
  capturadaEm: null,
  envio: "ENVIADA",
  excluida: false,
  tipo: null,
  bytes: null,
  sha256: null,
  miniatura: null,
  ...o,
});

const item = (alvoId: string, o: Partial<ItemDaFila> = {}) =>
  ({
    operacao: "visit.start",
    dados: {},
    chave: `k-${alvoId}`,
    visitaId: visita.id,
    alvoId,
    baseRowVersion: null,
    agendaVista: { tecnicoId: null, data: null, horario: null },
    horaAparelho: "2026-12-01T09:00:00Z",
    estado: "PENDENTE",
    tentativas: 0,
    codigo: null,
    mensagem: null,
    ...o,
  }) as ItemDaFila;

const dados = (o: Partial<DadosDaExecucao> = {}): DadosDaExecucao => ({
  visita,
  registros: [],
  observacoes: [],
  fotos: [],
  fila: [],
  ...o,
});

describe("situacaoDaExecucao (TL-202, TL-203; RN-085; FE-H1.6)", () => {
  it("sem nada registrado: nada feito e nada no aparelho", () => {
    const s = situacaoDaExecucao(dados());
    expect(s).toMatchObject({ atividadesFeitas: 0, atividadesTotal: 4, equipamentosCompletos: 0 });
    expect(s.equipamentos.map((e) => [e.feitas, e.total, e.completo, e.envio])).toEqual([
      [0, 2, false, null],
      [0, 2, false, null],
    ]);
    expect(existe(s.equipamentos[0]?.atividades[0]).faltantes).toEqual(["SEM_MARCACAO"]);
  });

  it("conta como feita só a atividade sem faltante (medição OK sem valor não conta)", () => {
    const s = situacaoDaExecucao(
      dados({
        registros: [
          registro(0),
          registro(1), // medição OK sem valor (RN-082)
          registro(2, { resultado: "NOK", observacao: "Sem acesso" }),
          registro(3, { valorMedido: 220 }),
        ],
      }),
    );
    const [s0, s1] = s.equipamentos;
    expect([existe(s0).feitas, existe(s0).completo, existe(s0).temNok]).toEqual([1, false, false]);
    expect(existe(s0).atividades[1]?.faltantes).toEqual(["SEM_VALOR"]);
    expect([existe(s1).feitas, existe(s1).completo, existe(s1).temNok]).toEqual([2, true, true]);
    expect(s).toMatchObject({ atividadesFeitas: 3, atividadesTotal: 4, equipamentosCompletos: 1 });
  });

  it("foto obrigatória (RN-185): excluída não conta; a ativa satisfaz todas do equipamento", () => {
    const exige = {
      ...visita,
      atividades: visita.atividades.map((a) => ({ ...a, exigeFoto: a.equipamentoId === eq0.id })),
    };
    const regs = [registro(0), registro(1, { valorMedido: 1 })];
    const semFoto = situacaoDaExecucao(
      dados({ visita: exige, registros: regs, fotos: [foto("f1", { excluida: true })] }),
    );
    expect(existe(semFoto.equipamentos[0]).atividades.map((a) => a.faltantes)).toEqual([
      ["SEM_FOTO"],
      ["SEM_FOTO"],
    ]);
    expect(existe(semFoto.equipamentos[0]).fotos).toEqual([]);
    const comFoto = situacaoDaExecucao(
      dados({ visita: exige, registros: regs, fotos: [foto("f2")] }),
    );
    expect(existe(comFoto.equipamentos[0]).completo).toBe(true);
  });

  it("ocorrência resolvida pelo escritório (CF-09) aparece sem contar no progresso", () => {
    const resolvida = {
      ...visita,
      atividades: visita.atividades.map((a, i) => (i === 0 ? { ...a, estado: "OK" } : a)),
    };
    const s = situacaoDaExecucao(dados({ visita: resolvida }));
    const a0 = existe(s.equipamentos[0]?.atividades[0]);
    expect([a0.aRegistrar, a0.faltantes]).toEqual([false, []]);
    expect([existe(s.equipamentos[0]).total, s.atividadesTotal]).toEqual([1, 3]);
  });

  it("'Pendente de {mês}' só na ocorrência de outro mês (RN-064)", () => {
    const comPendente = {
      ...visita,
      atividades: visita.atividades.map((a, i) =>
        i === 0 ? { ...a, estado: "PENDENTE", mesReferencia: "2026-11-01" } : a,
      ),
    };
    const s = situacaoDaExecucao(dados({ visita: comPendente }));
    expect(existe(s.equipamentos[0]).atividades.map((a) => a.pendenteDe)).toEqual([
      "11/2026",
      null,
    ]);
  });

  it("estado de envio por atividade, foto e equipamento (PW-03)", () => {
    const s = situacaoDaExecucao(
      dados({
        registros: [registro(0), registro(2)],
        fotos: [foto("f1", { envio: "PENDENTE" }), foto("f2", { excluida: true })],
        fila: [
          item("r-0", { tentativas: 1 }),
          item("f1", { estado: "ENVIANDO" }),
          item("f2", { operacao: "photo.delete" } as Partial<ItemDaFila>),
        ],
      }),
    );
    const [s0, s1] = [existe(s.equipamentos[0]), existe(s.equipamentos[1])];
    expect(s0.atividades.map((a) => a.envio)).toEqual(["NAO_ENVIADO", null]);
    expect(s0.fotos.map((f) => [f.foto.id, f.envio])).toEqual([["f1", "ENVIANDO"]]);
    expect(s0.envio).toBe("ENVIANDO"); // conta também a exclusão pendente
    expect(s1.atividades[0]?.envio).toBe("ENVIADO");
    expect(s1.envio).toBe("ENVIADO");
    expect(eq1.id).not.toBe(eq0.id);
  });
});

describe("progresso", () => {
  it("singular e plural", () => {
    expect(progresso(3, 14, "atividade", "atividades")).toBe("3 de 14 atividades");
    expect(progresso(0, 1, "atividade", "atividades")).toBe("0 de 1 atividade");
  });
});
