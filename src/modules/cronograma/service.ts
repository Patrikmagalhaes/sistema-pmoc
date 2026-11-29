import "server-only";
import { type FiltrosDoPainel, type GrupoDoPainel, LINHAS_POR_GRUPO } from "@/lib/painel";
import { can } from "@/modules/autorizacao";
import type { RequestContext } from "@/server/context";
import type { Database, Tx } from "@/server/db";
import type { OcorrenciaExistente, Recalculo } from "./domain/cronograma";
import * as repo from "./repo";

/**
 * Leitura e gravação das ocorrências para o recálculo depois da emissão (RN-032, RN-067, RN-068,
 * RN-183, RN-184). Sem conferência de permissão: quem chama (módulo `pmoc`) já conferiu e abriu a
 * transação.
 */

export type { OcorrenciaGravada, PendenciaNoPainel } from "./repo";

export function ocorrenciasDoPmocNaTransacao(
  tx: Tx,
  pmocId: string,
): Promise<OcorrenciaExistente[]> {
  return repo.ocorrenciasDoPmoc(tx, pmocId);
}

export function gravarRecalculoNaTransacao(
  tx: Tx,
  pmocId: string,
  r: Recalculo,
  agora: Date,
): ReturnType<typeof repo.gravarRecalculo> {
  return repo.gravarRecalculo(tx, pmocId, r, agora);
}

/**
 * J-01 (FL-18 passos 1 e 2): `PREVISTA` vencida → `PENDENTE` (RN-029) e a notificação agrupada por
 * local e mês para os ADMs (RN-106). Sem conferência de permissão: quem chama (o processamento diário,
 * como `SISTEMA`) já conferiu e abriu a transação.
 */
export async function marcarPendentesNaTransacao(
  tx: Tx,
  hoje: string,
): Promise<{ ocorrencias: number; grupos: number; notificacoes: number }> {
  const grupos = await repo.marcarPendentes(tx, hoje);
  const notificacoes = await repo.notificarPendencias(tx, grupos);
  return {
    ocorrencias: grupos.reduce((s, g) => s + g.quantidade, 0),
    grupos: grupos.length,
    notificacoes,
  };
}

export interface CronogramaDeps {
  db: Database;
}

/** TL-100 grupo "Ocorrências pendentes" (RN-108). Só ADM; os demais recebem grupo vazio. */
export async function listarPendenciasDoPainel(
  ctx: RequestContext,
  f: FiltrosDoPainel,
  deps: CronogramaDeps,
): Promise<GrupoDoPainel<repo.PendenciaNoPainel>> {
  if (!can(ctx, "pendencia.resolver")) return { total: 0, linhas: [] };
  return deps.db.withTransaction(ctx, (tx) => repo.pendenciasDoPainel(tx, f, LINHAS_POR_GRUPO));
}
