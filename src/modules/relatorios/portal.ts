import "server-only";
import type { PaginaDoPortal } from "@/lib/portal";
import { can } from "@/modules/autorizacao";
import { codigoImpresso } from "@/modules/pmoc";
import type { RequestContext } from "@/server/context";
import type { Database } from "@/server/db";
import * as repo from "./repo";

/**
 * Relatório da visita no portal do cliente (RF-26, RF-27, RF-32.3, RF-32.4; FL-16, FL-17; TL-300,
 * TL-304, TL-305). Somente leitura e só o próprio `CLIENTE` (RN-161); só aparecem versões enviadas
 * (RN-127, CA-25.1); a retirada some até ser reenviada (DFT-16). Assinar é do módulo `assinaturas`.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function doCliente(ctx: RequestContext): ctx is RequestContext & { clientId: string } {
  return (
    ctx.role === "CLIENTE" &&
    ctx.clientId !== null &&
    can(ctx, "relatorio.ler", { clientId: ctx.clientId })
  );
}

export interface FiltrosDeRelatorioNoPortal {
  localId: string | null;
  de: string | null;
  ate: string | null;
  estado: repo.EstadoNoPortal | null;
  pagina: number;
  porPagina: number;
}

/** TL-304 (CA-27.1) e os blocos da TL-300. */
export async function relatoriosDoPortal(
  ctx: RequestContext,
  f: FiltrosDeRelatorioNoPortal,
  deps: { db: Database },
): Promise<PaginaDoPortal<repo.RelatorioDoPortal> | null> {
  if (!doCliente(ctx)) return null;
  const r = await deps.db.withTransaction(ctx, (tx) =>
    repo.relatoriosDoPortal(tx, {
      localId: f.localId,
      de: f.de,
      ate: f.ate,
      estado: f.estado,
      limite: f.porPagina,
      deslocamento: (f.pagina - 1) * f.porPagina,
    }),
  );
  return { ...r, pagina: f.pagina, porPagina: f.porPagina };
}

export interface VersaoDoRelatorioNoPortal extends repo.VersaoNoPortal {
  codigoImpresso: string;
}

export interface RelatorioNoPortal {
  cabecalho: repo.CabecalhoNoPortal;
  /** Versão enviada mais recente (`null` só quando a única enviada foi retirada, E-17.2). */
  visivel: VersaoDoRelatorioNoPortal | null;
  /** Versões anteriores assinadas, com download (TL-305; RN-130). */
  anteriores: VersaoDoRelatorioNoPortal[];
  /** TL-305 "Assinar" (RN-122): a versão visível é a atual e está aguardando. */
  podeAssinar: boolean;
}

/** TL-305. Relatório nunca enviado ou de outro cliente: `null` (404, RN-162). */
export async function relatorioDoPortal(
  ctx: RequestContext,
  relatorioId: string,
  deps: { db: Database },
): Promise<RelatorioNoPortal | null> {
  if (!doCliente(ctx) || !UUID.test(relatorioId)) return null;
  return deps.db.withTransaction(ctx, async (tx) => {
    const cabecalho = await repo.cabecalhoNoPortal(tx, relatorioId);
    if (!cabecalho) return null;
    const versoes = (await repo.versoesNoPortal(tx, relatorioId)).map((v) => ({
      ...v,
      codigoImpresso: codigoImpresso(v.codigo),
    }));
    const [visivel = null, ...anteriores] = versoes;
    return {
      cabecalho,
      visivel,
      anteriores,
      podeAssinar:
        visivel !== null &&
        visivel.atual &&
        visivel.estado === "AGUARDANDO_ASSINATURA" &&
        can(ctx, "relatorio.assinar", { clientId: ctx.clientId }),
    };
  });
}
