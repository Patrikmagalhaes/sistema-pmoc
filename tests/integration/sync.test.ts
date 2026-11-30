/**
 * Etapa 6 – sincronização do PWA (05 §6.4; RF-22; AF-03; 02 §11.2 CF-01 a CF-09; DM-22) e
 * isolamento entre técnicos (decisão B13; RN-162, RN-164, RN-165). O serviço é chamado direto, como
 * as rotas `/api/sync/v1/*` fazem depois de conferir sessão e cabeçalhos (`src/server/sync.ts`).
 * Cada cenário tem PMOC próprio: a visita do mês 1 (novembro) é a que o técnico executa.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  baixarAgenda,
  type Cabecalhos,
  confirmarFoto,
  ErroExecucao,
  enviarOperacoes,
  prepararFoto,
  type ResultadoDaOperacao,
} from "../../src/modules/execucao";
import { agendarVisita, cancelarVisita } from "../../src/modules/visitas";
import { buildContext } from "../../src/server/context";
import type { ArmazenamentoLocal } from "../../src/server/storage";
import { type AmbienteDeEmissao, prepararEmissao } from "./fixture-emissao";
import { admCtx } from "./helpers";

const AGORA = new Date("2026-11-18T15:00:00Z");
const REQ = "00000000-0000-4000-8000-0000000000ab";

let amb: AmbienteDeEmissao;
let tipo: { id: string; grupoId: string };
let t1: string;
let t2: string;

const ctxDe = (userId: string) =>
  buildContext({ userId, role: "TECNICO", requestId: REQ, source: "PWA_TECNICO" });
const cabDe = (aparelhoId = randomUUID()): Cabecalhos => ({
  aparelhoId,
  versao: "0.1.0",
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1",
});

interface Cenario {
  visitaId: string;
  rowVersion: number;
  /** Ocorrências: verificação, medição (V), com foto exigida. */
  oc: { verificacao: string; medicao: string; foto: string };
  equipamentoId: string;
  agenda: { tecnicoId: string; data: string; horario: string | null };
}

/** PMOC emitido com a visita do mês 1 agendada para `tecnico` em `data`. */
async function cenario(tecnico: string, data = "2026-11-20"): Promise<Cenario> {
  const c = await amb.cenario([tipo]);
  await amb.emitir(c.pmocId);
  const [v] = await amb.owner`SELECT id, row_version FROM visit
    WHERE pmoc_id = ${c.pmocId} AND reference_month_index = 1`;
  await agendarVisita(
    admCtx(),
    { id: v?.id, rowVersion: v?.row_version, data, horario: null, tecnicoId: tecnico },
    amb.deps,
    AGORA,
  );
  const linhas = await amb.owner`SELECT o.id, pa.nature, pa.requires_photo
    FROM occurrence o JOIN pmoc_activity pa ON pa.id = o.pmoc_activity_id
    WHERE o.pmoc_id = ${c.pmocId} AND o.month_index = 1`;
  const [rv] = await amb.owner`SELECT row_version FROM visit WHERE id = ${v?.id}`;
  return {
    visitaId: v?.id,
    rowVersion: rv?.row_version,
    oc: {
      verificacao: linhas.find((l) => l.nature === "VERIFICACAO" && !l.requires_photo)?.id,
      medicao: linhas.find((l) => l.nature === "MEDICAO")?.id,
      foto: linhas.find((l) => l.requires_photo)?.id,
    },
    equipamentoId: c.equipamentos[0] as string,
    agenda: { tecnicoId: tecnico, data, horario: null },
  };
}

type Op = {
  operacao: string;
  dados: Record<string, unknown>;
  chave?: string;
  agendaVista?: Cenario["agenda"];
};

function op(c: Cenario, o: Op) {
  return {
    chave: o.chave ?? randomUUID(),
    visitaId: c.visitaId,
    baseRowVersion: null,
    agendaVista: o.agendaVista ?? c.agenda,
    horaAparelho: "2026-11-20T09:00:00-03:00",
    operacao: o.operacao,
    dados: o.dados,
  };
}

const iniciar = (c: Cenario, extra: Partial<Op> = {}) =>
  op(c, { operacao: "visit.start", dados: {}, ...extra });
