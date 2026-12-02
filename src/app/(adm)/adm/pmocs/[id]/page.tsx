import { Download, Fan, FileClock, History } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BaixarFicha } from "@/components/baixar-ficha";
import { StatusBadge, Tag } from "@/components/status-badge";
import { Alert } from "@/components/ui/alert";
import { buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Page, PageHeader } from "@/components/ui/page-header";
import { Tabs } from "@/components/ui/tabs";
import { formatarDataHora, formatarDataIso } from "@/lib/formato";
import {
  PERIODICIDADES,
  ROTULO_NATUREZA,
  ROTULO_PERIODICIDADE,
  UNIDADE_MAX,
} from "@/modules/biblioteca";
import {
  type EquipamentoDaFicha,
  fichaDoPmoc,
  LEGENDA_FICHA,
  MOTIVO_MAX,
  OBSERVACAO_MAX,
  obterPmoc,
  type PmocCompleto,
  ROTULO_CELULA,
  type VersaoDoPmoc,
} from "@/modules/pmoc";
import { exigirArea } from "@/server/auth/sessao";
import { getDatabase } from "@/server/db";
import { gerarFichaAction } from "../actions";
import { EmitirPmoc } from "./emitir";
import { ObservacoesDoPmoc } from "./observacoes";
import { Plano } from "./plano";

export const metadata = { title: "PMOC – Sistema PMOC" };
export const runtime = "nodejs";
/**
 * RN-188: a emissão (Server Action desta página) é síncrona. 800 s é o limite da função na Vercel
 * (AF-11); o S-01 mediu 29 s para 200 equipamentos.
 */
export const maxDuration = 800;

const ABAS = [
  { id: "plano", rotulo: "Plano" },
  { id: "cronograma", rotulo: "Cronograma" },
  { id: "versoes", rotulo: "Versões e assinaturas" },
  { id: "ficha", rotulo: "Ficha histórico" },
];

/** RN-010: `{TH}-{revisão}`; só TH imprime só o TH; sem TH não mostra nada. */
const thRevisao = (th: string | null, revisao: string | null) =>
  th ? [th, revisao].filter(Boolean).join("-") : null;

/**
 * TL-120 – PMOC (RF-10, RF-11; FL-08 passos 4–6). Template T-DETAIL com Tabs (doc 08 §7.3): Plano,
 * Cronograma, Versões e assinaturas e Ficha histórico (RF-16, Etapa 9); a emissão abre a TL-121.
 */
