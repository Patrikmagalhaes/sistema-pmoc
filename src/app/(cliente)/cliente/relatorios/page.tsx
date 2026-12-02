import { ClipboardCheck, Search } from "lucide-react";
import { StatusBadge } from "@/components/status-badge";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Field, Input, Select } from "@/components/ui/field";
import { FilterBar, urlCom } from "@/components/ui/filter-bar";
import { Page, PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { formatarDataHora, formatarDataIso } from "@/lib/formato";
import { dataDoFiltro, LINHAS_POR_PAGINA_DO_PORTAL, paginaDoFiltro } from "@/lib/portal";
import { type EstadoNoPortal, relatoriosDoPortal } from "@/modules/relatorios";
import { exigirArea } from "@/server/auth/sessao";
import { getDatabase } from "@/server/db";
import { comLocal, localDaUrl, type SP, um } from "../comum";

export const metadata = { title: "Relatórios – Sistema PMOC" };

const BASE = "/cliente/relatorios";
const ESTADOS: Record<string, { valor: EstadoNoPortal; rotulo: string }> = {
  aguardando: { valor: "AGUARDANDO_ASSINATURA", rotulo: "Aguardando assinatura" },
  assinado: { valor: "ASSINADO_CLIENTE", rotulo: "Assinado" },
};

/**
 * TL-304 – Relatórios (RF-27, RF-32.3; FL-16; CA-27.1). Filtros: local (cabeçalho), período pela data
 * da visita e estado. Só relatórios com versão enviada; a retirada some até ser reenviada (DFT-16).
 */
export default async function RelatoriosPage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await exigirArea(["CLIENTE"]);
  const sp = await searchParams;
  const local = localDaUrl(sp);
  const de = dataDoFiltro(um(sp.de));
  const ate = dataDoFiltro(um(sp.ate));
  const chaveEstado = um(sp.estado);
  const estado = chaveEstado && ESTADOS[chaveEstado] ? chaveEstado : null;
  const pagina = paginaDoFiltro(um(sp.pagina));
  const r = await relatoriosDoPortal(
    s.ctx,
    {
      localId: local,
      de,
      ate,
      estado: estado ? (ESTADOS[estado]?.valor ?? null) : null,
      pagina,
      porPagina: LINHAS_POR_PAGINA_DO_PORTAL,
    },
    { db: getDatabase() },
  );
  const atuais = { local, de, ate, estado };
  const tirar = (k: keyof typeof atuais) => urlCom(BASE, { ...atuais, [k]: null });
  const chips = [
    ...(de ? [{ rotulo: `De: ${formatarDataIso(de)}`, removerHref: tirar("de") }] : []),
    ...(ate ? [{ rotulo: `Até: ${formatarDataIso(ate)}`, removerHref: tirar("ate") }] : []),
    ...(estado
      ? [{ rotulo: `Estado: ${ESTADOS[estado]?.rotulo}`, removerHref: tirar("estado") }]
      : []),
  ];

  return (
    <Page>
      <PageHeader
        titulo="Relatórios"
        meta={r ? `${r.total} ${r.total === 1 ? "relatório" : "relatórios"}` : undefined}
      />
      <FilterBar
        limparHref={urlCom(BASE, { local })}
        ocultos={local ? { local } : undefined}
        chips={chips}
      >
        <Field id="de" label="De" className="md:w-48">
          <Input name="de" type="date" defaultValue={de ?? ""} />
        </Field>
        <Field id="ate" label="Até" className="md:w-48">
          <Input name="ate" type="date" defaultValue={ate ?? ""} />
        </Field>
        <Field id="estado" label="Estado" className="md:w-64">
          <Select name="estado" defaultValue={estado ?? ""}>
            <option value="">Todos</option>
            {Object.entries(ESTADOS).map(([k, e]) => (
              <option key={k} value={k}>
                {e.rotulo}
              </option>
            ))}
          </Select>
        </Field>
      </FilterBar>
      <DataTable
        rotulo="Relatórios"
        linhas={r?.linhas ?? []}
        chave={(x) => x.id}
        href={(x) => comLocal(`${BASE}/${x.id}`, local)}
        colunas={[
          { titulo: "Data da visita", celula: (x) => formatarDataIso(x.dataDaVisita) },
          { titulo: "Local", celula: (x) => x.localNome },
          { titulo: "Técnico", celula: (x) => x.tecnico ?? "—", ocultarNoCelular: true },
          {
            titulo: "Assinado por",
            celula: (x) =>
              x.assinadoPor ? `${x.assinadoPor} em ${formatarDataHora(x.assinadoEm)}` : "—",
            ocultarNoCelular: true,
          },
        ]}
        estado={{
          titulo: "Estado",
          celula: (x) => <StatusBadge tipo="relatorio" valor={x.estado} />,
        }}
        vazio={
          chips.length > 0 ? (
            <EmptyState icone={Search} titulo="Nenhum resultado para os filtros." />
          ) : (
            <EmptyState icone={ClipboardCheck} titulo="Nenhum relatório." />
          )
        }
        rodape={
          r &&
          r.total > 0 && (
            <Pagination
              pagina={pagina}
              porPagina={LINHAS_POR_PAGINA_DO_PORTAL}
              total={r.total}
              url={(p) => urlCom(BASE, atuais, { pagina: String(p) })}
            />
          )
        }
      />
    </Page>
  );
}
