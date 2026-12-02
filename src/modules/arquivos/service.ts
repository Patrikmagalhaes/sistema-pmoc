import "server-only";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { can } from "@/modules/autorizacao";
import type { RequestContext } from "@/server/context";
import type { Database, Tx } from "@/server/db";
import type { Armazenamento } from "@/server/storage";
import {
  type ArquivoGerado,
  assinaturaConfere,
  chaveDoArquivoGerado,
  chaveDoObjeto,
  conferirEnvio,
  FINALIDADES,
  type Finalidade,
  GERADOS,
  PRAZO_ENVIO_S,
  SHA256,
} from "./domain/arquivos";
import * as repo from "./repo";

/** Erro de regra do módulo; `codigo` é estável e `campo` leva a mensagem ao campo (UF-02). */
export class ErroArquivos extends Error {
  constructor(
    readonly codigo:
      | "SEM_PERMISSAO"
      | "VALIDACAO"
      | "ENVIO_INVALIDO"
      | "NAO_RECEBIDO"
      | "DIVERGENTE",
    message: string,
    readonly campo?: string,
  ) {
    super(message);
  }
}

export interface ArquivosDeps {
  db: Database;
  armazenamento: Armazenamento;
  /** Assina o comprovante de envio (o servidor não guarda envio pendente). */
  segredo: string;
}

/**
 * Quem pode enviar cada finalidade pelo envio genérico (RF-03). Finalidade sem entrada (FOTO) só é
 * enviada pelo módulo dono, que confere a permissão no recurso (ex.: a visita) e chama as funções
 * `...Autorizado`.
 */
const PERMISSAO: Partial<Record<Finalidade, "empresa.gerenciar">> = {
  LOGO_EMPRESA: "empresa.gerenciar",
};

const semPermissao = () =>
  new ErroArquivos("SEM_PERMISSAO", "Sem permissão para enviar este arquivo.");

const ehUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

/** O que o servidor decidiu no preparo; volta assinado e é conferido na confirmação. */
interface Comprovante {
  f: Finalidade;
  k: string;
  m: string;
  n: number;
  h: string;
  o: string | null;
  u: string | null;
  e: number;
}

const hmac = (segredo: string, carga: string) =>
  createHmac("sha256", createHash("sha256").update(`arquivos:${segredo}`).digest())
    .update(carga)
    .digest();

function assinarComprovante(segredo: string, c: Comprovante): string {
  const carga = Buffer.from(JSON.stringify(c)).toString("base64url");
  return `${carga}.${hmac(segredo, carga).toString("base64url")}`;
}

function lerComprovante(segredo: string, token: string): Comprovante | null {
  const [carga = "", assinatura = ""] = token.split(".");
  const esperada = hmac(segredo, carga);
  const recebida = Buffer.from(assinatura, "base64url");
  if (recebida.length !== esperada.length || !timingSafeEqual(recebida, esperada)) return null;
  try {
    return JSON.parse(Buffer.from(carga, "base64url").toString("utf8")) as Comprovante;
  } catch {
    return null;
  }
}

export interface PreparoEnvio {
  /** PUT do navegador direto no armazenamento (SEG-50). */
  url: string;
  /** Entregue de volta na confirmação (ex.: ao salvar a empresa). */
  comprovante: string;
}

/**
 * SEG-50 a SEG-52: confere finalidade, tipo e tamanho declarados, decide a chave e devolve a URL de
 * envio de uso único. Nada é gravado no banco até a confirmação.
 */
export async function prepararEnvio(
  ctx: RequestContext,
  input: {
    finalidade: Finalidade;
    nome: string | null;
    mime: string;
    tamanho: number;
    sha256: string;
  },
  deps: ArquivosDeps,
  agora = new Date(),
): Promise<PreparoEnvio> {
  if (!(input.finalidade in FINALIDADES)) {
    throw new ErroArquivos("VALIDACAO", "Finalidade de arquivo desconhecida.");
  }
  const acao = PERMISSAO[input.finalidade];
  if (!acao || !can(ctx, acao)) throw semPermissao();
  return prepararEnvioAutorizado(ctx, input, deps, agora);
}

/** `prepararEnvio` sem a permissão: quem chama já conferiu no recurso dono do arquivo. */
export async function prepararEnvioAutorizado(
  ctx: RequestContext,
  input: {
    finalidade: Finalidade;
    nome: string | null;
    mime: string;
    tamanho: number;
    sha256: string;
  },
  deps: ArquivosDeps,
  agora = new Date(),
): Promise<PreparoEnvio> {
  const problema = conferirEnvio(input.finalidade, input.mime, input.tamanho);
  if (problema) throw new ErroArquivos("VALIDACAO", problema, "arquivo");
  if (!SHA256.test(input.sha256))
    throw new ErroArquivos("VALIDACAO", "Resumo do arquivo inválido.");
  const chave = chaveDoObjeto(input.finalidade, input.mime, agora, randomUUID());
  const url = await deps.armazenamento.urlDeEnvio(chave, {
    mime: input.mime,
    tamanho: input.tamanho,
    segundos: PRAZO_ENVIO_S,
  });
  // Nome original só para `original_filename` (SEG-50), cortado.
  const nome = input.nome?.trim().slice(0, 200) || null;
  const comprovante = assinarComprovante(deps.segredo, {
    f: input.finalidade,
    k: chave,
    m: input.mime,
    n: input.tamanho,
    h: input.sha256,
    o: nome,
    u: ctx.userId,
    e: agora.getTime() + PRAZO_ENVIO_S * 1000,
  });
  return { url, comprovante };
}

