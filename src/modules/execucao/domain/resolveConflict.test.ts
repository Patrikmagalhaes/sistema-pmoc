import { describe, expect, it } from "vitest";
import { type EntradaDoConflito, type OperacaoDeSync, resolverConflito } from "./resolveConflict";

const T1 = "tec-1";
const T2 = "tec-2";
const agenda = { tecnicoId: T1, data: "2026-12-10", horario: "08:00" };

function entrada(
  operacao: OperacaoDeSync,
  mudar: Partial<EntradaDoConflito> = {},
): EntradaDoConflito {
  return {
    operacao,
    usuarioId: T1,
    agendaVista: agenda,
    visita: { estado: "EM_ANDAMENTO", ...agenda },
    equipamentoAtivo: true,
    ocorrencia: { naVisita: true, estado: "PREVISTA", registro: null },
    observacaoExiste: false,
    ...mudar,
  };
}

const aplicar = (revisao: string | null = null) => ({ tipo: "APLICAR", revisao });
const naoAplicar = (motivo: string) => ({ tipo: "NAO_APLICAR", motivo });

describe("caminho normal (sem conflito)", () => {
  it("iniciar visita AGENDADA do próprio técnico (RN-080)", () => {
    expect(
      resolverConflito(entrada("visit.start", { visita: { estado: "AGENDADA", ...agenda } })),
    ).toEqual(aplicar());
  });

  it("registros em visita EM_ANDAMENTO do próprio técnico (RN-164)", () => {
    for (const op of [
      "occurrence_record.upsert",
      "visit_equipment_note.upsert",
      "photo.create",
      "photo.delete",
      "visit_receipt.create",
    ] as const) {
      expect(resolverConflito(entrada(op))).toEqual(aplicar());
    }
  });

  it("RN-164: gravar em visita ainda não iniciada é erro definitivo (inicie antes)", () => {
    const e = entrada("occurrence_record.upsert", { visita: { estado: "AGENDADA", ...agenda } });
    expect(resolverConflito(e)).toEqual({ tipo: "ERRO", codigo: "VISITA_NAO_INICIADA" });
  });

  it("CF-04: iniciar de novo pelo segundo aparelho não muda nada", () => {
    expect(resolverConflito(entrada("visit.start"))).toEqual({ tipo: "JA_FEITO" });
  });
});

describe("CF-01: ADM remarcou ou trocou o técnico enquanto o técnico estava offline", () => {
  const remarcada = { visita: { estado: "AGENDADA" as const, ...agenda, data: "2026-12-12" } };

  it("vale a agenda do ADM; o início é aceito e a visita vai para conferência", () => {
    expect(resolverConflito(entrada("visit.start", remarcada))).toEqual(
      aplicar("AGENDA_ALTERADA_PELO_ADM"),
    );
  });

  it("registros feitos antes de receber a mudança são aceitos e marcados", () => {
    const e = entrada("occurrence_record.upsert", {
      visita: { estado: "EM_ANDAMENTO", ...agenda, horario: null },
    });
    expect(resolverConflito(e)).toEqual(aplicar("AGENDA_ALTERADA_PELO_ADM"));
  });

  it("depois de receber a agenda nova, nada é marcado", () => {
    const nova = { ...agenda, data: "2026-12-12" };
    const e = entrada("occurrence_record.upsert", {
      agendaVista: nova,
      visita: { estado: "EM_ANDAMENTO", ...nova },
    });
    expect(resolverConflito(e)).toEqual(aplicar());
  });
});

describe("CF-02 e CF-04: registro já existe e não foi finalizado", () => {
  it("vale o do técnico (o anterior fica no audit_log pelo trigger)", () => {
    const e = entrada("occurrence_record.upsert", {
      ocorrencia: {
        naVisita: true,
        estado: "PREVISTA",
        registro: { finalizado: false },
      },
    });
    expect(resolverConflito(e)).toEqual(aplicar());
  });
});

describe("CF-03: ADM já finalizou a visita pelo painel", () => {
  it("nada é aplicado; fica guardado para o ADM (409)", () => {
    const visita = { estado: "REGISTRADA" as const, ...agenda };
    for (const op of ["visit.start", "occurrence_record.upsert", "photo.create"] as const) {
      expect(resolverConflito(entrada(op, { visita }))).toEqual(naoAplicar("VISITA_JA_REGISTRADA"));
    }
  });

  it("vale também quando a visita foi reatribuída e depois registrada (CF-05 → CF-03)", () => {
    const e = entrada("occurrence_record.upsert", {
      visita: { estado: "REGISTRADA", ...agenda, tecnicoId: T2 },
    });
    expect(resolverConflito(e)).toEqual(naoAplicar("VISITA_JA_REGISTRADA"));
  });
});

