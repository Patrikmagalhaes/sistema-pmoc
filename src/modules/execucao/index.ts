/**
 * Módulo `execucao` (RF-20 a RF-23; FL-11): registro da manutenção pelo técnico no PWA,
 * sincronização (`/api/sync/v1`, 05 §6.4) e conflitos (02 §11.2). As regras usadas também no
 * aparelho (faltantes, fotos) ficam em `@/lib/execucao`.
 */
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
