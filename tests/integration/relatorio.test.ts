/**
 * Etapa 8 – relatório da visita (RF-24, RF-25, RF-29; FL-12, FL-14; TL-133, TL-205; RN-104, RN-127 a
 * RN-130, RN-133, RN-167, RN-172; VR-1 a VR-6; SEG-65; CA-24.1, CA-25.1, CA-25.2; E-12.x, E-14.1) e
 * isolamento (decisão B13: só o ADM pelo painel; no app, só o técnico que finalizou). A IA é falsa:
 * os testes conferem o que vai para ela e o que o sistema grava com a resposta.
 */
import { createHash, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assinarDocumento } from "../../src/modules/assinaturas";
import {
  type Cabecalhos,
  enviarOperacoes,
  finalizarLancamento,
  finalizarVisita,
} from "../../src/modules/execucao";
import { verificarDocumento } from "../../src/modules/pmoc";
import {
  criarNovaVersaoDoRelatorio,
  type EntradaDaIa,
  type ErroRelatorio,
  enviarRelatorio,
  gerarTextoComIa,
  LIMITE_POR_VERSAO,
  MENSAGEM_IA,
  obterRelatorio,
  pdfDoRelatorio,
  previsualizarPdf,
  type RelatorioDeps,
  type ResultadoDaIa,
  registrarObservacaoDoRelatorio,
  relatorioPorCodigoNaTransacao,
  retirarDeAssinatura,
  SECOES,
  salvarTexto,
} from "../../src/modules/relatorios";
import { agendarVisita } from "../../src/modules/visitas";
import { buildContext } from "../../src/server/context";
import { gerarPdfComEvidencias } from "../../src/server/pdf/evidencias";
import { gerarPdfRelatorio } from "../../src/server/pdf/relatorio";
import { type AmbienteDeEmissao, prepararEmissao } from "./fixture-emissao";
import { admCtx } from "./helpers";

const AGORA = new Date("2026-11-18T15:00:00Z");
const REQ = "00000000-0000-4000-8000-0000000000ae";

let amb: AmbienteDeEmissao;
let tipo: { id: string; grupoId: string };
let t1: string;
let t2: string;

const ctxTecnico = (userId: string) =>
  buildContext({ userId, role: "TECNICO", requestId: REQ, source: "PWA_TECNICO" });
const ctxCliente = (userId: string, clientId: string) =>
  buildContext({ userId, role: "CLIENTE", clientId, requestId: REQ, source: "PORTAL_CLIENTE" });
const cab = (): Cabecalhos => ({ aparelhoId: randomUUID(), versao: "0.1.0", userAgent: null });

/** IA falsa: guarda as entradas e responde o que o teste pedir. */
function iaFalsa(responder: (e: EntradaDaIa) => ResultadoDaIa) {
  const entradas: EntradaDaIa[] = [];
  return {
    entradas,
    gerar: async (e: EntradaDaIa) => {
      entradas.push(e);
      return responder(e);
    },
  };
}

const iaOk = () =>
  iaFalsa((e) => ({
    ok: true,
    modelo: "modelo-de-teste",
    saida: {
      resumo: "Visita preventiva realizada.",
      equipamentos: e.equipamentos.map((x) => ({ ref: x.ref, situacao: "Em operação." })),
      necessidadesDeCorretiva: [],
    },
  }));

let ia = iaOk();

const deps = (): RelatorioDeps => ({
  db: amb.db,
  armazenamento: amb.arquivos.armazenamento,
  ia,
  gerarPdf: gerarPdfRelatorio,
  urlVerificacao: (c) => `https://pmoc.exemplo/verificar/${c}`,
  versaoApp: "0.1.0",
});

const falha = (p: Promise<unknown>) => p.then(() => null).catch((e: unknown) => e as ErroRelatorio);

interface Cenario {
  visitaId: string;
  clienteId: string;
  oc: { verificacao: string; medicao: string; corretiva: string };
}

async function cenarioBase(tecnico: string | null): Promise<Cenario> {
  const c = await amb.cenario([tipo]);
  await amb.emitir(c.pmocId);
  const [v] = await amb.owner`SELECT id, row_version FROM visit
    WHERE pmoc_id = ${c.pmocId} AND reference_month_index = 1`;
  if (tecnico) {
    await agendarVisita(
      admCtx(),
      {
        id: v?.id,
        rowVersion: v?.row_version,
        data: "2026-11-17",
        horario: null,
        tecnicoId: tecnico,
      },
      { db: amb.db },
      AGORA,
    );
  }
  const linhas = await amb.owner`SELECT o.id, pa.nature, pa.display_order
    FROM occurrence o JOIN pmoc_activity pa ON pa.id = o.pmoc_activity_id
    WHERE o.pmoc_id = ${c.pmocId} AND o.month_index = 1 ORDER BY pa.display_order`;
  return {
    visitaId: v?.id,
    clienteId: c.clienteId,
    oc: {
      verificacao: linhas[0]?.id,
      medicao: linhas.find((l) => l.nature === "MEDICAO")?.id,
      corretiva: linhas[2]?.id,
    },
  };
}

