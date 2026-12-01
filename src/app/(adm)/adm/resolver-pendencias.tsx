"use client";
import { ListChecks } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { Dialog } from "@/components/ui/dialog";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/field";
import { avisar } from "@/components/ui/toaster";
import { dataBr, mesDeReferencia } from "@/lib/agenda";
import { chamarAcao } from "@/lib/chamar-acao";
import { TEXTO_MAX } from "@/lib/execucao";
import {
  type AcaoDaPendencia,
  type CampoDaResolucao,
  errosDaResolucao,
  MENSAGEM_LOTE,
  mesmoLote,
  ROTULO_ACAO_DA_PENDENCIA,
} from "@/lib/pendencias";
import { resolverPendenciasAction } from "./actions";

/** Linha do grupo "Ocorrências pendentes" (TL-100; RN-108) com o que o TL-134 precisa. */
export interface PendenciaNaTela {
  ocorrenciaId: string;
  rowVersion: number;
  pmocId: string;
  clienteNome: string;
  localId: string;
  localNome: string;
  tag: string;
  atividade: string;
  natureza: "VERIFICACAO" | "MEDICAO";
  unidade: string | null;
  /** `YYYY-MM-DD`, 1º dia do mês previsto. */
  mes: string;
  pendenteDesde: string;
  visitaId: string | null;
  visitaEstado: string | null;
  tecnicoNome: string | null;
}

const ACOES = Object.keys(ROTULO_ACAO_DA_PENDENCIA) as AcaoDaPendencia[];

/**
 * TL-100 grupo "Ocorrências pendentes" com seleção (doc 08 §5 "Resolver selecionadas"): caixa por
 * linha, barra "{n} selecionadas" e o botão que abre o TL-134, habilitado só com ocorrências da mesma
 * visita/mês (E-15.3, motivo visível). Tocar a linha continua abrindo a visita (FL-20).
 */
export function PendenciasDoPainel({ linhas, hoje }: { linhas: PendenciaNaTela[]; hoje: string }) {
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set());
  const [aberto, setAberto] = useState(false);
  const selecionadas = linhas.filter((l) => marcadas.has(l.ocorrenciaId));
  const loteValido = mesmoLote(selecionadas);

  function alternar(id: string, marcar: boolean) {
    setMarcadas((s) => {
      const n = new Set(s);
      if (marcar) n.add(id);
      else n.delete(id);
      return n;
    });
  }

  return (
    <>
      {marcadas.size > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-border-subtle bg-surface-muted px-4 py-2">
          <span className="text-body-strong text-text" aria-live="polite">
            {marcadas.size} {marcadas.size === 1 ? "selecionada" : "selecionadas"}
          </span>
          <Button
            variant="primary"
            size="sm"
            disabled={!loteValido}
            aria-describedby={loteValido ? undefined : "lote-invalido"}
            icon={<ListChecks size={16} aria-hidden="true" />}
            onClick={() => setAberto(true)}
          >
            Resolver selecionadas
          </Button>
          <Button variant="tertiary" size="sm" onClick={() => setMarcadas(new Set())}>
            Limpar seleção
          </Button>
          {!loteValido && (
            <span id="lote-invalido" className="text-small text-text-muted">
              {MENSAGEM_LOTE}
            </span>
          )}
        </div>
      )}
      <DataTable
        embutida
        rotulo="Ocorrências pendentes"
        linhas={linhas}
        chave={(l) => l.ocorrenciaId}
        href={(l) => (l.visitaId ? `/adm/visitas/${l.visitaId}` : `/adm/agenda?local=${l.localId}`)}
        colunas={[
          { titulo: "TAG", celula: (l) => <span className="font-mono">{l.tag}</span> },
          { titulo: "Cliente", celula: (l) => l.clienteNome, ocultarNoCelular: true },
          { titulo: "Local", celula: (l) => l.localNome },
          { titulo: "Atividade", celula: (l) => l.atividade },
          { titulo: "Mês previsto", celula: (l) => mesDeReferencia(l.mes), numerico: true },
          { titulo: "Pendente desde", celula: (l) => dataBr(l.pendenteDesde), numerico: true },
        ]}
        acao={{
          titulo: "Selecionar",
          celula: (l) => (
            <Checkbox
              label={<span className="sr-only">{`Selecionar ${l.tag} – ${l.atividade}`}</span>}
              checked={marcadas.has(l.ocorrenciaId)}
              onChange={(ev) => alternar(l.ocorrenciaId, ev.target.checked)}
            />
          ),
        }}
      />
      {aberto && (
        <ResolverPendencias
          itens={selecionadas}
          hoje={hoje}
          aoFechar={() => setAberto(false)}
          aoResolver={() => {
            setAberto(false);
            setMarcadas(new Set());
          }}
        />
      )}
    </>
  );
}

