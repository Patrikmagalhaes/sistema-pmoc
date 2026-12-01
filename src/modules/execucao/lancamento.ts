import "server-only";
import { randomUUID } from "node:crypto";
import {
  aRegistrar,
  FOTO,
  faltantesDaVisita,
  faltantesDoRegistro,
  MENSAGEM_FOTO,
  mensagemDoCampo,
  problemaNaFoto,
  problemaNoRascunho,
  type RegistroLocal,
} from "@/lib/execucao";
import { hojeEmSaoPaulo } from "@/lib/hoje";
import {
  type ArquivosDeps,
  confirmarEnvioAutorizadoNaTransacao,
  ErroArquivos,
  type PreparoEnvio,
  prepararEnvioAutorizado,
} from "@/modules/arquivos";
import { can } from "@/modules/autorizacao";
import { criarRascunhoNaTransacao } from "@/modules/relatorios";
import type { RequestContext } from "@/server/context";
import type { Database, Tx } from "@/server/db";
import {
  MENSAGEM_DATA_DE_EXECUCAO,
  type ModoDoLancamento,
  modoDoLancamento,
  problemaNaDataDeExecucao,
} from "./domain/lancamento";
import * as repo from "./repo";
import {
  confirmarFotoDoAdmSchema,
  excluirFotoDoAdmSchema,
  finalizarLancamentoSchema,
  prepararFotoDoAdmSchema,
  type SalvarLancamentoInput,
  salvarLancamentoSchema,
} from "./schemas";
import { ErroExecucao, MENSAGEM_FALTANTES } from "./service";

/**
 * Lançamento manual e correção pelo painel do ADM (RF-29; FL-13; RN-090; TL-132). O ADM preenche a
 * visita que o técnico não lançou (DEC-42) ou corrige a visita `REGISTRADA`, com as mesmas validações
 * do app (RN-082, RN-083, RN-085, RN-185, RN-193). Toda gravação passa por `withTransaction`, e o
 * `audit_log` guarda valor anterior, novo e o motivo opcional (RN-092; UF-10).
 */

export interface LancamentoDeps {
  db: Database;
  /** Fotos do TL-132 (envio direto ao armazenamento, SEG-50). */
  arquivos?: ArquivosDeps;
}

/** Textos do TL-132 (UF-07, E-13.x; os demais, da UI). */
export const MENSAGEM_LANCAMENTO = {
  SEM_PERMISSAO: "Só o administrador lança ou corrige pelo painel.",
  NAO_ENCONTRADA: "Visita não encontrada.",
  CANCELADA: "A visita foi cancelada e não pode ser lançada.",
  JA_REGISTRADA: "Esta visita já foi registrada. Recarregue a página.",
  ALTERADO: "Este item foi alterado por outra pessoa. Recarregue a página.",
  CAMPOS: "Confira os campos.",
  EXECUTOR: "Escolha o técnico executor.",
  OBSERVACAO_VAZIA: "A observação já gravada não pode ficar vazia.",
  FOTO_OBRIGATORIA: "Esta visita exige ao menos uma foto deste equipamento.",
  MOTIVO_FOTO: "Excluída pelo ADM no painel.",
} as const;

const podeLancar = (ctx: RequestContext) =>
  ctx.role === "ADM" && ctx.userId !== null && can(ctx, "execucao.registrar");

function exigirAdm(ctx: RequestContext): string {
  if (!podeLancar(ctx) || ctx.userId === null) {
    throw new ErroExecucao("SEM_PERMISSAO", 403, MENSAGEM_LANCAMENTO.SEM_PERMISSAO);
  }
  return ctx.userId;
}

const naoEncontrada = () =>
  new ErroExecucao("NAO_ENCONTRADA", 404, MENSAGEM_LANCAMENTO.NAO_ENCONTRADA);
