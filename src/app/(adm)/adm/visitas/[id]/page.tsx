import { ClipboardPen, FileText } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StatusBadge } from "@/components/status-badge";
import { Alert } from "@/components/ui/alert";
import { buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { DescriptionList } from "@/components/ui/description-list";
import { Page, PageHeader } from "@/components/ui/page-header";
import { dataBr, mesDeReferencia } from "@/lib/agenda";
import { formatarDataHora, mascararCep } from "@/lib/formato";
import { hojeEmSaoPaulo } from "@/lib/hoje";
import { modoDoLancamento } from "@/modules/execucao";
import {
  type EventoDoHistorico,
  listarPendenciasParaIncluir,
  listarTecnicosAtivos,
  obterVisita,
  type VisitaNaTela,
} from "@/modules/visitas";
import { exigirArea } from "@/server/auth/sessao";
import { getDatabase } from "@/server/db";
import { AgendarVisita } from "../agendar";
import { CancelarVisita } from "./cancelar";
import { MoverOcorrencias } from "./mover-ocorrencias";

export const metadata = { title: "Visita – Sistema PMOC" };

/** Rótulos de `visit_origin` (UI). */
const ORIGEM: Record<VisitaNaTela["origem"], string> = {
  AUTOMATICA: "Gerada na emissão do PMOC",
  RECALCULO: "Gerada no recálculo do cronograma",
  DIVISAO: "Divisão de outra visita",
  AVULSA: "Avulsa",
};

/** Rótulos de `record_source` no canal de finalização (UI). */
const CANAL = { APP_TECNICO: "App do técnico", PAINEL_ADM: "Painel do ADM" } as const;

const quando = (data: string | null, horario: string | null) =>
  data ? `${dataBr(data)}${horario ? ` às ${horario}` : ""}` : null;

/**
 * TL-131 – Visita (ADM; FL-10; RF-17, RF-18). Template T-DETAIL (doc 08 §4.3): cabeçalho, alertas de
 * situação, resumo, itens, execução e histórico de agendamento. Lançamento manual (Etapa 7),
 * comprovante (Etapa 6) e relatório (Etapa 8) entram nas etapas deles.
 */
export default async function VisitaPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await exigirArea(["ADM"]);
  const { id } = await params;
  const deps = { db: getDatabase() };
  const agora = new Date();
  const v = await obterVisita(s.ctx, id, deps, agora);
  if (!v) notFound();
  const hoje = hojeEmSaoPaulo(agora);
  const mes = mesDeReferencia(v.referencia);
  const podeAgendar = v.acoes.agendar || v.acoes.remarcar;
  // FL-13: lançar (visita não registrada) ou corrigir (REGISTRADA); cancelada não tem (E-13.1).
  const lancamento = modoDoLancamento(v.estado);
  const [tecnicos, pendencias] = await Promise.all([
    podeAgendar ? listarTecnicosAtivos(s.ctx, deps) : [],
    v.acoes.incluirPendencias ? listarPendenciasParaIncluir(s.ctx, v.id, deps) : [],
  ]);
  const e = v.endereco;
  const endereco = [
    `${e.logradouro}, ${e.semNumero ? "s/n" : e.numero}${e.complemento ? ` – ${e.complemento}` : ""}`,
    `${e.bairro} – ${e.cidade}/${e.uf}`,
    `CEP ${mascararCep(e.cep)}`,
  ].join(" · ");

  return (
    <Page>
      <PageHeader
        migalhas={[
          { rotulo: "Agenda", href: "/adm/agenda" },
          { rotulo: `${v.localNome} – ${mes}` },
        ]}
        titulo={`${v.localNome} – ${mes}`}
        estado={
          <>
            <StatusBadge tipo="visita" valor={v.estado} tamanho="lg" />
            {v.atrasada && <StatusBadge tipo="visitaAtrasada" valor="ATRASADA" tamanho="lg" />}
          </>
        }
        meta={
          <>
            {v.clienteNome} · Local <span className="font-mono">{v.localCodigo}</span>
          </>
        }
        acoes={
          <>
            {podeAgendar && (
              <AgendarVisita
                visita={{
                  id: v.id,
                  rowVersion: v.rowVersion,
                  estado: v.estado as "A_AGENDAR" | "AGENDADA",
                  referencia: v.referencia,
                  data: v.data,
                  horario: v.horario,
                  tecnicoId: v.tecnicoId,
                }}
                tecnicos={tecnicos}
                hoje={hoje}
              />
            )}
            {v.acoes.dividir && (
              <MoverOcorrencias
                modo="DIVIDIR"
                visitaId={v.id}
                rowVersion={v.rowVersion}
                itens={v.itens}
              />
            )}
            {v.acoes.incluirPendencias && (
              <MoverOcorrencias
                modo="INCLUIR"
                visitaId={v.id}
                rowVersion={v.rowVersion}
                itens={pendencias.map((p) => ({
                  ...p,
                  detalhe: p.visitaAtualId
                    ? p.visitaAtualData
                      ? `Na visita de ${dataBr(p.visitaAtualData)}`
                      : "Em outra visita a agendar"
                    : "Sem visita",
                }))}
              />
            )}
            {v.acoes.cancelar && <CancelarVisita id={v.id} rowVersion={v.rowVersion} />}
            {lancamento && (
              <Link
                href={`/adm/visitas/${v.id}/lancamento`}
                className={buttonClasses({
                  variant: lancamento === "CORRIGIR" ? "secondary" : "primary",
                })}
              >
                <ClipboardPen size={16} aria-hidden="true" />
                {lancamento === "CORRIGIR" ? "Corrigir registros" : "Lançar manualmente"}
              </Link>
            )}
            {v.estado === "REGISTRADA" && (
              // TL-133 (FL-12, FL-14): o relatório existe depois do registro (VR-1).
              <Link href={`/adm/visitas/${v.id}/relatorio`} className={buttonClasses({})}>
                <FileText size={16} aria-hidden="true" />
                Relatório
              </Link>
            )}
          </>
        }
      />

      {v.estado === "CANCELADA" && (
        <Alert tom="info" titulo="Visita cancelada">
          {v.canceladaEm ? formatarDataHora(new Date(v.canceladaEm)) : "—"}
          {` por ${v.canceladaPor ?? "cancelamento automático"}.`}
          {v.motivoDoCancelamento && ` Motivo: ${v.motivoDoCancelamento}`}
        </Alert>
      )}
      {v.atrasada && (
        <Alert
          tom="danger"
          titulo="Visita atrasada"
          acao={
            // TL-131 "Atrasada": atalho "Lançar manualmente" (RN-109; FL-13).
            <Link href={`/adm/visitas/${v.id}/lancamento`} className={buttonClasses({})}>
              Lançar manualmente
            </Link>
          }
        >
          {v.estado === "AGENDADA"
            ? "A data agendada já passou e a visita não foi iniciada. Remarque ou lance manualmente."
            : "A visita foi iniciada antes de hoje e ainda não foi finalizada."}
        </Alert>
      )}
      {v.foraDoMes && v.estado !== "CANCELADA" && <Alert tom="warning">{v.foraDoMes}</Alert>}
      {v.estado === "EM_ANDAMENTO" && (
        <Alert tom="info">Visita em andamento: data e técnico não podem mais ser alterados.</Alert>
      )}

      <Card titulo="Resumo">
        <DescriptionList
          itens={[
            { rotulo: "Cliente", valor: v.clienteNome },
            {
              rotulo: "Local",
              valor: (
                <Link href={`/adm/locais/${v.localId}`}>
                  <span className="font-mono">{v.localCodigo}</span> – {v.localNome}
                </Link>
              ),
            },
            { rotulo: "Endereço", valor: endereco },
            { rotulo: "Mês de referência", valor: mes },
            { rotulo: "Data e horário", valor: quando(v.data, v.horario) },
            { rotulo: "Técnico", valor: v.tecnicoNome },
            { rotulo: "Origem", valor: ORIGEM[v.origem] },
            {
              rotulo: "Visita de origem",
              valor: v.visitaDeOrigemId ? (
                <Link href={`/adm/visitas/${v.visitaDeOrigemId}`}>Abrir visita de origem</Link>
              ) : null,
            },
          ]}
        />
      </Card>

      <Card
        titulo="Itens"
        descricao={`${new Set(v.itens.map((i) => i.equipamentoId)).size} equipamento(s), ${v.itens.length} atividade(s)`}
      >
        <DataTable
          embutida
          rotulo="Itens da visita"
          linhas={v.itens}
          chave={(i) => i.ocorrenciaId}
          colunas={[
            { titulo: "TAG", celula: (i) => <span className="font-mono">{i.tag}</span> },
            { titulo: "Tipo", celula: (i) => i.tipo },
            { titulo: "Ambiente", celula: (i) => i.ambiente, ocultarNoCelular: true },
            { titulo: "Atividade", celula: (i) => i.atividade },
            {
              titulo: "Mês previsto",
              celula: (i) => mesDeReferencia(i.mes),
              numerico: true,
              ocultarNoCelular: true,
            },
          ]}
          estado={{
            titulo: "Estado",
            celula: (i) => <StatusBadge tipo="ocorrencia" valor={i.estado} />,
          }}
          vazio={
            <p className="p-4 text-body text-text-muted">
              {v.estado === "CANCELADA"
                ? "As ocorrências saíram da visita com o cancelamento."
                : "Esta visita não tem itens."}
            </p>
          }
        />
      </Card>

      {(v.iniciadaEm || v.finalizadaEm) && (
        <Card titulo="Execução">
          <DescriptionList
            itens={[
              {
                rotulo: "Início",
                valor: v.iniciadaEm ? formatarDataHora(new Date(v.iniciadaEm)) : null,
              },
              {
                rotulo: "Fim",
                valor: v.finalizadaEm ? formatarDataHora(new Date(v.finalizadaEm)) : null,
              },
              { rotulo: "Técnico executor", valor: v.executorNome },
              { rotulo: "Canal", valor: v.canal ? CANAL[v.canal] : null },
              {
                rotulo: "Data de execução",
                valor: v.dataDeExecucao ? dataBr(v.dataDeExecucao) : null,
              },
            ]}
          />
        </Card>
      )}

      <Card titulo="Histórico de agendamento">
        <Historico eventos={v.historico} />
      </Card>
    </Page>
  );
}

