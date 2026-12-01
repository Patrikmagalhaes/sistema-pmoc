/**
 * Ações do técnico no aparelho (FL-11; PW-01): gravam primeiro no IndexedDB e põem a alteração na
 * fila, na mesma transação. A tela nunca espera a rede (OF-02); o envio é do motor (`sync/motor.ts`).
 */
import { type ConteudoDoComprovante, NOME_DO_RESPONSAVEL } from "@/lib/comprovante";
import {
  aRegistrar,
  FOTO,
  faltantesDaVisita,
  LEGENDA_MAX,
  type NaturezaDaAtividade,
  type ProblemaNaFoto,
  type ProblemaNoRascunho,
  problemaNaFoto,
  problemaNoRascunho,
  type Resultado,
} from "@/lib/execucao";
import type {
  BancoLocal,
  ComprovanteNoAparelho,
  FotoNoAparelho,
  RegistroNoAparelho,
  VisitaNoAparelho,
} from "./db";
import { enfileirar } from "./sync/fila";

export class ErroNoAparelho extends Error {
  constructor(
    readonly codigo:
      | "VISITA_FORA_DO_APARELHO"
      | "NAO_INICIADA"
      | "OBSERVACAO_VAZIA"
      /** TL-206: nome fora de 3 a 120 caracteres ou conteúdo de outra visita. */
      | "COMPROVANTE_INCOMPLETO"
      /** TL-206 só com zero faltantes (TL-204). */
      | "FALTAM_ITENS"
      | "COMPROVANTE_ENVIADO"
      | "COMPROVANTE_EM_ENVIO"
      | ProblemaNoRascunho
      | ProblemaNaFoto,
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

/** Fotos ativas do equipamento na visita (limite de 10, E-11.11; RN-185). */
export async function fotosAtivasDoEquipamento(
  db: BancoLocal,
  visitaId: string,
  equipamentoId: string,
): Promise<FotoNoAparelho[]> {
  return db.photos
    .where({ visitaId, equipamentoId })
    .filter((f) => !f.excluida)
    .toArray();
}

export interface NovaFoto {
  visitaId: string;
  equipamentoId: string;
  /** Vínculo opcional à atividade (TL-203; `photo.occurrence_id`). */
  ocorrenciaId: string | null;
  legenda: string | null;
  /** Hora da captura no aparelho (PW-05; 06 INT-20). */
  capturadaEm: string;
  /** JPEG já comprimido (`prepararFoto`). */
  arquivo: Blob;
  miniatura: Blob;
  sha256: string;
}

/**
 * TL-203 "Câmera"/"Galeria" (RF-21.5; RN-185): metadados, miniatura, arquivo e `photo.create` na
 * fila, numa transação. O envio é do motor (`photos/upload-url` + PUT + `photos/confirm`).
 */
export async function adicionarFoto(
  db: BancoLocal,
  f: NovaFoto,
  agora = new Date(),
): Promise<FotoNoAparelho> {
  return db.transaction("rw", [db.visits, db.photos, db.photoFiles, db.outbox], async () => {
    const v = await visitaDoAparelho(db, f.visitaId);
    if (estadoNoAparelho(v) !== "EM_ANDAMENTO") throw new ErroNoAparelho("NAO_INICIADA");
    if (!v.equipamentos.some((e) => e.id === f.equipamentoId)) {
      throw new ErroNoAparelho("VISITA_FORA_DO_APARELHO");
    }
    const atividade = f.ocorrenciaId
      ? v.atividades.find((a) => a.ocorrenciaId === f.ocorrenciaId)
      : null;
    if (f.ocorrenciaId && atividade?.equipamentoId !== f.equipamentoId) {
      throw new ErroNoAparelho("VISITA_FORA_DO_APARELHO");
    }
    const ja = (await fotosAtivasDoEquipamento(db, v.id, f.equipamentoId)).length;
    const problema = problemaNaFoto({
      tipo: f.arquivo.type,
      bytes: f.arquivo.size,
      jaNoEquipamento: ja,
    });
    if (problema) throw new ErroNoAparelho(problema);

    const legenda = f.legenda?.trim() ? f.legenda.trim().slice(0, LEGENDA_MAX) : null;
    const foto: FotoNoAparelho = {
      id: crypto.randomUUID(), // PW-04
      visitaId: v.id,
      equipamentoId: f.equipamentoId,
      ocorrenciaId: f.ocorrenciaId,
      legenda,
      capturadaEm: f.capturadaEm,
      envio: "PENDENTE",
      excluida: false,
      tipo: f.arquivo.type,
      bytes: f.arquivo.size,
      sha256: f.sha256,
      miniatura: f.miniatura,
    };
    await db.photos.add(foto);
    await db.photoFiles.add({ id: foto.id, blob: f.arquivo });
    await enfileirar(db, {
      visita: v,
      alvoId: foto.id,
      baseRowVersion: null,
      operacao: {
        operacao: "photo.create",
        dados: {
          id: foto.id,
          equipamentoId: f.equipamentoId,
          ocorrenciaId: f.ocorrenciaId,
          legenda,
          capturadaEm: f.capturadaEm,
        },
      },
      juntar: false,
      agora,
    });
    return foto;
  });
}

/**
 * TL-203 "Excluir foto" (`photo` `[L]`). Foto que nunca chegou ao servidor (envio ainda não tentado
 * ou recusado de vez) sai do aparelho com o envio; as demais ficam marcadas como excluídas e
 * `photo.delete` entra na fila depois do `photo.create`, que vai primeiro (ordem `seq`).
 */
export async function excluirFoto(
  db: BancoLocal,
  e: { visitaId: string; fotoId: string },
  agora = new Date(),
): Promise<void> {
  await db.transaction("rw", [db.visits, db.photos, db.photoFiles, db.outbox], async () => {
    const v = await visitaDoAparelho(db, e.visitaId);
    if (estadoNoAparelho(v) !== "EM_ANDAMENTO") throw new ErroNoAparelho("NAO_INICIADA");
    const foto = await db.photos.get(e.fotoId);
    if (!foto || foto.visitaId !== v.id) throw new ErroNoAparelho("VISITA_FORA_DO_APARELHO");
    if (foto.excluida) return;

    const naFila = await db.outbox.where("alvoId").equals(foto.id).toArray();
    const criacao = naFila.filter((i) => i.operacao === "photo.create");
    const nuncaChegou =
      foto.envio === "PENDENTE" &&
      criacao.length > 0 &&
      criacao.every((i) => (i.estado === "PENDENTE" && i.tentativas === 0) || i.estado === "ERRO");
    if (nuncaChegou) {
      await db.outbox.bulkDelete(naFila.map((i) => i.seq as number));
      await db.photoFiles.delete(foto.id);
      await db.photos.delete(foto.id);
      return;
    }
    await db.photos.update(foto.id, { excluida: true });
    await enfileirar(db, {
      visita: v,
      alvoId: foto.id,
      baseRowVersion: null,
      operacao: { operacao: "photo.delete", dados: { fotoId: foto.id } },
      juntar: false,
      agora,
    });
  });
}

/** Limite de fotos do equipamento atingido (E-11.11): os botões ficam desabilitados com o motivo. */
export const limiteDeFotos = (ativas: number) => ativas >= FOTO.porEquipamento;

export interface NovoComprovante {
  visitaId: string;
  /** TL-206: 3 a 120 caracteres (`NOME_DO_RESPONSAVEL`). */
  responsavel: string;
  /** PNG da assinatura em base64. */
  assinaturaPng: string;
  /** Conteúdo exibido ao responsável e o `sha256` dele (`conteudoDoComprovante`). */
  conteudo: ConteudoDoComprovante;
  sha256: string;
  /** Versão do `TERMO_COMPROVANTE` exibida (baixada com a agenda). */
  termoVersao: number;
}

/**
 * TL-206 "Confirmar" / "Refazer" (RN-189; AF-10): grava o comprovante no aparelho e põe
 * `visit_receipt.create` na fila. Só com zero faltantes (TL-204). Refazer substitui o comprovante
 * ainda não enviado; o já enviado, ou em envio, não muda (um por visita, 03 §2.11).
 */
export async function salvarComprovante(
  db: BancoLocal,
  c: NovoComprovante,
  agora = new Date(),
): Promise<ComprovanteNoAparelho> {
  return db.transaction(
    "rw",
    [db.visits, db.records, db.photos, db.receipts, db.outbox],
    async () => {
      const v = await visitaDoAparelho(db, c.visitaId);
      if (estadoNoAparelho(v) !== "EM_ANDAMENTO") throw new ErroNoAparelho("NAO_INICIADA");
      if (v.comprovanteEnviadoEm) throw new ErroNoAparelho("COMPROVANTE_ENVIADO");
      const responsavel = c.responsavel.trim();
      if (
        responsavel.length < NOME_DO_RESPONSAVEL.min ||
        responsavel.length > NOME_DO_RESPONSAVEL.max ||
        c.conteudo.visitaId !== v.id
      ) {
        throw new ErroNoAparelho("COMPROVANTE_INCOMPLETO");
      }
      const registros = await db.records.where("visitaId").equals(v.id).toArray();
      const fotos = (await db.photos.where("visitaId").equals(v.id).toArray()).filter(
        (f) => !f.excluida,
      );
      const porEquipamento = new Map<string, number>();
      for (const f of fotos) {
        porEquipamento.set(f.equipamentoId, (porEquipamento.get(f.equipamentoId) ?? 0) + 1);
      }
      const faltantes = faltantesDaVisita(
        v.atividades.filter((a) => aRegistrar(a.estado)),
        new Map(registros.map((r) => [r.ocorrenciaId, r])),
        porEquipamento,
      );
      if (faltantes.length > 0) throw new ErroNoAparelho("FALTAM_ITENS");

      const atual = await db.receipts.where("visitaId").equals(v.id).first();
      if (atual?.estado === "ENVIADO") throw new ErroNoAparelho("COMPROVANTE_ENVIADO");
      const naFila = atual ? await db.outbox.where("alvoId").equals(atual.id).toArray() : [];
      if (naFila.some((i) => i.estado !== "PENDENTE" || i.tentativas > 0)) {
        throw new ErroNoAparelho("COMPROVANTE_EM_ENVIO");
      }
      await db.outbox.bulkDelete(naFila.map((i) => i.seq as number));

      const comprovante: ComprovanteNoAparelho = {
        id: atual?.id ?? crypto.randomUUID(),
        visitaId: v.id,
        estado: "PENDENTE",
        responsavel,
        assinadoEm: agora.toISOString(),
        enviadoEm: null,
      };
      await db.receipts.put(comprovante);
      await enfileirar(db, {
        visita: v,
        alvoId: comprovante.id,
        baseRowVersion: null,
        operacao: {
          operacao: "visit_receipt.create",
          dados: {
            responsavel,
            assinaturaPng: c.assinaturaPng,
            conteudo: c.conteudo,
            sha256: c.sha256,
            termoVersao: c.termoVersao,
            assinadoEm: comprovante.assinadoEm,
          },
        },
        juntar: false,
        agora,
      });
      return comprovante;
    },
  );
}
