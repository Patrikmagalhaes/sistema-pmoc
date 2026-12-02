import "server-only";
import { randomBytes } from "node:crypto";
import { consumirLimiteNaTransacao } from "@/modules/acesso";
import { gravarArquivoGeradoNaTransacao, lerArquivoNaTransacao } from "@/modules/arquivos";
import { can } from "@/modules/autorizacao";
import { codigoDeBytes } from "@/modules/pmoc";
import type { RequestContext } from "@/server/context";
import type { Database, Tx } from "@/server/db";
import type { EntradaPdfRelatorio, ImagemDoPdf } from "@/server/pdf/relatorio";
import type { Armazenamento } from "@/server/storage";
import {
  type DadosDoRelatorioV1,
  type EntradaDaIa,
  entradaDaIa,
  montarTexto,
  type SaidaDaIa,
} from "./domain/dados";
import { type AcoesDoRelatorio, acoesDoRelatorio, type Canal } from "./domain/estado";
import {
  CHAVE_LIMITE_DIA,
  LIMITE_POR_DIA,
  LIMITE_POR_VERSAO,
  MENSAGEM_IA,
  VERSAO_DO_PROMPT,
} from "./domain/ia";
import * as repo from "./repo";
import {
  enviarRelatorioSchema,
  gerarTextoSchema,
  novaVersaoSchema,
  observacaoSchema,
  obterRelatorioSchema,
  previaSchema,
  retirarSchema,
  salvarTextoSchema,
} from "./schemas";

/**
 * Relatório da visita (RF-24, RF-25, RF-29; FL-12, FL-14; TL-133 pelo painel, TL-205 pelo app). O
 * mesmo núcleo atende os dois canais: `PAINEL` só para o ADM (403 para os demais) e `APP` só para o
 * técnico que finalizou a visita (RN-167; 404 para os demais, RN-162).
 *
 * A IA roda fora da transação (05 §3.12, até `TEMPO_MAXIMO_MS`): a primeira transação confere tudo,
 * conta a geração (SEG-65) e lê os dados; a segunda grava o resultado se a versão não mudou (E-12.7).
 */

/** Gera o texto pela IA (implementação em `src/server/ai`; os testes usam uma falsa). */
export interface GeradorDeTexto {
  gerar(entrada: EntradaDaIa): Promise<ResultadoDaIa>;
}

export type ResultadoDaIa =
  | { ok: true; saida: SaidaDaIa; modelo: string }
  /** `erro`: motivo curto, sem prompt nem resposta (LG-33), para `ai_error_message`. */
  | { ok: false; erro: string };

export interface RelatorioDeps {
  db: Database;
  armazenamento?: Armazenamento;
  ia?: GeradorDeTexto;
  gerarPdf?: (e: EntradaPdfRelatorio) => Promise<Buffer>;
  /** Link do rodapé para a TL-007 (`/verificar/{codigo}`). */
  urlVerificacao?: (codigo: string) => string;
  /** `APP_VERSION` (INT-21). */
  versaoApp?: string;
  /** 16 bytes aleatórios do código de verificação (os testes fixam). */
  bytesAleatorios?: () => Uint8Array;
}

export type CodigoErroRelatorio =
  | "SEM_PERMISSAO"
  | "NAO_ENCONTRADO"
  | "VISITA_NAO_REGISTRADA"
  | "ESTADO_INVALIDO"
  | "ALTERADO_POR_OUTRO"
  | "JA_ASSINADO"
  | "LIMITE_DE_GERACOES"
  | "TEXTO_VAZIO"
  | "NOTA_VAZIA"
  | "DADOS_INVALIDOS";

export class ErroRelatorio extends Error {
  constructor(
    readonly codigo: CodigoErroRelatorio,
    readonly status: number,
    mensagem: string,
  ) {
    super(mensagem);
  }
}

