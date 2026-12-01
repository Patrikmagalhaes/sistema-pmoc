"use client";
import { useId, useRef, useState } from "react";
import { Assinatura, type ControleDaAssinatura } from "@/components/pwa/assinatura";
import { ActionBar, useTituloDaTela } from "@/components/pwa/moldura";
import { StatusBadge, Tag } from "@/components/status-badge";
import { Alert } from "@/components/ui/alert";
import { Button, buttonClasses } from "@/components/ui/button";
import { DescriptionList } from "@/components/ui/description-list";
import { Field, FieldError, Input } from "@/components/ui/field";
import { avisar } from "@/components/ui/toaster";
import {
  ASSINATURA_BYTES_MAX,
  type ConteudoDoComprovante,
  NOME_DO_RESPONSAVEL,
} from "@/lib/comprovante";
import { formatarData, formatarDataHora, formatarHora } from "@/lib/formato";
import { salvarComprovante } from "@/pwa/acoes";
import { base64DoBlob, conteudoDoComprovante, sha256DoConteudo } from "@/pwa/comprovante";
import { type App, useConsulta } from "@/pwa/contexto";
import { lerMeta } from "@/pwa/db";
import { estadoDeEnvio } from "@/pwa/envio";
import type { DadosDaExecucao } from "@/pwa/execucao";
import { LinkDoApp, voltar } from "@/pwa/navegacao";
import { caminho } from "@/pwa/rotas";
import { enviarDepoisDeGravar } from "@/pwa/sync/gatilhos";
import {
  ExecucaoCarregando,
  mensagemDoAparelho,
  useExecucao,
  VisitaForaDoAparelho,
  VisitaNaoIniciada,
} from "./execucao-comum";

interface Termo {
  versao: number;
  texto: string;
}

/**
 * TL-206 – Comprovante de visita (RN-189; 05 §6.9; AF-10): nome e assinatura do responsável presente,
 * sobre o conteúdo montado dos registros do aparelho. Funciona sem conexão; opcional para finalizar.
 */
export function Comprovante({ visitaId }: { visitaId: string }) {
  const e = useExecucao(visitaId);
  const local = useConsulta(
    async (db) => {
      const recibo = await db.receipts.where("visitaId").equals(visitaId).first();
      return {
        recibo,
        fila: recibo ? await db.outbox.where("alvoId").equals(recibo.id).toArray() : [],
        termo: await lerMeta<Termo>(db, "termo"),
      };
    },
    [visitaId],
  );
  const [refazendo, setRefazendo] = useState(false);
  useTituloDaTela(e.tipo === "PRONTA" ? e.dados.visita.local.nome : null);

  if (e.tipo === "CARREGANDO" || !local) return <ExecucaoCarregando />;
  if (e.tipo === "FORA_DO_APARELHO") return <VisitaForaDoAparelho />;
  const v = e.dados.visita;
  const titulo = <h1 className="text-h2 text-text">Comprovante de visita</h1>;
  const voltarAoTl204 = (
    <LinkDoApp
      href={caminho.finalizar(visitaId)}
      className={buttonClasses({ variant: "secondary", size: "lg" })}
    >
      Voltar para Revisar e finalizar
    </LinkDoApp>
  );

  const enviadoEm =
    local.recibo?.estado === "ENVIADO" ? local.recibo.enviadoEm : v.comprovanteEnviadoEm;
  if (enviadoEm) {
    return (
      <>
        {titulo}
        <Alert tom="success" acao={voltarAoTl204}>
          Comprovante enviado em {formatarDataHora(new Date(enviadoEm))}.
        </Alert>
      </>
    );
  }
  if (e.estado !== "EM_ANDAMENTO") {
    return (
      <>
        {titulo}
        <VisitaNaoIniciada visitaId={visitaId} />
      </>
    );
  }
  if (e.situacao.atividadesFeitas < e.situacao.atividadesTotal) {
    return (
      <>
        {titulo}
        <Alert
          tom="info"
          titulo="Complete os itens faltantes antes de coletar o comprovante."
          acao={voltarAoTl204}
        />
      </>
    );
  }

  const r = local.recibo;
  if (r?.estado === "PENDENTE" && !refazendo) {
    const emEnvio = local.fila.some((i) => i.estado !== "PENDENTE" || i.tentativas > 0);
    return (
      <>
        {titulo}
        <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4 shadow-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-h4 text-text">Comprovante salvo.</h2>
            <StatusBadge tipo="envio" valor={estadoDeEnvio(local.fila)} />
          </div>
          <DescriptionList
            itens={[
              { rotulo: "Responsável", valor: r.responsavel },
              { rotulo: "Assinado em", valor: formatarDataHora(new Date(r.assinadoEm)) },
            ]}
          />
        </section>
        <ActionBar>
          <Button
            size="lg"
            className="w-full"
            disabled={emEnvio}
            onClick={() => setRefazendo(true)}
          >
            Refazer
          </Button>
          {emEnvio && (
            <p className="text-small text-text-muted">O comprovante está sendo enviado.</p>
          )}
        </ActionBar>
      </>
    );
  }

  return (
    <>
      {titulo}
      {r?.estado === "INVALIDO" && (
        <Alert tom="danger">Não foi possível enviar o comprovante. Colete de novo.</Alert>
      )}
      <FormularioDoComprovante app={e.app} dados={e.dados} termo={local.termo ?? null} />
    </>
  );
}

