import "server-only";
import * as Sentry from "@sentry/nextjs";

/**
 * Erro de job ou processo sem requisição (06 OBS-24): vai ao Sentry com etiquetas e **só o código**,
 * nunca a mensagem original (pode trazer valores do banco, inclusive dado pessoal; LG-30). Sem Sentry
 * configurado, não faz nada (o log já registrou).
 */
export function relatarFalha(
  nome: string,
  codigo: string,
  etiquetas: Record<string, string | number>,
): void {
  const erro = new Error(`${nome}: ${codigo}`);
  erro.name = "FalhaDeJob";
  Sentry.captureException(erro, {
    level: "error",
    tags: Object.fromEntries(Object.entries(etiquetas).map(([k, v]) => [k, String(v)])),
  });
}
