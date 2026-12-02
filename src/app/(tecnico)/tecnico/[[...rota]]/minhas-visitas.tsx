"use client";
import { CalendarPlus, ClipboardList, CloudOff } from "lucide-react";
import { useEffect, useState } from "react";
import { PuxarParaAtualizar } from "@/components/pwa/puxar-para-atualizar";
import { StatusBadge, Tag } from "@/components/status-badge";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { ListCard } from "@/components/ui/list-card";
import { Carregando, Skeleton } from "@/components/ui/skeleton";
import { Tabs } from "@/components/ui/tabs";
import { dataBr } from "@/lib/agenda";
import { formatarDataHora } from "@/lib/formato";
import { hojeEmSaoPaulo } from "@/lib/hoje";
import type { FinalizadasDoTecnico } from "@/modules/execucao";
import { estadoNoAparelho } from "@/pwa/acoes";
import { useAppPronto, useConectado, useConsulta, useSincronizacao } from "@/pwa/contexto";
import { ESTADOS_PENDENTES, lerMeta } from "@/pwa/db";
import { estadoDeEnvio, pendenteHaMuitoTempo } from "@/pwa/envio";
import { aoClicarNoLink, LinkDoApp, navegar } from "@/pwa/navegacao";
import { caminho } from "@/pwa/rotas";
import { atrasada, enderecoResumido, proximas } from "@/pwa/visitas";

const MENSAGEM_OFFLINE = "Sem conexão. Os dados estão salvos no aparelho.";

/** TL-200 – Minhas visitas (RF-20; FL-11 passo 1): abas Próximas e Finalizadas. */
export function MinhasVisitas({ aba }: { aba: "proximas" | "finalizadas" }) {
  return (
    <>
      <h1 className="sr-only">Minhas visitas</h1>
      <Tabs
        base="/tecnico"
        ativa={aba}
        rotulo="Visitas"
        abas={[
          { id: "proximas", rotulo: "Próximas" },
          { id: "finalizadas", rotulo: "Finalizadas" },
        ]}
        navegar={(href) => navegar(href, { substituir: true })}
      />
      {aba === "proximas" ? <Proximas /> : <Finalizadas />}
    </>
  );
}

const quando = (data: string, horario: string | null) =>
  `${dataBr(data)}${horario ? ` às ${horario}` : ""}`;

const equipamentos = (n: number) => (n === 1 ? "1 equipamento" : `${n} equipamentos`);

function CartoesCarregando() {
  return (
    <Carregando className="flex flex-col gap-3">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-24 rounded-lg" />
      ))}
    </Carregando>
  );
}

/** "Próximas": agenda guardada no aparelho (`AGENDADA` e `EM_ANDAMENTO`). */
function Proximas() {
  const app = useAppPronto();
  const conectado = useConectado();
  const sync = useSincronizacao();
  const [baixando, setBaixando] = useState(false);
  const dados = useConsulta(
    async (db) => ({
      visitas: await db.visits.toArray(),
      fila: await db.outbox.toArray(),
      ultima: await lerMeta<string>(db, "ultimaSincronizacao"),
    }),
    [],
  );
  if (!app || !dados) return <CartoesCarregando />;

  const lista = proximas(dados.visitas);
  const nuncaSincronizou = dados.ultima === undefined;
  if (nuncaSincronizou && lista.length === 0) {
    // Primeira abertura: a agenda ainda vem do servidor.
    if (sync.emAndamento || (conectado && sync.falha === null)) return <CartoesCarregando />;
    return (
      <ErrorState
        acao={
          <Button
            size="lg"
            disabled={!conectado}
            onClick={() => void app.sincronizador.sincronizar()}
          >
            Tentar novamente
          </Button>
        }
      />
    );
  }

  const hoje = hojeEmSaoPaulo(new Date());
  const falhou = conectado && (sync.falha === "REDE" || sync.falha === "SERVIDOR");
  const pendentes = dados.fila.filter((i) => ESTADOS_PENDENTES.includes(i.estado));

  return (
    <PuxarParaAtualizar aoAtualizar={() => app.sincronizador.sincronizar()}>
      <div className="flex flex-col gap-3">
        {pendenteHaMuitoTempo(pendentes, new Date()) && <AvisoDePendencia />}
        {(!conectado || falhou) && dados.ultima && (
          <p role="status" className="text-small text-text-muted">
            {falhou && "Não foi possível atualizar. "}
            Atualizado em {formatarDataHora(new Date(dados.ultima))}
          </p>
        )}
        {lista.length === 0 ? (
          <EmptyState icone={ClipboardList} titulo="Nenhuma visita agendada para você." />
        ) : (
          <ul className="flex flex-col gap-3">
            {lista.map((v) => {
              const href = caminho.visita(v.id);
              const daVisita = pendentes.filter((i) => i.visitaId === v.id);
              return (
                <li key={v.id}>
                  <ListCard
                    href={href}
                    aoClicar={aoClicarNoLink(href)}
                    titulo={`${v.local.nome} (${v.local.codigo})`}
                    estado={<StatusBadge tipo="visita" valor={estadoNoAparelho(v)} />}
                    metadados={
                      <>
                        <span className="block text-body-strong text-text">
                          {quando(v.agenda.data, v.agenda.horario)}
                        </span>
                        <span className="block">{enderecoResumido(v.local)}</span>
                        <span className="block">{equipamentos(v.equipamentos.length)}</span>
                      </>
                    }
                    etiquetas={
                      (atrasada(v, hoje) || daVisita.length > 0) && (
                        <>
                          {atrasada(v, hoje) && (
                            <StatusBadge tipo="visitaAtrasada" valor="ATRASADA" />
                          )}
                          {daVisita.length > 0 && (
                            <StatusBadge tipo="envio" valor={estadoDeEnvio(daVisita)} />
                          )}
                        </>
                      )
                    }
                  />
                </li>
              );
            })}
          </ul>
        )}
        {/* TL-207: o mesmo "Baixar mais 7 dias" aparece no fim da aba Próximas. */}
        <div className="flex flex-col gap-1 pt-2">
          <Button
            size="lg"
            icon={<CalendarPlus size={20} aria-hidden="true" />}
            disabled={!conectado}
            loading={baixando}
            onClick={async () => {
              setBaixando(true);
              try {
                await app.sincronizador.baixarMaisDias();
              } finally {
                setBaixando(false);
              }
            }}
          >
            Baixar mais 7 dias
          </Button>
          {!conectado && <p className="text-small text-text-muted">{MENSAGEM_OFFLINE}</p>}
        </div>
      </div>
    </PuxarParaAtualizar>
  );
}

