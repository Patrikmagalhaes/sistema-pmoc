// @ts-check
/**
 * Service worker do PWA (05 §6.3; S-06 "Para a Etapa 6"): configurator mode do Serwist, que funciona
 * com o Turbopack. `pnpm build` roda `next build && serwist build`; o resultado é `public/sw.js`
 * (fora do git). Em `next dev` não há service worker.
 */
import { serwist } from "@serwist/next/config";

export default serwist({
  swSrc: "src/app/sw.ts",
  swDest: "public/sw.js",
  // Arquivos do build e as fontes (Inter self-hosted, doc 08 §2.4), para abrir sem rede (05 §6.2).
  globPatterns: [".next/static/**/*.{js,css,woff2,png,svg,ico,webp}"],
  // Páginas pré-renderizadas não entram: o app do técnico é guardado ao abrir (`sw.ts`).
  precachePrerendered: false,
  // Implementação: teto de cada arquivo no precache.
  maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
});
