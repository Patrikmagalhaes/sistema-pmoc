"use client";
import { FileQuestion, MapPin, Play } from "lucide-react";
import { useState } from "react";
import { ActionBar, useTituloDaTela } from "@/components/pwa/moldura";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { DescriptionList } from "@/components/ui/description-list";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Carregando, Skeleton } from "@/components/ui/skeleton";
import { dataBr, nomeDoMes } from "@/lib/agenda";
import { formatarTelefone } from "@/lib/formato";
import { hojeEmSaoPaulo } from "@/lib/hoje";
import { estadoNoAparelho, iniciarVisita } from "@/pwa/acoes";
import { permissaoOfflineVencida } from "@/pwa/aparelho";
import { useAppPronto, useConectado, useConsulta, useSincronizacao } from "@/pwa/contexto";
import { ESTADOS_PENDENTES, lerMeta } from "@/pwa/db";
import { estadoDeEnvio } from "@/pwa/envio";
import { LinkDoApp, navegar } from "@/pwa/navegacao";
import { caminho } from "@/pwa/rotas";
import { atividadesPorEquipamento, atrasada, enderecoCompleto, urlDoMapa } from "@/pwa/visitas";

/** TL-201 – Detalhe da visita (RF-20.2; FL-11 passos 2 e 3): conferir local e itens; iniciar. */
export function DetalheDaVisita({ visitaId }: { visitaId: string }) {
  const app = useAppPronto();
  const conectado = useConectado();
  const sync = useSincronizacao();
  const [confirmando, setConfirmando] = useState(false);
  const dados = useConsulta(
    async (db) => ({
      v: await db.visits.get(visitaId),
      fila: await db.outbox.where("visitaId").equals(visitaId).toArray(),
      sincronizou: (await lerMeta<string>(db, "ultimaSincronizacao")) !== undefined,
      vencida: await permissaoOfflineVencida(db),
    }),
    [visitaId],
  );
  useTituloDaTela(dados?.v ? dados.v.local.nome : null);

  if (!app || !dados) return <DetalheCarregando />;
  const { v } = dados;
  if (!v) {
    // Primeira abertura (link direto): a agenda ainda vem do servidor.
    if (!dados.sincronizou && (sync.emAndamento || (conectado && sync.falha === null))) {
      return <DetalheCarregando />;
    }
    // E-11.2: reatribuída, cancelada ou fora da janela.
    return (
      <EmptyState
        icone={FileQuestion}
        titulo="Esta visita não está mais com você."
        acao={
          <LinkDoApp
            href={caminho.minhasVisitas()}
            className="inline-flex h-12 items-center rounded-md bg-action px-4 text-body-strong text-text-on-action no-underline hover:no-underline"
          >
            Ir para Minhas visitas
          </LinkDoApp>
        }
      />
    );
  }

  const estado = estadoNoAparelho(v);
  const pendentes = dados.fila.filter((i) => ESTADOS_PENDENTES.includes(i.estado));
  const porEquipamento = atividadesPorEquipamento(v);
  // 05 §6.8: sem contato com o servidor depois da permissão offline, não inicia visita nova.
  const semPermissao = dados.vencida && !conectado;

  async function iniciar() {
    if (!app) return;
    await iniciarVisita(app.db, visitaId);
    setConfirmando(false);
    // PW-01: grava no aparelho e envia em seguida; sem rede, envia ao reconectar (gatilho `online`).
    if (navigator.onLine) void app.sincronizador.sincronizar();
    navegar(caminho.execucao(visitaId));
  }

  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 className="text-h2 break-words text-text">{v.local.nome}</h1>
        <p className="text-small text-text-muted">Local {v.local.codigo}</p>
        <div className="flex flex-wrap gap-2">
          <StatusBadge tipo="visita" valor={estado} tamanho="lg" />
          {atrasada(v, hojeEmSaoPaulo(new Date())) && (
            <StatusBadge tipo="visitaAtrasada" valor="ATRASADA" tamanho="lg" />
          )}
          {pendentes.length > 0 && (
            <StatusBadge tipo="envio" valor={estadoDeEnvio(pendentes)} tamanho="lg" />
          )}
        </div>
      </header>

      <section className="rounded-lg border border-border bg-surface p-4 shadow-1">
        <DescriptionList
          itens={[
            {
              rotulo: "Endereço",
              valor: enderecoCompleto(v.local),
              ajuda: (
                <a
                  href={urlDoMapa(v.local)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center gap-1 text-body-strong"
                >
                  <MapPin size={16} aria-hidden="true" />
                  Abrir endereço no mapa
                </a>
              ),
            },
            {
              rotulo: "Telefone do local",
              valor: v.local.telefone && (
                <a href={`tel:${v.local.telefone}`}>{formatarTelefone(v.local.telefone)}</a>
              ),
            },
            { rotulo: "Data", valor: dataBr(v.agenda.data) },
            { rotulo: "Horário", valor: v.agenda.horario },
            { rotulo: "Mês de referência", valor: nomeDoMes(v.mesReferencia.slice(0, 7)) },
          ]}
        />
      </section>

      <section aria-labelledby="equipamentos" className="flex flex-col gap-3">
        <h2 id="equipamentos" className="text-h3 text-text">
          Equipamentos ({v.equipamentos.length})
        </h2>
        <ul className="flex flex-col gap-3">
          {v.equipamentos.map((e) => {
            const atividades = porEquipamento.get(e.id) ?? [];
            return (
              <li key={e.id} className="rounded-lg border border-border bg-surface p-4 shadow-1">
                <h3 className="text-h4 text-text">{e.tag}</h3>
                <p className="text-small text-text-muted">{[e.tipo, e.grupo].join(" · ")}</p>
                <DescriptionList
                  className="mt-3"
                  itens={[
                    { rotulo: "Ambiente", valor: e.ambiente },
                    {
                      rotulo: "Marca e modelo",
                      valor: [e.marca, e.modelo].filter(Boolean).join(" "),
                    },
                  ]}
                />
                <p className="mt-3 text-small text-text-muted">Atividades previstas</p>
                <ul className="mt-1 list-disc pl-5 text-body text-text">
                  {atividades.map((a) => (
                    <li key={a.ocorrenciaId}>{a.titulo}</li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      </section>

      {(estado === "AGENDADA" || estado === "EM_ANDAMENTO") && (
        <ActionBar>
          {estado === "AGENDADA" ? (
            <>
              <Button
                variant="primary"
                size="lg"
                className="w-full"
                icon={<Play size={20} aria-hidden="true" />}
                disabled={semPermissao}
                onClick={() => setConfirmando(true)}
              >
                Iniciar visita
              </Button>
              {semPermissao && (
                <p className="text-small text-text-muted">Conecte-se para iniciar a visita.</p>
              )}
            </>
          ) : (
            <Button
              variant="primary"
              size="lg"
              className="w-full"
              onClick={() => navegar(caminho.execucao(visitaId))}
            >
              Continuar
            </Button>
          )}
        </ActionBar>
      )}

      <Dialog
        aberto={confirmando}
        aoFechar={() => setConfirmando(false)}
        titulo="Iniciar a visita?"
        rodape={
          <>
            <Button autoFocus onClick={() => setConfirmando(false)}>
              Voltar
            </Button>
            <Button variant="primary" onClick={() => void iniciar()}>
              Iniciar visita
            </Button>
          </>
        }
      >
        <p className="max-w-prose text-text">
          A visita passa para Em andamento e você começa a registrar as atividades.
        </p>
      </Dialog>
    </>
  );
}

function DetalheCarregando() {
  return (
    <Carregando className="flex flex-col gap-4">
      <Skeleton className="h-8 w-3/4" />
      <Skeleton className="h-6 w-1/3" />
      <Skeleton className="h-48 rounded-lg" />
      <Skeleton className="h-32 rounded-lg" />
    </Carregando>
  );
}
