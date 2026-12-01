"use client";
import { FileQuestion } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { buttonClasses } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Carregando, Skeleton } from "@/components/ui/skeleton";
import { MENSAGEM_FOTO } from "@/lib/execucao";
import { ErroNoAparelho, estadoNoAparelho } from "@/pwa/acoes";
import {
  type App,
  useAppPronto,
  useConectado,
  useConsulta,
  useSincronizacao,
} from "@/pwa/contexto";
import { lerMeta, type VisitaNoAparelho } from "@/pwa/db";
import {
  type DadosDaExecucao,
  dadosDaExecucao,
  type SituacaoDaExecucao,
  situacaoDaExecucao,
} from "@/pwa/execucao";
import { LinkDoApp } from "@/pwa/navegacao";
import { caminho } from "@/pwa/rotas";

export type Execucao =
  | { tipo: "CARREGANDO" }
  /** E-11.2: reatribuída, cancelada, finalizada ou fora da janela. */
  | { tipo: "FORA_DO_APARELHO" }
  | {
      tipo: "PRONTA";
      app: App;
      dados: DadosDaExecucao;
      situacao: SituacaoDaExecucao;
      estado: VisitaNoAparelho["estado"];
    };

/**
 * Dados da visita para TL-202 e TL-203, lidos do aparelho e atualizados ao vivo (04 TL-202
 * "Carregando": dados do aparelho de imediato).
 */
export function useExecucao(visitaId: string): Execucao {
  const app = useAppPronto();
  const conectado = useConectado();
  const sync = useSincronizacao();
  const lido = useConsulta(
    async (db) => ({
      dados: await dadosDaExecucao(db, visitaId),
      sincronizou: (await lerMeta<string>(db, "ultimaSincronizacao")) !== undefined,
    }),
    [visitaId],
  );
  if (!app || !lido) return { tipo: "CARREGANDO" };
  if (!lido.dados) {
    // Primeira abertura (link direto): a agenda ainda vem do servidor.
    if (!lido.sincronizou && (sync.emAndamento || (conectado && sync.falha === null))) {
      return { tipo: "CARREGANDO" };
    }
    return { tipo: "FORA_DO_APARELHO" };
  }
  return {
    tipo: "PRONTA",
    app,
    dados: lido.dados,
    situacao: situacaoDaExecucao(lido.dados),
    estado: estadoNoAparelho(lido.dados.visita),
  };
}

const linkPrimario = buttonClasses({ variant: "primary", size: "lg" });

/** E-11.2 (TL-201 a TL-204): "Esta visita não está mais com você." */
export function VisitaForaDoAparelho() {
  return (
    <EmptyState
      icone={FileQuestion}
      titulo="Esta visita não está mais com você."
      acao={
        <LinkDoApp href={caminho.minhasVisitas()} className={linkPrimario}>
          Ir para Minhas visitas
        </LinkDoApp>
      }
    />
  );
}

/** Registrar exige a visita iniciada (RN-080; RN-164): leva ao TL-201. (UI) */
export function VisitaNaoIniciada({ visitaId }: { visitaId: string }) {
  return (
    <Alert
      tom="info"
      titulo="Inicie a visita para registrar as atividades."
      acao={
        <LinkDoApp href={caminho.visita(visitaId)} className={linkPrimario}>
          Ir para a visita
        </LinkDoApp>
      }
    />
  );
}

export function ExecucaoCarregando() {
  return (
    <Carregando className="flex flex-col gap-4">
      <Skeleton className="h-8 w-3/4" />
      <Skeleton className="h-6 w-1/2" />
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-28 rounded-lg" />
      ))}
    </Carregando>
  );
}

/** Texto da tela para o que o aparelho recusou ao gravar (TL-203). */
export function mensagemDoAparelho(e: unknown): string {
  if (e instanceof ErroNoAparelho) {
    switch (e.codigo) {
      case "NAO_INICIADA":
        return "Inicie a visita para registrar as atividades.";
      case "VISITA_FORA_DO_APARELHO":
        return "Esta visita não está mais com você.";
      case "OBSERVACAO_VAZIA":
        return "A observação já enviada não pode ficar em branco."; // (UI)
      case "VALOR_INVALIDO":
        return "Valor fora do limite."; // (UI)
      case "COMPROVANTE_INCOMPLETO":
        return "Preencha o nome (3 a 120 caracteres) e a assinatura do responsável."; // (UI)
      case "FALTAM_ITENS":
        return "Complete os itens faltantes antes de coletar o comprovante."; // (UI)
      case "COMPROVANTE_ENVIADO":
        return "Esta visita já tem um comprovante enviado.";
      case "COMPROVANTE_EM_ENVIO":
        return "O comprovante está sendo enviado."; // (UI)
      case "FORMATO":
      case "TAMANHO":
      case "LIMITE":
        return MENSAGEM_FOTO[e.codigo];
      default:
        break;
    }
  }
  console.error("Gravação no aparelho", e);
  return "Não foi possível salvar no aparelho. Tente de novo."; // (UI)
}