const alterado = () => new ErroExecucao("ALTERADO_POR_OUTRO", 409, MENSAGEM_LANCAMENTO.ALTERADO);
const cancelada = () => new ErroExecucao("VISITA_CANCELADA", 409, MENSAGEM_LANCAMENTO.CANCELADA);
const invalido = (campos?: Record<string, string>) =>
  new ErroExecucao("DADOS_INVALIDOS", 422, MENSAGEM_LANCAMENTO.CAMPOS, undefined, campos);

const comMotivo = (ctx: RequestContext, motivo: string | null | undefined): RequestContext =>
  motivo?.trim() ? { ...ctx, reason: motivo.trim() } : ctx;

// ---------------------------------------------------------------- leitura (TL-132)

export interface AtividadeDoLancamento {
  ocorrenciaId: string;
  equipamentoId: string;
  titulo: string;
  natureza: "VERIFICACAO" | "MEDICAO";
  unidade: string | null;
  exigeFoto: boolean;
  estado: string;
  /** `YYYY-MM-DD` (etiqueta "Pendente de {mês}", RN-064). */
  mesReferencia: string;
  /**
   * O ADM pode mexer: no lançamento, ocorrência a registrar (RN-086); na correção, registro
   * finalizado desta visita. Resolvida no painel (RN-091) ou fora do plano: só leitura.
   */
  editavel: boolean;
}

export interface LancamentoDaVisita {
  modo: ModoDoLancamento;
  visita: repo.CabecalhoDoLancamento;
  /** `YYYY-MM-DD` em São Paulo (máximo da data de execução, E-13.4). */
  hoje: string;
  equipamentos: {
    id: string;
    tag: string;
    tipo: string;
    ambiente: string;
    ativo: boolean;
  }[];
  atividades: AtividadeDoLancamento[];
  registros: {
    ocorrenciaId: string;
    resultado: "OK" | "NOK" | null;
    valorMedido: number | null;
    requerCorretiva: boolean;
    observacao: string | null;
    rowVersion: number;
  }[];
  observacoes: { equipamentoId: string; observacao: string; rowVersion: number }[];
  fotos: repo.FotoDoLancamento[];
  /** DFT-12: todos os técnicos, ativos primeiro. */
  tecnicos: { id: string; nome: string; ativo: boolean }[];
}

/** TL-132: dados da visita para lançar ou corrigir. `null` = não existe ou cancelada (404). */
export async function obterLancamento(
  ctx: RequestContext,
  visitaId: string,
  deps: { db: Database },
  agora = new Date(),
): Promise<LancamentoDaVisita | null> {
  if (!podeLancar(ctx) || !/^[0-9a-f-]{36}$/i.test(visitaId)) return null;
  return deps.db.withTransaction(ctx, async (tx) => {
    const visita = await repo.cabecalhoDoLancamento(tx, visitaId);
    const modo = visita ? modoDoLancamento(visita.estado) : null;
    if (!visita || !modo) return null;
    const [dados] = await repo.visitasParaOAparelho(tx, [visitaId]);
    if (!dados) return null;
    const registrosDaVisita = new Map(dados.registros.map((r) => [r.ocorrenciaId, r]));
    return {
      modo,
      visita,
      hoje: hojeEmSaoPaulo(agora),
      equipamentos: dados.equipamentos.map((e) => ({
        id: e.id,
        tag: e.tag,
        tipo: e.tipo,
        ambiente: e.ambiente,
        ativo: e.ativo,
      })),
      atividades: dados.atividades.map((a) => ({
        ...a,
        editavel:
          modo === "LANCAR"
            ? aRegistrar(a.estado)
            : registrosDaVisita.has(a.ocorrenciaId) && (a.estado === "OK" || a.estado === "NOK"),
      })),
      registros: dados.registros.map((r) => ({
        ocorrenciaId: r.ocorrenciaId,
        resultado: r.resultado,
        valorMedido: r.valorMedido,
        requerCorretiva: r.requerCorretiva,
        observacao: r.observacao,
        rowVersion: r.rowVersion,
      })),
      observacoes: dados.observacoes.map((o) => ({
        equipamentoId: o.equipamentoId,
        observacao: o.observacao,
        rowVersion: o.rowVersion,
      })),
      fotos: await repo.fotosDoLancamento(tx, visitaId),
      tecnicos: await repo.tecnicosParaExecutor(tx),
    };
  });
}

