"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Conflito } from "@/components/conflito";
import { Alert } from "@/components/ui/alert";
import { Button, buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DescriptionList } from "@/components/ui/description-list";
import { Field, FieldRow, Input, Select } from "@/components/ui/field";
import { FormActions } from "@/components/ui/form-actions";
import { avisar } from "@/components/ui/toaster";
import { chamarAcao } from "@/lib/chamar-acao";
import { formatarDataIso } from "@/lib/formato";
import {
  type FrequenciaVisitas,
  MSG_MESES_VISITA,
  mesesDasDatas,
  mesesDoAnoDaRenovacao,
  ROTULO_FREQUENCIA,
  rotuloDoMes,
} from "@/lib/frequencia-visitas";
import {
  campoParaDecimal,
  decimalParaMascara,
  exigePercentual,
  formatarMoeda,
  formatarPercentual,
  INDICES_REAJUSTE,
  type IndiceReajuste,
  MSG_INDICE,
  MSG_PERCENTUAL,
  MSG_VALOR,
  mascararMoeda,
  mascararPercentual,
  percentualReajusteValido,
  ROTULO_INDICE,
  valorTotalValido,
} from "@/lib/reajuste";
import { useHidratado } from "@/lib/use-hidratado";
import type { ResultadoRecalculo } from "@/modules/pmoc";
import {
  atualizarContratoAction,
  criarContratoAction,
  previaDaMudancaDeVisitasAction,
} from "../clientes/actions";
import { resumoDoRecalculo, useMudancaComImpacto } from "../pmocs/[id]/impacto";
import { type EstadoVisitas, indicesMarcados, MesesDeVisita } from "./meses-de-visita";

type Erros = Record<string, string | undefined>;

/** DEC-43: valor total e índice de reajuste (decimais com ponto, como no banco). Só o ADM vê. */
export interface ValorDoContrato {
  valor: string;
  indice: IndiceReajuste;
  percentual: string | null;
}

export interface ContratoEditavel extends ValorDoContrato {
  id: string;
  rowVersion: number;
  inicio: string;
  fim: string;
  meses: number;
  art: string;
  th: string | null;
  revisao: string | null;
  /** DEC-45 / RN-198. */
  frequencia: FrequenciaVisitas;
  mesesVisita: number[];
}

/** RN-202: frequência e meses do contrato anterior, para a grade da renovação. */
export interface VisitasAnteriores {
  inicio: string;
  n: number;
  frequencia: FrequenciaVisitas;
  meses: number[];
}

/** Estado inicial da grade: o contrato, a renovação (RN-202) ou "Mensal" no contrato novo (FL-06). */
function estadoInicial(
  contrato: ContratoEditavel | undefined,
  anteriores: VisitasAnteriores | null | undefined,
): EstadoVisitas {
  if (contrato) {
    return {
      frequencia: contrato.frequencia,
      marcados: new Set(contrato.mesesVisita.map((m) => chaveDoIndice(contrato.inicio, m))),
      doAno: null,
    };
  }
  if (anteriores?.frequencia === "PERSONALIZADA") {
    return {
      frequencia: "PERSONALIZADA",
      marcados: new Set(),
      doAno: mesesDoAnoDaRenovacao(anteriores),
    };
  }
  return { frequencia: anteriores?.frequencia ?? "MENSAL", marcados: new Set(), doAno: null };
}

/** `YYYY-MM` do índice `m` (a mesma chave da grade). */
function chaveDoIndice(inicio: string, m: number) {
  const [a, mi] = inicio.split("-").map(Number) as [number, number];
  const z = a * 12 + (mi - 1) + (m - 1);
  return `${Math.floor(z / 12)}-${String((z % 12) + 1).padStart(2, "0")}`;
}

const iguais = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** Valor do campo de moeda com o prefixo da máscara (`R$ 12.000,00`). */
const comPrefixo = (m: string) => (m ? `R$ ${m}` : "");

/**
 * TL-112 – campos do contrato (RF-07; RN-176, RN-195), em seções Vigência, Documentos e Valor e
 * reajuste (doc 08 §7.3). Datas somente leitura depois da emissão (E-06.4); valor e reajuste
 * editáveis a qualquer momento (RF-07.7); tudo somente leitura quando cancelado (E-06.7).
 */