/** Textos do TL-133 e do TL-205 (E-12.x, E-14.x; os demais, da UI). */
export const MENSAGEM_RELATORIO = {
  SEM_PERMISSAO: "Só o administrador usa o relatório pelo painel.",
  NAO_ENCONTRADO: "Relatório não encontrado.",
  VISITA_NAO_REGISTRADA: "O relatório fica disponível depois que a visita é registrada.",
  NAO_E_RASCUNHO: "O relatório já foi enviado e não pode ser editado.",
  NAO_AGUARDA: "O relatório não está aguardando assinatura.",
  NAO_ASSINADO: "Só o relatório assinado pelo cliente ganha nova versão.",
  ALTERADO: "O relatório foi alterado por outra pessoa. Recarregue a página.",
  JA_ASSINADO: (nome: string | null) =>
    nome
      ? `O relatório acabou de ser assinado por ${nome}.`
      : "O relatório acabou de ser assinado pelo cliente.",
  TEXTO_VAZIO: "Escreva ou gere o texto do relatório.",
  NOTA_VAZIA: "Escreva a observação.",
  DADOS_INVALIDOS: "Confira os dados enviados.",
} as const;

const erro = (codigo: CodigoErroRelatorio, status: number, mensagem: string) =>
  new ErroRelatorio(codigo, status, mensagem);
const naoEncontrado = () => erro("NAO_ENCONTRADO", 404, MENSAGEM_RELATORIO.NAO_ENCONTRADO);
const alterado = () => erro("ALTERADO_POR_OUTRO", 409, MENSAGEM_RELATORIO.ALTERADO);
const naoERascunho = () => erro("ESTADO_INVALIDO", 409, MENSAGEM_RELATORIO.NAO_E_RASCUNHO);

function validar<T>(
  schema: { safeParse(x: unknown): { success: true; data: T } | { success: false } },
  x: unknown,
): T {
  const p = schema.safeParse(x);
  if (!p.success) throw erro("DADOS_INVALIDOS", 422, MENSAGEM_RELATORIO.DADOS_INVALIDOS);
  return p.data;
}

/** `PAINEL` = ADM; `APP` = técnico. Outro perfil no canal: 403 antes de qualquer leitura (MOD-04). */
function exigirCanal(ctx: RequestContext, canal: Canal): string {
  const perfil = canal === "PAINEL" ? "ADM" : "TECNICO";
  if (ctx.role !== perfil || ctx.userId === null) {
    throw erro("SEM_PERMISSAO", 403, MENSAGEM_RELATORIO.SEM_PERMISSAO);
  }
  return ctx.userId;
}

interface Acesso {
  cab: repo.CabecalhoDoRelatorio;
  /** Pode gerar, editar e enviar (RN-167); `false` = só leitura (E-12.8). */
  escreve: boolean;
}

/** A visita, se o usuário a enxerga (o canal já foi conferido); senão 404 (RN-162). */
async function acessar(tx: Tx, ctx: RequestContext, visitaId: string): Promise<Acesso> {
  const cab = await repo.cabecalhoDoRelatorio(tx, visitaId);
  if (!cab) throw naoEncontrado();
  const recurso = {
    clientId: cab.clienteId,
    assignedTechnicianUserId: cab.tecnicoId,
    finalizedByUserId: cab.finalizadaPor,
  };
  if (!can(ctx, "relatorio.ler", recurso)) throw naoEncontrado();
  // RN-167: o técnico escreve só no relatório da visita que ele finalizou; a visita dele finalizada
  // pelo ADM no painel fica só leitura (E-12.8).
  return { cab, escreve: can(ctx, "relatorio.escrever", recurso) };
}