// ---------------------------------------------------------------- gravação (rascunho e correção)

const vazio = (s: string | null | undefined) => (s ?? "").trim() === "";
const limpo = (s: string | null | undefined) => (vazio(s) ? null : (s as string).trim());

/** Mensagem do campo para o que impede gravar o registro (RN-082, RN-083, RN-193; CHECKs 03 §2.7). */
function errosDoRegistro(
  natureza: "VERIFICACAO" | "MEDICAO",
  r: RegistroLocal,
  finalizado: boolean,
  chave: string,
): Record<string, string> {
  const e: Record<string, string> = {};
  const p = problemaNoRascunho(natureza, r);
  if (p === "CORRETIVA_SEM_OK") e[`${chave}.requerCorretiva`] = "Só com OK.";
  if (p === "VALOR_EM_VERIFICACAO") e[`${chave}.valorMedido`] = "Esta atividade não tem valor.";
  if (p === "VALOR_INVALIDO") e[`${chave}.valorMedido`] = "Valor inválido.";
  if (!finalizado || p) return e;
  // Registro finalizado (correção): o que a finalização exige, menos a foto (conferida à parte).
  const atividade = { ocorrenciaId: "", equipamentoId: "", natureza, exigeFoto: false };
  for (const f of faltantesDoRegistro(atividade, r, 0)) {
    if (f === "SEM_MARCACAO") e[`${chave}.resultado`] = "Marque OK ou NOK.";
    if (f === "SEM_VALOR") e[`${chave}.valorMedido`] = "Informe o valor medido.";
    if (f === "NOK_SEM_OBSERVACAO") e[`${chave}.observacao`] = mensagemDoCampo.nok;
    if (f === "CORRETIVA_SEM_OBSERVACAO") e[`${chave}.observacao`] = mensagemDoCampo.corretiva;
  }
  return e;
}

/**
 * Grava o que o ADM mudou na tela. `LANCAR`: rascunhos (RN-084) nas ocorrências a registrar.
 * `CORRIGIR`: registros finalizados desta visita (HM-6). Item que mudou desde a leitura: 409 (UF-07;
 * DFT-08). Erros de campo de todos os itens voltam juntos (UF-02).
 */
async function gravarAlteracoes(
  tx: Tx,
  visitaId: string,
  modo: ModoDoLancamento,
  e: Pick<SalvarLancamentoInput, "registros" | "observacoes">,
  admId: string,
): Promise<void> {
  const campos: Record<string, string> = {};
  const aGravar: (() => Promise<boolean>)[] = [];

  for (const r of e.registros) {
    const o = await repo.ocorrenciaParaSync(tx, visitaId, r.ocorrenciaId);
    if (!o?.naVisita) throw naoEncontrada();
    const registro: RegistroLocal = {
      resultado: r.resultado,
      valorMedido: r.valorMedido,
      requerCorretiva: r.requerCorretiva,
      observacao: limpo(r.observacao),
    };
    const chave = `registros.${r.ocorrenciaId}`;
    const erros = errosDoRegistro(o.natureza, registro, modo === "CORRIGIR", chave);
    Object.assign(campos, erros);
    if (Object.keys(erros).length > 0) continue;
    const g = { ...registro, ocorrenciaId: r.ocorrenciaId, visitaId, natureza: o.natureza, admId };
    if (modo === "LANCAR") {
      // Resolvida pelo painel (RN-091) ou finalizada por outro canal desde a leitura.
      if (!aRegistrar(o.estado) || o.registro?.finalizado) throw alterado();
      aGravar.push(() => repo.gravarRascunhoDoAdm(tx, g, r.rowVersion));
    } else {
      const atual = await repo.registroDaOcorrencia(tx, r.ocorrenciaId);
      if (!atual?.finalizado || atual.visitaId !== visitaId || r.rowVersion === null) {
        throw alterado();
      }
      const resultado = registro.resultado as "OK" | "NOK";
      const versao = r.rowVersion;
      aGravar.push(() => repo.corrigirRegistro(tx, { ...g, resultado }, versao));
    }
  }

  for (const n of e.observacoes) {
    if (!(await repo.equipamentoParaSync(tx, visitaId, n.equipamentoId))) throw naoEncontrada();
    const texto = limpo(n.observacao);
    if (texto === null) {
      // 03 §2.8: a linha só existe com texto e não há exclusão física.
      if (n.rowVersion !== null) {
        campos[`observacoes.${n.equipamentoId}`] = MENSAGEM_LANCAMENTO.OBSERVACAO_VAZIA;
      }
      continue;
    }
    const g = { visitaId, equipamentoId: n.equipamentoId, observacao: texto, admId };
    aGravar.push(() => repo.gravarObservacaoDoAdm(tx, g, n.rowVersion));
  }

  if (Object.keys(campos).length > 0) throw invalido(campos);
  for (const gravar of aGravar) if (!(await gravar())) throw alterado();
}

