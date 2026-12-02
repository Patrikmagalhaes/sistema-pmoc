import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type ApiFalsa,
  agenda,
  apiFalsa,
  bancoDeTeste,
  existe,
  visitaDoServidor,
} from "../../../tests/fixtures/pwa";
import { iniciarVisita, salvarRegistro } from "../acoes";
import { type BancoLocal, type ItemDaFila, lerMeta } from "../db";
import { ErroDaApi } from "./api";
import { aplicarAgenda } from "./aplicar";
import { enfileirar } from "./fila";
import { criarSincronizador, type Sincronizador } from "./motor";

let db: BancoLocal;
let api: ApiFalsa;
let s: Sincronizador;
const agora = new Date("2026-12-01T10:00:00Z");
const v1 = visitaDoServidor(1);
const v2 = visitaDoServidor(2);
const vazio = { resultado: null, valorMedido: null, requerCorretiva: false, observacao: null };

beforeEach(async () => {
  db = await bancoDeTeste();
  api = apiFalsa({ agenda: agenda([v1, v2]) });
  s = criarSincronizador({ db, api: api as never, agora: () => agora, travar: (fn) => fn() });
  await aplicarAgenda(db, agenda([v1, v2]), agora);
});

const operacoesEnviadas = () =>
  api.enviar.mock.calls.map((c) => c[0].operacoes.map((o) => (o as { operacao: string }).operacao));

async function registrar(visita = v1, i = 0, resultado: "OK" | "NOK" = "OK") {
  return salvarRegistro(db, {
    visitaId: visita.id,
    ocorrenciaId: existe(visita.atividades[i]).ocorrenciaId,
    ...vazio,
    resultado,
    observacao: resultado === "NOK" ? "motivo" : null,
  });
}

describe("rodada completa (05 §6.4)", () => {
  it("envia em ordem, tira da fila o confirmado, baixa e renova a permissão offline", async () => {
    await iniciarVisita(db, v1.id);
    const r = await registrar();
    // Visita voltando do servidor sem o registro: a confirmação do push já gravou o `rowVersion`.
    let rowVersionAntesDoPull: number | null | undefined;
    api.baixar.mockImplementationOnce(async () => {
      rowVersionAntesDoPull = (await db.records.get(r.id))?.rowVersion;
      return agenda([{ ...v1, estado: "EM_ANDAMENTO" }, v2]);
    });
    await s.sincronizar();
    expect(rowVersionAntesDoPull).toBe(2);
    expect(operacoesEnviadas()).toEqual([["visit.start", "occurrence_record.upsert"]]);
    expect(existe(api.enviar.mock.calls[0])[0]).toMatchObject({
      pendentes: 2,
      maisAntigaEm: expect.any(String),
    });
    expect(await db.outbox.count()).toBe(0);
    expect(api.baixar).toHaveBeenCalledWith({ cursor: "2026-12-01T10:00:00.000Z", maisDias: 0 });
    expect(await lerMeta(db, "ultimaSincronizacao")).toBe(agora.toISOString());
    expect(await lerMeta(db, "permissaoOfflineAte")).toBe("2026-12-08T10:00:00.000Z");
    expect(s.estado()).toMatchObject({ emAndamento: false, falha: null });
  });

  it("sem cursor, pede o bootstrap; com id faltando depois do pull, pede o bootstrap também", async () => {
    await db.meta.delete("cursor");
    await s.sincronizar();
    expect(existe(api.baixar.mock.calls[0])[0].cursor).toBeNull();

    const v3 = visitaDoServidor(3);
    api.baixar.mockResolvedValueOnce(agenda([], { ids: [v1.id, v2.id, v3.id] }));
    api.baixar.mockResolvedValueOnce(agenda([v1, v2, v3]));
    await s.sincronizar();
    expect(api.baixar.mock.calls.slice(1).map((c) => c[0].cursor)).toEqual([
      "2026-12-01T10:00:00.000Z",
      null,
    ]);
    expect(await db.visits.get(v3.id)).toBeDefined();
  });

  it("'Baixar mais 7 dias' amplia a janela e baixa tudo (TL-207)", async () => {
    await s.baixarMaisDias();
    expect(api.baixar).toHaveBeenLastCalledWith({ cursor: null, maisDias: 7 });
    expect(await lerMeta(db, "maisDias")).toBe(7);
  });

  it("chamadas durante uma rodada não rodam em paralelo; repetem uma vez ao terminar", async () => {
    await Promise.all([s.sincronizar(), s.sincronizar(), s.sincronizar()]);
    expect(api.baixar).toHaveBeenCalledTimes(2);
  });
});