export function ContratoForm({
  localId,
  anteriorId,
  inicioSugerido,
  valorSugerido,
  contrato,
  visitasAnteriores,
  datasTravadas = false,
  somenteLeitura = false,
  visitasEditaveis = true,
  dicaVisitasTravadas = null,
  mesesTravadosAte = 0,
  pmocEmitido = false,
  motivoMax = 500,
}: {
  localId: string;
  /** Renovação (FL-06): contrato anterior do mesmo local. */
  anteriorId?: string;
  /** Renovação: dia seguinte ao fim do anterior (UI). */
  inicioSugerido?: string;
  /** Renovação: valor, índice e % do anterior, editáveis antes de salvar (RN-197). */
  valorSugerido?: ValorDoContrato | null;
  contrato?: ContratoEditavel;
  /** Renovação: frequência e meses do anterior (RN-202). */
  visitasAnteriores?: VisitasAnteriores | null;
  datasTravadas?: boolean;
  somenteLeitura?: boolean;
  /** E-06.12: frequência e meses editáveis. */
  visitasEditaveis?: boolean;
  dicaVisitasTravadas?: string | null;
  /** RN-201 (opção B): meses travados na grade. */
  mesesTravadosAte?: number;
  /** PMOC `EMITIDO`/`ASSINADO_CLIENTE`: mudar os meses mostra o impacto antes (FL-06; RN-201). */
  pmocEmitido?: boolean;
  motivoMax?: number;
}) {
  const novo = !contrato;
  const router = useRouter();
  const pronto = useHidratado();
  const inicial = contrato ?? valorSugerido ?? null;
  const [valor, setValor] = useState(decimalParaMascara(inicial?.valor));
  const [indice, setIndice] = useState<string>(inicial?.indice ?? "");
  const [percentual, setPercentual] = useState(decimalParaMascara(inicial?.percentual));
  const [inicio, setInicio] = useState(contrato?.inicio ?? inicioSugerido ?? "");
  const [fim, setFim] = useState(contrato?.fim ?? "");
  const [visitas, setVisitas] = useState<EstadoVisitas>(() =>
    estadoInicial(contrato, visitasAnteriores),
  );
  const impacto = useMudancaComImpacto(motivoMax);
  const n = mesesDasDatas(inicio, fim);
  const [erros, setErros] = useState<Erros>({});
  const [geral, setGeral] = useState<string | null>(null);
  const [conflito, setConflito] = useState(false);
  const [enviando, setEnviando] = useState(false);

  async function salvar(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const form = ev.currentTarget;
    const f = new FormData(form);
    const t = (k: string) => String(f.get(k) ?? "").trim();
    const dados = {
      inicio: datasTravadas && contrato ? contrato.inicio : inicio,
      fim: datasTravadas && contrato ? contrato.fim : fim,
      art: t("art"),
      th: t("th") || null,
      revisao: t("revisao") || null,
      valor: campoParaDecimal(valor),
      indice,
      // CA-07.5: com outro índice, nada vai no %.
      percentual: exigePercentual(indice) ? campoParaDecimal(percentual) || null : null,
      // DEC-45: com fixa, o servidor refaz o padrão; a lista vale com "Personalizada" (RN-198).
      frequencia: visitas.frequencia,
      mesesVisita: n > 0 ? indicesMarcados(visitas, inicio, n) : [],
    };
    const e: Erros = {};
    if (!dados.inicio) e.inicio = "Informe a data de início.";
    if (!dados.fim) e.fim = "Informe a data de fim.";
    else if (dados.inicio && dados.fim <= dados.inicio)
      e.fim = "A data de fim deve ser depois da de início."; // E-06.1
    if (!dados.art) e.art = "Informe o nº da ART."; // E-06.3
    if (!valorTotalValido(dados.valor)) e.valor = MSG_VALOR; // E-06.8
    if (!indice)
      e.indice = MSG_INDICE; // E-06.9
    else if (exigePercentual(indice) && !percentualReajusteValido(dados.percentual))
      e.percentual = MSG_PERCENTUAL; // E-06.10
    if (n > 0 && dados.mesesVisita.length === 0) e.mesesVisita = MSG_MESES_VISITA; // E-06.11
    setErros(e);
    setGeral(null);
    const primeiro = Object.keys(e)[0];
    if (primeiro) {
      (form.elements.namedItem(primeiro) as HTMLElement | null)?.focus();
      return;
    }
    if (novo) {
      setEnviando(true);
      const r = await chamarAcao(
        criarContratoAction({ localId, anteriorId: anteriorId ?? null, ...dados }),
      );
      setEnviando(false);
      if (r.tipo === "conflito") return setConflito(true);
      if (r.tipo === "erro") {
        if (r.campos) setErros(r.campos);
        return setGeral(r.mensagem);
      }
      if ("id" in r.dados) router.push(`/adm/contratos/${String(r.dados.id)}?aviso=criado`);
      return;
    }
    const gravar = async (motivo: string | null): Promise<string | null> => {
      setEnviando(true);
      const r = await chamarAcao(
        atualizarContratoAction({
          id: contrato.id,
          rowVersion: contrato.rowVersion,
          ...dados,
          motivo,
        }),
      );
      setEnviando(false);
      if (r.tipo === "conflito") {
        setConflito(true);
        return null;
      }
      if (r.tipo === "erro") {
        if (r.campos) setErros(r.campos);
        setGeral(r.mensagem);
        return null;
      }
      const resumo = resumoDoRecalculo(
        (r.dados as { recalculo?: ResultadoRecalculo | null }).recalculo,
      );
      avisar.sucesso(resumo ? `Contrato salvo. ${resumo}` : "Contrato salvo.");
      router.refresh();
      return null;
    };
    // FL-06 "mudar a frequência com PMOC emitido" (RN-201): primeiro o impacto, depois grava.
    const mudouVisitas =
      dados.frequencia !== contrato.frequencia || !iguais(dados.mesesVisita, contrato.mesesVisita);
    if (pmocEmitido && mudouVisitas) {
      const erro = await impacto.pedir({
        titulo: "Mudar a frequência de visitas?",
        confirmar: { rotulo: "Salvar e recalcular", carregando: "Salvando…" },
        previa: chamarAcao(
          previaDaMudancaDeVisitasAction({
            id: contrato.id,
            frequencia: dados.frequencia,
            mesesVisita: dados.mesesVisita,
          }),
        ),
        gravar,
      });
      if (erro) setGeral(erro);
      return;
    }
    await gravar(null);
  }

  if (conflito) return <Conflito />;

  // Cancelado (E-06.7): tudo em leitura (doc 08 §7.2: DescriptionList, nunca campo desabilitado).
  if (somenteLeitura && contrato) {
    return (
      <Card titulo="Dados do contrato">
        <DescriptionList
          itens={[
            { rotulo: "Data de início", valor: formatarDataIso(contrato.inicio) },
            { rotulo: "Data de fim", valor: formatarDataIso(contrato.fim) },
            { rotulo: "Nº de meses", valor: contrato.meses },
            { rotulo: "Nº da ART", valor: contrato.art },
            { rotulo: "Código TH", valor: contrato.th },
            { rotulo: "Revisão", valor: contrato.revisao },
            { rotulo: "Valor total", valor: formatarMoeda(contrato.valor) },
            { rotulo: "Índice de reajuste", valor: ROTULO_INDICE[contrato.indice] },
            { rotulo: "Frequência de visitas", valor: ROTULO_FREQUENCIA[contrato.frequencia] },
            {
              rotulo: "Meses de visita",
              valor: contrato.mesesVisita.map((m) => rotuloDoMes(contrato.inicio, m)).join(", "),
            },
            ...(contrato.percentual
              ? [
                  {
                    rotulo: "Percentual de reajuste",
                    valor: formatarPercentual(contrato.percentual),
                  },
                ]
              : []),
          ]}
        />
      </Card>
    );
  }

  return (
    <>
      <form onSubmit={salvar} noValidate className="flex flex-col gap-6">
        {geral && <Alert tom="danger">{geral}</Alert>}
        <Card titulo="Vigência">
          {datasTravadas && contrato ? (
            <div className="flex flex-col gap-4">
              <DescriptionList
                className="md:grid-cols-3"
                itens={[
                  { rotulo: "Data de início", valor: formatarDataIso(contrato.inicio) },
                  { rotulo: "Data de fim", valor: formatarDataIso(contrato.fim) },
                  { rotulo: "Nº de meses", valor: contrato.meses },
                ]}
              />
              <p className="text-small text-text-muted">
                Datas travadas após a emissão. Para encerrar antes, cancele o contrato.
              </p>
            </div>
          ) : (
            <FieldRow>
              <Field id="inicio" label="Data de início" erro={erros.inicio}>
                <Input
                  name="inicio"
                  type="date"
                  value={inicio}
                  onChange={(ev) => setInicio(ev.target.value)}
                  className="tabular-nums"
                />
              </Field>
              <Field id="fim" label="Data de fim" erro={erros.fim}>
                <Input
                  name="fim"
                  type="date"
                  value={fim}
                  onChange={(ev) => setFim(ev.target.value)}
                  className="tabular-nums"
                />
              </Field>
              <DescriptionList
                className="md:grid-cols-1"
                itens={[
                  {
                    rotulo: "Nº de meses",
                    valor: n > 0 ? n : "Calculado ao salvar",
                  },
                ]}
              />
            </FieldRow>
          )}
        </Card>

        <Card titulo="Documentos">
          <FieldRow>
            <Field id="art" label="Nº da ART" erro={erros.art}>
              <Input name="art" defaultValue={contrato?.art} />
            </Field>
            <Field id="th" label="Código TH" opcional erro={erros.th}>
              <Input name="th" maxLength={30} defaultValue={contrato?.th ?? ""} />
            </Field>
            <Field id="revisao" label="Revisão" opcional erro={erros.revisao}>
              <Input name="revisao" maxLength={10} defaultValue={contrato?.revisao ?? ""} />
            </Field>
          </FieldRow>
        </Card>

        {/* DEC-43: só dado cadastral (o sistema não calcula reajuste); só o ADM vê (RN-196). */}
        <Card titulo="Valor e reajuste">
          <FieldRow>
            <Field id="valor" label="Valor total" erro={erros.valor}>
              <Input
                name="valor"
                inputMode="numeric"
                autoComplete="off"
                placeholder="R$ 0,00"
                value={comPrefixo(valor)}
                onChange={(ev) => setValor(mascararMoeda(ev.target.value))}
                className="tabular-nums"
              />
            </Field>
            <Field id="indice" label="Índice de reajuste" erro={erros.indice}>
              <Select
                name="indice"
                value={indice}
                onChange={(ev) => {
                  setIndice(ev.target.value);
                  // TL-112: o % some e é limpo quando o índice deixa de ser "Percentual fixo".
                  if (!exigePercentual(ev.target.value)) setPercentual("");
                }}
                // Controlado: antes da hidratação a escolha se perderia.
                disabled={!pronto}
              >
                <option value="">Selecione…</option>
                {INDICES_REAJUSTE.map((i) => (
                  <option key={i} value={i}>
                    {ROTULO_INDICE[i]}
                  </option>
                ))}
              </Select>
            </Field>
            {exigePercentual(indice) && (
              <Field id="percentual" label="Percentual de reajuste (%)" erro={erros.percentual}>
                <Input
                  name="percentual"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="0,00"
                  value={percentual}
                  onChange={(ev) => setPercentual(mascararPercentual(ev.target.value))}
                  className="tabular-nums"
                />
              </Field>
            )}
          </FieldRow>
        </Card>

        <MesesDeVisita
          estado={visitas}
          aoMudar={setVisitas}
          inicio={datasTravadas && contrato ? contrato.inicio : inicio}
          n={datasTravadas && contrato ? contrato.meses : n}
          travadosAte={mesesTravadosAte}
          editavel={visitasEditaveis}
          dicaTravada={dicaVisitasTravadas}
          erro={erros.mesesVisita ?? erros.frequencia}
        />

        <FormActions>
          {novo ? (
            <Link
              href={`/adm/locais/${localId}?aba=contratos`}
              className={buttonClasses({ variant: "secondary" })}
            >
              Cancelar
            </Link>
          ) : (
            <Button
              type="reset"
              disabled={enviando}
              onClick={() => {
                setErros({});
                setGeral(null);
                setValor(decimalParaMascara(contrato.valor));
                setIndice(contrato.indice);
                setPercentual(decimalParaMascara(contrato.percentual));
                setInicio(contrato.inicio);
                setFim(contrato.fim);
                setVisitas(estadoInicial(contrato, null));
              }}
            >
              Cancelar
            </Button>
          )}
          <Button
            type="submit"
            variant="primary"
            disabled={!pronto || impacto.ocupado}
            loading={enviando}
          >
            {enviando ? "Salvando…" : "Salvar"}
          </Button>
        </FormActions>
      </form>
      {/* Fora do <form>: o diálogo tem o próprio formulário (motivo). */}
      {impacto.dialogo}
    </>
  );
}
