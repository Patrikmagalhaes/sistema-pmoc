import { CalendarDays } from "lucide-react";
import Link from "next/link";
import { StatusBadge } from "@/components/status-badge";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { urlCom } from "@/components/ui/filter-bar";
import { Page, PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Tabs } from "@/components/ui/tabs";
import { formatarDataIso } from "@/lib/formato";
import { LINHAS_POR_PAGINA_DO_PORTAL, paginaDoFiltro } from "@/lib/portal";
import { type AbaDoPortal, type VisitaDoPortal, visitasDoPortal } from "@/modules/visitas";
import { exigirArea } from "@/server/auth/sessao";
import { getDatabase } from "@/server/db";
import { comLocal, dataEHorario, localDaUrl, mesDeReferencia, type SP, um } from "../comum";

export const metadata = { title: "Cronograma de visitas – Sistema PMOC" };

const BASE = "/cliente/visitas";
const ABAS: { id: string; rotulo: string; aba: AbaDoPortal; vazio: string }[] = [
  { id: "proximas", rotulo: "Próximas", aba: "PROXIMAS", vazio: "Nenhuma visita agendada." },
  { id: "realizadas", rotulo: "Realizadas", aba: "REALIZADAS", vazio: "Nenhuma visita realizada." },
  { id: "canceladas", rotulo: "Canceladas", aba: "CANCELADAS", vazio: "Nenhuma visita cancelada." },
];

/**
 * TL-301 – Cronograma de visitas (RF-32.1; FL-16; DFT-15; CA-32.1, CA-32.2). Somente leitura: abas
 * Próximas (`AGENDADA`, `EM_ANDAMENTO`), Realizadas (`REGISTRADA`, com relatório e comprovante) e
 * Canceladas; `A_AGENDAR` não aparece. A remarcação aparece na próxima leitura (DFT-14).
 */
export default async function VisitasPage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await exigirArea(["CLIENTE"]);
  const sp = await searchParams;
  const local = localDaUrl(sp);
  const ativa = ABAS.find((a) => a.id === um(sp.aba)) ?? (ABAS[0] as (typeof ABAS)[number]);
  const pagina = paginaDoFiltro(um(sp.pagina));
  const r = await visitasDoPortal(
    s.ctx,
    { aba: ativa.aba, localId: local, pagina, porPagina: LINHAS_POR_PAGINA_DO_PORTAL },
    { db: getDatabase() },
  );
  const realizadas = ativa.aba === "REALIZADAS";

  return (
    <Page>
      <PageHeader
        titulo="Cronograma de visitas"
        meta={r ? `${r.total} ${r.total === 1 ? "visita" : "visitas"}` : undefined}
      />
      <Tabs base={comLocal(BASE, local)} ativa={ativa.id} abas={ABAS} rotulo="Visitas" />

      <DataTable
        rotulo="Visitas"
        linhas={r?.linhas ?? []}
        chave={(v) => v.id}
        colunas={[
          {
            titulo: realizadas ? "Data da execução" : "Data e horário",
            celula: (v) =>
              realizadas ? formatarDataIso(v.dataDeExecucao) : dataEHorario(v.data, v.horario),
          },
          { titulo: "Local", celula: (v) => v.localNome },
          { titulo: "Técnico", celula: (v) => v.tecnico ?? "—" },
          {
            titulo: "Mês de referência",
            celula: (v) => mesDeReferencia(v.mesDeReferencia),
            ocultarNoCelular: true,
          },
          ...(realizadas
            ? [
                {
                  titulo: "Relatório",
                  celula: (v: VisitaDoPortal) =>
                    v.relatorioId ? (
                      <Link href={comLocal(`/cliente/relatorios/${v.relatorioId}`, local)}>
                        Abrir relatório
                      </Link>
                    ) : (
                      "Em preparação"
                    ),
                },
                {
                  titulo: "Comprovante",
                  celula: (v: VisitaDoPortal) =>
                    v.comprovanteArquivoId ? (
                      <a
                        href={`/api/arquivos/${v.comprovanteArquivoId}`}
                        target="_blank"
                        rel="noopener"
                      >
                        Baixar comprovante
                      </a>
                    ) : (
                      "—"
                    ),
                },
              ]
            : []),
        ]}
        estado={{
          titulo: "Estado",
          celula: (v) => <StatusBadge tipo="visita" valor={v.estado} />,
        }}
        vazio={<EmptyState icone={CalendarDays} titulo={ativa.vazio} />}
        rodape={
          r &&
          r.total > 0 && (
            <Pagination
              pagina={pagina}
              porPagina={LINHAS_POR_PAGINA_DO_PORTAL}
              total={r.total}
              url={(p) => urlCom(BASE, { local, aba: ativa.id }, { pagina: String(p) })}
            />
          )
        }
      />
    </Page>
  );
}