export default async function PmocPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await exigirArea(["ADM"]);
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const p = await obterPmoc(s.ctx, id, { db: getDatabase() });
  if (!p) notFound();
  const aba = ABAS.some((a) => a.id === sp.aba) ? String(sp.aba) : "plano";
  const ficha = aba === "ficha" ? await fichaDoPmoc(s.ctx, p.id, { db: getDatabase() }) : null;
  const th = thRevisao(p.th, p.revisao);

  return (
    <Page>
      <PageHeader
        migalhas={[
          { rotulo: "Clientes", href: "/adm/clientes" },
          { rotulo: p.clienteRazaoSocial, href: `/adm/clientes/${p.clienteId}?aba=locais` },
          {
            rotulo: `${p.localNome} (${p.localCodigo})`,
            href: `/adm/locais/${p.localId}?aba=contratos`,
          },
          { rotulo: `PMOC${th ? ` ${th}` : ""}` },
        ]}
        titulo={`PMOC${th ? ` ${th}` : ""}`}
        estado={<StatusBadge tipo="pmoc" valor={p.situacao} tamanho="lg" />}
        acoes={
          p.podeEmitir && (
            <EmitirPmoc
              pmocId={p.id}
              rowVersion={p.rowVersion}
              contratoId={p.contratoId}
              localId={p.localId}
              bloqueio={
                p.situacaoContrato === "ENCERRADO" || p.situacaoContrato === "CANCELADO"
                  ? "Contrato encerrado não emite PMOC."
                  : null
              }
            />
          )
        }
        meta={
          <span className="flex flex-wrap gap-x-2">
            <span>
              {p.clienteRazaoSocial} · {p.localNome} ({p.localCodigo})
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              Vigência{" "}
              <Link href={`/adm/contratos/${p.contratoId}`}>
                {formatarDataIso(p.inicio)} a {formatarDataIso(p.fim)}
              </Link>{" "}
              ({p.meses} meses)
            </span>
            <span aria-hidden="true">·</span>
            <span>Versão {p.versaoAtual ? `v${p.versaoAtual}` : "ainda não emitida"}</span>
          </span>
        }
      />
      {sp.aviso === "criado" && (
        <Alert tom="success">PMOC criado em rascunho. Confira o plano e o cronograma.</Alert>
      )}
      {p.situacao === "HISTORICO" && <Alert tom="info">PMOC histórico: somente leitura.</Alert>}
      {p.planoAlterado && (
        // FL-09 passo 4 (D-07 a). "Emitir nova versão" chega com a nova versão do PMOC (RN-016).
        <Alert tom="warning">
          Plano alterado após a emissão da versão {p.versaoAtual}. O PDF assinado não muda.
        </Alert>
      )}
      <Tabs base={`/adm/pmocs/${p.id}`} ativa={aba} abas={ABAS} />

      {aba === "plano" &&
        (p.tipos.length === 0 ? (
          <Card>
            <EmptyState
              icone={Fan}
              titulo="Nenhum equipamento no local."
              descricao="Cadastre equipamentos no local para montar o plano."
              acao={
                <Link
                  href={`/adm/locais/${p.localId}?aba=equipamentos`}
                  className={buttonClasses({ variant: "primary" })}
                >
                  Ir para os equipamentos
                </Link>
              }
            />
          </Card>
        ) : (
          <Plano
            pmocId={p.id}
            tipos={p.tipos}
            podeAlterar={p.podeAlterarPlano}
            emitido={p.emitido}
            rotulos={{
              motivoMax: MOTIVO_MAX,
              periodicidades: PERIODICIDADES.map((v) => ({
                valor: v,
                rotulo: ROTULO_PERIODICIDADE[v],
              })),
              periodicidade: ROTULO_PERIODICIDADE,
              natureza: ROTULO_NATUREZA,
              unidadeMax: UNIDADE_MAX,
            }}
          />
        ))}

      {aba === "cronograma" && <Cronograma p={p} />}

      {aba === "versoes" && (
        <div className="flex flex-col gap-6">
          <Versoes versoes={p.versoes} />
          <ObservacoesDoPmoc
            pmocId={p.id}
            podeRegistrar={p.podeRegistrarObservacao}
            observacoes={p.observacoes.map((o) => ({ ...o, criadaEm: o.criadaEm.toISOString() }))}
            max={OBSERVACAO_MAX}
          />
        </div>
      )}
      {aba === "ficha" &&
        (p.situacao === "RASCUNHO" || !ficha ? (
          <Card>
            <EmptyState icone={History} titulo="A ficha aparece após a emissão." />
          </Card>
        ) : (
          <FichaHistorico p={p} ficha={ficha} />
        ))}
    </Page>
  );
}

/**
 * Aba "Versões e assinaturas" (TL-120; RN-016, RN-126): todas as versões, da mais nova para a mais
 * antiga, cada uma com o PDF por `/api/arquivos/{id}` (RN-171): o assinado pelo cliente quando houver
 * (Etapa 9), senão o assinado pelo RT.
 */
