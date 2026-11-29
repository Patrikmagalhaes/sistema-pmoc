import { Bell } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { Page, PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Tabs } from "@/components/ui/tabs";
import { listarNotificacoes } from "@/modules/notificacoes";
import type { RequestContext } from "@/server/context";
import { getDatabase } from "@/server/db";
import { ListaDeNotificacoes, MarcarTodasComoLidas } from "./lista";

type SP = Record<string, string | string[] | undefined>;

/**
 * TL-010 – Notificações (RF-19; FL-19), igual para os três perfis em `/{área}/notificacoes`. Cada
 * usuário vê só as próprias. Filtro "Não lidas" (UI) por aba; 25 por página.
 */
export async function TelaDeNotificacoes({
  ctx,
  base,
  sp,
}: {
  ctx: RequestContext;
  /** `/adm/notificacoes`, `/tecnico/notificacoes` ou `/cliente/notificacoes`. */
  base: string;
  sp: SP;
}) {
  const aba = sp.aba === "nao-lidas" ? "nao-lidas" : "todas";
  const r = await listarNotificacoes(
    ctx,
    { soNaoLidas: aba === "nao-lidas", pagina: typeof sp.pagina === "string" ? sp.pagina : null },
    { db: getDatabase() },
  );
  return (
    <Page>
      <PageHeader
        titulo="Notificações"
        meta={r.naoLidas === 1 ? "1 não lida" : `${r.naoLidas} não lidas`}
        acoes={r.naoLidas > 0 && <MarcarTodasComoLidas />}
      />
      <Tabs
        base={base}
        ativa={aba}
        rotulo="Filtro"
        abas={[
          { id: "todas", rotulo: "Todas" },
          { id: "nao-lidas", rotulo: "Não lidas", contador: r.naoLidas },
        ]}
      />
      {r.linhas.length === 0 ? (
        <EmptyState
          icone={Bell}
          titulo={
            aba === "nao-lidas" ? "Nenhuma notificação não lida." : "Você não tem notificações."
          }
        />
      ) : (
        <ListaDeNotificacoes itens={r.linhas} />
      )}
      {r.total > r.porPagina && (
        <Pagination
          pagina={r.pagina}
          porPagina={r.porPagina}
          total={r.total}
          url={(p) => `${base}?aba=${aba}&pagina=${p}`}
        />
      )}
    </Page>
  );
}
