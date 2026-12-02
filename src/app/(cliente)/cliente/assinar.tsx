"use client";
import { FileSignature } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/field";
import { avisar } from "@/components/ui/toaster";
import { chamarAcao } from "@/lib/chamar-acao";
import { assinarDocumentoAction } from "./actions";

/** Erros em que a tela recarrega para mostrar o estado atual (E-17.1, E-17.2, E-17.3, E-17.4). */
const RECARREGA = new Set(["JA_ASSINADO", "RETIRADO", "DOCUMENTO_ATUALIZADO", "NAO_VIGENTE"]);

/**
 * TL-307 – Assinar documento (diálogo; FL-17 passos 3 a 7; RN-123). Mostra o documento, o assinante e
 * o texto do aceite (P5 [A VALIDAR]); "Confirmar assinatura" só com "Li o documento e concordo"
 * marcado (E-17.5). Evidências (data e hora, IP, user-agent, hash) são gravadas pelo servidor.
 */
export function AssinarDocumento({
  tipo,
  versaoId,
  sha256,
  documento,
  assinante,
  aceite,
}: {
  tipo: "PMOC" | "RELATORIO";
  versaoId: string;
  sha256: string;
  /** Ex.: "PMOC – Unidade Centro, versão 2". */
  documento: string;
  assinante: { nome: string; email: string };
  aceite: { texto: string; versao: string };
}) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [li, setLi] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const fechar = () => {
    if (enviando) return;
    setAberto(false);
    setLi(false);
    setErro(null);
  };

  async function confirmar() {
    setEnviando(true);
    setErro(null);
    const d = await chamarAcao(
      assinarDocumentoAction({
        tipo,
        versaoId,
        sha256,
        versaoDoAceite: aceite.versao,
        aceite: li,
      }),
    );
    setEnviando(false);
    if (d.tipo === "ok") {
      setAberto(false);
      avisar.sucesso("Documento assinado.");
      router.refresh();
      return;
    }
    const mensagem = d.tipo === "erro" ? d.mensagem : "Não foi possível concluir.";
    setErro(mensagem);
    if (d.tipo === "erro" && d.falha && RECARREGA.has(d.falha.codigo)) router.refresh();
  }

  return (
    <>
      <Button
        variant="primary"
        icon={<FileSignature size={20} aria-hidden="true" />}
        onClick={() => setAberto(true)}
      >
        Assinar
      </Button>
      <Dialog
        aberto={aberto}
        aoFechar={fechar}
        titulo="Assinar documento"
        largura="md"
        travado={enviando}
        onSubmit={() => li && !enviando && void confirmar()}
        rodape={
          <>
            <Button type="button" disabled={enviando} onClick={fechar}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={!li} loading={enviando}>
              {enviando ? "Registrando assinatura…" : "Confirmar assinatura"}
            </Button>
          </>
        }
      >
        {erro && <Alert tom="danger">{erro}</Alert>}
        <p>
          Você está assinando <strong>{documento}</strong>.
        </p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-small">
          <dt className="text-text-muted">Assinante</dt>
          <dd>{assinante.nome}</dd>
          <dt className="text-text-muted">E-mail</dt>
          <dd>{assinante.email}</dd>
        </dl>
        <div className="rounded-md border border-border bg-surface-muted p-4 text-small">
          {aceite.texto}
        </div>
        <Checkbox
          label="Li o documento e concordo"
          checked={li}
          disabled={enviando}
          onChange={(e) => setLi(e.target.checked)}
        />
      </Dialog>
    </>
  );
}
