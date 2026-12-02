/**
 * Módulo `relatorios` (RF-24 a RF-26, RF-29). Etapa 5: os grupos do painel de pendências (RN-110,
 * RN-111); Etapa 6: o rascunho criado ao registrar a visita (VR-1); Etapa 8: geração do texto pela
 * IA, revisão, prévia, envio para assinatura, retirada, observação e nova versão (FL-12, FL-14;
 * TL-133, TL-205). A assinatura do cliente entra na Etapa 9.
 */
export {
  type AtividadeDoRelatorio,
  type DadosDoRelatorioV1,
  type EntradaDaIa,
  type EquipamentoDoRelatorio,
  entradaDaIa,
  exigeCorretiva,
  montarTexto,
  type SaidaDaIa,
  SECOES,
  SEM_CONTATO,
  SEM_CORRETIVA,
  semContato,
} from "./domain/dados";
export {
  type AcoesDoRelatorio,
  acoesDoRelatorio,
  type Canal,
  type EstadoDaVersao,
} from "./domain/estado";
export {
  ESFORCO,
  LIMITE_POR_DIA,
  LIMITE_POR_VERSAO,
  MAX_TOKENS,
  MENSAGEM_IA,
  MODELO,
  PROMPT,
  saidaDaIaSchema,
  TEMPO_MAXIMO_MS,
  VERSAO_DO_PROMPT,
} from "./domain/ia";
export { DIAS_AGUARDANDO_ASSINATURA, diasAguardando } from "./domain/painel";
export {
  type CodigoErroRelatorio,
  criarNovaVersaoDoRelatorio,
  ErroRelatorio,
  enviarRelatorio,
  type GeradorDeTexto,
  gerarTextoComIa,
  MENSAGEM_RELATORIO,
  obterRelatorio,
  pdfDoRelatorio,
  previsualizarPdf,
  type RelatorioDeps,
  type RelatorioNaTela,
  type RelatorioVerificado,
  type ResultadoDaGeracao,
  type ResultadoDaIa,
  registrarObservacaoDoRelatorio,
  relatorioPorCodigoNaTransacao,
  retirarDeAssinatura,
  salvarTexto,
} from "./relatorio";
export type {
  ObservacaoDeAcompanhamento,
  RegistradaSemRelatorio,
  RelatorioAguardando,
  VersaoAtual,
  VersaoDaLista,
} from "./repo";
export {
  criarRascunhoNaTransacao,
  listarRegistradasSemRelatorio,
  listarRelatoriosAguardando,
  type RelatorioAguardandoNaTela,
  type RelatoriosDeps,
} from "./service";
