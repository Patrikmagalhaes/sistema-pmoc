/**
 * Tela de destino de uma notificação (FL-19 passo 3: "navega para a tela do recurso", `entity_type` +
 * `entity_id`), pelas rotas do doc 04 §4.0. Sem destino (ex.: `JOB_FALHOU`), a notificação só é lida.
 * Recurso que deixou de existir para o usuário cai no 404 da E-19.1.
 */
export type Perfil = "ADM" | "TECNICO" | "CLIENTE";

export function destinoDaNotificacao(
  perfil: Perfil,
  entidade: string | null,
  id: string | null,
): string | null {
  if (!entidade || !id) return null;
  if (perfil === "ADM") {
    if (entidade === "visit") return `/adm/visitas/${id}`; // TL-131
    if (entidade === "pmoc") return `/adm/pmocs/${id}`; // TL-120
    if (entidade === "site") return "/adm"; // TL-100: grupo "Ocorrências pendentes" (FL-20)
    return null;
  }
  if (perfil === "TECNICO") {
    return entidade === "visit" ? `/tecnico/visitas/${id}` : null; // TL-201
  }
  if (entidade === "visit") return "/cliente/visitas"; // TL-301 (o portal não tem detalhe de visita)
  if (entidade === "pmoc") return `/cliente/pmocs/${id}`; // TL-303
  if (entidade === "visit_report") return `/cliente/relatorios/${id}`; // TL-305 (RN-104)
  return null;
}

/** Base da TL-010 de cada perfil (`/{área}/notificacoes`, doc 04 §4.0). */
export const AREA: Record<Perfil, string> = {
  ADM: "/adm",
  TECNICO: "/tecnico",
  CLIENTE: "/cliente",
};
