import { CalendarDays, ClipboardCheck, FileSignature } from "lucide-react";
import Link from "next/link";
import { StatusBadge } from "@/components/status-badge";
import { buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ListCard } from "@/components/ui/list-card";
import { Page, PageHeader } from "@/components/ui/page-header";
import { formatarDataIso } from "@/lib/formato";
import { pmocsDoPortal } from "@/modules/pmoc";
import { relatoriosDoPortal } from "@/modules/relatorios";
import { visitasDoPortal } from "@/modules/visitas";
import { exigirArea } from "@/server/auth/sessao";
import { getDatabase } from "@/server/db";
import { comLocal, dataEHorario, localDaUrl, type SP } from "./comum";

export const metadata = { title: "Início – Sistema PMOC" };

/** Linhas dos blocos "Próximas visitas" e "Últimos relatórios" (04 TL-300). */
const BLOCO = 5;

/**
 * TL-300 – Início do cliente (RF-32.4; FL-16 passo 1; FL-17 passo 1). Template T-DASH (doc 08 §4.3):
 * documentos aguardando assinatura em destaque, próximas visitas e últimos relatórios. Cada bloco
 * tem o próprio vazio (04 TL-300).
 */
export default async function InicioPage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await exigirArea(["CLIENTE"]);
  const local = localDaUrl(await searchParams);
  const deps = { db: getDatabase() };
  const [pmocs, relatoriosAguardando, visitas, relatorios] = await Promise.all([
    pmocsDoPortal(s.ctx, { localId: local, soAguardando: true }, deps),
    relatoriosDoPortal(
      s.ctx,
      {
        localId: local,
        de: null,
        ate: null,
        estado: "AGUARDANDO_ASSINATURA",
        pagina: 1,
        porPagina: 50,
      },
      deps,
    ),
    visitasDoPortal(s.ctx, { aba: "PROXIMAS", localId: local, pagina: 1, porPagina: BLOCO }, deps),
    relatoriosDoPortal(
      s.ctx,
      { localId: local, de: null, ate: null, estado: null, pagina: 1, porPagina: BLOCO },
      deps,
    ),
  ]);

  const aguardando = [
    ...(pmocs ?? []).map((p) => ({
      chave: `p-${p.id}`,
      titulo: `PMOC – ${p.localNome}`,
      meta: `Versão ${p.versaoAtual} · vigência ${formatarDataIso(p.inicio)} a ${formatarDataIso(p.fim)}`,
      href: comLocal(`/cliente/pmocs/${p.id}`, local),
    })),
    ...(relatoriosAguardando?.linhas ?? []).map((r) => ({
      chave: `r-${r.id}`,
      titulo: `Relatório da visita – ${r.localNome}`,
      meta: `Visita de ${formatarDataIso(r.dataDaVisita)} · versão ${r.versao}`,
      href: comLocal(`/cliente/relatorios/${r.id}`, local),
    })),
  ];
  const primeiro = aguardando[0];

  return (
    <Page>
      <PageHeader
        titulo="Início"
        acoes={
          primeiro && (
            <Link href={primeiro.href} className={buttonClasses({ variant: "primary" })}>
              <FileSignature size={20} aria-hidden="true" />
              Assinar
            </Link>
          )
        }
      />

      <Card titulo="Aguardando sua assinatura">
        {aguardando.length === 0 ? (
          <EmptyState icone={FileSignature} titulo="Nada aguardando sua assinatura." />
        ) : (
          <ul className="flex flex-col gap-2">
            {aguardando.map((a) => (
              <li key={a.chave}>
                <ListCard
                  titulo={a.titulo}
                  metadados={a.meta}
                  estado={<StatusBadge tipo="relatorio" valor="AGUARDANDO_ASSINATURA" />}
                  href={a.href}
                />
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card
        titulo="Próximas visitas"
        acao={
          <Link href={comLocal("/cliente/visitas", local)} className="text-link">
            Ver todas
          </Link>
        }
      >
        {!visitas || visitas.linhas.length === 0 ? (
          <EmptyState icone={CalendarDays} titulo="Nenhuma visita agendada." />
        ) : (
          <ul className="flex flex-col gap-2">
            {visitas.linhas.map((v) => (
              <li key={v.id}>
                <ListCard
                  titulo={dataEHorario(v.data, v.horario)}
                  metadados={`${v.localNome} · ${v.tecnico ?? "Técnico a definir"}`}
                  estado={<StatusBadge tipo="visita" valor={v.estado} />}
                />
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card
        titulo="Últimos relatórios"
        acao={
          <Link href={comLocal("/cliente/relatorios", local)} className="text-link">
            Ver todos
          </Link>
        }
      >
        {!relatorios || relatorios.linhas.length === 0 ? (
          <EmptyState icone={ClipboardCheck} titulo="Nenhum relatório ainda." />
        ) : (
          <ul className="flex flex-col gap-2">
            {relatorios.linhas.map((r) => (
              <li key={r.id}>
                <ListCard
                  titulo={`Visita de ${formatarDataIso(r.dataDaVisita)}`}
                  metadados={r.localNome}
                  estado={<StatusBadge tipo="relatorio" valor={r.estado} />}
                  href={comLocal(`/cliente/relatorios/${r.id}`, local)}
                />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </Page>
  );
}