/** Versão atual em rascunho, na versão lida pela tela, de quem escreve; senão o erro da tela. */
function rascunhoParaEscrever(a: Acesso, rowVersion?: number): repo.VersaoAtual {
  const v = a.cab.versao;
  if (a.cab.estadoDaVisita !== "REGISTRADA" || !v) {
    throw erro("VISITA_NAO_REGISTRADA", 409, MENSAGEM_RELATORIO.VISITA_NAO_REGISTRADA);
  }
  if (!a.escreve) throw naoEncontrado();
  if (v.estado !== "RASCUNHO") throw naoERascunho();
  if (rowVersion !== undefined && v.rowVersion !== rowVersion) throw alterado();
  return v;
}

// ---------------------------------------------------------------- leitura (TL-133, TL-205)

export interface RelatorioNaTela {
  canal: Canal;
  visita: {
    id: string;
    estado: string;
    clienteNome: string;
    localNome: string;
    dataDeExecucao: string | null;
    executorNome: string | null;
    canalDeFinalizacao: "APP_TECNICO" | "PAINEL_ADM" | null;
  };
  versao: repo.VersaoAtual | null;
  acoes: AcoesDoRelatorio;
  /** SEG-65: gerações que ainda cabem nesta versão. */
  geracoesRestantes: number;
  /** Só no painel (TL-133). */
  versoes: repo.VersaoDaLista[];
  observacoes: repo.ObservacaoDeAcompanhamento[];
}

export async function obterRelatorio(
  ctx: RequestContext,
  entrada: unknown,
  deps: RelatorioDeps,
): Promise<RelatorioNaTela> {
  const e = validar(obterRelatorioSchema, entrada);
  exigirCanal(ctx, e.canal);
  return deps.db.withTransaction(ctx, async (tx) => {
    const a = await acessar(tx, ctx, e.visitaId);
    const { cab } = a;
    const painel = e.canal === "PAINEL" && cab.relatorioId !== null;
    const v = cab.estadoDaVisita === "REGISTRADA" ? cab.versao : null;
    return {
      canal: e.canal,
      visita: {
        id: cab.visitaId,
        estado: cab.estadoDaVisita,
        clienteNome: cab.clienteNome,
        localNome: cab.localNome,
        dataDeExecucao: cab.dataDeExecucao,
        executorNome: cab.executorNome,
        canalDeFinalizacao: cab.canalDeFinalizacao,
      },
      versao: v,
      acoes: acoesDoRelatorio({
        canal: e.canal,
        escreve: a.escreve,
        estado: v?.estado ?? null,
        geracoes: v?.ia.geracoes ?? 0,
      }),
      geracoesRestantes: Math.max(0, LIMITE_POR_VERSAO - (v?.ia.geracoes ?? 0)),
      versoes: painel && cab.relatorioId ? await repo.versoesDoRelatorio(tx, cab.relatorioId) : [],
      observacoes:
        painel && cab.relatorioId ? await repo.observacoesDoRelatorio(tx, cab.relatorioId) : [],
    };
  });
}

// ---------------------------------------------------------------- gerar com IA (FL-12 passos 1–3)

export type ResultadoDaGeracao =
  | { estado: "GERADA"; texto: string; rowVersion: number; geracoesRestantes: number }
  | { estado: "FALHOU"; mensagem: string; rowVersion: number; geracoesRestantes: number };

