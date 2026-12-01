"use client";
import { Camera, ImageIcon, ImagePlus, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { StatusBadge, Tag } from "@/components/status-badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, FieldError, Input, Select } from "@/components/ui/field";
import { avisar } from "@/components/ui/toaster";
import { cn } from "@/lib/cn";
import { FOTO, LEGENDA_MAX, MENSAGEM_FOTO } from "@/lib/execucao";
import { adicionarFoto, excluirFoto, limiteDeFotos } from "@/pwa/acoes";
import type { App } from "@/pwa/contexto";
import type { SituacaoDoEquipamento } from "@/pwa/execucao";
import { type FotoPreparada, ImagemIlegivel, prepararFoto } from "@/pwa/photos";
import { enviarDepoisDeGravar } from "@/pwa/sync/gatilhos";
import { mensagemDoAparelho } from "./execucao-comum";

/** Foto escolhida, já convertida, esperando legenda e vínculo (TL-203). */
interface Escolhida extends FotoPreparada {
  capturadaEm: string;
}

/**
 * Fotos do equipamento na visita (TL-203 "Fotos"; doc 08 `PhotoCapture`; RF-21.5; RN-185): "Câmera"
 * e "Galeria", conversão no aparelho (PW-05), legenda e vínculo opcionais à atividade, miniaturas
 * com o estado de envio (PW-03), contador "{n}/10" e exclusão com confirmação (FE-H5.1).
 */
export function FotosDoEquipamento({
  app,
  visitaId,
  s,
  editavel,
  erro,
}: {
  app: App;
  visitaId: string;
  s: SituacaoDoEquipamento;
  editavel: boolean;
  /** RN-185 revelado (TL-204 ou registro tocado): "sem foto". */
  erro: string | null;
}) {
  const [preparando, setPreparando] = useState(false);
  const [escolhida, setEscolhida] = useState<Escolhida | null>(null);
  const [excluir, setExcluir] = useState<string | null>(null);
  const [problema, setProblema] = useState<string | null>(null);
  const n = s.fotos.length;
  const noLimite = limiteDeFotos(n);
  const exigida = s.atividades.some((a) => a.aRegistrar && a.atividade.exigeFoto);

  async function escolher(arquivo: File) {
    setProblema(null);
    setPreparando(true);
    try {
      const pronta = await prepararFoto(arquivo);
      // Câmera: agora; galeria: quando a foto foi tirada (se o aparelho informar).
      const capturadaEm = new Date(arquivo.lastModified > 0 ? arquivo.lastModified : Date.now());
      setEscolhida({ ...pronta, capturadaEm: capturadaEm.toISOString() });
    } catch (e) {
      if (!(e instanceof ImagemIlegivel)) console.error("Conversão da foto", e);
      setProblema(MENSAGEM_FOTO.FORMATO);
    } finally {
      setPreparando(false);
    }
  }

  async function salvar(legenda: string, ocorrenciaId: string | null) {
    if (!escolhida) return;
    try {
      await adicionarFoto(app.db, {
        visitaId,
        equipamentoId: s.equipamento.id,
        ocorrenciaId,
        legenda,
        capturadaEm: escolhida.capturadaEm,
        arquivo: escolhida.arquivo,
        miniatura: escolhida.miniatura,
        sha256: escolhida.sha256,
      });
      setEscolhida(null);
      enviarDepoisDeGravar(app.sincronizador);
    } catch (e) {
      setEscolhida(null);
      setProblema(mensagemDoAparelho(e));
    }
  }

  async function confirmarExclusao() {
    if (!excluir) return;
    try {
      await excluirFoto(app.db, { visitaId, fotoId: excluir });
      enviarDepoisDeGravar(app.sincronizador);
      avisar.sucesso("Foto excluída.");
    } catch (e) {
      avisar.erro(mensagemDoAparelho(e));
    } finally {
      setExcluir(null);
    }
  }

  const titulo = `fotos-${s.equipamento.id}`;
  return (
    <section
      aria-labelledby={titulo}
      className={cn(
        "flex flex-col gap-3 rounded-lg border bg-surface p-4 shadow-1",
        erro ? "border-2 border-danger-solid" : "border-border",
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id={titulo} className="text-h4 text-text">
          Fotos
        </h2>
        <span className="text-small text-text-muted tabular-nums">
          {n}/{FOTO.porEquipamento}
        </span>
        {exigida && <Tag tom="warning">Foto obrigatória</Tag>}
      </div>
      <FieldError erro={erro} />

      {editavel && (
        <div className="flex flex-col gap-2">
          <div className="flex gap-3">
            <BotaoDeFoto
              rotulo="Câmera"
              icone={<Camera size={20} aria-hidden="true" />}
              camera
              desabilitado={noLimite || preparando}
              aoEscolher={(f) => void escolher(f)}
            />
            <BotaoDeFoto
              rotulo="Galeria"
              icone={<ImagePlus size={20} aria-hidden="true" />}
              desabilitado={noLimite || preparando}
              aoEscolher={(f) => void escolher(f)}
            />
          </div>
          {preparando && (
            <p role="status" className="text-small text-text-muted">
              Preparando foto…
            </p>
          )}
          {noLimite && <p className="text-small text-text-muted">{MENSAGEM_FOTO.LIMITE}</p>}
          <FieldError erro={problema} />
        </div>
      )}

      {n > 0 && (
        <ul className="grid grid-cols-3 gap-2">
          {s.fotos.map(({ foto, envio }) => {
            const atividade = s.atividades.find(
              (a) => a.atividade.ocorrenciaId === foto.ocorrenciaId,
            );
            return (
              <li key={foto.id} className="flex min-w-0 flex-col gap-1">
                <div className="relative">
                  <Miniatura blob={foto.miniatura} id={foto.id} />
                  <StatusBadge
                    tipo="envio"
                    valor={envio}
                    compacto
                    className="absolute top-1 left-1"
                  />
                  {editavel && (
                    <button
                      type="button"
                      aria-label="Excluir foto"
                      onClick={() => setExcluir(foto.id)}
                      className="absolute top-0 right-0 inline-flex size-12 items-start justify-end p-1"
                    >
                      <span className="inline-flex size-8 items-center justify-center rounded-full bg-surface text-danger-text shadow-1">
                        <Trash2 size={18} aria-hidden="true" />
                      </span>
                    </button>
                  )}
                </div>
                {(foto.legenda || atividade) && (
                  <p className="line-clamp-2 text-small break-words text-text-muted">
                    {[foto.legenda, atividade?.atividade.titulo].filter(Boolean).join(" · ")}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {escolhida && (
        <DialogoDaFoto
          escolhida={escolhida}
          atividades={s.atividades.map((a) => ({
            id: a.atividade.ocorrenciaId,
            titulo: a.atividade.titulo,
          }))}
          aoSalvar={salvar}
          aoDescartar={() => setEscolhida(null)}
        />
      )}

      <Dialog
        aberto={excluir !== null}
        aoFechar={() => setExcluir(null)}
        titulo="Excluir foto?"
        rodape={
          <>
            <Button autoFocus onClick={() => setExcluir(null)}>
              Voltar
            </Button>
            <Button variant="destructive" onClick={() => void confirmarExclusao()}>
              Excluir foto
            </Button>
          </>
        }
      >
        <p className="max-w-prose text-text">A foto sai do registro deste equipamento.</p>
      </Dialog>
    </section>
  );
}

/**
 * "Câmera" (`capture="environment"`) e "Galeria": `<input type="file">` nativo dentro do rótulo com
 * cara de botão `lg` (doc 08 `PhotoCapture`). `accept="image/*"`: no iPhone a foto pode vir em HEIC,
 * convertida para JPEG no aparelho (05 §6.10).
 */
function BotaoDeFoto({
  rotulo,
  icone,
  camera = false,
  desabilitado,
  aoEscolher,
}: {
  rotulo: string;
  icone: ReactNode;
  camera?: boolean;
  desabilitado: boolean;
  aoEscolher: (f: File) => void;
}) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      aria-disabled={desabilitado || undefined}
      className={cn(
        buttonClasses({ variant: "secondary", size: "lg" }),
        "flex-1 cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-focus-ring",
        desabilitado &&
          "pointer-events-none border-disabled-border bg-disabled-bg text-text-disabled",
      )}
    >
      <input
        id={id}
        type="file"
        accept="image/*"
        capture={camera ? "environment" : undefined}
        disabled={desabilitado}
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = ""; // a mesma foto pode ser escolhida de novo
          if (f) aoEscolher(f);
        }}
      />
      {icone}
      {rotulo}
    </label>
  );
}

/** URL temporária do `Blob` (miniatura ou prévia), liberada ao sair. */
function useUrlDoBlob(blob: Blob | null, chave: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: o conteúdo da foto não muda; cada leitura do banco traz outro `Blob` igual.
  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return;
    }
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [chave, blob === null]);
  return url;
}

/** 96×96 px, `object-cover` (doc 08). Foto vinda do servidor não traz miniatura: ícone. */
function Miniatura({ blob, id }: { blob: Blob | null; id: string }) {
  const url = useUrlDoBlob(blob, id);
  const classe = "aspect-square w-full rounded-md border border-border bg-surface-muted";
  if (!url) {
    return (
      <div className={cn(classe, "flex items-center justify-center text-text-muted")}>
        <ImageIcon size={32} aria-hidden="true" />
        <span className="sr-only">Foto enviada</span>
      </div>
    );
  }
  // biome-ignore lint/performance/noImgElement: `Blob` local (URL temporária), fora do otimizador do Next.
  return <img src={url} alt="" className={cn(classe, "object-cover")} />;
}

/** Legenda e vínculo opcionais antes de gravar (TL-203); "Descartar" não grava nada. */
function DialogoDaFoto({
  escolhida,
  atividades,
  aoSalvar,
  aoDescartar,
}: {
  escolhida: Escolhida;
  atividades: { id: string; titulo: string }[];
  aoSalvar: (legenda: string, ocorrenciaId: string | null) => Promise<void>;
  aoDescartar: () => void;
}) {
  const url = useUrlDoBlob(escolhida.arquivo, escolhida.sha256);
  const [legenda, setLegenda] = useState("");
  const [atividade, setAtividade] = useState("");
  const [salvando, setSalvando] = useState(false);
  const id = useId();
  return (
    <Dialog
      aberto
      aoFechar={aoDescartar}
      titulo="Nova foto"
      rodape={
        <>
          <Button onClick={aoDescartar} disabled={salvando}>
            Descartar
          </Button>
          <Button
            variant="primary"
            loading={salvando}
            onClick={async () => {
              setSalvando(true);
              await aoSalvar(legenda, atividade || null);
            }}
          >
            {salvando ? "Salvando…" : "Salvar foto"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {url && (
          // biome-ignore lint/performance/noImgElement: prévia de `Blob` local.
          <img
            src={url}
            alt="Prévia da foto"
            className="max-h-64 w-full rounded-md border border-border object-contain"
          />
        )}
        <Field id={`${id}-legenda`} label="Legenda" opcional>
          <Input
            value={legenda}
            maxLength={LEGENDA_MAX}
            onChange={(e) => setLegenda(e.target.value)}
          />
        </Field>
        <Field id={`${id}-atividade`} label="Atividade" opcional>
          <Select value={atividade} onChange={(e) => setAtividade(e.target.value)}>
            <option value="">Do equipamento</option>
            {atividades.map((a) => (
              <option key={a.id} value={a.id}>
                {a.titulo}
              </option>
            ))}
          </Select>
        </Field>
      </div>
    </Dialog>
  );
}
