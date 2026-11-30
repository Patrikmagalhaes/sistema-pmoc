/**
 * Spike S-06 (docs/05 §10.4): PWA no iPhone. Instalar, câmera, HEIC → JPEG, 300 MB de fotos, `persist()`,
 * offline 3 dias. Critério: nada perdido; envio completo ao reconectar.
 *
 * Cada abertura do app fica registrada (online ou não) para provar os 3 dias offline; o envio é uma foto
 * por vez (05 §6.7), e o `Blob` local só sai depois que o servidor confirma o `sha256` (OF-05).
 * "Conferir" compara tudo o que o aparelho criou com o que o servidor recebeu.
 */
import { type Arquivo, db, type Foto, gravarMeta, lerMeta, type Origem, registrar } from "./banco";
import { converterParaJpeg, sha256Hex } from "./fotos";

declare const __BUILD__: string;

const MB = 1024 * 1024;
const alvoMb = Number(new URLSearchParams(location.search).get("alvoMb") ?? 300);

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const diaLocal = (iso: string) => new Date(iso).toLocaleDateString("sv"); // AAAA-MM-DD no fuso do aparelho

function standalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  return matchMedia("(display-mode: standalone)").matches || nav.standalone === true;
}

function mensagem(texto: string, tipo: "ok" | "erro" | "info" = "info") {
  const el = $("mensagem");
  el.textContent = texto;
  el.dataset.tipo = tipo;
}

async function servidor(): Promise<string> {
  return ((await lerMeta("servidor")) || location.origin).replace(/\/+$/, "");
}

async function versaoDoSw(): Promise<string | undefined> {
  const ctrl = navigator.serviceWorker?.controller;
  if (!ctrl) return undefined;
  return new Promise((ok) => {
    const canal = new MessageChannel();
    canal.port1.onmessage = (e) => ok(String(e.data));
    ctrl.postMessage("versao", [canal.port2]);
    setTimeout(() => ok(undefined), 2000);
  });
}

export async function resumo() {
  const fotos = await db.fotos.toArray();
  const locais = fotos.filter((f) => f.estado === "LOCAL");
  const aberturas = await db.eventos.where("tipo").equals("abertura").toArray();
  const offline = aberturas.filter((a) => a.dados.online === false);
  const primeira = fotos.reduce<string | undefined>(
    (m, f) => (!m || f.criadaEm < m ? f.criadaEm : m),
    undefined,
  );
  const est = await navigator.storage?.estimate?.();
  return {
    build: __BUILD__,
    swBuild: await versaoDoSw(),
    swControla: Boolean(navigator.serviceWorker?.controller),
    standalone: standalone(),
    online: navigator.onLine,
    persistente: (await navigator.storage?.persisted?.()) ?? null,
    usoMb: est?.usage != null ? +(est.usage / MB).toFixed(1) : null,
    cotaMb: est?.quota != null ? Math.round(est.quota / MB) : null,
    fotos: fotos.length,
    fotosReais: fotos.filter((f) => f.origem !== "sintetica").length,
    locais: locais.length,
    locaisMb: +(locais.reduce((s, f) => s + f.bytes, 0) / MB).toFixed(1),
    enviadas: fotos.length - locais.length,
    primeiraFoto: primeira ?? null,
    diasDesdePrimeira: primeira
      ? +((Date.now() - Date.parse(primeira)) / 86_400_000).toFixed(2)
      : null,
    aberturas: aberturas.length,
    aberturasOffline: offline.length,
    diasComAberturaOffline: new Set(offline.map((a) => diaLocal(a.em))).size,
    agente: navigator.userAgent,
  };
}

const ROTULOS: Record<string, string> = {
  build: "Build da página",
  swBuild: "Build no service worker",
  swControla: "Service worker controla a página",
  standalone: "Aberto da tela de início",
  online: "Com conexão",
  persistente: "Armazenamento persistente",
  usoMb: "Uso do armazenamento (MB)",
  cotaMb: "Cota (MB)",
  fotos: "Fotos criadas (total)",
  fotosReais: "Fotos reais (câmera/galeria)",
  locais: "Fotos só no aparelho",
  locaisMb: "MB só no aparelho",
  enviadas: "Fotos confirmadas pelo servidor",
  primeiraFoto: "Primeira foto em",
  diasDesdePrimeira: "Dias desde a primeira foto",
  aberturas: "Aberturas do app",
  aberturasOffline: "Aberturas sem conexão",
  diasComAberturaOffline: "Dias distintos com abertura offline",
  agente: "Navegador",
};

