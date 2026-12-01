import { beforeEach, describe, expect, it } from "vitest";
import { bancoDeTeste, existe, visitaDoServidor } from "../../tests/fixtures/pwa";
import {
  adicionarFoto,
  ErroNoAparelho,
  estadoNoAparelho,
  excluirFoto,
  fotosAtivasDoEquipamento,
  iniciarVisita,
  salvarComprovante,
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

describe("adicionarFoto e excluirFoto (RF-21.5; RN-185; E-11.11)", () => {
  const eq = existe(v.equipamentos[0]).id;
  const jpeg = (bytes = 3) => new Blob(["x".repeat(bytes)], { type: "image/jpeg" });
  const nova = (o: Partial<Parameters<typeof adicionarFoto>[1]> = {}) => ({
    visitaId: v.id,
    equipamentoId: eq,
    ocorrenciaId: null,
    legenda: null,
    capturadaEm: "2026-12-01T08:10:00.000Z",
    arquivo: jpeg(),
    miniatura: jpeg(1),
    sha256: "a".repeat(64),
    ...o,
  });

  it("grava metadados, arquivo e photo.create na fila", async () => {
    await iniciarVisita(db, v.id);
    const f = await adicionarFoto(
      db,
      nova({ legenda: "  Placa  ", ocorrenciaId: verificacao.ocorrenciaId }),
    );
    expect(await db.photos.get(f.id)).toMatchObject({
      envio: "PENDENTE",
      excluida: false,
      legenda: "Placa",
      tipo: "image/jpeg",
      bytes: 3,
      ocorrenciaId: verificacao.ocorrenciaId,
    });
    expect(await db.photoFiles.get(f.id)).toBeDefined();
    const item = (await db.outbox.toArray()).find((i) => i.operacao === "photo.create");
    expect(item).toMatchObject({
      alvoId: f.id,
      baseRowVersion: null,
      dados: {
        id: f.id,
        equipamentoId: eq,
        ocorrenciaId: verificacao.ocorrenciaId,
        legenda: "Placa",
        capturadaEm: "2026-12-01T08:10:00.000Z",
      },
    });
  });

  it("recusa antes de iniciar, atividade de outro equipamento e o 11º arquivo", async () => {
    await expect(adicionarFoto(db, nova())).rejects.toThrow(new ErroNoAparelho("NAO_INICIADA"));
    await iniciarVisita(db, v.id);
    const deOutro = existe(v.atividades.find((a) => a.equipamentoId !== eq));
    await expect(adicionarFoto(db, nova({ ocorrenciaId: deOutro.ocorrenciaId }))).rejects.toThrow(
      new ErroNoAparelho("VISITA_FORA_DO_APARELHO"),
    );
    for (let i = 0; i < 10; i++) await adicionarFoto(db, nova());
    await expect(adicionarFoto(db, nova())).rejects.toThrow(new ErroNoAparelho("LIMITE"));
    // Excluída não conta no limite.
    const [primeira] = await fotosAtivasDoEquipamento(db, v.id, eq);
    await excluirFoto(db, { visitaId: v.id, fotoId: existe(primeira).id });
    await expect(adicionarFoto(db, nova())).resolves.toBeDefined();
  });

  it("recusa formato que não é imagem aceita", async () => {
    await iniciarVisita(db, v.id);
    await expect(
      adicionarFoto(db, nova({ arquivo: new Blob(["x"], { type: "image/heic" }) })),
    ).rejects.toThrow(new ErroNoAparelho("FORMATO"));
  });

  it("excluir a que nunca foi enviada tira a foto, o arquivo e o envio", async () => {
    await iniciarVisita(db, v.id);
    const f = await adicionarFoto(db, nova());
    await excluirFoto(db, { visitaId: v.id, fotoId: f.id });
    expect(await db.photos.get(f.id)).toBeUndefined();
    expect(await db.photoFiles.get(f.id)).toBeUndefined();
    expect((await db.outbox.toArray()).map((i) => i.operacao)).toEqual(["visit.start"]);
  });

  it("excluir a recusada de vez (ERRO) também tira tudo e destrava a fila da visita", async () => {
    await iniciarVisita(db, v.id);
    const f = await adicionarFoto(db, nova());
    const item = existe((await db.outbox.toArray()).find((i) => i.alvoId === f.id));
    await db.outbox.update(item.seq as number, { estado: "ERRO", tentativas: 1 });
    await excluirFoto(db, { visitaId: v.id, fotoId: f.id });
    expect(await db.outbox.where("alvoId").equals(f.id).count()).toBe(0);
  });

  it("excluir a já enviada (ou em envio) marca e põe photo.delete depois do photo.create", async () => {
    await iniciarVisita(db, v.id);
    const f = await adicionarFoto(db, nova());
    const item = existe((await db.outbox.toArray()).find((i) => i.alvoId === f.id));
    await db.outbox.update(item.seq as number, { tentativas: 1 }); // URL de envio já pedida
    await excluirFoto(db, { visitaId: v.id, fotoId: f.id });
    await excluirFoto(db, { visitaId: v.id, fotoId: f.id }); // de novo: nada muda
    expect(await db.photos.get(f.id)).toMatchObject({ excluida: true });
    expect(await db.photoFiles.get(f.id)).toBeDefined(); // o photo.create ainda precisa dele
    const fila = await db.outbox.where("alvoId").equals(f.id).sortBy("seq");
    expect(fila.map((i) => i.operacao)).toEqual(["photo.create", "photo.delete"]);
    expect(existe(fila[1]).dados).toEqual({ fotoId: f.id });
  });
});

describe("salvarComprovante (TL-206; RN-189; AF-10)", () => {
  const comprovante = (o: Partial<Parameters<typeof salvarComprovante>[1]> = {}) => ({
    visitaId: v.id,
    responsavel: "  Zelador Fictício  ",
    assinaturaPng: "iVBORw0KGgo=",
    conteudo: { visitaId: v.id } as Parameters<typeof salvarComprovante>[1]["conteudo"],
    sha256: "c".repeat(64),
    termoVersao: 1,
    ...o,
  });

  async function tudoRegistrado() {
    await iniciarVisita(db, v.id);
    for (const a of v.atividades) {
      await salvarRegistro(db, {
        visitaId: v.id,
        ocorrenciaId: a.ocorrenciaId,
        ...vazio,
        resultado: "OK",
        valorMedido: a.natureza === "MEDICAO" ? 220 : null,
      });
    }
  }

  it("só com zero faltantes (TL-204)", async () => {
    await iniciarVisita(db, v.id);
    await expect(salvarComprovante(db, comprovante())).rejects.toThrow(
      new ErroNoAparelho("FALTAM_ITENS"),
    );
  });

  it("grava, põe na fila e refazer substitui o ainda não enviado (mesmo id)", async () => {
    await tudoRegistrado();
    const c1 = await salvarComprovante(db, comprovante(), new Date("2026-12-01T12:00:00Z"));
    expect(c1).toMatchObject({ estado: "PENDENTE", responsavel: "Zelador Fictício" });
    const c2 = await salvarComprovante(db, comprovante({ responsavel: "Síndica Fictícia" }));
    expect(c2.id).toBe(c1.id);
    expect(await db.receipts.count()).toBe(1);
    const itens = (await db.outbox.toArray()).filter((i) => i.operacao === "visit_receipt.create");
    expect(itens).toHaveLength(1);
    expect(existe(itens[0]).dados).toMatchObject({
      responsavel: "Síndica Fictícia",
      sha256: "c".repeat(64),
      termoVersao: 1,
    });
  });

  it("não refaz o que já está em envio nem o enviado; recusa nome curto", async () => {
    await tudoRegistrado();
    await expect(salvarComprovante(db, comprovante({ responsavel: "Zé" }))).rejects.toThrow(
      new ErroNoAparelho("COMPROVANTE_INCOMPLETO"),
    );
    const c = await salvarComprovante(db, comprovante());
    const [item] = await db.outbox.where("alvoId").equals(c.id).toArray();
    await db.outbox.update(existe(item).seq as number, { estado: "ENVIANDO", tentativas: 1 });
    await expect(salvarComprovante(db, comprovante())).rejects.toThrow(
      new ErroNoAparelho("COMPROVANTE_EM_ENVIO"),
    );
    await db.outbox.clear();
    await db.receipts.update(c.id, { estado: "ENVIADO" });
    await expect(salvarComprovante(db, comprovante())).rejects.toThrow(
      new ErroNoAparelho("COMPROVANTE_ENVIADO"),
    );
  });

  it("depois de recusado pelo servidor (INVALIDO), coleta de novo", async () => {
    await tudoRegistrado();
    const c = await salvarComprovante(db, comprovante());
    await db.outbox.where("alvoId").equals(c.id).delete();
    await db.receipts.update(c.id, { estado: "INVALIDO" });
    expect(await salvarComprovante(db, comprovante())).toMatchObject({ estado: "PENDENTE" });
  });
});
