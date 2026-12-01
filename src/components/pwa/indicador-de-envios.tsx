"use client";
import { CloudCheck, CloudOff, HardDrive, Loader2 } from "lucide-react";
import { contador } from "@/components/layout/sino";
import { cn } from "@/lib/cn";
import { useConsulta } from "@/pwa/contexto";
import { ESTADOS_PENDENTES } from "@/pwa/db";
import { type EstadoDeEnvio, estadoDeEnvio } from "@/pwa/envio";
import { LinkDoTecnico } from "@/pwa/navegacao";
import { caminho } from "@/pwa/rotas";

const ICONE: Record<EstadoDeEnvio, typeof CloudCheck> = {
  SALVO_NO_APARELHO: HardDrive,
  ENVIANDO: Loader2,
  ENVIADO: CloudCheck,
  NAO_ENVIADO: CloudOff,
};

const COR: Record<EstadoDeEnvio, string> = {
  SALVO_NO_APARELHO: "text-text-label",
  ENVIANDO: "text-info-text",
  ENVIADO: "text-success-text",
  NAO_ENVIADO: "text-warning-text",
};

/**
 * Estado de sincronização da barra de título (doc 08 §4.1.3; OF-06: contador global de pendências)
 * que abre Envios pendentes (TL-207).
 */
export function IndicadorDeEnvios() {
  const itens = useConsulta(
    (db) => db.outbox.filter((i) => ESTADOS_PENDENTES.includes(i.estado)).toArray(),
    [],
  );
  const pendentes = itens?.length ?? 0;
  const estado = estadoDeEnvio(itens ?? []);
  const Icone = ICONE[estado];
  return (
    <LinkDoTecnico
      href={caminho.envios()}
      aria-label={pendentes > 0 ? `Envios pendentes: ${pendentes}` : "Envios: tudo enviado"}
      className="relative inline-flex size-11 shrink-0 items-center justify-center rounded-md no-underline hover:bg-surface-muted hover:no-underline"
    >
      <Icone
        size={22}
        aria-hidden="true"
        className={cn(
          COR[estado],
          estado === "ENVIANDO" && "animate-spin motion-reduce:animate-none",
        )}
      />
      {pendentes > 0 && (
        <span
          aria-hidden="true"
          className="absolute top-1 right-0 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-warning-solid px-1 text-caption font-semibold text-white tabular-nums"
        >
          {contador(pendentes)}
        </span>
      )}
    </LinkDoTecnico>
  );
}