function Versoes({ versoes }: { versoes: VersaoDoPmoc[] }) {
  return (
    <DataTable
      rotulo="Versões do PMOC"
      linhas={versoes}
      chave={(v) => v.id}
      colunas={[
        {
          titulo: "Versão",
          celula: (v) => (
            <span className="inline-flex flex-wrap items-center gap-2 tabular-nums">
              v{v.numero}
              {v.atual && <Tag>atual</Tag>}
            </span>
          ),
        },
        {
          titulo: "Emitida",
          celula: (v) => `${formatarDataHora(v.emitidaEm)} · ${v.emitidaPor ?? "—"}`,
          numerico: true,
        },
        { titulo: "Motivo", celula: (v) => v.motivo ?? "—", ocultarNoCelular: true },
        {
          titulo: "Assinada pelo cliente",
          celula: (v) =>
            v.assinadaEm ? `${formatarDataHora(v.assinadaEm)} · ${v.assinadaPor ?? "—"}` : "—",
          numerico: true,
          ocultarNoCelular: true,
        },
      ]}
      estado={{
        titulo: "Estado",
        celula: (v) => <StatusBadge tipo="versaoPmoc" valor={v.situacao} />,
      }}
      acao={{
        titulo: "PDF",
        // "Baixar PDF assinado" (04 TL-120): o PDF final com as evidências do cliente (RN-125).
        celula: (v) => (
          <a
            href={`/api/arquivos/${v.pdfAssinadoArquivoId ?? v.pdfArquivoId}`}
            target="_blank"
            rel="noopener"
            className={buttonClasses({ variant: "secondary", size: "sm" })}
          >
            <Download size={16} aria-hidden="true" />
            {v.pdfAssinadoArquivoId ? "Baixar PDF assinado" : "Baixar PDF"}
            <span className="sr-only"> da versão {v.numero}</span>
          </a>
        ),
      }}
      vazio={<EmptyState icone={FileClock} titulo="Ainda não emitido." />}
    />
  );
}

/** "08/26" para a coluna do mês (UI). */
const mesAno = (referencia: string) => `${referencia.slice(5, 7)}/${referencia.slice(2, 4)}`;

/**
 * Aba Cronograma (doc 08 §7.3): grade por tipo, linhas = atividades, colunas = meses 1..N; "•"
 * prevista, "Ø" não prevista, legenda sempre visível. Rola na horizontal dentro do próprio
 * componente, com a coluna "Atividade" fixa à esquerda. Em `RASCUNHO` é pré-visualização (DM-05).
 * Tipo sem equipamento `ATIVO` não entra (RN-023).
 */
