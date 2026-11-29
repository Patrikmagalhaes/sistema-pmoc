import { AlertTriangle, CalendarDays, List, Plus, Search } from "lucide-react";
import Link from "next/link";
import { StatusBadge } from "@/components/status-badge";
import { buttonClasses } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Checkbox, Field, Input, Select } from "@/components/ui/field";
import { FilterBar, urlCom } from "@/components/ui/filter-bar";
import { Page, PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { dataBr, mesDeReferencia } from "@/lib/agenda";
import { hojeEmSaoPaulo } from "@/lib/hoje";
import { listarClientesParaSelecao } from "@/modules/clientes";
import {
  type EstadoVisita,
  listarAgenda,
  listarAgendaDoMes,
  listarLocaisParaAvulsa,
  listarTecnicosAtivos,
  VISITAS_NO_CALENDARIO,
} from "@/modules/visitas";
import { exigirArea } from "@/server/auth/sessao";
import { getDatabase } from "@/server/db";
import { AgendarVisita } from "../visitas/agendar";
import { Calendario } from "./calendario";

export const metadata = { title: "Agenda – Sistema PMOC" };

type SP = Record<string, string | string[] | undefined>;
const um = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : null);
const varios = (v: string | string[] | undefined) =>
  (Array.isArray(v) ? v : typeof v === "string" ? [v] : []).filter(Boolean);
const BASE = "/adm/agenda";

const ESTADOS: { valor: EstadoVisita; rotulo: string }[] = [
  { valor: "A_AGENDAR", rotulo: "A agendar" },
  { valor: "AGENDADA", rotulo: "Agendada" },
  { valor: "EM_ANDAMENTO", rotulo: "Em andamento" },
  { valor: "REGISTRADA", rotulo: "Registrada" },
  { valor: "CANCELADA", rotulo: "Cancelada" },
];

/**
 * TL-130 – Agenda (ADM; FL-10; RF-18.7). Template T-LIST (doc 08 §4.3): filtros do doc 04 na URL,
 * lista paginada com o atalho "Agendar" na linha `A_AGENDAR` (FE-H7.4), ou o calendário mensal
 * (DFT-18), e "Nova visita avulsa" (RN-063).
 */
