"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Textarea } from "@/components/ui/field";
import { avisar } from "@/components/ui/toaster";
import { chamarAcao } from "@/lib/chamar-acao";
import { formatarDataHora } from "@/lib/formato";
import { registrarObservacaoAction } from "../actions";

export interface ObservacaoNaTela {
  id: string;
  versao: number;
  nota: string;
  criadaEm: string;
  autorNome: string | null;
}

/**
 * TL-120 aba "Versões e assinaturas": notas de acompanhamento do PMOC (`document_follow_up_note`) e
 * "Registrar observação" com a versão atual `AGUARDANDO_ASSINATURA` (RN-133). Não muda estado; o ADM
 * nunca assina pelo cliente. Mesmo cartão da TL-133.
 */
export function ObservacoesDoPmoc({
  pmocId,
  podeRegistrar,
  observacoes,
  max,
}: {
  pmocId: string;
  podeRegistrar: boolean;
  observacoes: ObservacaoNaTela[];
  max: number;
}) {
  const router = useRouter();
  const [nota, setNota] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  if (!podeRegistrar && observacoes.length === 0) return null;
  return (
    <Card titulo="Observações de acompanhamento">
      <div className="flex flex-col gap-4">
        {podeRegistrar && (
          <form
            className="flex flex-col gap-3"
            onSubmit={async (ev) => {
              ev.preventDefault();
              setErro(null);
              setEnviando(true);
              const d = await chamarAcao(registrarObservacaoAction({ pmocId, nota }));
              setEnviando(false);
              if (d.tipo === "erro") {
                setErro(d.campos?.nota ?? d.mensagem);
                return;
              }
              if (d.tipo === "ok") {
                avisar.sucesso("Observação registrada.");
                setNota("");
              }
              router.refresh();
            }}
          >
            <Field id="nota" label="Observação de acompanhamento" erro={erro}>
              <Textarea
                rows={2}
                maxLength={max}
                value={nota}
                onChange={(e) => setNota(e.target.value)}
              />
            </Field>
            <div>
              <Button type="submit" loading={enviando} disabled={nota.trim() === "" || enviando}>
                Registrar observação
              </Button>
            </div>
          </form>
        )}
        {observacoes.length > 0 && (
          <ul className="flex flex-col gap-3">
            {observacoes.map((o) => (
              <li key={o.id} className="flex flex-col gap-1">
                <span className="text-small text-text-muted">
                  {formatarDataHora(new Date(o.criadaEm))} · {o.autorNome ?? "—"} · versão{" "}
                  {o.versao}
                </span>
                <span className="whitespace-pre-wrap text-body text-text">{o.nota}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
