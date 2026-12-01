import { notFound } from "next/navigation";
import { StatusBadge } from "@/components/status-badge";
import { Alert } from "@/components/ui/alert";
import { Page, PageHeader } from "@/components/ui/page-header";
import { mesDeReferencia } from "@/lib/agenda";
import { obterLancamento } from "@/modules/execucao";
import { exigirArea } from "@/server/auth/sessao";
import { getDatabase } from "@/server/db";
import { Lancamento } from "./lancamento-form";

export const metadata = { title: "Lançamento manual – Sistema PMOC" };

/**
 * TL-132 – Lançamento manual da visita (RF-29; FL-13; RN-090). T-FORM em tabela (doc 08 §6): o ADM
 * preenche a visita que o técnico não lançou (DEC-42) ou corrige a visita `REGISTRADA`. Visita
 * cancelada ou inexistente: 404 (E-13.1).
 */
export default async function LancamentoPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await exigirArea(["ADM"]);
  const { id } = await params;
  const l = await obterLancamento(s.ctx, id, { db: getDatabase() });
  if (!l) notFound();
  const v = l.visita;
  const mes = mesDeReferencia(v.mesReferencia);
  const corrigir = l.modo === "CORRIGIR";
  const titulo = corrigir ? "Corrigir registros" : "Lançamento manual";
  // A tela recomeça do servidor quando algo é gravado (versões novas): nada fica com versão velha.
  const versao = [
    v.rowVersion,
    ...l.registros.map((r) => `${r.ocorrenciaId}:${r.rowVersion}`),
    ...l.observacoes.map((o) => `${o.equipamentoId}:${o.rowVersion}`),
  ].join("|");

  return (
    <Page>
      <PageHeader
        migalhas={[
          { rotulo: "Agenda", href: "/adm/agenda" },
          { rotulo: `${v.local.nome} – ${mes}`, href: `/adm/visitas/${v.id}` },
          { rotulo: titulo },
        ]}
        titulo={titulo}
        estado={<StatusBadge tipo="visita" valor={v.estado} tamanho="lg" />}
        meta={
          <>
            {v.clienteNome} · Local <span className="font-mono">{v.local.codigo}</span> –{" "}
            {v.local.nome} · {mes}
          </>
        }
      />

      {v.estado === "EM_ANDAMENTO" && v.tecnico && (
        // E-13.3 (DFT-08)
        <Alert tom="warning">
          O técnico {v.tecnico.nome} está com esta visita em andamento. No mesmo item, o envio do
          técnico prevalece sobre o seu rascunho.
        </Alert>
      )}
      {corrigir &&
        (v.relatorio === "AGUARDANDO_ASSINATURA" || v.relatorio === "ASSINADO_CLIENTE") && (
          // HM-6
          <Alert tom="info">
            O relatório enviado não muda. Para refletir a correção, abra o relatório e retire de
            assinatura ou crie nova versão.
          </Alert>
        )}

      <Lancamento l={l} versao={versao} />
    </Page>
  );
}
