/**
 * Chamadas do aparelho a `/api/sync/v1/*` (05 §6.4): toda chamada leva `X-Device-Id` e
 * `X-App-Version`; o envio leva JSON (SEG-29a). As falhas viram `ErroDaApi` com o tipo que decide o
 * que o app faz: tentar de novo (rede, 5xx), pedir login (401, fila guardada, 05 §6.8), atualizar
 * (426) ou mostrar a recusa.
 */
import type { FaltantesDaAtividade } from "@/lib/execucao";
import { VERSAO_APP } from "@/lib/versao-app";
import type {
  AgendaDoAparelho,
  FinalizadasDoTecnico,
  PreparoDeFoto,
  ResultadoDaOperacao,
  ResultadoDoEnvio,
  VisitaFinalizada,
} from "@/modules/execucao";
import type { RelatorioNaTela, ResultadoDaGeracao } from "@/modules/relatorios";

export type FalhaDaApi =
  /** Sem conexão, tempo esgotado ou resposta ilegível: nova tentativa automática. */
  | { tipo: "REDE" }
  /** 5xx: nova tentativa automática. */
  | { tipo: "SERVIDOR"; status: number }
  /** 401: pede login; a fila nunca é descartada (05 §6.8; E-11.17). */
  | { tipo: "SESSAO_EXPIRADA" }
  /** 426: versão abaixo da mínima (05 §6.4, §7.4). */
  | { tipo: "VERSAO_ANTIGA" }
  /** 409 na entrada: o `X-Device-Id` é de outro técnico (03 §2.11 `device`). */
  | { tipo: "APARELHO_DE_OUTRO_USUARIO"; mensagem: string }
  /** Demais 4xx, com o código e a mensagem do servidor. */
  | {
      tipo: "RECUSADA";
      status: number;
      codigo: string | null;
      mensagem: string | null;
      faltantes?: FaltantesDaAtividade[];
    };

export class ErroDaApi extends Error {
  constructor(readonly falha: FalhaDaApi) {
    super(falha.tipo);
  }
}

/** Erro que só passa com o tempo (rede, servidor): o motor agenda nova tentativa. */
export const ehTransitorio = (e: unknown) =>
  e instanceof ErroDaApi && (e.falha.tipo === "REDE" || e.falha.tipo === "SERVIDOR");

export interface ApiDeps {
  fetch: typeof fetch;
  aparelhoId: () => Promise<string>;
  /** Implementação: tempo máximo de uma chamada antes de contar como falha de rede. */
  tempoMaximoMs?: number;
}

const TEMPO_MAXIMO_MS = 30_000;
/** Gerar com IA, prévia e envio do relatório: a IA tem até 90 s e o PDF vem depois (05 §3.12). */
const TEMPO_DO_RELATORIO_MS = 180_000;

export interface CorpoDoPush {
  pendentes: number;
  maisAntigaEm: string | null;
  operacoes: unknown[];
}

/** Corpo de `photos/upload-url` (05 §6.4). */
export interface PedidoDeEnvioDeFoto {
  visitaId: string;
  fotoId: string;
  equipamentoId: string;
  tipo: string;
  tamanho: number;
  sha256: string;
}

