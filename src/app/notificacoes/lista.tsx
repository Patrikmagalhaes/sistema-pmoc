"use client";
import { CheckCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { avisar } from "@/components/ui/toaster";
import { chamarAcao } from "@/lib/chamar-acao";
import { cn } from "@/lib/cn";
import { formatarDataHora } from "@/lib/formato";
import { useHidratado } from "@/lib/use-hidratado";
import { abrirNotificacaoAction, marcarTodasComoLidasAction } from "./actions";

export interface NotificacaoNaTela {
  id: string;
  titulo: string;
  corpo: string;
  em: string;
  lida: boolean;
}

/**
 * TL-010 lista (doc 08 TL-010: lista de `ListCard`): não lida com ponto e texto em destaque. Abrir
 * marca como lida e leva à tela do recurso (FL-19 passo 3); sem destino, a lista só recarrega.
 */
export function ListaDeNotificacoes({ itens }: { itens: NotificacaoNaTela[] }) {
  const router = useRouter();
  const pronto = useHidratado();
  const [abrindo, setAbrindo] = useState<string | null>(null);

  async function abrir(id: string) {
    setAbrindo(id);
    try {
      const r = await chamarAcao(abrirNotificacaoAction({ id }));
      if (r.tipo !== "ok") {
        avisar.erro(r.tipo === "erro" ? r.mensagem : "Não foi possível abrir.");
        return;
      }
      if (r.dados.destino) router.push(r.dados.destino);
      else router.refresh();
    } finally {
      setAbrindo(null);
    }
  }

  return (
    <ul className="flex flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-1">
      {itens.map((n) => (
        <li key={n.id} className="border-b border-border-subtle last:border-b-0">
          <button
            type="button"
            disabled={!pronto || abrindo !== null}
            onClick={() => void abrir(n.id)}
            className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-surface-muted disabled:cursor-wait"
          >
            <span
              aria-hidden="true"
              className={cn(
                "mt-2 size-2 shrink-0 rounded-full",
                n.lida ? "bg-transparent" : "bg-action",
              )}
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className={cn("text-body text-text", !n.lida && "font-semibold")}>
                {n.titulo}
                {!n.lida && <span className="sr-only"> (não lida)</span>}
              </span>
              <span className="text-small text-text">{n.corpo}</span>
              <time dateTime={n.em} className="text-caption text-text-muted tabular-nums">
                {formatarDataHora(new Date(n.em))}
              </time>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** TL-010 "Marcar todas como lidas" (DFT-13): só aparece com não lidas. */
export function MarcarTodasComoLidas() {
  const router = useRouter();
  const pronto = useHidratado();
  const [enviando, setEnviando] = useState(false);
  return (
    <Button
      disabled={!pronto}
      loading={enviando}
      icon={<CheckCheck size={20} aria-hidden="true" />}
      onClick={async () => {
        setEnviando(true);
        try {
          const r = await chamarAcao(marcarTodasComoLidasAction());
          if (r.tipo !== "ok") return avisar.erro("Não foi possível marcar as notificações.");
          avisar.sucesso("Notificações marcadas como lidas.");
          router.refresh();
        } finally {
          setEnviando(false);
        }
      }}
    >
      {enviando ? "Marcando…" : "Marcar todas como lidas"}
    </Button>
  );
}
