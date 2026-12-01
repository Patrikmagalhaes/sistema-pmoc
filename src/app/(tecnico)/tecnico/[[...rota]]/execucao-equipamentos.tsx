"use client";
import { CheckCircle2 } from "lucide-react";
import { ActionBar, useTituloDaTela } from "@/components/pwa/moldura";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { ListCard } from "@/components/ui/list-card";
import { ProgressBar } from "@/components/ui/progress-bar";
import { ESTADOS_PENDENTES } from "@/pwa/db";
import { estadoDeEnvio } from "@/pwa/envio";
import { progresso, type SituacaoDoEquipamento } from "@/pwa/execucao";
import { aoClicarNoLink, navegar } from "@/pwa/navegacao";
import { caminho } from "@/pwa/rotas";
import {
  ExecucaoCarregando,
  useExecucao,
  VisitaForaDoAparelho,
  VisitaNaoIniciada,
} from "./execucao-comum";

const atividades = (feitas: number, total: number) =>
  progresso(feitas, total, "atividade", "atividades");

/**
 * TL-202 – Execução – equipamentos (FL-11 passo 4; doc 08 §7.3): progresso por equipamento e da
 * visita, com o estado de envio (PW-03). Tudo do aparelho: funciona sem conexão.
 */
export function ExecucaoEquipamentos({ visitaId }: { visitaId: string }) {
  const e = useExecucao(visitaId);
  useTituloDaTela(e.tipo === "PRONTA" ? e.dados.visita.local.nome : null);

  if (e.tipo === "CARREGANDO") return <ExecucaoCarregando />;
  if (e.tipo === "FORA_DO_APARELHO") return <VisitaForaDoAparelho />;
  const { dados, situacao, estado } = e;
  const v = dados.visita;
  const pendentes = dados.fila.filter((i) => ESTADOS_PENDENTES.includes(i.estado));

  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 className="text-h2 break-words text-text">{v.local.nome}</h1>
        <p className="text-small text-text-muted">Local {v.local.codigo}</p>
        <div className="flex flex-wrap gap-2">
          <StatusBadge tipo="visita" valor={estado} tamanho="lg" />
          {pendentes.length > 0 && (
            <StatusBadge tipo="envio" valor={estadoDeEnvio(pendentes)} tamanho="lg" />
          )}
        </div>
      </header>

      {estado !== "EM_ANDAMENTO" && <VisitaNaoIniciada visitaId={visitaId} />}

      <section aria-labelledby="equipamentos" className="flex flex-col gap-3">
        <h2 id="equipamentos" className="text-h3 text-text">
          Equipamentos ({v.equipamentos.length})
        </h2>
        <ul className="flex flex-col gap-3">
          {situacao.equipamentos.map((s) => (
            <li key={s.equipamento.id}>
              <CartaoDoEquipamento visitaId={visitaId} s={s} />
            </li>
          ))}
        </ul>
      </section>

      {estado === "EM_ANDAMENTO" && (
        <ActionBar>
          <p className="text-small text-text-muted" aria-live="polite">
            {progresso(
              situacao.equipamentosCompletos,
              situacao.equipamentos.length,
              "equipamento completo",
              "equipamentos completos",
            )}{" "}
            · {atividades(situacao.atividadesFeitas, situacao.atividadesTotal)}
          </p>
          <Button
            variant="primary"
            size="lg"
            className="w-full"
            onClick={() => navegar(caminho.finalizar(visitaId))}
          >
            Revisar e finalizar
          </Button>
        </ActionBar>
      )}
    </>
  );
}

function CartaoDoEquipamento({ visitaId, s }: { visitaId: string; s: SituacaoDoEquipamento }) {
  const href = caminho.equipamento(visitaId, s.equipamento.id);
  return (
    <ListCard
      href={href}
      aoClicar={aoClicarNoLink(href)}
      titulo={<span className="font-mono tabular-nums">{s.equipamento.tag}</span>}
      estado={
        s.completo ? (
          <span className="inline-flex items-center gap-1 text-small font-semibold text-success-text">
            <CheckCircle2 size={16} aria-hidden="true" />
            Completo
          </span>
        ) : undefined
      }
      metadados={
        <div className="flex flex-col gap-2">
          <span>{[s.equipamento.tipo, s.equipamento.ambiente].join(" · ")}</span>
          <span className="text-text">{atividades(s.feitas, s.total)}</span>
          <ProgressBar
            valor={s.feitas}
            total={s.total}
            rotulo={`Atividades feitas em ${s.equipamento.tag}`}
          />
        </div>
      }
      etiquetas={
        s.temNok || (s.envio && s.envio !== "ENVIADO") ? (
          <>
            {s.temNok && <StatusBadge tipo="ocorrencia" valor="NOK" />}
            {s.envio && s.envio !== "ENVIADO" && <StatusBadge tipo="envio" valor={s.envio} />}
          </>
        ) : undefined
      }
    />
  );
}