export default async function AgendaPage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await exigirArea(["ADM"]);
  const sp = await searchParams;
  const deps = { db: getDatabase() };
  const agora = new Date();
  const hoje = hojeEmSaoPaulo(agora);
  const f = {
    estados: varios(sp.estado),
    tecnicoId: um(sp.tecnico),
    clienteId: um(sp.cliente),
    localId: um(sp.local),
    de: um(sp.de),
    ate: um(sp.ate),
    mes: um(sp.mes),
    soAtrasadas: sp.atrasadas === "1",
  };
  // DFT-18: visão Calendário (mensal, filtrável por técnico); a lista é o padrão.
  const calendario = sp.visao === "calendario";
  const [r, tecnicos, clientes, locaisAvulsa, doMes] = await Promise.all([
    listarAgenda(s.ctx, { ...f, pagina: um(sp.pagina) }, deps, agora),
    listarTecnicosAtivos(s.ctx, deps),
    listarClientesParaSelecao(s.ctx, deps),
    listarLocaisParaAvulsa(s.ctx, deps),
    calendario ? listarAgendaDoMes(s.ctx, f, um(sp.cal) ?? hoje.slice(0, 7), deps, agora) : null,
  ]);

  // Valores da URL para chips e paginação (UL-02); a visão e o mês do calendário são mantidos.
  const visao: Record<string, string | null> = {
    visao: calendario ? "calendario" : null,
    cal: doMes?.mes ?? null,
  };
  const atuais: Record<string, string | null> = {
    ...visao,
    tecnico: f.tecnicoId,
    cliente: f.clienteId,
    local: f.localId,
    de: f.de,
    ate: f.ate,
    mes: f.mes,
    atrasadas: f.soAtrasadas ? "1" : null,
  };
  const comEstados = (url: string, estados: string[]) => {
    const u = new URL(url, "http://x");
    for (const e of estados) u.searchParams.append("estado", e);
    return `${u.pathname}${u.search}`;
  };
  const urlSem = (chave: string) => comEstados(urlCom(BASE, atuais, { [chave]: null }), f.estados);
  const chips = [
    ...f.estados.map((e) => ({
      rotulo: `Estado: ${ESTADOS.find((x) => x.valor === e)?.rotulo ?? e}`,
      removerHref: comEstados(
        urlCom(BASE, atuais),
        f.estados.filter((x) => x !== e),
      ),
    })),
    ...(f.tecnicoId
      ? [
          {
            rotulo: `Técnico: ${tecnicos.find((t) => t.id === f.tecnicoId)?.nome ?? "outro"}`,
            removerHref: urlSem("tecnico"),
          },
        ]
      : []),
    ...(f.clienteId
      ? [
          {
            rotulo: `Cliente: ${clientes.find((c) => c.id === f.clienteId)?.razaoSocial ?? "outro"}`,
            removerHref: urlSem("cliente"),
          },
        ]
      : []),
    ...(f.localId
      ? [
          {
            rotulo: `Local: ${r.linhas[0]?.localNome ?? "selecionado"}`,
            removerHref: urlSem("local"),
          },
        ]
      : []),
    ...(f.de ? [{ rotulo: `De: ${dataBr(f.de)}`, removerHref: urlSem("de") }] : []),
    ...(f.ate ? [{ rotulo: `Até: ${dataBr(f.ate)}`, removerHref: urlSem("ate") }] : []),
    ...(f.mes
      ? [{ rotulo: `Mês: ${mesDeReferencia(`${f.mes}-01`)}`, removerHref: urlSem("mes") }]
      : []),
    ...(f.soAtrasadas ? [{ rotulo: "Só atrasadas", removerHref: urlSem("atrasadas") }] : []),
  ];
  const filtrando = chips.length > 0;

  return (
    <Page>
      <PageHeader
        titulo="Agenda"
        meta={`${r.total} ${r.total === 1 ? "visita" : "visitas"}`}
        acoes={
          // TL-130: "Nova visita avulsa" só com PMOC emitido (RN-063).
          locaisAvulsa.length > 0 && (
            <Link href="/adm/visitas/nova" className={buttonClasses({ variant: "secondary" })}>
              <Plus size={20} aria-hidden="true" />
              Nova visita avulsa
            </Link>
          )
        }
      />

      <FilterBar
        limparHref={BASE}
        chips={chips}
        ocultos={Object.fromEntries(
          Object.entries({ ...visao, local: f.localId }).filter(
            (x): x is [string, string] => x[1] !== null,
          ),
        )}
      >
        <fieldset className="flex flex-col gap-1">
          <legend className="text-body-strong text-text-label">Estado</legend>
          <div className="flex flex-wrap gap-x-4">
            {ESTADOS.map((e) => (
              <Checkbox
                key={e.valor}
                name="estado"
                value={e.valor}
                defaultChecked={f.estados.includes(e.valor)}
                label={e.rotulo}
              />
            ))}
          </div>
        </fieldset>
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
        <Field id="de" label="Agendada de" className="md:w-44">
          <Input name="de" type="date" defaultValue={f.de ?? ""} className="tabular-nums" />
        </Field>
        <Field id="ate" label="até" className="md:w-44">
          <Input name="ate" type="date" defaultValue={f.ate ?? ""} className="tabular-nums" />
        </Field>
        <Field id="mes" label="Mês de referência" className="md:w-44">
          <Input name="mes" type="month" defaultValue={f.mes ?? ""} className="tabular-nums" />
        </Field>
        <Checkbox name="atrasadas" value="1" defaultChecked={f.soAtrasadas} label="Só atrasadas" />
      </FilterBar>

      {/* Doc 08 TL-130: abaixo de 768 px só a lista; o calendário some. */}
      <SegmentedControl
        rotulo="Visão"
        className="max-md:hidden"
        ativa={calendario ? "calendario" : "lista"}
        opcoes={[
          {
            id: "lista",
            rotulo: "Lista",
            icone: <List size={16} aria-hidden="true" />,
            href: comEstados(urlCom(BASE, atuais, { visao: null, cal: null }), f.estados),
          },
          {
            id: "calendario",
            rotulo: "Calendário",
            icone: <CalendarDays size={16} aria-hidden="true" />,
            href: comEstados(
              urlCom(BASE, atuais, { visao: "calendario", pagina: null }),
              f.estados,
            ),
          },
        ]}
      />

      {doMes && (
        <div className="max-md:hidden">
          <Calendario
            mes={doMes.mes}
            hoje={hoje}
            linhas={doMes.linhas}
            total={doMes.total}
            limite={VISITAS_NO_CALENDARIO}
            url={(mudar) => comEstados(urlCom(BASE, atuais, mudar), f.estados)}
          />
        </div>
      )}

      <div className={calendario ? "md:hidden" : undefined}>
        <DataTable
          rotulo="Visitas"
          linhas={r.linhas}
          chave={(l) => l.id}
          href={(l) => `/adm/visitas/${l.id}`}
          colunas={[
            {
              titulo: "Data e horário",
              numerico: true,
              celula: (l) =>
                l.data ? (
                  <span className="inline-flex items-center gap-1">
                    {dataBr(l.data)}
                    {l.horario && ` ${l.horario}`}
                    {l.foraDoMes && (
                      <AlertTriangle
                        size={16}
                        className="text-warning-solid"
                        aria-label="Fora do mês de referência"
                      />
                    )}
                  </span>
                ) : (
                  "Sem data"
                ),
            },
            {
              titulo: "Local",
              celula: (l) => (
                <>
                  <span className="font-mono">{l.localCodigo}</span> – {l.localNome}
                </>
              ),
            },
            { titulo: "Cliente", celula: (l) => l.clienteNome, ocultarNoCelular: true },
            {
              titulo: "Mês de referência",
              celula: (l) => mesDeReferencia(l.referencia),
              numerico: true,
            },
            { titulo: "Técnico", celula: (l) => l.tecnicoNome ?? "—" },
            {
              titulo: "Equipamentos",
              celula: (l) => l.equipamentos,
              numerico: true,
              ocultarNoCelular: true,
            },
          ]}
          estado={{
            titulo: "Estado",
            celula: (l) => (
              <span className="inline-flex flex-wrap gap-1">
                <StatusBadge tipo="visita" valor={l.estado} />
                {l.atrasada && <StatusBadge tipo="visitaAtrasada" valor="ATRASADA" />}
              </span>
            ),
          }}
          acao={{
            titulo: "Ação",
            celula: (l) =>
              l.estado === "A_AGENDAR" ? (
                <AgendarVisita
                  visita={{
                    id: l.id,
                    rowVersion: l.rowVersion,
                    estado: "A_AGENDAR",
                    referencia: l.referencia,
                    data: l.data,
                    horario: l.horario,
                    tecnicoId: l.tecnicoId,
                  }}
                  tecnicos={tecnicos}
                  hoje={hoje}
                  variant="tertiary"
                  tamanho="sm"
                />
              ) : null,
          }}
          vazio={
            filtrando ? (
              <EmptyState
                icone={Search}
                titulo="Nenhum resultado para os filtros."
                acao={
                  <Link href={BASE} className={buttonClasses({ variant: "secondary" })}>
                    Limpar filtros
                  </Link>
                }
              />
            ) : (
              <EmptyState
                icone={CalendarDays}
                titulo="Nenhuma visita."
                descricao="As visitas aparecem depois que um PMOC é emitido."
              />
            )
          }
          rodape={
            r.total > 0 && (
              <Pagination
                pagina={r.pagina}
                porPagina={r.porPagina}
                total={r.total}
                url={(p) => comEstados(urlCom(BASE, atuais, { pagina: String(p) }), f.estados)}
              />
            )
          }
        />
      </div>
    </Page>
  );
}