function Cronograma({ p }: { p: PmocCompleto }) {
  const tipos = p.tipos.filter((t) => t.equipamentosAtivos > 0 && t.atividades.length > 0);
  const fora = p.tipos.filter((t) => t.equipamentosAtivos === 0 && t.atividades.length > 0);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-body text-text">
          <span className="font-semibold tabular-nums">{p.ocorrenciasPrevistas}</span> ocorrências
          previstas (equipamento × atividade × mês).
        </p>
        <dl className="flex gap-4 text-small text-text-muted" aria-label="Legenda">
          <div className="flex items-center gap-1">
            <dt className="font-semibold text-action">•</dt>
            <dd>Prevista</dd>
          </div>
          <div className="flex items-center gap-1">
            <dt className="text-text-hint">Ø</dt>
            <dd>Não prevista</dd>
          </div>
        </dl>
      </div>
      {p.situacao === "RASCUNHO" ? (
        <Alert tom="info">Pré-visualização: nada é gravado até a emissão.</Alert>
      ) : (
        <p className="text-small text-text-muted">
          Cronograma gravado na emissão e atualizado pelas mudanças no plano e nos equipamentos
          (RN-015). Um mês fica "•" se a atividade está prevista para algum equipamento.
        </p>
      )}
      {tipos.length === 0 && (
        <Card>
          <EmptyState titulo="Nenhuma atividade prevista." />
        </Card>
      )}
      {tipos.map((t) => (
        <Card
          key={t.id}
          titulo={t.nome}
          descricao={`${t.equipamentosAtivos} ${t.equipamentosAtivos === 1 ? "equipamento" : "equipamentos"}`}
        >
          <div className="overflow-x-auto rounded-md border border-border-subtle">
            <table
              className="w-full border-collapse text-body"
              aria-label={`Cronograma de ${t.nome}`}
            >
              <thead className="bg-surface-muted">
                <tr>
                  <th
                    scope="col"
                    className="sticky left-0 z-sticky min-w-56 border-b border-r border-border bg-surface-muted px-4 py-3 text-left text-h5 text-text-label"
                  >
                    Atividade
                  </th>
                  {p.calendario.map((m) => (
                    <th
                      key={m.indice}
                      scope="col"
                      title={`Mês ${m.indice}`}
                      className="border-b border-border px-2 py-3 text-center text-h5 font-semibold whitespace-nowrap text-text-label tabular-nums"
                    >
                      {mesAno(m.referencia)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {t.atividades.map((a) => (
                  <tr
                    key={a.id}
                    className="border-b border-border-subtle last:border-b-0 hover:bg-surface-muted"
                  >
                    <th
                      scope="row"
                      className="sticky left-0 z-sticky border-r border-border bg-surface px-4 py-2 text-left font-normal text-text"
                    >
                      {a.titulo}{" "}
                      <span className="text-small text-text-muted">({a.periodicidade})</span>
                    </th>
                    {p.calendario.map((m) => {
                      const prevista = a.previstos.includes(m.indice);
                      return (
                        <td
                          key={m.indice}
                          className={
                            prevista
                              ? "px-2 py-2 text-center font-semibold text-action"
                              : "px-2 py-2 text-center text-text-hint"
                          }
                        >
                          <span aria-hidden="true">{prevista ? "•" : "Ø"}</span>
                          <span className="sr-only">{prevista ? "Prevista" : "Não prevista"}</span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ))}
      {fora.length > 0 && (
        <p className="text-small text-text-muted">
          Sem equipamento ativo, fora do cronograma: {fora.map((t) => t.nome).join(", ")}.
        </p>
      )}
    </div>
  );
}

/**
 * Aba "Ficha histórico" (TL-120; RF-16.1; RN-150): grade por equipamento com o estado gravado de cada
 * ocorrência e "Baixar ficha atualizada" (RN-131; FL-09).
 */
function FichaHistorico({ p, ficha }: { p: PmocCompleto; ficha: EquipamentoDaFicha[] }) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <p className="text-small text-text-muted">
          Legenda: {LEGENDA_FICHA.join(" · ")} · vazio – previsto. A ficha atualizada é um PDF novo,
          sem assinatura; o PMOC assinado não muda (RN-131).
        </p>
        <BaixarFicha pmocId={p.id} acao={gerarFichaAction} />
      </div>
      {ficha.length === 0 && (
        <Card>
          <EmptyState titulo="Nenhuma ocorrência no cronograma." />
        </Card>
      )}
      {ficha.map((e) => (
        <Card key={e.id} titulo={e.tag} descricao={e.tipo}>
          <div className="overflow-x-auto rounded-md border border-border-subtle">
            <table className="w-full border-collapse text-body" aria-label={`Ficha de ${e.tag}`}>
              <thead className="bg-surface-muted">
                <tr>
                  <th
                    scope="col"
                    className="sticky left-0 z-sticky min-w-56 border-b border-r border-border bg-surface-muted px-4 py-3 text-left text-h5 text-text-label"
                  >
                    Atividade
                  </th>
                  {p.calendario.map((m) => (
                    <th
                      key={m.indice}
                      scope="col"
                      className="border-b border-border px-2 py-3 text-center text-h5 font-semibold whitespace-nowrap text-text-label tabular-nums"
                    >
                      {mesAno(m.referencia)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {e.atividades.map((a) => (
                  <tr key={a.id} className="border-b border-border-subtle last:border-b-0">
                    <th
                      scope="row"
                      className="sticky left-0 z-sticky border-r border-border bg-surface px-4 py-2 text-left font-normal text-text"
                    >
                      {a.titulo}
                    </th>
                    {p.calendario.map((m) => {
                      const estado = a.estados[m.indice] ?? "NAO_PREVISTA";
                      return (
                        <td
                          key={m.indice}
                          className={
                            estado === "NOK" || estado === "PENDENTE"
                              ? "px-2 py-2 text-center font-semibold text-danger-text"
                              : estado === "OK"
                                ? "px-2 py-2 text-center font-semibold text-success-text"
                                : "px-2 py-2 text-center text-text-hint"
                          }
                        >
                          {ROTULO_CELULA[estado]}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ))}
    </div>
  );
}
