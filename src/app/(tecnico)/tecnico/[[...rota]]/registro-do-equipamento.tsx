"use client";
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  MessageSquarePlus,
  X,
  XCircle,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { ActionBar, useTituloDaTela } from "@/components/pwa/moldura";
import { StatusBadge, Tag } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Checkbox, Field, FieldError, Input, Textarea } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import {
  type Faltante,
  faltantesDoRegistro,
  MENSAGEM_FALTANTE,
  mensagemDoCampo,
  type Resultado,
  TEXTO_MAX,
} from "@/lib/execucao";
import { salvarObservacao, salvarRegistro } from "@/pwa/acoes";
import type { App } from "@/pwa/contexto";
import type { RegistroNoAparelho } from "@/pwa/db";
import { progresso, type SituacaoDaAtividade, type SituacaoDoEquipamento } from "@/pwa/execucao";
import { LinkDoApp, navegar } from "@/pwa/navegacao";
import { caminho } from "@/pwa/rotas";
import { enviarDepoisDeGravar } from "@/pwa/sync/gatilhos";
import {
  ExecucaoCarregando,
  mensagemDoAparelho,
  useExecucao,
  VisitaForaDoAparelho,
  VisitaNaoIniciada,
} from "./execucao-comum";
import { FotosDoEquipamento } from "./fotos-do-equipamento";

/** Espera depois da última tecla antes de gravar no aparelho (implementação; PW-01). */
const ATRASO_DA_DIGITACAO_MS = 800;

/**
 * TL-203 – Execução – registro do equipamento (RF-21; FL-11 passos 5 a 7; doc 08 §3.13): cada
 * atividade com OK/NOK, valor, "Requer corretiva" e observação; fotos; observação geral. Grava no
 * aparelho a cada alteração (PW-01, sem botão "Salvar") e envia em seguida.
 */
export function RegistroDoEquipamento({
  visitaId,
  equipamentoId,
}: {
  visitaId: string;
  equipamentoId: string;
}) {
  const e = useExecucao(visitaId);
  const alvo = useSearchParams().get("atividade");
  const lista = e.tipo === "PRONTA" ? e.situacao.equipamentos : [];
  const i = lista.findIndex((x) => x.equipamento.id === equipamentoId);
  const s = lista[i];
  useTituloDaTela(s?.equipamento.tag ?? null);

  if (e.tipo === "CARREGANDO") return <ExecucaoCarregando />;
  if (e.tipo === "FORA_DO_APARELHO") return <VisitaForaDoAparelho />;
  if (!s) return <EquipamentoForaDaVisita visitaId={visitaId} />;
  const editavel = e.estado === "EM_ANDAMENTO";
  const anterior = lista[i - 1];
  const proximo = lista[i + 1];
  const semFoto = s.atividades.some((a) => a.faltantes.includes("SEM_FOTO"));

  return (
    <>
      <CabecalhoDoEquipamento s={s} />
      {!editavel && <VisitaNaoIniciada visitaId={visitaId} />}

      <section aria-label="Atividades" className="flex flex-col gap-3">
        {s.atividades.map((a) => (
          <ItemDaAtividade
            key={a.atividade.ocorrenciaId}
            app={e.app}
            visitaId={visitaId}
            s={a}
            fotos={s.fotos.length}
            editavel={editavel}
            alvo={a.atividade.ocorrenciaId === alvo}
          />
        ))}
      </section>

      <FotosDoEquipamento
        app={e.app}
        visitaId={visitaId}
        s={s}
        editavel={editavel}
        erro={alvo && semFoto ? "Tire pelo menos uma foto do equipamento." : null}
      />

      <ObservacaoGeral app={e.app} visitaId={visitaId} s={s} editavel={editavel} />

      <ActionBar>
        <p className="text-center text-small text-text-muted" aria-live="polite">
          {progresso(s.feitas, s.total, "atividade", "atividades")}
        </p>
        <div className="flex gap-3">
          <Button
            size="lg"
            aria-label="Equipamento anterior"
            icon={<ChevronLeft size={20} aria-hidden="true" />}
            disabled={!anterior}
            onClick={() =>
              anterior &&
              navegar(caminho.equipamento(visitaId, anterior.equipamento.id), { substituir: true })
            }
          >
            Anterior
          </Button>
          {proximo ? (
            <Button
              variant="primary"
              size="lg"
              className="flex-1"
              aria-label="Próximo equipamento"
              onClick={() =>
                navegar(caminho.equipamento(visitaId, proximo.equipamento.id), {
                  substituir: true,
                })
              }
            >
              Próximo
              <ChevronRight size={20} aria-hidden="true" />
            </Button>
          ) : (
            <Button
              variant="primary"
              size="lg"
              className="flex-1"
              onClick={() => navegar(caminho.finalizar(visitaId))}
            >
              Revisar e finalizar
            </Button>
          )}
        </div>
      </ActionBar>
    </>
  );
}

