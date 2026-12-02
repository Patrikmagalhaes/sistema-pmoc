"use client";
import { CloudOff, Download, Eye, FileQuestion, Send, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ActionBar, useTituloDaTela } from "@/components/pwa/moldura";
import { StatusBadge } from "@/components/status-badge";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Field, Textarea } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { avisar } from "@/components/ui/toaster";
import { dataBr } from "@/lib/agenda";
import { formatarDataHora } from "@/lib/formato";
import type { RelatorioNaTela } from "@/modules/relatorios";
import { useAppPronto, useConectado } from "@/pwa/contexto";
import { apagarRascunho, gravarRascunho, lerRascunho, textoInicial } from "@/pwa/relatorio";
import { ErroDaApi } from "@/pwa/sync/api";

/** Textos do TL-205 (04 §4.5; E-12.x; FL-12 passo 6). */
const TEXTO = {
  VAZIO: "Gere o texto com IA ou escreva o relatório.",
  SEM_CONEXAO: "Conecte-se para continuar.",
  SUBSTITUI: "Gerar de novo substitui o texto atual.",
  ENVIAR: "O cliente receberá o relatório para assinar. Você não poderá editar depois.",
  GERANDO: "Gerando texto…",
  ENVIANDO: "Enviando…",
  NAO_ENVIOU: "Não foi possível enviar. Tente novamente.",
  DESCARTADO:
    "O relatório mudou no escritório depois da sua última edição. O texto abaixo é o do escritório.",
  ALTERADO: "O relatório foi alterado no escritório. Recarregue para ver a versão atual.",
} as const;

/** Espera da gravação no aparelho depois da última tecla (PW-01). */
const ESPERA_GRAVACAO_MS = 400;

type Carga =
  | { tipo: "carregando" }
  | { tipo: "nao-encontrado" }
  | { tipo: "erro" }
  | { tipo: "ok"; r: RelatorioNaTela };

/** Mensagem de uma falha da API nas ações do relatório. */
function mensagem(x: unknown, padrao: string): string {
  if (x instanceof ErroDaApi) {
    const f = x.falha;
    if (f.tipo === "RECUSADA") {
      return f.codigo === "ALTERADO_POR_OUTRO" ? TEXTO.ALTERADO : (f.mensagem ?? padrao);
    }
    if (f.tipo === "REDE") return TEXTO.SEM_CONEXAO;
    if (f.tipo === "SESSAO_EXPIRADA")
      return "Sua sessão expirou. Entre de novo. O texto está salvo.";
    if (f.tipo === "VERSAO_ANTIGA") return "Atualize o aplicativo para continuar.";
    if (f.tipo === "APARELHO_DE_OUTRO_USUARIO") return f.mensagem;
  }
  return padrao;
}

