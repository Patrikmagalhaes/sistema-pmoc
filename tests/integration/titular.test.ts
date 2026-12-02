/**
 * Etapa 10 – TL-140 Pedidos de titular (06 §2.5, LG-20 a LG-24; 03 `data_subject_request`; AF-16) e
 * a exportação dos dados do usuário com reautenticação (SEG-12) e `EXPORT_TITULAR` (06 §3.3.3).
 * Isolamento (decisão B13): CLIENTE e TECNICO não chegam a nenhuma função (permissão `usuario.gerenciar`).
 */
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  type AcessoDeps,
  exportarDadosDoTitular,
  ganchosAuth,
  listarPedidosDeTitular,
  listarUsuariosParaSelecao,
  registrarPedidoDeTitular,
  responderPedidoDeTitular,
} from "../../src/modules/acesso";
import { createAuth } from "../../src/server/auth/config";
import { buildContext, type RequestContext, systemContext } from "../../src/server/context";
import type { Database } from "../../src/server/db";
import { memoryEmailSender } from "../../src/server/email";
import { appDatabase, clientCtx, ensureSeed, SEED, technicianCtx } from "./helpers";

const HOJE = "2026-12-02";
const SENHA = "frase longa do titular";
const ORIGEM = { ip: "198.51.100.9", userAgent: "vitest" };

let db: Database;
let owner: postgres.Sql;
let deps: AcessoDeps;
let adm: RequestContext;

const codigo = (p: Promise<unknown>) =>
  p.then(
    () => "OK",
    (e: { codigo?: string }) => e.codigo ?? String(e),
  );

beforeAll(async () => {
  db = appDatabase(3);
  owner = postgres(inject("dbOwnerUrl"), { max: 1, onnotice: () => {} });
  await ensureSeed(db);
  const email = memoryEmailSender();
  const auth = createAuth({
    db,
    secret: "teste-teste-teste-teste-teste-teste-0123",
    baseURL: "http://localhost:3000",
    email,
    ganchos: ganchosAuth(db, email),
    checarSenhaVazada: false,
    limitarTentativas: false,
    ipHeaders: ["x-real-ip"],
  });
  deps = { db, auth, email, baseURL: "http://localhost:3000" };
  // ADM com senha (a exportação confere a senha de quem exporta).
  const c = await auth.$context;
  const u = await c.internalAdapter.createUser(
    { email: "lgpd.adm@empresa.test", name: "Lia LGPD", emailVerified: true, role: "ADM" },
    { method: "admin" },
  );
  await c.internalAdapter.linkAccount({
    userId: u.id,
    providerId: "credential",
    accountId: u.id,
    password: await c.password.hash(SENHA),
  });
  const id = await db.withTransaction(systemContext(randomUUID()), async (tx) => {
    const r = await tx.execute(sql`INSERT INTO app_user (name, email, auth_user_id, role)
      VALUES ('Lia LGPD', 'lgpd.adm@empresa.test', ${u.id}, 'ADM') RETURNING id`);
    return (r[0] as { id: string }).id;
  });
  adm = buildContext({ userId: id, role: "ADM", requestId: randomUUID(), source: "WEB_ADM" });
});

afterAll(async () => {
  await owner.end();
  await db.close();
});

const novo = (o: Partial<Parameters<typeof registrarPedidoDeTitular>[1]> = {}) => ({
  nome: "Tito Titular",
  email: "tito@exemplo.test",
  tipo: "CONFIRMACAO_ACESSO",
  recebidoEm: "2026-11-30",
  ...o,
});