/** Os três registros: NOK com observação, medição de 12,5 °C e OK com "requer corretiva". */
const registros = (c: Cenario) => [
  {
    ocorrenciaId: c.oc.verificacao,
    resultado: "NOK",
    valorMedido: null,
    requerCorretiva: false,
    observacao: "Dreno inacessível. Síndico: (47) 99999-8888",
  },
  {
    ocorrenciaId: c.oc.medicao,
    resultado: "OK",
    valorMedido: 12.5,
    requerCorretiva: false,
    observacao: null,
  },
  {
    ocorrenciaId: c.oc.corretiva,
    resultado: "OK",
    valorMedido: null,
    requerCorretiva: true,
    observacao: "Ruído no ventilador",
  },
];

/** Visita registrada pelo app do técnico (FL-11; VR-1: o técnico é o elaborador). */
async function registradaPeloApp(tecnico: string): Promise<Cenario> {
  const c = await cenarioBase(tecnico);
  const agenda = { tecnicoId: tecnico, data: "2026-11-17", horario: null };
  const op = (operacao: string, dados: Record<string, unknown>, hora: string) => ({
    chave: randomUUID(),
    visitaId: c.visitaId,
    baseRowVersion: null,
    agendaVista: agenda,
    horaAparelho: hora,
    operacao,
    dados,
  });
  const r = await enviarOperacoes(
    ctxTecnico(tecnico),
    cab(),
    {
      pendentes: 0,
      maisAntigaEm: null,
      operacoes: [
        op("visit.start", {}, "2026-11-17T09:00:00-03:00"),
        ...registros(c).map((x) =>
          op("occurrence_record.upsert", { id: randomUUID(), ...x }, "2026-11-17T09:10:00-03:00"),
        ),
      ],
    },
    { db: amb.db, arquivos: amb.arquivos },
  );
  expect(r.resultados.map((x) => x.status)).toEqual(r.resultados.map(() => "ok"));
  await finalizarVisita(ctxTecnico(tecnico), cab(), { visitaId: c.visitaId }, { db: amb.db });
  return c;
}

/** Visita lançada e finalizada pelo ADM no painel (FL-13; VR-1: o ADM é o elaborador). */
async function registradaPeloPainel(tecnico: string | null, executor: string): Promise<Cenario> {
  const c = await cenarioBase(tecnico);
  await finalizarLancamento(
    admCtx(),
    {
      visitaId: c.visitaId,
      registros: registros(c).map((x) => ({ ...x, rowVersion: null })),
      observacoes: [],
      dataDeExecucao: "2026-11-17",
      executorId: executor,
    },
    { db: amb.db },
    AGORA,
  );
  return c;
}

const versaoAtual = async (visitaId: string) => {
  const [v] = await amb.owner`SELECT vv.* FROM visit_report_version vv
    JOIN visit_report r ON r.id = vv.visit_report_id
    WHERE r.visit_id = ${visitaId} AND vv.is_current`;
  return v as Record<string, unknown>;
};

const rowVersion = async (visitaId: string) => (await versaoAtual(visitaId)).row_version as number;

/** Assinatura real do cliente (Etapa 9, FL-17); devolve o nome de quem assinou. */
async function assinarComoCliente(visitaId: string, clienteId: string): Promise<string> {
  const v = await versaoAtual(visitaId);
  const cliente = await amb.usuario("CLIENTE", clienteId);
  const r = await assinarDocumento(
    buildContext({
      userId: cliente,
      role: "CLIENTE",
      clientId: clienteId,
      requestId: REQ,
      source: "PORTAL_CLIENTE",
      ipAddress: "203.0.113.5",
    }),
    { tipo: "RELATORIO", versaoId: v.id, sha256: v.pdf_sha256, versaoDoAceite: "1", aceite: true },
    { userAgent: null },
    { db: amb.db, armazenamento: amb.arquivos.armazenamento, gerarPdfFinal: gerarPdfComEvidencias },
  );
  return r.nome;
}

beforeAll(async () => {
  amb = await prepararEmissao("pmoc_relatorio", AGORA);
  tipo = await amb.novoTipo("REL", [
    "MM",
    { periodicidade: "MM", natureza: "MEDICAO", unidade: "°C" },
    "MM",
  ]);
  t1 = await amb.usuario("TECNICO");
  t2 = await amb.usuario("TECNICO");
}, 180_000);