function conferirDataEExecutor(
  dataDeExecucao: string | null | undefined,
  hoje: string,
): Record<string, string> {
  const p = problemaNaDataDeExecucao(dataDeExecucao, hoje);
  return p ? { dataDeExecucao: MENSAGEM_DATA_DE_EXECUCAO[p] } : {};
}

/**
 * TL-132 "Salvar rascunho" (visita não registrada; RN-084) e "Salvar correção" (visita `REGISTRADA`;
 * FL-13 "corrigir"; RN-092). No rascunho, data e executor só valem ao finalizar; na correção, se
 * vierem, trocam a data de execução e o técnico executor da visita e dos registros dela.
 */
export async function salvarLancamento(
  ctx: RequestContext,
  entrada: unknown,
  deps: { db: Database },
  agora = new Date(),
): Promise<{ modo: ModoDoLancamento }> {
  const admId = exigirAdm(ctx);
  const p = salvarLancamentoSchema.safeParse(entrada);
  if (!p.success) throw invalido();
  const e = p.data;
  return deps.db.withTransaction(comMotivo(ctx, e.motivo), async (tx) => {
    const v = await repo.visitaParaFinalizar(tx, e.visitaId);
    if (!v) throw naoEncontrada();
    const modo = modoDoLancamento(v.estado);
    if (!modo) throw cancelada();
    const trocaExecucao = modo === "CORRIGIR" && (e.dataDeExecucao != null || e.executorId != null);
    const campos = trocaExecucao
      ? conferirDataEExecutor(e.dataDeExecucao, hojeEmSaoPaulo(agora))
      : {};
    if (trocaExecucao && !(e.executorId && (await repo.ehTecnico(tx, e.executorId)))) {
      campos.executorId = MENSAGEM_LANCAMENTO.EXECUTOR;
    }
    if (Object.keys(campos).length > 0) throw invalido(campos);
    await gravarAlteracoes(tx, e.visitaId, modo, e, admId);
    if (trocaExecucao) {
      await repo.corrigirExecucao(tx, {
        visitaId: e.visitaId,
        admId,
        executorId: e.executorId as string,
        dataDeExecucao: e.dataDeExecucao as string,
      });
    }
    return { modo };
  });
}

/**
 * TL-132 "Finalizar visita" (FL-13 passos 4 e 5; RN-085, RN-090; VR-1). Na mesma transação: grava o
 * que mudou, confere no servidor o que falta (E-13.2), registra a visita pelo painel
 * (`PAINEL_ADM`), finaliza os registros das ocorrências a registrar com a data e o técnico executor
 * informados (o trigger leva cada uma a `OK`/`NOK`, inclusive `PENDENTE`) e cria o relatório em
 * rascunho com o ADM como elaborador.
 */
