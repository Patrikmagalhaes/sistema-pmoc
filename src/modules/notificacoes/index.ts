/**
 * Módulo `notificacoes` (RF-19; FL-19; TL-010; Etapa 5): leitura, contador e marcação das
 * notificações do próprio usuário. Os eventos que as criam ficam nos módulos de cada regra
 * (RN-101 a RN-106; `JOB_FALHOU`, 06 OBS-36).
 */
export { AREA, destinoDaNotificacao, type Perfil } from "./domain/destino";
export type { Notificacao } from "./repo";
export {
  abrirNotificacao,
  contarNaoLidas,
  ErroNotificacoes,
  listarNotificacoes,
  marcarTodasComoLidas,
  NOTIFICACOES_POR_PAGINA,
  type NotificacoesDeps,
} from "./service";