interface Escolha {
  acao: AcaoDaPendencia | "";
  data: string;
  valor: string;
  observacao: string;
}

const VAZIA: Escolha = { acao: "", data: "", valor: "", observacao: "" };

/** `""` → `null`; vírgula decimal; texto que não é número → `NaN` (vira "Valor inválido."). */
const valorDe = (t: string) => (t.trim() === "" ? null : Number(t.trim().replace(",", ".")));

/**
 * TL-134 – Resolver pendências (diálogo 800 px; FL-15; RN-091): uma escolha por ocorrência, com
 * "Aplicar a todas" para o lote; a data só no OK, o valor só no OK de medição, a observação
 * obrigatória em NOK e Dispensar (CA-30.1). Aviso fixo E-15.6 e, na visita em andamento, E-15.5.
 */
function ResolverPendencias({
  itens,
  hoje,
  aoFechar,
  aoResolver,
}: {
  itens: PendenciaNaTela[];
  hoje: string;
  aoFechar: () => void;
  aoResolver: () => void;
}) {
  const router = useRouter();
  const id = useId();
  const [escolhas, setEscolhas] = useState<Record<string, Escolha>>({});
  const [todas, setTodas] = useState<Escolha>(VAZIA);
  const [erros, setErros] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const de = (o: string) => escolhas[o] ?? VAZIA;
  const mudar = (o: string, p: Partial<Escolha>) =>
    setEscolhas((m) => ({ ...m, [o]: { ...(m[o] ?? VAZIA), ...p } }));
  const emAndamento = itens.filter((i) => i.visitaEstado === "EM_ANDAMENTO");
  const tecnicos = [...new Set(emAndamento.map((i) => i.tecnicoNome).filter(Boolean))];

  function aplicarATodas() {
    setEscolhas(
      Object.fromEntries(
        itens.map((i) => [i.ocorrenciaId, { ...todas, valor: de(i.ocorrenciaId).valor }]),
      ),
    );
  }

  async function confirmar() {
    const e: Record<string, string> = {};
    for (const i of itens) {
      const x = de(i.ocorrenciaId);
      const r = errosDaResolucao(
        {
          acao: x.acao || null,
          dataDeExecucao: x.data || null,
          valorMedido: x.acao === "OK" && i.natureza === "MEDICAO" ? valorDe(x.valor) : null,
          observacao: x.observacao,
        },
        i.natureza,
        hoje,
      );
      for (const [campo, msg] of Object.entries(r)) e[`itens.${i.ocorrenciaId}.${campo}`] = msg;
    }
    setErros(e);
    if (Object.keys(e).length > 0) return;
    setErro(null);
    setEnviando(true);
    const r = await chamarAcao(
      resolverPendenciasAction({
        itens: itens.map((i) => {
          const x = de(i.ocorrenciaId);
          return {
            ocorrenciaId: i.ocorrenciaId,
            rowVersion: i.rowVersion,
            acao: x.acao,
            dataDeExecucao: x.acao === "OK" ? x.data : null,
            valorMedido: x.acao === "OK" && i.natureza === "MEDICAO" ? valorDe(x.valor) : null,
            observacao: x.observacao.trim() || null,
          };
        }),
      }),
    );
    setEnviando(false);
    if (r.tipo === "conflito") {
      setErro("Esta pendência foi alterada por outra pessoa. Recarregue a página."); // E-15.4
      return;
    }
    if (r.tipo === "erro") {
      setErros(r.campos ?? {});
      setErro(r.mensagem);
      return;
    }
    avisar.sucesso(
      itens.length === 1 ? "Pendência resolvida." : `${itens.length} pendências resolvidas.`,
    );
    aoResolver();
    router.refresh();
  }

  const erroDe = (o: string, c: CampoDaResolucao) => erros[`itens.${o}.${c}`] ?? null;

  return (
    <Dialog
      aberto
      aoFechar={aoFechar}
      titulo="Resolver pendências"
      largura="lg"
      travado={enviando}
      onSubmit={() => void confirmar()}
      rodape={
        <>
          <Button variant="secondary" disabled={enviando} onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="submit" variant="primary" loading={enviando}>
            {enviando ? "Gravando…" : "Confirmar"}
          </Button>
        </>
      }
    >
      <Alert tom="info">A resolução de pendência não gera relatório para o cliente.</Alert>
      {tecnicos.length > 0 && (
        <Alert tom="warning">
          {emAndamento.length === 1 ? "Esta pendência está" : "Há pendências"} na visita em
          andamento de {tecnicos.join(", ")}.
        </Alert>
      )}
      {erro && <Alert tom="danger">{erro}</Alert>}

      {itens.length > 1 && (
        <fieldset className="flex min-w-0 flex-col gap-3 rounded-md border border-border-subtle p-4">
          <legend className="px-1 text-body-strong text-text">Aplicar a todas</legend>
          <div className="grid gap-3 md:grid-cols-3">
            <Field id={`${id}-todas-acao`} label="Resultado">
              <Select
                value={todas.acao}
                onChange={(ev) => setTodas({ ...todas, acao: ev.target.value as Escolha["acao"] })}
              >
                <option value="">Selecione…</option>
                {ACOES.map((a) => (
                  <option key={a} value={a}>
                    {ROTULO_ACAO_DA_PENDENCIA[a]}
                  </option>
                ))}
              </Select>
            </Field>
            {todas.acao === "OK" && (
              <Field id={`${id}-todas-data`} label="Data de execução">
                <Input
                  type="date"
                  max={hoje}
                  value={todas.data}
                  onChange={(ev) => setTodas({ ...todas, data: ev.target.value })}
                />
              </Field>
            )}
            <Field
              id={`${id}-todas-obs`}
              label="Observação"
              opcional={todas.acao !== "NOK" && todas.acao !== "DISPENSAR"}
            >
              <Input
                value={todas.observacao}
                maxLength={TEXTO_MAX}
                onChange={(ev) => setTodas({ ...todas, observacao: ev.target.value })}
              />
            </Field>
          </div>
          <Button size="sm" className="self-start" onClick={aplicarATodas}>
            Aplicar
          </Button>
        </fieldset>
      )}

      <ul className="flex flex-col divide-y divide-border-subtle">
        {itens.map((i) => {
          const x = de(i.ocorrenciaId);
          const o = i.ocorrenciaId;
          const pedeObservacao = x.acao === "NOK" || x.acao === "DISPENSAR";
          return (
            <li key={o} className="flex flex-col gap-3 py-3">
              <p className="text-body-strong text-text">
                <span className="font-mono">{i.tag}</span> – {i.atividade}
                <span className="block text-small font-normal text-text-muted">
                  Mês previsto {mesDeReferencia(i.mes)} ·{" "}
                  {i.natureza === "MEDICAO"
                    ? `Medição${i.unidade ? ` (${i.unidade})` : ""}`
                    : "Verificação"}
                </span>
              </p>
              <div className="grid gap-3 md:grid-cols-3">
                <Field id={`${id}-${o}-acao`} label="Resultado" erro={erroDe(o, "acao")}>
                  <Select
                    value={x.acao}
                    onChange={(ev) => mudar(o, { acao: ev.target.value as Escolha["acao"] })}
                  >
                    <option value="">Selecione…</option>
                    {ACOES.map((a) => (
                      <option key={a} value={a}>
                        {ROTULO_ACAO_DA_PENDENCIA[a]}
                      </option>
                    ))}
                  </Select>
                </Field>
                {x.acao === "OK" && (
                  <Field
                    id={`${id}-${o}-data`}
                    label="Data de execução"
                    erro={erroDe(o, "dataDeExecucao")}
                  >
                    <Input
                      type="date"
                      max={hoje}
                      value={x.data}
                      onChange={(ev) => mudar(o, { data: ev.target.value })}
                    />
                  </Field>
                )}
                {x.acao === "OK" && i.natureza === "MEDICAO" && (
                  <Field
                    id={`${id}-${o}-valor`}
                    label={`Valor medido${i.unidade ? ` (${i.unidade})` : ""}`}
                    erro={erroDe(o, "valorMedido")}
                  >
                    <Input
                      inputMode="decimal"
                      autoComplete="off"
                      value={x.valor}
                      onChange={(ev) => mudar(o, { valor: ev.target.value })}
                    />
                  </Field>
                )}
              </div>
              <Field
                id={`${id}-${o}-obs`}
                label="Observação"
                opcional={!pedeObservacao}
                dica={x.acao === "CANCELAR" ? "Fica no histórico de auditoria." : undefined}
                erro={erroDe(o, "observacao")}
              >
                <Textarea
                  rows={2}
                  value={x.observacao}
                  maxLength={TEXTO_MAX}
                  onChange={(ev) => mudar(o, { observacao: ev.target.value })}
                />
              </Field>
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}
