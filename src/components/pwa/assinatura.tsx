"use client";
import { Eraser } from "lucide-react";
import { type Ref, useEffect, useImperativeHandle, useRef } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

/** Resolução interna fixa: o traço não depende da tela e a imagem fica pequena (implementação). */
const LARGURA = 800;
const ALTURA = 320;
const TRACO = 6;

export interface ControleDaAssinatura {
  /** PNG da assinatura sobre fundo branco (`visit_receipt`, TL-206). */
  paraPng(): Promise<Blob>;
  limpar(): void;
}

/**
 * SignaturePad (doc 08 §3.12; TL-206): área de desenho com "Limpar", feita com Pointer Events (dedo,
 * caneta ou mouse) sobre `<canvas>`, sem biblioteca. `aoMudar(true)` depois do primeiro traço.
 */
export function Assinatura({
  ref,
  rotulo,
  aoMudar,
  erro = false,
}: {
  ref?: Ref<ControleDaAssinatura>;
  /** Nome acessível da área (ex.: "Assinatura do responsável"). */
  rotulo: string;
  aoMudar: (temTraco: boolean) => void;
  erro?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const desenhando = useRef<number | null>(null);
  const temTraco = useRef(false);
  const aoMudarRef = useRef(aoMudar);
  aoMudarRef.current = aoMudar;

  function contexto() {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return null;
    ctx.lineWidth = TRACO;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#111827";
    return ctx;
  }

  function limpar() {
    const ctx = contexto();
    if (!ctx) return;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, LARGURA, ALTURA);
    temTraco.current = false;
    aoMudarRef.current(false);
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: pinta o fundo branco uma vez, ao montar.
  useEffect(() => limpar(), []);

  useImperativeHandle(ref, () => ({
    limpar,
    paraPng: () =>
      new Promise<Blob>((ok, falha) => {
        const c = canvas.current;
        if (!c) return falha(new Error("Assinatura indisponível"));
        c.toBlob((b) => (b ? ok(b) : falha(new Error("toBlob devolveu vazio"))), "image/png");
      }),
  }));

  /** Posição do dedo na resolução interna do canvas. */
  function ponto(e: React.PointerEvent<HTMLCanvasElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * LARGURA,
      y: ((e.clientY - r.top) / r.height) * ALTURA,
    };
  }

  return (
    <div className="flex flex-col gap-2">
      <canvas
        ref={canvas}
        width={LARGURA}
        height={ALTURA}
        role="img"
        aria-label={rotulo}
        className={cn(
          "aspect-[5/2] w-full touch-none rounded-md border bg-white",
          erro ? "border-2 border-danger-solid" : "border-border-input",
        )}
        onPointerDown={(e) => {
          const ctx = contexto();
          if (!ctx || desenhando.current !== null) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          desenhando.current = e.pointerId;
          const p = ponto(e);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x + 0.1, p.y + 0.1); // um toque vira um ponto
          ctx.stroke();
        }}
        onPointerMove={(e) => {
          if (desenhando.current !== e.pointerId) return;
          const ctx = contexto();
          if (!ctx) return;
          const p = ponto(e);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
          if (!temTraco.current) {
            temTraco.current = true;
            aoMudarRef.current(true);
          }
        }}
        onPointerUp={(e) => {
          if (desenhando.current === e.pointerId) desenhando.current = null;
        }}
        onPointerCancel={(e) => {
          if (desenhando.current === e.pointerId) desenhando.current = null;
        }}
      />
      <Button
        variant="tertiary"
        size="lg"
        className="self-start"
        icon={<Eraser size={20} aria-hidden="true" />}
        onClick={limpar}
      >
        Limpar
      </Button>
    </div>
  );
}