afterAll(async () => {
  await amb.encerrar();
});

describe("FL-12 pelo app: gerar, revisar e enviar (RF-24, RF-25; TL-205)", () => {
  let c: Cenario;
  let clienteAtivo: string;
  let clienteInativo: string;

  beforeAll(async () => {
    ia = iaOk();
    c = await registradaPeloApp(t1);
    clienteAtivo = await amb.usuario("CLIENTE", c.clienteId);
    clienteInativo = await amb.usuario("CLIENTE", c.clienteId);
    await amb.comoSistema(
      (tx) =>
        tx`UPDATE app_user SET status = 'INATIVO', inactivated_at = now() WHERE id = ${clienteInativo}`,
    );
  }, 90_000);

  it("VR-1: rascunho com o técnico como elaborador; TL-205 oferece gerar, editar, prévia e enviar", async () => {
    const r = await obterRelatorio(ctxTecnico(t1), { canal: "APP", visitaId: c.visitaId }, deps());
    expect(r.versao).toMatchObject({
      numero: 1,
      estado: "RASCUNHO",
      textoFinal: null,
      autorId: t1,
    });
    expect(r.acoes).toMatchObject({ gerar: true, editar: true, previsualizar: true, enviar: true });
    expect(r.acoes.retirar).toBe(false);
    expect(r.geracoesRestantes).toBe(LIMITE_POR_VERSAO);
    expect(r.versoes).toEqual([]); // a lista de versões é do painel
  });

  it("RN-128, RN-172: a IA recebe só os dados da visita, sem contato nem nomes de pessoas", async () => {
    const g = await gerarTextoComIa(
      ctxTecnico(t1),
      { canal: "APP", visitaId: c.visitaId, rowVersion: await rowVersion(c.visitaId) },
      deps(),
    );
    expect(g.estado).toBe("GERADA");
    const entrada = ia.entradas.at(-1) as EntradaDaIa;
    const json = JSON.stringify(entrada);
    expect(json).not.toContain("99999-8888");
    expect(json).toContain("[contato removido]");
    expect(json).not.toContain("TECNICO"); // o nome do técnico (o da fixture é o papel)
    expect(json).not.toContain("@exemplo.test");
    // DEC-44 / RN-172: nada do cliente nem do local (nome, endereço, cidade, UF) vai para a IA
    expect(entrada).not.toHaveProperty("local");
    expect(json).not.toMatch(/Unidade|Cliente |Palmeiras|Joinville|"SC"|89201000/);
    const atividades = entrada.equipamentos.flatMap((e) => e.atividades);
    expect(atividades.map((a) => [a.resultado, a.valor, a.requerCorretiva])).toEqual([
      ["NOK", null, false],
      ["OK", 12.5, false],
      ["OK", null, true],
    ]);
  });

  it("FL-12 passo 3 e CA-24.1: grava ai_*, copia o texto e lista o NOK e a corretiva", async () => {
    const v = await versaoAtual(c.visitaId);
    expect(v).toMatchObject({
      ai_generation_status: "GERADA",
      ai_model: "modelo-de-teste",
      ai_prompt_version: "relatorio-v2",
      ai_generation_count: 1,
    });
    expect(v.final_text).toBe(v.ai_generated_text);
    const texto = v.final_text as string;
    expect(texto.startsWith(`${SECOES.RESUMO}\nVisita preventiva realizada.`)).toBe(true);
    expect(texto).toContain(
      "(não efetuada): Atividade não efetuada nesta visita. Observação registrada: Dreno inacessível.",
    );
    expect(texto).toContain(
      "(requer corretiva): Foi indicada a necessidade de manutenção corretiva. Observação registrada: Ruído no ventilador",
    );
  });

  it("E-12.1: IA falhou → FALHOU com o motivo; o texto do editor não muda; a tentativa conta", async () => {
    const antes = await versaoAtual(c.visitaId);
    ia = iaFalsa(() => ({ ok: false, erro: "tempo esgotado (E-12.1)" }));
    const g = await gerarTextoComIa(
      ctxTecnico(t1),
      { canal: "APP", visitaId: c.visitaId, rowVersion: antes.row_version },
      deps(),
    );
    expect(g).toMatchObject({
      estado: "FALHOU",
      mensagem: MENSAGEM_IA.FALHOU,
      geracoesRestantes: 1,
    });
    const v = await versaoAtual(c.visitaId);
    expect(v).toMatchObject({
      ai_generation_status: "FALHOU",
      ai_error_message: "tempo esgotado (E-12.1)",
      ai_generation_count: 2,
      final_text: antes.final_text,
    });
  });

  it("VR-2: a nova geração substitui ai_*; a anterior fica no audit_log", async () => {
    ia = iaOk();
    await gerarTextoComIa(
      ctxTecnico(t1),
      { canal: "APP", visitaId: c.visitaId, rowVersion: await rowVersion(c.visitaId) },
      deps(),
    );
    const v = await versaoAtual(c.visitaId);
    const [a] = await amb.owner`SELECT count(*)::int AS n FROM audit_log
      WHERE table_name = 'visit_report_version' AND record_id = ${v.id as string}
        AND old_values ? 'ai_generation_status'`;
    expect(a?.n).toBeGreaterThanOrEqual(2);
  });

  it("SEG-65: a 4ª geração da versão é recusada sem chamar a IA", async () => {
    const chamadas = ia.entradas.length;
    const e = await falha(
      gerarTextoComIa(
        ctxTecnico(t1),
        { canal: "APP", visitaId: c.visitaId, rowVersion: await rowVersion(c.visitaId) },
        deps(),
      ),
    );
    expect(e).toMatchObject({
      codigo: "LIMITE_DE_GERACOES",
      status: 429,
      message: MENSAGEM_IA.LIMITE,
    });
    expect(ia.entradas.length).toBe(chamadas);
    const r = await obterRelatorio(ctxTecnico(t1), { canal: "APP", visitaId: c.visitaId }, deps());
    expect(r.acoes.gerar).toBe(false);
    expect(r.acoes.editar).toBe(true);
  });

  it("CA-25.2: o técnico edita; a IA fica em ai_generated_text e o editado em final_text", async () => {
    const v = await versaoAtual(c.visitaId);
    const editado = `${v.ai_generated_text as string}\nRevisado pelo técnico.`;
    await salvarTexto(
      ctxTecnico(t1),
      { canal: "APP", visitaId: c.visitaId, rowVersion: v.row_version, texto: editado },
      deps(),
    );
    const depois = await versaoAtual(c.visitaId);
    expect(depois.final_text).toBe(editado);
    expect(depois.ai_generated_text).toBe(v.ai_generated_text);
  });

  it("E-12.7: versão lida antiga → ALTERADO_POR_OUTRO", async () => {
    const e = await falha(
      salvarTexto(
        ctxTecnico(t1),
        { canal: "APP", visitaId: c.visitaId, rowVersion: 1, texto: "x" },
        deps(),
      ),
    );
    expect(e?.codigo).toBe("ALTERADO_POR_OUTRO");
  });

  it("DFT-09: a prévia gera o PDF sem gravar arquivo; texto vazio é recusado (E-12.3)", async () => {
    const [antes] =
      await amb.owner`SELECT count(*)::int AS n FROM stored_file WHERE kind = 'RELATORIO_PDF'`;
    const pdf = await previsualizarPdf(
      ctxTecnico(t1),
      { canal: "APP", visitaId: c.visitaId, texto: "Texto da prévia" },
      deps(),
    );
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    const [depois] =
      await amb.owner`SELECT count(*)::int AS n FROM stored_file WHERE kind = 'RELATORIO_PDF'`;
    expect(depois?.n).toBe(antes?.n);
    const e = await falha(
      previsualizarPdf(ctxTecnico(t1), { canal: "APP", visitaId: c.visitaId, texto: "  " }, deps()),
    );
    expect(e?.codigo).toBe("TEXTO_VAZIO");
  });

  it("E-12.3: enviar sem texto é recusado e nada muda", async () => {
    const e = await falha(
      enviarRelatorio(
        ctxTecnico(t1),
        { canal: "APP", visitaId: c.visitaId, rowVersion: await rowVersion(c.visitaId), texto: "" },
        deps(),
      ),
    );
    expect(e?.codigo).toBe("TEXTO_VAZIO");
    expect((await versaoAtual(c.visitaId)).status).toBe("RASCUNHO");
  });

  it("CA-25.1, RN-127, RN-104: o envio vai direto para assinatura e avisa os usuários ativos do cliente", async () => {
    const v = await versaoAtual(c.visitaId);
    const r = await enviarRelatorio(
      ctxTecnico(t1),
      { canal: "APP", visitaId: c.visitaId, rowVersion: v.row_version, texto: v.final_text },
      deps(),
    );
    const enviado = await versaoAtual(c.visitaId);
    expect(enviado).toMatchObject({
      status: "AGUARDANDO_ASSINATURA",
      sent_by_user_id: t1,
      renderer_version: "0.1.0",
      pdf_file_id: r.pdfArquivoId,
    });
    expect(enviado.verification_code).toMatch(/^[0-9A-Z]{26}$/);
    const retrato = enviado.data_snapshot as {
      versaoDoEsquema: number;
      elaborador: string;
      equipamentos: unknown[];
    };
    expect(retrato.versaoDoEsquema).toBe(1);
    expect(retrato.equipamentos).toHaveLength(1);
    const [arquivo] =
      await amb.owner`SELECT kind, client_id, sha256 FROM stored_file WHERE id = ${r.pdfArquivoId}`;
    expect(arquivo).toMatchObject({
      kind: "RELATORIO_PDF",
      client_id: c.clienteId,
      sha256: enviado.pdf_sha256,
    });
    const [rel] = await amb.owner`SELECT status FROM visit_report WHERE visit_id = ${c.visitaId}`;
    expect(rel?.status).toBe("AGUARDANDO_ASSINATURA"); // VR-6: o cabeçalho acompanha
    const avisos = await amb.owner`SELECT recipient_user_id, entity_type FROM notification
      WHERE event_type = 'RELATORIO_AGUARDANDO_ASSINATURA'
        AND recipient_user_id IN (${clienteAtivo}, ${clienteInativo})`;
    expect(avisos).toEqual([{ recipient_user_id: clienteAtivo, entity_type: "visit_report" }]);
  });

  it("CA-25.1: o cliente enxerga a versão enviada pela RLS, sem passar pelo ADM", async () => {
    const ver = await amb.db.withTransaction(ctxCliente(clienteAtivo, c.clienteId), (tx) =>
      tx.execute(sql`SELECT client_id AS "clienteId", status FROM visit_report_version`),
    );
    const linhas = ver as unknown as { clienteId: string; status: string }[];
    expect(linhas.map((x) => x.status)).toContain("AGUARDANDO_ASSINATURA");
    expect(linhas.every((x) => x.clienteId === c.clienteId)).toBe(true); // só as do próprio cliente
  });

  it("FL-12 passo 8: enviado é só leitura no app; baixar o PDF devolve o arquivo enviado", async () => {
    const r = await obterRelatorio(ctxTecnico(t1), { canal: "APP", visitaId: c.visitaId }, deps());
    expect(r.acoes).toMatchObject({ gerar: false, editar: false, enviar: false, baixarPdf: true });
    const pdf = await pdfDoRelatorio(
      ctxTecnico(t1),
      { canal: "APP", visitaId: c.visitaId },
      deps(),
    );
    expect(pdf.mime).toBe("application/pdf");
    for (const chamar of [
      () =>
        salvarTexto(
          ctxTecnico(t1),
          {
            canal: "APP",
            visitaId: c.visitaId,
            rowVersion: r.versao?.rowVersion as number,
            texto: "x",
          },
          deps(),
        ),
      () =>
        gerarTextoComIa(
          ctxTecnico(t1),
          { canal: "APP", visitaId: c.visitaId, rowVersion: r.versao?.rowVersion as number },
          deps(),
        ),
    ]) {
      expect((await falha(chamar()))?.codigo).toBe("ESTADO_INVALIDO");
    }
  });

  it("03 §2.9: o banco recusa editar a versão enviada (trigger)", async () => {
    const v = await versaoAtual(c.visitaId);
    await expect(
      amb.comoSistema(
        (tx) =>
          tx`UPDATE visit_report_version SET final_text = 'outro' WHERE id = ${v.id as string}`,
      ),
    ).rejects.toThrow(/não é editada/);
  });

  it("RN-129: o técnico não retira de assinatura, nem pelo banco (trigger)", async () => {
    const v = await versaoAtual(c.visitaId);
    await expect(
      amb.comoSistema(async (tx) => {
        await tx`SELECT set_config('app.actor_role', 'TECNICO', true)`;
        await tx`UPDATE visit_report_version SET status = 'RASCUNHO' WHERE id = ${v.id as string}`;
      }),
    ).rejects.toThrow(/transição de versão do relatório não permitida/);
  });
});

