"use client";
import { CheckCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId } from "react";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, Textarea } from "@/components/ui/field";
import { avisar } from "@/components/ui/toaster";
import { chamarAcao } from "@/lib/chamar-acao";
import { TEXTO_MAX } from "@/lib/execucao";
import { resolverRevisaoAction } from "./actions";

/**
 * TL-100 "Marcar como resolvido" com observação (`resolution_note`; 04 §4.5 TL-100 complemento;
 * 03 §2.11): nada do aparelho é reaplicado; o ADM lança pelo painel, se precisar.
 */
export function ResolverRevisao({ id, rowVersion }: { id: string; rowVersion: number }) {
  const router = useRouter();
  const campo = useId();
  return (
    <ConfirmDialog
      gatilho={{
        rotulo: "Marcar como resolvido",
        variant: "secondary",
        tamanho: "sm",
        alinhar: "inicio",
        icone: <CheckCheck size={16} aria-hidden="true" />,
      }}
      titulo="Marcar como resolvido?"
      efeito="O item sai do painel. Nada do que veio do aparelho é aplicado agora: se precisar, lance o dado pela visita."
      confirmar={{ rotulo: "Marcar como resolvido", carregando: "Salvando…" }}
      destrutiva={false}
      onConfirmar={async (fd) => {
        const nota = String(fd.get("nota") ?? "");
        const r = await chamarAcao(resolverRevisaoAction({ id, rowVersion, nota }));
        if (r.tipo === "conflito") {
          return "Este item foi alterado por outra pessoa. Recarregue a página.";
        }
        if (r.tipo === "erro") return r.mensagem;
        avisar.sucesso("Item marcado como resolvido.");
        router.refresh();
        return null;
      }}
    >
      <Field
        id={campo}
        label="Observação"
        opcional
        dica="O que foi feito (ex.: lançado pela visita)."
      >
        <Textarea name="nota" maxLength={TEXTO_MAX} />
      </Field>
    </ConfirmDialog>
  );
}
