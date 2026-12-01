import { CheckCircle2, ChevronDown } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { StatusBadge } from "@/components/status-badge";
import { Alert } from "@/components/ui/alert";
import { buttonClasses } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Field, Input, Select } from "@/components/ui/field";
import { FilterBar, urlCom } from "@/components/ui/filter-bar";
import { Page, PageHeader } from "@/components/ui/page-header";
import { dataBr, mesDeReferencia } from "@/lib/agenda";
import { formatarData, formatarDataHora } from "@/lib/formato";
import { hojeEmSaoPaulo } from "@/lib/hoje";
import {
  destacarAAgendar,
  type FiltrosDoPainel,
  LINHAS_POR_GRUPO,
  ROTULO_MOTIVO_DE_REVISAO,
  ROTULO_OPERACAO_DE_SYNC,
} from "@/lib/painel";
import {
  listarClientesParaSelecao,
  listarContratosAVencer,
  listarLocaisDoCliente,
} from "@/modules/clientes";
import { listarPendenciasDoPainel } from "@/modules/cronograma";
import { obterConfiguracao } from "@/modules/empresa";
import { listarAparelhosComEnvioPendente, listarRevisoesDaSincronizacao } from "@/modules/execucao";
import { listarPmocsSemAssinatura } from "@/modules/pmoc";
import { listarRegistradasSemRelatorio, listarRelatoriosAguardando } from "@/modules/relatorios";
import { listarAgenda, listarTecnicosAtivos } from "@/modules/visitas";
import { empresaDeps } from "@/server/arquivos";
import { exigirArea } from "@/server/auth/sessao";
import { getDatabase } from "@/server/db";
import { ResolverRevisao } from "./resolver-revisao";

export const metadata = { title: "Painel de pendências – Sistema PMOC" };

type SP = Record<string, string | string[] | undefined>;
const um = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : null);
const uuid = (v: string | null) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
const data = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const BASE = "/adm";

/** Grupo do painel (04 TL-100): contagem no título; vazio fica recolhido com 0. */
function Grupo({
  id,
  titulo,
  total,
  mostrados,
  verTodos,
  children,
}: {
  id: string;
  titulo: string;
  total: number;
  mostrados: number;
  verTodos?: { href: string; rotulo: string };
  children: ReactNode;
}) {
  return (
    <details
      id={id}
      open={total > 0}
      className="group rounded-lg border border-border bg-surface shadow-1"
    >
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 px-4 md:px-6 [&::-webkit-details-marker]:hidden">
        <h2 className="text-h3 text-text">
          {titulo}{" "}
          <span className="ml-1 rounded-full bg-surface-muted px-2 text-body text-text-label tabular-nums">
            {total}
          </span>
        </h2>
        <ChevronDown
          size={20}
          aria-hidden="true"
          className="shrink-0 text-text-muted transition-transform group-open:rotate-180"
        />
      </summary>
      {total > 0 && (
        <div className="flex flex-col gap-3 px-4 pb-4 md:px-6 md:pb-6">
          {children}
          {(total > mostrados || verTodos) && (
            <p className="flex flex-wrap items-center gap-3 text-small text-text-muted">
              {total > mostrados && `Mostrando ${mostrados} de ${total}.`}
              {verTodos && <Link href={verTodos.href}>{verTodos.rotulo}</Link>}
            </p>
          )}
        </div>
      )}
    </details>
  );
}

/**
 * TL-100 – Painel de pendências (RF-28; FL-18 passo 4; FL-20): tela inicial do ADM. Filtros do RN-117
 * na URL e um grupo por regra (RN-108 a RN-115), cada um levando à tela que resolve, mais os blocos
 * de sincronização (04 §4.5 TL-100 complemento; AF-03). "Resolver selecionadas" (TL-134) é da Etapa 7.
 */
