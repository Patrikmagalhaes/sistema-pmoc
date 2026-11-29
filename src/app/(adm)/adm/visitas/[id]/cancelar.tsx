"use client";
import { Ban } from "lucide-react";
import { useRouter } from "next/navigation";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, Textarea } from "@/components/ui/field";
import { avisar } from "@/components/ui/toaster";
import { chamarAcao } from "@/lib/chamar-acao";
import { cancelarVisitaAction } from "../actions";

const CONFLITO = "Esta visita foi alterada por outra pessoa. Recarregue a página.";

/** TL-131 "Cancelar visita" (FL-10; RN-070, RN-075): confirmação (UF-09) com motivo opcional (UF-10). */
export function CancelarVisita({ id, rowVersion }: { id: string; rowVersion: number }) {
  const router = useRouter();
  return (
    <ConfirmDialog
      gatilho={{ rotulo: "Cancelar visita", icone: <Ban size={20} aria-hidden="true" /> }}
      titulo="Cancelar a visita?"
      efeito="O cancelamento é definitivo. As ocorrências saem desta visita e seguem o fluxo normal: podem ficar pendentes e entrar em outra visita. O técnico e o cliente são avisados."
      confirmar={{ rotulo: "Cancelar visita", carregando: "Cancelando…" }}
      onConfirmar={async (f) => {
        const motivo = String(f.get("motivo") ?? "").trim();
        const r = await chamarAcao(
          cancelarVisitaAction({ id, rowVersion, motivo: motivo || null }),
        );
        if (r.tipo === "conflito") return CONFLITO;
        if (r.tipo === "erro") return r.mensagem;
        avisar.sucesso("Visita cancelada.");
        router.refresh();
      }}
    >
      <Field id="motivo-cancelamento" label="Motivo" opcional>
        <Textarea name="motivo" rows={2} />
      </Field>
    </ConfirmDialog>
  );
}
