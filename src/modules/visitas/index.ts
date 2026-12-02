/**
 * Módulo `visitas` (RF-17, RF-18): agenda, remarcação, divisão. Na Etapa 4, o acompanhamento do
 * recálculo do cronograma depois da emissão (RN-065, RN-066, RN-102); na Etapa 5, a agenda do ADM
 * (FL-10; TL-130, TL-131).
 */
export {
  type AcoesDaVisita,
  type AvisosDeAgenda,
  acoesDaVisita,
  avisosDeAgenda,
  type CampoDeAgenda,
  dataBr,
  mesDeReferencia,
  noMesDeReferencia,
  visitaAtrasada,
} from "./domain/agenda";
export {
  type AcompanhamentoDasVisitas,
  acompanharRecalculo,
  type EstadoVisita,
  naoIniciada,
  type OcorrenciaQueEntra,
  type VisitaDoPmoc,
} from "./domain/recalculo";
export type {
  AbaDoPortal,
  EventoDoHistorico,
  ItemDaVisita,
  LinhaDaAgenda,
  LocalParaAvulsa,
  OcorrenciaParaEscolher,
  VisitaDetalhada,
  VisitaDoPortal,
  VisitaIniciada,
} from "./repo";
export type {
  AgendarInput,
  CancelarVisitaInput,
  CriarVisitaAvulsaInput,
  DividirVisitaInput,
  IncluirPendenciasInput,
} from "./schemas";
export {
  agendarVisita,
  type CodigoErroVisitas,
  cancelarVisita,
  criarVisitaAvulsa,
  dividirVisita,
  ErroVisitas,
  type FiltrosBrutosDaAgenda,
  gravarAcompanhamentoNaTransacao,
  incluirPendencias,
  type LinhaDaAgendaNaTela,
  listarAgenda,
  listarAgendaDoMes,
  listarLocaisParaAvulsa,
  listarOcorrenciasParaAvulsa,
  listarPendenciasParaIncluir,
  listarTecnicosAtivos,
  obterVisita,
  type ResultadoAcompanhamento,
  type ResultadoAgenda,
  VISITAS_NO_CALENDARIO,
  VISITAS_POR_PAGINA,
  type VisitaNaTela,
  type VisitasDeps,
  visitaEmAndamentoDaAtividadeNaTransacao,
  visitasDoPortal,
  visitasIniciadasComOcorrenciasNaTransacao,
  visitasNaoIniciadasNaTransacao,
} from "./service";