describe("respostas por operação (02 §11.2; TL-207)", () => {
  it("conflito fica guardado e deixa de contar como pendente", async () => {
    await iniciarVisita(db, v1.id);
    api.enviar.mockImplementationOnce(async (corpo) => ({
      resultados: corpo.operacoes.map((o) => ({
        chave: (o as { chave: string }).chave,
        status: "conflito" as const,
        motivo: "VISITA_CANCELADA" as const,
        mensagem: "Esta visita foi cancelada pelo escritório.",
        duplicada: false,
      })),
    }));
    api.baixar.mockResolvedValueOnce(agenda([v1, v2])); // ainda na janela
    await s.sincronizar();
    const [item] = await db.outbox.toArray();
    expect(item).toMatchObject({
      estado: "CONFLITO",
      codigo: "VISITA_CANCELADA",
      mensagem: "Esta visita foi cancelada pelo escritório.",
    });
  });

  it("erro definitivo para a fila daquela visita; as outras continuam (05 §6.4)", async () => {
    await iniciarVisita(db, v1.id);
    await iniciarVisita(db, v2.id);
    await registrar(v1);
    await registrar(v2);
    api.enviar.mockImplementationOnce(async (corpo) => ({
      resultados: corpo.operacoes.map((o) => {
        const op = o as { chave: string; visitaId: string; operacao: string };
        if (op.visitaId === v1.id && op.operacao === "visit.start") {
          return {
            chave: op.chave,
            status: "erro" as const,
            codigo: "NAO_ENCONTRADA" as const,
            mensagem: "Esta visita não está mais com você.",
          };
        }
        if (op.visitaId === v1.id) return { chave: op.chave, status: "adiada" as const };
        return {
          chave: op.chave,
          status: "ok" as const,
          rowVersion: 2,
          revisao: null,
          duplicada: false,
        };
      }),
    }));
    api.baixar.mockImplementation(async () => agenda([v1, { ...v2, estado: "EM_ANDAMENTO" }]));
    await s.sincronizar();
    const fila = await db.outbox.orderBy("seq").toArray();
    expect(fila.map((i) => [i.visitaId, i.operacao, i.estado])).toEqual([
      [v1.id, "visit.start", "ERRO"],
      [v1.id, "occurrence_record.upsert", "PENDENTE"],
    ]);

    // Próxima rodada: nada da v1 vai (parada pelo erro).
    await registrar(v2, 1, "NOK");
    await s.sincronizar();
    expect(operacoesEnviadas()[1]).toEqual(["occurrence_record.upsert"]);
    expect((existe(api.enviar.mock.calls[1])[0].operacoes[0] as ItemDaFila).visitaId).toBe(v2.id);
  });
});

describe("falhas da rodada (05 §6.4, §6.8)", () => {
  it("rede: nada se perde, tentativa conta, espera crescente; a alteração seguinte vai num item novo", async () => {
    await iniciarVisita(db, v1.id);
    await registrar();
    api.enviar.mockRejectedValueOnce(new ErroDaApi({ tipo: "REDE" }));
    await s.sincronizar();
    expect(s.estado()).toMatchObject({ falha: "REDE", falhasSeguidas: 1 });
    expect(s.estado().proximaTentativaEm).toBe(agora.getTime() + 5_000);
    const fila = await db.outbox.toArray();
    expect(fila.map((i) => [i.estado, i.tentativas])).toEqual([
      ["PENDENTE", 1],
      ["PENDENTE", 1],
    ]);
    await registrar(v1, 0, "NOK");
    expect(await db.outbox.count()).toBe(3);

    api.enviar.mockRejectedValueOnce(new ErroDaApi({ tipo: "SERVIDOR", status: 503 }));
    await s.sincronizar();
    expect(s.estado().proximaTentativaEm).toBe(agora.getTime() + 10_000);

    // As mesmas chaves e corpos são reenviados (idempotência, PW-02).
    const chaves = (await db.outbox.toArray()).map((i) => i.chave);
    await s.sincronizar();
    const enviadas = existe(api.enviar.mock.calls[2])[0].operacoes.map(
      (o) => (o as { chave: string }).chave,
    );
    expect(enviadas).toEqual(chaves);
    expect(await db.outbox.count()).toBe(0);
    expect(s.estado()).toMatchObject({ falha: null, falhasSeguidas: 0, proximaTentativaEm: null });
  });

  it("OBS-23: falha relatada só com o código; sessão expirada e rede offline não vão (OBS-22)", async () => {
    const relatar = vi.fn();
    let online = true;
    s = criarSincronizador({
      db,
      api: api as never,
      agora: () => agora,
      travar: (fn) => fn(),
      relatar,
      online: () => online,
    });
    await iniciarVisita(db, v1.id);
    api.enviar.mockRejectedValueOnce(new ErroDaApi({ tipo: "SERVIDOR", status: 503 }));
    await s.sincronizar();
    api.enviar.mockRejectedValueOnce(new ErroDaApi({ tipo: "SESSAO_EXPIRADA" }));
    await s.sincronizar();
    online = false;
    api.enviar.mockRejectedValueOnce(new ErroDaApi({ tipo: "REDE" }));
    await s.sincronizar();
    expect(relatar.mock.calls).toEqual([["SYNC-503", "SERVIDOR"]]);
  });

  it("sessão expirada: fila guardada, sem nova tentativa automática (05 §6.8)", async () => {
    await iniciarVisita(db, v1.id);
    api.enviar.mockRejectedValueOnce(new ErroDaApi({ tipo: "SESSAO_EXPIRADA" }));
    await s.sincronizar();
    expect(s.estado()).toMatchObject({ falha: "SESSAO_EXPIRADA", proximaTentativaEm: null });
    expect(await db.outbox.count()).toBe(1);
  });

  it("item que ficou 'enviando' (app fechado no meio) volta para a fila", async () => {
    await iniciarVisita(db, v1.id);
    const i = existe((await db.outbox.toArray())[0]);
    await db.outbox.update(i.seq as number, { estado: "ENVIANDO", tentativas: 1 });
    await s.sincronizar();
    expect(await db.outbox.count()).toBe(0);
  });
});

