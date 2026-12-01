"use client";
import { Bell } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { cn } from "@/lib/cn";

const INTERVALO_MS = 60_000; // DFT-14

/** "9+" acima de 9 (doc 08 §3.15). */
export const contador = (n: number) => (n > 9 ? "9+" : String(n));

/**
 * NotificationBell (doc 08 §3.15; FL-19 passo 2): sino com o contador de não lidas, que leva à TL-010
 * da área. Atualiza a cada 60 s, ao voltar para a aba e a cada troca de tela (DFT-14).
 */
export function Sino({ href, inicial }: { href: string; inicial: number }) {
  const n = useNaoLidas(inicial);
  return (
    <Link
      href={href}
      aria-label={n > 0 ? `Notificações, ${n} não lidas` : "Notificações"}
      className="relative inline-flex size-11 items-center justify-center rounded-md text-text-label no-underline hover:bg-surface-muted hover:no-underline"
    >
      <Bell size={20} aria-hidden="true" />
      {n > 0 && <ContadorDoSino n={n} />}
    </Link>
  );
}

/** Bolinha com o número de não lidas sobre o ícone. */
export function ContadorDoSino({ n }: { n: number }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "absolute top-1.5 right-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1",
        "bg-danger-solid text-caption font-semibold text-white tabular-nums",
      )}
    >
      {contador(n)}
    </span>
  );
}

/** Não lidas do usuário (DFT-14): a cada 60 s, ao voltar para a aba e a cada troca de tela. */
export function useNaoLidas(inicial: number): number {
  const [n, setN] = useState(inicial);
  const pathname = usePathname();

  const atualizar = useCallback(async () => {
    try {
      const r = await fetch("/api/notificacoes", { cache: "no-store" });
      if (r.ok) setN(((await r.json()) as { naoLidas: number }).naoLidas);
    } catch {
      // Sem conexão: mantém o último número.
    }
  }, []);

  // A cada troca de tela (ex.: depois de abrir uma notificação).
  // biome-ignore lint/correctness/useExhaustiveDependencies: o efeito roda de propósito a cada `pathname`.
  useEffect(() => {
    void atualizar();
  }, [pathname, atualizar]);

  useEffect(() => {
    const t = setInterval(() => void atualizar(), INTERVALO_MS);
    const aoVoltar = () => {
      if (document.visibilityState === "visible") void atualizar();
    };
    document.addEventListener("visibilitychange", aoVoltar);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [atualizar]);

  return n;
}
