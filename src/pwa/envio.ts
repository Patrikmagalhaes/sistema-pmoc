/**
 * Estado de envio mostrado ao técnico (PW-03; OF-06; doc 08 §2.3 "Sincronização do PWA") e as
 * linhas de TL-207 (Envios pendentes).
 */

import { ESTADOS_PENDENTES, type ItemDaFila, type VisitaNoAparelho } from "./db";
import { CONFIG_SYNC } from "./sync/config";

export type EstadoDeEnvio = "SALVO_NO_APARELHO" | "ENVIANDO" | "ENVIADO" | "NAO_ENVIADO";

/** Estado de um conjunto de itens da fila (visita, equipamento, atividade ou foto). */
export function estadoDeEnvio(itens: readonly ItemDaFila[]): EstadoDeEnvio {
  const pendentes = itens.filter((i) => ESTADOS_PENDENTES.includes(i.estado));
  if (pendentes.length === 0) return "ENVIADO";
  if (pendentes.some((i) => i.estado === "ENVIANDO")) return "ENVIANDO";
  if (pendentes.some((i) => i.estado === "ERRO" || i.tentativas > 0)) return "NAO_ENVIADO";
  return "SALVO_NO_APARELHO";
}

/** TL-207: tipo do item ("início, registro, observação, foto, comprovante"). */
export const TIPO_DO_ITEM: Record<ItemDaFila["operacao"], string> = {
  "visit.start": "Início",
  "occurrence_record.upsert": "Registro",
  "visit_equipment_note.upsert": "Observação",
  "photo.create": "Foto",
  "photo.delete": "Foto excluída",
  "visit_receipt.create": "Comprovante",
};

/** TL-207: do que é o item (atividade e TAG, ou TAG do equipamento), com os dados guardados. */
export function descreverItem(i: ItemDaFila, v: VisitaNoAparelho | undefined): string | null {
  if (!v) return null;
  const tag = (equipamentoId: string) => v.equipamentos.find((e) => e.id === equipamentoId)?.tag;
  switch (i.operacao) {
    case "occurrence_record.upsert": {
      const a = v.atividades.find((x) => x.ocorrenciaId === i.dados.ocorrenciaId);
      if (!a) return null;
      return [a.titulo, tag(a.equipamentoId)].filter(Boolean).join(" – ");
    }
    case "visit_equipment_note.upsert":
    case "photo.create":
      return tag(i.dados.equipamentoId) ?? null;
    default:
      return null;
  }
}

/** Decisão C3 [A VALIDAR]: aviso quando o item mais antigo da fila passa de 24 h. */
export function pendenteHaMuitoTempo(itens: readonly ItemDaFila[], agora: Date): boolean {
  const limite = agora.getTime() - CONFIG_SYNC.avisoPendenteHoras * 3_600_000;
  return itens.some(
    (i) => ESTADOS_PENDENTES.includes(i.estado) && new Date(i.horaAparelho).getTime() < limite,
  );
}