/** Doc 08 FE-H6.4: TAG, tipo, grupo, ambiente, marca e modelo visíveis durante o registro. */
function CabecalhoDoEquipamento({ s }: { s: SituacaoDoEquipamento }) {
  const q = s.equipamento;
  return (
    <header className="sticky top-(--altura-topo) z-sticky -mx-4 -mt-4 flex flex-col gap-1 border-b border-border bg-page px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-mono text-h3 break-all text-text tabular-nums">{q.tag}</h1>
        {s.envio && s.envio !== "ENVIADO" && <StatusBadge tipo="envio" valor={s.envio} />}
      </div>
      <p className="text-small text-text-muted">
        {[q.tipo, q.grupo, q.ambiente].join(" · ")}
        {(q.marca || q.modelo) && <> · {[q.marca, q.modelo].filter(Boolean).join(" ")}</>}
      </p>
    </header>
  );
}

function EquipamentoForaDaVisita({ visitaId }: { visitaId: string }) {
  return (
    <EmptyState
      titulo="Este equipamento não está mais nesta visita."
      acao={
        <LinkDoApp
          href={caminho.execucao(visitaId)}
          className="inline-flex h-12 items-center rounded-md bg-action px-4 text-body-strong text-text-on-action no-underline hover:no-underline"
        >
          Ver equipamentos
        </LinkDoApp>
      }
    />
  );
}

// ------------------------------------------------------------------ atividade (ChecklistItem)

/** O que a tela edita de um registro; o valor fica como texto até gravar (vírgula decimal). */
interface Rascunho {
  resultado: Resultado | null;
  requerCorretiva: boolean;
  valor: string;
  observacao: string;
}

/** `220.5` → `"220,5"`. */
const textoDoValor = (n: number | null) => (n === null ? "" : String(n).replace(".", ","));

/** E-11.7: só número, com vírgula ou ponto; `numeric(14,4)` (10 dígitos inteiros e 4 decimais). */
const DIGITANDO_VALOR = /^-?\d{0,10}([.,]\d{0,4})?$/;

/** `""` → `null`; `"220,"` → 220; texto que não é número → `undefined` (não grava). */
function valorDoTexto(t: string): number | null | undefined {
  const x = t.trim();
  if (x === "") return null;
  if (!/^-?\d+([.,]\d*)?$/.test(x)) return undefined;
  return Number(x.replace(",", "."));
}

const doRegistro = (r: RegistroNoAparelho | null): Rascunho => ({
  resultado: r?.resultado ?? null,
  requerCorretiva: r?.requerCorretiva ?? false,
  valor: textoDoValor(r?.valorMedido ?? null),
  observacao: r?.observacao ?? "",
});

const igual = (a: Rascunho, b: Rascunho) =>
  a.resultado === b.resultado &&
  a.requerCorretiva === b.requerCorretiva &&
  a.valor === b.valor &&
  a.observacao === b.observacao;

/**
 * Rascunho da atividade com gravação automática (PW-01): toques gravam na hora; texto, depois de
 * `ATRASO_DA_DIGITACAO_MS` sem digitar, ao sair do campo, ao trocar de tela e ao esconder o app.
 * As gravações vão em fila, sempre com o rascunho inteiro mais recente (um toque logo depois de
 * digitar não volta a marcação anterior). O que vem do banco (ex.: sincronização) só substitui o
 * rascunho quando não há nada sendo digitado nem gravado.
 */
