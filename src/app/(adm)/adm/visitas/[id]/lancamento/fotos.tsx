"use client";
import { ImagePlus, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Tag } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { Field, FieldError, Input, Textarea } from "@/components/ui/field";
import { chamarAcao } from "@/lib/chamar-acao";
import { FOTO, LEGENDA_MAX, TEXTO_MAX } from "@/lib/execucao";
import { VERSAO_APP } from "@/lib/versao-app";
import { type FotoPreparada, prepararFoto } from "@/pwa/photos";
import { confirmarFotoAction, excluirFotoAction, prepararFotoAction } from "./actions";

/** Foto viva da visita na tela (`photo`), com o arquivo da miniatura (`/api/arquivos/:id`). */
export interface FotoNaTela {
  id: string;
  equipamentoId: string;
  arquivoId: string;
  legenda: string | null;
}

/** Formato que o navegador não consegue ler (UI; o app usa a câmera, aqui é arquivo do computador). */
const FORMATO = "Não foi possível ler a imagem. Use JPEG, PNG ou WebP.";

/**
 * Fotos do equipamento no TL-132 (RN-185; doc 08 `FileUpload`/`PhotoCapture` em desktop): a imagem é
 * convertida no navegador como no app (JPEG 1600 px, AF-17), enviada direto ao armazenamento
 * (SEG-50) e confirmada no servidor (SEG-53). Contador "{n}/10"; exclusão lógica com confirmação.
 */
