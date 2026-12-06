import { describe, expect, it } from "vitest";
import {
  type AtividadeDoRelatorio,
  type DadosDoRelatorioV1,
  entradaDaIa,
  montarTexto,
  type SaidaDaIa,
  SECOES,
  SEM_CONTATO,
  SEM_CORRETIVA,
  semContato,
} from "./dados";

const atividade = (
  p: Partial<AtividadeDoRelatorio> & { titulo: string },
): AtividadeDoRelatorio => ({
  ocorrenciaId: p.titulo,
  natureza: "VERIFICACAO",
  unidade: null,
  resultado: "OK",
  valor: null,
  requerCorretiva: false,
  observacao: null,
  ...p,
});

/** Duas máquinas: a primeira com 2 NOK (CA-24.1); nenhuma medição de pressão (CA-24.2). */
const dados = (): DadosDoRelatorioV1 => ({
  versaoDoEsquema: 1,
  empresa: {
    razaoSocial: "Frio Bom Ltda",
    cnpj: "11222333000181",
    telefone: "1133334444",
    logoArquivoId: null,
  },
  cliente: { razaoSocial: "Cliente A S.A.", nomeFantasia: "Loja A", cnpj: "11444777000161" },
  local: {
    codigo: "L1",
    nome: "Loja Centro",
    logradouro: "Rua A",
    numero: "10",
    semNumero: false,
    complemento: null,
    bairro: "Centro",
    cidade: "São Paulo",
    uf: "SP",
    cep: "01001000",
  },
  visita: {
    id: "v1",
    mesReferencia: "2026-11-01",
    dataDeExecucao: "2026-11-20",
    inicio: null,
    fim: null,
    tecnicoExecutor: "Tânia Técnica",
  },
  elaborador: "Tânia Técnica",
  equipamentos: [
    {
      id: "e1",
      tag: "AC-001",
      tipo: "Split",
      ambiente: "Recepção",
      marca: "Marca",
      modelo: "X",
      observacao: "Ligar para João (11) 98888-7777 ou joao@cliente.com.br",
      atividades: [
        atividade({ titulo: "Limpar filtro" }),
        atividade({ titulo: "Verificar dreno", resultado: "NOK", observacao: "Dreno inacessível" }),
        atividade({ titulo: "Limpar serpentina", resultado: "NOK", observacao: "Sem escada" }),
        atividade({
          titulo: "Medir temperatura de insuflamento",
          natureza: "MEDICAO",
          unidade: "°C",
          valor: 12.5,
        }),
      ],
      fotos: [{ id: "f1", arquivoId: "a1", legenda: "Filtro limpo" }],
    },
    {
      id: "e2",
      tag: "AC-002",
      tipo: "Split",
      ambiente: "Sala 2",
      marca: null,
      modelo: null,
      observacao: null,
      atividades: [
        atividade({
          titulo: "Verificar ruído",
          requerCorretiva: true,
          observacao: "Rolamento do ventilador com ruído",
        }),
      ],
      fotos: [],
    },
  ],
});

const saida = (p: Partial<SaidaDaIa> = {}): SaidaDaIa => ({
  resumo: "Visita preventiva nos dois equipamentos da Loja Centro.",
  equipamentos: [
    { ref: "E1", situacao: "Filtro limpo; dreno e serpentina não efetuados." },
    { ref: "E2", situacao: "Funcionando, com ruído no ventilador." },
  ],
  necessidadesDeCorretiva: [
    { ref: "A2", descricao: "Dreno não verificado: estava inacessível." },
    { ref: "A3", descricao: "Serpentina não limpa por falta de escada." },
    { ref: "A5", descricao: "Trocar o rolamento do ventilador." },
  ],
  ...p,
});

describe("entradaDaIa (RN-128, RN-172; 06 LG-05)", () => {
  it("DEC-44: só dados da visita, sem nomes de pessoas nem dados do cliente ou do local", () => {
    const e = entradaDaIa(dados());
    const json = JSON.stringify(e);
    expect(json).not.toContain("Tânia");
    expect(json).not.toContain("11444777000161");
    expect(json).not.toContain("Rua A");
    expect(json).not.toContain("Frio Bom");
    expect(json).not.toContain("Loja Centro");
    expect(json).not.toContain("Cliente A");
    expect(json).not.toContain("São Paulo");
    expect(json).not.toContain('"SP"');
    expect(json).not.toContain("01001000");
    expect(Object.keys(e)).toEqual(["visita", "equipamentos"]);
    expect(e.visita).toEqual({ mesDeReferencia: "2026-11", dataDeExecucao: "2026-11-20" });
  });

  it("referências E1.. e A1.. na ordem do registro, para a saída apontar o item", () => {
    const e = entradaDaIa(dados());
    expect(e.equipamentos.map((x) => x.ref)).toEqual(["E1", "E2"]);
    expect(e.equipamentos.flatMap((x) => x.atividades.map((a) => a.ref))).toEqual([
      "A1",
      "A2",
      "A3",
      "A4",
      "A5",
    ]);
  });

  it("RN-172: e-mail e telefone digitados na observação não vão para a IA", () => {
    const obs = entradaDaIa(dados()).equipamentos[0]?.observacao;
    expect(obs).toBe(`Ligar para João ${SEM_CONTATO} ou ${SEM_CONTATO}`);
  });

  it("CA-24.2: medição não registrada não leva valor nem unidade", () => {
    const atividades = entradaDaIa(dados()).equipamentos.flatMap((x) => x.atividades);
    expect(atividades.filter((a) => a.valor !== null)).toEqual([
      expect.objectContaining({
        titulo: "Medir temperatura de insuflamento",
        valor: 12.5,
        unidade: "°C",
      }),
    ]);
    expect(JSON.stringify(atividades).toLowerCase()).not.toContain("pressão");
    expect(JSON.stringify(atividades)).not.toContain("psi");
  });

  it("legendas das fotos vazias ficam de fora", () => {
    const d = dados();
    d.equipamentos[0]?.fotos.push({ id: "f2", arquivoId: "a2", legenda: null });
    expect(entradaDaIa(d).equipamentos[0]?.legendasDasFotos).toEqual(["Filtro limpo"]);
  });
});

