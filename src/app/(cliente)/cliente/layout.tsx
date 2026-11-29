import type { ReactNode } from "react";
import { Area } from "@/components/area";
import { ROTULO_PERFIL } from "@/lib/formato";
import { contarNaoLidas } from "@/modules/notificacoes";
import { exigirArea } from "@/server/auth/sessao";
import { getDatabase } from "@/server/db";

export const runtime = "nodejs";

/** Área Portal do cliente: só CLIENTE (04 §1.1; CA-01.3). Moldura do doc 08 §4.1.2. */
export default async function Layout({ children }: { children: ReactNode }) {
  const s = await exigirArea(["CLIENTE"]);
  const naoLidas = await contarNaoLidas(s.ctx, { db: getDatabase() });
  return (
    <Area
      titulo="Portal do cliente"
      nome={s.usuario.nome}
      perfil={ROTULO_PERFIL.CLIENTE}
      largura="portal"
      notificacoes={{ href: "/cliente/notificacoes", naoLidas }}
    >
      {children}
    </Area>
  );
}
