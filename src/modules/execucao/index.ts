/**
 * Módulo `execucao` (RF-20 a RF-23; FL-11): registro da manutenção pelo técnico no PWA,
 * sincronização (`/api/sync/v1`, 05 §6.4) e conflitos (02 §11.2). As regras usadas também no
 * aparelho (faltantes, fotos) ficam em `@/lib/execucao`.
 */
export { janelaDeDatas, SINCRONIZACAO } from "./domain/janela";
export {
  MENSAGEM_DATA_DE_EXECUCAO,
  type ModoDoLancamento,
  modoDoLancamento,
  problemaNaDataDeExecucao,
} from "./domain/lancamento";
export {
  type AgendaDaVisita,
  type Decisao,
  type EntradaDoConflito,
  type MotivoAplicado,
  type MotivoDeRevisao,
  type MotivoNaoAplicado,
  type OperacaoDeSync,
  resolverConflito,
} from "./domain/resolveConflict";
export {
  type AtividadeDoLancamento,
  confirmarFotoDoAdm,
  excluirFotoDoAdm,
  finalizarLancamento,
  type LancamentoDaVisita,
  type LancamentoDeps,
  MENSAGEM_LANCAMENTO,
  obterLancamento,
  prepararFotoDoAdm,
  salvarLancamento,
} from "./lancamento";
export type {
  AparelhoComEnvioPendente,
  RevisaoAberta,
  VisitaDoAparelho,
  VisitaFinalizadaDoTecnico,
} from "./repo";
export {
  finalizarSchema,
  fotoSchema,
  LEGENDA_MAX,
  OPERACOES_POR_LOTE,
  type OperacaoRecebida,
  operacaoSchema,
  TEXTO_MAX,
} from "./schemas";
export {
  type AgendaDoAparelho,
  baixarAgenda,
  type Cabecalhos,
  type CodigoErroDaOperacao,
  type CodigoErroExecucao,
  confirmarFoto,
  ErroExecucao,
  type ExecucaoDeps,
  enviarOperacoes,
  FINALIZADAS_POR_PAGINA,
  type FinalizadasDoTecnico,
  finalizarVisita,
  listarAparelhosComEnvioPendente,
  listarFinalizadas,
  listarRevisoesDaSincronizacao,
  MENSAGEM_FALTANTES,
  MENSAGEM_SYNC,
  type PreparoDeFoto,
  prepararFoto,
  type ResultadoDaOperacao,
  type ResultadoDoEnvio,
  resolverRevisaoDaSincronizacao,
  type VisitaFinalizada,
} from "./service";
