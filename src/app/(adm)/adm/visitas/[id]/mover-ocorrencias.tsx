"use client";
import { ListPlus, Split } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { avisar } from "@/components/ui/toaster";
import { chamarAcao } from "@/lib/chamar-acao";
import { useHidratado } from "@/lib/use-hidratado";
import { dividirVisitaAction, incluirPendenciasAction } from "../actions";
import { EscolhaDeOcorrencias, type OcorrenciaNaEscolha } from "../escolha-de-ocorrencias";

const CONFLITO = "Esta visita foi alterada por outra pessoa. Recarregue a página.";

/**
 * TL-131 "Dividir visita" (RN-062; E-10.6) e "Incluir pendências" (RN-064; D-06 a): diálogo com as
 * ocorrências por equipamento. Dividir leva as marcadas para uma visita nova do mesmo mês; incluir
 * traz as pendências marcadas para esta visita.
 */
export function MoverOcorrencias({
  modo,
  visitaId,
  rowVersion,
  itens,
}: {
  modo: "DIVIDIR" | "INCLUIR";
  visitaId: string;
  rowVersion: number;
  itens: OcorrenciaNaEscolha[];
}) {
  const router = useRouter();
  const pronto = useHidratado();
  const [aberto, setAberto] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [escolhidas, setEscolhidas] = useState<Set<string>>(new Set());
  const dividir = modo === "DIVIDIR";
  const vazio = dividir ? itens.length < 2 : itens.length === 0;
  const bloqueio = vazio
    ? dividir
      ? "A visita precisa de ao menos duas ocorrências para ser dividida."
      : "Nenhuma pendência deste PMOC pode entrar nesta visita."
    : null;

  async function enviar() {
    if (escolhidas.size === 0) {
      setErro(
        dividir
          ? "Escolha ao menos uma ocorrência para a nova visita."
          : "Escolha ao menos uma pendência.",
      );
      return;
    }
    if (dividir && escolhidas.size === itens.length) {
      setErro("Cada visita precisa de ao menos uma ocorrência."); // E-10.6
      return;
    }
    setEnviando(true);
    setErro(null);
    try {
      const dados = { id: visitaId, rowVersion, ocorrencias: [...escolhidas] };
      if (dividir) {
        const r = await chamarAcao(dividirVisitaAction(dados));
        if (r.tipo === "conflito") return setErro(CONFLITO);
        if (r.tipo === "erro") return setErro(r.campos?.ocorrencias ?? r.mensagem);
        setAberto(false);
        avisar.sucesso("Visita dividida. Esta é a nova visita.");
        router.push(`/adm/visitas/${r.dados.novaVisitaId}`);
        return;
      }
      const r = await chamarAcao(incluirPendenciasAction(dados));
      if (r.tipo === "conflito") return setErro(CONFLITO);
      if (r.tipo === "erro") return setErro(r.campos?.ocorrencias ?? r.mensagem);
      setAberto(false);
      avisar.sucesso(
        r.dados.incluidas === 1
          ? "Pendência incluída."
          : `${r.dados.incluidas} pendências incluídas.`,
      );
      router.refresh();
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-1 sm:items-end">
      <Button
        disabled={!pronto || Boolean(bloqueio)}
        title={bloqueio ?? undefined}
        icon={
          dividir ? (
            <Split size={20} aria-hidden="true" />
          ) : (
            <ListPlus size={20} aria-hidden="true" />
          )
        }
        onClick={() => {
          setEscolhidas(new Set());
          setErro(null);
          setAberto(true);
        }}
      >
        {dividir ? "Dividir visita" : "Incluir pendências"}
      </Button>
      <Dialog
        aberto={aberto}
        aoFechar={() => setAberto(false)}
        travado={enviando}
        largura="lg"
        titulo={dividir ? "Dividir visita" : "Incluir pendências"}
        onSubmit={enviar}
        rodape={
          <>
            <Button disabled={enviando} onClick={() => setAberto(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" loading={enviando}>
              {enviando
                ? "Salvando…"
                : dividir
                  ? `Mover ${escolhidas.size} para a nova visita`
                  : `Incluir ${escolhidas.size}`}
            </Button>
          </>
        }
      >
        {erro && <Alert tom="danger">{erro}</Alert>}
        <p className="max-w-prose text-text">
          {dividir
            ? "Marque o que vai para a nova visita, do mesmo mês de referência. O que ficar desmarcado continua nesta. Cada visita precisa de ao menos uma ocorrência."
            : "Marque as pendências deste PMOC que entram nesta visita. Elas saem da visita não iniciada em que estão, se houver, e continuam no mês previsto original. Se aquela visita ficar vazia, ela é excluída (a agendar) ou cancelada (agendada)."}
        </p>
        <EscolhaDeOcorrencias
          rotulo={dividir ? "Ocorrências da visita" : "Pendências do PMOC"}
          itens={itens}
          escolhidas={escolhidas}
          aoMudar={setEscolhidas}
        />
      </Dialog>
    </div>
  );
}