export async function gerarTextoComIa(
  ctx: RequestContext,
  entrada: unknown,
  deps: RelatorioDeps,
): Promise<ResultadoDaGeracao> {
  const e = validar(gerarTextoSchema, entrada);
  const userId = exigirCanal(ctx, e.canal);
  const ia = deps.ia;
  if (!ia) throw new Error("gerarTextoComIa sem o gerador de texto");

  // 1. Confere, conta a geração e lê os dados (SEG-65: a tentativa conta mesmo se a IA falhar).
  const preparo = await deps.db.withTransaction(ctx, async (tx) => {
    const a = await acessar(tx, ctx, e.visitaId);
    const v = rascunhoParaEscrever(a, e.rowVersion);
    if (v.ia.geracoes >= LIMITE_POR_VERSAO) {
      throw erro("LIMITE_DE_GERACOES", 429, MENSAGEM_IA.LIMITE);
    }
    const cabeNoDia = await consumirLimiteNaTransacao(tx, CHAVE_LIMITE_DIA, userId, LIMITE_POR_DIA);
    if (!cabeNoDia) throw erro("LIMITE_DE_GERACOES", 429, MENSAGEM_IA.LIMITE);
    const contada = await repo.contarGeracao(tx, {
      versaoId: v.id,
      rowVersion: e.rowVersion,
      limite: LIMITE_POR_VERSAO,
      userId,
    });
    if (!contada) throw alterado();
    const dados = await repo.dadosDaVisita(tx, e.visitaId, userId);
    if (!dados) throw naoEncontrado();
    return { versaoId: v.id, rowVersion: contada.rowVersion, geracoes: contada.geracoes, dados };
  });

  // 2. A IA, fora da transação.
  const resultado = await ia
    .gerar(entradaDaIa(preparo.dados))
    .catch((): ResultadoDaIa => ({ ok: false, erro: "erro inesperado ao chamar a IA" }));
  const restantes = Math.max(0, LIMITE_POR_VERSAO - preparo.geracoes);

  // 3. Grava o resultado na versão contada (E-12.7 se mudou no meio).
  return deps.db.withTransaction(ctx, async (tx): Promise<ResultadoDaGeracao> => {
    if (resultado.ok) {
      const texto = montarTexto(preparo.dados, resultado.saida);
      const g = await repo.gravarGeracao(tx, {
        versaoId: preparo.versaoId,
        rowVersion: preparo.rowVersion,
        userId,
        modelo: resultado.modelo,
        versaoDoPrompt: VERSAO_DO_PROMPT,
        texto,
      });
      if (!g) throw alterado();
      return { estado: "GERADA", texto, rowVersion: g.rowVersion, geracoesRestantes: restantes };
    }
    const f = await repo.gravarFalhaDaGeracao(tx, {
      versaoId: preparo.versaoId,
      rowVersion: preparo.rowVersion,
      userId,
      erro: resultado.erro,
    });
    if (!f) throw alterado();
    return {
      estado: "FALHOU",
      mensagem: MENSAGEM_IA.FALHOU,
      rowVersion: f.rowVersion,
      geracoesRestantes: restantes,
    };
  });
}

// ---------------------------------------------------------------- texto (FL-12 passo 4)

export async function salvarTexto(
  ctx: RequestContext,
  entrada: unknown,
  deps: RelatorioDeps,
): Promise<{ rowVersion: number }> {
  const e = validar(salvarTextoSchema, entrada);
  const userId = exigirCanal(ctx, e.canal);
  return deps.db.withTransaction(ctx, async (tx) => {
    const a = await acessar(tx, ctx, e.visitaId);
    const v = rascunhoParaEscrever(a, e.rowVersion);
    const texto = e.texto.trim() === "" ? null : e.texto;
    if (texto === v.textoFinal) return { rowVersion: v.rowVersion };
    const r = await repo.salvarTexto(tx, {
      versaoId: v.id,
      rowVersion: e.rowVersion,
      userId,
      texto,
    });
    if (!r) throw alterado();
    return r;
  });
}

// ---------------------------------------------------------------- PDF (prévia e envio)

const FORMATOS: Record<string, ImagemDoPdf["formato"]> = {
  "image/jpeg": "jpg",
  "image/png": "png",
};

