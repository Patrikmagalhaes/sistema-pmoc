"use client";
import { CalendarPlus, CloudCheck, RefreshCw } from "lucide-react";
import { useState } from "react";
import { ActionBar } from "@/components/pwa/moldura";
import { StatusBadge, Tag } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Carregando, Skeleton } from "@/components/ui/skeleton";
import { dataBr } from "@/lib/agenda";
import { formatarDataHora } from "@/lib/formato";
import { useAppPronto, useConectado, useConsulta, useSincronizacao } from "@/pwa/contexto";
import { ESTADOS_PENDENTES, type ItemDaFila, lerMeta } from "@/pwa/db";
import { descreverItem, estadoDeEnvio, pendenteHaMuitoTempo, TIPO_DO_ITEM } from "@/pwa/envio";
import { AvisoDePendencia } from "./minhas-visitas";

const MENSAGEM_OFFLINE = "Sem conexão. Os dados estão salvos no aparelho.";

/**
 * TL-207 – Envios pendentes (OF-06, PW-03; decisão R2 1.1 b): o que ainda não chegou ao servidor,
 * "Sincronizar agora" e "Baixar mais 7 dias". Itens recusados ficam visíveis com a mensagem do
 * servidor; os guardados para o escritório (409), com "O escritório vai conferir este registro."
 */
export function Envios() {
  const app = useAppPronto();
  const conectado = useConectado();
  const sync = useSincronizacao();
  const [baixando, setBaixando] = useState(false);
  const dados = useConsulta(
    async (db) => ({
      fila: await db.outbox.orderBy("seq").toArray(),
      visitas: await db.visits.toArray(),
      ultima: await lerMeta<string>(db, "ultimaSincronizacao"),
    }),
    [],
  );

  if (!app || !dados) {
    return (
      <Carregando className="flex flex-col gap-3">
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-32 rounded-lg" />
      </Carregando>
    );
  }

  const visiveis = dados.fila.filter(
    (i) => ESTADOS_PENDENTES.includes(i.estado) || i.estado === "CONFLITO",
  );
  const porVisita = new Map<string, ItemDaFila[]>();
  for (const i of visiveis) porVisita.set(i.visitaId, [...(porVisita.get(i.visitaId) ?? []), i]);
  const ultima = dados.ultima ? formatarDataHora(new Date(dados.ultima)) : null;
  const pendentes = visiveis.filter((i) => ESTADOS_PENDENTES.includes(i.estado));

  return (
    <>
      <h1 className="sr-only">Envios pendentes</h1>
      <p className="text-small text-text-muted">
        {ultima ? `Última sincronização: ${ultima}` : "Ainda não sincronizado neste aparelho."}
      </p>
      {pendenteHaMuitoTempo(pendentes, new Date()) && <AvisoDePendencia />}

      {visiveis.length === 0 ? (
        <EmptyState
          icone={CloudCheck}
          titulo="Tudo enviado."
          descricao={ultima ? `Última sincronização: ${ultima}` : undefined}
        />
      ) : (
        <ul className="flex flex-col gap-4">
          {[...porVisita.entries()].map(([visitaId, itens]) => {
            const v = dados.visitas.find((x) => x.id === visitaId);
            return (
              <li key={visitaId} className="rounded-lg border border-border bg-surface shadow-1">
                <div className="border-b border-border-subtle px-4 py-3">
                  <h2 className="text-h4 text-text">{v ? v.local.nome : "Visita"}</h2>
                  {v && (
                    <p className="text-small text-text-muted">
                      {dataBr(v.agenda.data)} · Local {v.local.codigo}
                    </p>
                  )}
                </div>
                <ul className="divide-y divide-border-subtle">
                  {itens.map((i) => (
                    <ItemDeEnvio key={i.seq} item={i} descricao={descreverItem(i, v)} />
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex flex-col gap-1">
        <Button
          size="lg"
          icon={<CalendarPlus size={20} aria-hidden="true" />}
          disabled={!conectado}
          loading={baixando}
          onClick={async () => {
            setBaixando(true);
            try {
              await app.sincronizador.baixarMaisDias();
            } finally {
              setBaixando(false);
            }
          }}
        >
          Baixar mais 7 dias
        </Button>
      </div>

      <ActionBar>
        <Button
          variant="primary"
          size="lg"
          className="w-full"
          icon={<RefreshCw size={20} aria-hidden="true" />}
          disabled={!conectado}
          loading={sync.emAndamento}
          onClick={() => void app.sincronizador.sincronizar()}
        >
          Sincronizar agora
        </Button>
        {!conectado && <p className="text-small text-text-muted">{MENSAGEM_OFFLINE}</p>}
      </ActionBar>
    </>
  );
}

function ItemDeEnvio({ item, descricao }: { item: ItemDaFila; descricao: string | null }) {
  const conferir = item.estado === "CONFLITO";
  return (
    <li className="flex flex-col gap-2 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-body-strong text-text">{TIPO_DO_ITEM[item.operacao]}</p>
          {descricao && <p className="text-small text-text-muted">{descricao}</p>}
        </div>
        {!conferir && <StatusBadge tipo="envio" valor={estadoDeEnvio([item])} />}
      </div>
      {/* TL-206 "Pendente de envio": a etiqueta aparece também aqui. */}
      {item.operacao === "visit_receipt.create" && !conferir && (
        <Tag tom="warning" className="self-start">
          Comprovante não enviado
        </Tag>
      )}
      {(item.estado === "ERRO" || conferir || item.mensagem) && (
        <p className="text-small text-warning-text">
          {item.mensagem}
          {conferir && " O escritório vai conferir este registro."}
        </p>
      )}
    </li>
  );
}
