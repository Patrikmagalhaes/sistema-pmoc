import { APP_NAME } from "@/lib/brand";

export const dynamic = "force-static";

/**
 * Manifest do app do técnico (PWA, 05 §6; doc 08 §2.9): abre em Minhas visitas (TL-200), em tela
 * cheia, com as cores e os ícones provisórios [A VALIDAR] de `public/icons/`. Só a área do técnico
 * aponta para ele (layout de `/tecnico`). Escopo `/`: o login fica dentro do app instalado.
 */
export function GET() {
  return Response.json(
    {
      name: APP_NAME,
      short_name: APP_NAME,
      lang: "pt-BR",
      start_url: "/tecnico",
      scope: "/",
      display: "standalone",
      theme_color: "#1D4ED8",
      background_color: "#F8FAFC",
      icons: [
        { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
        { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
        {
          src: "/icons/icon-maskable-512.png",
          sizes: "512x512",
          type: "image/png",
          purpose: "maskable",
        },
      ],
    },
    { headers: { "content-type": "application/manifest+json" } },
  );
}
