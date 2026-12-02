import { ShieldCheck } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { Page, PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { hojeEmSaoPaulo } from "@/lib/hoje";
import {
  listarPedidosDeTitular,
  listarUsuariosParaSelecao,
  PEDIDOS_POR_PAGINA,
  pedidoEmDestaque,
} from "@/modules/acesso";
import { getAuth } from "@/server/auth";
import { exigirArea } from "@/server/auth/sessao";
import { PedidosDeTitular, RegistrarPedido } from "./pedidos";

export const metadata = { title: "Pedidos de titular – Sistema PMOC" };

type SP = Record<string, string | string[] | undefined>;
const BASE = "/adm/lgpd";

/**
 * TL-140 – Pedidos de titular (04 §4.5; 06 §2.5; AF-16). Template T-LIST + `Dialog` (doc 08 §7).
 * Abertos primeiro, pelo prazo; os a 3 dias ou menos do prazo aparecem destacados.
 */
export default async function PedidosDeTitularPage({
  searchParams,
}: {
  searchParams: Promise<SP>;
}) {
  const s = await exigirArea(["ADM"]);
  const sp = await searchParams;
  const deps = getAuth().deps;
  const pagina = typeof sp.pagina === "string" ? sp.pagina : null;
  const [r, usuarios] = await Promise.all([
    listarPedidosDeTitular(s.ctx, { pagina }, deps),
    listarUsuariosParaSelecao(s.ctx, deps),
  ]);
  const hoje = hojeEmSaoPaulo(new Date());
  const registrar = <RegistrarPedido usuarios={usuarios} hoje={hoje} />;

  return (
    <Page>
      <PageHeader
        titulo="Pedidos de titular"
        meta={`${r.total} ${r.total === 1 ? "pedido" : "pedidos"}`}
        acoes={registrar}
      />
      <PedidosDeTitular
        linhas={r.linhas.map((p) => ({ ...p, destaque: pedidoEmDestaque(p, hoje) }))}
        vazio={
          <EmptyState icone={ShieldCheck} titulo="Nenhum pedido registrado." acao={registrar} />
        }
        rodape={
          r.total > 0 && (
            <Pagination
              pagina={r.pagina}
              porPagina={PEDIDOS_POR_PAGINA}
              total={r.total}
              url={(p) => `${BASE}?pagina=${p}`}
            />
          )
        }
      />
    </Page>
  );
}