const registro = (c: Cenario, ocorrenciaId: string, d: Record<string, unknown> = {}) =>
  op(c, {
    operacao: "occurrence_record.upsert",
    dados: {
      id: randomUUID(),
      ocorrenciaId,
      resultado: "OK",
      valorMedido: null,
      requerCorretiva: false,
      observacao: null,
      ...d,
    },
  });

async function enviar(tecnico: string, operacoes: unknown[], cab = cabDe()) {
  const r = await enviarOperacoes(
    ctxDe(tecnico),
    cab,
    { pendentes: operacoes.length, maisAntigaEm: "2026-11-20T09:00:00-03:00", operacoes },
    amb.deps,
  );
  return r.resultados;
}

const revisoes = (visitaId: string) =>
  amb.owner`SELECT reason, applied, operation FROM sync_review_item
    WHERE visit_id = ${visitaId} ORDER BY created_at`;

beforeAll(async () => {
  amb = await prepararEmissao("pmoc_sync", AGORA);
  tipo = await amb.novoTipo("SNC", [
    "MM",
    { periodicidade: "MM", natureza: "MEDICAO", unidade: "V" },
    { periodicidade: "MM", exigeFoto: true },
  ]);
  t1 = await amb.usuario("TECNICO");
  t2 = await amb.usuario("TECNICO");
}, 180_000);

afterAll(async () => {
  await amb.encerrar();
});

describe("bootstrap e pull (05 §6.4, §6.7)", () => {
  let c: Cenario;
  let foraDaJanela: Cenario;
  const aparelho = randomUUID();

  beforeAll(async () => {
    c = await cenario(t1);
    foraDaJanela = await cenario(t1, "2026-11-28"); // janela: 17/11 a 25/11
  }, 120_000);

  it("baixa a visita da janela com atividades, termo e registra o aparelho", async () => {
    const a = await baixarAgenda(
      ctxDe(t1),
      cabDe(aparelho),
      { cursor: null, maisDias: 0 },
      amb.deps,
      AGORA,
    );
    expect(a.ids).toContain(c.visitaId);
    expect(a.ids).not.toContain(foraDaJanela.visitaId);
    const v = a.visitas.find((x) => x.id === c.visitaId);
    expect(v?.estado).toBe("AGENDADA");
    expect(v?.agenda).toEqual({ tecnicoId: t1, data: "2026-11-20", horario: null });
    expect(v?.atividades).toHaveLength(3);
    expect(v?.atividades.find((x) => x.ocorrenciaId === c.oc.medicao)).toMatchObject({
      natureza: "MEDICAO",
      unidade: "V",
      exigeFoto: false,
    });
    expect(v?.equipamentos[0]?.id).toBe(c.equipamentoId);
    expect(a.termo?.versao).toBe(1);
    const [d] = await amb.owner`SELECT user_id, label, app_version, last_sync_at FROM device
      WHERE id = ${aparelho}`;
    expect(d).toMatchObject({ user_id: t1, label: "Safari em iOS", app_version: "0.1.0" });
    expect(d?.last_sync_at).not.toBeNull();
  });

  it("TL-207 'Baixar mais 7 dias' traz a visita de depois da janela", async () => {
    const a = await baixarAgenda(
      ctxDe(t1),
      cabDe(aparelho),
      { cursor: null, maisDias: 7 },
      amb.deps,
      AGORA,
    );
    expect(a.ids).toContain(foraDaJanela.visitaId);
  });

  it("pull com cursor devolve só o que mudou, e sempre a lista de ids", async () => {
    const a = await baixarAgenda(
      ctxDe(t1),
      cabDe(aparelho),
      { cursor: null, maisDias: 0 },
      amb.deps,
      AGORA,
    );
    const futuro = new Date(Date.now() + 60_000).toISOString();
    const b = await baixarAgenda(
      ctxDe(t1),
      cabDe(aparelho),
      { cursor: futuro, maisDias: 0 },
      amb.deps,
      AGORA,
    );
    expect(b.visitas).toEqual([]);
    expect(b.ids).toEqual(a.ids);
  });

  it("o mesmo aparelho com outro técnico é recusado (409, 03 §2.11)", async () => {
    const erro = await baixarAgenda(
      ctxDe(t2),
      cabDe(aparelho),
      { cursor: null, maisDias: 0 },
      amb.deps,
      AGORA,
    ).catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroExecucao);
    expect((erro as ErroExecucao).codigo).toBe("APARELHO_DE_OUTRO_USUARIO");
  });
});

