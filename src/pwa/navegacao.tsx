"use client";
/**
 * Navegação entre as telas do app do técnico sem ir ao servidor (`history.pushState`, integrado ao
 * roteador do Next: `usePathname` e `useSearchParams` acompanham). Funciona sem rede, porque todas as
 * telas são a mesma página (`/tecnico/[[...rota]]`).
 */
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { AnchorHTMLAttributes, MouseEvent } from "react";
import { type Rota, rotaDe } from "./rotas";

/** Houve navegação dentro do app nesta página: o "voltar" pode usar o histórico. */
let navegouNoApp = false;

export function navegar(href: string, o: { substituir?: boolean } = {}): void {
  if (o.substituir) {
    window.history.replaceState(null, "", href);
  } else {
    window.history.pushState(null, "", href);
    navegouNoApp = true;
  }
  window.scrollTo(0, 0);
}

/** Botão `‹` (doc 08 §4.1.3): volta no histórico do app ou, sem ele, vai para a tela acima. */
export function voltar(telaAcima: string): void {
  if (navegouNoApp) window.history.back();
  else navegar(telaAcima, { substituir: true });
}

/** Clique normal navega no app; com Ctrl/Cmd/Shift ou botão do meio, o navegador decide. */
export function aoClicarNoLink(href: string) {
  return (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }
    e.preventDefault();
    navegar(href);
  };
}

export function LinkDoApp({
  href,
  onClick,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return (
    <a
      href={href}
      onClick={(e) => {
        onClick?.(e);
        aoClicarNoLink(href)(e);
      }}
      {...props}
    />
  );
}

/** Telas servidas pela página do app (todas de `/tecnico`, menos as notificações, TL-010). */
export const naPaginaDoApp = (caminho: string) =>
  (caminho === "/tecnico" || caminho.startsWith("/tecnico/")) &&
  !caminho.startsWith("/tecnico/notificacoes");

/**
 * Link entre telas do técnico: dentro do app troca no navegador; de ou para as notificações
 * (página do servidor, TL-010), navegação do Next.
 */
export function LinkDoTecnico({
  href,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const atual = usePathname();
  if (naPaginaDoApp(atual) && naPaginaDoApp(href.split("?")[0] ?? href)) {
    return <LinkDoApp href={href} {...props} />;
  }
  return <Link href={href} prefetch={false} {...props} />;
}

/** Tela atual pela URL. */
export function useRota(): Rota {
  const caminho = usePathname();
  const busca = useSearchParams();
  return rotaDe(caminho, busca.get("aba"));
}
