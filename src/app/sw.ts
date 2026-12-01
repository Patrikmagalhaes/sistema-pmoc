/// <reference lib="webworker" />
/**
 * Service worker do app do técnico (05 §6.2, §6.3; ADR-06), gerado por `serwist build` depois do
 * `next build` (configurator mode do Serwist 9.5, resultado do S-06; `serwist.config.js`).
 *
 * - Precache dos arquivos do build (`/_next/static`), para o app abrir sem rede (05 §6.2).
 * - `/tecnico` é a página do app: busca na rede e guarda a última que veio inteira (200, sem
 *   redirecionamento ao login); sem rede, abre a guardada (05 §6.8: abre offline durante a
 *   permissão). As telas internas (`/tecnico/visitas/...`) trocam no próprio navegador; se uma delas
 *   for aberta direto sem rede, abre o app guardado.
 * - `/api/*` sempre pela rede (dados e sincronização nunca vêm do cache).
 * - Nenhuma outra página é guardada (painel do ADM e portal do cliente ficam fora do aparelho).
 * - Atualização controlada (05 §7.4): a versão nova espera o app fechar, ou entra quando o app pede
 *   (`SKIP_WAITING`, depois de enviar a fila).
 */
import {
  CacheFirst,
  ExpirationPlugin,
  NetworkFirst,
  NetworkOnly,
  type PrecacheEntry,
  type RouteHandlerCallbackOptions,
  Serwist,
  type SerwistGlobalConfig,
  type SerwistPlugin,
} from "serwist";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

const APP = "/tecnico";
const CACHE_DO_APP = "pmoc-tecnico";

/** Uma cópia só da página do app (a aba na URL, `?aba=`, não cria outra). */
const paginaDoApp: SerwistPlugin = {
  cacheKeyWillBeUsed: async () => new URL(APP, self.location.origin).href,
  // Só a página inteira: nunca o login de um redirecionamento (sessão expirada) nem erro.
  cacheWillUpdate: async ({ response }) =>
    response.status === 200 && !response.redirected ? response : null,
};

const abrirApp = new NetworkFirst({
  cacheName: CACHE_DO_APP,
  networkTimeoutSeconds: 5,
  plugins: [paginaDoApp],
});

/** Tela interna aberta direto: rede; sem rede, o app guardado. */
async function telaInterna({ request }: RouteHandlerCallbackOptions): Promise<Response> {
  try {
    return await fetch(request);
  } catch (e) {
    const guardada = await caches.match(new URL(APP, self.location.origin).href, {
      cacheName: CACHE_DO_APP,
    });
    if (guardada) return guardada;
    throw e;
  }
}

const doSistema = (url: URL, prefixo: string) =>
  url.origin === self.location.origin && url.pathname.startsWith(prefixo);

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  precacheOptions: { cleanupOutdatedCaches: true },
  skipWaiting: false,
  clientsClaim: true,
  navigationPreload: false,
  disableDevLogs: true,
  runtimeCaching: [
    { matcher: ({ url }) => doSistema(url, "/api/"), handler: new NetworkOnly() },
    {
      matcher: ({ request, url }) =>
        request.mode === "navigate" && url.origin === self.location.origin && url.pathname === APP,
      handler: abrirApp,
    },
    {
      matcher: ({ request, url }) => request.mode === "navigate" && doSistema(url, `${APP}/`),
      handler: telaInterna,
    },
    {
      // Arquivo do build fora do precache (ex.: carregado depois de uma atualização).
      matcher: ({ url }) => doSistema(url, "/_next/static/"),
      handler: new CacheFirst({
        cacheName: "pmoc-estaticos",
        plugins: [new ExpirationPlugin({ maxEntries: 300, maxAgeSeconds: 30 * 24 * 60 * 60 })],
      }),
    },
  ],
});

serwist.addEventListeners();
