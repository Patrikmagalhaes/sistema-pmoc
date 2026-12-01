"use client";
import { FileQuestion } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { LinkDoApp, useRota } from "@/pwa/navegacao";
import { caminho } from "@/pwa/rotas";
import { DetalheDaVisita } from "./detalhe-da-visita";
import { Envios } from "./envios";
import { MinhasVisitas } from "./minhas-visitas";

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