/** Logo e fotos que o PDF desenha (JPEG e PNG; WebP fica de fora do PDF). */
async function imagensDoPdf(
  tx: Tx,
  dados: DadosDoRelatorioV1,
  armazenamento: Armazenamento,
): Promise<Pick<EntradaPdfRelatorio, "logo" | "fotos">> {
  const ler = async (id: string): Promise<ImagemDoPdf | null> => {
    const a = await lerArquivoNaTransacao(tx, id, armazenamento);
    const formato = a ? FORMATOS[a.mime] : undefined;
    return a && formato ? { dados: a.bytes, formato } : null;
  };
  const logo = dados.empresa.logoArquivoId ? await ler(dados.empresa.logoArquivoId) : null;
  const fotos: EntradaPdfRelatorio["fotos"] = [];
  for (const f of dados.equipamentos.flatMap((e) => e.fotos)) {
    const imagem = await ler(f.arquivoId);
    if (imagem) fotos.push({ arquivoId: f.arquivoId, imagem });
  }
  return { logo, fotos };
}

function dependenciasDoPdf(deps: RelatorioDeps) {
  const { armazenamento, gerarPdf } = deps;
  if (!armazenamento || !gerarPdf) throw new Error("relatório sem armazenamento ou gerador de PDF");
  return { armazenamento, gerarPdf };
}

/** DFT-09: "Pré-visualizar PDF" com o texto do editor, sem gravar nada e sem código. */
export async function previsualizarPdf(
  ctx: RequestContext,
  entrada: unknown,
  deps: RelatorioDeps,
): Promise<Buffer> {
  const e = validar(previaSchema, entrada);
  exigirCanal(ctx, e.canal);
  const { armazenamento, gerarPdf } = dependenciasDoPdf(deps);
  if (e.texto.trim() === "") throw erro("TEXTO_VAZIO", 422, MENSAGEM_RELATORIO.TEXTO_VAZIO);
  return deps.db.withTransaction(ctx, async (tx) => {
    const a = await acessar(tx, ctx, e.visitaId);
    const v = rascunhoParaEscrever(a);
    const dados = await repo.dadosDaVisita(tx, e.visitaId, v.autorId);
    if (!dados) throw naoEncontrado();
    return gerarPdf({
      dados,
      texto: e.texto,
      versao: v.numero,
      codigoVerificacao: null,
      urlVerificacao: null,
      geradoEm: await repo.agora(tx),
      ...(await imagensDoPdf(tx, dados, armazenamento)),
      previa: true,
    });
  });
}

// ---------------------------------------------------------------- envio (FL-12 passos 6–7)

export async function enviarRelatorio(
  ctx: RequestContext,
  entrada: unknown,
  deps: RelatorioDeps,
): Promise<{ rowVersion: number; enviadoEm: string; pdfArquivoId: string }> {
  const e = validar(enviarRelatorioSchema, entrada);
  const userId = exigirCanal(ctx, e.canal);
  const { armazenamento, gerarPdf } = dependenciasDoPdf(deps);
  const urlVerificacao = deps.urlVerificacao;
  if (!urlVerificacao || !deps.versaoApp)
    throw new Error("envio sem link de verificação ou versão");
  if (e.texto.trim() === "") throw erro("TEXTO_VAZIO", 422, MENSAGEM_RELATORIO.TEXTO_VAZIO);
  return deps.db.withTransaction(ctx, async (tx) => {
    const a = await acessar(tx, ctx, e.visitaId);
    const v = rascunhoParaEscrever(a, e.rowVersion);
    const dados = await repo.dadosDaVisita(tx, e.visitaId, v.autorId);
    if (!dados) throw naoEncontrado();
    const codigo = codigoDeBytes(deps.bytesAleatorios?.() ?? randomBytes(16));
    const agora = await repo.agora(tx);
    // E-12.5: falha no PDF desfaz tudo; a versão continua em rascunho.
    const pdf = await gerarPdf({
      dados,
      texto: e.texto,
      versao: v.numero,
      codigoVerificacao: codigo,
      urlVerificacao: urlVerificacao(codigo),
      geradoEm: agora,
      ...(await imagensDoPdf(tx, dados, armazenamento)),
      previa: false,
    });
    const arquivo = await gravarArquivoGeradoNaTransacao(
      tx,
      { tipo: "RELATORIO_PDF", clienteId: a.cab.clienteId, bytes: pdf },
      armazenamento,
      agora,
    );
    const r = await repo.gravarEnvio(tx, {
      versaoId: v.id,
      rowVersion: e.rowVersion,
      userId,
      texto: e.texto,
      retrato: dados,
      pdfArquivoId: arquivo.id,
      pdfSha256: arquivo.sha256,
      versaoDoApp: deps.versaoApp as string,
      codigo,
      enviadoEm: agora,
    });
    if (!r) throw alterado();
    // RN-104: os usuários do cliente; sem aprovação do ADM (RN-127, CA-25.1).
    await repo.notificarClientes(tx, {
      relatorioId: a.cab.relatorioId as string,
      clienteId: a.cab.clienteId,
      localNome: a.cab.localNome,
      dataDeExecucao: dados.visita.dataDeExecucao,
      versao: v.numero,
    });
    return { rowVersion: r.rowVersion, enviadoEm: agora.toISOString(), pdfArquivoId: arquivo.id };
  });
}

