/**
 * Spike S-06 (docs/05 §10.4) – parte automática, no Chromium do Playwright: o que dá para provar fora do
 * aparelho. O critério do spike (iPhone: instalar, câmera, HEIC, 300 MB, `persist()`, offline 3 dias) só
 * fecha no aparelho real, com `pnpm spike:s06` e o roteiro de docs/runbooks/spike-s06.md.
 *
 * Aqui: o app abre e funciona sem rede depois de instalado (precache do Serwist), fotos convertidas para
 * JPEG de lado maior 1600 px, nada se perde ao recarregar ou fechar e reabrir sem rede, envio completo ao
 * reconectar com sha256 conferido no servidor, e o `Blob` local só sai depois da confirmação (OF-05).
 */
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, type BrowserContext, chromium, type Page } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { construir } from "./s06/construir";
import { png } from "./s06/png";
import { iniciarServidor, type Servidor } from "./s06/servidor";

type Resumo = Record<string, unknown> & { locais: number; enviadas: number; fotos: number };
type S06 = {
  resumo: () => Promise<Resumo>;
  encher: (mb: number) => Promise<void>;
  enviarTudo: () => Promise<{ enviadas: number; restantes: number }>;
  conferir: () => Promise<Record<string, unknown>>;
};
declare global {
  interface Window {
    s06: S06;
  }
}

const pasta = mkdtempSync(join(tmpdir(), "pmoc-s06-"));
let srv: Servidor;
let browser: Browser;
let ctx: BrowserContext;

const resumo = (p: Page) => p.evaluate(() => window.s06.resumo());
async function abrir(): Promise<Page> {
  const p = await ctx.newPage();
  await p.goto(`${srv.url}/?alvoMb=5`);
  await p.waitForSelector("body[data-pronto='1']");
  return p;
}

beforeAll(async () => {
  await construir(join(pasta, "publico"));
  srv = await iniciarServidor({ publico: join(pasta, "publico"), dados: join(pasta, "dados") });
  browser = await chromium.launch();
  ctx = await browser.newContext({ serviceWorkers: "allow" });
});

afterAll(async () => {
  await browser?.close();
  await srv?.fechar();
  rmSync(pasta, { recursive: true, force: true });
});

describe("S-06 – PWA offline (Chromium)", () => {
  it("instala o service worker e passa a controlar a página com a lista do precache", async () => {
    const p = await abrir();
    await p.evaluate(() => navigator.serviceWorker.ready);
    await p.reload();
    await p.waitForSelector("body[data-pronto='1']");
    const r = await resumo(p);
    expect(r.swControla).toBe(true);
    expect(r.swBuild).toBe(r.build);
    await p.close();
  });

  it("converte a foto para JPEG com lado maior de 1600 px e guarda no aparelho", async () => {
    const p = await abrir();
    const grande = png(3000, 2000, (x, y) => [x % 256, y % 256, (x + y) % 256]);
    await p.setInputFiles("#galeria", [
      { name: "a.png", mimeType: "image/png", buffer: grande },
      { name: "b.png", mimeType: "image/png", buffer: grande },
    ]);
    await expect.poll(async () => (await resumo(p)).fotosReais, { timeout: 30_000 }).toBe(2);
    const fotos = await p.evaluate(async () => {
      const req = indexedDB.open("pmoc-spike-s06");
      const banco = await new Promise<IDBDatabase>((ok) => {
        req.onsuccess = () => ok(req.result);
      });
      const todas = banco.transaction("fotos").objectStore("fotos").getAll();
      return new Promise<{ largura: number; altura: number; bytes: number }[]>((ok) => {
        todas.onsuccess = () => ok(todas.result);
      });
    });
    expect(fotos).toHaveLength(2);
    for (const f of fotos) {
      expect([f.largura, f.altura]).toEqual([1600, 1067]);
      expect(f.bytes).toBeLessThan(grande.length);
    }
    await p.close();
  });

  it("sem rede: o app abre, mantém tudo, aceita foto nova e enche até o alvo", async () => {
    await ctx.setOffline(true);
    const p = await abrir();
    let r = await resumo(p);
    expect(r.online).toBe(false);
    expect(r.fotosReais).toBe(2);

    await p.setInputFiles("#camera", {
      name: "c.png",
      mimeType: "image/png",
      buffer: png(1200, 1600, () => [200, 40, 40]),
    });
    await expect.poll(async () => (await resumo(p)).fotosReais, { timeout: 30_000 }).toBe(3);
    await p.evaluate(() => window.s06.encher(5));
    r = await resumo(p);
    expect(r.locaisMb as number).toBeGreaterThanOrEqual(5);
    await p.close();

    // "Fechar o app" e abrir de novo, ainda sem rede.
    const p2 = await abrir();
    const r2 = await resumo(p2);
    expect(r2.fotos).toBe(r.fotos);
    expect(r2.locais).toBe(r.fotos);
    expect(r2.aberturasOffline).toBeGreaterThanOrEqual(2);
    const semRede = await p2.evaluate(() => window.s06.enviarTudo());
    expect(semRede.enviadas).toBe(0);
    expect((await resumo(p2)).locais).toBe(r.fotos); // falha de rede não apaga nada
    await p2.close();
  });

  it("ao reconectar envia tudo, o servidor confere o sha256 e o aparelho só então apaga o Blob", async () => {
    await ctx.setOffline(false);
    const p = await abrir();
    const antes = await resumo(p);
    const envio = await p.evaluate(() => window.s06.enviarTudo());
    expect(envio).toEqual({ enviadas: antes.fotos, restantes: 0 });

    const conf = await p.evaluate(() => window.s06.conferir());
    expect(conf).toMatchObject({
      criadas: antes.fotos,
      faltando: 0,
      divergentes: 0,
      blobsNoAparelho: 0,
    });
    expect(conf.aprovado).toBe(true);

    expect(srv.recebidas.size).toBe(antes.fotos);
    for (const [id, sha] of srv.recebidas) {
      const conteudo = readFileSync(join(pasta, "dados", "recebidas", `${id}.bin`));
      expect(createHash("sha256").update(conteudo).digest("hex")).toBe(sha);
    }

    // Reenvio é idempotente: nada pendente, nada duplicado.
    expect(await p.evaluate(() => window.s06.enviarTudo())).toEqual({ enviadas: 0, restantes: 0 });
    expect(srv.recebidas.size).toBe(antes.fotos);
    await p.close();
  });

  it("o servidor recusa foto com sha256 diferente do anunciado", async () => {
    const r = await fetch(`${srv.url}/api/fotos/${crypto.randomUUID()}`, {
      method: "PUT",
      headers: { "X-Sha256": "0".repeat(64) },
      body: "conteudo",
    });
    expect(r.status).toBe(422);
  });
});
