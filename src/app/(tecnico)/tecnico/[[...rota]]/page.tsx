import { AppDoTecnico } from "./app-do-tecnico";

export const runtime = "nodejs";

export const metadata = { title: "Visitas – Sistema PMOC" };

/**
 * Página única do app do técnico (TL-200 a TL-207; rotas do doc 04 §4.0): o layout confere o perfil
 * e monta o banco local; as telas trocam no navegador (`AppDoTecnico`). O service worker guarda esta
 * página para abrir sem rede (05 §6.3).
 */
export default function Page() {
  return <AppDoTecnico />;
}