export async function finalizarLancamento(
  ctx: RequestContext,
  entrada: unknown,
  deps: { db: Database },
  agora = new Date(),
): Promise<{ visitaId: string; rowVersion: number }> {
  const admId = exigirAdm(ctx);
  const p = finalizarLancamentoSchema.safeParse(entrada);
  if (!p.success) throw invalido();
  const e = p.data;
  return deps.db.withTransaction(ctx, async (tx) => {
    const v = await repo.visitaParaFinalizar(tx, e.visitaId);
    if (!v) throw naoEncontrada();
    if (v.estado === "CANCELADA") throw cancelada(); // E-13.1
    if (v.estado === "REGISTRADA") {
      throw new ErroExecucao("VISITA_JA_REGISTRADA", 409, MENSAGEM_LANCAMENTO.JA_REGISTRADA);
    }
    const campos = conferirDataEExecutor(e.dataDeExecucao, hojeEmSaoPaulo(agora));
    if (!(await repo.ehTecnico(tx, e.executorId))) campos.executorId = MENSAGEM_LANCAMENTO.EXECUTOR;
    if (Object.keys(campos).length > 0) throw invalido(campos);

    await gravarAlteracoes(tx, e.visitaId, "LANCAR", e, admId);
    const d = await repo.dadosParaFinalizar(tx, e.visitaId);
    const abertas = d.atividades.filter((a) => aRegistrar(a.estado));
    const faltantes = faltantesDaVisita(
      abertas,
      new Map(d.registros.map((r) => [r.ocorrenciaId, r])),
      new Map(d.fotos.map((f) => [f.equipamentoId, f.n])),
    );
    if (faltantes.length > 0) {
      throw new ErroExecucao("FALTANTES", 422, MENSAGEM_FALTANTES, faltantes); // E-13.2
    }
    const r = await repo.registrarVisitaPeloPainel(tx, {
      visitaId: e.visitaId,
      admId,
      executorId: e.executorId,
      dataDeExecucao: e.dataDeExecucao,
    });
    if (!r) throw alterado();
    await repo.finalizarRegistros(
      tx,
      abertas.map((a) => a.ocorrenciaId),
      admId,
      e.dataDeExecucao,
      e.executorId,
    );
    await criarRascunhoNaTransacao(tx, e.visitaId, admId); // VR-1: elaborador = ADM
    return { visitaId: e.visitaId, rowVersion: r.rowVersion };
  });
}

// ---------------------------------------------------------------- fotos (RN-185)

/** Visita e equipamento da foto, travados; recusa visita cancelada (E-13.1). */
async function visitaParaFoto(
  tx: Tx,
  visitaId: string,
  equipamentoId: string,
  admId: string,
): Promise<{ clienteId: string; jaNoEquipamento: number }> {
  const v = await repo.visitaParaSync(tx, visitaId, admId);
  if (!v) throw naoEncontrada();
  if (v.estado === "CANCELADA") throw cancelada();
  if (!(await repo.equipamentoParaSync(tx, visitaId, equipamentoId))) throw naoEncontrada();
  return {
    clienteId: v.clienteId,
    jaNoEquipamento: await repo.fotosDoEquipamento(tx, visitaId, equipamentoId),
  };
}

