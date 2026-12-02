"use client";
import { Download, FileText } from "lucide-react";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, buttonClasses } from "@/components/ui/button";
import { chamarAcao } from "@/lib/chamar-acao";
import { formatarHora } from "@/lib/formato";

type Resposta = { ok: true; arquivoId: string } | { ok: false; codigo: string; mensagem: string };

/**
 * "Baixar ficha atualizada" (RF-16.2; FL-09; RN-131) na TL-120 (ADM) e na TL-303 (cliente). Gera o PDF
 * no servidor e mostra o link para abrir: abrir aba nova depois de esperar a geração é bloqueado pelos
 * navegadores. Erro: E-09.4.
 */
export function BaixarFicha({
  pmocId,
  acao,
}: {
  pmocId: string;
  acao: (e: { pmocId: string }) => Promise<{ data?: Resposta; serverError?: string } | undefined>;
}) {
  const [gerando, setGerando] = useState(false);
  const [pronta, setPronta] = useState<{ id: string; em: Date } | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  async function gerar() {
    setGerando(true);
    setErro(null);
    const d = await chamarAcao(acao({ pmocId }));
    setGerando(false);
    if (d.tipo === "ok") setPronta({ id: d.dados.arquivoId, em: new Date() });
    else
      setErro(d.tipo === "erro" ? d.mensagem : "Não foi possível gerar a ficha. Tente novamente.");
  }

  return (
    <div className="flex flex-col items-stretch gap-2 sm:items-end">
      {pronta ? (
        <a
          href={`/api/arquivos/${pronta.id}`}
          target="_blank"
          rel="noopener"
          className={buttonClasses({ variant: "secondary" })}
        >
          <FileText size={18} aria-hidden="true" />
          Abrir a ficha gerada às {formatarHora(pronta.em)}
        </a>
      ) : (
        <Button
          type="button"
          loading={gerando}
          icon={<Download size={18} aria-hidden="true" />}
          onClick={() => void gerar()}
        >
          {gerando ? "Gerando a ficha…" : "Baixar ficha atualizada"}
        </Button>
      )}
      {erro && <Alert tom="danger">{erro}</Alert>}
    </div>
  );
}
