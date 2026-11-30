/**
 * Spike S-06: monta a página em `destino` (HTML, JS empacotado, manifest, ícones e service worker com a
 * lista do precache). A revisão de cada arquivo é o sha256 do conteúdo; o "build" é o hash dos fontes,
 * para a página e o service worker dizerem de qual build vieram.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { icone } from "./png";

const aqui = join(dirname(fileURLToPath(import.meta.url)), "pagina");
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

// Safari 16.4 é o mínimo com tudo o que a página usa; o alvo do projeto é iOS 17+ (05 §6.10).
const ALVO = ["safari16.4", "chrome120"];

export async function construir(destino: string): Promise<{ build: string }> {
  rmSync(destino, { recursive: true, force: true });
  mkdirSync(destino, { recursive: true });

  const fontes = ["index.html", "app.ts", "banco.ts", "fotos.ts", "sw.ts"].map((f) =>
    readFileSync(join(aqui, f)),
  );
  const buildId = sha(Buffer.concat(fontes)).slice(0, 12);

  const arquivos: Record<string, Buffer> = {
    "index.html": readFileSync(join(aqui, "index.html")),
    "icone-192.png": icone(192),
    "icone-512.png": icone(512),
    "apple-touch-icon.png": icone(180),
    "manifest.webmanifest": Buffer.from(
      JSON.stringify(
        {
          name: "Spike S-06",
          short_name: "S-06",
          start_url: "/",
          scope: "/",
          display: "standalone",
          background_color: "#f6f7f7",
          theme_color: "#0f5c4c",
          icons: [
            { src: "/icone-192.png", sizes: "192x192", type: "image/png" },
            { src: "/icone-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" },
          ],
        },
        null,
        2,
      ),
    ),
  };

  const app = await build({
    entryPoints: [join(aqui, "app.ts")],
    bundle: true,
    format: "esm",
    target: ALVO,
    minify: true,
    write: false,
    define: { __BUILD__: JSON.stringify(buildId) },
  });
  arquivos["app.js"] = Buffer.from(app.outputFiles[0]?.contents ?? "");

  const precache = Object.entries(arquivos).map(([nome, conteudo]) =>
    nome === "index.html"
      ? { url: "/", revision: buildId }
      : { url: `/${nome}`, revision: sha(conteudo).slice(0, 16) },
  );
  const sw = await build({
    entryPoints: [join(aqui, "sw.ts")],
    bundle: true,
    format: "iife",
    target: ALVO,
    minify: true,
    write: false,
    define: { __PRECACHE__: JSON.stringify(precache), "process.env.NODE_ENV": '"production"' },
  });
  arquivos["sw.js"] = Buffer.from(sw.outputFiles[0]?.contents ?? "");

  for (const [nome, conteudo] of Object.entries(arquivos))
    writeFileSync(join(destino, nome), conteudo);
  return { build: buildId };
}