/**
 * SEG-53 / INT-11: confere o objeto gravado (tamanho, `sha256` calculado aqui e assinatura do formato)
 * e grava `stored_file` na transação de quem chama (MOD-05a). Divergente: não grava nem referencia.
 * `finalidade` é a que quem chama espera (o logo não vira outra coisa).
 */
export async function confirmarEnvioNaTransacao(
  tx: Tx,
  ctx: RequestContext,
  comprovante: string,
  finalidade: Finalidade,
  deps: ArquivosDeps,
  agora = new Date(),
): Promise<{ id: string }> {
  const acao = PERMISSAO[finalidade];
  if (!acao || !can(ctx, acao)) throw semPermissao();
  return confirmarEnvioAutorizadoNaTransacao(tx, ctx, comprovante, finalidade, null, deps, agora);
}

/**
 * `confirmarEnvioNaTransacao` sem a permissão (quem chama já conferiu) e com o cliente dono do
 * arquivo, tirado do documento de origem (AF-06; SEG-22).
 */
export async function confirmarEnvioAutorizadoNaTransacao(
  tx: Tx,
  ctx: RequestContext,
  comprovante: string,
  finalidade: Finalidade,
  clienteId: string | null,
  deps: ArquivosDeps,
  agora = new Date(),
): Promise<{ id: string }> {
  const c = lerComprovante(deps.segredo, comprovante);
  if (!c || c.f !== finalidade || c.u !== ctx.userId || agora.getTime() > c.e) {
    throw new ErroArquivos(
      "ENVIO_INVALIDO",
      "Envio inválido ou expirado. Escolha o arquivo de novo.",
      "arquivo",
    );
  }
  const bytes = await deps.armazenamento.ler(c.k);
  if (!bytes) {
    throw new ErroArquivos(
      "NAO_RECEBIDO",
      "O arquivo não chegou. Escolha o arquivo de novo.",
      "arquivo",
    );
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (bytes.length !== c.n || sha256 !== c.h || !assinaturaConfere(c.f, c.m, bytes)) {
    throw new ErroArquivos("DIVERGENTE", FINALIDADES[c.f].mensagem, "arquivo");
  }
  const id = await repo.inserirArquivo(tx, {
    kind: c.f,
    clienteId,
    chave: c.k,
    nomeOriginal: c.o,
    mime: c.m,
    tamanho: bytes.length,
    sha256,
  });
  return { id };
}

/**
 * Quem baixa cada `file_kind` (RN-171, respeitando RN-161 a RN-166). O dono é o `client_id` do
 * arquivo, gravado pelo serviço que o criou (SEG-22). Tipo fora da lista não é servido.
 * - `LOGO_EMPRESA`: quem gerencia a empresa (RF-03).
 * - `PMOC_PDF`: ADM e o próprio cliente (RN-163); o técnico não vê o PMOC (RN-166). Só existe para PMOC
 *   emitido (RN-009), então RN-147 já vale.
 * - `RELATORIO_PDF`: o ADM (TL-133, lista de versões) e o próprio cliente (TL-305, Etapa 9), este só
 *   quando o arquivo é o PDF de uma versão enviada (o de versão retirada não é do cliente, RN-129;
 *   DFT-16). O técnico baixa o da versão atual pela rota do app (`/api/sync/v1/relatorio/pdf`).
 * - `*_ASSINADO_CLIENTE`: PDF final com as evidências (RN-125); ADM e o próprio cliente (RN-163, CA-27.2).
 * - `FICHA_ATUALIZADA_PDF`: ADM e o próprio cliente (RF-16.2; RN-131).
 * - `COMPROVANTE_PDF`: ADM (TL-131) e o próprio cliente (TL-301 aba Realizadas; AF-10).
 */
const LEITURA: Readonly<
  Record<string, "empresa.gerenciar" | "pmoc.ler" | "visita.gerenciar" | "visita.ler">
> = {
  LOGO_EMPRESA: "empresa.gerenciar",
  PMOC_PDF: "pmoc.ler",
  PMOC_PDF_ASSINADO_CLIENTE: "pmoc.ler",
  FICHA_ATUALIZADA_PDF: "pmoc.ler",
  /** Etapa 7: o ADM vê as fotos no TL-132; o cliente, no relatório (Etapa 8/9). */
  FOTO: "visita.gerenciar",
  RELATORIO_PDF: "visita.ler",
  RELATORIO_PDF_ASSINADO_CLIENTE: "visita.ler",
  COMPROVANTE_PDF: "visita.ler",
};

/**
 * `/api/arquivos/:id` (05 §3.7; RN-171): confere a permissão e devolve os bytes. `null` = não existe ou
 * sem acesso (404, RN-162). As demais finalidades entram com as etapas delas, cada uma na `LEITURA`.
 */
export async function lerArquivo(
  ctx: RequestContext,
  id: string,
  deps: ArquivosDeps,
): Promise<{ mime: string; bytes: Buffer } | null> {
  const a = await arquivoPermitido(ctx, id, deps);
  if (!a) return null;
  const bytes = await deps.armazenamento.ler(a.chave);
  return bytes ? { mime: a.mime, bytes } : null;
}

/** 05 §3.7: validade da URL assinada de download [A VALIDAR]. */
export const SEGUNDOS_URL_DE_LEITURA = 5 * 60;

/**
 * `/api/arquivos/:id` (05 §3.7; RN-171), mesma permissão de `lerArquivo`. Com o Storage de produção,
 * devolve a URL assinada de 5 minutos (a rota redireciona; o arquivo não passa pela função, que limita
 * a resposta). No armazenamento local, os bytes. `null` = não existe ou sem acesso (404, RN-162).
 */
export async function acessarArquivo(
  ctx: RequestContext,
  id: string,
  deps: ArquivosDeps,
): Promise<{ url: string } | { mime: string; bytes: Buffer } | null> {
  const a = await arquivoPermitido(ctx, id, deps);
  if (!a) return null;
  const { urlDeLeitura } = deps.armazenamento;
  if (urlDeLeitura) return { url: await urlDeLeitura(a.chave, SEGUNDOS_URL_DE_LEITURA) };
  const bytes = await deps.armazenamento.ler(a.chave);
  return bytes ? { mime: a.mime, bytes } : null;
}

async function arquivoPermitido(ctx: RequestContext, id: string, deps: ArquivosDeps) {
  if (!ehUuid(id)) return null;
  const a = await deps.db.withTransaction(ctx, async (tx) => {
    const f = await repo.buscarArquivo(tx, id);
    // RN-129 / DFT-16: o cliente só baixa o PDF de versão enviada do relatório.
    if (f?.kind === "RELATORIO_PDF" && ctx.role === "CLIENTE") {
      return (await repo.pdfDeRelatorioEnviado(tx, id)) ? f : null;
    }
    return f;
  });
  const acao = a && Object.hasOwn(LEITURA, a.kind) ? LEITURA[a.kind] : undefined;
  // O técnico não baixa por aqui: a "visita.ler" dele depende da visita, que o arquivo não diz.
  if (!a || !acao || ctx.role === "TECNICO" || !can(ctx, acao, { clientId: a.clienteId })) {
    return null;
  }
  return a;
}

/**
 * Arquivo gerado no servidor (ex.: PDF do PMOC, RN-009): grava o objeto e o `stored_file` na transação de
 * quem chama (MOD-05a). A permissão é de quem chama. `clienteId` vem do documento de origem (SEG-22).
 *
 * O objeto é gravado antes do `COMMIT`: se a transação for desfeita, ele fica no armazenamento sem
 * `stored_file` que o referencie, como o envio preparado e nunca confirmado. Nada é apagado (RN-126).
 */
export async function gravarArquivoGeradoNaTransacao(
  tx: Tx,
  a: { tipo: ArquivoGerado; clienteId: string | null; bytes: Buffer },
  armazenamento: Armazenamento,
  agora = new Date(),
): Promise<{ id: string; sha256: string }> {
  const { mime } = GERADOS[a.tipo];
  const chave = chaveDoArquivoGerado(a.tipo, agora, randomUUID());
  await armazenamento.gravar(chave, a.bytes, mime);
  const sha256 = createHash("sha256").update(a.bytes).digest("hex");
  const id = await repo.inserirArquivo(tx, {
    kind: a.tipo,
    clienteId: a.clienteId,
    chave,
    nomeOriginal: null,
    mime,
    tamanho: a.bytes.length,
    sha256,
  });
  return { id, sha256 };
}

/**
 * Bytes de um arquivo, na transação de quem chama e sem checar permissão (uso interno do servidor: ex.
 * o logo da empresa no PDF do PMOC). `null` = não existe ou o objeto sumiu.
 */
export async function lerArquivoNaTransacao(
  tx: Tx,
  id: string,
  armazenamento: Armazenamento,
): Promise<{ mime: string; bytes: Buffer } | null> {
  const a = await repo.buscarArquivo(tx, id);
  if (!a) return null;
  const bytes = await armazenamento.ler(a.chave);
  return bytes ? { mime: a.mime, bytes } : null;
}
