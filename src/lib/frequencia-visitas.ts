/**
 * Frequência de visitas do contrato (DEC-45; RN-198 a RN-203). Regra pura, usada pelo formulário da
 * TL-112 (cliente) e pelo módulo `clientes` (servidor). Os meses de visita são índices `1..N` do
 * contrato (RN-021, RN-022); a lista é o que vale para o cronograma (RN-199) e a frequência só diz
 * como ela foi montada.
 */

/** Enum `visit_frequency` (03 §4), na ordem de exibição. */
export const FREQUENCIAS_VISITA = [
  "MENSAL",
  "BIMESTRAL",
  "TRIMESTRAL",
  "SEMESTRAL",
  "ANUAL",
  "PERSONALIZADA",
] as const;
export type FrequenciaVisitas = (typeof FREQUENCIAS_VISITA)[number];
export type FrequenciaFixa = Exclude<FrequenciaVisitas, "PERSONALIZADA">;

/** Rótulos na tela (02 §1, DEC-45). */
export const ROTULO_FREQUENCIA: Record<FrequenciaVisitas, string> = {
  MENSAL: "Mensal",
  BIMESTRAL: "Bimestral",
  TRIMESTRAL: "Trimestral",
  SEMESTRAL: "Semestral",
  ANUAL: "Anual",
  PERSONALIZADA: "Personalizada",
};

/** 03 §4.1 `visit_frequency_months`: intervalo em meses da frequência fixa. */
export const INTERVALO_FREQUENCIA: Record<FrequenciaFixa, number> = {
  MENSAL: 1,
  BIMESTRAL: 2,
  TRIMESTRAL: 3,
  SEMESTRAL: 6,
  ANUAL: 12,
};

export const ehFrequenciaVisitas = (v: unknown): v is FrequenciaVisitas =>
  typeof v === "string" && (FREQUENCIAS_VISITA as readonly string[]).includes(v);

/** RN-200 / TL-120 aba Plano: aviso ao lado da periodicidade [A VALIDAR: texto]. */
export const AVISO_MAIS_FREQUENTE =
  "Mais frequente que as visitas do contrato: prevista só nos meses de visita.";

/** Mensagens E-06.11 e E-06.13 (04 FL-06), iguais na tela e no servidor. */
export const MSG_MESES_VISITA = "Marque ao menos um mês de visita.";
export const msgMesesTravados = (mmaaaa: string) =>
  `Os meses até ${mmaaaa} já passaram e não podem mudar.`;

export interface Visitas {
  frequencia: FrequenciaVisitas;
  /** Índices `1..N`, crescentes e sem repetição. */
  meses: number[];
}

/** RN-198: meses de uma frequência fixa, `1, 1+f, 1+2f, …` ≤ `n`. */
export function mesesDaFrequencia(f: FrequenciaFixa, n: number): number[] {
  const r: number[] = [];
  for (let m = 1; m <= n; m += INTERVALO_FREQUENCIA[f]) r.push(m);
  return r;
}

const iguais = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** RN-198: o mesmo teste do `CHECK contract_visit_months_ok` (03 §4.1). */
export function mesesDeVisitaValidos(f: FrequenciaVisitas, meses: readonly number[], n: number) {
  if (meses.length === 0) return false;
  for (let i = 0; i < meses.length; i++) {
    const m = meses[i] as number;
    if (!Number.isInteger(m) || m < 1 || m > n) return false;
    if (i > 0 && m <= (meses[i - 1] as number)) return false;
  }
  return f === "PERSONALIZADA" || iguais(meses, mesesDaFrequencia(f, n));
}

/** Lista em ordem, sem repetição e só dentro de `1..n`. */
const normalizar = (meses: Iterable<number>, n: number) =>
  [...new Set(meses)].filter((m) => m >= 1 && m <= n).sort((a, b) => a - b);

/**
 * TL-112: grade de uma frequência escolhida no seletor. Sem mês travado, a fixa dá o padrão inteiro
 * (RN-198) e `PERSONALIZADA` mantém o que estava marcado. Com PMOC emitido, os meses `1..travadosAte`
 * ficam como estão e o padrão vale só para os futuros (RN-201, opção B); se o ano fica misturado, a
 * lista é `PERSONALIZADA`.
 */
