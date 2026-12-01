/**
 * Ações do técnico no aparelho (FL-11; PW-01): gravam primeiro no IndexedDB e põem a alteração na
 * fila, na mesma transação. A tela nunca espera a rede (OF-02); o envio é do motor (`sync/motor.ts`).
 */
import {
  type NaturezaDaAtividade,
  type ProblemaNoRascunho,
  problemaNoRascunho,
  type Resultado,
} from "@/lib/execucao";
import type { BancoLocal, RegistroNoAparelho, VisitaNoAparelho } from "./db";
import { enfileirar } from "./sync/fila";

export class ErroNoAparelho extends Error {
  constructor(
    readonly codigo:
      | "VISITA_FORA_DO_APARELHO"
      | "NAO_INICIADA"
      | "OBSERVACAO_VAZIA"
      | ProblemaNoRascunho,
  ) {
    super(codigo);
  }
}

/** Estado mostrado: "Iniciar" tocado no aparelho já conta como `EM_ANDAMENTO` (E-11.3; DFT-06). */
export function estadoNoAparelho(v: VisitaNoAparelho): VisitaNoAparelho["estado"] {
  return v.estado === "AGENDADA" && v.iniciadaNoAparelhoEm ? "EM_ANDAMENTO" : v.estado;
}

async function visitaDoAparelho(db: BancoLocal, visitaId: string): Promise<VisitaNoAparelho> {
  const v = await db.visits.get(visitaId);
  if (!v) throw new ErroNoAparelho("VISITA_FORA_DO_APARELHO");
  return v;
}

/** TL-201 "Iniciar visita" (RN-080): a hora do aparelho vai como `started_at` (E-11.3). */
export async function iniciarVisita(
  db: BancoLocal,
  visitaId: string,
  agora = new Date(),
): Promise<void> {
  await db.transaction("rw", db.visits, db.outbox, async () => {
    const v = await visitaDoAparelho(db, visitaId);
    if (estadoNoAparelho(v) !== "AGENDADA") return; // já iniciada: nada a fazer
    await db.visits.update(v.id, { iniciadaNoAparelhoEm: agora.toISOString() });
    await enfileirar(db, {
      visita: v,
      alvoId: v.id,
      baseRowVersion: v.rowVersion,
      operacao: { operacao: "visit.start", dados: {} },
      juntar: false,
      agora,
    });
  });
}

export interface DadosDoRegistro {
  resultado: Resultado | null;
  valorMedido: number | null;
  requerCorretiva: boolean;
  observacao: string | null;
}

/**
 * TL-203: marcação, valor, "requer corretiva" e observação de uma atividade (RF-21). Rascunho
 * (RN-084): o que falta para finalizar não impede gravar; só o que o banco nunca aceita (CHECKs de
 * `occurrence_record`) é recusado aqui.
 */
export async function salvarRegistro(
  db: BancoLocal,
  e: { visitaId: string; ocorrenciaId: string } & DadosDoRegistro,
  agora = new Date(),
): Promise<RegistroNoAparelho> {
  return db.transaction("rw", db.visits, db.records, db.outbox, async () => {
    const v = await visitaDoAparelho(db, e.visitaId);
    if (estadoNoAparelho(v) !== "EM_ANDAMENTO") throw new ErroNoAparelho("NAO_INICIADA");
    const atividade = v.atividades.find((a) => a.ocorrenciaId === e.ocorrenciaId);
    if (!atividade) throw new ErroNoAparelho("VISITA_FORA_DO_APARELHO");
    const dados: DadosDoRegistro = {
      resultado: e.resultado,
      valorMedido: e.valorMedido,
      requerCorretiva: e.requerCorretiva,
      observacao: e.observacao?.trim() ? e.observacao : null,
    };
    const problema = problemaNoRascunho(atividade.natureza as NaturezaDaAtividade, dados);
    if (problema) throw new ErroNoAparelho(problema);

    const atual = await db.records.where({ visitaId: v.id, ocorrenciaId: e.ocorrenciaId }).first();
    const registro: RegistroNoAparelho = {
      id: atual?.id ?? crypto.randomUUID(), // PW-04
      visitaId: v.id,
      ocorrenciaId: e.ocorrenciaId,
      equipamentoId: atividade.equipamentoId,
      ...dados,
      rowVersion: atual?.rowVersion ?? null,
    };
    await db.records.put(registro);
    await enfileirar(db, {
      visita: v,
      alvoId: registro.id,
      baseRowVersion: registro.rowVersion,
      operacao: {
        operacao: "occurrence_record.upsert",
        dados: { id: registro.id, ocorrenciaId: e.ocorrenciaId, ...dados },
      },
      juntar: true,
      agora,
    });
    return registro;
  });
}

/**
 * TL-203 "Observação geral do equipamento" (RF-21.5). Apagar o texto de uma observação que ainda
 * não foi ao servidor tira a linha e o envio; a já enviada não pode ficar vazia (03 §2.8).
 */
export async function salvarObservacao(
  db: BancoLocal,
  e: { visitaId: string; equipamentoId: string; observacao: string },
  agora = new Date(),
): Promise<void> {
  await db.transaction("rw", db.visits, db.notes, db.outbox, async () => {
    const v = await visitaDoAparelho(db, e.visitaId);
    if (estadoNoAparelho(v) !== "EM_ANDAMENTO") throw new ErroNoAparelho("NAO_INICIADA");
    if (!v.equipamentos.some((q) => q.id === e.equipamentoId)) {
      throw new ErroNoAparelho("VISITA_FORA_DO_APARELHO");
    }
    const atual = await db.notes.where({ visitaId: v.id, equipamentoId: e.equipamentoId }).first();
    const texto = e.observacao;
    if (texto.trim() === "") {
      if (!atual) return;
      const naFila = await db.outbox.where("alvoId").equals(atual.id).toArray();
      const nuncaEnviada =
        atual.rowVersion === null &&
        naFila.every((i) => i.estado === "PENDENTE" && i.tentativas === 0);
      if (!nuncaEnviada) throw new ErroNoAparelho("OBSERVACAO_VAZIA");
      await db.outbox.bulkDelete(naFila.map((i) => i.seq as number));
      await db.notes.delete(atual.id);
      return;
    }
    const id = atual?.id ?? crypto.randomUUID(); // PW-04
    await db.notes.put({
      id,
      visitaId: v.id,
      equipamentoId: e.equipamentoId,
      observacao: texto,
      rowVersion: atual?.rowVersion ?? null,
    });
    await enfileirar(db, {
      visita: v,
      alvoId: id,
      baseRowVersion: atual?.rowVersion ?? null,
      operacao: {
        operacao: "visit_equipment_note.upsert",
        dados: { id, equipamentoId: e.equipamentoId, observacao: texto },
      },
      juntar: true,
      agora,
    });
  });
}