function useRascunho(app: App, visitaId: string, s: SituacaoDaAtividade) {
  const r = s.registro;
  const [rascunho, setRascunho] = useState(() => doRegistro(r));
  const [erro, setErro] = useState<string | null>(null);
  const atual = useRef(rascunho);
  const sujo = useRef(false);
  const emEdicao = useRef(false);
  const gravando = useRef(0);
  const fila = useRef<Promise<void>>(Promise.resolve());
  const espera = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  function mudar(p: Partial<Rascunho>) {
    atual.current = { ...atual.current, ...p };
    setRascunho(atual.current);
  }

  function gravar() {
    clearTimeout(espera.current);
    sujo.current = false;
    const x = atual.current;
    const digitado = valorDoTexto(x.valor);
    // E-11.7: texto que não é número fica no campo, com o erro; o resto (ex.: a marcação de um
    // toque) é gravado com o valor que já estava no aparelho.
    const valorMedido = digitado === undefined ? (s.registro?.valorMedido ?? null) : digitado;
    gravando.current += 1;
    fila.current = fila.current
      .then(() =>
        salvarRegistro(app.db, {
          visitaId,
          ocorrenciaId: s.atividade.ocorrenciaId,
          resultado: x.resultado,
          valorMedido,
          requerCorretiva: x.requerCorretiva,
          observacao: x.observacao,
        }),
      )
      .then(() => {
        setErro(null);
        enviarDepoisDeGravar(app.sincronizador);
      })
      .catch((e: unknown) => setErro(mensagemDoAparelho(e)))
      .finally(() => {
        gravando.current -= 1;
      });
  }
  const gravarRef = useRef(gravar);
  gravarRef.current = gravar;

  /** Toque (OK, NOK, limpar, corretiva): grava na hora. */
  const marcar = (p: Partial<Rascunho>) => {
    mudar(p);
    gravar();
  };
  /** Digitação: grava depois de uma pausa. */
  const digitar = (p: Partial<Rascunho>) => {
    mudar(p);
    sujo.current = true;
    clearTimeout(espera.current);
    espera.current = setTimeout(() => gravarRef.current(), ATRASO_DA_DIGITACAO_MS);
  };
  const focar = () => {
    emEdicao.current = true;
  };
  const sair = () => {
    emEdicao.current = false;
    if (sujo.current) gravar();
  };

  // Grava o que foi digitado ao trocar de tela, fechar ou esconder o app (E-11.9).
  useEffect(() => {
    const pendente = () => {
      if (sujo.current) gravarRef.current();
    };
    const aoEsconder = () => {
      if (document.visibilityState === "hidden") pendente();
    };
    document.addEventListener("visibilitychange", aoEsconder);
    window.addEventListener("pagehide", pendente);
    return () => {
      document.removeEventListener("visibilitychange", aoEsconder);
      window.removeEventListener("pagehide", pendente);
      pendente();
    };
  }, []);

  // O banco mudou por fora (sincronização, outra aba): vale o do banco, se nada está em edição.
  const doBanco = doRegistro(r);
  // biome-ignore lint/correctness/useExhaustiveDependencies: compara pelos campos, não pela identidade do objeto.
  useEffect(() => {
    if (gravando.current > 0 || sujo.current || emEdicao.current) return;
    if (!igual(doBanco, atual.current)) {
      atual.current = doBanco;
      setRascunho(doBanco);
    }
  }, [doBanco.resultado, doBanco.requerCorretiva, doBanco.valor, doBanco.observacao]);

  return { rascunho, erro, marcar, digitar, focar, sair };
}