export default async function PainelPage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await exigirArea(["ADM"]);
  const sp = await searchParams;
  const deps = { db: getDatabase() };
  const agora = new Date();
  const hoje = hojeEmSaoPaulo(agora);
  const f: FiltrosDoPainel = {
    clienteId: uuid(um(sp.cliente)),
    localId: uuid(um(sp.local)),
    tecnicoId: uuid(um(sp.tecnico)),
    de: data(um(sp.de)),
    ate: data(um(sp.ate)),
  };
  // Local só vale junto do cliente (lista dependente, RN-117).
  if (!f.clienteId) f.localId = null;

  const [
    config,
    clientes,
    locais,
    tecnicos,
    pendencias,
    atrasadas,
    semRelatorio,
    aguardando,
    pmocs,
    contratos,
    aAgendar,
    revisoes,
    aparelhos,
  ] = await Promise.all([
    obterConfiguracao(s.ctx, empresaDeps(), agora),
    listarClientesParaSelecao(s.ctx, deps),
    f.clienteId ? listarLocaisDoCliente(s.ctx, f.clienteId, deps) : [],
    listarTecnicosAtivos(s.ctx, deps),
    listarPendenciasDoPainel(s.ctx, f, deps),
    listarAgenda(s.ctx, { ...f, soAtrasadas: true }, deps, agora),
    listarRegistradasSemRelatorio(s.ctx, f, deps),
    listarRelatoriosAguardando(s.ctx, f, deps, agora),
    listarPmocsSemAssinatura(s.ctx, f, deps),
    listarContratosAVencer(s.ctx, f, deps, agora),
    // Sem técnico nem data agendada: só cliente e local se aplicam (RN-115).
    listarAgenda(
      s.ctx,
      { estados: ["A_AGENDAR"], clienteId: f.clienteId, localId: f.localId },
      deps,
      agora,
    ),
    listarRevisoesDaSincronizacao(s.ctx, f, deps),
    // Aparelho não tem cliente, local nem data: só o técnico se aplica (RN-117).
    listarAparelhosComEnvioPendente(s.ctx, f, deps, agora),
  ]);
  const cert = config?.certificadoAtual ?? null;
  const certificadoEmAlerta = cert && cert.estado !== "VALIDO" ? cert : null;
  const tudoEmDia =
    [
      pendencias,
      atrasadas,
      semRelatorio,
      aguardando,
      pmocs,
      contratos,
      aAgendar,
      revisoes,
      aparelhos,
    ].every((g) => g.total === 0) && !certificadoEmAlerta;

  const atuais: Record<string, string | null> = {
    cliente: f.clienteId,
    local: f.localId,
    tecnico: f.tecnicoId,
    de: f.de,
    ate: f.ate,
  };
  const sem = (k: string) =>
    urlCom(BASE, atuais, { [k]: null, ...(k === "cliente" ? { local: null } : {}) });
  const chips = [
    ...(f.clienteId
      ? [
          {
            rotulo: `Cliente: ${clientes.find((c) => c.id === f.clienteId)?.razaoSocial ?? "outro"}`,
            removerHref: sem("cliente"),
          },
        ]
      : []),
    ...(f.localId
      ? [
          {
            rotulo: `Local: ${locais.find((l) => l.id === f.localId)?.nome ?? "outro"}`,
            removerHref: sem("local"),
          },
        ]
      : []),
    ...(f.tecnicoId
      ? [
          {
            rotulo: `Técnico: ${tecnicos.find((t) => t.id === f.tecnicoId)?.nome ?? "outro"}`,
            removerHref: sem("tecnico"),
          },
        ]
      : []),
    ...(f.de ? [{ rotulo: `De: ${dataBr(f.de)}`, removerHref: sem("de") }] : []),
    ...(f.ate ? [{ rotulo: `Até: ${dataBr(f.ate)}`, removerHref: sem("ate") }] : []),
  ];
  const agendaCom = (extra: Record<string, string>) =>
    urlCom("/adm/agenda", { cliente: f.clienteId, local: f.localId, ...extra });

  return (
    <Page>
      <PageHeader titulo="Painel de pendências" />

      {config && (!config.empresa || !config.rt || !cert) && (
        <Alert
          tom="info"
          titulo="Configure a empresa, o RT e o certificado"
          acao={
            <Link href="/adm/empresa" className={buttonClasses({ variant: "secondary" })}>
              Empresa e RT
            </Link>
          }
        >
          Sem eles, nenhum PMOC pode ser emitido.
        </Alert>
      )}

      <FilterBar limparHref={BASE} chips={chips}>
        <Field id="cliente" label="Cliente" className="md:w-64">
          <Select name="cliente" defaultValue={f.clienteId ?? ""}>
            <option value="">Todos</option>
            {clientes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.razaoSocial}
              </option>
            ))}
          </Select>
        </Field>
        {f.clienteId && (
          <Field id="local" label="Local" className="md:w-56">
            <Select name="local" defaultValue={f.localId ?? ""}>
              <option value="">Todos</option>
              {locais.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.codigo} – {l.nome}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field id="tecnico" label="Técnico" className="md:w-56">
          <Select name="tecnico" defaultValue={f.tecnicoId ?? ""}>
            <option value="">Todos</option>
            {tecnicos.map((t) => (
              <option key={t.id} value={t.id}>
                {t.nome}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="de" label="De" className="md:w-44">
          <Input name="de" type="date" defaultValue={f.de ?? ""} className="tabular-nums" />
        </Field>
        <Field id="ate" label="Até" className="md:w-44">
          <Input name="ate" type="date" defaultValue={f.ate ?? ""} className="tabular-nums" />
        </Field>
      </FilterBar>

      {tudoEmDia ? (
        <div className="rounded-lg border border-border bg-surface shadow-1">
          <EmptyState
            icone={CheckCircle2}
            titulo="Nenhuma pendência. Tudo em dia."
            descricao={chips.length > 0 ? "Considerando os filtros escolhidos." : undefined}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {certificadoEmAlerta && (
            <Alert
              tom={certificadoEmAlerta.estado === "VENCIDO" ? "danger" : "warning"}
              titulo="Certificado do RT"
              acao={
                <Link
                  href="/adm/empresa/certificado"
                  className={buttonClasses({ variant: "secondary" })}
                >
                  Ver certificado
                </Link>
              }
            >
              <span className="inline-flex flex-wrap items-center gap-2">
                <StatusBadge
                  tipo="certificado"
                  valor={certificadoEmAlerta.estado}
                  n={certificadoEmAlerta.diasParaVencer}
                />
                Validade: {formatarData(certificadoEmAlerta.validoAte)}.
                {certificadoEmAlerta.estado === "VENCIDO" && " A emissão de PMOC está bloqueada."}
              </span>
            </Alert>
          )}

          <Grupo
            id="pendencias"
            titulo="Ocorrências pendentes"
            total={pendencias.total}
            mostrados={pendencias.linhas.length}
          >
            <DataTable
              embutida
              rotulo="Ocorrências pendentes"
              linhas={pendencias.linhas}
              chave={(l) => l.ocorrenciaId}
              href={(l) =>
                l.visitaId ? `/adm/visitas/${l.visitaId}` : `/adm/agenda?local=${l.localId}`
              }
              colunas={[
                { titulo: "TAG", celula: (l) => <span className="font-mono">{l.tag}</span> },
                { titulo: "Cliente", celula: (l) => l.clienteNome, ocultarNoCelular: true },
                { titulo: "Local", celula: (l) => l.localNome },
                { titulo: "Atividade", celula: (l) => l.atividade },
                { titulo: "Mês previsto", celula: (l) => mesDeReferencia(l.mes), numerico: true },
                {
                  titulo: "Pendente desde",
                  celula: (l) => dataBr(l.pendenteDesde),
                  numerico: true,
                },
              ]}
            />
          </Grupo>

          <Grupo
            id="atrasadas"
            titulo="Visitas atrasadas"
            total={atrasadas.total}
            mostrados={atrasadas.linhas.length}
            verTodos={{ href: agendaCom({ atrasadas: "1" }), rotulo: "Ver na agenda" }}
          >
            <DataTable
              embutida
              rotulo="Visitas atrasadas"
              linhas={atrasadas.linhas}
              chave={(l) => l.id}
              href={(l) => `/adm/visitas/${l.id}`}
              colunas={[
                { titulo: "Local", celula: (l) => l.localNome },
                {
                  titulo: "Data agendada",
                  celula: (l) => (l.data ? dataBr(l.data) : "—"),
                  numerico: true,
                },
                { titulo: "Técnico", celula: (l) => l.tecnicoNome ?? "—" },
              ]}
              estado={{
                titulo: "Estado",
                celula: (l) => <StatusBadge tipo="visita" valor={l.estado} />,
              }}
            />
          </Grupo>

          <Grupo
            id="sem-relatorio"
            titulo="Registradas sem relatório enviado"
            total={semRelatorio.total}
            mostrados={semRelatorio.linhas.length}
          >
            <DataTable
              embutida
              rotulo="Registradas sem relatório enviado"
              linhas={semRelatorio.linhas}
              chave={(l) => l.visitaId}
              // TL-133 (relatório) chega na Etapa 8; até lá, a visita.
              href={(l) => `/adm/visitas/${l.visitaId}`}
              colunas={[
                { titulo: "Local", celula: (l) => l.localNome },
                {
                  titulo: "Data de execução",
                  celula: (l) => dataBr(l.dataDeExecucao),
                  numerico: true,
                },
                { titulo: "Técnico executor", celula: (l) => l.executorNome ?? "—" },
              ]}
            />
          </Grupo>

          <Grupo
            id="aguardando"
            titulo="Relatórios aguardando assinatura há mais de 7 dias"
            total={aguardando.total}
            mostrados={aguardando.linhas.length}
          >
            <DataTable
              embutida
              rotulo="Relatórios aguardando assinatura"
              linhas={aguardando.linhas}
              chave={(l) => l.visitaId}
              href={(l) => `/adm/visitas/${l.visitaId}`}
              colunas={[
                { titulo: "Local", celula: (l) => l.localNome },
                {
                  titulo: "Enviado em",
                  celula: (l) => formatarData(new Date(l.enviadoEm)),
                  numerico: true,
                },
                { titulo: "Dias aguardando", celula: (l) => l.dias, numerico: true },
              ]}
            />
          </Grupo>

          <Grupo
            id="pmocs"
            titulo="PMOCs sem assinatura do cliente"
            total={pmocs.total}
            mostrados={pmocs.linhas.length}
          >
            <DataTable
              embutida
              rotulo="PMOCs sem assinatura do cliente"
              linhas={pmocs.linhas}
              chave={(l) => l.pmocId}
              href={(l) => `/adm/pmocs/${l.pmocId}`}
              colunas={[
                { titulo: "Local", celula: (l) => l.localNome },
                { titulo: "Cliente", celula: (l) => l.clienteNome, ocultarNoCelular: true },
                { titulo: "Versão", celula: (l) => `v${l.versao}`, numerico: true },
                {
                  titulo: "Emitido em",
                  celula: (l) => formatarData(new Date(l.emitidoEm)),
                  numerico: true,
                },
              ]}
            />
          </Grupo>

          <Grupo
            id="contratos"
            titulo="Contratos a vencer em até 30 dias"
            total={contratos.total}
            mostrados={contratos.linhas.length}
          >
            <DataTable
              embutida
              rotulo="Contratos a vencer"
              linhas={contratos.linhas}
              chave={(l) => l.contratoId}
              href={(l) => `/adm/contratos/${l.contratoId}`}
              colunas={[
                { titulo: "Local", celula: (l) => l.localNome },
                { titulo: "Cliente", celula: (l) => l.clienteNome, ocultarNoCelular: true },
                { titulo: "Fim do contrato", celula: (l) => dataBr(l.fim), numerico: true },
              ]}
            />
          </Grupo>

          <Grupo
            id="a-agendar"
            titulo="Visitas a agendar"
            total={aAgendar.total}
            mostrados={aAgendar.linhas.length}
            verTodos={{ href: agendaCom({ estado: "A_AGENDAR" }), rotulo: "Ver na agenda" }}
          >
            <DataTable
              embutida
              rotulo="Visitas a agendar"
              linhas={aAgendar.linhas}
              chave={(l) => l.id}
              href={(l) => `/adm/visitas/${l.id}`}
              colunas={[
                { titulo: "Local", celula: (l) => l.localNome },
                {
                  titulo: "Mês de referência",
                  numerico: true,
                  celula: (l) =>
                    destacarAAgendar(l.referencia, hoje) ? (
                      <strong className="text-warning-text">{mesDeReferencia(l.referencia)}</strong>
                    ) : (
                      mesDeReferencia(l.referencia)
                    ),
                },
                { titulo: "Equipamentos", celula: (l) => l.equipamentos, numerico: true },
              ]}
            />
          </Grupo>

          <Grupo
            id="sincronizacao"
            titulo="Sincronização para revisar"
            total={revisoes.total}
            mostrados={revisoes.linhas.length}
          >
            <DataTable
              embutida
              rotulo="Sincronização para revisar"
              linhas={revisoes.linhas}
              chave={(l) => l.id}
              // TL-132 (lançamento manual) chega na Etapa 7; até lá, a visita (TL-131).
              href={(l) => `/adm/visitas/${l.visitaId}`}
              colunas={[
                { titulo: "Técnico", celula: (l) => l.tecnicoNome },
                { titulo: "Local", celula: (l) => l.localNome },
                {
                  titulo: "Visita",
                  numerico: true,
                  celula: (l) =>
                    l.visitaData
                      ? dataBr(l.visitaData)
                      : `Mês ${mesDeReferencia(l.visitaReferencia)}`,
                },
                {
                  titulo: "Motivo",
                  celula: (l) => (
                    <span className="flex flex-col">
                      <span>{ROTULO_MOTIVO_DE_REVISAO[l.motivo] ?? l.motivo}</span>
                      <span className="text-small text-text-muted">
                        {ROTULO_OPERACAO_DE_SYNC[l.operacao] ?? l.operacao}
                      </span>
                    </span>
                  ),
                },
                { titulo: "Aplicado", celula: (l) => (l.aplicado ? "Sim" : "Não") },
                {
                  titulo: "Recebido em",
                  celula: (l) => formatarDataHora(new Date(l.recebidoEm)),
                  numerico: true,
                },
              ]}
              acao={{
                titulo: "Marcar como resolvido",
                celula: (l) => <ResolverRevisao id={l.id} rowVersion={l.rowVersion} />,
              }}
            />
          </Grupo>

          <Grupo
            id="envio-pendente"
            titulo="Técnicos com envio pendente há mais de 24 h"
            total={aparelhos.total}
            mostrados={aparelhos.linhas.length}
          >
            <DataTable
              embutida
              rotulo="Técnicos com envio pendente há mais de 24 h"
              linhas={aparelhos.linhas}
              chave={(l) => l.id}
              colunas={[
                { titulo: "Técnico", celula: (l) => l.tecnicoNome },
                { titulo: "Aparelho", celula: (l) => l.aparelho ?? "—" },
                { titulo: "Itens pendentes", celula: (l) => l.pendentes, numerico: true },
                {
                  titulo: "Pendente desde",
                  celula: (l) => formatarDataHora(new Date(l.pendenteDesde)),
                  numerico: true,
                },
                {
                  titulo: "Última sincronização",
                  celula: (l) =>
                    l.ultimaSincronizacao ? formatarDataHora(new Date(l.ultimaSincronizacao)) : "—",
                  numerico: true,
                },
              ]}
            />
            <p className="text-small text-text-muted">
              Fale com o técnico: os dados estão salvos no aparelho e só chegam quando ele abrir o
              app com internet.
            </p>
          </Grupo>
          <p className="text-caption text-text-muted">
            Cada grupo mostra até {LINHAS_POR_GRUPO} itens; os filtros valem para todos.
          </p>
        </div>
      )}
    </Page>
  );
}
