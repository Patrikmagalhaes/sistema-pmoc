import "server-only";
import { can } from "@/modules/autorizacao";
import type { RequestContext } from "@/server/context";
import type { Database } from "@/server/db";
import { codigoImpresso } from "./domain/codigo-verificacao";
import * as repo from "./repo";

/**
 * PMOC no portal do cliente (RF-14, RF-32.2, RF-32.4; FL-16, FL-17; TL-300, TL-302, TL-303).
 * Somente leitura e só o próprio `CLIENTE` (RN-161, RN-163); PMOC de outro cliente, em `RASCUNHO` ou
 * histórico nunca emitido não é encontrado (RN-147, RN-162). Assinar é do módulo `assinaturas`.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function doCliente(ctx: RequestContext): ctx is RequestContext & { clientId: string } {
  return (
    ctx.role === "CLIENTE" &&
    ctx.clientId !== null &&
    can(ctx, "pmoc.ler", { clientId: ctx.clientId })
  );
}

/** TL-302 e o bloco "Aguardando sua assinatura" da TL-300 (`soAguardando`). */
export async function pmocsDoPortal(
  ctx: RequestContext,
  f: { localId: string | null; soAguardando?: boolean },
  deps: { db: Database },
): Promise<repo.PmocDoPortal[] | null> {
  if (!doCliente(ctx)) return null;
  return deps.db.withTransaction(ctx, (tx) =>
    repo.pmocsDoPortal(tx, { localId: f.localId, soAguardando: Boolean(f.soAguardando) }),
  );
}

export interface VersaoDoPmocNoPortal extends repo.VersaoDoPortal {
  codigoImpresso: string;
}

export interface PmocNoPortal {
  pmoc: repo.PmocDoPortal;
  atual: VersaoDoPmocNoPortal;
  anteriores: VersaoDoPmocNoPortal[];
  /** TL-303 "Assinar" (RN-122): versão atual aguardando e PMOC ainda `EMITIDO` (E-17.4). */
  podeAssinar: boolean;
}

/** TL-303: cabeçalho, versão atual, versões anteriores com download e se pode assinar. */
export async function pmocDoPortal(
  ctx: RequestContext,
  pmocId: string,
  deps: { db: Database },
): Promise<PmocNoPortal | null> {
  if (!doCliente(ctx) || !UUID.test(pmocId)) return null;
  return deps.db.withTransaction(ctx, async (tx) => {
    const pmoc = await repo.pmocDoPortal(tx, pmocId);
    if (!pmoc || !can(ctx, "pmoc.ler", { clientId: ctx.clientId })) return null;
    const versoes = (await repo.versoesDoPortal(tx, pmocId)).map((v) => ({
      ...v,
      codigoImpresso: codigoImpresso(v.codigo),
    }));
    const atual = versoes.find((v) => v.atual);
    if (!atual) return null;
    return {
      pmoc,
      atual,
      anteriores: versoes.filter((v) => !v.atual),
      podeAssinar:
        pmoc.estado === "EMITIDO" &&
        atual.estado === "AGUARDANDO_ASSINATURA" &&
        can(ctx, "pmoc.assinar", { clientId: ctx.clientId }),
    };
  });
}