describe("semContato (RN-172)", () => {
  it.each([
    ["(11) 98888-7777", SEM_CONTATO],
    ["+55 11 3333-4444", SEM_CONTATO],
    ["maria.silva@empresa.com", SEM_CONTATO],
    ["Temperatura 12,5 °C e 220 V", "Temperatura 12,5 °C e 220 V"],
    ["   ", null],
  ])("%s", (entrada, esperado) => {
    expect(semContato(entrada)).toBe(esperado);
  });

  it("nulo continua nulo", () => {
    expect(semContato(null)).toBeNull();
  });
});

describe("montarTexto (RF-24.2; RN-128)", () => {
  it("três seções na ordem do registro, com o texto da IA", () => {
    const t = montarTexto(dados(), saida());
    expect(t).toBe(
      [
        SECOES.RESUMO,
        "Visita preventiva nos dois equipamentos da Loja Centro.",
        "",
        SECOES.EQUIPAMENTOS,
        "AC-001 – Split, Recepção: Filtro limpo; dreno e serpentina não efetuados.",
        "AC-002 – Split, Sala 2: Funcionando, com ruído no ventilador.",
        "",
        SECOES.CORRETIVAS,
        "- AC-001 – Verificar dreno (não efetuada): Dreno não verificado: estava inacessível.",
        "- AC-001 – Limpar serpentina (não efetuada): Serpentina não limpa por falta de escada.",
        "- AC-002 – Verificar ruído (requer corretiva): Trocar o rolamento do ventilador.",
      ].join("\n"),
    );
  });

  it("CA-24.1: os 2 NOK entram como necessidade de corretiva mesmo se a IA não os citar", () => {
    const t = montarTexto(dados(), saida({ necessidadesDeCorretiva: [] }));
    expect(t).toContain(
      "- AC-001 – Verificar dreno (não efetuada): Atividade não efetuada nesta visita. Observação registrada: Dreno inacessível",
    );
    expect(t).toContain(
      "- AC-001 – Limpar serpentina (não efetuada): Atividade não efetuada nesta visita. Observação registrada: Sem escada",
    );
    expect(t).toContain(
      "- AC-002 – Verificar ruído (requer corretiva): Foi indicada a necessidade de manutenção corretiva. Observação registrada: Rolamento do ventilador com ruído",
    );
  });

  it("RNF-10.2: referência que não está no registro é descartada", () => {
    const t = montarTexto(
      dados(),
      saida({
        equipamentos: [{ ref: "E9", situacao: "Equipamento inventado." }],
        necessidadesDeCorretiva: [{ ref: "A99", descricao: "Atividade inventada." }],
      }),
    );
    expect(t).not.toContain("inventad");
    // Sem texto da IA para o equipamento: a contagem do registro.
    expect(t).toContain(
      "AC-001 – Split, Recepção: 2 atividade(s) executada(s); 2 não efetuada(s).",
    );
    expect(t).toContain(
      "AC-002 – Split, Sala 2: 1 atividade(s) executada(s); 1 com indicação de corretiva.",
    );
  });

  it("atividade OK com problema na observação e item do equipamento entram quando a IA aponta", () => {
    const t = montarTexto(
      dados(),
      saida({
        necessidadesDeCorretiva: [
          { ref: "A1", descricao: "Filtro com desgaste; avaliar a troca." },
          { ref: "E2", descricao: "Avaliar a fixação da unidade." },
        ],
      }),
    );
    expect(t).toContain("- AC-001 – Limpar filtro: Filtro com desgaste; avaliar a troca.");
    expect(t).toContain("- AC-002: Avaliar a fixação da unidade.");
  });

  it("sem NOK, sem corretiva e sem apontamento da IA: a frase de nenhuma necessidade", () => {
    const d = dados();
    d.equipamentos = d.equipamentos
      .slice(0, 1)
      .map((e) => ({ ...e, atividades: [atividade({ titulo: "Limpar filtro" })] }));
    const t = montarTexto(d, saida({ necessidadesDeCorretiva: [] }));
    expect(t.endsWith(`${SECOES.CORRETIVAS}\n${SEM_CORRETIVA}`)).toBe(true);
  });

  it("espaços e quebras da IA são normalizados; a primeira referência repetida vale", () => {
    const t = montarTexto(
      dados(),
      saida({
        resumo: "  Visita\n\nfeita.  ",
        equipamentos: [
          { ref: "E1", situacao: "Primeira." },
          { ref: "E1", situacao: "Segunda." },
        ],
      }),
    );
    expect(t.startsWith(`${SECOES.RESUMO}\nVisita feita.\n`)).toBe(true);
    expect(t).toContain("AC-001 – Split, Recepção: Primeira.");
    expect(t).not.toContain("Segunda.");
  });
});
