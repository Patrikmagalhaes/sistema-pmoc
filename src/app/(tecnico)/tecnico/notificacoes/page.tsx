import { exigirArea } from "@/server/auth/sessao";
import { TelaDeNotificacoes } from "../../../notificacoes/tela";

export const metadata = { title: "Notificações – Sistema PMOC" };

/** TL-010 – Notificações do TECNICO (RF-19; FL-19). */
export default async function NotificacoesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await exigirArea(["TECNICO"]);
  return <TelaDeNotificacoes ctx={s.ctx} base="/tecnico/notificacoes" sp={await searchParams} />;
}
