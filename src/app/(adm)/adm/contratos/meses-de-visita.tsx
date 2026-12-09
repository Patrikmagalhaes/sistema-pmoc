"use client";
import { Lock } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Checkbox, Field, FieldError, Select } from "@/components/ui/field";
import {
  alternarMes,
  aplicarFrequencia,
  chaveDoMes,
  FREQUENCIAS_VISITA,
  type FrequenciaVisitas,
  mesDoCalendario,
  mesesDaFrequencia,
  ROTULO_FREQUENCIA,
  rotuloDoMes,
} from "@/lib/frequencia-visitas";

/**
 * Estado da grade da TL-112 (DEC-45). Os meses marcados guardam o mês do calendário (`YYYY-MM`), não o
 * índice: mudar as datas antes da emissão mantém marcados os meses que continuam na vigência e deixa
 * os novos desmarcados (RN-203). `doAno` só existe na renovação `PERSONALIZADA` ainda não mexida: marca
 * pelos meses do ano do contrato anterior (RN-202).
 */
export interface EstadoVisitas {
  frequencia: FrequenciaVisitas;
  marcados: ReadonlySet<string>;
  doAno: ReadonlySet<number> | null;
}

/** Índices `1..n` marcados no estado, para o contrato que começa em `inicio`. */
export function indicesMarcados(e: EstadoVisitas, inicio: string, n: number): number[] {
  if (e.frequencia !== "PERSONALIZADA") return mesesDaFrequencia(e.frequencia, n);
  const r: number[] = [];
  for (let m = 1; m <= n; m++) {
    const marcado = e.doAno
      ? e.doAno.has(mesDoCalendario(inicio, m).mes)
      : e.marcados.has(chaveDoMes(inicio, m));
    if (marcado) r.push(m);
  }
  return r;
}

const comMeses = (
  frequencia: FrequenciaVisitas,
  meses: readonly number[],
  inicio: string,
): EstadoVisitas => ({
  frequencia,
  marcados: new Set(meses.map((m) => chaveDoMes(inicio, m))),
  doAno: null,
});

const NOMES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/**
 * TL-112 "Frequência de visitas" e "Meses de visita" (RF-07.8; RN-198, RN-201). Escolher uma fixa
 * refaz a grade; marcar ou desmarcar um mês troca para "Personalizada". Com PMOC emitido, os meses até
 * o corrente ficam travados (opção B) e a fixa vale só para os futuros.
 */
export function MesesDeVisita({
  estado,
  aoMudar,
  inicio,
  n,
  travadosAte,
  editavel,
  dicaTravada,
  erro,
}: {
  estado: EstadoVisitas;
  aoMudar: (e: EstadoVisitas) => void;
  inicio: string;
  /** `N` das datas; 0 enquanto as datas não formam um período. */
  n: number;
  travadosAte: number;
  editavel: boolean;
  /** E-06.12: por que está travada. */
  dicaTravada?: string | null;
  erro?: string;
}) {
  const marcados = n > 0 ? indicesMarcados(estado, inicio, n) : [];
  const atual = new Set(marcados);

  function escolher(f: FrequenciaVisitas) {
    if (n === 0) return aoMudar({ frequencia: f, marcados: estado.marcados, doAno: estado.doAno });
    const v = aplicarFrequencia(f, n, marcados, travadosAte);
    aoMudar(comMeses(v.frequencia, v.meses, inicio));
  }

  function alternar(m: number) {
    const v = alternarMes({ frequencia: estado.frequencia, meses: marcados }, m, n);
    aoMudar(comMeses(v.frequencia, v.meses, inicio));
  }

  // Grade agrupada por ano (TL-112): uma linha por ano do calendário.
  const anos = new Map<number, number[]>();
  for (let m = 1; m <= n; m++) {
    const { ano } = mesDoCalendario(inicio, m);
    anos.set(ano, [...(anos.get(ano) ?? []), m]);
  }

  return (
    <Card titulo="Frequência de visitas">
      <div className="flex flex-col gap-4">
        <Field
          id="frequencia"
          label="Frequência de visitas"
          dica={editavel ? undefined : dicaTravada}
        >
          <Select
            name="frequencia"
            value={estado.frequencia}
            disabled={!editavel}
            onChange={(ev) => escolher(ev.target.value as FrequenciaVisitas)}
          >
            {FREQUENCIAS_VISITA.map((f) => (
              <option key={f} value={f}>
                {ROTULO_FREQUENCIA[f]}
              </option>
            ))}
          </Select>
        </Field>

        <fieldset
          className="flex flex-col gap-2"
          aria-describedby={erro ? "mesesVisita-erro" : undefined}
        >
          <legend className="text-body-strong text-text-label">Meses de visita</legend>
          {n === 0 ? (
            <p className="text-small text-text-muted">Informe as datas para ver os meses.</p>
          ) : (
            <>
              <p className="text-small text-text-muted tabular-nums">
                {marcados.length} {marcados.length === 1 ? "visita" : "visitas"} em {n}{" "}
                {n === 1 ? "mês" : "meses"}
              </p>
              {[...anos].map(([ano, meses]) => (
                <div key={ano} className="flex flex-wrap items-center gap-x-4">
                  <span className="w-12 text-small text-text-muted tabular-nums">{ano}</span>
                  {meses.map((m) => {
                    const travado = m <= travadosAte;
                    return (
                      <Checkbox
                        key={m}
                        name="mesVisita"
                        value={m}
                        checked={atual.has(m)}
                        disabled={!editavel || travado}
                        title={travado ? "Mês já passado: não muda" : undefined}
                        aria-label={`Visita em ${rotuloDoMes(inicio, m)}`}
                        onChange={() => alternar(m)}
                        label={
                          <span className="inline-flex items-center gap-1">
                            {NOMES[mesDoCalendario(inicio, m).mes - 1]}
                            {travado && <Lock size={12} aria-hidden="true" />}
                          </span>
                        }
                      />
                    );
                  })}
                </div>
              ))}
            </>
          )}
          <FieldError id="mesesVisita-erro" erro={erro} />
        </fieldset>
      </div>
    </Card>
  );
}
