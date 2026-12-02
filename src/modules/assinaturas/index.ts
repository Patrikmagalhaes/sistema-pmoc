/**
 * Módulo `assinaturas` (RF-14, RF-26; FL-17; 05 §2.3). Etapa 9: assinatura eletrônica simples do
 * cliente, com evidências e PDF final (RN-122 a RN-125, RN-133; ADR-08). O comprovante de visita
 * (05 §6.9) ficou no módulo `execucao` (Etapa 6).
 */
export type { TipoDeDocumento } from "./repo";
export { type AssinarDocumentoInput, assinarDocumentoSchema } from "./schemas";
export {
  type AssinaturasDeps,
  aceiteParaAssinar,
  assinarDocumento,
  type CodigoErroAssinatura,
  type DadosDaRequisicao,
  ErroAssinatura,
  FUSO_DA_ASSINATURA,
  MENSAGEM_ASSINATURA,
  USER_AGENT_MAX,
} from "./service";