describe("CF-05: visita reatribuída a outro técnico antes de o primeiro enviar", () => {
  const reatribuida = { visita: { estado: "AGENDADA" as const, ...agenda, tecnicoId: T2 } };

  it("registro de ocorrência ainda sem registro: aceito e marcado (CF-01, troca de técnico)", () => {
    expect(resolverConflito(entrada("occurrence_record.upsert", reatribuida))).toEqual(
      aplicar("AGENDA_ALTERADA_PELO_ADM"),
    );
  });

  it("ocorrência que já tem registro: não aplicado", () => {
    const e = entrada("occurrence_record.upsert", {
      ...reatribuida,
      ocorrencia: { naVisita: true, estado: "PREVISTA", registro: { finalizado: false } },
    });
    expect(resolverConflito(e)).toEqual(naoAplicar("VISITA_REATRIBUIDA"));
  });

  it("observação: aceita só se o equipamento ainda não tem observação na visita", () => {
    expect(resolverConflito(entrada("visit_equipment_note.upsert", reatribuida))).toEqual(
      aplicar("AGENDA_ALTERADA_PELO_ADM"),
    );
    expect(
      resolverConflito(
        entrada("visit_equipment_note.upsert", { ...reatribuida, observacaoExiste: true }),
      ),
    ).toEqual(naoAplicar("VISITA_REATRIBUIDA"));
  });

  it("foto nova é aceita e marcada (só acrescenta)", () => {
    expect(resolverConflito(entrada("photo.create", reatribuida))).toEqual(
      aplicar("AGENDA_ALTERADA_PELO_ADM"),
    );
  });

  it("iniciar, excluir foto e comprovante não são aplicados", () => {
    for (const op of ["visit.start", "photo.delete", "visit_receipt.create"] as const) {
      expect(resolverConflito(entrada(op, reatribuida))).toEqual(naoAplicar("VISITA_REATRIBUIDA"));
    }
  });

  it("visita voltou para A_AGENDAR sem técnico: mesma regra", () => {
    const e = entrada("visit.start", {
      visita: { estado: "A_AGENDAR", tecnicoId: null, data: null, horario: null },
    });
    expect(resolverConflito(e)).toEqual(naoAplicar("VISITA_REATRIBUIDA"));
  });
});

describe("CF-06: equipamento inativado ou ocorrência removida do plano", () => {
  it("ocorrência fora da visita ou NAO_PREVISTA: aceito e marcado", () => {
    for (const ocorrencia of [
      { naVisita: false, estado: "PREVISTA" as const, registro: null },
      { naVisita: true, estado: "NAO_PREVISTA" as const, registro: null },
    ]) {
      expect(resolverConflito(entrada("occurrence_record.upsert", { ocorrencia }))).toEqual(
        aplicar("OCORRENCIA_FORA_DO_PLANO"),
      );
    }
  });

  it("equipamento inativado: aceito e marcado, também para foto e observação", () => {
    for (const op of [
      "occurrence_record.upsert",
      "visit_equipment_note.upsert",
      "photo.create",
    ] as const) {
      expect(resolverConflito(entrada(op, { equipamentoAtivo: false }))).toEqual(
        aplicar("EQUIPAMENTO_INATIVADO"),
      );
    }
  });

  it("um só motivo por operação: fora do plano vem antes de inativado e de agenda", () => {
    const e = entrada("occurrence_record.upsert", {
      visita: { estado: "EM_ANDAMENTO", ...agenda, data: "2026-12-11" },
      equipamentoAtivo: false,
      ocorrencia: { naVisita: false, estado: "PREVISTA", registro: null },
    });
    expect(resolverConflito(e)).toEqual(aplicar("OCORRENCIA_FORA_DO_PLANO"));
  });
});

// CF-07 (técnico inativado) não passa por aqui: a sessão é negada antes (RN-141) e nada sobe.

describe("CF-08: ADM cancelou a visita (decisão de 30/11/2026)", () => {
  it("nada é aplicado; fica guardado para o ADM (409)", () => {
    const visita = { estado: "CANCELADA" as const, ...agenda };
    for (const op of ["visit.start", "occurrence_record.upsert", "visit_receipt.create"] as const) {
      expect(resolverConflito(entrada(op, { visita }))).toEqual(naoAplicar("VISITA_CANCELADA"));
    }
  });
});

describe("CF-09: ADM resolveu pelo painel a pendência registrada offline (30/11/2026)", () => {
  it("vale a resolução do ADM (RN-149); o registro do técnico fica guardado", () => {
    for (const ocorrencia of [
      { naVisita: true, estado: "OK" as const, registro: { finalizado: true } },
      { naVisita: true, estado: "NOK" as const, registro: { finalizado: true } },
    ]) {
      expect(resolverConflito(entrada("occurrence_record.upsert", { ocorrencia }))).toEqual(
        naoAplicar("OCORRENCIA_JA_RESOLVIDA"),
      );
    }
  });
});
