/**
 * Spike S-06 no aparelho real: monta a página, sobe o servidor em 127.0.0.1 e, com `--tunel`, abre um
 * "quick tunnel" da Cloudflare (URL https temporária, sem conta) e mostra a URL e um QR code.
 * Roteiro: docs/runbooks/spike-s06.md.
 *
 *   pnpm spike:s06            (com túnel)
 *   pnpm spike:s06 -- --sem-tunel --porta 4806
 *
 * Fotos e relatórios recebidos ficam em tmp/s06/dados e sobrevivem a reinícios (o teste dura 3 dias).
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import QRCode from "qrcode";
import { construir } from "./construir";
import { iniciarServidor } from "./servidor";

const args = process.argv.slice(2);
const semTunel = args.includes("--sem-tunel");
const porta = Number(args[args.indexOf("--porta") + 1]) || 4806;
const raiz = join(process.cwd(), "tmp", "s06");

function acharCloudflared(): string {
  const candidatos = [
    process.env.CLOUDFLARED,
    join(process.env.LOCALAPPDATA ?? "", "cloudflared", "cloudflared.exe"), // versão portátil, sem admin
    join(process.env.LOCALAPPDATA ?? "", "Microsoft", "WinGet", "Links", "cloudflared.exe"),
    "C:\\Program Files (x86)\\cloudflared\\cloudflared.exe",
    "C:\\Program Files\\cloudflared\\cloudflared.exe",
  ].filter((c): c is string => Boolean(c));
  return candidatos.find((c) => existsSync(c)) ?? "cloudflared"; // por último, o PATH
}

const { build } = await construir(join(raiz, "publico"));
const srv = await iniciarServidor({
  publico: join(raiz, "publico"),
  dados: join(raiz, "dados"),
  porta,
});
console.log(
  `S-06: build ${build}, servidor em ${srv.url}; ${srv.recebidas.size} foto(s) já recebida(s).`,
);

srv.aoReceberRelatorio = (arquivo, corpo) => {
  const r = (corpo as { resumo?: Record<string, unknown> }).resumo ?? {};
  console.log(`\nRelatório recebido: ${arquivo}`);
  console.log(
    `  ${r.agente}\n  fotos ${r.fotos} (reais ${r.fotosReais}), no aparelho ${r.locais}, enviadas ${r.enviadas}; ` +
      `persistente ${r.persistente}; tela de início ${r.standalone}; ` +
      `aberturas offline ${r.aberturasOffline} em ${r.diasComAberturaOffline} dia(s)`,
  );
};

let tunel: ReturnType<typeof spawn> | undefined;
if (!semTunel) {
  const exe = acharCloudflared();
  tunel = spawn(exe, ["tunnel", "--no-autoupdate", "--url", srv.url], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  tunel.on("error", (e) => {
    console.error(`\nNão consegui iniciar o cloudflared (${exe}): ${e.message}`);
    console.error(
      "Instale com: winget install --id Cloudflare.cloudflared  (ou rode com --sem-tunel)",
    );
  });
  let achou = false;
  const ler = async (b: Buffer) => {
    const url = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(b.toString())?.[0];
    if (!url || achou) return;
    achou = true;
    console.log(`\nAbra no celular: ${url}\n`);
    console.log(await QRCode.toString(url, { type: "terminal", small: true }));
    console.log(
      "Roteiro: docs/runbooks/spike-s06.md. Ctrl+C encerra (as fotos recebidas ficam guardadas).",
    );
  };
  tunel.stdout?.on("data", ler);
  tunel.stderr?.on("data", ler);
}

const encerrar = async () => {
  tunel?.kill();
  await srv.fechar();
  process.exit(0);
};
process.on("SIGINT", encerrar);
process.on("SIGTERM", encerrar);