describe("FL-14 pelo painel: retirar, observação, reenviar e nova versão (RF-29; TL-133)", () => {
  let c: Cenario;

  beforeAll(async () => {
    ia = iaOk();
    c = await registradaPeloPainel(null, t1);
  }, 90_000);

  it("VR-1: lançada pelo painel, o ADM é o elaborador; o técnico executor não escreve (E-12.8)", async () => {
    const r = await obterRelatorio(admCtx(), { canal: "PAINEL", visitaId: c.visitaId }, deps());
    expect(r.versao?.autorId).toBe(admCtx().userId);
    expect(r.acoes.enviar).toBe(true);
    expect(r.versoes.map((v) => [v.numero, v.estado])).toEqual([[1, "RASCUNHO"]]);
    // t1 é só o executor (não atribuído, não finalizou): não enxerga (RN-162)
    const e = await falha(
      obterRelatorio(ctxTecnico(t1), { canal: "APP", visitaId: c.visitaId }, deps()),
    );
    expect(e?.codigo).toBe("NAO_ENCONTRADO");
  });

  it("RN-133: observação só com o relatório aguardando assinatura", async () => {
    const e = await falha(
      registrarObservacaoDoRelatorio(admCtx(), { visitaId: c.visitaId, nota: "Cobrar" }, deps()),
    );
    expect(e?.codigo).toBe("ESTADO_INVALIDO");
  });

  let codigoAnterior: string;
  let pdfAnterior: string;

  it("RF-29.2: o ADM escreve e envia sem a IA (RNF-10.4)", async () => {
    await enviarRelatorio(
      admCtx(),
      {
        canal: "PAINEL",
        visitaId: c.visitaId,
        rowVersion: await rowVersion(c.visitaId),
        texto: "Texto do ADM.",
      },
      deps(),
    );
    const v = await versaoAtual(c.visitaId);
    expect(v).toMatchObject({
      status: "AGUARDANDO_ASSINATURA",
      final_text: "Texto do ADM.",
      sent_by_user_id: admCtx().userId,
      ai_generation_status: "NAO_SOLICITADA",
    });
    codigoAnterior = v.verification_code as string;
    pdfAnterior = v.pdf_file_id as string;
  });

  it("RN-133: registra a observação de acompanhamento sem mudar o estado; vazia é recusada", async () => {
    expect(
      (
        await falha(
          registrarObservacaoDoRelatorio(admCtx(), { visitaId: c.visitaId, nota: "  " }, deps()),
        )
      )?.codigo,
    ).toBe("NOTA_VAZIA");
    await registrarObservacaoDoRelatorio(
      admCtx(),
      { visitaId: c.visitaId, nota: "Cliente pediu prazo." },
      deps(),
    );
    const r = await obterRelatorio(admCtx(), { canal: "PAINEL", visitaId: c.visitaId }, deps());
    expect(r.versao?.estado).toBe("AGUARDANDO_ASSINATURA");
    expect(r.observacoes.map((o) => [o.versao, o.nota])).toEqual([[1, "Cliente pediu prazo."]]);
    expect(r.acoes).toMatchObject({
      retirar: true,
      registrarObservacao: true,
      criarNovaVersao: false,
    });
  });

  it("RN-129: retira de assinatura com motivo no audit_log; a mesma versão volta a rascunho", async () => {
    const v = await versaoAtual(c.visitaId);
    await retirarDeAssinatura(
      admCtx(),
      { visitaId: c.visitaId, rowVersion: v.row_version, motivo: "Corrigir a data" },
      deps(),
    );
    const depois = await versaoAtual(c.visitaId);
    expect(depois).toMatchObject({
      status: "RASCUNHO",
      version_number: 1,
      withdrawn_by_user_id: admCtx().userId,
    });
    expect(depois.withdrawn_at).not.toBeNull();
    const [a] = await amb.owner`SELECT reason FROM audit_log
      WHERE table_name = 'visit_report_version' AND record_id = ${v.id as string}
        AND action = 'UPDATE' AND new_values ->> 'status' = 'RASCUNHO'`;
    expect(a?.reason).toBe("Corrigir a data");
  });

  it("DM-15: o reenvio gera PDF e código novos; o PDF anterior continua guardado", async () => {
    await enviarRelatorio(
      admCtx(),
      {
        canal: "PAINEL",
        visitaId: c.visitaId,
        rowVersion: await rowVersion(c.visitaId),
        texto: "Texto corrigido.",
      },
      deps(),
    );
    const v = await versaoAtual(c.visitaId);
    expect(v.pdf_file_id).not.toBe(pdfAnterior);
    expect(v.verification_code).not.toBe(codigoAnterior);
    const [antigo] = await amb.owner`SELECT id FROM stored_file WHERE id = ${pdfAnterior}`;
    expect(antigo).toBeDefined();
  });

  it("RN-130 / VR-6: do assinado nasce a versão 2 em rascunho com o texto anterior; a assinada não muda", async () => {
    const v = await versaoAtual(c.visitaId);
    const assinante = await assinarComoCliente(c.visitaId, c.clienteId);
    const lida = await obterRelatorio(admCtx(), { canal: "PAINEL", visitaId: c.visitaId }, deps());
    expect(lida.acoes).toMatchObject({ criarNovaVersao: true, retirar: false });
    // E-14.1: retirar o que o cliente acabou de assinar devolve quem assinou.
    const e = await falha(
      retirarDeAssinatura(
        admCtx(),
        { visitaId: c.visitaId, rowVersion: lida.versao?.rowVersion as number },
        deps(),
      ),
    );
    expect(e).toMatchObject({
      codigo: "JA_ASSINADO",
      status: 409,
      message: `O relatório acabou de ser assinado por ${assinante}.`,
    });
    const r = await criarNovaVersaoDoRelatorio(
      admCtx(),
      { visitaId: c.visitaId, rowVersion: lida.versao?.rowVersion as number },
      deps(),
    );
    expect(r.versao).toBe(2);
    const nova = await versaoAtual(c.visitaId);
    expect(nova).toMatchObject({
      version_number: 2,
      status: "RASCUNHO",
      final_text: "Texto corrigido.",
      author_user_id: admCtx().userId,
      ai_generation_count: 0,
    });
    const [antiga] =
      await amb.owner`SELECT status, is_current, superseded_at FROM visit_report_version WHERE id = ${v.id as string}`;
    expect(antiga).toMatchObject({ status: "ASSINADO_CLIENTE", is_current: false });
    expect(antiga?.superseded_at).not.toBeNull();
    const [rel] =
      await amb.owner`SELECT status, current_version_number FROM visit_report WHERE visit_id = ${c.visitaId}`;
    expect(rel).toMatchObject({ status: "RASCUNHO", current_version_number: 2 });
    await expect(
      amb.comoSistema(
        (tx) =>
          tx`UPDATE visit_report_version SET withdrawn_at = now() WHERE id = ${v.id as string}`,
      ),
    ).rejects.toThrow(/assinada do relatório é imutável/);
    const lista = await obterRelatorio(admCtx(), { canal: "PAINEL", visitaId: c.visitaId }, deps());
    expect(lista.versoes.map((x) => [x.numero, x.estado, x.atual])).toEqual([
      [2, "RASCUNHO", true],
      [1, "ASSINADO_CLIENTE", false],
    ]);
  });
});

