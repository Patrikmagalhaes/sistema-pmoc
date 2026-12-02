import type { ErrorEvent, EventHint } from "@sentry/nextjs";
import { VERSAO_APP } from "./versao-app";

/**
 * Regras do Sentry comuns ao servidor e ao navegador/PWA (06 OBS-20 a OBS-23, LG-07, LG-35). Sem DSN,
 * o Sentry não é iniciado e nada sai da aplicação.
 */

/** 06 OBS-21 / DES-41: 10% de rastreamento; 100% dos erros. */
export const TAXA_RASTREAMENTO = 0.1;

/** LG-35: cabeçalhos que nunca vão ao Sentry (comparação sem maiúsculas). */
const CABECALHOS_PROIBIDOS = new Set(["cookie", "set-cookie", "authorization", "x-device-id"]);

/** OBS-22: extensões do navegador geram erros que não são do sistema. */
export const URLS_IGNORADAS = [
  /^chrome-extension:\/\//,
  /^moz-extension:\/\//,
  /^safari(-web)?-extension:\/\//,
];

/** Tira a query string (tokens de link de senha, filtros com nomes; LG-35). */
export function semQuery(url: string): string {
  const i = url.search(/[?#]/);
  return i === -1 ? url : url.slice(0, i);
}

/**
 * LG-07 e LG-35: o que sai no evento. Remove corpo, cookies, cabeçalhos sensíveis e query string da
 * requisição; deixa do usuário só o `id`; tira a query das URLs das trilhas e descarta as trilhas de
 * console (podem trazer dado pessoal). Muda e devolve o próprio evento.
 */
export function limparEvento<E extends ErrorEvent>(evento: E): E {
  const req = evento.request;
  if (req) {
    delete req.data;
    delete req.cookies;
    delete req.query_string;
    if (req.url) req.url = semQuery(req.url);
    if (req.headers) {
      for (const nome of Object.keys(req.headers)) {
        if (CABECALHOS_PROIBIDOS.has(nome.toLowerCase())) delete req.headers[nome];
      }
      for (const nome of ["referer", "Referer"]) {
        const v = req.headers[nome];
        if (v) req.headers[nome] = semQuery(v);
      }
    }
  }
  if (evento.user) evento.user = evento.user.id === undefined ? {} : { id: evento.user.id };
  if (evento.breadcrumbs) {
    evento.breadcrumbs = evento.breadcrumbs
      .filter((b) => b.category !== "console")
      .map((b) => {
        if (!b.data) return b;
        const data = { ...b.data };
        for (const k of ["url", "from", "to"]) {
          if (typeof data[k] === "string") data[k] = semQuery(data[k] as string);
        }
        return { ...b, data };
      });
  }
  return evento;
}

const FALHA_DE_REDE =
  /^(Failed to fetch|NetworkError when attempting to fetch resource\.|Load failed)$/;

/**
 * OBS-22: ruído que gasta cota. `AbortError` sempre; falha de rede do `fetch` quando o aparelho está
 * sem conexão (o PWA trabalha offline e tenta depois).
 */
export function ehRuido(evento: ErrorEvent, hint: EventHint, online: boolean): boolean {
  const original = hint.originalException as { name?: unknown; message?: unknown } | undefined;
  const excecao = evento.exception?.values?.[0];
  const nome = typeof original?.name === "string" ? original.name : excecao?.type;
  const mensagem = typeof original?.message === "string" ? original.message : excecao?.value;
  if (nome === "AbortError") return true;
  return !online && nome === "TypeError" && FALHA_DE_REDE.test(mensagem ?? "");
}

/** Ambiente do evento: o informado, senão o da Vercel, senão `development`. */
export const ambienteSentry = (explicito?: string, vercel?: string) =>
  explicito || vercel || "development";

/** Opções comuns. `sendDefaultPii: false` (LG-07); `release` = versão do app (OBS-20). */
export function opcoesComuns(dsn: string, ambiente: string) {
  return {
    dsn,
    environment: ambiente,
    release: VERSAO_APP,
    sendDefaultPii: false,
    tracesSampleRate: TAXA_RASTREAMENTO,
    denyUrls: URLS_IGNORADAS,
  } as const;
}
