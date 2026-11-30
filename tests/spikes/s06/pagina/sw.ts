/// <reference lib="webworker" />
/**
 * Spike S-06 (docs/05 §10.4): service worker com o núcleo do Serwist 9.5 (o mesmo que o `@serwist/next`
 * empacota). Precache da página inteira, para abrir sem rede (05 §6.2); `/api/*` nunca vem do cache.
 * A lista do precache é injetada no build (`construir.ts`), com a revisão = sha256 de cada arquivo.
 */
import { NetworkOnly, type PrecacheEntry, Serwist } from "serwist";

declare const self: ServiceWorkerGlobalScope;
declare const __PRECACHE__: PrecacheEntry[];

const serwist = new Serwist({
  precacheEntries: __PRECACHE__,
  // `/?alvoMb=5` também abre offline; versões antigas do precache saem na ativação.
  precacheOptions: { ignoreURLParametersMatching: [/.*/], cleanupOutdatedCaches: true },
  // O spike quer a versão nova assim que o build muda; no app, a atualização será controlada (05 §7.4).
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: false,
  runtimeCaching: [
    { matcher: ({ url }) => url.pathname.startsWith("/api/"), handler: new NetworkOnly() },
  ],
});

serwist.addEventListeners();

// Permite à página conferir que é este SW (e qual build) que a controla.
self.addEventListener("message", (e) => {
  if (e.data === "versao")
    e.ports[0]?.postMessage(__PRECACHE__.find((p) => p.url === "/")?.revision);
});