/** TL-132 "Adicionar foto": URL de envio direto (SEG-50), conferidos tipo, tamanho e limite (RN-185). */
export async function prepararFotoDoAdm(
  ctx: RequestContext,
  entrada: unknown,
  deps: LancamentoDeps,
): Promise<PreparoEnvio> {
  const admId = exigirAdm(ctx);
  if (!deps.arquivos) throw new Error("prepararFotoDoAdm sem as dependências de arquivos");
  const p = prepararFotoDoAdmSchema.safeParse(entrada);
  if (!p.success) throw invalido();
  const f = p.data;
  await deps.db.withTransaction(ctx, async (tx) => {
    const v = await visitaParaFoto(tx, f.visitaId, f.equipamentoId, admId);
    const problema = problemaNaFoto({
      tipo: f.tipo,
      bytes: f.tamanho,
      jaNoEquipamento: v.jaNoEquipamento,
    });
    if (problema) throw new ErroExecucao("FOTO_RECUSADA", 422, MENSAGEM_FOTO[problema]);
  });
  return prepararEnvioAutorizado(
    ctx,
    { finalidade: "FOTO", nome: null, mime: f.tipo, tamanho: f.tamanho, sha256: f.sha256 },
    deps.arquivos,
  );
}

/** Confirma o envio: `stored_file` do cliente da visita (AF-06) e `photo` do ADM (03 §2.8). */
export async function confirmarFotoDoAdm(
  ctx: RequestContext,
  entrada: unknown,
  deps: LancamentoDeps,
): Promise<{ id: string; arquivoId: string }> {
  const admId = exigirAdm(ctx);
  const arquivos = deps.arquivos;
  if (!arquivos) throw new Error("confirmarFotoDoAdm sem as dependências de arquivos");
  const p = confirmarFotoDoAdmSchema.safeParse(entrada);
  if (!p.success) throw invalido();
  const f = p.data;
  return deps.db.withTransaction(ctx, async (tx) => {
    const v = await visitaParaFoto(tx, f.visitaId, f.equipamentoId, admId);
    if (v.jaNoEquipamento >= FOTO.porEquipamento) {
      throw new ErroExecucao("FOTO_RECUSADA", 422, MENSAGEM_FOTO.LIMITE); // RN-185
    }
    let arquivo: { id: string };
    try {
      arquivo = await confirmarEnvioAutorizadoNaTransacao(
        tx,
        ctx,
        f.comprovante,
        "FOTO",
        v.clienteId,
        arquivos,
      );
    } catch (e) {
      if (e instanceof ErroArquivos) throw new ErroExecucao("FOTO_RECUSADA", 422, e.message);
      throw e;
    }
    const id = randomUUID();
    await repo.inserirFoto(tx, {
      id,
      visitaId: f.visitaId,
      equipamentoId: f.equipamentoId,
      ocorrenciaId: null,
      arquivoId: arquivo.id,
      capturadaEm: null,
      legenda: limpo(f.legenda),
      tecnicoId: admId,
    });
    return { id, arquivoId: arquivo.id };
  });
}

/**
 * TL-132 "Excluir foto": exclusão lógica (`photo` [L]); motivo opcional (UF-10). Na visita
 * `REGISTRADA`, a última foto de equipamento com atividade que exige foto não sai (RN-085, RN-185).
 */
export async function excluirFotoDoAdm(
  ctx: RequestContext,
  entrada: unknown,
  deps: { db: Database },
): Promise<void> {
  const admId = exigirAdm(ctx);
  const p = excluirFotoDoAdmSchema.safeParse(entrada);
  if (!p.success) throw invalido();
  const { fotoId, motivo } = p.data;
  await deps.db.withTransaction(comMotivo(ctx, motivo), async (tx) => {
    const f = await repo.fotoDoAdm(tx, fotoId);
    if (!f) throw naoEncontrada();
    if (f.estado === "CANCELADA") throw cancelada();
    if (
      f.estado === "REGISTRADA" &&
      (await repo.fotosDoEquipamento(tx, f.visitaId, f.equipamentoId)) <= 1 &&
      (await repo.equipamentoExigeFotoNaVisita(tx, f.visitaId, f.equipamentoId))
    ) {
      throw new ErroExecucao("FOTO_RECUSADA", 422, MENSAGEM_LANCAMENTO.FOTO_OBRIGATORIA);
    }
    await repo.excluirFoto(tx, fotoId, admId, limpo(motivo) ?? MENSAGEM_LANCAMENTO.MOTIVO_FOTO);
  });
}
