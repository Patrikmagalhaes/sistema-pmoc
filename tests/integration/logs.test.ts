/**
 * 06 LG-34 (GL-20): login (errado e certo), troca de senha, recuperação de senha com token e envio do
 * aparelho (`push`), capturando tudo o que vai para o console e para a saída padrão; falha se a senha,
 * o token, o e-mail ou o conteúdo enviado aparecer no log (LG-30 a LG-33).
 */
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ganchosAuth } from "../../src/modules/acesso";
import { type ExecucaoDeps, enviarOperacoes } from "../../src/modules/execucao";
import { type Auth, createAuth } from "../../src/server/auth/config";
import { buildContext, systemContext } from "../../src/server/context";
import type { Database } from "../../src/server/db";
import { memoryEmailSender } from "../../src/server/email";
import { appDatabase, ensureSeed } from "./helpers";

const BASE = "http://localhost:3000";
const EMAIL = "lg34.tecnico@empresa.test";
const SENHA_1 = "frase-secreta-numero-um-LG34";
const SENHA_2 = "frase-secreta-numero-dois-LG34";
const SENHA_3 = "frase-secreta-numero-tres-LG34";
const MARCADOR = "conteudo-do-registro-que-nao-pode-ir-para-o-log-LG34";

let db: Database;
let auth: Auth;
let tecnicoId: string;
const email = memoryEmailSender();
const log: string[] = [];

function capturar() {
  const guardar = (...a: unknown[]) => {
    log.push(
      a.map((x) => (typeof x === "string" ? x : JSON.stringify(x, Object.keys(x ?? {})))).join(" "),
    );
  };
  for (const m of ["log", "info", "warn", "error", "debug", "trace"] as const) {
    vi.spyOn(console, m).mockImplementation(guardar);
  }
  for (const s of [process.stdout, process.stderr]) {
    vi.spyOn(s, "write").mockImplementation((chunk: unknown) => {
      log.push(String(chunk));
      return true;
    });
  }
}

class Jar {
  cookies = new Map<string, string>();
  absorb(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const kv = c.split(";")[0] ?? "";
      const i = kv.indexOf("=");
      const v = kv.slice(i + 1);
      if (v === "" || /max-age=0/i.test(c)) this.cookies.delete(kv.slice(0, i));
      else this.cookies.set(kv.slice(0, i), v);
    }
  }
  headers(): Headers {
    const h = new Headers({ origin: BASE, "x-real-ip": "198.51.100.34", "user-agent": "vitest" });
    if (this.cookies.size)
      h.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    h.set("content-type", "application/json");
    return h;
  }
}

async function call(path: string, body: unknown, jar = new Jar()) {
  const res = await auth.handler(
    new Request(`${BASE}/api/auth${path}`, {
      method: "POST",
      headers: jar.headers(),
      body: JSON.stringify(body),
    }),
  );
  jar.absorb(res);
  await res.text();
  return res.status;
}

beforeAll(async () => {
  db = appDatabase(3);
  await ensureSeed(db);
  auth = createAuth({
    db,
    secret: "teste-teste-teste-teste-teste-teste-0123",
    baseURL: BASE,
    email,
    ganchos: ganchosAuth(db, email),
    checarSenhaVazada: false,
    limitarTentativas: false,
    ipHeaders: ["x-real-ip"],
  });
  const c = await auth.$context;
  const u = await c.internalAdapter.createUser(
    { email: EMAIL, name: "Téo LG-34", emailVerified: true, role: "TECNICO" },
    { method: "admin" },
  );
  await c.internalAdapter.linkAccount({
    userId: u.id,
    providerId: "credential",
    accountId: u.id,
    password: await c.password.hash(SENHA_1),
  });
  tecnicoId = await db.withTransaction(systemContext(randomUUID()), async (tx) => {
    const r = await tx.execute(sql`INSERT INTO app_user (name, email, auth_user_id, role)
      VALUES ('Téo LG-34', ${EMAIL}, ${u.id}, 'TECNICO') RETURNING id`);
    return (r[0] as { id: string }).id;
  });
  capturar();
});

afterAll(async () => {
  vi.restoreAllMocks();
  await db.close();
});

describe("logs sem senha, token, e-mail nem conteúdo enviado (06 LG-34; GL-20)", () => {
  it("login, troca de senha, recuperação e push não deixam rastro sensível no log", async () => {
    // Login errado e certo.
    expect(await call("/sign-in/email", { email: EMAIL, password: "senha-errada-LG34" })).toBe(401);
    const jar = new Jar();
    expect(await call("/sign-in/email", { email: EMAIL, password: SENHA_1 }, jar)).toBe(200);

    // Troca de senha.
    expect(
      await call(
        "/change-password",
        { currentPassword: SENHA_1, newPassword: SENHA_2, revokeOtherSessions: true },
        jar,
      ),
    ).toBe(200);

    // Recuperação: pedido e redefinição com o token do e-mail.
    expect(
      await call("/request-password-reset", { email: EMAIL, redirectTo: `${BASE}/senha/definir` }),
    ).toBe(200);
    const token = [...email.sent]
      .reverse()
      .find((m) => m.to === EMAIL)
      ?.text.match(/token=([\w-]+)/)?.[1];
    expect(token).toBeTruthy();
    expect(await call("/reset-password", { newPassword: SENHA_3, token })).toBe(200);
    expect(await call("/sign-in/email", { email: EMAIL, password: SENHA_3 })).toBe(200);

    // Push com conteúdo que não pode ir para o log (visita inexistente: caminho de erro).
    const deps = { db } as unknown as ExecucaoDeps;
    await enviarOperacoes(
      buildContext({
        userId: tecnicoId,
        role: "TECNICO",
        requestId: randomUUID(),
        source: "PWA_TECNICO",
      }),
      { aparelhoId: randomUUID(), versao: "0.1.0", userAgent: "vitest" },
      {
        pendentes: 1,
        maisAntigaEm: "2026-12-02T09:00:00-03:00",
        operacoes: [
          {
            chave: randomUUID(),
            visitaId: randomUUID(),
            baseRowVersion: null,
            agendaVista: null,
            horaAparelho: "2026-12-02T09:00:00-03:00",
            operacao: "occurrence_record.upsert",
            dados: { id: randomUUID(), ocorrenciaId: randomUUID(), observacao: MARCADOR },
          },
        ],
      },
      deps,
    ).catch(() => undefined);

    const tudo = log.join("\n");
    for (const segredo of [
      SENHA_1,
      SENHA_2,
      SENHA_3,
      "senha-errada-LG34",
      token,
      EMAIL,
      MARCADOR,
    ]) {
      expect(tudo, "valor sensível no log").not.toContain(segredo as string);
    }
  });
});
