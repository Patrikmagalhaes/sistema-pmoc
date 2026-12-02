"use client";
import {
  CalendarDays,
  ClipboardCheck,
  Fan,
  FileText,
  Home,
  type LucideIcon,
  MapPin,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, Suspense } from "react";
import { Logo } from "@/components/brand/logo";
import { LinksLegais } from "@/components/textos-legais";
import { APP_NAME } from "@/lib/brand";
import { cn } from "@/lib/cn";
import { Sino } from "./sino";
import { UserMenu } from "./user-menu";

type Item = { href: string; rotulo: string; curto: string; icone: LucideIcon; exato?: boolean };

/** Menu do CLIENTE (doc 08 §4.2.2), na ordem do doc; `curto` = rótulo da barra inferior. */
const MENU: Item[] = [
  { href: "/cliente", rotulo: "Início", curto: "Início", icone: Home, exato: true },
  {
    href: "/cliente/visitas",
    rotulo: "Cronograma de visitas",
    curto: "Visitas",
    icone: CalendarDays,
  },
  { href: "/cliente/pmocs", rotulo: "PMOCs", curto: "PMOCs", icone: FileText },
  { href: "/cliente/relatorios", rotulo: "Relatórios", curto: "Relatórios", icone: ClipboardCheck },
  { href: "/cliente/equipamentos", rotulo: "Equipamentos", curto: "Equip.", icone: Fan },
];

const ativo = (pathname: string, i: Item) =>
  i.exato ? pathname === i.href : pathname === i.href || pathname.startsWith(`${i.href}/`);

/** Rota com o local do seletor (UL-02); "Todos os locais" tira o parâmetro. */
const comLocal = (href: string, local: string | null) =>
  local ? `${href}?local=${encodeURIComponent(local)}` : href;

/** Ao trocar de local num detalhe (TL-303, TL-305), volta para a lista daquela seção. */
function destinoAoTrocar(pathname: string): string {
  const m = /^\/cliente\/(pmocs|relatorios)\/[^/]+/.exec(pathname);
  return m ? `/cliente/${m[1]}` : pathname;
}

export interface LocalDoSeletor {
  id: string;
  codigo: string;
  nome: string;
}

type PorLocal = (local: string | null) => ReactNode;

/** Local do seletor lido da URL; só vale um local do próprio cliente. */
function ComLocal({ locais, children }: { locais: LocalDoSeletor[]; children: PorLocal }) {
  const v = useSearchParams().get("local");
  return children(locais.some((l) => l.id === v) ? v : null);
}

/**
 * Partes que dependem do local da URL, cada uma no próprio `Suspense` (o `useSearchParams` pede isso
 * no build). O conteúdo da página fica fora dele: assim o `notFound()` da página responde 404
 * (RN-162), em vez de 200 com a resposta já em andamento.
 */
function PeloLocal({ locais, children }: { locais: LocalDoSeletor[]; children: PorLocal }) {
  return (
    <Suspense fallback={children(null)}>
      <ComLocal locais={locais}>{children}</ComLocal>
    </Suspense>
  );
}

/**
 * Moldura da área do cliente (doc 08 §4.1.2, `content-portal`): ≥ md, topbar com logo, menu em linha,
 * seletor de local (04 §4.4; Q2), sino e menu do usuário; < md, topbar reduzida e barra inferior com
 * os 5 itens. O local escolhido fica na URL (`?local=`) e acompanha os itens do menu.
 */
