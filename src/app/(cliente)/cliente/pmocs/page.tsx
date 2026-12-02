import { FileText } from "lucide-react";
import { StatusBadge } from "@/components/status-badge";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Page, PageHeader } from "@/components/ui/page-header";
import { formatarDataHora, formatarDataIso } from "@/lib/formato";
import { pmocsDoPortal } from "@/modules/pmoc";
import { exigirArea } from "@/server/auth/sessao";
import { getDatabase } from "@/server/db";
import { comLocal, localDaUrl, type SP } from "../comum";

export const metadata = { title: "PMOCs – Sistema PMOC" };

/**
 * TL-302 – PMOCs (RF-32.2; FL-16; RN-147, RN-163; CA-15.1). Vigentes primeiro, históricos depois com
 * a etiqueta "Histórico"; `RASCUNHO` e histórico nunca emitido não aparecem.
 */
export default async function PmocsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await exigirArea(["CLIENTE"]);
  const local = localDaUrl(await searchParams);
  const linhas = (await pmocsDoPortal(s.ctx, { localId: local }, { db: getDatabase() })) ?? [];

  return (
    <Page>
      <PageHeader
        titulo="PMOCs"
        meta={`${linhas.length} ${linhas.length === 1 ? "PMOC" : "PMOCs"}`}
      />
      <DataTable
        rotulo="PMOCs"
        linhas={linhas}
        chave={(p) => p.id}
        href={(p) => comLocal(`/cliente/pmocs/${p.id}`, local)}
        colunas={[
          { titulo: "Local", celula: (p) => `${p.localNome} (${p.localCodigo})` },
          {
            titulo: "Vigência",
            celula: (p) => `${formatarDataIso(p.inicio)} a ${formatarDataIso(p.fim)}`,
          },
          { titulo: "Versão atual", celula: (p) => `v${p.versaoAtual}`, numerico: true },
          {
            titulo: "Assinado por",
            celula: (p) =>
              p.assinadoPor ? `${p.assinadoPor} em ${formatarDataHora(p.assinadoEm)}` : "—",
            ocultarNoCelular: true,
          },
        ]}
        estado={{ titulo: "Estado", celula: (p) => <StatusBadge tipo="pmoc" valor={p.estado} /> }}
        vazio={<EmptyState icone={FileText} titulo="Nenhum PMOC emitido." />}
      />
    </Page>
  );
}
