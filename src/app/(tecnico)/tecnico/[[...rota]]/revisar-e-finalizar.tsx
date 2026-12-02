"use client";
import { CheckCircle2, ChevronRight, FileSignature } from "lucide-react";
import { useState } from "react";
import { ActionBar, useTituloDaTela } from "@/components/pwa/moldura";
import { Tag } from "@/components/status-badge";
import { Alert } from "@/components/ui/alert";
import { Button, buttonClasses } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { avisar } from "@/components/ui/toaster";
import { type Faltante, type FaltantesDaAtividade, MENSAGEM_FALTANTE } from "@/lib/execucao";
import { formatarDataHora } from "@/lib/formato";
import { useConectado, useConsulta } from "@/pwa/contexto";
import { ESTADOS_PENDENTES } from "@/pwa/db";
import type { SituacaoDaExecucao } from "@/pwa/execucao";
import { aoClicarNoLink, LinkDoApp, navegar } from "@/pwa/navegacao";
import { caminho } from "@/pwa/rotas";
import { ErroDaApi } from "@/pwa/sync/api";
import {
  ExecucaoCarregando,
  useExecucao,
  VisitaForaDoAparelho,
  VisitaNaoIniciada,
} from "./execucao-comum";

/** E-11.12 [A VALIDAR] (DFT-07). */
const SEM_CONEXAO = "Conecte-se para finalizar. Seus dados estão salvos.";

/** Um item faltante para a lista do TL-204 (do aparelho ou apontado pelo servidor, E-11.13). */
interface ItemFaltante {
  ocorrenciaId: string;
  equipamentoId: string;
  titulo: string;
  motivos: Faltante[];
}

/** Faltantes agrupados por equipamento, na ordem da visita (RN-051), juntando os do servidor. */
function faltantesPorEquipamento(
  s: SituacaoDaExecucao,
  doServidor: readonly FaltantesDaAtividade[],
): { tag: string; equipamentoId: string; itens: ItemFaltante[] }[] {
  const servidor = new Map(doServidor.map((f) => [f.ocorrenciaId, f.faltantes]));
  return s.equipamentos
    .map((e) => ({
      tag: e.equipamento.tag,
      equipamentoId: e.equipamento.id,
      itens: e.atividades.flatMap((a): ItemFaltante[] => {
        const motivos = [
          ...new Set([...a.faltantes, ...(servidor.get(a.atividade.ocorrenciaId) ?? [])]),
        ];
        return motivos.length > 0
          ? [
              {
                ocorrenciaId: a.atividade.ocorrenciaId,
                equipamentoId: e.equipamento.id,
                titulo: a.atividade.titulo,
                motivos,
              },
            ]
          : [];
      }),
    }))
    .filter((g) => g.itens.length > 0);
}

/**
 * TL-204 – Revisar e finalizar (FL-11 passos 8 a 12; RN-085 a RN-087; DFT-07): resumo, faltantes
 * com link ao item, comprovante (TL-206, opcional) e "Finalizar visita", só com tudo registrado,
 * tudo enviado e conexão.
 */