/** 05 §6.4 e decisão C3 [A VALIDAR]: pendências há mais de 24 h. */
export function AvisoDePendencia() {
  return (
    <Alert
      tom="warning"
      titulo="Há envios esperando há mais de 24 horas."
      acao={
        <LinkDoApp href={caminho.envios()} className="text-body-strong">
          Ver envios pendentes
        </LinkDoApp>
      }
    >
      Abra o app com internet para enviar ao escritório.
    </Alert>
  );
}

/** Última lista vista nesta abertura do app (TL-200 Offline: "Atualizado em {hora}"). */
let guardada: { lista: FinalizadasDoTecnico["visitas"]; temMais: boolean; em: Date } | null = null;

/** "Finalizadas": visitas que o técnico finalizou (RN-165; B12); só com conexão (05 §6.2). */
function Finalizadas() {
  const app = useAppPronto();
  const conectado = useConectado();
  const [estado, setEstado] = useState<"carregando" | "erro" | "ok">(
    guardada ? "ok" : "carregando",
  );
  const [dados, setDados] = useState(guardada);
  const [pagina, setPagina] = useState(1);
  const [maisCarregando, setMaisCarregando] = useState(false);

  async function carregar(p: number) {
    if (!app) return;
    const r = await app.api.finalizadas(p);
    const lista = p === 1 ? r.visitas : [...(guardada?.lista ?? []), ...r.visitas];
    guardada = { lista, temMais: r.temMais, em: new Date() };
    setDados(guardada);
    setPagina(p);
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: recarrega ao abrir a aba e ao reconectar.
  useEffect(() => {
    if (!app || !conectado) return;
    let ativo = true;
    setEstado((e) => (guardada ? e : "carregando"));
    carregar(1)
      .then(() => ativo && setEstado("ok"))
      .catch(() => ativo && setEstado("erro"));
    return () => {
      ativo = false;
    };
  }, [app, conectado]);

  if (!dados) {
    if (!conectado) {
      return (
        <EmptyState
          icone={CloudOff}
          titulo="Sem conexão."
          descricao="As visitas finalizadas aparecem quando houver internet."
        />
      );
    }
    if (estado === "erro") {
      return (
        <ErrorState
          acao={
            <Button
              size="lg"
              onClick={() => {
                setEstado("carregando");
                carregar(1).then(
                  () => setEstado("ok"),
                  () => setEstado("erro"),
                );
              }}
            >
              Tentar novamente
            </Button>
          }
        />
      );
    }
    return <CartoesCarregando />;
  }

  return (
    <div className="flex flex-col gap-3">
      {(!conectado || estado === "erro") && (
        <p role="status" className="text-small text-text-muted">
          {conectado && "Não foi possível atualizar. "}
          Atualizado em {formatarDataHora(dados.em)}
        </p>
      )}
      {dados.lista.length === 0 ? (
        <EmptyState icone={ClipboardList} titulo="Nenhuma visita finalizada." />
      ) : (
        <ul className="flex flex-col gap-3">
          {dados.lista.map((v) => (
            <li key={v.id}>
              <ListCard
                titulo={`${v.local.nome} (${v.local.codigo})`}
                estado={<StatusBadge tipo="visita" valor="REGISTRADA" />}
                href={caminho.relatorio(v.id)}
                aoClicar={aoClicarNoLink(caminho.relatorio(v.id))}
                metadados={
                  <>
                    <span className="block text-body-strong text-text">
                      {dataBr(v.dataDeExecucao)}
                    </span>
                    <span className="block">
                      {[v.local.bairro, v.local.cidade].filter(Boolean).join(", ")}
                    </span>
                    <span className="block">{equipamentos(v.equipamentos)}</span>
                  </>
                }
                etiquetas={
                  v.relatorio === "RASCUNHO" && <Tag tom="warning">Relatório não enviado</Tag>
                }
              />
            </li>
          ))}
        </ul>
      )}
      {dados.temMais && (
        <Button
          size="lg"
          disabled={!conectado}
          loading={maisCarregando}
          onClick={async () => {
            setMaisCarregando(true);
            try {
              await carregar(pagina + 1);
            } catch {
              setEstado("erro");
            } finally {
              setMaisCarregando(false);
            }
          }}
        >
          Ver mais
        </Button>
      )}
    </div>
  );
}