const CAMPO = { DATA: "Data", HORARIO: "Horário", TECNICO: "Técnico", ESTADO: "Situação" } as const;
const ESTADO_ROTULO: Record<string, string> = {
  A_AGENDAR: "A agendar",
  AGENDADA: "Agendada",
  EM_ANDAMENTO: "Em andamento",
  REGISTRADA: "Registrada",
  CANCELADA: "Cancelada",
};

function valorDoCampo(campo: EventoDoHistorico["campo"], v: string | null): string {
  if (v === null) return "—";
  if (campo === "DATA") return dataBr(v);
  if (campo === "ESTADO") return ESTADO_ROTULO[v] ?? v;
  return v;
}

function tituloDoGrupo(g: EventoDoHistorico[]): string {
  const estado = g.find((x) => x.campo === "ESTADO");
  if (estado?.para === "AGENDADA") return "Visita agendada";
  if (estado?.para === "CANCELADA") return "Visita cancelada";
  const tecnico = g.some((x) => x.campo === "TECNICO");
  const data = g.some((x) => x.campo === "DATA" || x.campo === "HORARIO");
  if (tecnico && data) return "Visita remarcada e técnico trocado";
  return tecnico ? "Técnico trocado" : "Visita remarcada";
}

/** Timeline (doc 08 §3.14): um evento por salvamento (`change_group_id`), do mais recente ao mais antigo. */
function Historico({ eventos }: { eventos: EventoDoHistorico[] }) {
  if (eventos.length === 0) {
    return <p className="text-body text-text-muted">Sem alterações de agenda.</p>;
  }
  const grupos: EventoDoHistorico[][] = [];
  for (const e of eventos) {
    const g = grupos.find((x) => x[0]?.grupo === e.grupo);
    if (g) g.push(e);
    else grupos.push([e]);
  }
  return (
    <ol className="flex flex-col">
      {grupos.map((g, i) => {
        const primeiro = g[0] as EventoDoHistorico;
        const motivo = g.find((x) => x.motivo)?.motivo;
        const linhas = g.filter((x) => x.campo !== "ESTADO" || x.para === "CANCELADA");
        return (
          <li key={primeiro.grupo} className="relative flex gap-3 pb-6 last:pb-0">
            <span
              aria-hidden="true"
              className={`relative z-10 mt-1.5 size-3 shrink-0 rounded-full ${i === 0 ? "bg-action" : "bg-neutral-400"}`}
            />
            {i < grupos.length - 1 && (
              <span
                aria-hidden="true"
                className="absolute top-4 bottom-0 left-[5px] w-0.5 bg-border-subtle"
              />
            )}
            <div className="flex min-w-0 flex-col gap-1">
              <p className="text-body-strong text-text">{tituloDoGrupo(g)}</p>
              <p className="text-caption text-text-muted tabular-nums">
                <time dateTime={primeiro.em}>{formatarDataHora(new Date(primeiro.em))}</time>
                {primeiro.autor ? ` · por ${primeiro.autor}` : " · automático"}
              </p>
              <ul className="flex flex-col gap-0.5 text-small text-text">
                {linhas.map((x) => (
                  <li key={x.campo}>
                    {CAMPO[x.campo]}: de {valorDoCampo(x.campo, x.de)} para{" "}
                    {valorDoCampo(x.campo, x.para)}
                  </li>
                ))}
              </ul>
              {motivo && <p className="text-small text-text-muted">Motivo: {motivo}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
