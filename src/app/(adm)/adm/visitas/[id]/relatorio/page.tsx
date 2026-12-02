import { notFound } from "next/navigation";
import { StatusBadge } from "@/components/status-badge";
import { Page, PageHeader } from "@/components/ui/page-header";
import { dataBr } from "@/lib/agenda";
import { ErroRelatorio, obterRelatorio, type RelatorioNaTela } from "@/modules/relatorios";
import { exigirArea } from "@/server/auth/sessao";
import { relatorioDeps } from "@/server/relatorio";
import { RelatorioDoPainel } from "./relatorio-adm";

export const metadata = { title: "Relatório da visita – Sistema PMOC" };
/** 05 §3.12: a geração da IA e o PDF rodam na requisição, com até 300 s. */
export const maxDuration = 300;

/**
 * TL-133 – Relatório da visita (ADM): gerar, revisar, enviar, retirar, registrar observação e criar
 * nova versão (RF-24, RF-29; FL-12, FL-14). Visita inexistente: 404.
 */
export default async function RelatorioPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await exigirArea(["ADM"]);
  const { id } = await params;
  let r: RelatorioNaTela;
  try {
    r = await obterRelatorio(s.ctx, { canal: "PAINEL", visitaId: id }, relatorioDeps());
  } catch (e) {
    if (
      e instanceof ErroRelatorio &&
      (e.codigo === "NAO_ENCONTRADO" || e.codigo === "DADOS_INVALIDOS")
    ) {
      notFound();
    }
    throw e;
  }
  const v = r.visita;
  const versao = r.versao;
  // A parte editável recomeça do servidor quando a versão ou o estado muda (envio, retirada, nova
  // versão). Gerar e salvar mudam só a `row_version`: a tela guarda o que já tem (texto, aviso E-12.1).
  const chave = versao ? `${versao.id}:${versao.estado}` : "sem-relatorio";

  return (
    <Page>
      <PageHeader
        migalhas={[
          { rotulo: "Agenda", href: "/adm/agenda" },
          {
            rotulo: `${v.localNome}${v.dataDeExecucao ? ` – ${dataBr(v.dataDeExecucao)}` : ""}`,
            href: `/adm/visitas/${v.id}`,
          },
          { rotulo: "Relatório" },
        ]}
        titulo="Relatório da visita"
        estado={
          versao ? <StatusBadge tipo="relatorio" valor={versao.estado} tamanho="lg" /> : undefined
        }
        meta={
          <>
            {v.clienteNome} · {v.localNome}
            {v.dataDeExecucao && ` · Executada em ${dataBr(v.dataDeExecucao)}`}
            {v.executorNome && ` · Técnico executor: ${v.executorNome}`}
            {versao && ` · Versão ${versao.numero} · Elaborado por ${versao.autorNome}`}
          </>
        }
      />
      <RelatorioDoPainel key={chave} r={r} />
    </Page>
  );
}