describe("push: caminho normal, idempotência e ordem (RN-080, RN-084, DM-22)", () => {
  let c: Cenario;
  beforeAll(async () => {
    c = await cenario(t1);
  }, 60_000);

  it("inicia, grava rascunho e observação; a ocorrência continua PREVISTA", async () => {
    const r = await enviar(t1, [
      iniciar(c),
      registro(c, c.oc.medicao, { valorMedido: 219.5 }),
      op(c, {
        operacao: "visit_equipment_note.upsert",
        dados: { id: randomUUID(), equipamentoId: c.equipamentoId, observacao: "  Filtro sujo " },
      }),
    ]);
    expect(r.map((x) => x.status)).toEqual(["ok", "ok", "ok"]);
    const [v] = await amb.owner`SELECT status, started_by_user_id, device_started_at FROM visit
      WHERE id = ${c.visitaId}`;
    expect(v).toMatchObject({ status: "EM_ANDAMENTO", started_by_user_id: t1 });
    expect(v?.device_started_at?.toISOString()).toBe("2026-11-20T12:00:00.000Z");
    const [g] = await amb.owner`SELECT r.result, r.measured_value, r.measurement_unit, r.source,
        r.finalized_at, o.status
      FROM occurrence_record r JOIN occurrence o ON o.id = r.occurrence_id
      WHERE r.occurrence_id = ${c.oc.medicao}`;
    expect(g).toMatchObject({
      result: "OK",
      measured_value: "219.5000",
      measurement_unit: "V",
      source: "APP_TECNICO",
      finalized_at: null,
      status: "PREVISTA",
    });
    const [n] = await amb.owner`SELECT observation FROM visit_equipment_note
      WHERE visit_id = ${c.visitaId}`;
    expect(n?.observation).toBe("Filtro sujo");
    expect(await revisoes(c.visitaId)).toEqual([]);
  });

  it("reenvio da mesma chave devolve a mesma resposta, sem gravar de novo", async () => {
    const o = registro(c, c.oc.verificacao);
    const [a] = await enviar(t1, [o]);
    const [b] = await enviar(t1, [o]);
    expect(a).toMatchObject({ status: "ok", duplicada: false });
    expect(b).toMatchObject({
      status: "ok",
      duplicada: true,
      rowVersion: (a as { rowVersion: number }).rowVersion,
    });
    const [x] = await amb.owner`SELECT row_version FROM occurrence_record
      WHERE occurrence_id = ${c.oc.verificacao}`;
    expect(x?.row_version).toBe(1);
  });

  it("mesma chave com corpo diferente: erro 422 (03 §2.11)", async () => {
    const o = registro(c, c.oc.verificacao);
    await enviar(t1, [o]);
    const [r] = await enviar(t1, [
      { ...o, dados: { ...o.dados, resultado: "NOK", observacao: "x" } },
    ]);
    expect(r).toMatchObject({ status: "erro", codigo: "CHAVE_REUTILIZADA" });
  });

  it("dado inválido no rascunho: erro definitivo e o resto da visita fica adiado (05 §6.4)", async () => {
    const r = await enviar(t1, [
      registro(c, c.oc.verificacao, { valorMedido: 3 }), // valor em VERIFICACAO
      registro(c, c.oc.foto),
    ]);
    expect(r.map((x) => x.status)).toEqual(["erro", "adiada"]);
  });

  it("RN-164: registro antes de iniciar é recusado", async () => {
    const outra = await cenario(t1);
    const [r] = await enviar(t1, [registro(outra, outra.oc.verificacao)]);
    expect(r).toMatchObject({ status: "erro", codigo: "VISITA_NAO_INICIADA" });
  });

  it("fila informada pelo aparelho fica em device (decisão C3)", async () => {
    const cab = cabDe();
    await enviarOperacoes(
      ctxDe(t1),
      cab,
      {
        pendentes: 5,
        maisAntigaEm: "2026-11-19T08:00:00-03:00",
        operacoes: [registro(c, c.oc.foto)],
      },
      amb.deps,
    );
    const [d] = await amb.owner`SELECT pending_operations, oldest_pending_at FROM device
      WHERE id = ${cab.aparelhoId}`;
    expect(d?.pending_operations).toBe(4);
    expect(d?.oldest_pending_at?.toISOString()).toBe("2026-11-19T11:00:00.000Z");
  });
});

