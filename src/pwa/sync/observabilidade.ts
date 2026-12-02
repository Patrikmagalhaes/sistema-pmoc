import * as Sentry from "@sentry/nextjs";
import type { FalhaDaApi } from "./api";

/**
 * 06 OBS-23: falhas da sincronização vão ao Sentry com código próprio (`SYNC-422`, `SYNC-409`,
 * `SYNC-NET`...), sem o conteúdo dos registros. `null` = esperado, não vai: sessão expirada e versão
 * antiga têm tela própria, e falha de rede com o aparelho offline é ruído (OBS-22).
 */
export function codigoDeSync(falha: FalhaDaApi | null, online: boolean): string | null {
  if (falha === null) return "SYNC-ERRO"; // exceção que não veio da API: defeito no aparelho
  switch (falha.tipo) {
    case "REDE":
      return online ? "SYNC-NET" : null;
    case "SERVIDOR":
    case "RECUSADA":
      return `SYNC-${falha.status}`;
    case "APARELHO_DE_OUTRO_USUARIO":
      return "SYNC-409";
    case "SESSAO_EXPIRADA":
    case "VERSAO_ANTIGA":
      return null;
  }
}

/** Envia ao Sentry (sem DSN, não faz nada). Só o código e o tipo, nunca a mensagem nem os dados. */
export function relatarFalhaDeSync(codigo: string, tipo: string): void {
  const erro = new Error(codigo);
  erro.name = "FalhaDeSincronizacao";
  Sentry.captureException(erro, { level: "error", tags: { sync: codigo, tipo } });
}
