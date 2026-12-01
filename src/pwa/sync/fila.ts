/**
 * Fila de envio do aparelho (outbox, 05 §6.3 e §6.4; OF-02, OF-03). Cada alteração entra com a sua
 * `idempotency_key` (PW-02), o `base_row_version`, a hora do aparelho e a agenda vista (CF-01).
 *
 * Juntar alterações (implementação): enquanto um item nunca foi enviado, uma nova alteração do mesmo
 * registro substitui os dados dele (com chave nova), em vez de criar outro item. Depois do primeiro
 * envio o corpo fica congelado: a mesma chave com corpo diferente é recusada (03 §2.11).
 */
import {
  type AgendaVista,
  type BancoLocal,
  ESTADOS_PENDENTES,
  type ItemDaFila,
  type OperacaoDaFila,
  type VisitaNoAparelho,
} from "../db";

export const agendaDaVisita = (v: VisitaNoAparelho): AgendaVista => ({
  tecnicoId: v.agenda.tecnicoId,
  data: v.agenda.data,
  horario: v.agenda.horario,
});

export interface NovaOperacao {
  visita: VisitaNoAparelho;
  alvoId: string;
  baseRowVersion: number | null;
  operacao: OperacaoDaFila;
  /** Substituir o item ainda não enviado do mesmo alvo e da mesma operação. */
  juntar: boolean;
  agora: Date;
}

/** Põe a operação na fila. Chamar dentro de uma transação que inclua `outbox`. */
export async function enfileirar(db: BancoLocal, n: NovaOperacao): Promise<void> {
  const comum = {
    chave: crypto.randomUUID(),
    visitaId: n.visita.id,
    alvoId: n.alvoId,
    baseRowVersion: n.baseRowVersion,
    agendaVista: agendaDaVisita(n.visita),
    horaAparelho: n.agora.toISOString(),
  };
  if (n.juntar) {
    const anterior = await db.outbox
      .where("alvoId")
      .equals(n.alvoId)
      .filter(
        (i) => i.operacao === n.operacao.operacao && i.estado === "PENDENTE" && i.tentativas === 0,
      )
      .last();
    if (anterior?.seq !== undefined) {
      await db.outbox.update(anterior.seq, { ...comum, ...n.operacao } as Partial<ItemDaFila>);
      return;
    }
  }
  await db.outbox.add({
    ...comum,
    ...n.operacao,
    estado: "PENDENTE",
    tentativas: 0,
    codigo: null,
    mensagem: null,
  } as ItemDaFila);
}

const pendente = (i: ItemDaFila) => ESTADOS_PENDENTES.includes(i.estado);

/** Itens ainda não recebidos pelo servidor (contador global, TL-207; `device.pending_operations`). */
export async function itensPendentes(db: BancoLocal): Promise<ItemDaFila[]> {
  return db.outbox.filter(pendente).toArray();
}

/** Resumo enviado no `push` (AF-03; decisão C3). */
export async function resumoDaFila(
  db: BancoLocal,
): Promise<{ pendentes: number; maisAntigaEm: string | null }> {
  const itens = await itensPendentes(db);
  let maisAntigaEm: string | null = null;
  for (const i of itens) {
    if (maisAntigaEm === null || i.horaAparelho < maisAntigaEm) maisAntigaEm = i.horaAparelho;
  }
  return { pendentes: itens.length, maisAntigaEm };
}

/** Visitas com algo ainda não recebido pelo servidor: não saem do aparelho (PW-08). */
export async function visitasComPendencia(db: BancoLocal): Promise<Set<string>> {
  return new Set((await itensPendentes(db)).map((i) => i.visitaId));
}

/**
 * Próximos itens a enviar, em ordem `seq` (05 §6.4). Uma visita com item em `ERRO` fica parada: os
 * itens seguintes dela não vão, para não serem aplicados fora de ordem; as outras continuam.
 */
export async function proximosParaEnviar(db: BancoLocal): Promise<ItemDaFila[]> {
  const todos = await db.outbox.orderBy("seq").toArray();
  const paradas = new Set(todos.filter((i) => i.estado === "ERRO").map((i) => i.visitaId));
  return todos.filter((i) => i.estado === "PENDENTE" && !paradas.has(i.visitaId));
}