export function FotosDoEquipamento({
  visitaId,
  equipamentoId,
  tag,
  fotos,
  exigeFoto,
  erro,
  aoAdicionar,
  aoExcluir,
}: {
  visitaId: string;
  equipamentoId: string;
  tag: string;
  fotos: FotoNaTela[];
  exigeFoto: boolean;
  erro: string | null;
  aoAdicionar: (f: FotoNaTela) => void;
  aoExcluir: (id: string) => void;
}) {
  const entrada = useRef<HTMLInputElement>(null);
  const [preparando, setPreparando] = useState(false);
  const [escolhida, setEscolhida] = useState<FotoPreparada | null>(null);
  const [problema, setProblema] = useState<string | null>(null);
  const n = fotos.length;
  const noLimite = n >= FOTO.porEquipamento;

  async function escolher(arquivo: File) {
    setProblema(null);
    setPreparando(true);
    try {
      setEscolhida(await prepararFoto(arquivo));
    } catch {
      setProblema(FORMATO);
    } finally {
      setPreparando(false);
      if (entrada.current) entrada.current.value = "";
    }
  }

  return (
    <section aria-label={`Fotos de ${tag}`} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-h4 text-text">Fotos</h3>
        <span className="text-small text-text-muted tabular-nums">
          {n}/{FOTO.porEquipamento}
        </span>
        {exigeFoto && <Tag tom="warning">Foto obrigatória</Tag>}
      </div>

      {n > 0 && (
        <ul className="flex flex-wrap gap-3">
          {fotos.map((f) => (
            <li key={f.id} className="flex w-24 flex-col gap-1">
              <a href={`/api/arquivos/${f.arquivoId}`} target="_blank" rel="noreferrer">
                {/* biome-ignore lint/performance/noImgElement: imagem privada servida pela rota de arquivos */}
                <img
                  src={`/api/arquivos/${f.arquivoId}`}
                  alt={f.legenda ?? `Foto de ${tag}`}
                  className="size-24 rounded-md border border-border object-cover"
                />
              </a>
              {f.legenda && (
                <span className="truncate text-caption text-text-muted" title={f.legenda}>
                  {f.legenda}
                </span>
              )}
              <ExcluirFoto id={f.id} aoExcluir={aoExcluir} />
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-col gap-1">
        <input
          ref={entrada}
          type="file"
          accept={FOTO.tiposAceitos.join(",")}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(ev) => {
            const f = ev.target.files?.[0];
            if (f) void escolher(f);
          }}
        />
        <Button
          size="sm"
          className="self-start"
          loading={preparando}
          disabled={noLimite}
          icon={<ImagePlus size={16} aria-hidden="true" />}
          onClick={() => entrada.current?.click()}
        >
          {preparando ? "Preparando…" : "Adicionar foto"}
        </Button>
        {noLimite && (
          <p className="text-small text-text-muted">Limite de 10 fotos por equipamento.</p>
        )}
        <FieldError erro={problema ?? erro} />
      </div>

      {escolhida && (
        <EnviarFoto
          visitaId={visitaId}
          equipamentoId={equipamentoId}
          foto={escolhida}
          aoFechar={() => setEscolhida(null)}
          aoEnviar={(f) => {
            aoAdicionar(f);
            setEscolhida(null);
          }}
        />
      )}
    </section>
  );
}

/** Prévia, legenda opcional e envio (preparar → PUT → confirmar). */
function EnviarFoto({
  visitaId,
  equipamentoId,
  foto,
  aoFechar,
  aoEnviar,
}: {
  visitaId: string;
  equipamentoId: string;
  foto: FotoPreparada;
  aoFechar: () => void;
  aoEnviar: (f: FotoNaTela) => void;
}) {
  const id = useId();
  const [legenda, setLegenda] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [previa, setPrevia] = useState<string | null>(null);

  useEffect(() => {
    const u = URL.createObjectURL(foto.miniatura);
    setPrevia(u);
    return () => URL.revokeObjectURL(u);
  }, [foto]);

  async function enviar() {
    setErro(null);
    setEnviando(true);
    try {
      const p = await chamarAcao(
        prepararFotoAction({
          visitaId,
          equipamentoId,
          tipo: foto.arquivo.type,
          tamanho: foto.arquivo.size,
          sha256: foto.sha256,
        }),
      );
      if (p.tipo !== "ok") {
        setErro(p.tipo === "erro" ? p.mensagem : "Recarregue a página.");
        return;
      }
      const { url, comprovante } = p.dados;
      // A URL do armazenamento local é do próprio sistema (mesmos cabeçalhos da SEG-29a).
      const local = url.startsWith("/");
      const put = await fetch(url, {
        method: "PUT",
        body: foto.arquivo,
        headers: {
          "content-type": foto.arquivo.type,
          ...(local ? { "x-app-version": VERSAO_APP } : {}),
        },
      });
      if (!put.ok) {
        setErro("A foto não foi enviada. Tente de novo.");
        return;
      }
      const c = await chamarAcao(
        confirmarFotoAction({ visitaId, equipamentoId, comprovante, legenda: legenda || null }),
      );
      if (c.tipo !== "ok") {
        setErro(c.tipo === "erro" ? c.mensagem : "Recarregue a página.");
        return;
      }
      aoEnviar({
        id: c.dados.id,
        arquivoId: c.dados.arquivoId,
        equipamentoId,
        legenda: legenda.trim() || null,
      });
    } catch {
      setErro("Não foi possível enviar a foto. Verifique a conexão e tente novamente.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Dialog
      aberto
      aoFechar={aoFechar}
      titulo="Adicionar foto"
      travado={enviando}
      onSubmit={() => void enviar()}
      rodape={
        <>
          <Button variant="secondary" disabled={enviando} onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="submit" variant="primary" loading={enviando}>
            {enviando ? "Enviando…" : "Enviar foto"}
          </Button>
        </>
      }
    >
      {previa && (
        // biome-ignore lint/performance/noImgElement: prévia local (blob) antes do envio
        <img src={previa} alt="Prévia da foto" className="max-h-64 self-center rounded-md" />
      )}
      <Field id={`${id}-legenda`} label="Legenda" opcional>
        <Input
          value={legenda}
          maxLength={LEGENDA_MAX}
          onChange={(ev) => setLegenda(ev.target.value)}
        />
      </Field>
      <FieldError erro={erro} />
    </Dialog>
  );
}

/** "Excluir foto" com confirmação (FE-H5.1) e motivo opcional (UF-10). */
function ExcluirFoto({ id, aoExcluir }: { id: string; aoExcluir: (id: string) => void }) {
  const campo = useId();
  return (
    <ConfirmDialog
      gatilho={{
        rotulo: "Excluir",
        variant: "tertiary",
        tamanho: "sm",
        alinhar: "inicio",
        icone: <Trash2 size={16} aria-hidden="true" />,
      }}
      titulo="Excluir a foto?"
      efeito="A foto sai da visita."
      confirmar={{ rotulo: "Excluir", carregando: "Excluindo…" }}
      onConfirmar={async (fd) => {
        const motivo = String(fd.get("motivo") ?? "");
        const r = await chamarAcao(excluirFotoAction({ fotoId: id, motivo: motivo || null }));
        if (r.tipo === "conflito") return "Esta foto foi alterada por outra pessoa. Recarregue.";
        if (r.tipo === "erro") return r.mensagem;
        aoExcluir(id);
        return null;
      }}
    >
      <Field id={campo} label="Motivo" opcional>
        <Textarea name="motivo" maxLength={TEXTO_MAX} />
      </Field>
    </ConfirmDialog>
  );
}
