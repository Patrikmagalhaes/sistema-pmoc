import "server-only";
import { type FiltrosDoPainel, type GrupoDoPainel, LINHAS_POR_GRUPO } from "@/lib/painel";
import { can } from "@/modules/autorizacao";
import type { RequestContext } from "@/server/context";
import type { Database, Tx } from "@/server/db";
import { DIAS_AGUARDANDO_ASSINATURA, diasAguardando } from "./domain/painel";
import * as repo from "./repo";

/**
 * Relatórios da visita (RF-24 a RF-26). Na Etapa 5, só os grupos do painel de pendências (TL-100);
 * geração, envio e assinatura entram na Etapa 8.
 */

export interface RelatoriosDeps {
  db: Database;
}

const vazio = { total: 0, linhas: [] };

/** TL-100 "Registradas sem relatório enviado" (RN-110). Só ADM. */
export async function listarRegistradasSemRelatorio(
  ctx: RequestContext,
  f: FiltrosDoPainel,
  deps: RelatoriosDeps,
): Promise<GrupoDoPainel<repo.RegistradaSemRelatorio>> {
  if (!can(ctx, "relatorio.escrever") || ctx.role !== "ADM") return vazio;
  return deps.db.withTransaction(ctx, (tx) =>
    repo.registradasSemRelatorio(tx, f, LINHAS_POR_GRUPO),
  );
}

export interface RelatorioAguardandoNaTela extends repo.RelatorioAguardando {
  dias: number;
}

/** TL-100 "Relatórios aguardando assinatura há mais de 7 dias" (RN-111). Só ADM. */
export async function listarRelatoriosAguardando(
  ctx: RequestContext,
  f: FiltrosDoPainel,
  deps: RelatoriosDeps,
  agora = new Date(),
): Promise<GrupoDoPainel<RelatorioAguardandoNaTela>> {
  if (!can(ctx, "relatorio.escrever") || ctx.role !== "ADM") return vazio;
  const limiteEnvio = new Date(agora.getTime() - DIAS_AGUARDANDO_ASSINATURA * 86_400_000);
  const r = await deps.db.withTransaction(ctx, (tx) =>
    repo.relatoriosAguardando(tx, f, limiteEnvio, LINHAS_POR_GRUPO),
  );
  return {
    ...r,
    linhas: r.linhas.map((l) => ({ ...l, dias: diasAguardando(l.enviadoEm, agora) })),
  };
}

/**
 * VR-1: ao ir para `REGISTRADA`, a visita ganha o relatório em rascunho (versão 1). Na transação de
 * quem finaliza (app do técnico, RN-086; painel do ADM, RN-090), que já conferiu a permissão.
 */
export function criarRascunhoNaTransacao(tx: Tx, visitaId: string, autorId: string): Promise<void> {
  return repo.criarRascunho(tx, visitaId, autorId);
}
