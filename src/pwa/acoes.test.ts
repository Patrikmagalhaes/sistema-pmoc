import { beforeEach, describe, expect, it } from "vitest";
import { bancoDeTeste, existe, visitaDoServidor } from "../../tests/fixtures/pwa";
import {
  ErroNoAparelho,
  estadoNoAparelho,
  iniciarVisita,
  salvarObservacao,
  salvarRegistro,
} from "./acoes";
import type { BancoLocal } from "./db";

let db: BancoLocal;
const v = visitaDoServidor(1);
const verificacao = existe(v.atividades[0]);
const medicao = existe(v.atividades[1]);
const vazio = { resultado: null, valorMedido: null, requerCorretiva: false, observacao: null };

beforeEach(async () => {
  db = await bancoDeTeste();
  await db.visits.put({ ...v, baixadaEm: "2026-12-01T09:00:00Z", iniciadaNoAparelhoEm: null });
});

describe("iniciarVisita (RN-080; E-11.3)", () => {
  it("vale no aparelho na hora e põe visit.start na fila uma vez só", async () => {
    await iniciarVisita(db, v.id, new Date("2026-12-01T08:05:00Z"));
    await iniciarVisita(db, v.id);
    const local = await db.visits.get(v.id);
    expect(local && estadoNoAparelho(local)).toBe("EM_ANDAMENTO");
    const fila = await db.outbox.toArray();
    expect(fila).toHaveLength(1);
    expect(fila[0]).toMatchObject({
      operacao: "visit.start",
      visitaId: v.id,
      baseRowVersion: 1,
      horaAparelho: "2026-12-01T08:05:00.000Z",
      agendaVista: { tecnicoId: v.agenda.tecnicoId, data: "2026-12-01", horario: "08:00" },
      estado: "PENDENTE",
      tentativas: 0,
    });
  });
});

describe("salvarRegistro (RF-21; PW-01, PW-04)", () => {
  it("recusa antes de iniciar a visita", async () => {
    await expect(
      salvarRegistro(db, { visitaId: v.id, ocorrenciaId: verificacao.ocorrenciaId, ...vazio }),
    ).rejects.toThrow(new ErroNoAparelho("NAO_INICIADA"));
  });

  it("grava com id do aparelho e junta alterações ainda não enviadas", async () => {
    await iniciarVisita(db, v.id);
    const r1 = await salvarRegistro(db, {
      visitaId: v.id,
      ocorrenciaId: verificacao.ocorrenciaId,
      ...vazio,
      resultado: "OK",
    });
    const antes = (await db.outbox.toArray()).find((i) => i.alvoId === r1.id);
    const r2 = await salvarRegistro(db, {
      visitaId: v.id,
      ocorrenciaId: verificacao.ocorrenciaId,
      ...vazio,
      resultado: "NOK",
      observacao: "Sem acesso ao forro",
    });
    expect(r2.id).toBe(r1.id);
    const fila = (await db.outbox.toArray()).filter((i) => i.alvoId === r1.id);
    expect(fila).toHaveLength(1);
    expect(existe(fila[0]).seq).toBe(antes?.seq);
    expect(existe(fila[0]).chave).not.toBe(antes?.chave); // corpo novo, chave nova
    expect(existe(fila[0]).dados).toEqual({
      id: r1.id,
      ocorrenciaId: verificacao.ocorrenciaId,
      resultado: "NOK",
      valorMedido: null,
      requerCorretiva: false,
      observacao: "Sem acesso ao forro",
    });
  });

  it("depois de uma tentativa de envio, a alteração vai num item novo (corpo congelado)", async () => {
    await iniciarVisita(db, v.id);
    const r = await salvarRegistro(db, {
      visitaId: v.id,
      ocorrenciaId: medicao.ocorrenciaId,
      ...vazio,
      resultado: "OK",
      valorMedido: 220,
    });
    const [item] = await db.outbox.where("alvoId").equals(r.id).toArray();
    await db.outbox.update(existe(item).seq as number, { tentativas: 1 });
    await salvarRegistro(db, {
      visitaId: v.id,
      ocorrenciaId: medicao.ocorrenciaId,
      ...vazio,
      resultado: "OK",
      valorMedido: 221.5,
    });
    const fila = await db.outbox.where("alvoId").equals(r.id).sortBy("seq");
    expect(fila.map((i) => (i.dados as { valorMedido: number }).valorMedido)).toEqual([220, 221.5]);
  });

  it("recusa o que o banco nunca aceita: corretiva sem OK e valor em verificação", async () => {
    await iniciarVisita(db, v.id);
    await expect(
      salvarRegistro(db, {
        visitaId: v.id,
        ocorrenciaId: verificacao.ocorrenciaId,
        ...vazio,
        resultado: "NOK",
        requerCorretiva: true,
      }),
    ).rejects.toThrow(new ErroNoAparelho("CORRETIVA_SEM_OK"));
    await expect(
      salvarRegistro(db, {
        visitaId: v.id,
        ocorrenciaId: verificacao.ocorrenciaId,
        ...vazio,
        resultado: "OK",
        valorMedido: 3,
      }),
    ).rejects.toThrow(new ErroNoAparelho("VALOR_EM_VERIFICACAO"));
  });

  it("aceita rascunho incompleto (RN-084): OK em medição sem valor", async () => {
    await iniciarVisita(db, v.id);
    const r = await salvarRegistro(db, {
      visitaId: v.id,
      ocorrenciaId: medicao.ocorrenciaId,
      ...vazio,
      resultado: "OK",
    });
    expect(await db.records.get(r.id)).toMatchObject({ resultado: "OK", valorMedido: null });
  });
});

describe("salvarObservacao (RF-21.5; 03 §2.8)", () => {
  const eq = existe(v.equipamentos[0]).id;

  it("cria uma por equipamento e junta alterações", async () => {
    await iniciarVisita(db, v.id);
    await salvarObservacao(db, { visitaId: v.id, equipamentoId: eq, observacao: "Ruído" });
    await salvarObservacao(db, { visitaId: v.id, equipamentoId: eq, observacao: "Ruído alto" });
    expect(await db.notes.count()).toBe(1);
    const itens = (await db.outbox.toArray()).filter(
      (i) => i.operacao === "visit_equipment_note.upsert",
    );
    expect(itens).toHaveLength(1);
    expect(existe(itens[0]).dados).toMatchObject({ equipamentoId: eq, observacao: "Ruído alto" });
  });

  it("esvaziar a que nunca foi enviada tira a linha e o envio", async () => {
    await iniciarVisita(db, v.id);
    await salvarObservacao(db, { visitaId: v.id, equipamentoId: eq, observacao: "Ruído" });
    await salvarObservacao(db, { visitaId: v.id, equipamentoId: eq, observacao: "  " });
    expect(await db.notes.count()).toBe(0);
    expect((await db.outbox.toArray()).map((i) => i.operacao)).toEqual(["visit.start"]);
  });

  it("a já enviada não pode ficar vazia", async () => {
    await iniciarVisita(db, v.id);
    await salvarObservacao(db, { visitaId: v.id, equipamentoId: eq, observacao: "Ruído" });
    const [nota] = await db.notes.toArray();
    await db.notes.update(existe(nota).id, { rowVersion: 1 });
    await expect(
      salvarObservacao(db, { visitaId: v.id, equipamentoId: eq, observacao: "" }),
    ).rejects.toThrow(new ErroNoAparelho("OBSERVACAO_VAZIA"));
  });
});
