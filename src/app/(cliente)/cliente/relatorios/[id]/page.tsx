import { notFound } from "next/navigation";
import { StatusBadge } from "@/components/status-badge";
import { Alert } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { DescriptionList } from "@/components/ui/description-list";
import { Page, PageHeader } from "@/components/ui/page-header";
import { formatarDataHora, formatarDataIso } from "@/lib/formato";
import { aceiteParaAssinar, MENSAGEM_ASSINATURA } from "@/modules/assinaturas";
import { relatorioDoPortal } from "@/modules/relatorios";
import { exigirArea } from "@/server/auth/sessao";
import { getDatabase } from "@/server/db";
import { AssinarDocumento } from "../../assinar";
import { BaixarPdf, comLocal, localDaUrl, type SP, VisualizadorPdf } from "../../comum";

export const metadata = { title: "Relatório – Sistema PMOC" };

/**
 * TL-305 – Relatório (cliente) (RF-26, RF-27, RF-32.3; FL-16, FL-17; CA-27.2). Template T-REPORT: a
 * versão enviada mais recente no visualizador (assinada, se houver), versões anteriores assinadas para
 * baixar e "Assinar" (TL-307) quando aguarda assinatura. Retirado pelo ADM: E-17.2 (DFT-16).
 */
export default async function RelatorioPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SP>;
}) {
  const s = await exigirArea(["CLIENTE"]);
  const local = localDaUrl(await searchParams);
  const deps = { db: getDatabase() };
  const d = await relatorioDoPortal(s.ctx, (await params).id, deps);
  if (!d) notFound();
  const { cabecalho: c, visivel: v } = d;
  const aceite = d.podeAssinar ? await aceiteParaAssinar(s.ctx, deps) : null;
  const titulo = `Relatório da visita de ${formatarDataIso(c.dataDaVisita)}`;
  const pdf = v ? (v.pdfAssinadoArquivoId ?? v.pdfArquivoId) : null;

  return (
    <Page>
      <PageHeader
        titulo={titulo}
        migalhas={[
          { rotulo: "Relatórios", href: comLocal("/cliente/relatorios", local) },
          { rotulo: titulo },
        ]}
        estado={v && <StatusBadge tipo="relatorio" valor={v.estado} />}
        meta={[
          `${c.localNome} (${c.localCodigo})`,
          c.horario ? `horário ${c.horario}` : null,
          c.tecnico ? `técnico ${c.tecnico}` : null,
          v ? `versão ${v.numero}` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      />

      {c.retirado && <Alert tom="info">{MENSAGEM_ASSINATURA.RETIRADO}</Alert>}
      {v?.assinadoPor ? (
        <Alert tom="success">
          Assinado por {v.assinadoPor} em {formatarDataHora(v.assinadoEm)}.
        </Alert>
      ) : (
        d.podeAssinar && (
          <Alert tom="warning" titulo="Aguardando sua assinatura">
            Leia o relatório e clique em “Assinar”. Uma assinatura de qualquer usuário do cliente
            basta.
          </Alert>
        )
      )}

      {v && pdf && (
        <>
          <VisualizadorPdf arquivoId={pdf} titulo={`${titulo}, versão ${v.numero}`} />
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <BaixarPdf
              arquivoId={pdf}
              rotulo={v.pdfAssinadoArquivoId ? "Baixar PDF assinado" : "Baixar PDF"}
            />
            {d.podeAssinar && aceite && (
              <AssinarDocumento
                tipo="RELATORIO"
                versaoId={v.id}
                sha256={v.pdfSha256}
                documento={`${titulo} em ${c.localNome}, versão ${v.numero}`}
                assinante={{ nome: s.usuario.nome, email: s.usuario.email }}
                aceite={aceite}
              />
            )}
          </div>
          <Card titulo="Dados do envio">
            <DescriptionList
              itens={[
                { rotulo: "Enviado em", valor: formatarDataHora(v.enviadoEm) },
                { rotulo: "Código de verificação", valor: v.codigoImpresso },
                {
                  rotulo: "Assinatura do cliente",
                  valor: v.assinadoPor
                    ? `${v.assinadoPor} em ${formatarDataHora(v.assinadoEm)}`
                    : "Ainda não assinado",
                },
              ]}
            />
          </Card>
        </>
      )}

      {d.anteriores.length > 0 && (
        <Card titulo="Versões anteriores">
          <DataTable
            embutida
            rotulo="Versões anteriores"
            linhas={d.anteriores}
            chave={(x) => x.id}
            colunas={[
              { titulo: "Versão", celula: (x) => `v${x.numero}` },
              { titulo: "Enviada em", celula: (x) => formatarDataHora(x.enviadoEm) },
              {
                titulo: "Assinada por",
                celula: (x) =>
                  x.assinadoPor ? `${x.assinadoPor} em ${formatarDataHora(x.assinadoEm)}` : "—",
                ocultarNoCelular: true,
              },
            ]}
            estado={{
              titulo: "Estado",
              celula: (x) => <StatusBadge tipo="relatorio" valor={x.estado} />,
            }}
            acao={{
              titulo: "Download",
              celula: (x) => (
                <a
                  href={`/api/arquivos/${x.pdfAssinadoArquivoId ?? x.pdfArquivoId}`}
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