describe("TL-007 com o código do relatório (RN-187; INT-14; Etapa 8)", () => {
  const verificar = (codigo: string) =>
    verificarDocumento(codigo, "10.0.0.8", {
      db: amb.db,
      outrosDocumentos: async (tx, c) => {
        const r = await relatorioPorCodigoNaTransacao(tx, c);
        return r && { tipo: "RELATORIO", emitidoEm: r.enviadoEm, ...r };
      },
    });

  it("enviado: vigente; retirado: não encontrado; reenviado e assinado: assinado e depois substituído", async () => {
    ia = iaOk();
    const c = await registradaPeloPainel(null, t1);
    const enviar = async (texto: string) => {
      await enviarRelatorio(
        admCtx(),
        { canal: "PAINEL", visitaId: c.visitaId, rowVersion: await rowVersion(c.visitaId), texto },
        deps(),
      );
      return (await versaoAtual(c.visitaId)).verification_code as string;
    };
    const primeiro = await enviar("Primeiro envio.");
    const v1 = await verificar(primeiro);
    expect(v1).toMatchObject({
      estado: "ENCONTRADO",
      documento: { tipo: "RELATORIO", versao: 1, situacao: "VIGENTE", assinadoClienteEm: null },
    });
    expect(JSON.stringify(v1)).not.toContain(c.clienteId); // INT-14: nada do cliente

    await retirarDeAssinatura(
      admCtx(),
      { visitaId: c.visitaId, rowVersion: await rowVersion(c.visitaId) },
      deps(),
    );
    expect((await verificar(primeiro)).estado).toBe("NAO_ENCONTRADO");

    const segundo = await enviar("Segundo envio.");
    const versao = await versaoAtual(c.visitaId);
    await assinarComoCliente(c.visitaId, c.clienteId);
    expect(await verificar(segundo)).toMatchObject({ documento: { situacao: "ASSINADO" } });
    await criarNovaVersaoDoRelatorio(
      admCtx(),
      { visitaId: c.visitaId, rowVersion: await rowVersion(c.visitaId) },
      deps(),
    );
    expect(await verificar(segundo)).toMatchObject({
      documento: { situacao: "ASSINADO_SUBSTITUIDO", sha256: versao.pdf_sha256 },
    });
  });
});

