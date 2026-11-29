import "server-only";
import type { Tx } from "@/server/db";
import type { OcorrenciaExistente, Recalculo } from "./domain/cronograma";
import * as repo from "./repo";

/**
 * Leitura e gravação das ocorrências para o recálculo depois da emissão (RN-032, RN-067, RN-068,
 * RN-183, RN-184). Sem conferência de permissão: quem chama (módulo `pmoc`) já conferiu e abriu a
 * transação.
 */

export type { OcorrenciaGravada } from "./repo";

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
