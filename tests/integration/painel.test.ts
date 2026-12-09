/**
 * Etapa 5 – painel de pendências (TL-100; RF-28; FL-20). Grupos RN-108, RN-110, RN-111, RN-112,
 * RN-113 e o filtro RN-117. (Atrasadas RN-109 e a agendar RN-115 usam a lista da agenda, coberta em
 * agenda.test.ts.)
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SEM_FILTRO } from "../../src/lib/painel";
import {
  criarContrato,
  listarContratosAVencer,
  listarLocaisDoCliente,
} from "../../src/modules/clientes";
import { listarPendenciasDoPainel } from "../../src/modules/cronograma";
import { listarPmocsSemAssinatura } from "../../src/modules/pmoc";
import {
  listarRegistradasSemRelatorio,
  listarRelatoriosAguardando,
} from "../../src/modules/relatorios";
import { buildContext } from "../../src/server/context";
import { type AmbienteDeEmissao, prepararEmissao } from "./fixture-emissao";
import { admCtx } from "./helpers";

const AGORA = new Date("2026-11-10T12:00:00Z");
let amb: AmbienteDeEmissao;
let c: { clienteId: string; localId: string; pmocId: string; equipamentos: string[] };
let tecnico: string;
const REQ = "00000000-0000-4000-8000-0000000000e5";
const comoTecnico = () =>
  buildContext({ userId: tecnico, role: "TECNICO", requestId: REQ, source: "PWA_TECNICO" });

const visitaDoMes = async (mes: number) =>
  (
    (
      await amb.owner`SELECT id FROM visit WHERE pmoc_id = ${c.pmocId}
      AND reference_month_index = ${mes} AND deleted_at IS NULL`
    )[0] as { id: string }
  ).id;

/** Visita registrada pelo dono (o registro pelo app é da Etapa 6). */
async function registrar(visitaId: string, execucao: string) {
  await amb.comoSistema(async (tx) => {
    await tx`UPDATE visit SET scheduled_date = ${execucao}, technician_user_id = ${tecnico},
      status = 'AGENDADA' WHERE id = ${visitaId}`;
    await tx`UPDATE visit SET status = 'EM_ANDAMENTO', started_at = now() WHERE id = ${visitaId}`;
    await tx`UPDATE visit SET status = 'REGISTRADA', finished_at = now(),
      finalized_by_user_id = ${tecnico}, finalization_channel = 'APP_TECNICO',
      executed_by_user_id = ${tecnico}, execution_date = ${execucao} WHERE id = ${visitaId}`;
  });
}

/** Relatório enviado ao cliente em `enviadoEm` (o envio de verdade é da Etapa 8). */
async function enviarRelatorio(visitaId: string, enviadoEm: Date) {
  await amb.comoSistema(async (tx) => {
    const [arq] = await tx`INSERT INTO stored_file (kind, client_id, storage_key, mime_type,
        size_bytes, sha256)
      VALUES ('RELATORIO_PDF', ${c.clienteId}, ${`teste/${randomUUID()}.pdf`}, 'application/pdf', 10,
        ${"a".repeat(64)}) RETURNING id`;
    // A versão nasce em rascunho e é enviada (0021: só as transições do doc 02 §7.6).
    const [r] = await tx`INSERT INTO visit_report (visit_id, status)
      VALUES (${visitaId}, 'RASCUNHO') RETURNING id`;
    const [vv] = await tx`INSERT INTO visit_report_version (visit_report_id, version_number, status,
        is_current, author_user_id)
      VALUES (${r?.id}, 1, 'RASCUNHO', true, ${admCtx().userId}) RETURNING id`;
    await tx`UPDATE visit_report_version SET status = 'AGUARDANDO_ASSINATURA', final_text = 'Texto',
        data_snapshot = '{}'::jsonb, pdf_file_id = ${arq?.id}, pdf_sha256 = ${"a".repeat(64)},
        renderer_version = 'teste-1', verification_code = ${randomUUID()},
        sent_at = ${enviadoEm.toISOString()}, sent_by_user_id = ${admCtx().userId}
      WHERE id = ${vv?.id}`;
  });
}

beforeAll(async () => {
  amb = await prepararEmissao("pmoc_painel", AGORA);
  const tipo = await amb.novoTipo("PNL", ["MM"]);
  c = await amb.cenario([tipo]);
  await amb.emitir(c.pmocId);
  tecnico = await amb.usuario("TECNICO");
}, 300_000);

afterAll(async () => {
  await amb?.encerrar();
});

