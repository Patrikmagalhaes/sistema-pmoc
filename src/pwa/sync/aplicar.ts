/**
 * Aplica no aparelho a agenda recebida de `bootstrap`/`pull` (05 §6.4). Regras:
 * - visita recebida substitui a cópia local; "Iniciar" ainda não refletido no servidor é mantido;
 * - registro, observação ou foto com envio pendente no aparelho prevalece (o aparelho manda o dele);
 *   o resto passa a ser o do servidor (inclusive o que o escritório lançou, CF-02/CF-09);
 * - visita que saiu da janela (finalizada, reatribuída, cancelada, E-11.2) sai do aparelho só sem
 *   nada pendente (PW-08; OF-05). Conflitos já guardados pelo servidor saem junto.
 */
import type { AgendaDoAparelho } from "@/modules/execucao";
import { type BancoLocal, ESTADOS_PENDENTES, type FotoNoAparelho, gravarMeta } from "../db";

export interface ResultadoDaAplicacao {
  /** Ids da janela que o aparelho não tem: pedir o `bootstrap` (visita entrou sem mudar). */
  faltando: string[];
  removidas: string[];
}

export async function aplicarAgenda(
  db: BancoLocal,
  agenda: AgendaDoAparelho,
  agora: Date,
): Promise<ResultadoDaAplicacao> {
  const tabelas = [db.visits, db.records, db.notes, db.photos, db.photoFiles, db.receipts];
  return db.transaction("rw", [...tabelas, db.outbox, db.meta], async () => {
    const fila = await db.outbox.toArray();
    const pendentes = fila.filter((i) => ESTADOS_PENDENTES.includes(i.estado));
    const alvosPendentes = new Set(pendentes.map((i) => i.alvoId));
    const visitasPendentes = new Set(pendentes.map((i) => i.visitaId));
    const inicioPendente = new Set(
      pendentes.filter((i) => i.operacao === "visit.start").map((i) => i.visitaId),
    );

    for (const v of agenda.visitas) {
      const local = await db.visits.get(v.id);
      // "Iniciar" do aparelho vale até o servidor mostrar a visita iniciada ou recusar o início.
      const iniciada =
        v.estado === "AGENDADA" && inicioPendente.has(v.id)
          ? (local?.iniciadaNoAparelhoEm ?? null)
          : null;
      await db.visits.put({ ...v, baixadaEm: agora.toISOString(), iniciadaNoAparelhoEm: iniciada });

      // Registros: um por ocorrência; o do servidor entra onde o aparelho não tem envio pendente.
      const equipamentoDa = new Map(v.atividades.map((a) => [a.ocorrenciaId, a.equipamentoId]));
      const locais = await db.records.where("visitaId").equals(v.id).toArray();
      const doServidor = new Map(v.registros.map((r) => [r.ocorrenciaId, r]));
      for (const l of locais) {
        if (alvosPendentes.has(l.id)) continue;
        const s = doServidor.get(l.ocorrenciaId);
        if (!s || s.id !== l.id) await db.records.delete(l.id);
      }
      for (const r of v.registros) {
        const l = locais.find((x) => x.ocorrenciaId === r.ocorrenciaId);
        if (l && alvosPendentes.has(l.id)) continue;
        await db.records.put({
          id: r.id,
          visitaId: v.id,
          ocorrenciaId: r.ocorrenciaId,
          equipamentoId: equipamentoDa.get(r.ocorrenciaId) ?? "",
          resultado: r.resultado,
          valorMedido: r.valorMedido,
          requerCorretiva: r.requerCorretiva,
          observacao: r.observacao,
          rowVersion: r.rowVersion,
        });
      }

      // Observações: uma por equipamento, mesma regra.
      const notas = await db.notes.where("visitaId").equals(v.id).toArray();
      const notasDoServidor = new Map(v.observacoes.map((o) => [o.equipamentoId, o]));
      for (const l of notas) {
        if (alvosPendentes.has(l.id)) continue;
        const s = notasDoServidor.get(l.equipamentoId);
        if (!s || s.id !== l.id) await db.notes.delete(l.id);
      }
      for (const o of v.observacoes) {
        const l = notas.find((x) => x.equipamentoId === o.equipamentoId);
        if (l && alvosPendentes.has(l.id)) continue;
        await db.notes.put({ ...o, visitaId: v.id });
      }

      // Fotos: as do servidor entram como enviadas (sem miniatura); a enviada que sumiu do servidor
      // (excluída) sai; a ainda pendente fica.
      const fotos = await db.photos.where("visitaId").equals(v.id).toArray();
      const fotosDoServidor = new Map(v.fotos.map((f) => [f.id, f]));
      for (const f of fotos) {
        if (alvosPendentes.has(f.id) || f.envio === "PENDENTE") continue;
        if (!fotosDoServidor.has(f.id)) {
          await db.photos.delete(f.id);
          await db.photoFiles.delete(f.id);
        }
      }
      for (const s of v.fotos) {
        const l = fotos.find((f) => f.id === s.id);
        if (l && alvosPendentes.has(l.id)) continue;
        const foto: FotoNoAparelho = {
          id: s.id,
          visitaId: v.id,
          equipamentoId: s.equipamentoId,
          ocorrenciaId: s.ocorrenciaId,
          legenda: s.legenda,
          capturadaEm: l?.capturadaEm ?? null,
          envio: "ENVIADA",
          excluida: false,
          tipo: l?.tipo ?? null,
          bytes: l?.bytes ?? null,
          sha256: l?.sha256 ?? null,
          miniatura: l?.miniatura ?? null,
        };
        await db.photos.put(foto);
      }
    }

    // Visitas que saíram da janela (PW-08).
    const naJanela = new Set(agenda.ids);
    const removidas: string[] = [];
    for (const id of (await db.visits.toCollection().primaryKeys()) as string[]) {
      if (naJanela.has(id) || visitasPendentes.has(id)) continue;
      await removerVisita(db, id);
      removidas.push(id);
    }

    await gravarMeta(db, "cursor", agenda.cursor);
    if (agenda.termo) await gravarMeta(db, "termo", agenda.termo);
    const locais = new Set((await db.visits.toCollection().primaryKeys()) as string[]);
    return { faltando: agenda.ids.filter((id) => !locais.has(id)), removidas };
  });
}

/** Apaga a visita e tudo dela no aparelho. Só chamar sem nada pendente (PW-08). */
export async function removerVisita(db: BancoLocal, visitaId: string): Promise<void> {
  const fotos = (await db.photos.where("visitaId").equals(visitaId).primaryKeys()) as string[];
  await db.photoFiles.bulkDelete(fotos);
  await db.photos.bulkDelete(fotos);
  await db.records.where("visitaId").equals(visitaId).delete();
  await db.notes.where("visitaId").equals(visitaId).delete();
  await db.receipts.where("visitaId").equals(visitaId).delete();
  await db.outbox.where("visitaId").equals(visitaId).delete();
  await db.visits.delete(visitaId);
}
