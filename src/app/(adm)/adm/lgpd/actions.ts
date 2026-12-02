"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { hojeEmSaoPaulo } from "@/lib/hoje";
import {
  ErroAcesso,
  type ExportacaoDoTitular,
  exportarDadosDoTitular,
  registrarPedidoDeTitular,
  responderPedidoDeTitular,
} from "@/modules/acesso";
import { sessionAction } from "@/server/action";
import { getAuth } from "@/server/auth";
import { origemAtual } from "@/server/auth/sessao";
import { gerarPdfDoTitular } from "@/server/pdf/titular";

/** Resultado das actions da TL-140: erro de regra com código estável e mensagem da tela. */
export type Resultado<T = object> =
  | ({ ok: true } & T)
  | { ok: false; codigo: string; mensagem: string; campos?: Record<string, string> };

async function executar<T extends object>(fn: () => Promise<T>): Promise<Resultado<T>> {
  try {
    const r = await fn();
    revalidatePath("/adm/lgpd");
    return { ok: true, ...r };
  } catch (e) {
    if (e instanceof ErroAcesso) {
      return { ok: false, codigo: e.codigo, mensagem: e.message, campos: e.campos };
    }
    throw e;
  }
}

/** TL-140 "Registrar pedido": cria em `ABERTO` com o prazo de LG-20. */
export const registrarPedidoAction = sessionAction
  .inputSchema(
    z.object({
      nome: z.string(),
      email: z.string(),
      usuarioId: z.string().nullish(),
      tipo: z.string(),
      recebidoEm: z.string(),
    }),
  )
  .action(async ({ parsedInput, ctx }) =>
    executar(async () => ({
      id: await registrarPedidoDeTitular(
        ctx.req,
        parsedInput,
        hojeEmSaoPaulo(new Date()),
        getAuth().deps,
      ),
    })),
  );

/** TL-140 "Concluir" / "Recusar": resposta obrigatória, `answered_on` = hoje. */
export const responderPedidoAction = sessionAction
  .inputSchema(
    z.object({
      id: z.uuid(),
      rowVersion: z.number().int(),
      desfecho: z.enum(["CONCLUIDO", "RECUSADO"]),
      resposta: z.string(),
    }),
  )
  .action(async ({ parsedInput, ctx }) =>
    executar(async () => {
      await responderPedidoDeTitular(
        ctx.req,
        parsedInput,
        hojeEmSaoPaulo(new Date()),
        getAuth().deps,
      );
      return {};
    }),
  );

/** Seções do PDF simples, na ordem do inventário (06 §2.2). */
function secoesDoPdf(e: ExportacaoDoTitular) {
  const d = e.dados;
  return [
    { titulo: "Cadastro", vazio: "—", registros: [d.cadastro] },
    { titulo: "Sessões ativas", vazio: "Nenhuma sessão ativa.", registros: d.sessoes },
    { titulo: "Eventos de segurança", vazio: "Nenhum evento.", registros: d.eventos },
    { titulo: "Assinaturas de documentos", vazio: "Nenhuma assinatura.", registros: d.assinaturas },
    { titulo: "Visitas", vazio: "Nenhuma visita.", registros: d.visitas },
    {
      titulo: "Registros de autoria (quantidade por tabela e ação)",
      vazio: "Nenhum registro.",
      registros: d.autoria,
    },
  ] as { titulo: string; vazio: string; registros: Record<string, unknown>[] }[];
}

/**
 * TL-140 "Exportar dados do usuário" (LG-20, LG-24; SEG-12): confere a senha, grava `EXPORT_TITULAR` e
 * devolve o JSON e o PDF simples. Nada fica guardado no sistema.
 */
export const exportarDadosAction = sessionAction
  .inputSchema(z.object({ pedidoId: z.uuid(), senha: z.string() }))
  .action(async ({ parsedInput, ctx }) =>
    executar(async () => {
      const e = await exportarDadosDoTitular(
        ctx.req,
        parsedInput,
        await origemAtual(),
        getAuth().deps,
      );
      const pdf = await gerarPdfDoTitular({
        geradoEm: new Date(e.geradoEm),
        titular: String(e.dados.cadastro.nome ?? ""),
        pedido: `Pedido recebido em ${e.pedido.recebidoEm}`,
        secoes: secoesDoPdf(e),
      });
      return {
        nomeBase: `dados-titular-${e.geradoEm.slice(0, 10)}`,
        json: JSON.stringify(e, null, 2),
        pdfBase64: pdf.toString("base64"),
      };
    }),
  );
