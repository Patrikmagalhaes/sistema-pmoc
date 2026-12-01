"use client";
import { Check, CheckCheck, ChevronDown, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useState } from "react";
import { Conflito } from "@/components/conflito";
import { StatusBadge, Tag } from "@/components/status-badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import {
  Checkbox,
  Field,
  FieldError,
  FieldRow,
  Input,
  Select,
  Textarea,
} from "@/components/ui/field";
import { FormActions } from "@/components/ui/form-actions";
import { avisar } from "@/components/ui/toaster";
import { dataBr, mesDeReferencia } from "@/lib/agenda";
import { chamarAcao } from "@/lib/chamar-acao";
import { cn } from "@/lib/cn";
import {
  type Faltante,
  faltantesDoRegistro,
  MENSAGEM_FALTANTE,
  mensagemDoCampo,
  type Resultado,
  TEXTO_MAX,
} from "@/lib/execucao";
import type { AtividadeDoLancamento, LancamentoDaVisita } from "@/modules/execucao";
import { finalizarLancamentoAction, salvarLancamentoAction } from "./actions";
import { type FotoNaTela, FotosDoEquipamento } from "./fotos";

/** O que a tela edita de um registro; o valor fica como texto até gravar (vírgula decimal). */
interface Rascunho {
  resultado: Resultado | null;
  requerCorretiva: boolean;
  valor: string;
  observacao: string;
}

const VAZIO: Rascunho = { resultado: null, requerCorretiva: false, valor: "", observacao: "" };

/** `220.5` → `"220,5"`. */
const textoDoValor = (n: number | null) => (n === null ? "" : String(n).replace(".", ","));

/** E-11.7: só número, com vírgula ou ponto; `numeric(14,4)`. */
const DIGITANDO_VALOR = /^-?\d{0,10}([.,]\d{0,4})?$/;

/** `""` → `null`; texto que não é número → `undefined`. */
function valorDoTexto(t: string): number | null | undefined {
  const x = t.trim();
  if (x === "") return null;
  if (!/^-?\d+([.,]\d*)?$/.test(x)) return undefined;
  return Number(x.replace(",", "."));
}

const igual = (a: Rascunho, b: Rascunho) =>
  a.resultado === b.resultado &&
  a.requerCorretiva === b.requerCorretiva &&
  a.valor === b.valor &&
  a.observacao.trim() === b.observacao.trim();

const idDoItem = (ocorrenciaId: string) => `atividade-${ocorrenciaId}`;

/** Data de execução e técnico executor (FL-13 passo 2): ficam na tela quando o rascunho é salvo. */
interface Cabecalho {
  data: string;
  executor: string;
}

/**
 * TL-132: o cabeçalho fica fora da parte que recomeça do servidor a cada gravação (`versao`), porque
 * o rascunho não grava data nem executor (só a finalização).
 */
export function Lancamento({ l, versao }: { l: LancamentoDaVisita; versao: string }) {
  const [cabecalho, setCabecalho] = useState<Cabecalho>({
    data: l.visita.dataDeExecucao ?? "",
    executor: l.visita.executorId ?? l.visita.tecnico?.id ?? "",
  });
  return <LancamentoForm key={versao} l={l} cabecalho={cabecalho} setCabecalho={setCabecalho} />;
}

/**
 * TL-132 (FL-13; doc 08 §3.13 em desktop): cabeçalho com data de execução e técnico executor,
 * equipamentos em blocos recolhíveis com as atividades em linhas, fotos e observação geral. Grava só
 * o que mudou; o servidor confere tudo de novo (RN-085, RN-090).
 */