export function aplicarFrequencia(
  f: FrequenciaVisitas,
  n: number,
  atuais: readonly number[],
  travadosAte = 0,
): Visitas {
  if (f === "PERSONALIZADA") return { frequencia: f, meses: normalizar(atuais, n) };
  const padrao = mesesDaFrequencia(f, n);
  if (travadosAte <= 0) return { frequencia: f, meses: padrao };
  const meses = normalizar(
    [...atuais.filter((m) => m <= travadosAte), ...padrao.filter((m) => m > travadosAte)],
    n,
  );
  return { frequencia: iguais(meses, padrao) ? f : "PERSONALIZADA", meses };
}

/** TL-112: marcar ou desmarcar um mês troca a frequência para `PERSONALIZADA` (RN-198, UI). */
export function alternarMes(v: Visitas, m: number, n: number): Visitas {
  const meses = v.meses.includes(m) ? v.meses.filter((x) => x !== m) : [...v.meses, m];
  return { frequencia: "PERSONALIZADA", meses: normalizar(meses, n) };
}

/** Mês do calendário (`ano`, `mes` 1–12) do índice `m` de um contrato que começa em `inicio`. */
export function mesDoCalendario(inicio: string, m: number): { ano: number; mes: number } {
  const [a, mi] = inicio.split("-").map(Number) as [number, number];
  const zero = a * 12 + (mi - 1) + (m - 1);
  return { ano: Math.floor(zero / 12), mes: (zero % 12) + 1 };
}

/** Índice do contrato que cai no mês do calendário dado (pode ficar fora de `1..N`). */
function indiceDoCalendario(inicio: string, ano: number, mes: number): number {
  const [a, mi] = inicio.split("-").map(Number) as [number, number];
  return (ano - a) * 12 + (mes - mi) + 1;
}

/** Rótulo da grade: `mm/aa` (TL-112). */
export function rotuloDoMes(inicio: string, m: number): string {
  const { ano, mes } = mesDoCalendario(inicio, m);
  return `${String(mes).padStart(2, "0")}/${String(ano % 100).padStart(2, "0")}`;
}

/** Mensagem E-06.13: `mm/aaaa`. */
export function mesAnoDoIndice(inicio: string, m: number): string {
  const { ano, mes } = mesDoCalendario(inicio, m);
  return `${String(mes).padStart(2, "0")}/${ano}`;
}

/**
 * RN-201 (opção B): último mês travado da grade com PMOC emitido = o mês corrente (`hoje`), limitado
 * a `0..n` (contrato a iniciar: nenhum; depois do fim: todos). Sem PMOC emitido, nenhum (0). É a
 * mesma fronteira do recálculo (RN-032: só meses posteriores ao corrente).
 */
export function mesesTravadosAte(
  inicio: string,
  hoje: string,
  n: number,
  pmocEmitido: boolean,
): number {
  if (!pmocEmitido) return 0;
  const [ai, mi] = inicio.split("-").map(Number) as [number, number];
  const [ah, mh] = hoje.split("-").map(Number) as [number, number];
  return Math.max(0, Math.min(n, (ah - ai) * 12 + (mh - mi) + 1));
}

/**
 * RN-198: a lista que vale para o que veio do formulário. Fixa → o padrão (a lista recebida é
 * ignorada); `PERSONALIZADA` → a recebida, em ordem e sem repetição (fora de `1..n` fica de fora e a
 * validação recusa se nada sobrar).
 */
export function visitasDoFormulario(
  frequencia: FrequenciaVisitas,
  meses: readonly number[] | null | undefined,
  n: number,
): Visitas {
  if (frequencia !== "PERSONALIZADA") {
    return { frequencia, meses: mesesDaFrequencia(frequencia, n) };
  }
  return { frequencia, meses: [...new Set(meses ?? [])].sort((a, b) => a - b) };
}

/** As duas listas são iguais (mesma frequência e mesmos meses)? */
export const mesmasVisitas = (a: Visitas, b: Visitas) =>
  a.frequencia === b.frequencia && iguais(a.meses, b.meses);

