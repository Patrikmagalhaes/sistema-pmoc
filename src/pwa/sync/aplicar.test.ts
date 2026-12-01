import { beforeEach, describe, expect, it } from "vitest";
import { agenda, bancoDeTeste, existe, visitaDoServidor } from "../../../tests/fixtures/pwa";
import { iniciarVisita, salvarRegistro } from "../acoes";
import { type BancoLocal, lerMeta } from "../db";
import { aplicarAgenda } from "./aplicar";

let db: BancoLocal;
const agora = new Date("2026-12-01T10:00:00Z");

beforeEach(async () => {
  db = await bancoDeTeste();
});

describe("aplicarAgenda (05 §6.4)", () => {
  it("guarda visitas, registros, observações, fotos, cursor e termo", async () => {
    const v = visitaDoServidor(1, { estado: "EM_ANDAMENTO" });
    const a = existe(v.atividades[0]);
    v.registros = [
      {
        id: "50000000-0000-4000-8000-000000000001",
        ocorrenciaId: a.ocorrenciaId,
        resultado: "OK",
        valorMedido: null,
        requerCorretiva: false,
        observacao: null,
        rowVersion: 3,
      },
    ];
    v.observacoes = [
      {
        id: "60000000-0000-4000-8000-000000000001",
        equipamentoId: a.equipamentoId,
        observacao: "x",
        rowVersion: 1,
      },
    ];
    v.fotos = [
      {
        id: "70000000-0000-4000-8000-000000000001",
        equipamentoId: a.equipamentoId,
        ocorrenciaId: null,
        legenda: null,
      },
    ];
    const r = await aplicarAgenda(db, agenda([v]), agora);
    expect(r).toEqual({ faltando: [], removidas: [] });
    expect(await db.visits.get(v.id)).toMatchObject({
      estado: "EM_ANDAMENTO",
      baixadaEm: agora.toISOString(),
    });
    expect(await db.records.toArray()).toEqual([
      expect.objectContaining({
        ocorrenciaId: a.ocorrenciaId,
        equipamentoId: a.equipamentoId,
        rowVersion: 3,
      }),
    ]);
    expect(await db.notes.count()).toBe(1);
    expect(await db.photos.get(existe(v.fotos[0]).id)).toMatchObject({
      envio: "ENVIADA",
      miniatura: null,
    });
    expect(await lerMeta(db, "cursor")).toBe("2026-12-01T10:00:00.000Z");
    expect(await lerMeta(db, "termo")).toEqual({ versao: 1, texto: "Termo de teste." });
  });

  it("registro com envio pendente prevalece; o resto passa a ser o do servidor (CF-02, CF-09)", async () => {
    const v = visitaDoServidor(1, { estado: "EM_ANDAMENTO" });
    const a = existe(v.atividades[0]);
    const b = existe(v.atividades[1]);
    await aplicarAgenda(db, agenda([v]), agora);
    const pendente = await salvarRegistro(db, {
      visitaId: v.id,
      ocorrenciaId: a.ocorrenciaId,
      resultado: "OK",
      valorMedido: null,
      requerCorretiva: false,
      observacao: null,
    });
    // Registro enviado antes (sem pendência) com id do aparelho diferente do servidor.
    await db.records.put({
      id: "50000000-0000-4000-8000-0000000000ff",
      visitaId: v.id,
      ocorrenciaId: b.ocorrenciaId,
      equipamentoId: b.equipamentoId,
      resultado: "OK",
      valorMedido: 1,
      requerCorretiva: false,
      observacao: null,
      rowVersion: 1,
    });
    const doServidor = (ocorrenciaId: string, id: string) => ({
      id,
      ocorrenciaId,
      resultado: "NOK" as const,
      valorMedido: null,
      requerCorretiva: false,
      observacao: "Lançado pelo escritório",
      rowVersion: 5,
    });
    const v2 = {
      ...v,
      registros: [
        doServidor(a.ocorrenciaId, "50000000-0000-4000-8000-000000000010"),
        doServidor(b.ocorrenciaId, "50000000-0000-4000-8000-000000000011"),
      ],
    };
    await aplicarAgenda(db, agenda([v2]), agora);
    const registros = await db.records.where("visitaId").equals(v.id).toArray();
    expect(registros).toHaveLength(2);
    expect(registros.find((r) => r.ocorrenciaId === a.ocorrenciaId)).toMatchObject({
      id: pendente.id,
      resultado: "OK",
    });
    expect(registros.find((r) => r.ocorrenciaId === b.ocorrenciaId)).toMatchObject({
      id: "50000000-0000-4000-8000-000000000011",
      resultado: "NOK",
      rowVersion: 5,
    });
  });

  it("visita fora da janela sai só sem nada pendente (PW-08; E-11.2)", async () => {
    const v1 = visitaDoServidor(1);
    const v2 = visitaDoServidor(2);
    const v3 = visitaDoServidor(3);
    await aplicarAgenda(db, agenda([v1, v2, v3]), agora);
    await iniciarVisita(db, v1.id); // pendente: fica
    await iniciarVisita(db, v3.id);
    const inicioV3 = existe((await db.outbox.where("visitaId").equals(v3.id).toArray())[0]);
    await db.outbox.update(inicioV3.seq as number, { estado: "CONFLITO" }); // já guardado no servidor
    const r = await aplicarAgenda(db, agenda([], { ids: [] }), agora);
    expect(r.removidas.sort()).toEqual([v2.id, v3.id].sort());
    expect((await db.visits.toArray()).map((v) => v.id)).toEqual([v1.id]);
    expect(await db.outbox.where("visitaId").equals(v3.id).count()).toBe(0);
  });

  it("'Iniciar' do aparelho vale até o servidor mostrar a visita iniciada", async () => {
    const v = visitaDoServidor(1);
    await aplicarAgenda(db, agenda([v]), agora);
    await iniciarVisita(db, v.id);
    await aplicarAgenda(db, agenda([v]), agora); // servidor ainda não recebeu
    expect((await db.visits.get(v.id))?.iniciadaNoAparelhoEm).not.toBeNull();
    await db.outbox.clear(); // enviado
    await aplicarAgenda(db, agenda([{ ...v, estado: "EM_ANDAMENTO" }]), agora);
    expect(await db.visits.get(v.id)).toMatchObject({
      estado: "EM_ANDAMENTO",
      iniciadaNoAparelhoEm: null,
    });
  });

  it("aponta ids da janela que o aparelho não tem (o pull só traz o que mudou)", async () => {
    const v1 = visitaDoServidor(1);
    const v2 = visitaDoServidor(2);
    const r = await aplicarAgenda(db, agenda([v1], { ids: [v1.id, v2.id] }), agora);
    expect(r.faltando).toEqual([v2.id]);
  });
});
