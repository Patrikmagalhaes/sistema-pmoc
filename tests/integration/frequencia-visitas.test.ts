/**
 * Etapa 11.4 – frequência de visitas do contrato com PMOC de verdade (DEC-45; RF-07.9, RF-10.5,
 * RF-11.2; RN-199 a RN-201; CA-07.10, CA-11.4, CA-11.5; E-06.13; FL-06 "mudar a frequência com PMOC
 * emitido"; TL-112, TL-120). Banco próprio, com emissão real.
 *
 * Contrato de 2026-11-01 a 2027-10-31 e hoje 2026-11-18: mês corrente = 1 (travado com PMOC emitido,
 * RN-201), recálculo a partir do 2.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  atualizarContrato,
  ErroClientes,
  obterContrato,
  previaDaMudancaDeVisitas,
} from "../../src/modules/clientes";
import { obterPmoc, type PmocCompleto } from "../../src/modules/pmoc";
import { type AmbienteDeEmissao, prepararEmissao } from "./fixture-emissao";
import { admCtx } from "./helpers";

const AGORA = new Date("2026-11-18T15:00:00Z");
const BIMESTRAL = [1, 3, 5, 7, 9, 11];

let amb: AmbienteDeEmissao;
let tipoMm: { id: string; grupoId: string };

beforeAll(async () => {
  amb = await prepararEmissao("pmoc_frequencia_visitas", AGORA);
  tipoMm = await amb.novoTipo("FVM", ["MM"]);
}, 180_000);

afterAll(async () => {
  await amb.encerrar();
});

const abrir = async (pmocId: string) =>
  (await obterPmoc(admCtx(), pmocId, amb.deps)) as PmocCompleto;
const primeira = (p: PmocCompleto) =>
  p.tipos[0]?.atividades[0] as PmocCompleto["tipos"][0]["atividades"][0];

async function contratoDoPmoc(pmocId: string) {
  const [r] = await amb.owner`SELECT contract_id AS id FROM pmoc WHERE id = ${pmocId}`;
  const c = await obterContrato(admCtx(), r?.id as string, amb.deps, AGORA);
  if (!c) throw new Error("contrato não encontrado");
  return c;
}

/** `obterContrato` traz valor e índice em `financeiro`; o salvar os recebe no topo. */
const salvar = (c: Awaited<ReturnType<typeof contratoDoPmoc>>, extra = {}) =>
  atualizarContrato(
    admCtx(),
    { ...c, valor: "12000.00", indice: "IPCA", ...extra },
    amb.deps,
    AGORA,
  );

/** Células da atividade: `mês:estado[:motivo]`, em ordem de mês (um equipamento). */
async function celulas(pmocId: string) {
  const r = await amb.owner`SELECT o.month_index AS m, o.status AS s, o.unscheduled_reason AS u
    FROM occurrence o JOIN pmoc_activity a ON a.id = o.pmoc_activity_id
    WHERE a.pmoc_id = ${pmocId} ORDER BY o.month_index`;
  return r.map((x) => [x.m, x.s, x.u].filter(Boolean).join(":"));
}

describe("RN-199 e RN-200: contrato bimestral antes da 1ª emissão", () => {
  it("CA-11.4 / CA-11.5: atividade mensal prevista só nos meses de visita, com aviso; a emissão grava só esses meses", async () => {
    const c = await amb.cenario([tipoMm]);
    await salvar(await contratoDoPmoc(c.pmocId), { frequencia: "BIMESTRAL" });

    const a = primeira(await abrir(c.pmocId));
    expect(a.previstos).toEqual(BIMESTRAL);
    expect(a.maisFrequenteQueAsVisitas).toBe(true);

    await amb.emitir(c.pmocId);
    expect(await celulas(c.pmocId)).toEqual(BIMESTRAL.map((m) => `${m}:PREVISTA`));
    expect((await abrir(c.pmocId)).planoAlterado).toBe(false);
  }, 60_000);
});