// ---------------------------------------------------------------- só o ADM (FL-14)

/** Versão atual do relatório da visita, pelo painel (ADM). */
async function versaoDoPainel(tx: Tx, ctx: RequestContext, visitaId: string) {
  const a = await acessar(tx, ctx, visitaId);
  const v = a.cab.versao;
  if (a.cab.estadoDaVisita !== "REGISTRADA" || !v) {
    throw erro("VISITA_NAO_REGISTRADA", 409, MENSAGEM_RELATORIO.VISITA_NAO_REGISTRADA);
  }
  return { a, v };
}

/** RN-129 (VR-4): "Retirar de assinatura", motivo opcional no `audit_log`. E-14.1 se já assinou. */
export async function retirarDeAssinatura(
  ctx: RequestContext,
  entrada: unknown,
  deps: RelatorioDeps,
): Promise<{ rowVersion: number }> {
  const e = validar(retirarSchema, entrada);
  const userId = exigirCanal(ctx, "PAINEL");
  const motivo = e.motivo?.trim();
  const ctxComMotivo = motivo ? { ...ctx, reason: motivo } : ctx;
  return deps.db.withTransaction(ctxComMotivo, async (tx) => {
    const { v } = await versaoDoPainel(tx, ctx, e.visitaId);
    if (v.estado === "ASSINADO_CLIENTE") {
      const nome = await repo.assinanteDaVersao(tx, v.id);
      throw erro("JA_ASSINADO", 409, MENSAGEM_RELATORIO.JA_ASSINADO(nome));
    }
    if (v.estado !== "AGUARDANDO_ASSINATURA") {
      throw erro("ESTADO_INVALIDO", 409, MENSAGEM_RELATORIO.NAO_AGUARDA);
    }
    if (v.rowVersion !== e.rowVersion) throw alterado();
    const r = await repo.retirar(tx, { versaoId: v.id, rowVersion: e.rowVersion, userId });
    if (!r) throw alterado();
    return r;
  });
}

/** RN-133 / FL-14 "Registrar observação": não muda o estado. */
export async function registrarObservacaoDoRelatorio(
  ctx: RequestContext,
  entrada: unknown,
  deps: RelatorioDeps,
): Promise<{ ok: true }> {
  const e = validar(observacaoSchema, entrada);
  const userId = exigirCanal(ctx, "PAINEL");
  const nota = e.nota.trim();
  if (nota === "") throw erro("NOTA_VAZIA", 422, MENSAGEM_RELATORIO.NOTA_VAZIA);
  return deps.db.withTransaction(ctx, async (tx) => {
    const { v } = await versaoDoPainel(tx, ctx, e.visitaId);
    if (v.estado !== "AGUARDANDO_ASSINATURA") {
      throw erro("ESTADO_INVALIDO", 409, MENSAGEM_RELATORIO.NAO_AGUARDA);
    }
    await repo.inserirObservacao(tx, { versaoId: v.id, nota, userId });
    return { ok: true as const };
  });
}