function ItemDaAtividade({
  app,
  visitaId,
  s,
  fotos,
  editavel,
  alvo,
}: {
  app: App;
  visitaId: string;
  s: SituacaoDaAtividade;
  /** Fotos ativas do equipamento (RN-185). */
  fotos: number;
  editavel: boolean;
  /** Vindo do TL-204 "Ir ao item faltante": rola até aqui e mostra o que falta. */
  alvo: boolean;
}) {
  const a = s.atividade;
  const id = useId();
  const ref = useRef<HTMLElement>(null);
  const [revelar, setRevelar] = useState(alvo);
  const [comObservacao, setComObservacao] = useState(false);
  const { rascunho: x, erro, marcar, digitar, focar, sair } = useRascunho(app, visitaId, s);

  useEffect(() => {
    if (alvo) ref.current?.scrollIntoView({ block: "center" });
  }, [alvo]);

  if (!s.aRegistrar) return <AtividadeResolvida s={s} />;

  const valorMedido = valorDoTexto(x.valor);
  const faltantes: Faltante[] = faltantesDoRegistro(
    a,
    { ...x, valorMedido: valorMedido ?? null, observacao: x.observacao },
    fotos,
  );
  const medicao = a.natureza === "MEDICAO";
  const pedeObservacao = x.resultado === "NOK" || x.requerCorretiva;
  const mostraObservacao = pedeObservacao || x.observacao !== "" || comObservacao;
  const ver = (f: Faltante) => revelar && faltantes.includes(f);
  const erroDoValor =
    valorMedido === undefined
      ? "Informe só números, com vírgula para decimais." // E-11.7 (UI)
      : ver("SEM_VALOR")
        ? mensagemDoCampo.valor(a.unidade)
        : null;
  const erroDaObservacao = ver("NOK_SEM_OBSERVACAO")
    ? mensagemDoCampo.nok
    : ver("CORRETIVA_SEM_OBSERVACAO")
      ? mensagemDoCampo.corretiva
      : null;
  const outros = faltantes.filter((f) => f === "SEM_MARCACAO" || f === "SEM_FOTO");
  const incompleto = revelar && faltantes.length > 0;
  const sairDoCampo = () => {
    sair();
    setRevelar(true);
  };

  return (
    <article
      ref={ref}
      aria-labelledby={`${id}-titulo`}
      className={cn(
        "flex flex-col gap-3 rounded-lg border bg-surface p-4 shadow-1",
        incompleto ? "border-2 border-danger-solid" : "border-border",
        !incompleto && x.resultado === "OK" && "border-l-4 border-l-success-solid",
        !incompleto && x.resultado === "NOK" && "border-l-4 border-l-danger-solid",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 id={`${id}-titulo`} className="flex min-w-0 items-start gap-2 text-h4 text-text">
          {x.resultado === "OK" && (
            <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-success-text" aria-label="OK" />
          )}
          {x.resultado === "NOK" && (
            <XCircle size={20} className="mt-0.5 shrink-0 text-danger-text" aria-label="NOK" />
          )}
          <span className="break-words">{a.titulo}</span>
        </h2>
        {s.envio && <StatusBadge tipo="envio" valor={s.envio} />}
      </div>
      {(s.pendenteDe || a.exigeFoto) && (
        <div className="flex flex-wrap gap-2">
          {s.pendenteDe && <Tag tom="warning">{`Pendente de ${s.pendenteDe}`}</Tag>}
          {a.exigeFoto && <Tag tom="warning">Foto obrigatória</Tag>}
        </div>
      )}

      {editavel ? (
        <div className="flex gap-3">
          <BotaoResultado
            rotulo="OK"
            marcado={x.resultado === "OK"}
            tom="ok"
            onClick={() => x.resultado !== "OK" && marcar({ resultado: "OK" })}
          />
          <BotaoResultado
            rotulo="NOK – não efetuado"
            marcado={x.resultado === "NOK"}
            tom="nok"
            onClick={() =>
              x.resultado !== "NOK" && marcar({ resultado: "NOK", requerCorretiva: false })
            }
          />
        </div>
      ) : (
        x.resultado && <StatusBadge tipo="ocorrencia" valor={x.resultado} tamanho="lg" />
      )}

      {medicao && x.resultado !== null && (
        // Montado à mão (não `Field`): a unidade fica ao lado do campo (doc 08 §3.13 item 4).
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
              readOnly={!editavel}
              aria-invalid={erroDoValor ? true : undefined}
              aria-describedby={erroDoValor ? `${id}-valor-erro` : undefined}
              onFocus={focar}
              onBlur={sairDoCampo}
              onChange={(ev) => {
                if (DIGITANDO_VALOR.test(ev.target.value)) digitar({ valor: ev.target.value });
              }}
            />
            {a.unidade && <span className="shrink-0 text-body-strong text-text">{a.unidade}</span>}
          </div>
          <FieldError id={`${id}-valor-erro`} erro={erroDoValor} />
        </div>
      )}

      {x.resultado === "OK" && editavel && (
        <Checkbox
          label="Requer corretiva"
          className="min-h-12"
          checked={x.requerCorretiva}
          onChange={(ev) => marcar({ requerCorretiva: ev.target.checked })}
        />
      )}
      {x.resultado === "OK" && !editavel && x.requerCorretiva && <Tag>Requer corretiva</Tag>}

      {mostraObservacao ? (
        <Field
          id={`${id}-obs`}
          label="Observação da atividade"
          opcional={!pedeObservacao}
          erro={erroDaObservacao}
        >
          <Textarea
            value={x.observacao}
            maxLength={TEXTO_MAX}
            readOnly={!editavel}
            onFocus={focar}
            onBlur={sairDoCampo}
            onChange={(ev) => digitar({ observacao: ev.target.value })}
          />
        </Field>
      ) : (
        editavel && (
          <Button
            variant="tertiary"
            size="lg"
            className="self-start"
            icon={<MessageSquarePlus size={20} aria-hidden="true" />}
            onClick={() => setComObservacao(true)}
          >
            Observação
          </Button>
        )
      )}

      {revelar && outros.length > 0 && (
        <FieldError erro={`Falta: ${outros.map((f) => MENSAGEM_FALTANTE[f]).join(", ")}.`} />
      )}
      <FieldError erro={erro} />

      {editavel && x.resultado !== null && (
        <Button
          variant="tertiary"
          size="lg"
          className="self-start"
          onClick={() => marcar({ resultado: null, requerCorretiva: false })}
        >
          Limpar marcação
        </Button>
      )}
    </article>
  );
}

/** Doc 08 §3.13 (3): 64 px, ≥ 48% da largura; marcado = cor cheia e `aria-pressed`. */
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
        "inline-flex h-16 flex-1 items-center justify-center gap-2 rounded-md border px-3 text-body-strong transition-colors duration-(--duration-fast) select-none",
        marcado
          ? tom === "ok"
            ? "border-success-solid bg-success-solid text-text-on-action"
            : "border-danger-solid bg-danger-solid text-text-on-action"
          : "border-border-input bg-surface text-text-strong active:bg-border-subtle",
      )}
    >
      <Icone size={20} aria-hidden="true" />
      {rotulo}
    </button>
  );
}