/**
 * RN-201 (opção B): com PMOC emitido, os meses até o corrente (`1..travadosAte`) não mudam. Devolve o
 * último mês travado em que as listas diferem, ou `null` se nenhum mudou.
 */
export function mesTravadoAlterado(
  antes: readonly number[],
  depois: readonly number[],
  travadosAte: number,
): number | null {
  let r: number | null = null;
  for (let m = 1; m <= travadosAte; m++) {
    if (antes.includes(m) !== depois.includes(m)) r = m;
  }
  return r;
}

/**
 * RN-202: renovação. Fixa → padrão para o `N` novo. `PERSONALIZADA` → marca o mês do contrato novo
 * quando o mesmo mês do calendário (jan a dez) era de visita na **última** vez que apareceu no
 * anterior; mês do calendário que não aparece no anterior fica desmarcado.
 */
export function visitasDaRenovacao(
  anterior: { inicio: string; frequencia: FrequenciaVisitas; meses: readonly number[]; n: number },
  novo: { inicio: string; n: number },
): Visitas {
  if (anterior.frequencia !== "PERSONALIZADA") {
    return {
      frequencia: anterior.frequencia,
      meses: mesesDaFrequencia(anterior.frequencia, novo.n),
    };
  }
  const doAno = mesesDoAnoDaRenovacao(anterior);
  const meses: number[] = [];
  for (let m = 1; m <= novo.n; m++) {
    if (doAno.has(mesDoCalendario(novo.inicio, m).mes)) meses.push(m);
  }
  return { frequencia: "PERSONALIZADA", meses };
}

/**
 * RN-202: meses do ano (1–12) que eram de visita na **última** vez que apareceram no contrato
 * anterior. A grade da renovação usa esta lista enquanto o fim do contrato novo não está escolhido.
 */
export function mesesDoAnoDaRenovacao(anterior: {
  inicio: string;
  meses: readonly number[];
  n: number;
}): Set<number> {
  const ultimo = new Map<number, boolean>();
  for (let m = 1; m <= anterior.n; m++) {
    ultimo.set(mesDoCalendario(anterior.inicio, m).mes, anterior.meses.includes(m));
  }
  return new Set([...ultimo].filter(([, visita]) => visita).map(([mes]) => mes));
}

/**
 * RN-022 na tela: `N` das datas `YYYY-MM-DD` digitadas; 0 enquanto as datas não formam um período
 * (vazias ou fim ≤ início). O servidor confere de novo (RF-07.2).
 */
export function mesesDasDatas(inicio: string, fim: string): number {
  const ok = /^\d{4}-\d{2}-\d{2}$/;
  if (!ok.test(inicio) || !ok.test(fim) || fim <= inicio) return 0;
  const [ai, mi] = inicio.split("-").map(Number) as [number, number];
  const [af, mf] = fim.split("-").map(Number) as [number, number];
  return (af - ai) * 12 + (mf - mi) + 1;
}

/** Chave do mês do calendário (`YYYY-MM`) do índice `m`, estável quando as datas mudam (RN-203). */
export function chaveDoMes(inicio: string, m: number): string {
  const { ano, mes } = mesDoCalendario(inicio, m);
  return `${ano}-${String(mes).padStart(2, "0")}`;
}

/**
 * RN-203: o ADM mudou as datas antes da emissão. Fixa → padrão para o `N` novo. `PERSONALIZADA` →
 * mantém marcados os meses do calendário (mm/aaaa) que continuam na vigência; os novos entram
 * desmarcados.
 */
export function visitasComNovasDatas(
  v: Visitas,
  antes: { inicio: string },
  depois: { inicio: string; n: number },
): Visitas {
  if (v.frequencia !== "PERSONALIZADA") {
    return { frequencia: v.frequencia, meses: mesesDaFrequencia(v.frequencia, depois.n) };
  }
  const meses = v.meses.map((m) => {
    const { ano, mes } = mesDoCalendario(antes.inicio, m);
    return indiceDoCalendario(depois.inicio, ano, mes);
  });
  return { frequencia: "PERSONALIZADA", meses: normalizar(meses, depois.n) };
}
