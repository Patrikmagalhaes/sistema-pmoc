import { Fan } from "lucide-react";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Field, Select } from "@/components/ui/field";
import { FilterBar, urlCom } from "@/components/ui/filter-bar";
import { Page, PageHeader } from "@/components/ui/page-header";
import { ehUuidDoPortal } from "@/lib/portal";
import { equipamentosDoPortal } from "@/modules/equipamentos";
import { capacidade } from "@/modules/pmoc";
import { exigirArea } from "@/server/auth/sessao";
import { getDatabase } from "@/server/db";
import { localDaUrl, type SP, um } from "../comum";

export const metadata = { title: "Equipamentos – Sistema PMOC" };

const BASE = "/cliente/equipamentos";

/** TL-306 – Equipamentos (RF-32.5; FL-16): `ATIVO`, somente leitura, filtro por tipo e pelo local do cabeçalho. */
export default async function EquipamentosPage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await exigirArea(["CLIENTE"]);
  const sp = await searchParams;
  const local = localDaUrl(sp);
  const tipo = ehUuidDoPortal(um(sp.tipo)) ? (um(sp.tipo) as string) : null;
  const r = await equipamentosDoPortal(
    s.ctx,
    { localId: local, tipoId: tipo },
    { db: getDatabase() },
  );
  const linhas = r?.linhas ?? [];
  const nomeDoTipo = r?.tipos.find((t) => t.id === tipo)?.nome;

  return (
    <Page>
      <PageHeader
        titulo="Equipamentos"
        meta={`${linhas.length} ${linhas.length === 1 ? "equipamento" : "equipamentos"}`}
      />
      <FilterBar
        limparHref={urlCom(BASE, { local })}
        ocultos={local ? { local } : undefined}
        chips={
          nomeDoTipo
            ? [{ rotulo: `Tipo: ${nomeDoTipo}`, removerHref: urlCom(BASE, { local }) }]
            : []
        }
      >
        <Field id="tipo" label="Tipo" className="md:w-72">
          <Select name="tipo" defaultValue={tipo ?? ""}>
            <option value="">Todos os tipos</option>
            {(r?.tipos ?? []).map((t) => (
              <option key={t.id} value={t.id}>
                {t.nome}
              </option>
            ))}
          </Select>
        </Field>
      </FilterBar>
      <DataTable
        rotulo="Equipamentos"
        linhas={linhas}
        chave={(e) => e.id}
        colunas={[
          { titulo: "TAG", celula: (e) => <span className="font-mono">{e.tag}</span> },
          { titulo: "Tipo", celula: (e) => e.tipo },
          { titulo: "Grupo", celula: (e) => e.grupo, ocultarNoCelular: true },
          { titulo: "Ambiente", celula: (e) => e.ambiente },
          { titulo: "Marca", celula: (e) => e.marca ?? "—", ocultarNoCelular: true },
          { titulo: "Modelo", celula: (e) => e.modelo ?? "—", ocultarNoCelular: true },
          {
            titulo: "Capacidade",
            celula: (e) => capacidade(e.capacidade, e.unidade) ?? "—",
            ocultarNoCelular: true,
          },
          { titulo: "Local", celula: (e) => e.localNome },
        ]}
        vazio={
          <EmptyState
            icone={Fan}
            titulo={tipo ? "Nenhum resultado para os filtros." : "Nenhum equipamento cadastrado."}
          />
        }
      />
    </Page>
  );
}