/** RN-130 (VR-6): "Criar nova versão para correção" do relatório assinado. */
export async function criarNovaVersaoDoRelatorio(
  ctx: RequestContext,
  entrada: unknown,
  deps: RelatorioDeps,
): Promise<{ versao: number }> {
  const e = validar(novaVersaoSchema, entrada);
  const userId = exigirCanal(ctx, "PAINEL");
  return deps.db.withTransaction(ctx, async (tx) => {
    const { v } = await versaoDoPainel(tx, ctx, e.visitaId);
    if (v.estado !== "ASSINADO_CLIENTE") {
      throw erro("ESTADO_INVALIDO", 409, MENSAGEM_RELATORIO.NAO_ASSINADO);
    }
    if (v.rowVersion !== e.rowVersion) throw alterado();
    const r = await repo.criarNovaVersao(tx, { versaoId: v.id, rowVersion: e.rowVersion, userId });
    if (!r) throw alterado();
    return { versao: r.numero };
  });
}

// ---------------------------------------------------------------- PDF enviado (TL-205 "Baixar PDF")

/**
 * PDF da versão atual enviada ou assinada, pelo app (RF-27; TL-205 "Baixar PDF"). O técnico não tem
 * o `/api/arquivos` (a leitura de `RELATORIO_PDF` lá é do ADM até o portal, Etapa 9).
 */
export async function pdfDoRelatorio(
  ctx: RequestContext,
  entrada: unknown,
  deps: RelatorioDeps,
): Promise<{ mime: string; bytes: Buffer }> {
  const e = validar(obterRelatorioSchema, entrada);
  exigirCanal(ctx, e.canal);
  const armazenamento = deps.armazenamento;
  if (!armazenamento) throw new Error("pdfDoRelatorio sem armazenamento");
  return deps.db.withTransaction(ctx, async (tx) => {
    const a = await acessar(tx, ctx, e.visitaId);
    const v = a.cab.versao;
    if (a.cab.estadoDaVisita !== "REGISTRADA" || !v || v.estado === "RASCUNHO" || !v.pdfArquivoId) {
      throw naoEncontrado();
    }
    const arquivo = await lerArquivoNaTransacao(tx, v.pdfArquivoId, armazenamento);
    if (!arquivo) throw naoEncontrado();
    return arquivo;
  });
}

// ---------------------------------------------------------------- TL-007 (RN-187; INT-14)

/** O que a TL-007 mostra do relatório: sem nome de pessoa nem dado do cliente (INT-14). */
export interface RelatorioVerificado {
  versao: number;
  enviadoEm: Date;
  assinadoClienteEm: Date | null;
  sha256: string;
  sha256AssinadoCliente: string | null;
  situacao: "VIGENTE" | "ASSINADO" | "ASSINADO_SUBSTITUIDO";
}

/**
 * Busca pelo código, na transação da TL-007 (pública, contexto `SISTEMA`; o limite por IP é de quem
 * chama). Enviada = vigente; assinada que ganhou versão nova = assinada e substituída (RN-130).
 */
export async function relatorioPorCodigoNaTransacao(
  tx: Tx,
  codigo: string,
): Promise<RelatorioVerificado | null> {
  const v = await repo.versaoPorCodigo(tx, codigo);
  if (!v) return null;
  return {
    versao: v.numero,
    enviadoEm: v.enviadoEm,
    assinadoClienteEm: v.assinadoEm,
    sha256: v.sha256,
    sha256AssinadoCliente: v.sha256AssinadoCliente,
    situacao:
      v.estado === "AGUARDANDO_ASSINATURA"
        ? "VIGENTE"
        : v.atual
          ? "ASSINADO"
          : "ASSINADO_SUBSTITUIDO",
  };
}