function formatar(v: unknown): string {
  if (v === true) return "sim";
  if (v === false) return "não";
  if (v === null || v === undefined) return "—";
  return String(v);
}

async function atualizarPainel() {
  const r = await resumo();
  const dl = $("painel");
  dl.replaceChildren(
    ...Object.entries(r).flatMap(([k, v]) => {
      const dt = document.createElement("dt");
      dt.textContent = ROTULOS[k] ?? k;
      const dd = document.createElement("dd");
      dd.textContent = formatar(v);
      dd.dataset.campo = k;
      return [dt, dd];
    }),
  );
  await mostrarMiniaturas();
}

const urlsMiniatura: string[] = [];
async function mostrarMiniaturas() {
  for (const u of urlsMiniatura.splice(0)) URL.revokeObjectURL(u);
  const reais = (await db.fotos.orderBy("criadaEm").reverse().toArray())
    .filter((f) => f.origem !== "sintetica")
    .slice(0, 6);
  const arquivos = await db.arquivos.bulkGet(reais.map((f) => f.id));
  const caixa = $("miniaturas");
  caixa.replaceChildren(
    ...reais.map((f, i) => {
      const fig = document.createElement("figure");
      const a = arquivos[i];
      if (a) {
        const img = document.createElement("img");
        const u = URL.createObjectURL(a.blob);
        urlsMiniatura.push(u);
        img.src = u;
        img.alt = "";
        fig.append(img);
      }
      const cap = document.createElement("figcaption");
      cap.textContent = `${f.tipoOriginal || "?"} ${(f.bytesOriginal / MB).toFixed(1)} MB → ${f.largura}×${f.altura} ${Math.round(f.bytes / 1024)} KB, ${f.ms} ms${a ? "" : " (enviada)"}`;
      fig.append(cap);
      return fig;
    }),
  );
}

async function gravarFoto(foto: Foto, blob: Blob) {
  await db.transaction("rw", db.fotos, db.arquivos, async () => {
    await db.fotos.add(foto);
    await db.arquivos.add({ id: foto.id, blob });
  });
}

async function adicionarFotos(arquivos: FileList | null, origem: Origem) {
  if (!arquivos?.length) return;
  let ok = 0;
  for (const arq of Array.from(arquivos)) {
    mensagem(`Convertendo ${ok + 1} de ${arquivos.length}…`);
    try {
      const c = await converterParaJpeg(arq);
      const foto: Foto = {
        id: crypto.randomUUID(),
        origem,
        tipoOriginal: arq.type || `(sem tipo) .${arq.name.split(".").pop()}`,
        bytesOriginal: arq.size,
        bytes: c.blob.size,
        sha256: await sha256Hex(c.blob),
        largura: c.largura,
        altura: c.altura,
        metodo: c.metodo,
        ms: c.ms,
        criadaEm: new Date().toISOString(),
        estado: "LOCAL",
      };
      await gravarFoto(foto, c.blob);
      const { id: _id, sha256: _sha, ...dados } = foto;
      await registrar("foto", { ...dados, online: navigator.onLine });
      ok++;
    } catch (e) {
      await registrar("foto_falhou", { origem, tipo: arq.type, bytes: arq.size, erro: String(e) });
      mensagem(`Falha ao converter ${arq.type || arq.name}: ${e}`, "erro");
    }
  }
  if (ok) mensagem(`${ok} foto(s) salvas no aparelho.`, "ok");
  await atualizarPainel();
}

function blobAleatorio(bytes: number): Blob {
  const buf = new Uint8Array(bytes);
  // getRandomValues aceita no máximo 65.536 bytes por chamada. Aleatório = incompressível, como um JPEG.
  for (let i = 0; i < bytes; i += 65_536) {
    crypto.getRandomValues(buf.subarray(i, Math.min(i + 65_536, bytes)));
  }
  return new Blob([buf], { type: "image/jpeg" });
}

