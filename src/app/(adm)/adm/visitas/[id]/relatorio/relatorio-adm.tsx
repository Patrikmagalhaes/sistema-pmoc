"use client";
import { Download, Eye, FileText, Send, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Conflito } from "@/components/conflito";
import { StatusBadge } from "@/components/status-badge";
import { Alert } from "@/components/ui/alert";
import { Button, buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { ConfirmDialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field, Textarea } from "@/components/ui/field";
import { avisar } from "@/components/ui/toaster";
import { chamarAcao } from "@/lib/chamar-acao";
import { formatarDataHora } from "@/lib/formato";
import type { RelatorioNaTela } from "@/modules/relatorios";
import {
  criarNovaVersaoAction,
  enviarRelatorioAction,
  gerarTextoAction,
  previaAction,
  registrarObservacaoAction,
  retirarAction,
  salvarTextoAction,
} from "./actions";

/** Textos da TL-133 (04 §4.5; E-12.x; os demais, da UI). */
const TEXTO = {
  VAZIO: "Gere o texto com IA ou escreva o relatório.",
  SUBSTITUI: "Gerar de novo substitui o texto atual.",
  ENVIAR: "O cliente receberá o relatório para assinar. Você não poderá editar depois.",
  GERANDO: "Gerando texto…",
  NAO_REGISTRADA: "O relatório fica disponível depois que a visita é registrada.",
} as const;

const quando = (iso: string | null) => (iso ? formatarDataHora(new Date(iso)) : "—");

/** Abre o PDF da prévia numa aba nova (DFT-09). */
function abrirPdf(base64: string) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function RelatorioDoPainel({ r }: { r: RelatorioNaTela }) {
  const router = useRouter();
  const v = r.versao;
  const [texto, setTexto] = useState(v?.textoFinal ?? "");
  const [salvo, setSalvo] = useState(v?.textoFinal ?? "");
  const [rowVersion, setRowVersion] = useState(v?.rowVersion ?? 0);
  const [restantes, setRestantes] = useState(r.geracoesRestantes);
  const [ocupado, setOcupado] = useState<null | "gerar" | "salvar" | "previa">(null);
  const [erro, setErro] = useState<string | null>(null);
  const [conflito, setConflito] = useState(false);
  const [nota, setNota] = useState("");
  const [erroNota, setErroNota] = useState<string | null>(null);

  if (!v || r.visita.estado !== "REGISTRADA") {
    return (
      <Card>
        <EmptyState
          titulo={TEXTO.NAO_REGISTRADA}
          icone={FileText}
          acao={
            r.visita.estado !== "CANCELADA" && (
              <Link href={`/adm/visitas/${r.visita.id}/lancamento`} className={buttonClasses({})}>
                Lançar manualmente
              </Link>
            )
          }
        />
      </Card>
    );
  }

  const editando = r.acoes.editar;
  const vazio = texto.trim() === "";
  const alterado = texto !== salvo;
  const visitaId = r.visita.id;

  async function gerar() {
    setOcupado("gerar");
    setErro(null);
    const d = await chamarAcao(gerarTextoAction({ visitaId, rowVersion }));
    setOcupado(null);
    if (d.tipo === "conflito") return setConflito(true);
    if (d.tipo === "erro") return setErro(d.mensagem);
    setRowVersion(d.dados.rowVersion);
    setRestantes(d.dados.geracoesRestantes);
    if (d.dados.estado === "GERADA") {
      setTexto(d.dados.texto);
      setSalvo(d.dados.texto);
      router.refresh();
    } else {
      setErro(d.dados.mensagem); // E-12.1: o editor continua liberado
    }
  }

  async function salvar() {
    setOcupado("salvar");
    setErro(null);
    const d = await chamarAcao(salvarTextoAction({ visitaId, rowVersion, texto }));
    setOcupado(null);
    if (d.tipo === "conflito") return setConflito(true);
    if (d.tipo === "erro") return setErro(d.mensagem);
    setRowVersion(d.dados.rowVersion);
    setSalvo(texto);
    avisar.sucesso("Texto salvo.");
  }

  async function previa() {
    setOcupado("previa");
    setErro(null);
    const d = await chamarAcao(previaAction({ visitaId, texto }));
    setOcupado(null);
    if (d.tipo === "erro") return setErro(d.mensagem);
    if (d.tipo === "ok") abrirPdf(d.dados.pdf);
  }

  /** Devolve a mensagem para o diálogo, ou nada (fecha). */
  async function confirmar(
    p: Promise<
      | {
          data?: { ok: true } | { ok: false; codigo: string; mensagem: string };
          serverError?: string;
        }
      | undefined
    >,
    sucesso: string,
  ): Promise<string | undefined> {
    const d = await chamarAcao(p);
    if (d.tipo === "conflito") {
      setConflito(true);
      return undefined;
    }
    if (d.tipo === "erro") return d.mensagem;
    avisar.sucesso(sucesso);
    router.refresh();
    return undefined;
  }

  return (
    <div className="flex flex-col gap-6">
      {conflito && <Conflito />}

      <Card
        titulo="Texto do relatório"
        descricao={
          editando
            ? `Gerações com IA restantes nesta versão: ${restantes}.`
            : v.enviadoEm
              ? `Enviado em ${quando(v.enviadoEm)}${v.enviadoPorNome ? ` por ${v.enviadoPorNome}` : ""}.`
              : undefined
        }
      >
        {editando ? (
          <div className="flex flex-col gap-4">
            {erro && <Alert tom="danger">{erro}</Alert>}
            <Field
              id="texto-relatorio"
              label="Texto do relatório"
              dica={vazio ? TEXTO.VAZIO : undefined}
            >
              <Textarea
                rows={18}
                value={texto}
                disabled={ocupado === "gerar"}
                placeholder={ocupado === "gerar" ? TEXTO.GERANDO : undefined}
                onChange={(e) => setTexto(e.target.value)}
              />
            </Field>
            <div className="flex flex-wrap items-start gap-3">
              {vazio ? (
                <Button
                  icon={<Sparkles size={16} aria-hidden="true" />}
                  loading={ocupado === "gerar"}
                  disabled={!r.acoes.gerar || ocupado !== null}
                  onClick={gerar}
                >
                  {ocupado === "gerar" ? TEXTO.GERANDO : "Gerar com IA"}
                </Button>
              ) : (
                <ConfirmDialog
                  gatilho={{
                    rotulo: ocupado === "gerar" ? TEXTO.GERANDO : "Gerar com IA",
                    variant: "secondary",
                    icone: <Sparkles size={16} aria-hidden="true" />,
                    bloqueio: r.acoes.gerar
                      ? null
                      : "Limite de gerações atingido; escreva o texto manualmente.",
                    alinhar: "inicio",
                  }}
                  titulo="Gerar o texto de novo?"
                  efeito={TEXTO.SUBSTITUI}
                  confirmar={{ rotulo: "Gerar de novo", carregando: TEXTO.GERANDO }}
                  destrutiva={false}
                  onConfirmar={async () => {
                    await gerar();
                  }}
                />
              )}
              <Button
                loading={ocupado === "salvar"}
                disabled={!alterado || ocupado !== null}
                onClick={salvar}
              >
                {ocupado === "salvar" ? "Salvando…" : "Salvar texto"}
              </Button>
              <Button
                variant="tertiary"
                icon={<Eye size={16} aria-hidden="true" />}
                loading={ocupado === "previa"}
                disabled={vazio || ocupado !== null}
                onClick={previa}
              >
                {ocupado === "previa" ? "Gerando prévia…" : "Pré-visualizar PDF"}
              </Button>
              <ConfirmDialog
                gatilho={{
                  rotulo: "Enviar para assinatura do cliente",
                  variant: "primary",
                  icone: <Send size={16} aria-hidden="true" />,
                  bloqueio: vazio
                    ? "Escreva ou gere o texto do relatório."
                    : ocupado
                      ? "Aguarde."
                      : null,
                  alinhar: "inicio",
                }}
                titulo="Enviar o relatório?"
                efeito={TEXTO.ENVIAR}
                confirmar={{ rotulo: "Enviar", carregando: "Enviando…" }}
                destrutiva={false}
                onConfirmar={() =>
                  confirmar(
                    enviarRelatorioAction({ visitaId, rowVersion, texto }),
                    "Relatório enviado para assinatura do cliente.",
                  )
                }
              />
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <p className="whitespace-pre-wrap text-body text-text">{v.textoFinal ?? "—"}</p>
            <div className="flex flex-wrap items-start gap-3">
              {r.acoes.retirar && (
                <ConfirmDialog
                  gatilho={{ rotulo: "Retirar de assinatura", alinhar: "inicio" }}
                  titulo="Retirar o relatório de assinatura?"
                  efeito="O relatório volta a rascunho e o cliente deixa de ver o botão de assinar. Depois de corrigir, envie de novo."
                  confirmar={{ rotulo: "Retirar", carregando: "Retirando…" }}
                  onConfirmar={(f) =>
                    confirmar(
                      retirarAction({
                        visitaId,
                        rowVersion: v.rowVersion,
                        motivo: String(f.get("motivo") ?? ""),
                      }),
                      "Relatório retirado de assinatura.",
                    )
                  }
                >
                  <Field id="motivo-retirada" label="Motivo" opcional>
                    <Textarea name="motivo" rows={2} maxLength={500} />
                  </Field>
                </ConfirmDialog>
              )}
              {r.acoes.criarNovaVersao && (
                <ConfirmDialog
                  gatilho={{
                    rotulo: "Criar nova versão para correção",
                    variant: "primary",
                    alinhar: "inicio",
                  }}
                  titulo="Criar nova versão?"
                  efeito="A versão assinada continua disponível. A nova versão começa em rascunho, com o texto atual, e precisa de nova assinatura do cliente."
                  confirmar={{ rotulo: "Criar nova versão", carregando: "Criando…" }}
                  destrutiva={false}
                  onConfirmar={() =>
                    confirmar(
                      criarNovaVersaoAction({ visitaId, rowVersion: v.rowVersion }),
                      "Nova versão criada.",
                    )
                  }
                />
              )}
            </div>
          </div>
        )}
      </Card>

      {v.ia.texto && (
        <Card titulo="Texto gerado pela IA">
          <details className="flex flex-col gap-2">
            <summary className="cursor-pointer text-body-strong text-text-label">
              Gerado em {quando(v.ia.geradoEm)} · modelo {v.ia.modelo} · prompt{" "}
              {v.ia.versaoDoPrompt}
            </summary>
            <p className="mt-3 whitespace-pre-wrap text-body text-text">{v.ia.texto}</p>
          </details>
        </Card>
      )}

      {(r.acoes.registrarObservacao || r.observacoes.length > 0) && (
        <Card titulo="Observações de acompanhamento">
          <div className="flex flex-col gap-4">
            {r.acoes.registrarObservacao && (
              <form
                className="flex flex-col gap-3"
                onSubmit={async (ev) => {
                  ev.preventDefault();
                  setErroNota(null);
                  const msg = await confirmar(
                    registrarObservacaoAction({ visitaId, nota }),
                    "Observação registrada.",
                  );
                  if (msg) setErroNota(msg);
                  else setNota("");
                }}
              >
                <Field id="nota" label="Observação de acompanhamento" erro={erroNota}>
                  <Textarea
                    rows={2}
                    maxLength={2000}
                    value={nota}
                    onChange={(e) => setNota(e.target.value)}
                  />
                </Field>
                <div>
                  <Button type="submit" disabled={nota.trim() === ""}>
                    Registrar observação
                  </Button>
                </div>
              </form>
            )}
            {r.observacoes.length > 0 && (
              <ul className="flex flex-col gap-3">
                {r.observacoes.map((o) => (
                  <li key={o.id} className="flex flex-col gap-1">
                    <span className="text-small text-text-muted">
                      {quando(o.criadaEm)} · {o.autorNome ?? "—"} · versão {o.versao}
                    </span>
                    <span className="whitespace-pre-wrap text-body text-text">{o.nota}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      )}

      <Card titulo="Versões">
        <DataTable
          embutida
          rotulo="Versões do relatório"
          linhas={r.versoes}
          chave={(x) => x.id}
          estado={{
            titulo: "Estado",
            celula: (x) => <StatusBadge tipo="relatorio" valor={x.estado} />,
          }}
          colunas={[
            { titulo: "Versão", celula: (x) => `v${x.numero}${x.atual ? " (atual)" : ""}` },
            {
              titulo: "Enviada",
              celula: (x) =>
                x.enviadoEm ? `${quando(x.enviadoEm)} · ${x.enviadoPorNome ?? "—"}` : "—",
            },
            {
              titulo: "Retirada",
              celula: (x) =>
                x.retiradoEm ? `${quando(x.retiradoEm)} · ${x.retiradoPorNome ?? "—"}` : "—",
            },
            {
              titulo: "Assinada",
              celula: (x) =>
                x.assinadoEm ? `${quando(x.assinadoEm)} · ${x.assinadoPorNome ?? "—"}` : "—",
            },
          ]}
          acao={{
            titulo: "PDF",
            celula: (x) =>
              x.pdfArquivoId ? (
                // Assinada: o PDF final com as evidências do cliente (RN-125; Etapa 9).
                <a
                  href={`/api/arquivos/${x.pdfAssinadoArquivoId ?? x.pdfArquivoId}`}
                  className={buttonClasses({ variant: "tertiary", size: "sm" })}
                >
                  <Download size={16} aria-hidden="true" />
                  {x.pdfAssinadoArquivoId ? "Baixar PDF assinado" : "Baixar PDF"}
                </a>
              ) : (
                "—"
              ),
          }}
        />
      </Card>
    </div>
  );
}
