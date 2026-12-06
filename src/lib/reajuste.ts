/**
 * Valor total e índice de reajuste do contrato (DEC-43; RN-195). Regra pura, usada pelo formulário
 * da TL-112 (cliente) e pelo Zod do módulo `clientes` (servidor). O sistema só guarda estes dados:
 * não calcula nem aplica reajuste. Valores decimais trafegam como texto `"12000.00"` (o `numeric` do
 * banco), nunca como `number`, para não perder centavos.
 */

/** Enum `contract_adjustment_index` (03 §5), na ordem de exibição. */
export const INDICES_REAJUSTE = [
  "IGP_M",
  "IPCA",
  "INPC",
  "SEM_REAJUSTE",
  "PERCENTUAL_FIXO",
] as const;
export type IndiceReajuste = (typeof INDICES_REAJUSTE)[number];

/** Rótulos na tela (02 §1, DEC-43). */
export const ROTULO_INDICE: Record<IndiceReajuste, string> = {
  IGP_M: "IGP-M",
  IPCA: "IPCA",
  INPC: "INPC",
  SEM_REAJUSTE: "Sem reajuste",
  PERCENTUAL_FIXO: "Percentual fixo",
};

export const ehIndiceReajuste = (v: unknown): v is IndiceReajuste =>
  typeof v === "string" && (INDICES_REAJUSTE as readonly string[]).includes(v);

/** RN-195 [A VALIDAR: limites]: o % fixo é maior que 0 e vai até este valor (E-06.10). */
export const PERCENTUAL_REAJUSTE_MAXIMO = 100;

/** Mensagens de erro de campo E-06.8 a E-06.10 (04 FL-06), iguais na tela e no servidor. */
export const MSG_VALOR = "Informe o valor total do contrato.";
export const MSG_INDICE = "Escolha o índice de reajuste.";
export const MSG_PERCENTUAL = `Informe o percentual de reajuste (maior que 0 e até ${PERCENTUAL_REAJUSTE_MAXIMO}).`;

/** `numeric(12,2)`: até 10 dígitos inteiros e 2 casas. */
const VALOR = /^\d{1,10}(\.\d{1,2})?$/;
/** `numeric(5,2)`: até 3 dígitos inteiros e 2 casas. */
const PERCENTUAL = /^\d{1,3}(\.\d{1,2})?$/;

/** RN-195 / E-06.8: valor total maior que zero, com até 2 casas decimais. */
export function valorTotalValido(v: string | null | undefined): boolean {
  return typeof v === "string" && VALOR.test(v) && Number(v) > 0;
}

/** RN-195 / E-06.10: % maior que zero e até o máximo, com até 2 casas decimais. */
export function percentualReajusteValido(v: string | null | undefined): boolean {
  return (
    typeof v === "string" &&
    PERCENTUAL.test(v) &&
    Number(v) > 0 &&
    Number(v) <= PERCENTUAL_REAJUSTE_MAXIMO
  );
}

/** RN-195: o % só existe com `PERCENTUAL_FIXO` (CA-07.5: com outro índice, nada é gravado). */
export const exigePercentual = (indice: string | null | undefined) => indice === "PERCENTUAL_FIXO";

// ---- máscaras da TL-112 (UF-03): o campo mostra pt-BR; o valor enviado é o decimal com ponto ----

/** Dígitos preenchem da direita com 2 casas: "1200000" → "12.000,00"; vazio → "". */
function mascararCentavos(v: string, maxDigitos: number): string {
  const d = v
    .replace(/\D/g, "")
    .replace(/^0+(?=\d)/, "")
    .slice(0, maxDigitos);
  if (d === "") return "";
  const c = d.padStart(3, "0");
  const inteiro = c.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${inteiro},${c.slice(-2)}`;
}

/** Valor total na digitação: até R$ 9.999.999.999,99 (`numeric(12,2)`). */
export const mascararMoeda = (v: string) => mascararCentavos(v, 12);

/** % na digitação: até 999,99 (`numeric(5,2)`); o limite de 100 é a validação (E-06.10). */
export const mascararPercentual = (v: string) => mascararCentavos(v, 5);

/** Campo mascarado → decimal do banco: "12.000,00" → "12000.00"; vazio → "". */
export const campoParaDecimal = (v: string) => v.replace(/\./g, "").replace(",", ".").trim();

/** Decimal do banco → campo mascarado: "12000.00" → "12.000,00"; nulo → "". */
export function decimalParaMascara(v: string | null | undefined): string {
  if (v === null || v === undefined || v === "") return "";
  const [inteiro = "0", casas = ""] = v.split(".");
  return mascararCentavos(`${inteiro}${casas.padEnd(2, "0").slice(0, 2)}`, 12);
}

/** Exibição: "12000.00" → "R$ 12.000,00". */
export const formatarMoeda = (v: string | null | undefined) =>
  v ? `R$ ${decimalParaMascara(v)}` : "—";

/** Exibição: "5.00" → "5,00 %". */
export const formatarPercentual = (v: string | null | undefined) =>
  v ? `${decimalParaMascara(v)} %` : "—";