/**
 * Ocorrência que o técnico não registra mais: resolvida pelo escritório (CF-09, RN-091) ou fora do
 * plano (CF-06). Só leitura, fora do progresso. (UI)
 */
function AtividadeResolvida({ s }: { s: SituacaoDaAtividade }) {
  const foraDoPlano = s.atividade.estado === "NAO_PREVISTA";
  return (
    <article className="flex flex-col gap-2 rounded-lg border border-border bg-surface-muted p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="min-w-0 text-h4 break-words text-text">{s.atividade.titulo}</h2>
        <StatusBadge tipo="ocorrencia" valor={s.atividade.estado} />
      </div>
      <p className="text-small text-text-muted">
        {foraDoPlano ? "Fora do plano." : "Resolvida pelo escritório."}
      </p>
    </article>
  );
}

// ------------------------------------------------------------------ observação geral

/** TL-203 "Observação geral do equipamento" (RF-21.5; E-11.15): opcional, grava sozinha. */
function ObservacaoGeral({
  app,
  visitaId,
  s,
  editavel,
}: {
  app: App;
  visitaId: string;
  s: SituacaoDoEquipamento;
  editavel: boolean;
}) {
  const id = useId();
  const [texto, setTexto] = useState(s.observacao?.observacao ?? "");
  const [erro, setErro] = useState<string | null>(null);
  const atual = useRef(texto);
  const sujo = useRef(false);
  const emEdicao = useRef(false);
  const espera = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const equipamentoId = s.equipamento.id;

  function gravar() {
    clearTimeout(espera.current);
    if (!sujo.current) return;
    sujo.current = false;
    salvarObservacao(app.db, { visitaId, equipamentoId, observacao: atual.current })
      .then(() => {
        setErro(null);
        enviarDepoisDeGravar(app.sincronizador);
      })
      .catch((e: unknown) => setErro(mensagemDoAparelho(e)));
  }
  const gravarRef = useRef(gravar);
  gravarRef.current = gravar;

  useEffect(() => {
    const aoEsconder = () => {
      if (document.visibilityState === "hidden") gravarRef.current();
    };
    const aoSair = () => gravarRef.current();
    document.addEventListener("visibilitychange", aoEsconder);
    window.addEventListener("pagehide", aoSair);
    return () => {
      document.removeEventListener("visibilitychange", aoEsconder);
      window.removeEventListener("pagehide", aoSair);
      gravarRef.current();
    };
  }, []);

  const doBanco = s.observacao?.observacao ?? "";
  useEffect(() => {
    if (sujo.current || emEdicao.current) return;
    atual.current = doBanco;
    setTexto(doBanco);
  }, [doBanco]);

  if (!editavel && texto === "") return null;
  return (
    <section className="rounded-lg border border-border bg-surface p-4 shadow-1">
      <Field id={`${id}-obs`} label="Observação geral do equipamento" opcional erro={erro}>
        <Textarea
          value={texto}
          maxLength={TEXTO_MAX}
          readOnly={!editavel}
          onFocus={() => {
            emEdicao.current = true;
          }}
          onBlur={() => {
            emEdicao.current = false;
            gravar();
          }}
          onChange={(ev) => {
            atual.current = ev.target.value;
            setTexto(ev.target.value);
            sujo.current = true;
            clearTimeout(espera.current);
            espera.current = setTimeout(() => gravarRef.current(), ATRASO_DA_DIGITACAO_MS);
          }}
        />
      </Field>
    </section>
  );
}