describe("TL-140: registrar, listar e responder", () => {
  it("registra em ABERTO com prazo de 15 dias (LG-20) e lista abertos primeiro pelo prazo", async () => {
    const a = await registrarPedidoDeTitular(adm, novo(), HOJE, deps);
    const b = await registrarPedidoDeTitular(
      adm,
      novo({ recebidoEm: "2026-11-20", usuarioId: SEED.technicianUserId, tipo: "PORTABILIDADE" }),
      HOJE,
      deps,
    );
    const [linha] = (await owner`SELECT status, to_char(due_on, 'YYYY-MM-DD') AS due
      FROM data_subject_request WHERE id = ${a}`) as unknown as { status: string; due: string }[];
    expect(linha).toEqual({ status: "ABERTO", due: "2026-12-15" });
    const r = await listarPedidosDeTitular(adm, {}, deps);
    const ids = r.linhas.map((l) => l.id);
    expect(ids.indexOf(b)).toBeLessThan(ids.indexOf(a)); // prazo 05/12 antes de 15/12
    expect(r.linhas.find((l) => l.id === b)?.usuarioNome).toBeTruthy();
  });

  it("valida campos (nome, e-mail, tipo, data não futura) e usuário inexistente", async () => {
    const e = await registrarPedidoDeTitular(
      adm,
      novo({ nome: " ", email: "x@", tipo: "OUTRO", recebidoEm: "2026-12-03" }),
      HOJE,
      deps,
    ).catch((x: { codigo: string; campos: Record<string, string> }) => x);
    expect(e).toMatchObject({ codigo: "DADOS_INVALIDOS" });
    expect(Object.keys((e as { campos: object }).campos).sort()).toEqual([
      "email",
      "nome",
      "recebidoEm",
      "tipo",
    ]);
    expect(
      await codigo(registrarPedidoDeTitular(adm, novo({ usuarioId: randomUUID() }), HOJE, deps)),
    ).toBe("NAO_ENCONTRADO");
  });

  it("concluir exige resposta, grava answered_on = hoje; versão antiga ou já respondido = conflito", async () => {
    const id = await registrarPedidoDeTitular(adm, novo({ tipo: "CORRECAO" }), HOJE, deps);
    const entrada = { id, rowVersion: 1, desfecho: "CONCLUIDO" as const, resposta: "  " };
    expect(await codigo(responderPedidoDeTitular(adm, entrada, HOJE, deps))).toBe(
      "DADOS_INVALIDOS",
    );
    await responderPedidoDeTitular(
      adm,
      { ...entrada, resposta: "Telefone corrigido." },
      HOJE,
      deps,
    );
    const [p] = (await owner`SELECT status, to_char(answered_on, 'YYYY-MM-DD') AS em,
      response_summary AS r FROM data_subject_request WHERE id = ${id}`) as unknown as {
      status: string;
      em: string;
      r: string;
    }[];
    expect(p).toEqual({ status: "CONCLUIDO", em: HOJE, r: "Telefone corrigido." });
    expect(
      await codigo(
        responderPedidoDeTitular(
          adm,
          { ...entrada, rowVersion: 2, desfecho: "RECUSADO", resposta: "x" },
          HOJE,
          deps,
        ),
      ),
    ).toBe("ALTERADO_POR_OUTRO");
  });
});

describe("TL-140: exportar dados do usuário (LG-20; SEG-12)", () => {
  it("sem usuário do sistema no pedido não exporta", async () => {
    const id = await registrarPedidoDeTitular(adm, novo(), HOJE, deps);
    expect(
      await codigo(exportarDadosDoTitular(adm, { pedidoId: id, senha: SENHA }, ORIGEM, deps)),
    ).toBe("SEM_USUARIO_DO_SISTEMA");
  });

  it("senha errada recusa e não grava EXPORT_TITULAR; senha certa exporta e grava o evento", async () => {
    const id = await registrarPedidoDeTitular(
      adm,
      novo({ usuarioId: SEED.technicianUserId }),
      HOJE,
      deps,
    );
    const contar = async () =>
      (
        (await owner`SELECT count(*)::int AS n FROM security_event WHERE event_type = 'EXPORT_TITULAR'
          AND user_id = ${adm.userId} AND entity_id = ${SEED.technicianUserId}`) as unknown as {
          n: number;
        }[]
      )[0]?.n;
    expect(
      await codigo(exportarDadosDoTitular(adm, { pedidoId: id, senha: "errada" }, ORIGEM, deps)),
    ).toBe("SENHA_INCORRETA");
    expect(await contar()).toBe(0);

    const e = await exportarDadosDoTitular(adm, { pedidoId: id, senha: SENHA }, ORIGEM, deps);
    expect(await contar()).toBe(1);
    expect(e.pedido).toMatchObject({ id, tipo: "CONFIRMACAO_ACESSO", recebidoEm: "2026-11-30" });
    expect(e.dados.cadastro).toMatchObject({ perfil: "TECNICO", situacao: "ATIVO" });
    for (const k of ["sessoes", "eventos", "assinaturas", "visitas", "autoria"] as const) {
      expect(Array.isArray(e.dados[k])).toBe(true);
    }
    // Nada de senha, token ou segredo na exportação (LG-30).
    expect(JSON.stringify(e)).not.toMatch(/password|token|secret|\$scrypt|backup_codes/i);
  });
});

describe("isolamento (B13): só o ADM chega ao TL-140", () => {
  it("CLIENTE e TECNICO recebem SEM_PERMISSAO em todas as funções", async () => {
    const [id] = (await owner`SELECT id FROM data_subject_request LIMIT 1`) as unknown as {
      id: string;
    }[];
    for (const ctx of [clientCtx("A"), technicianCtx()]) {
      expect(await codigo(listarPedidosDeTitular(ctx, {}, deps))).toBe("SEM_PERMISSAO");
      expect(await codigo(listarUsuariosParaSelecao(ctx, deps))).toBe("SEM_PERMISSAO");
      expect(await codigo(registrarPedidoDeTitular(ctx, novo(), HOJE, deps))).toBe("SEM_PERMISSAO");
      expect(
        await codigo(
          responderPedidoDeTitular(
            ctx,
            { id: id?.id as string, rowVersion: 1, desfecho: "RECUSADO", resposta: "x" },
            HOJE,
            deps,
          ),
        ),
      ).toBe("SEM_PERMISSAO");
      expect(
        await codigo(
          exportarDadosDoTitular(ctx, { pedidoId: id?.id as string, senha: SENHA }, ORIGEM, deps),
        ),
      ).toBe("SEM_PERMISSAO");
    }
  });
});
