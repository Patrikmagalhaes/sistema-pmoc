"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { avisar } from "@/components/ui/toaster";
import { chamarAcao } from "@/lib/chamar-acao";
import { criarVisitaAvulsaAction } from "../actions";
import { EscolhaDeOcorrencias, type OcorrenciaNaEscolha } from "../escolha-de-ocorrencias";

/** FL-10 visita avulsa, passo 2 (RN-063): marcar as ocorrências do mês e criar a visita. */
export function NovaVisitaAvulsa({
  localId,
  indice,
  itens,
}: {
  localId: string;
  indice: number;
  itens: OcorrenciaNaEscolha[];
}) {
  const router = useRouter();
  const [escolhidas, setEscolhidas] = useState<Set<string>>(new Set());
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function criar() {
    if (escolhidas.size === 0) return setErro("Escolha ao menos uma ocorrência.");
    setEnviando(true);
    setErro(null);
    try {
      const r = await chamarAcao(
        criarVisitaAvulsaAction({ localId, indice, ocorrencias: [...escolhidas] }),
      );
      if (r.tipo === "conflito") return setErro("Os dados mudaram. Recarregue a página.");
      if (r.tipo === "erro") return setErro(r.campos?.ocorrencias ?? r.mensagem);
      avisar.sucesso("Visita avulsa criada.");
      router.push(`/adm/visitas/${r.dados.id}`);
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Card
      titulo="Ocorrências do mês sem visita"
      descricao="Só aparecem as ocorrências previstas ou pendentes deste mês que não estão em outra visita."
      rodape={
        <Button variant="primary" loading={enviando} onClick={() => void criar()}>
          {enviando ? "Criando…" : `Criar visita com ${escolhidas.size}`}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        {erro && <Alert tom="danger">{erro}</Alert>}
        <EscolhaDeOcorrencias
          rotulo="Ocorrências do mês"
          itens={itens}
          escolhidas={escolhidas}
          aoMudar={setEscolhidas}
        />
      </div>
    </Card>
  );
}