/** Completa as fotos pendentes até `alvo` MB com fotos sintéticas de ~300 KB (05 §6.7). */
export async function encher(alvo = alvoMb) {
  const inicio = performance.now();
  const locais = await db.fotos.where("estado").equals("LOCAL").toArray();
  let total = locais.reduce((s, f) => s + f.bytes, 0);
  const alvoBytes = alvo * MB;
  let criadas = 0;
  await registrar("encher_inicio", { alvoMb: alvo, jaTinhaMb: +(total / MB).toFixed(1) });
  try {
    while (total < alvoBytes) {
      const fotos: Foto[] = [];
      const blobs: Arquivo[] = [];
      for (let i = 0; i < 20 && total < alvoBytes; i++) {
        const tamanho = 250_000 + Math.floor(Math.random() * 100_000);
        const blob = blobAleatorio(tamanho);
        const id = crypto.randomUUID();
        fotos.push({
          id,
          origem: "sintetica",
          tipoOriginal: "sintetica",
          bytesOriginal: tamanho,
          bytes: tamanho,
          sha256: await sha256Hex(blob),
          criadaEm: new Date().toISOString(),
          estado: "LOCAL",
        });
        blobs.push({ id, blob });
        total += tamanho;
      }
      await db.transaction("rw", db.fotos, db.arquivos, async () => {
        await db.fotos.bulkAdd(fotos);
        await db.arquivos.bulkAdd(blobs);
      });
      criadas += fotos.length;
      mensagem(`Gravando: ${(total / MB).toFixed(0)} de ${alvo} MB…`);
    }
    const ms = Math.round(performance.now() - inicio);
    await registrar("encher_fim", { criadas, totalMb: +(total / MB).toFixed(1), ms });
    mensagem(
      `${criadas} fotos sintéticas gravadas; ${(total / MB).toFixed(0)} MB no aparelho.`,
      "ok",
    );
  } catch (e) {
    await registrar("encher_falhou", {
      criadas,
      totalMb: +(total / MB).toFixed(1),
      erro: String(e),
    });
    mensagem(`Parou em ${(total / MB).toFixed(0)} MB: ${e}`, "erro");
  }
  await atualizarPainel();
}

/** Uma foto por vez, em ordem; para no primeiro erro (rede ou servidor) e retoma na próxima chamada. */
export async function enviarTudo() {
  const base = await servidor();
  const pendentes = await db.fotos.where("estado").equals("LOCAL").sortBy("criadaEm");
  const inicio = performance.now();
  let enviadas = 0;
  let bytes = 0;
  await registrar("envio_inicio", { pendentes: pendentes.length, servidor: base });
  for (const f of pendentes) {
    const arq = await db.arquivos.get(f.id);
    if (!arq) {
      await registrar("envio_sem_blob", { id: f.id });
      continue;
    }
    try {
      const r = await fetch(`${base}/api/fotos/${f.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream", "X-Sha256": f.sha256 },
        body: arq.blob,
        signal: AbortSignal.timeout(60_000),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status} ${await r.text()}`);
      await db.transaction("rw", db.fotos, db.arquivos, async () => {
        await db.fotos.update(f.id, { estado: "ENVIADA", enviadaEm: new Date().toISOString() });
        await db.arquivos.delete(f.id); // OF-05: só depois da confirmação
      });
      enviadas++;
      bytes += f.bytes;
      if (enviadas % 10 === 0 || enviadas === pendentes.length) {
        mensagem(`Enviando: ${enviadas} de ${pendentes.length} (${(bytes / MB).toFixed(0)} MB)…`);
      }
    } catch (e) {
      const ms = Math.round(performance.now() - inicio);
      await registrar("envio_parou", {
        enviadas,
        restantes: pendentes.length - enviadas,
        ms,
        erro: String(e),
      });
      mensagem(`Envio parou em ${enviadas} de ${pendentes.length}: ${e}`, "erro");
      await atualizarPainel();
      return { enviadas, restantes: pendentes.length - enviadas };
    }
  }
  const ms = Math.round(performance.now() - inicio);
  await registrar("envio_fim", { enviadas, mb: +(bytes / MB).toFixed(1), ms });
  mensagem(`${enviadas} foto(s) enviadas em ${(ms / 1000).toFixed(0)} s.`, "ok");
  await atualizarPainel();
  return { enviadas, restantes: 0 };
}