describe("fotos e comprovante (05 §6.4)", () => {
  async function fotoNaFila(id = "70000000-0000-4000-8000-000000000001") {
    const visita = existe(await db.visits.get(v1.id));
    await db.transaction("rw", db.photos, db.photoFiles, db.outbox, async () => {
      await db.photos.put({
        id,
        visitaId: v1.id,
        equipamentoId: existe(v1.equipamentos[0]).id,
        ocorrenciaId: null,
        legenda: "Filtro",
        capturadaEm: agora.toISOString(),
        envio: "PENDENTE",
        excluida: false,
        tipo: "image/jpeg",
        bytes: 3,
        sha256: "a".repeat(64),
        miniatura: null,
      });
      await db.photoFiles.put({ id, blob: new Blob(["abc"], { type: "image/jpeg" }) });
      await enfileirar(db, {
        visita,
        alvoId: id,
        baseRowVersion: null,
        operacao: {
          operacao: "photo.create",
          dados: {
            id,
            equipamentoId: existe(v1.equipamentos[0]).id,
            ocorrenciaId: null,
            legenda: "Filtro",
            capturadaEm: agora.toISOString(),
          },
        },
        juntar: false,
        agora,
      });
    });
    return id;
  }

  it("foto: URL de envio, PUT e confirmação; o arquivo sai do aparelho ao confirmar (OF-05)", async () => {
    await iniciarVisita(db, v1.id);
    const id = await fotoNaFila();
    await registrar();
    const foto = {
      id,
      equipamentoId: existe(v1.equipamentos[0]).id,
      ocorrenciaId: null,
      legenda: "Filtro",
    };
    api.baixar.mockResolvedValueOnce(
      agenda([{ ...v1, estado: "EM_ANDAMENTO", fotos: [foto] }, v2]),
    );
    await s.sincronizar();
    // A foto separa os lotes, mantendo a ordem `seq`.
    expect(operacoesEnviadas()).toEqual([["visit.start"], ["occurrence_record.upsert"]]);
    expect(api.prepararFoto).toHaveBeenCalledWith({
      visitaId: v1.id,
      fotoId: id,
      equipamentoId: existe(v1.equipamentos[0]).id,
      tipo: "image/jpeg",
      tamanho: 3,
      sha256: "a".repeat(64),
    });
    expect(api.enviarArquivo).toHaveBeenCalledWith("/api/arquivos/envio?t=x", expect.any(Blob));
    expect(existe(api.confirmarFoto.mock.calls[0])[0]).toMatchObject({
      operacao: "photo.create",
      dados: { id, comprovante: "c", legenda: "Filtro" },
    });
    expect(await db.photos.get(id)).toMatchObject({ envio: "ENVIADA" });
    expect(await db.photoFiles.get(id)).toBeUndefined();
    expect(await db.outbox.count()).toBe(0);
  });

  it("foto já confirmada antes (resposta perdida): não envia de novo", async () => {
    await iniciarVisita(db, v1.id);
    await fotoNaFila();
    api.prepararFoto.mockResolvedValueOnce({ jaConfirmada: true } as never);
    await s.sincronizar();
    expect(api.enviarArquivo).not.toHaveBeenCalled();
    expect(api.confirmarFoto).not.toHaveBeenCalled();
    expect(await db.outbox.count()).toBe(0);
  });

  it("foto que não chegou: fica na fila e a visita espera a próxima rodada", async () => {
    await iniciarVisita(db, v1.id);
    const id = await fotoNaFila();
    await registrar();
    api.confirmarFoto.mockResolvedValueOnce({
      chave: "x",
      status: "erro",
      codigo: "FOTO_NAO_RECEBIDA",
      mensagem: "A foto não chegou ao servidor. Ela será enviada de novo.",
    });
    await s.sincronizar();
    expect(operacoesEnviadas()).toEqual([["visit.start"]]);
    expect(await db.photoFiles.get(id)).toBeDefined();
    const fila = await db.outbox.orderBy("seq").toArray();
    expect(fila.map((i) => [i.operacao, i.estado])).toEqual([
      ["photo.create", "PENDENTE"],
      ["occurrence_record.upsert", "PENDENTE"],
    ]);
    await s.sincronizar();
    expect(await db.outbox.count()).toBe(0);
  });

  it("foto recusada (422): erro definitivo com a mensagem do servidor", async () => {
    await iniciarVisita(db, v1.id);
    await fotoNaFila();
    api.prepararFoto.mockRejectedValueOnce(
      new ErroDaApi({
        tipo: "RECUSADA",
        status: 422,
        codigo: "FOTO_RECUSADA",
        mensagem: "Limite de 10 fotos por equipamento.",
      }),
    );
    await s.sincronizar();
    const foto = (await db.outbox.toArray()).find((i) => i.operacao === "photo.create");
    expect(foto).toMatchObject({ estado: "ERRO", mensagem: "Limite de 10 fotos por equipamento." });
  });

  it("comprovante vai em lote próprio; recusado pelo hash fica para coletar de novo (TL-206)", async () => {
    await iniciarVisita(db, v1.id);
    const visita = existe(await db.visits.get(v1.id));
    const id = "80000000-0000-4000-8000-000000000001";
    await db.receipts.put({
      id,
      visitaId: v1.id,
      estado: "PENDENTE",
      responsavel: "Fulano de Tal",
      assinadoEm: agora.toISOString(),
      enviadoEm: null,
    });
    await db.transaction("rw", db.outbox, () =>
      enfileirar(db, {
        visita,
        alvoId: id,
        baseRowVersion: null,
        operacao: {
          operacao: "visit_receipt.create",
          dados: {
            responsavel: "Fulano de Tal",
            assinaturaPng: "iVBORw0KGgo=",
            conteudo: {},
            sha256: "b".repeat(64),
            termoVersao: 1,
            assinadoEm: agora.toISOString(),
          },
        },
        juntar: false,
        agora,
      }),
    );
    await registrar();
    api.enviar.mockImplementation(async (corpo) => ({
      resultados: corpo.operacoes.map((o) => {
        const op = o as { chave: string; operacao: string };
        return op.operacao === "visit_receipt.create"
          ? {
              chave: op.chave,
              status: "erro" as const,
              codigo: "COMPROVANTE_INVALIDO" as const,
              mensagem: "Não foi possível enviar o comprovante. Colete de novo.",
            }
          : {
              chave: op.chave,
              status: "ok" as const,
              rowVersion: 2,
              revisao: null,
              duplicada: false,
            };
      }),
    }));
    await s.sincronizar();
    expect(operacoesEnviadas()).toEqual([
      ["visit.start"],
      ["visit_receipt.create"],
      ["occurrence_record.upsert"],
    ]);
    expect(await db.receipts.get(id)).toMatchObject({ estado: "INVALIDO" });
    expect(await db.outbox.count()).toBe(0);
  });

  it("comprovante aceito: fica só a marca de enviado, sem imagem nem nome (05 §6.9; OF-05)", async () => {
    await iniciarVisita(db, v1.id);
    const visita = existe(await db.visits.get(v1.id));
    const id = "80000000-0000-4000-8000-000000000002";
    await db.receipts.put({
      id,
      visitaId: v1.id,
      estado: "PENDENTE",
      responsavel: "Fulano de Tal",
      assinadoEm: agora.toISOString(),
      enviadoEm: null,
    });
    await db.transaction("rw", db.outbox, () =>
      enfileirar(db, {
        visita,
        alvoId: id,
        baseRowVersion: null,
        operacao: {
          operacao: "visit_receipt.create",
          dados: {
            responsavel: "Fulano de Tal",
            assinaturaPng: "iVBORw0KGgo=",
            conteudo: {},
            sha256: "b".repeat(64),
            termoVersao: 1,
            assinadoEm: agora.toISOString(),
          },
        },
        juntar: false,
        agora,
      }),
    );
    await s.sincronizar();
    expect(await db.receipts.get(id)).toMatchObject({
      estado: "ENVIADO",
      enviadoEm: expect.any(String),
      responsavel: "",
    });
    expect(await db.outbox.count()).toBe(0);
  });
});
