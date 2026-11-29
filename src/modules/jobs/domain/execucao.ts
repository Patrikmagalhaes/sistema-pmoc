/** Regras puras dos jobs (05 §3.9; 06 OBS-10). */

/** Data de negócio `YYYY-MM-DD` no fuso de São Paulo (RNF-12). */
export const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;

const SQLSTATE = /^[0-9A-Z]{5}$/;

/**
 * `job_run.error_code`: só um código, nunca a mensagem (pode trazer dado pessoal; 06 §logs). SQLSTATE do
 * Postgres, `codigo` dos erros do domínio, o nome do erro ou `ERRO`. Erro em cascata (`cause`) usa a
 * causa, que é o erro do banco quando o Drizzle embrulha a consulta.
 */
export function codigoDoErro(e: unknown, profundidade = 0): string {
  if (typeof e !== "object" || e === null) return "ERRO";
  const x = e as { code?: unknown; codigo?: unknown; name?: unknown; cause?: unknown };
  if (typeof x.code === "string" && SQLSTATE.test(x.code)) return `PG_${x.code}`;
  if (typeof x.codigo === "string" && x.codigo !== "") return x.codigo.slice(0, 60);
  if (x.cause !== undefined && profundidade < 3) {
    const c = codigoDoErro(x.cause, profundidade + 1);
    if (c !== "ERRO") return c;
  }
  if (e instanceof AggregateError) return "MULTIPLOS";
  if (typeof x.name === "string" && x.name !== "" && x.name !== "Error") return x.name.slice(0, 60);
  return "ERRO";
}