/** Abre ou baixa um PDF recebido da API. */
function abrirBlob(blob: Blob, nome: string | null) {
  const url = URL.createObjectURL(blob);
  if (nome) {
    const a = document.createElement("a");
    a.href = url;
    a.download = nome;
    a.click();
  } else {
    window.open(url, "_blank", "noopener");
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * TL-205 – Relatório da visita (técnico): gerar com IA, revisar, pré-visualizar e enviar (RF-24,
 * RF-25; FL-12). O texto em edição fica no aparelho (PW-01); gerar, pré-visualizar e enviar exigem
 * conexão (E-12.4). Só a visita que o técnico finalizou (RN-167); a finalizada pelo ADM é só leitura
 * (E-12.8).
 */
export function RelatorioDaVisita({ visitaId }: { visitaId: string }) {
  const app = useAppPronto();
  const conectado = useConectado();
  const [carga, setCarga] = useState<Carga>({ tipo: "carregando" });
  const [texto, setTexto] = useState("");
  const [rowVersion, setRowVersion] = useState(0);
  const [restantes, setRestantes] = useState(0);
  const [descartado, setDescartado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<null | "gerar" | "previa" | "enviar" | "pdf">(null);
  const [confirmar, setConfirmar] = useState<null | "gerar" | "enviar">(null);
  const espera = useRef<ReturnType<typeof setTimeout> | null>(null);
  const r = carga.tipo === "ok" ? carga.r : null;
  useTituloDaTela(r ? r.visita.localNome : "Relatório");

  async function carregar() {
    if (!app) return;
    try {
      const novo = await app.api.relatorio(visitaId);
      const v = novo.versao;
      const inicial = textoInicial(v ? await lerRascunho(app.db, visitaId) : null, {
        texto: v?.textoFinal ?? null,
        rowVersion: v?.rowVersion ?? 0,
      });
      if (inicial.descartado || v?.estado !== "RASCUNHO") await apagarRascunho(app.db, visitaId);
      setTexto(inicial.texto);
      setDescartado(inicial.descartado);
      setRowVersion(v?.rowVersion ?? 0);
      setRestantes(novo.geracoesRestantes);
      setErro(null);
      setCarga({ tipo: "ok", r: novo });
    } catch (x) {
      const naoEncontrado =
        x instanceof ErroDaApi && x.falha.tipo === "RECUSADA" && x.falha.status === 404;
      setCarga({ tipo: naoEncontrado ? "nao-encontrado" : "erro" });
    }
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: carrega ao abrir e ao reconectar.
  useEffect(() => {
    if (app && conectado && carga.tipo !== "ok") void carregar();
  }, [app, conectado]);

  useEffect(
    () => () => {
      if (espera.current) clearTimeout(espera.current);
    },
    [],
  );

  if (carga.tipo === "nao-encontrado") {
    return <EmptyState icone={FileQuestion} titulo="Não encontrado ou sem acesso." />;
  }
  if (!r) {
    if (!conectado) {
      return <EmptyState icone={CloudOff} titulo="Sem conexão." descricao={TEXTO.SEM_CONEXAO} />;
    }
    if (carga.tipo === "erro") {
      return (
        <ErrorState
          acao={
            <Button size="lg" onClick={() => void carregar()}>
              Tentar novamente
            </Button>
          }
        />
      );
    }
    return <Skeleton className="h-64" />;
  }

  const v = r.versao;
  const cabecalho = (
    <section className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-h2 text-text">Relatório da visita</h1>
        {v && <StatusBadge tipo="relatorio" valor={v.estado} />}
      </div>
      <p className="text-small text-text-muted">
        {r.visita.localNome}
        {r.visita.dataDeExecucao && ` · ${dataBr(r.visita.dataDeExecucao)}`}
      </p>
    </section>
  );

  if (!v) {
    return (
      <>
        {cabecalho}
        <EmptyState
          icone={FileQuestion}
          titulo="O relatório fica disponível depois que a visita é registrada."
        />
      </>
    );
  }

  const acoes = r.acoes;
  const vazio = texto.trim() === "";
  const semConexao = !conectado;

  function editar(novo: string) {
    setTexto(novo);
    if (!app) return;
    if (espera.current) clearTimeout(espera.current);
    espera.current = setTimeout(() => {
      void gravarRascunho(app.db, visitaId, { texto: novo, rowVersion });
    }, ESPERA_GRAVACAO_MS);
  }

  async function gerar() {
    if (!app) return;
    setConfirmar(null);
    setOcupado("gerar");
    setErro(null);
    try {
      const g = await app.api.gerarTexto({ visitaId, rowVersion });
      setRowVersion(g.rowVersion);
      setRestantes(g.geracoesRestantes);
      if (g.estado === "GERADA") {
        setTexto(g.texto);
        await apagarRascunho(app.db, visitaId);
      } else {
        setErro(g.mensagem); // E-12.1: o editor continua liberado
        if (texto !== (v?.textoFinal ?? "")) {
          await gravarRascunho(app.db, visitaId, { texto, rowVersion: g.rowVersion });
        }
      }
      setDescartado(false);
    } catch (x) {
      setErro(mensagem(x, "Não foi possível gerar o texto. Tente de novo ou escreva o texto."));
    } finally {
      setOcupado(null);
    }
  }

  async function previa() {
    if (!app) return;
    setOcupado("previa");
    setErro(null);
    try {
      abrirBlob(await app.api.previaDoRelatorio({ visitaId, texto }), null);
    } catch (x) {
      setErro(mensagem(x, "Não foi possível gerar a prévia. Tente novamente."));
    } finally {
      setOcupado(null);
    }
  }

  async function enviar() {
    if (!app) return;
    setOcupado("enviar");
    setErro(null);
    try {
      await app.api.enviarRelatorio({ visitaId, rowVersion, texto });
      await apagarRascunho(app.db, visitaId);
      setConfirmar(null);
      avisar.sucesso("Relatório enviado para assinatura do cliente.");
      setCarga({ tipo: "carregando" });
      await carregar();
    } catch (x) {
      setConfirmar(null);
      setErro(mensagem(x, TEXTO.NAO_ENVIOU)); // E-12.5: continua em rascunho
    } finally {
      setOcupado(null);
    }
  }

  async function baixar() {
    if (!app) return;
    setOcupado("pdf");
    setErro(null);
    try {
      abrirBlob(await app.api.pdfDoRelatorio(visitaId), `relatorio-v${v?.numero ?? 1}.pdf`);
    } catch (x) {
      setErro(mensagem(x, "Não foi possível baixar o PDF. Tente novamente."));
    } finally {
      setOcupado(null);
    }
  }

  // Enviado ou assinado (FL-12 passo 8), ou finalizada pelo ADM (E-12.8): só leitura.
  if (!acoes.editar) {
    return (
      <>
        {cabecalho}
        {erro && <Alert tom="danger">{erro}</Alert>}
        {v.enviadoEm && (
          <p className="text-body text-text">
            Enviado em {formatarDataHora(new Date(v.enviadoEm))}.
          </p>
        )}
        <section className="rounded-lg border border-border bg-surface p-4 shadow-1">
          <p className="whitespace-pre-wrap text-body text-text">{v.textoFinal ?? "—"}</p>
        </section>
        {acoes.baixarPdf && (
          <ActionBar>
            <Button
              size="lg"
              className="w-full"
              icon={<Download size={20} aria-hidden="true" />}
              loading={ocupado === "pdf"}
              disabled={semConexao}
              onClick={() => void baixar()}
            >
              Baixar PDF
            </Button>
            {semConexao && <p className="text-small text-text-muted">{TEXTO.SEM_CONEXAO}</p>}
          </ActionBar>
        )}
      </>
    );
  }

  const bloqueio = semConexao
    ? TEXTO.SEM_CONEXAO
    : vazio
      ? "Escreva ou gere o texto do relatório."
      : null;

  return (
    <>
      {cabecalho}
      {descartado && <Alert tom="warning">{TEXTO.DESCARTADO}</Alert>}
      {erro && <Alert tom="danger">{erro}</Alert>}

      <Field
        id="texto-relatorio"
        label="Texto do relatório"
        dica={vazio ? TEXTO.VAZIO : `Gerações com IA restantes: ${restantes}.`}
      >
        <Textarea
          rows={16}
          value={texto}
          disabled={ocupado === "gerar"}
          placeholder={ocupado === "gerar" ? TEXTO.GERANDO : undefined}
          onChange={(e) => editar(e.target.value)}
        />
      </Field>

      <div className="flex flex-col gap-3 pb-40">
        <Button
          size="lg"
          className="w-full"
          icon={<Sparkles size={20} aria-hidden="true" />}
          loading={ocupado === "gerar"}
          disabled={!acoes.gerar || semConexao || ocupado !== null}
          onClick={() => (vazio ? void gerar() : setConfirmar("gerar"))}
        >
          {ocupado === "gerar" ? TEXTO.GERANDO : "Gerar texto com IA"}
        </Button>
        {!acoes.gerar && (
          <p className="text-small text-text-muted">
            Limite de gerações atingido; escreva o texto manualmente.
          </p>
        )}
        <Button
          size="lg"
          variant="tertiary"
          className="w-full"
          icon={<Eye size={20} aria-hidden="true" />}
          loading={ocupado === "previa"}
          disabled={Boolean(bloqueio) || ocupado !== null}
          onClick={() => void previa()}
        >
          Pré-visualizar PDF
        </Button>
      </div>

      <ActionBar>
        <Button
          size="lg"
          variant="primary"
          className="w-full"
          icon={<Send size={20} aria-hidden="true" />}
          disabled={Boolean(bloqueio) || ocupado !== null}
          onClick={() => setConfirmar("enviar")}
        >
          Enviar para assinatura
        </Button>
        {bloqueio && <p className="text-small text-text-muted">{bloqueio}</p>}
      </ActionBar>

      <Dialog
        aberto={confirmar === "gerar"}
        aoFechar={() => setConfirmar(null)}
        titulo="Gerar o texto de novo?"
        rodape={
          <>
            <Button autoFocus onClick={() => setConfirmar(null)}>
              Voltar
            </Button>
            <Button variant="primary" onClick={() => void gerar()}>
              Gerar de novo
            </Button>
          </>
        }
      >
        <p className="max-w-prose text-text">{TEXTO.SUBSTITUI}</p>
      </Dialog>

      <Dialog
        aberto={confirmar === "enviar"}
        aoFechar={() => ocupado !== "enviar" && setConfirmar(null)}
        titulo="Enviar o relatório?"
        travado={ocupado === "enviar"}
        rodape={
          <>
            <Button autoFocus disabled={ocupado === "enviar"} onClick={() => setConfirmar(null)}>
              Voltar
            </Button>
            <Button variant="primary" loading={ocupado === "enviar"} onClick={() => void enviar()}>
              {ocupado === "enviar" ? TEXTO.ENVIANDO : "Enviar"}
            </Button>
          </>
        }
      >
        <p className="max-w-prose text-text">{TEXTO.ENVIAR}</p>
      </Dialog>
    </>
  );
}