export function PortalShell({
  cliente,
  locais,
  nome,
  perfil,
  naoLidas,
  canal = null,
  children,
}: {
  cliente: string;
  locais: LocalDoSeletor[];
  nome: string;
  perfil: string;
  naoLidas: number;
  /** LG-25: e-mail do canal do titular, quando configurado. */
  canal?: string | null;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();

  const menuEmLinha: PorLocal = (local) => (
    <nav aria-label="Menu principal" className="hidden md:block">
      <ul className="flex flex-wrap gap-1">
        {MENU.map((i) => {
          const atual = ativo(pathname, i);
          const Icone = i.icone;
          return (
            <li key={i.href}>
              <Link
                href={comLocal(i.href, local)}
                aria-current={atual ? "page" : undefined}
                className={cn(
                  "flex min-h-11 items-center gap-2 rounded-md px-3 text-body-strong no-underline hover:no-underline",
                  atual
                    ? "bg-action-subtle text-action"
                    : "text-text-label hover:bg-surface-muted hover:text-text",
                )}
              >
                <Icone size={18} aria-hidden="true" />
                {i.rotulo}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );

  const seletor: PorLocal = (local) =>
    locais.length > 1 && (
      <label className="flex items-center gap-2 text-small text-text-label">
        <MapPin size={16} aria-hidden="true" />
        <span className="sr-only md:not-sr-only">Local</span>
        <select
          aria-label="Local"
          value={local ?? ""}
          onChange={(e) => router.push(comLocal(destinoAoTrocar(pathname), e.target.value || null))}
          className="min-h-11 w-full rounded-md border border-border bg-surface px-3 text-body text-text md:w-64"
        >
          <option value="">Todos os locais</option>
          {locais.map((l) => (
            <option key={l.id} value={l.id}>
              {l.nome} ({l.codigo})
            </option>
          ))}
        </select>
      </label>
    );

  /** Barra inferior (< md): 5 itens com rótulo sempre visível (doc 08 §4.2.2). */
  const barraInferior: PorLocal = (local) => (
    <nav
      aria-label="Menu principal"
      className="fixed inset-x-0 bottom-0 z-nav border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <ul className="grid grid-cols-5">
        {MENU.map((i) => {
          const atual = ativo(pathname, i);
          const Icone = i.icone;
          return (
            <li key={i.href}>
              <Link
                href={comLocal(i.href, local)}
                aria-current={atual ? "page" : undefined}
                className={cn(
                  "flex min-h-16 flex-col items-center justify-center gap-1 text-caption no-underline hover:no-underline",
                  atual ? "text-action" : "text-text-muted",
                )}
              >
                <Icone size={22} aria-hidden="true" />
                {i.curto}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );

  return (
    <div className="flex min-h-dvh flex-col bg-page">
      <a
        href="#conteudo"
        className="sr-only z-toast rounded-md bg-surface px-4 py-2 text-link shadow-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Pular para o conteúdo
      </a>
      <header className="sticky top-0 z-nav border-b border-border bg-surface">
        <div className="mx-auto flex h-(--size-topbar) max-w-content-portal items-center justify-between gap-4 px-4">
          <div className="flex min-w-0 items-center gap-3">
            <PeloLocal locais={locais}>
              {(local) => (
                <Link
                  href={comLocal("/cliente", local)}
                  className="no-underline hover:no-underline"
                  aria-label={`${APP_NAME} – início`}
                >
                  <Logo />
                </Link>
              )}
            </PeloLocal>
            <span className="truncate text-body-strong text-text-muted" title={cliente}>
              {cliente}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Sino href="/cliente/notificacoes" inicial={naoLidas} />
            <UserMenu nome={nome} perfil={perfil} />
          </div>
        </div>
        <div className="mx-auto flex max-w-content-portal flex-col gap-2 px-4 pb-2 md:flex-row md:items-center md:justify-between">
          <PeloLocal locais={locais}>{menuEmLinha}</PeloLocal>
          <PeloLocal locais={locais}>{seletor}</PeloLocal>
        </div>
      </header>

      <main
        id="conteudo"
        tabIndex={-1}
        className="mx-auto w-full max-w-content-portal flex-1 px-4 py-6 outline-none"
      >
        {children}
      </main>

      {/* 06 LG-50 e LG-25: política, termo e canal do titular no rodapé do portal. */}
      <footer className="mx-auto w-full max-w-content-portal px-4 pb-24 text-caption md:pb-6">
        <LinksLegais canal={canal} />
      </footer>

      <PeloLocal locais={locais}>{barraInferior}</PeloLocal>
    </div>
  );
}