export function criarApi(deps: ApiDeps) {
  const tempo = deps.tempoMaximoMs ?? TEMPO_MAXIMO_MS;

  /** Resposta 2xx da chamada; o resto vira `ErroDaApi`. `tempoMs` troca o tempo máximo padrão. */
  async function requisitar(
    caminho: string,
    init: RequestInit = {},
    tempoMs = tempo,
  ): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("x-device-id", await deps.aparelhoId());
    headers.set("x-app-version", VERSAO_APP);
    if (init.body !== undefined) headers.set("content-type", "application/json");
    let r: Response;
    try {
      r = await deps.fetch(`/api/sync/v1/${caminho}`, {
        ...init,
        headers,
        credentials: "same-origin",
        cache: "no-store",
        signal: AbortSignal.timeout(tempoMs),
      });
    } catch {
      throw new ErroDaApi({ tipo: "REDE" });
    }
    if (r.ok) return r;
    throw new ErroDaApi(await falhaDaResposta(r));
  }

  async function chamar<T>(caminho: string, init: RequestInit = {}, tempoMs = tempo): Promise<T> {
    const r = await requisitar(caminho, init, tempoMs);
    try {
      return (await r.json()) as T;
    } catch {
      throw new ErroDaApi({ tipo: "REDE" }); // resposta cortada no meio
    }
  }

  /** PDF (prévia, download do relatório). */
  async function binario(caminho: string, init: RequestInit = {}): Promise<Blob> {
    const r = await requisitar(caminho, init, TEMPO_DO_RELATORIO_MS);
    try {
      return await r.blob();
    } catch {
      throw new ErroDaApi({ tipo: "REDE" });
    }
  }

  const post = (corpo: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(corpo) });

  return {
    baixar: (e: { cursor: string | null; maisDias: number }) => {
      const q = new URLSearchParams({ maisDias: String(e.maisDias) });
      if (e.cursor) q.set("cursor", e.cursor);
      return chamar<AgendaDoAparelho>(`${e.cursor ? "pull" : "bootstrap"}?${q}`);
    },
    enviar: (corpo: CorpoDoPush) =>
      chamar<ResultadoDoEnvio>("push", { method: "POST", body: JSON.stringify(corpo) }),
    prepararFoto: (corpo: PedidoDeEnvioDeFoto) =>
      chamar<PreparoDeFoto>("photos/upload-url", { method: "POST", body: JSON.stringify(corpo) }),
    confirmarFoto: (operacao: unknown) =>
      chamar<ResultadoDaOperacao>("photos/confirm", {
        method: "POST",
        body: JSON.stringify(operacao),
      }),
    /** TL-200 aba "Finalizadas" (só com conexão, 05 §6.2). */
    finalizadas: (pagina: number) => chamar<FinalizadasDoTecnico>(`finalizadas?pagina=${pagina}`),
    finalizar: (visitaId: string) =>
      chamar<VisitaFinalizada>("finalize", { method: "POST", body: JSON.stringify({ visitaId }) }),

    // TL-205 – relatório da visita (FL-12): só com conexão (E-12.4), fora da fila.
    relatorio: (visitaId: string) =>
      chamar<RelatorioNaTela>(`relatorio?visita=${encodeURIComponent(visitaId)}`),
    gerarTexto: (c: { visitaId: string; rowVersion: number }) =>
      chamar<ResultadoDaGeracao>("relatorio/gerar", post(c), TEMPO_DO_RELATORIO_MS),
    previaDoRelatorio: (c: { visitaId: string; texto: string }) =>
      binario("relatorio/previa", post(c)),
    enviarRelatorio: (c: { visitaId: string; rowVersion: number; texto: string }) =>
      chamar<{ rowVersion: number; enviadoEm: string }>(
        "relatorio/enviar",
        post(c),
        TEMPO_DO_RELATORIO_MS,
      ),
    pdfDoRelatorio: (visitaId: string) =>
      binario(`relatorio/pdf?visita=${encodeURIComponent(visitaId)}`),

    /**
     * PUT do arquivo na URL de envio (SEG-50). A URL do armazenamento local é do próprio sistema e
     * pede os cabeçalhos da SEG-29a; a do Storage, não.
     */
    async enviarArquivo(url: string, blob: Blob): Promise<"OK" | "JA_ENVIADO" | "REFAZER"> {
      const local = url.startsWith("/");
      let r: Response;
      try {
        r = await deps.fetch(url, {
          method: "PUT",
          body: blob,
          headers: {
            "content-type": blob.type,
            ...(local ? { "x-app-version": VERSAO_APP } : {}),
          },
          credentials: local ? "same-origin" : "omit",
          signal: AbortSignal.timeout(Math.max(tempo, 120_000)),
        });
      } catch {
        throw new ErroDaApi({ tipo: "REDE" });
      }
      if (r.ok) return "OK";
      if (r.status === 409) return "JA_ENVIADO"; // link já usado: o arquivo chegou antes
      if (r.status >= 500) throw new ErroDaApi({ tipo: "SERVIDOR", status: r.status });
      return "REFAZER"; // link expirado ou recusado: pedir outro na próxima tentativa
    },
  };
}

export type ApiDoAparelho = ReturnType<typeof criarApi>;

async function falhaDaResposta(r: Response): Promise<FalhaDaApi> {
  if (r.status >= 500) return { tipo: "SERVIDOR", status: r.status };
  if (r.status === 401) return { tipo: "SESSAO_EXPIRADA" };
  if (r.status === 426) return { tipo: "VERSAO_ANTIGA" };
  let corpo: { codigo?: string; mensagem?: string; faltantes?: FaltantesDaAtividade[] } = {};
  try {
    corpo = await r.json();
  } catch {
    // corpo vazio ou não JSON
  }
  if (r.status === 409 && corpo.codigo === "APARELHO_DE_OUTRO_USUARIO") {
    return { tipo: "APARELHO_DE_OUTRO_USUARIO", mensagem: corpo.mensagem ?? "" };
  }
  return {
    tipo: "RECUSADA",
    status: r.status,
    codigo: corpo.codigo ?? null,
    mensagem: corpo.mensagem ?? null,
    faltantes: corpo.faltantes,
  };
}