describe("TL-100 grupos do painel", () => {
  it("RN-112: PMOC emitido sem assinatura do cliente, com a versão atual", async () => {
    const r = await listarPmocsSemAssinatura(admCtx(), SEM_FILTRO, amb.deps);
    expect(r.total).toBe(1);
    expect(r.linhas[0]).toMatchObject({ pmocId: c.pmocId, versao: 1, localNome: "Unidade" });
  });

  it("RN-108: ocorrência PENDENTE aparece, com a visita em que está; período pelo mês previsto", async () => {
    await amb.comoSistema(
      (tx) => tx`UPDATE occurrence SET status = 'PENDENTE', pending_since = '2026-12-01'
        WHERE pmoc_id = ${c.pmocId} AND month_index = 1`,
    );
    const r = await listarPendenciasDoPainel(admCtx(), SEM_FILTRO, amb.deps);
    expect(r.total).toBe(1);
    expect(r.linhas[0]).toMatchObject({
      mes: "2026-11-01",
      pendenteDesde: "2026-12-01",
      visitaId: await visitaDoMes(1),
    });
    const fora = await listarPendenciasDoPainel(
      admCtx(),
      { ...SEM_FILTRO, de: "2026-12-01", ate: "2026-12-31" },
      amb.deps,
    );
    expect(fora.total).toBe(0);
    const noMes = await listarPendenciasDoPainel(
      admCtx(),
      { ...SEM_FILTRO, de: "2026-11-15", ate: "2026-11-30" },
      amb.deps,
    );
    expect(noMes.total).toBe(1);
  });

  it("RN-110: visita REGISTRADA sem relatório enviado; sai quando o relatório é enviado (RN-111 entra)", async () => {
    const v = await visitaDoMes(2);
    await registrar(v, "2026-12-10");
    const r = await listarRegistradasSemRelatorio(admCtx(), SEM_FILTRO, amb.deps);
    expect(r.linhas).toEqual([
      {
        visitaId: v,
        localNome: "Unidade",
        clienteNome: expect.any(String),
        dataDeExecucao: "2026-12-10",
        executorNome: "TECNICO",
      },
    ]);
    const enviado = new Date("2026-12-11T12:00:00Z");
    await enviarRelatorio(v, enviado);
    expect((await listarRegistradasSemRelatorio(admCtx(), SEM_FILTRO, amb.deps)).total).toBe(0);
    // RN-111: só depois de mais de 7 dias.
    const seis = new Date("2026-12-17T12:00:00Z");
    expect((await listarRelatoriosAguardando(admCtx(), SEM_FILTRO, amb.deps, seis)).total).toBe(0);
    const oito = new Date("2026-12-19T13:00:00Z");
    const r2 = await listarRelatoriosAguardando(admCtx(), SEM_FILTRO, amb.deps, oito);
    expect(r2.linhas).toEqual([
      expect.objectContaining({ visitaId: v, enviadoEm: enviado.toISOString(), dias: 8 }),
    ]);
  });

  it("RN-113: contrato vigente vence em até 30 dias; com renovação cadastrada, sai do painel", async () => {
    const quase = new Date("2027-10-10T12:00:00Z");
    expect((await listarContratosAVencer(admCtx(), SEM_FILTRO, amb.deps, AGORA)).total).toBe(0);
    const r = await listarContratosAVencer(admCtx(), SEM_FILTRO, amb.deps, quase);
    expect(r.linhas).toEqual([
      expect.objectContaining({ fim: "2027-10-31", localNome: "Unidade" }),
    ]);
    await criarContrato(
      admCtx(),
      {
        localId: c.localId,
        inicio: "2027-11-01",
        fim: "2028-10-31",
        art: "ART-2",
        valor: "12000.00",
        indice: "IPCA",
        frequencia: "MENSAL",
      },
      amb.deps,
      quase,
    );
    expect((await listarContratosAVencer(admCtx(), SEM_FILTRO, amb.deps, quase)).total).toBe(0);
  });

  it("RN-117: filtro por outro cliente zera os grupos; local depende do cliente", async () => {
    const outro = { ...SEM_FILTRO, clienteId: randomUUID() };
    expect((await listarPmocsSemAssinatura(admCtx(), outro, amb.deps)).total).toBe(0);
    expect((await listarPendenciasDoPainel(admCtx(), outro, amb.deps)).total).toBe(0);
    const doCliente = { ...SEM_FILTRO, clienteId: c.clienteId, localId: c.localId };
    expect((await listarPmocsSemAssinatura(admCtx(), doCliente, amb.deps)).total).toBe(1);
    const locais = await listarLocaisDoCliente(admCtx(), c.clienteId, amb.deps);
    expect(locais.map((l) => l.id)).toEqual([c.localId]);
  });

  it("o painel é só do ADM: os outros perfis recebem grupos vazios", async () => {
    const t = comoTecnico();
    for (const g of [
      await listarPendenciasDoPainel(t, SEM_FILTRO, amb.deps),
      await listarRegistradasSemRelatorio(t, SEM_FILTRO, amb.deps),
      await listarRelatoriosAguardando(t, SEM_FILTRO, amb.deps),
      await listarPmocsSemAssinatura(t, SEM_FILTRO, amb.deps),
      await listarContratosAVencer(t, SEM_FILTRO, amb.deps),
    ]) {
      expect(g).toEqual({ total: 0, linhas: [] });
    }
    expect(await listarLocaisDoCliente(t, c.clienteId, amb.deps)).toEqual([]);
  });
});
