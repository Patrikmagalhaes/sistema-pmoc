/**
 * Leitura da execução no aparelho para TL-202 e TL-203 (FL-11 passos 4 a 8): por equipamento, o que
 * cada atividade ainda precisa (RN-085), o progresso "{feitas} de {total}" (doc 08 FE-H1.6) e o
 * estado de envio (PW-03, FE-H1.5). Regras puras, sem banco nem rede.
 */
import { mesDeReferencia } from "@/lib/agenda";
import { aRegistrar, type Faltante, faltantesDoRegistro } from "@/lib/execucao";
import type {
  BancoLocal,
  FotoNoAparelho,
  ItemDaFila,
  ObservacaoNoAparelho,
  RegistroNoAparelho,
  VisitaNoAparelho,
} from "./db";
import { type EstadoDeEnvio, estadoDeEnvio } from "./envio";

type Atividade = VisitaNoAparelho["atividades"][number];
type Equipamento = VisitaNoAparelho["equipamentos"][number];

/** O que está no aparelho para uma visita. */
export interface DadosDaExecucao {
  visita: VisitaNoAparelho;
  registros: readonly RegistroNoAparelho[];
  observacoes: readonly ObservacaoNoAparelho[];
  /** Inclui as excluídas ainda não confirmadas (contam no envio, não na tela). */
  fotos: readonly FotoNoAparelho[];
  fila: readonly ItemDaFila[];
}

export interface SituacaoDaAtividade {
  atividade: Atividade;
  registro: RegistroNoAparelho | null;
  /**
   * Ocorrência que o técnico registra (`PREVISTA`/`PENDENTE`). As já resolvidas pelo escritório
   * (CF-09) e as que saíram do plano (CF-06) aparecem só para leitura e não contam no progresso.
   */
  aRegistrar: boolean;
  faltantes: Faltante[];
  /** RN-064: "Pendente de {mês}" quando a ocorrência é de outro mês. */
  pendenteDe: string | null;
  /** `null` = nada registrado no aparelho. */
  envio: EstadoDeEnvio | null;
}

export interface SituacaoDaFoto {
  foto: FotoNoAparelho;
  envio: EstadoDeEnvio;
}

export interface SituacaoDoEquipamento {
  equipamento: Equipamento;
  atividades: SituacaoDaAtividade[];
  /** Fotos ativas (sem as excluídas), na ordem em que entraram. */
  fotos: SituacaoDaFoto[];
  observacao: ObservacaoNoAparelho | null;
  /** Atividades a registrar sem nada faltando / atividades a registrar. */
  feitas: number;
  total: number;
  completo: boolean;
  temNok: boolean;
  /** `null` = nada deste equipamento no aparelho. */
  envio: EstadoDeEnvio | null;
}

export interface SituacaoDaExecucao {
  equipamentos: SituacaoDoEquipamento[];
  atividadesFeitas: number;
  atividadesTotal: number;
  equipamentosCompletos: number;
}

function porAlvo(fila: readonly ItemDaFila[]): Map<string, ItemDaFila[]> {
  const m = new Map<string, ItemDaFila[]>();
  for (const i of fila) {
    const l = m.get(i.alvoId) ?? [];
    l.push(i);
    m.set(i.alvoId, l);
  }
  return m;
}

export function situacaoDaExecucao(d: DadosDaExecucao): SituacaoDaExecucao {
  const v = d.visita;
  const fila = porAlvo(d.fila);
  const itensDe = (id: string) => fila.get(id) ?? [];
  const registroDa = new Map(d.registros.map((r) => [r.ocorrenciaId, r]));

  const equipamentos = v.equipamentos.map((equipamento): SituacaoDoEquipamento => {
    const todasAsFotos = d.fotos.filter((f) => f.equipamentoId === equipamento.id);
    const ativas = todasAsFotos.filter((f) => !f.excluida);
    const observacao = d.observacoes.find((o) => o.equipamentoId === equipamento.id) ?? null;

    const atividades = v.atividades
      .filter((a) => a.equipamentoId === equipamento.id)
      .map((atividade): SituacaoDaAtividade => {
        const registro = registroDa.get(atividade.ocorrenciaId) ?? null;
        const registra = aRegistrar(atividade.estado);
        return {
          atividade,
          registro,
          aRegistrar: registra,
          faltantes: registra ? faltantesDoRegistro(atividade, registro, ativas.length) : [],
          pendenteDe:
            atividade.mesReferencia.slice(0, 7) !== v.mesReferencia.slice(0, 7)
              ? mesDeReferencia(atividade.mesReferencia)
              : null,
          envio: registro ? estadoDeEnvio(itensDe(registro.id)) : null,
        };
      });

    const aFazer = atividades.filter((a) => a.aRegistrar);
    const feitas = aFazer.filter((a) => a.faltantes.length === 0).length;
    const alvos = [
      ...atividades.flatMap((a) => (a.registro ? [a.registro.id] : [])),
      ...(observacao ? [observacao.id] : []),
      ...todasAsFotos.map((f) => f.id),
    ];
    return {
      equipamento,
      atividades,
      fotos: ativas.map((foto) => ({ foto, envio: estadoDeEnvio(itensDe(foto.id)) })),
      observacao,
      feitas,
      total: aFazer.length,
      completo: feitas === aFazer.length,
      temNok: atividades.some((a) => a.registro?.resultado === "NOK"),
      envio: alvos.length > 0 ? estadoDeEnvio(alvos.flatMap(itensDe)) : null,
    };
  });

  return {
    equipamentos,
    atividadesFeitas: equipamentos.reduce((s, e) => s + e.feitas, 0),
    atividadesTotal: equipamentos.reduce((s, e) => s + e.total, 0),
    equipamentosCompletos: equipamentos.filter((e) => e.completo).length,
  };
}

/** Lê do banco local o que `situacaoDaExecucao` precisa. */
export async function dadosDaExecucao(
  db: BancoLocal,
  visitaId: string,
): Promise<DadosDaExecucao | null> {
  const visita = await db.visits.get(visitaId);
  if (!visita) return null;
  const [registros, observacoes, fotos, fila] = await Promise.all([
    db.records.where("visitaId").equals(visitaId).toArray(),
    db.notes.where("visitaId").equals(visitaId).toArray(),
    db.photos.where("visitaId").equals(visitaId).toArray(),
    db.outbox.where("visitaId").equals(visitaId).toArray(),
  ]);
  return { visita, registros, observacoes, fotos, fila };
}

/** "3 de 14 atividades" / "1 de 1 atividade". */
export const progresso = (feitas: number, total: number, singular: string, plural: string) =>
  `${feitas} de ${total} ${total === 1 ? singular : plural}`;
