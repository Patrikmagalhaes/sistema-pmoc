import "server-only";
import { hojeEmSaoPaulo } from "@/lib/hoje";
import { errosDaResolucao, MENSAGEM_LOTE, mesmoLote } from "@/lib/pendencias";
import { can } from "@/modules/autorizacao";
import type { RequestContext } from "@/server/context";
import type { Database } from "@/server/db";
import * as repo from "./repo";
import { resolverPendenciasSchema } from "./schemas";
import { ErroExecucao } from "./service";

/**
 * Resolução de pendências pelo ADM (RF-30; FL-15; RN-091; TL-134). Para cada ocorrência `PENDENTE`
 * do lote (mesma visita ou, sem visita, mesmo PMOC e mês): `OK` (data de execução obrigatória), `NOK`
 * ou `DISPENSAR` (observação obrigatória) criam o registro finalizado com
 * `source = 'RESOLUCAO_PENDENCIA'` e sem visita; `CANCELAR` leva a ocorrência a `NAO_PREVISTA`
 * (`PENDENCIA_CANCELADA`), com a observação no `audit_log.reason`. Tudo numa transação.
 *
 * `executed_on` do `NOK`/`DISPENSAR`: o CHECK do 03 §2.7 exige data em registro finalizado e a regra
 * só pede data no `OK`; grava-se a data da resolução (hoje em São Paulo). Interpretação registrada em
 * 04 §4.5 TL-134.
 */

const MENSAGEM = {
  SEM_PERMISSAO: "Só o administrador resolve pendências.",
  NAO_ENCONTRADA: "Ocorrência não encontrada.",
  ALTERADO: "Esta pendência foi alterada por outra pessoa. Recarregue a página.",
  CAMPOS: "Confira os campos.",
} as const;

export async function resolverPendencias(
  ctx: RequestContext,
  entrada: unknown,
  deps: { db: Database },
  agora = new Date(),
): Promise<{ resolvidas: number }> {
  if (ctx.role !== "ADM" || ctx.userId === null || !can(ctx, "pendencia.resolver")) {
    throw new ErroExecucao("SEM_PERMISSAO", 403, MENSAGEM.SEM_PERMISSAO);
  }
  const admId = ctx.userId;
  const p = resolverPendenciasSchema.safeParse(entrada);
  const ids = p.success ? p.data.itens.map((i) => i.ocorrenciaId) : [];
  if (!p.success || new Set(ids).size !== ids.length) {
    throw new ErroExecucao("DADOS_INVALIDOS", 422, MENSAGEM.CAMPOS);
  }
  const hoje = hojeEmSaoPaulo(agora);

  return deps.db.withTransaction(ctx, async (tx) => {
    const atuais = new Map(
      (await repo.pendenciasParaResolver(tx, ids)).map((o) => [o.ocorrenciaId, o]),
    );
    if (atuais.size !== ids.length) {
      throw new ErroExecucao("NAO_ENCONTRADA", 404, MENSAGEM.NAO_ENCONTRADA);
    }
    if (!mesmoLote([...atuais.values()])) {
      throw new ErroExecucao("DADOS_INVALIDOS", 422, MENSAGEM_LOTE); // E-15.3
    }
    const campos: Record<string, string> = {};
    for (const i of p.data.itens) {
      const o = atuais.get(i.ocorrenciaId);
      // E-15.4: já resolvida (por outro ADM ou pelo técnico) ou versão antiga na tela.
      if (o?.estado !== "PENDENTE" || o.rowVersion !== i.rowVersion) {
        throw new ErroExecucao("ALTERADO_POR_OUTRO", 409, MENSAGEM.ALTERADO);
      }
      const erros = errosDaResolucao(
        {
          acao: i.acao,
          dataDeExecucao: i.dataDeExecucao ?? null,
          valorMedido: i.valorMedido ?? null,
          observacao: i.observacao ?? null,
        },
        o.natureza,
        hoje,
      );
      for (const [campo, msg] of Object.entries(erros)) {
        campos[`itens.${i.ocorrenciaId}.${campo}`] = msg;
      }
    }
    if (Object.keys(campos).length > 0) {
      throw new ErroExecucao("DADOS_INVALIDOS", 422, MENSAGEM.CAMPOS, undefined, campos);
    }

    for (const i of p.data.itens) {
      const o = atuais.get(i.ocorrenciaId) as repo.PendenciaParaResolver;
      const observacao = i.observacao?.trim() ? i.observacao.trim() : null;
      let ok: boolean;
      if (i.acao === "CANCELAR") {
        await repo.definirMotivo(tx, observacao ?? ctx.reason);
        ok = await repo.cancelarPendencia(tx, { ...i, admId });
      } else {
        await repo.definirMotivo(tx, ctx.reason);
        ok = await repo.resolverComRegistro(tx, {
          ocorrenciaId: i.ocorrenciaId,
          natureza: o.natureza,
          resultado: i.acao === "OK" ? "OK" : "NOK",
          valorMedido: i.acao === "OK" || o.natureza === "MEDICAO" ? (i.valorMedido ?? null) : null,
          observacao,
          executadoEm: i.acao === "OK" ? (i.dataDeExecucao as string) : hoje,
          admId,
        });
      }
      if (!ok) throw new ErroExecucao("ALTERADO_POR_OUTRO", 409, MENSAGEM.ALTERADO);
    }
    return { resolvidas: p.data.itens.length };
  });
}