describe("RN-201: mudar a frequência com PMOC emitido (FL-06)", () => {
  it("CA-07.10: prévia igual ao gravado, motivo na auditoria, RECALCULO_VISITAS e faixa de plano alterado", async () => {
    const c = await amb.cenario([tipoMm]);
    await amb.emitir(c.pmocId);
    const k = await contratoDoPmoc(c.pmocId);
    expect([k.frequencia, k.visitasEditaveis, k.mesesTravadosAte]).toEqual(["MENSAL", true, 1]);
    expect(primeira(await abrir(c.pmocId)).maisFrequenteQueAsVisitas).toBe(false);

    // Impacto antes de salvar, sem gravar nada.
    const previa = await previaDaMudancaDeVisitas(
      admCtx(),
      { id: k.id, frequencia: "BIMESTRAL" },
      amb.deps,
      AGORA,
    );
    expect(previa).toMatchObject({
      aPartirDoMes: 2,
      mesCorrente: "2026-11",
      ocorrenciasNovas: 0,
      ocorrenciasRetiradas: 6, // meses 2, 4, 6, 8, 10 e 12
      visitasCriadas: 0,
      visitasExcluidas: 6,
    });
    expect(await celulas(c.pmocId)).toHaveLength(12);

    // Mesma frequência: nada a recalcular.
    expect(
      await previaDaMudancaDeVisitas(admCtx(), { id: k.id, frequencia: "MENSAL" }, amb.deps, AGORA),
    ).toBeNull();

    const r = await salvar(k, { frequencia: "BIMESTRAL", motivo: "  Pedido do cliente  " });
    expect(r.recalculo).toMatchObject({
      ocorrenciasNovas: 0,
      ocorrenciasRetiradas: 6,
      visitasExcluidas: 6,
    });
    expect(await celulas(c.pmocId)).toEqual(
      Array.from({ length: 12 }, (_, i) =>
        (i + 1) % 2 === 1 ? `${i + 1}:PREVISTA` : `${i + 1}:NAO_PREVISTA:RECALCULO_VISITAS`,
      ),
    );
    const [auditoria] = await amb.owner`SELECT reason AS motivo, new_values AS depois
      FROM audit_log WHERE table_name = 'contract' AND record_id = ${k.id} AND action = 'UPDATE'
      ORDER BY id DESC LIMIT 1`;
    expect(auditoria?.motivo).toBe("Pedido do cliente");
    expect(auditoria?.depois).toMatchObject({ visit_frequency: "BIMESTRAL" });

    const depois = await contratoDoPmoc(c.pmocId);
    expect([depois.frequencia, depois.mesesVisita]).toEqual(["BIMESTRAL", BIMESTRAL]);
    const p = await abrir(c.pmocId);
    expect(p.planoAlterado).toBe(true);
    expect(primeira(p).maisFrequenteQueAsVisitas).toBe(true);

    // Voltar ao que está no PDF apaga a faixa.
    await salvar(depois, { frequencia: "MENSAL" });
    expect((await abrir(c.pmocId)).planoAlterado).toBe(false);
    expect(await celulas(c.pmocId)).toEqual(
      Array.from({ length: 12 }, (_, i) => `${i + 1}:PREVISTA`),
    );
  }, 60_000);

  it("E-06.13: o mês corrente e os anteriores não mudam, na prévia e ao salvar", async () => {
    const c = await amb.cenario([tipoMm]);
    await amb.emitir(c.pmocId);
    const k = await contratoDoPmoc(c.pmocId);
    const semOMes1 = { frequencia: "PERSONALIZADA", mesesVisita: [2, 4, 6, 8, 10, 12] };
    const msg = "Os meses até 11/2026 já passaram e não podem mudar.";

    await expect(
      previaDaMudancaDeVisitas(admCtx(), { id: k.id, ...semOMes1 }, amb.deps, AGORA),
    ).rejects.toThrow(msg);
    await expect(salvar(k, semOMes1)).rejects.toBeInstanceOf(ErroClientes);
    await expect(salvar(k, semOMes1)).rejects.toThrow(msg);
    expect(await celulas(c.pmocId)).toHaveLength(12);
    expect((await contratoDoPmoc(c.pmocId)).frequencia).toBe("MENSAL");

    // Só meses futuros: aceito (personalizada que mantém o mês 1).
    await salvar(k, { frequencia: "PERSONALIZADA", mesesVisita: [1, 2, 3, 6, 9, 12] });
    expect((await contratoDoPmoc(c.pmocId)).mesesVisita).toEqual([1, 2, 3, 6, 9, 12]);
  }, 60_000);
});