function FormularioDoComprovante({
  app,
  dados,
  termo,
}: {
  app: App;
  dados: DadosDaExecucao;
  termo: Termo | null;
}) {
  const id = useId();
  const visitaId = dados.visita.id;
  // O que o responsável vê é o que entra no `sha256`: congelado ao abrir (fim = agora).
  const [conteudo] = useState<ConteudoDoComprovante>(() =>
    conteudoDoComprovante(dados, app.usuario.nome, new Date()),
  );
  const [nome, setNome] = useState("");
  const [temTraco, setTemTraco] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const assinatura = useRef<ControleDaAssinatura>(null);
  const nomeOk = nome.trim().length >= NOME_DO_RESPONSAVEL.min;
  const pronto = nomeOk && temTraco && termo !== null;

  async function confirmar() {
    if (!pronto || !termo || !assinatura.current) return;
    setSalvando(true);
    setErro(null);
    try {
      const png = await assinatura.current.paraPng();
      if (png.size > ASSINATURA_BYTES_MAX) {
        setErro("A assinatura ficou grande demais. Toque em Limpar e assine de novo."); // (UI)
        return;
      }
      await salvarComprovante(app.db, {
        visitaId,
        responsavel: nome,
        assinaturaPng: await base64DoBlob(png),
        conteudo,
        sha256: await sha256DoConteudo(conteudo),
        termoVersao: termo.versao,
      });
      enviarDepoisDeGravar(app.sincronizador);
      avisar.sucesso("Comprovante salvo.");
      voltar(caminho.finalizar(visitaId));
    } catch (e) {
      setErro(mensagemDoAparelho(e));
    } finally {
      setSalvando(false);
    }
  }

  const inicio = new Date(conteudo.inicio);
  return (
    <>
      <section className="rounded-lg border border-border bg-surface p-4 shadow-1">
        <DescriptionList
          itens={[
            { rotulo: "Data", valor: formatarData(inicio) },
            { rotulo: "Início", valor: formatarHora(inicio) },
            { rotulo: "Fim", valor: formatarHora(new Date(conteudo.fim)) },
            { rotulo: "Técnico", valor: conteudo.tecnico },
            { rotulo: "Local", valor: `${conteudo.local.nome} (${conteudo.local.codigo})` },
            { rotulo: "Endereço", valor: conteudo.local.endereco },
          ]}
        />
      </section>

      <section aria-labelledby={`${id}-eq`} className="flex flex-col gap-3">
        <h2 id={`${id}-eq`} className="text-h3 text-text">
          Equipamentos atendidos
        </h2>
        <ul className="flex flex-col gap-3">
          {conteudo.equipamentos.map((q) => (
            <li key={q.tag} className="rounded-lg border border-border bg-surface p-4 shadow-1">
              <h3 className="font-mono text-h4 text-text tabular-nums">{q.tag}</h3>
              <p className="text-small text-text-muted">{[q.tipo, q.ambiente].join(" · ")}</p>
              <ul className="mt-3 flex flex-col gap-2">
                {q.atividades.map((a, i) => (
                  // O conteúdo não tem id e o título pode repetir (pendência de outro mês, RN-064).
                  // biome-ignore lint/suspicious/noArrayIndexKey: lista congelada ao abrir a tela.
                  <li key={i} className="flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 break-words text-text">{a.titulo}</span>
                    <span className="flex flex-wrap gap-2">
                      {a.requerCorretiva && <Tag>Requer corretiva</Tag>}
                      <StatusBadge tipo="ocorrencia" valor={a.resultado} />
                    </span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        <p className="text-body text-text">
          Fotos: <span className="tabular-nums">{conteudo.fotos}</span>
        </p>
      </section>

      {termo ? (
        <p className="rounded-md border border-border bg-surface-muted p-4 whitespace-pre-line text-body text-text">
          {termo.texto}
        </p>
      ) : (
        <Alert tom="warning">
          O termo do comprovante ainda não está no aparelho. Conecte-se para baixar.
        </Alert>
      )}

      <Field id={`${id}-nome`} label="Nome do responsável">
        <Input
          value={nome}
          maxLength={NOME_DO_RESPONSAVEL.max}
          autoComplete="off"
          onChange={(ev) => setNome(ev.target.value)}
        />
      </Field>
      <div className="flex flex-col gap-2">
        <p className="text-body-strong text-text-label">Assinatura do responsável</p>
        <Assinatura
          ref={assinatura}
          rotulo="Área de assinatura do responsável"
          aoMudar={setTemTraco}
        />
      </div>
      <FieldError erro={erro} />

      <ActionBar>
        {!pronto && termo && (
          <p className="text-small text-text-muted">
            Preencha o nome e a assinatura do responsável.
          </p>
        )}
        <div className="flex gap-3">
          <Button size="lg" onClick={() => voltar(caminho.finalizar(visitaId))}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            size="lg"
            className="flex-1"
            disabled={!pronto}
            loading={salvando}
            onClick={() => void confirmar()}
          >
            {salvando ? "Salvando…" : "Confirmar"}
          </Button>
        </div>
      </ActionBar>
    </>
  );
}
