import { type ReactNode, Suspense } from "react";
import { PortalShell } from "@/components/layout/portal-shell";
import { ROTULO_PERFIL } from "@/lib/formato";
import { cabecalhoDoPortal } from "@/modules/clientes";
import { contarNaoLidas } from "@/modules/notificacoes";
import { exigirArea } from "@/server/auth/sessao";
import { getDatabase } from "@/server/db";

export const runtime = "nodejs";

/**
 * Área Portal do cliente: só CLIENTE (04 §1.1; CA-01.3). Moldura do doc 08 §4.1.2 com o nome do
 * cliente e o seletor de local (04 §4.4; Q2).
 */
export default async function Layout({ children }: { children: ReactNode }) {
  const s = await exigirArea(["CLIENTE"]);
  const deps = { db: getDatabase() };
  const [naoLidas, cab] = await Promise.all([
    contarNaoLidas(s.ctx, deps),
    cabecalhoDoPortal(s.ctx, deps),
  ]);
  return (
    // useSearchParams do seletor de local pede Suspense no build.
    <Suspense>
      <PortalShell
        cliente={cab?.nome ?? ""}
        locais={cab?.locais ?? []}
        nome={s.usuario.nome}
        perfil={ROTULO_PERFIL.CLIENTE}
        naoLidas={naoLidas}
      >
        {children}
      </PortalShell>
    </Suspense>
  );
}