describe("SEG-65: 30 gerações por dia por usuário", () => {
  it("com a cota do dia usada, a geração é recusada sem contar na versão nem chamar a IA", async () => {
    ia = iaOk();
    const c = await registradaPeloPainel(null, t1);
    const chave = `ia-relatorio:${createHash("sha256")
      .update(admCtx().userId as string)
      .digest("hex")}`;
    await amb.comoSistema(
      (tx) => tx`INSERT INTO rate_limit_counter (key, window_start, count)
      VALUES (${chave}, now(), 30)
      ON CONFLICT (key) DO UPDATE SET window_start = now(), count = 30`,
    );
    const e = await falha(
      gerarTextoComIa(
        admCtx(),
        { canal: "PAINEL", visitaId: c.visitaId, rowVersion: await rowVersion(c.visitaId) },
        deps(),
      ),
    );
    expect(e).toMatchObject({ codigo: "LIMITE_DE_GERACOES", status: 429 });
    expect(ia.entradas).toHaveLength(0);
    expect((await versaoAtual(c.visitaId)).ai_generation_count).toBe(0);
    await amb.comoSistema((tx) => tx`UPDATE rate_limit_counter SET count = 0 WHERE key = ${chave}`);
  });
});

describe("isolamento (decisão B13; RN-162, RN-167)", () => {
  let doT1: Cenario;
  let doAdmComT1: Cenario;

  beforeAll(async () => {
    ia = iaOk();
    doT1 = await registradaPeloApp(t1);
    doAdmComT1 = await registradaPeloPainel(t1, t1);
  }, 120_000);

  it("B13: o técnico B não lê nem escreve no relatório da visita do A (404)", async () => {
    const rv = await rowVersion(doT1.visitaId);
    for (const chamar of [
      () => obterRelatorio(ctxTecnico(t2), { canal: "APP", visitaId: doT1.visitaId }, deps()),
      () =>
        gerarTextoComIa(
          ctxTecnico(t2),
          { canal: "APP", visitaId: doT1.visitaId, rowVersion: rv },
          deps(),
        ),
      () =>
        salvarTexto(
          ctxTecnico(t2),
          { canal: "APP", visitaId: doT1.visitaId, rowVersion: rv, texto: "x" },
          deps(),
        ),
      () =>
        previsualizarPdf(
          ctxTecnico(t2),
          { canal: "APP", visitaId: doT1.visitaId, texto: "x" },
          deps(),
        ),
      () =>
        enviarRelatorio(
          ctxTecnico(t2),
          { canal: "APP", visitaId: doT1.visitaId, rowVersion: rv, texto: "x" },
          deps(),
        ),
      () => pdfDoRelatorio(ctxTecnico(t2), { canal: "APP", visitaId: doT1.visitaId }, deps()),
    ]) {
      expect((await falha(chamar()))?.codigo).toBe("NAO_ENCONTRADO");
    }
    expect((await versaoAtual(doT1.visitaId)).ai_generation_count).toBe(0);
  });

  it("E-12.8: visita do técnico finalizada pelo ADM é só leitura no app", async () => {
    const r = await obterRelatorio(
      ctxTecnico(t1),
      { canal: "APP", visitaId: doAdmComT1.visitaId },
      deps(),
    );
    expect(r.versao?.estado).toBe("RASCUNHO");
    expect(Object.values(r.acoes).some(Boolean)).toBe(false);
    const e = await falha(
      gerarTextoComIa(
        ctxTecnico(t1),
        {
          canal: "APP",
          visitaId: doAdmComT1.visitaId,
          rowVersion: await rowVersion(doAdmComT1.visitaId),
        },
        deps(),
      ),
    );
    expect(e?.codigo).toBe("NAO_ENCONTRADO");
  });

  it("PAINEL é só do ADM e APP só do técnico (403 antes de ler), também para o cliente dono", async () => {
    const rv = await rowVersion(doT1.visitaId);
    const cliente = ctxCliente(await amb.usuario("CLIENTE", doT1.clienteId), doT1.clienteId);
    for (const [ctx, canal] of [
      [ctxTecnico(t1), "PAINEL"],
      [cliente, "PAINEL"],
      [cliente, "APP"],
      [admCtx(), "APP"],
    ] as const) {
      expect(
        (await falha(obterRelatorio(ctx, { canal, visitaId: doT1.visitaId }, deps())))?.codigo,
      ).toBe("SEM_PERMISSAO");
      expect(
        (
          await falha(
            gerarTextoComIa(ctx, { canal, visitaId: doT1.visitaId, rowVersion: rv }, deps()),
          )
        )?.codigo,
      ).toBe("SEM_PERMISSAO");
    }
    for (const chamar of [
      () =>
        retirarDeAssinatura(ctxTecnico(t1), { visitaId: doT1.visitaId, rowVersion: rv }, deps()),
      () => registrarObservacaoDoRelatorio(cliente, { visitaId: doT1.visitaId, nota: "x" }, deps()),
      () =>
        criarNovaVersaoDoRelatorio(
          ctxTecnico(t1),
          { visitaId: doT1.visitaId, rowVersion: rv },
          deps(),
        ),
    ]) {
      expect((await falha(chamar()))?.codigo).toBe("SEM_PERMISSAO");
    }
  });
});
