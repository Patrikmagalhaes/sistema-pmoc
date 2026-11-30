/**
 * Módulo `relatorios` (RF-24 a RF-26). Na Etapa 5, só os grupos do painel de pendências (RN-110,
 * RN-111) e o rascunho criado ao registrar a visita (VR-1, Etapa 6); o relatório com IA, o envio e
 * a assinatura entram na Etapa 8 (doc 07).
 */
export { DIAS_AGUARDANDO_ASSINATURA, diasAguardando } from "./domain/painel";
export type { RegistradaSemRelatorio, RelatorioAguardando } from "./repo";
export {
  criarRascunhoNaTransacao,
  listarRegistradasSemRelatorio,
  listarRelatoriosAguardando,
  type RelatorioAguardandoNaTela,
  type RelatoriosDeps,
} from "./service";
