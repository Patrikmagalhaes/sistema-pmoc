"use client";
import { FileQuestion } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { LinkDoApp, useRota } from "@/pwa/navegacao";
import { caminho } from "@/pwa/rotas";
import { Comprovante } from "./comprovante";
import { DetalheDaVisita } from "./detalhe-da-visita";
import { Envios } from "./envios";
import { ExecucaoEquipamentos } from "./execucao-equipamentos";
import { MinhasVisitas } from "./minhas-visitas";
import { RegistroDoEquipamento } from "./registro-do-equipamento";
import { RelatorioDaVisita } from "./relatorio-da-visita";
import { RevisarEFinalizar } from "./revisar-e-finalizar";

/**
 * Telas do app do técnico (TL-200 a TL-207), escolhidas pela URL no navegador: trocar de tela não
 * vai ao servidor, então funciona sem rede (05 §6.3).
 */
export function AppDoTecnico() {
  const rota = useRota();
  switch (rota.tela) {
    case "TL-200":
      return <MinhasVisitas aba={rota.aba} />;
    case "TL-201":
      return <DetalheDaVisita key={rota.visitaId} visitaId={rota.visitaId} />;
    case "TL-202":
      return <ExecucaoEquipamentos key={rota.visitaId} visitaId={rota.visitaId} />;
    case "TL-203":
      // Chave por equipamento: o rascunho da tela não passa de um equipamento para o outro.
      return (
        <RegistroDoEquipamento
          key={`${rota.visitaId}/${rota.equipamentoId}`}
          visitaId={rota.visitaId}
          equipamentoId={rota.equipamentoId}
        />
      );
    case "TL-204":
      return <RevisarEFinalizar key={rota.visitaId} visitaId={rota.visitaId} />;
    case "TL-205":
      return <RelatorioDaVisita key={rota.visitaId} visitaId={rota.visitaId} />;
    case "TL-206":
      return <Comprovante key={rota.visitaId} visitaId={rota.visitaId} />;
    case "TL-207":
      return <Envios />;
    default:
      return <TelaNaoEncontrada />;
  }
}

/** 04 §1.2 `NAO_ENCONTRADO`. */
function TelaNaoEncontrada() {
  return (
    <EmptyState
      icone={FileQuestion}
      titulo="Não encontrado ou sem acesso."
      acao={
        <LinkDoApp
          href={caminho.minhasVisitas()}
          className="inline-flex h-12 items-center rounded-md bg-action px-4 text-body-strong text-text-on-action no-underline hover:no-underline"
        >
          Ir para o início
        </LinkDoApp>
      }
    />
  );
}