describe("conflitos (02 §11.2)", () => {
  it("CF-01: ADM remarcou enquanto o técnico estava offline: início aceito e marcado", async () => {
    const c = await cenario(t1);
    await agendarVisita(
      admCtx(),
      {
        id: c.visitaId,
        rowVersion: c.rowVersion,
        data: "2026-11-21",
        horario: null,
        tecnicoId: t1,
      },
      amb.deps,
      AGORA,
    );
    const [r] = await enviar(t1, [iniciar(c)]); // agendaVista ainda com 20/11
    expect(r).toMatchObject({ status: "ok", revisao: "AGENDA_ALTERADA_PELO_ADM" });
    expect(await revisoes(c.visitaId)).toEqual([
      { reason: "AGENDA_ALTERADA_PELO_ADM", applied: true, operation: "visit.start" },
    ]);
  });

  it("CF-05: visita reatribuída: registro novo aceito e marcado; início guardado sem aplicar", async () => {
    const c = await cenario(t1);
    await agendarVisita(
      admCtx(),
      {
        id: c.visitaId,
        rowVersion: c.rowVersion,
        data: c.agenda.data,
        horario: null,
        tecnicoId: t2,
      },
      amb.deps,
      AGORA,
    );
    const r = await enviar(t1, [iniciar(c), registro(c, c.oc.verificacao)]);
    expect(r[0]).toMatchObject({ status: "conflito", motivo: "VISITA_REATRIBUIDA" });
    expect(r[1]).toMatchObject({ status: "ok", revisao: "AGENDA_ALTERADA_PELO_ADM" });
    const [v] = await amb.owner`SELECT status FROM visit WHERE id = ${c.visitaId}`;
    expect(v?.status).toBe("AGENDADA");
    expect((await revisoes(c.visitaId)).map((x) => [x.reason, x.applied])).toEqual([
      ["VISITA_REATRIBUIDA", false],
      ["AGENDA_ALTERADA_PELO_ADM", true],
    ]);
  });

  it("CF-08: visita cancelada: nada aplicado, tudo guardado para o ADM", async () => {
    const c = await cenario(t1);
    await cancelarVisita(
      admCtx(),
      { id: c.visitaId, rowVersion: c.rowVersion, motivo: null },
      amb.deps,
    );
    const r = await enviar(t1, [iniciar(c), registro(c, c.oc.verificacao)]);
    expect(r.map((x) => (x as { motivo?: string }).motivo)).toEqual([
      "VISITA_CANCELADA",
      "VISITA_CANCELADA",
    ]);
    expect((r[0] as Extract<ResultadoDaOperacao, { status: "conflito" }>).mensagem).toBe(
      "Esta visita foi cancelada pelo escritório.",
    );
    const n = await amb.owner`SELECT count(*)::int AS n FROM occurrence_record
      WHERE visit_id = ${c.visitaId}`;
    expect(n[0]?.n).toBe(0);
    expect((await revisoes(c.visitaId)).every((x) => x.applied === false)).toBe(true);
  });

  it("CF-06: equipamento inativado: registro aceito e marcado", async () => {
    const c = await cenario(t1);
    await enviar(t1, [iniciar(c)]);
    await amb.comoSistema(
      (tx) => tx`UPDATE equipment SET status = 'INATIVO', inactivated_at = now()
        WHERE id = ${c.equipamentoId}`,
    );
    const [r] = await enviar(t1, [registro(c, c.oc.verificacao)]);
    expect(r).toMatchObject({ status: "ok", revisao: "EQUIPAMENTO_INATIVADO" });
  });
});

