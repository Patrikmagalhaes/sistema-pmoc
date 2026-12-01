"use client";
import { RefreshCw } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { cn } from "@/lib/cn";

/** Distância (px) que dispara a atualização (implementação). */
const LIMITE = 64;

/**
 * "Puxar para atualizar" (TL-200; UI): no topo da página, arrastar para baixo e soltar chama
 * `aoAtualizar`. Só toque; sem efeito no meio da rolagem.
 */
export function PuxarParaAtualizar({
  aoAtualizar,
  children,
}: {
  aoAtualizar: () => Promise<void>;
  children: ReactNode;
}) {
  const inicio = useRef<number | null>(null);
  const [puxado, setPuxado] = useState(0);
  const [atualizando, setAtualizando] = useState(false);

  async function soltar() {
    const disparar = puxado >= LIMITE && !atualizando;
    inicio.current = null;
    setPuxado(0);
    if (!disparar) return;
    setAtualizando(true);
    try {
      await aoAtualizar();
    } finally {
      setAtualizando(false);
    }
  }

  const altura = atualizando ? 40 : puxado / 2;
  return (
    <div
      onTouchStart={(e) => {
        inicio.current = window.scrollY <= 0 ? (e.touches[0]?.clientY ?? null) : null;
      }}
      onTouchMove={(e) => {
        if (inicio.current === null) return;
        const d = (e.touches[0]?.clientY ?? inicio.current) - inicio.current;
        setPuxado(Math.max(0, Math.min(d, LIMITE * 1.5)));
      }}
      onTouchEnd={() => void soltar()}
      onTouchCancel={() => {
        inicio.current = null;
        setPuxado(0);
      }}
    >
      <div
        aria-live="polite"
        style={{ height: altura }}
        className="flex items-center justify-center gap-2 overflow-hidden text-small text-text-muted"
      >
        {(atualizando || puxado > 0) && (
          <>
            <RefreshCw
              size={16}
              aria-hidden="true"
              className={cn(atualizando && "animate-spin motion-reduce:animate-none")}
            />
            {atualizando
              ? "Atualizando…"
              : puxado >= LIMITE
                ? "Solte para atualizar"
                : "Puxe para atualizar"}
          </>
        )}
      </div>
      {children}
    </div>
  );
}