function LancamentoForm({
  l,
  cabecalho,
  setCabecalho,
}: {
  l: LancamentoDaVisita;
  cabecalho: Cabecalho;
  setCabecalho: (c: Cabecalho) => void;
}) {
  const router = useRouter();
  const v = l.visita;
  const corrigir = l.modo === "CORRIGIR";
  const idCampo = useId();

  const inicial = useMemo(() => {
    const m: Record<string, Rascunho> = {};
    for (const r of l.registros) {
      m[r.ocorrenciaId] = {
        resultado: r.resultado,
        requerCorretiva: r.requerCorretiva,
        valor: textoDoValor(r.valorMedido),
        observacao: r.observacao ?? "",
      };
    }
    return m;
  }, [l.registros]);
  const notasIniciais = useMemo(
    () => Object.fromEntries(l.observacoes.map((o) => [o.equipamentoId, o.observacao])),
    [l.observacoes],
  );

  const [itens, setItens] = useState<Record<string, Rascunho>>(inicial);
  const [notas, setNotas] = useState<Record<string, string>>(notasIniciais);
  const [fotos, setFotos] = useState<FotoNaTela[]>(l.fotos);
  const { data, executor } = cabecalho;
  const setData = (d: string) => setCabecalho({ ...cabecalho, data: d });
  const setExecutor = (e: string) => setCabecalho({ ...cabecalho, executor: e });
  const [motivo, setMotivo] = useState("");
  const [erros, setErros] = useState<Record<string, string>>({});
  const [revelar, setRevelar] = useState(false);
  const [conflito, setConflito] = useState(false);
  const [salvando, setSalvando] = useState(false);

  const editaveis = l.atividades.filter((a) => a.editavel);
  const itemDe = (id: string) => itens[id] ?? VAZIO;
  const fotosPorEquipamento = (eq: string) => fotos.filter((f) => f.equipamentoId === eq).length;

  const faltantesPorItem = new Map<string, Faltante[]>();
  for (const a of editaveis) {
    const x = itemDe(a.ocorrenciaId);
    const f = faltantesDoRegistro(
      a,
      { ...x, valorMedido: valorDoTexto(x.valor) ?? null },
      fotosPorEquipamento(a.equipamentoId),
    );
    if (f.length > 0) faltantesPorItem.set(a.ocorrenciaId, f);
  }
  const faltam = faltantesPorItem.size;
  const primeiroFaltante = editaveis.find((a) => faltantesPorItem.has(a.ocorrenciaId));

  const mudouExecucao =
    corrigir && (data !== (v.dataDeExecucao ?? "") || executor !== v.executorId);
  const alterados = editaveis.filter(
    (a) => !igual(itemDe(a.ocorrenciaId), inicial[a.ocorrenciaId] ?? VAZIO),
  );
  const notasAlteradas = l.equipamentos.filter(
    (e) => (notas[e.id] ?? "").trim() !== (notasIniciais[e.id] ?? "").trim(),
  );
  const sujo = alterados.length > 0 || notasAlteradas.length > 0 || mudouExecucao;

  // UF-08: sair com alteração não salva pede confirmação do navegador.
  useEffect(() => {
    if (!sujo) return;
    const aviso = (ev: BeforeUnloadEvent) => ev.preventDefault();
    window.addEventListener("beforeunload", aviso);
    return () => window.removeEventListener("beforeunload", aviso);
  }, [sujo]);

  function mudar(ocorrenciaId: string, p: Partial<Rascunho>) {
    setItens((m) => ({ ...m, [ocorrenciaId]: { ...(m[ocorrenciaId] ?? VAZIO), ...p } }));
  }

  /** DFT-13: só atividades de verificação sem marcação do equipamento. */
  function marcarTodasComoOk(equipamentoId: string) {
    setItens((m) => {
      const n = { ...m };
      for (const a of editaveis) {
        if (a.equipamentoId !== equipamentoId || a.natureza !== "VERIFICACAO") continue;
        if ((n[a.ocorrenciaId] ?? VAZIO).resultado === null) {
          n[a.ocorrenciaId] = { ...(n[a.ocorrenciaId] ?? VAZIO), resultado: "OK" };
        }
      }
      return n;
    });
  }

  /** Corpo das actions: só o que mudou, com a versão lida (UF-07). */
  function montar(): { corpo: Record<string, unknown> } | { erros: Record<string, string> } {
    const e: Record<string, string> = {};
    const registros = alterados.map((a) => {
      const x = itemDe(a.ocorrenciaId);
      const valorMedido = valorDoTexto(x.valor);
      if (valorMedido === undefined) {
        e[`registros.${a.ocorrenciaId}.valorMedido`] =
          "Informe só números, com vírgula para decimais.";
      }
      return {
        ocorrenciaId: a.ocorrenciaId,
        rowVersion: l.registros.find((r) => r.ocorrenciaId === a.ocorrenciaId)?.rowVersion ?? null,
        resultado: x.resultado,
        valorMedido: valorMedido ?? null,
        requerCorretiva: x.resultado === "OK" && x.requerCorretiva,
        observacao: x.observacao.trim() === "" ? null : x.observacao,
      };
    });
    if (Object.keys(e).length > 0) return { erros: e };
    const observacoes = notasAlteradas.map((q) => ({
      equipamentoId: q.id,
      rowVersion: l.observacoes.find((o) => o.equipamentoId === q.id)?.rowVersion ?? null,
      observacao: notas[q.id] ?? "",
    }));
    return {
      corpo: {
        visitaId: v.id,
        registros,
        observacoes,
        ...(mudouExecucao ? { dataDeExecucao: data, executorId: executor } : {}),
        ...(corrigir && motivo.trim() ? { motivo } : {}),
      },
    };
  }

  async function salvar() {
    const m = montar();
    if ("erros" in m) {
      setErros(m.erros);
      return;
    }
    setSalvando(true);
    const r = await chamarAcao(salvarLancamentoAction(m.corpo));
    setSalvando(false);
    if (r.tipo === "conflito") return setConflito(true);
    if (r.tipo === "erro") {
      setErros(r.campos ?? {});
      setRevelar(true);
      avisar.erro(r.mensagem);
      return;
    }
    setErros({});
    avisar.sucesso(corrigir ? "Correção salva." : "Rascunho salvo.");
    router.refresh();
  }

  async function finalizar(): Promise<string | false | null> {
    const m = montar();
    if ("erros" in m) {
      setErros(m.erros);
      return false;
    }
    const r = await chamarAcao(
      finalizarLancamentoAction({ ...m.corpo, dataDeExecucao: data, executorId: executor }),
    );
    if (r.tipo === "conflito") {
      setConflito(true);
      return null;
    }
    if (r.tipo === "erro") {
      setErros(r.campos ?? {});
      setRevelar(true);
      return r.mensagem;
    }
    avisar.sucesso("Visita registrada.");
    router.push(`/adm/visitas/${v.id}`);
    return null;
  }

  const nomeDoExecutor = l.tecnicos.find((t) => t.id === executor)?.nome;
  const bloqueioFinalizar = !data
    ? "Informe a data de execução."
    : !executor
      ? "Escolha o técnico executor."
      : faltam > 0
        ? `Faltam ${faltam} ${faltam === 1 ? "item" : "itens"}.`
        : null;

  return (
    <>
      {conflito && <Conflito />}

      <Card titulo="Execução">
        <div className="flex flex-col gap-4">
          <FieldRow>
            <Field id={`${idCampo}-data`} label="Data de execução" erro={erros.dataDeExecucao}>
              <Input
                type="date"
                value={data}
                max={l.hoje}
                onChange={(ev) => setData(ev.target.value)}
              />
            </Field>
            <Field id={`${idCampo}-executor`} label="Técnico executor" erro={erros.executorId}>
              <Select value={executor} onChange={(ev) => setExecutor(ev.target.value)}>
                <option value="">Selecione…</option>
                {l.tecnicos.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.ativo ? t.nome : `${t.nome} (inativo)`}
                  </option>
                ))}
              </Select>
            </Field>
          </FieldRow>
          {corrigir && (
            <Field
              id={`${idCampo}-motivo`}
              label="Motivo da correção"
              opcional
              dica="Fica no histórico de auditoria."
            >
              <Textarea
                value={motivo}
                maxLength={TEXTO_MAX}
                onChange={(ev) => setMotivo(ev.target.value)}
              />
            </Field>
          )}
          {!corrigir && (
            <p className="text-small text-text-muted" aria-live="polite">
              {faltam === 0 ? (
                "Nada faltando para finalizar."
              ) : (
                <>
                  Faltam {faltam} {faltam === 1 ? "item" : "itens"}.{" "}
                  {primeiroFaltante && (
                    <a
                      href={`#${idDoItem(primeiroFaltante.ocorrenciaId)}`}
                      onClick={() => setRevelar(true)}
                    >
                      Ir ao primeiro
                    </a>
                  )}
                </>
              )}
            </p>
          )}
        </div>
      </Card>

      {l.equipamentos.map((e) => {
        const atividades = l.atividades.filter((a) => a.equipamentoId === e.id);
        const feitas = atividades.filter(
          (a) => !a.editavel || !faltantesPorItem.has(a.ocorrenciaId),
        ).length;
        const exigeFoto = atividades.some((a) => a.editavel && a.exigeFoto);
        const semFoto = atividades.some((a) =>
          faltantesPorItem.get(a.ocorrenciaId)?.includes("SEM_FOTO"),
        );
        const podeMarcarTodas = atividades.some(
          (a) =>
            a.editavel && a.natureza === "VERIFICACAO" && itemDe(a.ocorrenciaId).resultado === null,
        );
        return (
          <details
            key={e.id}
            open
            className="group rounded-lg border border-border bg-surface shadow-1"
          >
            <summary className="flex min-h-14 cursor-pointer list-none flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-6 [&::-webkit-details-marker]:hidden">
              <span className="flex min-w-0 flex-col">
                <span className="font-mono text-h3 text-text">{e.tag}</span>
                <span className="text-small text-text-muted">
                  {[e.tipo, e.ambiente].join(" · ")}
                  {!e.ativo && " · inativo"}
                </span>
              </span>
              <span className="flex items-center gap-3">
                <span className="text-small text-text-muted tabular-nums">
                  {feitas} de {atividades.length} atividades
                </span>
                <ChevronDown
                  size={20}
                  aria-hidden="true"
                  className="shrink-0 text-text-muted transition-transform group-open:rotate-180"
                />
              </span>
            </summary>
            <div className="flex flex-col gap-4 border-t border-border-subtle px-4 py-4 md:px-6">
              {podeMarcarTodas && (
                <Button
                  variant="secondary"
                  size="sm"
                  className="self-start"
                  icon={<CheckCheck size={16} aria-hidden="true" />}
                  onClick={() => marcarTodasComoOk(e.id)}
                >
                  Marcar todas como OK
                </Button>
              )}
              <ul className="flex flex-col divide-y divide-border-subtle">
                {atividades.map((a) => (
                  <li key={a.ocorrenciaId} id={idDoItem(a.ocorrenciaId)} className="py-3">
                    {a.editavel ? (
                      <LinhaDaAtividade
                        a={a}
                        x={itemDe(a.ocorrenciaId)}
                        corrigir={corrigir}
                        faltantes={revelar ? (faltantesPorItem.get(a.ocorrenciaId) ?? []) : []}
                        erros={erros}
                        onMudar={(p) => mudar(a.ocorrenciaId, p)}
                      />
                    ) : (
                      <AtividadeSoLeitura a={a} />
                    )}
                  </li>
                ))}
              </ul>
              <FotosDoEquipamento
                visitaId={v.id}
                equipamentoId={e.id}
                tag={e.tag}
                fotos={fotos.filter((f) => f.equipamentoId === e.id)}
                exigeFoto={exigeFoto}
                erro={revelar && semFoto ? "Envie pelo menos uma foto do equipamento." : null}
                aoAdicionar={(f) => setFotos((x) => [...x, f])}
                aoExcluir={(id) => setFotos((x) => x.filter((f) => f.id !== id))}
              />
              <Field
                id={`${idCampo}-nota-${e.id}`}
                label="Observação geral do equipamento"
                opcional
                erro={erros[`observacoes.${e.id}`]}
              >
                <Textarea
                  value={notas[e.id] ?? ""}
                  maxLength={TEXTO_MAX}
                  onChange={(ev) => setNotas((n) => ({ ...n, [e.id]: ev.target.value }))}
                />
              </Field>
            </div>
          </details>
        );
      })}

      <FormActions>
        <Link href={`/adm/visitas/${v.id}`} className={buttonClasses({ variant: "tertiary" })}>
          Voltar para a visita
        </Link>
        {corrigir ? (
          <Button variant="primary" loading={salvando} disabled={!sujo} onClick={salvar}>
            Salvar correção
          </Button>
        ) : (
          <>
            <Button variant="secondary" loading={salvando} disabled={!sujo} onClick={salvar}>
              Salvar rascunho
            </Button>
            <ConfirmDialog
              gatilho={{
                rotulo: "Finalizar visita",
                variant: "primary",
                bloqueio: bloqueioFinalizar,
                icone: <Check size={16} aria-hidden="true" />,
              }}
              titulo="Finalizar a visita?"
              efeito={
                <>
                  A visita fica registrada pelo painel, executada por {nomeDoExecutor ?? "—"} em{" "}
                  {data ? dataBr(data) : "—"}. Os registros não voltam a rascunho: depois, só pela
                  correção. O relatório fica em rascunho para você gerar e enviar.
                </>
              }
              confirmar={{ rotulo: "Finalizar visita", carregando: "Finalizando…" }}
              destrutiva={false}
              onConfirmar={finalizar}
            />
          </>
        )}
      </FormActions>
    </>
  );
}