/** Tudo o que o aparelho criou está no servidor com o mesmo sha256? */
export async function conferir() {
  const base = await servidor();
  const r = await fetch(`${base}/api/recebidas`, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const recebidas = (await r.json()) as Record<string, string>;
  const fotos = await db.fotos.toArray();
  const faltando = fotos.filter((f) => !recebidas[f.id]).length;
  const divergentes = fotos.filter((f) => recebidas[f.id] && recebidas[f.id] !== f.sha256).length;
  const blobsRestantes = await db.arquivos.count();
  const resultado = {
    criadas: fotos.length,
    noServidor: fotos.length - faltando,
    faltando,
    divergentes,
    blobsNoAparelho: blobsRestantes,
    aprovado: faltando === 0 && divergentes === 0 && blobsRestantes === 0,
  };
  await registrar("conferencia", resultado);
  mensagem(
    resultado.aprovado
      ? `Nada perdido: ${resultado.criadas} de ${resultado.criadas} no servidor, sha256 igual.`
      : `Faltando ${faltando}, divergentes ${divergentes}, ainda no aparelho ${blobsRestantes}.`,
    resultado.aprovado ? "ok" : "erro",
  );
  return resultado;
}

async function enviarRelatorio() {
  const base = await servidor();
  const corpo = {
    resumo: await resumo(),
    eventos: await db.eventos.toArray(),
    fotos: await db.fotos.toArray(),
  };
  const r = await fetch(`${base}/api/relatorio`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
  });
  mensagem(
    r.ok ? "Relatório enviado ao PC." : `Relatório não enviado: HTTP ${r.status}`,
    r.ok ? "ok" : "erro",
  );
}

async function pedirPersistencia() {
  const antes = await navigator.storage?.persisted?.();
  const depois = await navigator.storage?.persist?.();
  await registrar("persist", { antes, depois, standalone: standalone() });
  mensagem(
    depois ? "Armazenamento persistente concedido." : "O navegador não concedeu a persistência.",
    depois ? "ok" : "erro",
  );
  await atualizarPainel();
}

async function reiniciar() {
  if (!confirm("Apagar todas as fotos e o histórico deste teste no aparelho?")) return;
  db.close();
  await db.delete();
  location.reload();
}

function ligar(id: string, fn: () => Promise<unknown>) {
  $(id).addEventListener("click", async (e) => {
    const botao = e.currentTarget as HTMLButtonElement;
    botao.disabled = true;
    try {
      await fn();
    } catch (err) {
      await registrar("erro", { acao: id, erro: String(err) });
      mensagem(`${err}`, "erro");
    } finally {
      botao.disabled = false;
    }
  });
}

async function iniciar() {
  if ("serviceWorker" in navigator) {
    try {
      await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    } catch (e) {
      await registrar("sw_falhou", { erro: String(e) });
    }
    navigator.serviceWorker.addEventListener("controllerchange", () => void atualizarPainel());
  }

  const r = await resumo();
  await registrar("abertura", {
    online: r.online,
    standalone: r.standalone,
    swControla: r.swControla,
    persistente: r.persistente,
    locais: r.locais,
    locaisMb: r.locaisMb,
    usoMb: r.usoMb,
  });

  const campo = $<HTMLInputElement>("servidor");
  campo.value = await servidor();
  campo.addEventListener("change", () => void gravarMeta("servidor", campo.value.trim()));

  $<HTMLInputElement>("camera").addEventListener("change", async (e) => {
    const el = e.currentTarget as HTMLInputElement;
    await adicionarFotos(el.files, "camera");
    el.value = "";
  });
  for (const id of ["galeria", "galeria-heic"]) {
    $<HTMLInputElement>(id).addEventListener("change", async (e) => {
      const el = e.currentTarget as HTMLInputElement;
      await adicionarFotos(el.files, "galeria");
      el.value = "";
    });
  }
  $("encher").textContent = `Encher até ${alvoMb} MB de fotos`;
  ligar("encher", () => encher());
  ligar("enviar", enviarTudo);
  ligar("conferir", conferir);
  ligar("relatorio", enviarRelatorio);
  ligar("persistir", pedirPersistencia);
  ligar("reiniciar", reiniciar);

  for (const ev of ["online", "offline"] as const) {
    window.addEventListener(ev, async () => {
      await registrar(ev);
      await atualizarPainel();
    });
  }
  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState !== "visible") return;
    await registrar("voltou_ao_app", { online: navigator.onLine });
    await atualizarPainel();
  });

  await atualizarPainel();
  document.body.dataset.pronto = "1";
}

// Ganchos para o teste automático (tests/spikes/s06.test.ts).
Object.assign(window, { s06: { resumo, encher, enviarTudo, conferir } });

iniciar().catch((e) => mensagem(`Falha ao iniciar: ${e}`, "erro"));