describe("isolamento entre técnicos (B13; RN-162, RN-165)", () => {
  let c: Cenario;
  let outra: Cenario;
  beforeAll(async () => {
    c = await cenario(t1);
    outra = await cenario(t1);
    await enviar(t1, [iniciar(c), iniciar(outra)]);
  }, 120_000);

  it("B13: o técnico B não vê na agenda nem grava na visita que nunca foi dele (404)", async () => {
    const a = await baixarAgenda(
      ctxDe(t2),
      cabDe(),
      { cursor: null, maisDias: 56 },
      amb.deps,
      AGORA,
    );
    expect(a.ids).not.toContain(c.visitaId);
    const r = await enviar(t2, [registro(c, c.oc.verificacao), iniciar(c)]);
    expect(r[0]).toMatchObject({ status: "erro", codigo: "NAO_ENCONTRADA" });
    expect(r[1]).toMatchObject({ status: "adiada" });
    const n = await amb.owner`SELECT count(*)::int AS n FROM occurrence_record
      WHERE occurrence_id = ${c.oc.verificacao}`;
    expect(n[0]?.n).toBe(0);
  });

  it("B13: ocorrência de outra visita não é gravada pela visita do técnico (404)", async () => {
    const [r] = await enviar(t1, [registro(c, outra.oc.verificacao)]);
    expect(r).toMatchObject({ status: "erro", codigo: "NAO_ENCONTRADA" });
  });

  it("B13: ADM e CLIENTE não usam a sincronização", async () => {
    const erro = await baixarAgenda(
      admCtx(),
      cabDe(),
      { cursor: null, maisDias: 0 },
      amb.deps,
    ).catch((e: unknown) => e);
    expect((erro as ErroExecucao).codigo).toBe("SEM_PERMISSAO");
  });
});