export function RevisarEFinalizar({ visitaId }: { visitaId: string }) {
  const e = useExecucao(visitaId);
  const conectado = useConectado();
  const recibo = useConsulta(
    (db) => db.receipts.where("visitaId").equals(visitaId).first(),
    [visitaId],
  );
  const [confirmando, setConfirmando] = useState(false);
  const [finalizando, setFinalizando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [doServidor, setDoServidor] = useState<FaltantesDaAtividade[]>([]);
  useTituloDaTela(e.tipo === "PRONTA" ? e.dados.visita.local.nome : null);

  if (e.tipo === "CARREGANDO") return <ExecucaoCarregando />;
  if (e.tipo === "FORA_DO_APARELHO") return <VisitaForaDoAparelho />;
  const { app, dados, situacao, estado } = e;
  const titulo = <h1 className="text-h2 text-text">Revisar e finalizar</h1>;
  if (estado !== "EM_ANDAMENTO") {
    return (
      <>
        {titulo}
        <VisitaNaoIniciada visitaId={visitaId} />
      </>
    );
  }

  const registradas = situacao.equipamentos.flatMap((q) =>
    q.atividades.filter((a) => a.aRegistrar),
  );
  const ok = registradas.filter((a) => a.registro?.resultado === "OK").length;
  const nok = registradas.filter((a) => a.registro?.resultado === "NOK").length;
  const fotos = situacao.equipamentos.reduce((n, q) => n + q.fotos.length, 0);
  const pendentes = dados.fila.filter((i) => ESTADOS_PENDENTES.includes(i.estado));
  const recusado = pendentes.some((i) => i.estado === "ERRO");
  const grupos = faltantesPorEquipamento(situacao, doServidor);
  const nFaltantes = grupos.reduce((n, g) => n + g.itens.length, 0);
  const localFaltando = situacao.atividadesFeitas < situacao.atividadesTotal;

  // FE-H5.2: o motivo de não poder finalizar fica visível.
  const bloqueio =
    nFaltantes > 0
      ? "Complete os itens que faltam para finalizar."
      : !conectado
        ? SEM_CONEXAO
        : recusado
          ? "Um envio foi recusado pelo escritório. Veja em Envios pendentes."
          : pendentes.length > 0
            ? "Aguarde o envio ao escritório para finalizar."
            : null;

  async function finalizar() {
    setFinalizando(true);
    setErro(null);
    try {
      await app.api.finalizar(visitaId);
      setConfirmando(false);
      avisar.sucesso("Visita finalizada.");
      // A visita sai do aparelho na sincronização (PW-08); "Concluído": vai para o TL-205 (04 §4.5).
      void app.sincronizador.sincronizar();
      // A aba "Finalizadas" fica por baixo do TL-205: o voltar leva a ela, não às telas de execução,
      // que não valem mais para uma visita finalizada (telaAcima do TL-205).
      navegar(caminho.minhasVisitas("finalizadas"), { substituir: true });
      navegar(caminho.relatorio(visitaId));
    } catch (x) {
      setConfirmando(false);
      setErro(mensagemDaFinalizacao(x));
      if (x instanceof ErroDaApi && x.falha.tipo === "RECUSADA") {
        // E-11.13: os itens apontados pelo servidor; a sincronização traz o que mudou no escritório.
        if (x.falha.codigo === "FALTANTES") setDoServidor(x.falha.faltantes ?? []);
        void app.sincronizador.sincronizar();
      }
    } finally {
      setFinalizando(false);
    }
  }

  return (
    <>
      {titulo}
      {erro && <Alert tom="danger">{erro}</Alert>}

      <section className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-surface p-4 shadow-1">
        <Numero rotulo="OK" valor={ok} />
        <Numero rotulo="NOK" valor={nok} />
        <Numero rotulo="Fotos" valor={fotos} />
        <Numero rotulo="Envios pendentes" valor={pendentes.length} />
      </section>

      <section aria-labelledby="faltantes" className="flex flex-col gap-3">
        <h2 id="faltantes" className="text-h3 text-text">
          {nFaltantes === 0
            ? "Nada faltando"
            : nFaltantes === 1
              ? "Falta 1 item"
              : `Faltam ${nFaltantes} itens`}
        </h2>
        {nFaltantes === 0 ? (
          <p className="flex items-center gap-2 text-body text-success-text">
            <CheckCircle2 size={20} aria-hidden="true" />
            Todas as atividades estão registradas.
          </p>
        ) : (
          grupos.map((g) => (
            <div
              key={g.equipamentoId}
              className="rounded-lg border border-border bg-surface p-4 shadow-1"
            >
              <h3 className="font-mono text-h4 text-text tabular-nums">{g.tag}</h3>
              <ul className="mt-2 flex flex-col">
                {g.itens.map((i) => {
                  const href = caminho.equipamento(visitaId, i.equipamentoId, i.ocorrenciaId);
                  return (
                    <li key={i.ocorrenciaId}>
                      <a
                        href={href}
                        onClick={aoClicarNoLink(href)}
                        className="flex min-h-12 items-center justify-between gap-3 py-2 text-text no-underline hover:no-underline"
                      >
                        <span className="min-w-0">
                          <span className="block break-words text-body-strong">{i.titulo}</span>
                          <span className="block text-small text-danger-text">
                            {i.motivos.map((m) => MENSAGEM_FALTANTE[m]).join(", ")}
                          </span>
                        </span>
                        <ChevronRight
                          size={20}
                          className="shrink-0 text-text-muted"
                          aria-hidden="true"
                        />
                      </a>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}
      </section>

      <SecaoDoComprovante
        visitaId={visitaId}
        recibo={recibo}
        enviadoNoServidor={dados.visita.comprovanteEnviadoEm}
        habilitado={!localFaltando}
      />

      <ActionBar>
        {bloqueio && (
          <p className="text-small text-text-muted">
            {bloqueio}
            {recusado && conectado && nFaltantes === 0 && (
              <>
                {" "}
                <LinkDoApp href={caminho.envios()}>Ver envios</LinkDoApp>
              </>
            )}
          </p>
        )}
        <Button
          variant="primary"
          size="lg"
          className="w-full"
          disabled={bloqueio !== null}
          onClick={() => setConfirmando(true)}
        >
          Finalizar visita
        </Button>
      </ActionBar>

      <Dialog
        aberto={confirmando}
        aoFechar={() => !finalizando && setConfirmando(false)}
        titulo="Finalizar a visita?"
        rodape={
          <>
            <Button autoFocus disabled={finalizando} onClick={() => setConfirmando(false)}>
              Voltar
            </Button>
            <Button variant="primary" loading={finalizando} onClick={() => void finalizar()}>
              {finalizando ? "Finalizando visita…" : "Finalizar visita"}
            </Button>
          </>
        }
      >
        <p className="max-w-prose text-text">
          Depois de finalizar você não altera mais os registros.
        </p>
      </Dialog>
    </>
  );
}

function Numero({ rotulo, valor }: { rotulo: string; valor: number }) {
  return (
    <div className="flex flex-col">
      <span className="text-small text-text-muted">{rotulo}</span>
      <span className="text-h2 text-text tabular-nums">{valor}</span>
    </div>
  );
}

/** TL-204 "Coletar comprovante" (TL-206; RN-189): opcional, com ou sem conexão. */
function SecaoDoComprovante({
  visitaId,
  recibo,
  enviadoNoServidor,
  habilitado,
}: {
  visitaId: string;
  recibo: { estado: "PENDENTE" | "ENVIADO" | "INVALIDO"; enviadoEm: string | null } | undefined;
  enviadoNoServidor: string | null;
  habilitado: boolean;
}) {
  const enviadoEm = recibo?.estado === "ENVIADO" ? recibo.enviadoEm : enviadoNoServidor;
  const href = caminho.comprovante(visitaId);
  const link = (rotulo: string) => (
    <LinkDoApp
      href={href}
      className={buttonClasses({ variant: "secondary", size: "lg", className: "w-full" })}
    >
      <FileSignature size={20} aria-hidden="true" />
      {rotulo}
    </LinkDoApp>
  );
  return (
    <section aria-labelledby="comprovante" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="comprovante" className="text-h3 text-text">
          Comprovante
        </h2>
        {!enviadoEm && <span className="text-small text-text-muted">(opcional)</span>}
        {recibo?.estado === "PENDENTE" && <Tag tom="warning">Comprovante não enviado</Tag>}
      </div>
      {enviadoEm ? (
        <p className="text-body text-text">
          Comprovante enviado em {formatarDataHora(new Date(enviadoEm))}.
        </p>
      ) : recibo?.estado === "INVALIDO" ? (
        <Alert tom="danger" acao={link("Coletar comprovante")}>
          Não foi possível enviar o comprovante. Colete de novo.
        </Alert>
      ) : recibo?.estado === "PENDENTE" ? (
        link("Ver comprovante")
      ) : habilitado ? (
        link("Coletar comprovante")
      ) : (
        <>
          <Button size="lg" className="w-full" disabled>
            Coletar comprovante
          </Button>
          <p className="text-small text-text-muted">
            Disponível quando todas as atividades estiverem registradas.
          </p>
        </>
      )}
    </section>
  );
}

/** Texto do erro ao finalizar (E-11.2, E-11.12 a E-11.14; os demais da UI). */
function mensagemDaFinalizacao(x: unknown): string {
  if (x instanceof ErroDaApi) {
    const f = x.falha;
    switch (f.tipo) {
      case "RECUSADA":
        return f.mensagem ?? "Não foi possível finalizar. Tente de novo.";
      case "REDE":
        return SEM_CONEXAO;
      case "SERVIDOR":
        return "O servidor não respondeu. Tente de novo em instantes.";
      case "SESSAO_EXPIRADA":
        return "Sua sessão expirou. Entre de novo para finalizar. Seus dados estão salvos.";
      case "VERSAO_ANTIGA":
        return "Atualize o aplicativo para finalizar.";
      case "APARELHO_DE_OUTRO_USUARIO":
        return f.mensagem;
    }
  }
  console.error("Finalização", x);
  return "Não foi possível finalizar. Tente de novo.";
}
