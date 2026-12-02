/**
 * Rotas do app do técnico (04 §4.0 catálogo; TL-200 a TL-207). Todas são servidas pela mesma página
 * (`/tecnico/[[...rota]]`), que troca de tela no navegador: assim o técnico navega sem rede entre
 * visitas e equipamentos (05 §6.3, service worker).
 */
export type Rota =
  | { tela: "TL-200"; aba: "proximas" | "finalizadas" }
  | { tela: "TL-201"; visitaId: string }
  | { tela: "TL-202"; visitaId: string }
  | { tela: "TL-203"; visitaId: string; equipamentoId: string }
  | { tela: "TL-204"; visitaId: string }
  | { tela: "TL-205"; visitaId: string }
  | { tela: "TL-206"; visitaId: string }
  | { tela: "TL-207" }
  | { tela: "NAO_ENCONTRADA" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function rotaDe(caminho: string, aba: string | null): Rota {
  const p = caminho.replace(/\/+$/, "").split("/").filter(Boolean);
  if (p[0] !== "tecnico") return { tela: "NAO_ENCONTRADA" };
  const [, a, b, c, d, e] = p;
  if (a === undefined) {
    return { tela: "TL-200", aba: aba === "finalizadas" ? "finalizadas" : "proximas" };
  }
  if (a === "envios" && b === undefined) return { tela: "TL-207" };
  if (a !== "visitas" || !b || !UUID.test(b)) return { tela: "NAO_ENCONTRADA" };
  if (c === undefined) return { tela: "TL-201", visitaId: b };
  if (d === undefined) {
    if (c === "execucao") return { tela: "TL-202", visitaId: b };
    if (c === "finalizar") return { tela: "TL-204", visitaId: b };
    if (c === "comprovante") return { tela: "TL-206", visitaId: b };
    if (c === "relatorio") return { tela: "TL-205", visitaId: b };
  }
  if (c === "equipamentos" && d && UUID.test(d) && e === undefined) {
    return { tela: "TL-203", visitaId: b, equipamentoId: d };
  }
  return { tela: "NAO_ENCONTRADA" };
}

export const caminho = {
  minhasVisitas: (aba?: "finalizadas") => (aba ? `/tecnico?aba=${aba}` : "/tecnico"),
  visita: (id: string) => `/tecnico/visitas/${id}`,
  execucao: (id: string) => `/tecnico/visitas/${id}/execucao`,
  /** `atividade`: TL-204 "Ir ao item faltante" leva à atividade e mostra o que falta (RN-085). */
  equipamento: (id: string, eq: string, atividade?: string) =>
    `/tecnico/visitas/${id}/equipamentos/${eq}${atividade ? `?atividade=${atividade}` : ""}`,
  finalizar: (id: string) => `/tecnico/visitas/${id}/finalizar`,
  comprovante: (id: string) => `/tecnico/visitas/${id}/comprovante`,
  relatorio: (id: string) => `/tecnico/visitas/${id}/relatorio`,
  envios: () => "/tecnico/envios",
  notificacoes: () => "/tecnico/notificacoes",
} as const;

/** Telas de 1º nível têm a barra inferior; as empilhadas, o botão voltar (doc 08 §4.1.3). */
export const telaDePrimeiroNivel = (caminhoAtual: string) =>
  caminhoAtual === "/tecnico" || caminhoAtual === "/tecnico/notificacoes";

/** Tela "acima" desta, para o botão voltar quando não há histórico do app. */
export function telaAcima(r: Rota): string {
  switch (r.tela) {
    case "TL-201":
      return caminho.minhasVisitas();
    case "TL-202":
      return caminho.visita(r.visitaId);
    case "TL-203":
    case "TL-204":
      return caminho.execucao(r.visitaId);
    case "TL-206":
      return caminho.finalizar(r.visitaId);
    case "TL-205":
      // Finalizada: o relatório sai da aba "Finalizadas" de TL-200 (04 §4.5).
      return caminho.minhasVisitas("finalizadas");
    default:
      return caminho.minhasVisitas();
  }
}