/** Uma atividade em linha (doc 08 §3.13 em desktop): OK/NOK, valor, corretiva e observação. */
function LinhaDaAtividade({
  a,
  x,
  corrigir,
  faltantes,
  erros,
  onMudar,
}: {
  a: AtividadeDoLancamento;
  x: Rascunho;
  corrigir: boolean;
  /** Mostrados depois de tentar gravar ou ir ao faltante. */
  faltantes: Faltante[];
  erros: Record<string, string>;
  onMudar: (p: Partial<Rascunho>) => void;
}) {
  const id = useId();
  const chave = `registros.${a.ocorrenciaId}`;
  const medicao = a.natureza === "MEDICAO";
  const pedeObservacao = x.resultado === "NOK" || x.requerCorretiva;
  const ver = (f: Faltante) => faltantes.includes(f);
  const valor = valorDoTexto(x.valor);
  const erroDoValor =
    erros[`${chave}.valorMedido`] ??
    (valor === undefined
      ? "Informe só números, com vírgula para decimais."
      : ver("SEM_VALOR")
        ? mensagemDoCampo.valor(a.unidade)
        : null);
  const erroDaObservacao =
    erros[`${chave}.observacao`] ??
    (ver("NOK_SEM_OBSERVACAO")
      ? mensagemDoCampo.nok
      : ver("CORRETIVA_SEM_OBSERVACAO")
        ? mensagemDoCampo.corretiva
        : null);
  const outros = faltantes.filter((f) => f === "SEM_MARCACAO");
  const incompleto = faltantes.length > 0 && faltantes.some((f) => f !== "SEM_FOTO");
  const pendenteDe = a.estado === "PENDENTE" ? mesDeReferencia(a.mesReferencia) : null;

  return (
    <fieldset
      aria-labelledby={`${id}-titulo`}
      className={cn(
        "grid min-w-0 gap-3 rounded-md border-l-4 pl-3 md:grid-cols-[minmax(0,2fr)_auto_minmax(0,3fr)]",
        incompleto
          ? "border-l-danger-solid"
          : x.resultado === "OK"
            ? "border-l-success-solid"
            : x.resultado === "NOK"
              ? "border-l-danger-solid"
              : "border-l-transparent",
      )}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <p id={`${id}-titulo`} className="text-body-strong break-words text-text">
          {a.titulo}
        </p>
        {(pendenteDe || a.exigeFoto || medicao) && (
          <div className="flex flex-wrap gap-2">
            {pendenteDe && <Tag tom="warning">{`Pendente de ${pendenteDe}`}</Tag>}
            {a.exigeFoto && <Tag tom="warning">Foto obrigatória</Tag>}
            {medicao && <Tag>{`Medição${a.unidade ? ` (${a.unidade})` : ""}`}</Tag>}
          </div>
        )}
        {outros.length > 0 && <FieldError erro="Falta: marcação." />}
        <FieldError erro={erros[`${chave}.resultado`]} />
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex gap-2">
          <BotaoResultado
            rotulo="OK"
            marcado={x.resultado === "OK"}
            tom="ok"
            onClick={() => x.resultado !== "OK" && onMudar({ resultado: "OK" })}
          />
          <BotaoResultado
            rotulo="NOK – não efetuado"
            marcado={x.resultado === "NOK"}
            tom="nok"
            onClick={() =>
              x.resultado !== "NOK" && onMudar({ resultado: "NOK", requerCorretiva: false })
            }
          />
        </div>
        {x.resultado === "OK" && (
          <Checkbox
            label="Requer corretiva"
            checked={x.requerCorretiva}
            onChange={(ev) => onMudar({ requerCorretiva: ev.target.checked })}
          />
        )}
        {!corrigir && x.resultado !== null && (
          <Button
            variant="tertiary"
            size="sm"
            className="self-start"
            onClick={() => onMudar({ resultado: null, requerCorretiva: false })}
          >
            Limpar marcação
          </Button>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-3">
        {medicao && x.resultado !== null && (
          <div className="flex min-w-0 flex-col gap-2">
            <label htmlFor={`${id}-valor`} className="text-body-strong text-text-label">
              Valor medido
              {x.resultado === "NOK" && (
                <span className="font-normal text-text-muted"> (opcional)</span>
              )}
            </label>
            <div className="flex items-center gap-2">
              <Input
                id={`${id}-valor`}
                inputMode="decimal"
                autoComplete="off"
                className="tabular-nums"
                value={x.valor}
                aria-invalid={erroDoValor ? true : undefined}
                aria-describedby={erroDoValor ? `${id}-valor-erro` : undefined}
                onChange={(ev) => {
                  if (DIGITANDO_VALOR.test(ev.target.value)) onMudar({ valor: ev.target.value });
                }}
              />
              {a.unidade && (
                <span className="shrink-0 text-body-strong text-text">{a.unidade}</span>
              )}
            </div>
            <FieldError id={`${id}-valor-erro`} erro={erroDoValor} />
          </div>
        )}
        <Field
          id={`${id}-obs`}
          label="Observação da atividade"
          opcional={!pedeObservacao}
          erro={erroDaObservacao}
        >
          <Textarea
            rows={2}
            value={x.observacao}
            maxLength={TEXTO_MAX}
            onChange={(ev) => onMudar({ observacao: ev.target.value })}
          />
        </Field>
        <FieldError erro={erros[`${chave}.requerCorretiva`]} />
      </div>
      {faltantes.length > 0 && !incompleto && (
        <p className="text-small text-text-muted md:col-span-3">
          Falta: {faltantes.map((f) => MENSAGEM_FALTANTE[f]).join(", ")}.
        </p>
      )}
    </fieldset>
  );
}

/** Doc 08 §3.13 (3), tamanho de desktop; marcado = cor cheia e `aria-pressed`. */
function BotaoResultado({
  rotulo,
  marcado,
  tom,
  onClick,
}: {
  rotulo: string;
  marcado: boolean;
  tom: "ok" | "nok";
  onClick: () => void;
}) {
  const Icone = tom === "ok" ? Check : X;
  return (
    <button
      type="button"
      aria-pressed={marcado}
      onClick={onClick}
      className={cn(
        "inline-flex h-11 items-center justify-center gap-2 rounded-md border px-3 text-body-strong whitespace-nowrap transition-colors duration-(--duration-fast) select-none",
        marcado
          ? tom === "ok"
            ? "border-success-solid bg-success-solid text-text-on-action"
            : "border-danger-solid bg-danger-solid text-text-on-action"
          : "border-border-input bg-surface text-text-strong hover:bg-surface-muted",
      )}
    >
      <Icone size={16} aria-hidden="true" />
      {rotulo}
    </button>
  );
}

/**
 * Ocorrência que o ADM não mexe aqui: resolvida pelo painel (RN-091), fora do plano (CF-06) ou, na
 * correção, sem registro desta visita. (UI)
 */
function AtividadeSoLeitura({ a }: { a: AtividadeDoLancamento }) {
  const texto =
    a.estado === "NAO_PREVISTA"
      ? "Fora do plano."
      : a.estado === "OK" || a.estado === "NOK"
        ? "Resolvida fora desta visita."
        : "Sem registro nesta visita.";
  return (
    <div className="flex flex-wrap items-start justify-between gap-2 pl-4">
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-body-strong break-words text-text-muted">{a.titulo}</p>
        <p className="text-small text-text-muted">{texto}</p>
      </div>
      <StatusBadge tipo="ocorrencia" valor={a.estado} />
    </div>
  );
}
