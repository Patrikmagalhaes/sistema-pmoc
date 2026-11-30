/**
 * Spike S-06: servidor do teste, só em 127.0.0.1 (o túnel liga a URL pública a ele). Serve a página e
 * recebe as fotos uma por vez, conferindo o sha256 antes de aceitar; guarda os relatórios do aparelho.
 * As fotos recebidas sobrevivem a reinícios (`recebidas.jsonl`), porque o teste dura 3 dias.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  appendFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, normalize } from "node:path";

const TIPOS: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA = /^[0-9a-f]{64}$/;
const MAX_FOTO = 25 * 1024 * 1024;
const MAX_TOTAL = 2 * 1024 * 1024 * 1024; // a URL do túnel é pública: teto para não encher o disco
const MAX_RELATORIO = 20 * 1024 * 1024;

export interface Servidor {
  url: string;
  recebidas: Map<string, string>;
  fechar: () => Promise<void>;
  aoReceberRelatorio?: (arquivo: string, corpo: unknown) => void;
}

function cors(res: ServerResponse) {
  // O app instalado pode estar numa URL antiga do túnel e enviar para a nova (origem diferente).
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, PUT, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Sha256");
  res.setHeader("Access-Control-Max-Age", "600");
}

function json(res: ServerResponse, status: number, corpo: unknown) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(corpo));
}

async function lerCorpo(req: IncomingMessage, max: number): Promise<Buffer> {
  const partes: Buffer[] = [];
  let total = 0;
  for await (const p of req as AsyncIterable<Buffer>) {
    total += p.length;
    if (total > max) throw new Error("corpo grande demais");
    partes.push(p);
  }
  return Buffer.concat(partes);
}

export async function iniciarServidor(opts: {
  publico: string;
  dados: string;
  porta?: number;
}): Promise<Servidor> {
  const pastaFotos = join(opts.dados, "recebidas");
  const pastaRel = join(opts.dados, "relatorios");
  const indice = join(opts.dados, "recebidas.jsonl");
  mkdirSync(pastaFotos, { recursive: true });
  mkdirSync(pastaRel, { recursive: true });

  const recebidas = new Map<string, string>();
  let bytesTotal = 0;
  if (existsSync(indice)) {
    for (const l of readFileSync(indice, "utf8").split("\n").filter(Boolean)) {
      const r = JSON.parse(l) as { id: string; sha256: string; bytes: number };
      recebidas.set(r.id, r.sha256);
      bytesTotal += r.bytes;
    }
  }

  const s: Servidor = { url: "", recebidas, fechar: async () => {} };

  async function receberFoto(req: IncomingMessage, res: ServerResponse, id: string) {
    const esperado = String(req.headers["x-sha256"] ?? "");
    if (!SHA.test(esperado)) return json(res, 400, { erro: "X-Sha256 ausente ou inválido" });
    if (recebidas.get(id) === esperado) {
      await lerCorpo(req, MAX_FOTO).catch(() => {});
      return json(res, 200, { ok: true, duplicada: true });
    }
    if (bytesTotal > MAX_TOTAL) return json(res, 507, { erro: "teto do spike atingido" });

    const parcial = join(pastaFotos, `${id}.${randomBytes(4).toString("hex")}.parcial`);
    const h = createHash("sha256");
    const saida = createWriteStream(parcial);
    let bytes = 0;
    try {
      for await (const p of req as AsyncIterable<Buffer>) {
        bytes += p.length;
        if (bytes > MAX_FOTO) throw new Error("foto grande demais");
        h.update(p);
        if (!saida.write(p)) await new Promise<void>((ok) => saida.once("drain", () => ok()));
      }
      await new Promise<void>((ok, falha) =>
        saida.end((e?: Error | null) => (e ? falha(e) : ok())),
      );
    } catch (e) {
      saida.destroy();
      rmSync(parcial, { force: true });
      return json(res, 413, { erro: String(e) });
    }
    const obtido = h.digest("hex");
    if (obtido !== esperado) {
      rmSync(parcial, { force: true });
      return json(res, 422, { erro: "sha256 diferente", esperado, obtido });
    }
    renameSync(parcial, join(pastaFotos, `${id}.bin`));
    recebidas.set(id, obtido);
    bytesTotal += bytes;
    appendFileSync(
      indice,
      `${JSON.stringify({ id, sha256: obtido, bytes, em: new Date().toISOString() })}\n`,
    );
    return json(res, 200, { ok: true, duplicada: false });
  }

  async function receberRelatorio(req: IncomingMessage, res: ServerResponse) {
    const corpo = JSON.parse((await lerCorpo(req, MAX_RELATORIO)).toString("utf8")) as unknown;
    const nome = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomBytes(3).toString("hex")}.json`;
    const arquivo = join(pastaRel, nome);
    appendFileSync(arquivo, JSON.stringify(corpo, null, 2));
    s.aoReceberRelatorio?.(arquivo, corpo);
    return json(res, 200, { ok: true });
  }

  function servirArquivo(res: ServerResponse, caminho: string) {
    const rel = caminho === "/" ? "index.html" : normalize(caminho.slice(1));
    if (rel.startsWith("..") || rel.includes("\\..") || rel.includes("/.."))
      return json(res, 404, {});
    const arquivo = join(opts.publico, rel);
    if (!existsSync(arquivo)) return json(res, 404, { erro: "não encontrado" });
    res.writeHead(200, {
      "Content-Type": TIPOS[extname(arquivo)] ?? "application/octet-stream",
      // Quem guarda o app é o service worker (precache com revisão), não o cache HTTP.
      "Cache-Control": "no-cache",
    });
    res.end(readFileSync(arquivo));
  }

  const http = createServer((req, res) => {
    cors(res);
    const { pathname } = new URL(req.url ?? "/", "http://x");
    const foto = /^\/api\/fotos\/([^/]+)$/.exec(pathname);
    const tratar = async () => {
      if (req.method === "OPTIONS") {
        res.writeHead(204);
        return res.end();
      }
      if (foto && req.method === "PUT") {
        const id = foto[1] ?? "";
        return UUID.test(id) ? receberFoto(req, res, id) : json(res, 400, { erro: "id inválido" });
      }
      if (pathname === "/api/recebidas" && req.method === "GET") {
        return json(res, 200, Object.fromEntries(recebidas));
      }
      if (pathname === "/api/relatorio" && req.method === "POST") return receberRelatorio(req, res);
      if (req.method === "GET" && !pathname.startsWith("/api/"))
        return servirArquivo(res, pathname);
      return json(res, 404, { erro: "não encontrado" });
    };
    tratar().catch((e) => {
      if (!res.headersSent) json(res, 500, { erro: String(e) });
      else res.destroy();
    });
  });

  await new Promise<void>((ok) => http.listen(opts.porta ?? 0, "127.0.0.1", ok));
  s.url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  s.fechar = () =>
    new Promise<void>((ok) => {
      http.closeAllConnections();
      http.close(() => ok());
    });
  return s;
}