describe("fotos: photos/upload-url e photos/confirm (05 §6.4; RN-185; SEG-50, SEG-53)", () => {
  let c: Cenario;
  const armazenamento = () => amb.arquivos.armazenamento as ArmazenamentoLocal;
  const jpeg = (n = 2048) => {
    const b = randomBytes(n);
    b.set([0xff, 0xd8, 0xff, 0xe0]);
    return b;
  };
  const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
  const depsFoto = () => ({ db: amb.db, arquivos: amb.arquivos });

  async function preparar(tecnico: string, cen: Cenario, bytes: Uint8Array, fotoId = randomUUID()) {
    const r = await prepararFoto(
      ctxDe(tecnico),
      cabDe(),
      {
        visitaId: cen.visitaId,
        fotoId,
        equipamentoId: cen.equipamentoId,
        tipo: "image/jpeg",
        tamanho: bytes.length,
        sha256: sha(bytes),
      },
      depsFoto(),
    );
    return { fotoId, r };
  }

  const confirmacao = (cen: Cenario, fotoId: string, comprovante: string, chave = randomUUID()) =>
    op(cen, {
      operacao: "photo.create",
      chave,
      dados: {
        id: fotoId,
        equipamentoId: cen.equipamentoId,
        ocorrenciaId: cen.oc.foto,
        legenda: " Placa ",
        capturadaEm: "2026-11-20T09:05:00-03:00",
        comprovante,
      },
    });

  async function enviarFoto(cen: Cenario, bytes = jpeg()) {
    const { fotoId, r } = await preparar(t1, cen, bytes);
    const { url, comprovante } = r as { url: string; comprovante: string };
    const token = new URL(url, "http://x").searchParams.get("t") ?? "";
    expect(await armazenamento().receber(token, bytes, "image/jpeg")).toBe("OK");
    return { fotoId, comprovante };
  }

  beforeAll(async () => {
    c = await cenario(t1);
    await enviar(t1, [iniciar(c)]);
  }, 60_000);

  it("RN-185: a foto enviada vira stored_file do cliente e photo; repetir não duplica", async () => {
    const { fotoId, comprovante } = await enviarFoto(c);
    const o = confirmacao(c, fotoId, comprovante);
    const a = await confirmarFoto(ctxDe(t1), cabDe(), o, depsFoto());
    expect(a).toMatchObject({ status: "ok", duplicada: false });
    const [f] = await amb.owner`SELECT p.occurrence_id, p.caption, p.captured_at, s.kind,
        s.client_id = v.client_id AS "doCliente"
      FROM photo p JOIN stored_file s ON s.id = p.file_id JOIN visit v ON v.id = p.visit_id
      WHERE p.id = ${fotoId}`;
    expect(f).toMatchObject({
      occurrence_id: c.oc.foto,
      caption: "Placa",
      kind: "FOTO",
      doCliente: true,
    });
    expect(f?.captured_at?.toISOString()).toBe("2026-11-20T12:05:00.000Z");

    expect(await confirmarFoto(ctxDe(t1), cabDe(), o, depsFoto())).toMatchObject({
      status: "ok",
      duplicada: true,
    });
    const { r } = await preparar(t1, c, jpeg(), fotoId);
    expect(r).toEqual({ jaConfirmada: true });
  });

  it("foto que não chegou ou chegou diferente: erro, e nada é gravado", async () => {
    const bytes = jpeg();
    const { fotoId, r } = await preparar(t1, c, bytes);
    const { comprovante } = r as { comprovante: string };
    expect(
      await confirmarFoto(ctxDe(t1), cabDe(), confirmacao(c, fotoId, comprovante), depsFoto()),
    ).toMatchObject({
      status: "erro",
      codigo: "FOTO_NAO_RECEBIDA",
    });

    const { url } = r as { url: string };
    const outro = jpeg(bytes.length);
    const token = new URL(url, "http://x").searchParams.get("t") ?? "";
    expect(await armazenamento().receber(token, outro, "image/jpeg")).toBe("OK");
    expect(
      await confirmarFoto(ctxDe(t1), cabDe(), confirmacao(c, fotoId, comprovante), depsFoto()),
    ).toMatchObject({
      status: "erro",
      codigo: "FOTO_DIVERGENTE",
    });
    const n = await amb.owner`SELECT count(*)::int AS n FROM photo WHERE id = ${fotoId}`;
    expect(n[0]?.n).toBe(0);
  });

  it("E-11.11 e RN-185: limite de 10 por equipamento e HEIC recusados no preparo", async () => {
    const cen = await cenario(t1);
    await enviar(t1, [iniciar(cen)]);
    for (let i = 0; i < 10; i++) {
      const { fotoId, comprovante } = await enviarFoto(cen);
      const r = await confirmarFoto(
        ctxDe(t1),
        cabDe(),
        confirmacao(cen, fotoId, comprovante),
        depsFoto(),
      );
      expect(r.status).toBe("ok");
    }
    const erro = await preparar(t1, cen, jpeg()).catch((e: unknown) => e);
    expect(erro).toMatchObject({
      codigo: "FOTO_RECUSADA",
      message: "Limite de 10 fotos por equipamento.",
    });
    const heic = await prepararFoto(
      ctxDe(t1),
      cabDe(),
      {
        visitaId: c.visitaId,
        fotoId: randomUUID(),
        equipamentoId: c.equipamentoId,
        tipo: "image/heic",
        tamanho: 10,
        sha256: "0".repeat(64),
      },
      depsFoto(),
    ).catch((e: unknown) => e);
    expect(heic).toMatchObject({ message: "Formato de foto não aceito. Use a câmera pelo app." });
  });

  it("B13: o técnico B não prepara foto na visita do A (404)", async () => {
    const erro = await preparar(t2, c, jpeg()).catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroExecucao);
    expect((erro as ErroExecucao).codigo).toBe("NAO_ENCONTRADA");
  });

  it("B13: o técnico B não confirma foto na visita do A, nem com envio válido do A (404)", async () => {
    const { fotoId, comprovante } = await enviarFoto(c);
    const r = await confirmarFoto(
      ctxDe(t2),
      cabDe(),
      confirmacao(c, fotoId, comprovante),
      depsFoto(),
    );
    expect(r).toMatchObject({ status: "erro", codigo: "NAO_ENCONTRADA" });
  });

  it("photo.create não entra pelo push (só pela confirmação)", async () => {
    const [r] = await enviar(t1, [confirmacao(c, randomUUID(), "x")]);
    expect(r).toMatchObject({ status: "erro", codigo: "DADOS_INVALIDOS" });
  });
});
