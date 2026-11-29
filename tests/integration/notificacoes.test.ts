/**
 * Etapa 5 – central de notificações (RF-19; FL-19; TL-010). RN-107; RN-162 (a de outro usuário é como
 * se não existisse); DFT-13 (marcar todas); E-19.2 (nenhum canal externo: só a tabela).
 * Usuários próprios deste arquivo, para as contagens não dependerem de outros testes.
 */
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  abrirNotificacao,
  contarNaoLidas,
  listarNotificacoes,
  marcarTodasComoLidas,
} from "../../src/modules/notificacoes";
import { buildContext } from "../../src/server/context";
import { appDatabase, ensureSeed, SEED, sysCtx } from "./helpers";

const db = appDatabase();
const deps = { db };
let owner: postgres.Sql;
const REQ = "00000000-0000-4000-8000-0000000000e9";

const u = {
  adm: randomUUID(),
  tecnico: randomUUID(),
  clienteA: randomUUID(),
  clienteB: randomUUID(),
};
const ctx = {
  adm: () => buildContext({ userId: u.adm, role: "ADM", requestId: REQ, source: "WEB_ADM" }),
  tecnico: () =>
    buildContext({ userId: u.tecnico, role: "TECNICO", requestId: REQ, source: "PWA_TECNICO" }),
  clienteA: () =>
    buildContext({
      userId: u.clienteA,
      role: "CLIENTE",
      clientId: SEED.clientAId,
      requestId: REQ,
      source: "PORTAL_CLIENTE",
    }),
  clienteB: () =>
    buildContext({
      userId: u.clienteB,
      role: "CLIENTE",
      clientId: SEED.clientBId,
      requestId: REQ,
      source: "PORTAL_CLIENTE",
    }),
};

const VISITA = "00000000-0000-4000-8000-0000000000f7";
const PMOC = "00000000-0000-4000-8000-0000000000f8";
/** id de cada notificação criada, por destinatário. */
const n: Record<string, string[]> = { adm: [], tecnico: [], clienteA: [], clienteB: [] };

async function notificar(
  para: keyof typeof u,
  evento: string,
  entidade: string | null,
  entidadeId: string | null,
) {
  const [r] = (await owner.begin(async (tx) => {
    await tx`SELECT set_config('app.source', 'SISTEMA', true)`;
    return tx`INSERT INTO notification (recipient_user_id, event_type, title, body, entity_type,
        entity_id) VALUES (${u[para]}, ${evento}, 'Título', 'Texto', ${entidade}, ${entidadeId})
      RETURNING id`;
  })) as unknown as { id: string }[];
  n[para]?.push(r?.id as string);
}

const situacao = async (id: string) =>
  (
    (await owner`SELECT status, read_at FROM notification WHERE id = ${id}`)[0] as {
      status: string;
      read_at: Date | null;
    }
  ).status;

beforeAll(async () => {
  await ensureSeed(db);
  owner = postgres(inject("dbOwnerUrl"), { max: 1, onnotice: () => {} });
  await owner.begin(async (tx) => {
    await tx`SELECT set_config('app.source', 'SISTEMA', true)`;
    for (const [k, id] of Object.entries(u)) {
      const papel = k === "adm" ? "ADM" : k === "tecnico" ? "TECNICO" : "CLIENTE";
      const cliente = k === "clienteA" ? SEED.clientAId : k === "clienteB" ? SEED.clientBId : null;
      await tx`INSERT INTO auth_user (id, name, email) VALUES (${`auth-${id}`}, ${k}, ${`${id}@n.test`})`;
      await tx`INSERT INTO app_user (id, name, email, auth_user_id, role, client_id)
        VALUES (${id}, ${k}, ${`${id}@n.test`}, ${`auth-${id}`}, ${papel}, ${cliente})`;
    }
  });
  await notificar("adm", "OCORRENCIAS_PENDENTES", "site", SEED.siteAId);
  await notificar("adm", "JOB_FALHOU", null, null);
  await notificar("tecnico", "VISITA_AGENDADA", "visit", VISITA);
  await notificar("clienteA", "PMOC_AGUARDANDO_ASSINATURA", "pmoc", PMOC);
  await notificar("clienteA", "VISITA_REMARCADA", "visit", VISITA);
  await notificar("clienteB", "VISITA_REMARCADA", "visit", VISITA);
});

