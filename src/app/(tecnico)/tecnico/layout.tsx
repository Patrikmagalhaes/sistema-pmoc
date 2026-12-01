import { SerwistProvider } from "@serwist/next/react";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { MolduraDoTecnico } from "@/components/pwa/moldura";
import { APP_NAME } from "@/lib/brand";
import { ROTULO_PERFIL } from "@/lib/formato";
import { contarNaoLidas } from "@/modules/notificacoes";
import { ProvedorDoApp } from "@/pwa/contexto";
import { exigirArea } from "@/server/auth/sessao";
import { getDatabase } from "@/server/db";

export const runtime = "nodejs";

/** PWA (05 §6; doc 08 §2.9): manifest, ícone da tela de início do iPhone e cor da barra. */
export const metadata: Metadata = {
  manifest: "/tecnico.webmanifest",
  appleWebApp: { capable: true, title: APP_NAME, statusBarStyle: "default" },
  icons: { apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = { themeColor: "#1D4ED8", viewportFit: "cover" };

/**
 * Área App do técnico: só TECNICO (04 §1.1; CA-01.3). Banco local e sincronização (05 §6) montados
 * uma vez aqui; moldura do doc 08 §4.1.3.
 */
export default async function Layout({ children }: { children: ReactNode }) {
  const s = await exigirArea(["TECNICO"]);
  const naoLidas = await contarNaoLidas(s.ctx, { db: getDatabase() });
  return (
    // Service worker só no build de produção (`serwist build`, `sw.ts`); sem recarregar ao voltar a
    // conexão nem guardar outras páginas (o app guarda o que precisa no IndexedDB).
    <SerwistProvider
      swUrl="/sw.js"
      disable={process.env.NODE_ENV === "development"}
      cacheOnNavigation={false}
      reloadOnOnline={false}
      options={{ scope: "/", type: "classic" }}
    >
      <ProvedorDoApp usuario={{ id: s.ctx.userId as string, nome: s.usuario.nome }}>
        <MolduraDoTecnico nome={s.usuario.nome} perfil={ROTULO_PERFIL.TECNICO} naoLidas={naoLidas}>
          {children}
        </MolduraDoTecnico>
      </ProvedorDoApp>
    </SerwistProvider>
  );
}
