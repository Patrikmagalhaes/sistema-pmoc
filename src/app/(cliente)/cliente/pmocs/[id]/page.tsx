import { notFound } from "next/navigation";
import { BaixarFicha } from "@/components/baixar-ficha";
import { StatusBadge } from "@/components/status-badge";
import { Alert } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { DescriptionList } from "@/components/ui/description-list";
import { Page, PageHeader } from "@/components/ui/page-header";
import { formatarDataHora, formatarDataIso } from "@/lib/formato";
import { aceiteParaAssinar } from "@/modules/assinaturas";
import { pmocDoPortal } from "@/modules/pmoc";
import { exigirArea } from "@/server/auth/sessao";
import { getDatabase } from "@/server/db";
import { gerarFichaAction } from "../../actions";
import { AssinarDocumento } from "../../assinar";
import { BaixarPdf, comLocal, localDaUrl, type SP, VisualizadorPdf } from "../../comum";

export const metadata = { title: "PMOC – Sistema PMOC" };

/**
 * TL-303 – PMOC (cliente) (RF-14, RF-32.2; FL-16, FL-17; CA-14.2; E-17.4). Template T-REPORT: versão
 * atual no visualizador, quem assinou, versões anteriores para baixar (RN-163) e "Assinar" (TL-307)
 * só quando a versão atual aguarda assinatura. De outro cliente, rascunho ou inexistente: 404 (RN-162).
 */
export default async function PmocPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SP>;
}) {
  const s = await exigirArea(["CLIENTE"]);
  const local = localDaUrl(await searchParams);
  const deps = { db: getDatabase() };
  const d = await pmocDoPortal(s.ctx, (await params).id, deps);
  if (!d) notFound();
  const { pmoc, atual } = d;
  const aceite = d.podeAssinar ? await aceiteParaAssinar(s.ctx, deps) : null;
  const titulo = `PMOC – ${pmoc.localNome}`;
  // CA-27.2 aplicado ao PMOC: o PDF assinado pelo cliente, se houver; senão o assinado pelo RT.
  const pdfAtual = atual.pdfAssinadoArquivoId ?? atual.pdfArquivoId;

  return (
    <Page>
      <PageHeader
        titulo={titulo}
        migalhas={[
          { rotulo: "PMOCs", href: comLocal("/cliente/pmocs", local) },
          { rotulo: titulo },
        ]}
        estado={<StatusBadge tipo="pmoc" valor={pmoc.estado} />}
        meta={`Versão ${atual.numero} · vigência ${formatarDataIso(pmoc.inicio)} a ${formatarDataIso(pmoc.fim)}`}
      />

      {pmoc.estado === "HISTORICO" ? (
        <Alert tom="info" titulo="PMOC histórico">
          Este PMOC não está mais vigente. Os documentos continuam disponíveis para baixar.
        </Alert>
      ) : atual.assinadoPor ? (
        <Alert tom="success">
          Assinado por {atual.assinadoPor} em {formatarDataHora(atual.assinadoEm)}.
        </Alert>
      ) : (
        d.podeAssinar && (
          <Alert tom="warning" titulo="Aguardando sua assinatura">
            Leia o documento e clique em “Assinar”. Uma assinatura de qualquer usuário do cliente
            basta.
          </Alert>
        )
      )}

      <VisualizadorPdf arquivoId={pdfAtual} titulo={`${titulo}, versão ${atual.numero}`} />

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-start sm:justify-end">
        <BaixarFicha pmocId={pmoc.id} acao={gerarFichaAction} />
        <BaixarPdf
          arquivoId={pdfAtual}
          rotulo={atual.pdfAssinadoArquivoId ? "Baixar PDF assinado" : "Baixar PDF"}
        />
        {d.podeAssinar && aceite && (
          <AssinarDocumento
            tipo="PMOC"
            versaoId={atual.id}
            sha256={atual.pdfSha256}
            documento={`${titulo}, versão ${atual.numero}`}
            assinante={{ nome: s.usuario.nome, email: s.usuario.email }}
            aceite={aceite}
          />
        )}
      </div>

      <Card titulo="Dados da emissão">
        <DescriptionList
          itens={[
            { rotulo: "Emitido em", valor: formatarDataHora(atual.emitidoEm) },
            { rotulo: "Código de verificação", valor: atual.codigoImpresso },
            {
              rotulo: "Assinatura do cliente",
              valor: atual.assinadoPor
                ? `${atual.assinadoPor} em ${formatarDataHora(atual.assinadoEm)}`
                : "Ainda não assinado",
            },
          ]}
        />
      </Card>

      {d.anteriores.length > 0 && (
        <Card titulo="Versões anteriores">
          <DataTable
            embutida
            rotulo="Versões anteriores"
            linhas={d.anteriores}
            chave={(v) => v.id}
            colunas={[
              { titulo: "Versão", celula: (v) => `v${v.numero}` },
              { titulo: "Emitida em", celula: (v) => formatarDataHora(v.emitidoEm) },
              {
                titulo: "Assinada por",
                celula: (v) =>
                  v.assinadoPor ? `${v.assinadoPor} em ${formatarDataHora(v.assinadoEm)}` : "—",
                ocultarNoCelular: true,
              },
            ]}
            estado={{
              titulo: "Estado",
              celula: (v) => <StatusBadge tipo="versaoPmoc" valor={v.estado} />,
            }}
            acao={{
              titulo: "Download",
              celula: (v) => (
                <a
                  href={`/api/arquivos/${v.pdfAssinadoArquivoId ?? v.pdfArquivoId}`}
                  target="_blank"
                  rel="noopener"
                >
                  Baixar PDF
                </a>
              ),
            }}
          />
        </Card>
      )}
    </Page>
  );
}