afterAll(async () => {
  await owner.end();
  await db.close();
});

describe("TL-010 notificações", () => {
  it("cada usuário vê só as próprias, da mais recente à mais antiga, com o total de não lidas", async () => {
    const a = await listarNotificacoes(ctx.clienteA(), {}, deps);
    expect(a.total).toBe(2);
    expect(a.naoLidas).toBe(2);
    expect(a.linhas.map((x) => x.id)).toEqual([...(n.clienteA ?? [])].reverse());
    expect((await listarNotificacoes(ctx.clienteB(), {}, deps)).total).toBe(1);
    expect((await listarNotificacoes(ctx.tecnico(), {}, deps)).total).toBe(1);
    expect(await contarNaoLidas(ctx.adm(), deps)).toBe(2);
  });

  it("RN-107 e FL-19: abrir marca LIDA e leva à tela do recurso de cada perfil", async () => {
    const [pmoc, visita] = n.clienteA as [string, string];
    expect(await abrirNotificacao(ctx.clienteA(), pmoc, deps)).toEqual({
      destino: `/cliente/pmocs/${PMOC}`,
    });
    expect(await situacao(pmoc)).toBe("LIDA");
    expect(await abrirNotificacao(ctx.clienteA(), visita, deps)).toEqual({
      destino: "/cliente/visitas",
    });
    expect(await abrirNotificacao(ctx.tecnico(), n.tecnico?.[0] as string, deps)).toEqual({
      destino: `/tecnico/visitas/${VISITA}`,
    });
    const [pendencias, falha] = n.adm as [string, string];
    expect(await abrirNotificacao(ctx.adm(), pendencias, deps)).toEqual({ destino: "/adm" });
    expect(await abrirNotificacao(ctx.adm(), falha, deps)).toEqual({ destino: null });
    expect(await contarNaoLidas(ctx.clienteA(), deps)).toBe(0);
  });

  it("abrir de novo não muda a hora da primeira leitura (read_at)", async () => {
    const id = n.clienteA?.[0] as string;
    const antes = (await owner`SELECT read_at FROM notification WHERE id = ${id}`)[0];
    await abrirNotificacao(ctx.clienteA(), id, deps);
    const depois = (await owner`SELECT read_at FROM notification WHERE id = ${id}`)[0];
    expect(depois?.read_at).toEqual(antes?.read_at);
  });

  it("RN-162: a notificação de outro usuário é como se não existisse e continua não lida", async () => {
    const doB = n.clienteB?.[0] as string;
    for (const c of [ctx.clienteA(), ctx.tecnico(), ctx.adm()]) {
      const e = await abrirNotificacao(c, doB, deps).catch((x: unknown) => x);
      expect((e as { codigo?: string }).codigo).toBe("NAO_ENCONTRADO");
    }
    const invalido = await abrirNotificacao(ctx.clienteB(), "x", deps).catch((x: unknown) => x);
    expect((invalido as { codigo?: string }).codigo).toBe("NAO_ENCONTRADO");
    expect(await situacao(doB)).toBe("NAO_LIDA");
  });

  it("DFT-13: marcar todas como lidas só alcança as do próprio usuário; filtro Não lidas", async () => {
    await notificar("clienteB", "VISITA_CANCELADA", "visit", VISITA);
    const soNaoLidas = await listarNotificacoes(ctx.clienteB(), { soNaoLidas: true }, deps);
    expect(soNaoLidas.total).toBe(2);
    expect(await marcarTodasComoLidas(ctx.clienteB(), deps)).toEqual({ marcadas: 2 });
    expect(await contarNaoLidas(ctx.clienteB(), deps)).toBe(0);
    expect(await marcarTodasComoLidas(ctx.clienteB(), deps)).toEqual({ marcadas: 0 });
    expect((await listarNotificacoes(ctx.clienteB(), { soNaoLidas: true }, deps)).total).toBe(0);
  });

  it("o SISTEMA não tem caixa de notificações", async () => {
    const e = await contarNaoLidas(sysCtx(), deps).catch((x: unknown) => x);
    expect((e as { codigo?: string }).codigo).toBe("SEM_PERMISSAO");
  });
});
