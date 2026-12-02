/**
 * Banco local do PWA (05 §6.3; ADR-06): Dexie 4.4 sobre IndexedDB. O servidor é a fonte da verdade
 * (OF-01); aqui ficam a cópia parcial da agenda do técnico, o que ele registrou e a fila de envio
 * (outbox). Nada sai daqui antes da confirmação do servidor (OF-05, PW-08).
 *
 * Desenho (Etapa 6, 01/12/2026):
 * - `visits` guarda a visita como o servidor manda (`VisitaDoAparelho`: local, equipamentos e
 *   atividades juntos). A unidade de trabalho é a visita (OF-04), então as cópias de leitura
 *   (`sites`, `equipment`, `occurrences`, `activities` da 05 §6.3) ficam dentro dela.
 * - `photos` guarda os metadados e a miniatura; o `Blob` comprimido fica em `photoFiles`, que sai na
 *   mesma transação em que o servidor confirma a foto (resultado do S-06, 05 §10.4).
 */
import Dexie, { type EntityTable } from "dexie";
import type { Resultado } from "@/lib/execucao";
import type { VisitaDoAparelho } from "@/modules/execucao";

/** Agenda da visita no aparelho ao gravar: vai em cada operação (`agendaVista`, CF-01). */
export interface AgendaVista {
  tecnicoId: string | null;
  data: string | null;
  horario: string | null;
}

export interface VisitaNoAparelho extends VisitaDoAparelho {
  /** Hora da última cópia recebida do servidor ("Atualizado em {hora}", TL-200). */
  baixadaEm: string;
  /** "Iniciar visita" tocado no aparelho e ainda não refletido pelo servidor (E-11.3; DFT-06). */
  iniciadaNoAparelhoEm: string | null;
}

/** `occurrence_record` do aparelho (PW-04): um por ocorrência (DM-06), rascunho até finalizar. */
export interface RegistroNoAparelho {
  /** `uuid` gerado no aparelho ou o do servidor, se o registro veio de lá. */
  id: string;
  visitaId: string;
  ocorrenciaId: string;
  equipamentoId: string;
  resultado: Resultado | null;
  valorMedido: number | null;
  requerCorretiva: boolean;
  observacao: string | null;
  /** `row_version` conhecido do servidor (`null` = ainda não chegou lá). */
  rowVersion: number | null;
}

/** `visit_equipment_note` do aparelho (RF-21.5): uma por equipamento na visita. */
export interface ObservacaoNoAparelho {
  id: string;
  visitaId: string;
  equipamentoId: string;
  observacao: string;
  rowVersion: number | null;
}

/** Foto do equipamento (RN-185; 05 §6.7). */
export interface FotoNoAparelho {
  id: string;
  visitaId: string;
  equipamentoId: string;
  ocorrenciaId: string | null;
  legenda: string | null;
  capturadaEm: string | null;
  /** `PENDENTE` = só no aparelho; `ENVIADA` = confirmada pelo servidor (ou baixada de lá). */
  envio: "PENDENTE" | "ENVIADA";
  /** Exclusão pedida no aparelho (`photo` é `[L]`; a operação `photo.delete` vai na fila). */
  excluida: boolean;
  /** Tipo, tamanho e `sha256` do arquivo comprimido (conferidos em `photos/upload-url`). */
  tipo: string | null;
  bytes: number | null;
  sha256: string | null;
  /** Miniatura de até ~20 KB, mantida até a visita sair do aparelho (05 §6.7). */
  miniatura: Blob | null;
}

/** Arquivo comprimido da foto, até o servidor confirmar (OF-05). */
export interface ArquivoDeFoto {
  id: string;
  blob: Blob;
}

/** Comprovante coletado no aparelho até o envio (TL-206; 05 §6.9; AF-10). */
export interface ComprovanteNoAparelho {
  id: string;
  visitaId: string;
  /** `PENDENTE` na fila; `ENVIADO` confirmado; `INVALIDO` recusado pelo servidor (coletar de novo). */
  estado: "PENDENTE" | "ENVIADO" | "INVALIDO";
  responsavel: string;
  assinadoEm: string;
  enviadoEm: string | null;
}

/** Operações da fila (05 §6.4), com os dados do corpo como o servidor recebe. */
export type OperacaoDaFila =
  | { operacao: "visit.start"; dados: Record<string, never> }
  | {
      operacao: "occurrence_record.upsert";
      dados: {
        id: string;
        ocorrenciaId: string;
        resultado: Resultado | null;
        valorMedido: number | null;
        requerCorretiva: boolean;
        observacao: string | null;
      };
    }
  | {
      operacao: "visit_equipment_note.upsert";
      dados: { id: string; equipamentoId: string; observacao: string };
    }
  | { operacao: "photo.delete"; dados: { fotoId: string } }
  | {
      /** Enviada por `photos/upload-url` + PUT + `photos/confirm`, não pelo `push`. */
      operacao: "photo.create";
      dados: {
        id: string;
        equipamentoId: string;
        ocorrenciaId: string | null;
        legenda: string | null;
        capturadaEm: string | null;
      };
    }
  | {
      operacao: "visit_receipt.create";
      dados: {
        responsavel: string;
        assinaturaPng: string;
        conteudo: unknown;
        sha256: string;
        termoVersao: number;
        assinadoEm: string;
      };
    };

export type TipoDeOperacao = OperacaoDaFila["operacao"];

/**
 * Estado do item na fila (PW-03; TL-207):
 * - `PENDENTE`: "Salvo no aparelho" (ou "Não enviado – nova tentativa automática", com tentativas);
 * - `ENVIANDO`: "Enviando…";
 * - `ERRO`: recusa definitiva (422/404); a fila da visita para (05 §6.4);
 * - `CONFLITO`: o servidor guardou para o escritório conferir (02 §11.2); não é mais pendente.
 */
export type EstadoNaFila = "PENDENTE" | "ENVIANDO" | "ERRO" | "CONFLITO";

export type ItemDaFila = OperacaoDaFila & {
  seq?: number;
  /** `idempotency_key` (DM-22; PW-02). */
  chave: string;
  visitaId: string;
  /** O que a operação grava (registro, observação, foto, comprovante ou a própria visita). */
  alvoId: string;
  baseRowVersion: number | null;
  agendaVista: AgendaVista;
  /** Hora do aparelho ao gravar (06 INT-20). */
  horaAparelho: string;
  estado: EstadoNaFila;
  /** Envios já tentados com esta chave: depois do primeiro, o corpo não muda mais. */
  tentativas: number;
  codigo: string | null;
  mensagem: string | null;
};

/** Pendente de envio: ainda não está no servidor (conta para `pending_operations`, AF-03). */
export const ESTADOS_PENDENTES: readonly EstadoNaFila[] = ["PENDENTE", "ENVIANDO", "ERRO"];

export interface Meta {
  chave: ChaveMeta;
  valor: unknown;
}

/** 05 §6.3 `meta`. */
export type ChaveMeta =
  /** `device.id` (AF-03), gerado na primeira abertura. */
  | "aparelhoId"
  /** Técnico dono dos dados locais (SD-01: nunca dados de outro técnico). */
  | "usuarioId"
  /** Cursor do próximo `pull`. */
  | "cursor"
  /** Última sincronização bem-sucedida (TL-207). */
  | "ultimaSincronizacao"
  /** `offline_grant_until` (05 §6.8). */
  | "permissaoOfflineAte"
  /** Dias a mais pedidos em "Baixar mais 7 dias" (TL-207). */
  | "maisDias"
  /** `TERMO_COMPROVANTE` vigente (TL-206). */
  | "termo"
  /**
   * TL-205: texto do relatório em edição, por visita (PW-01; E-12.4: sem conexão, a edição continua
   * no aparelho). Sai quando o relatório é enviado.
   */
  | "rascunhosDeRelatorio";

export class BancoLocal extends Dexie {
  visits!: EntityTable<VisitaNoAparelho, "id">;
  records!: EntityTable<RegistroNoAparelho, "id">;
  notes!: EntityTable<ObservacaoNoAparelho, "id">;
  photos!: EntityTable<FotoNoAparelho, "id">;
  photoFiles!: EntityTable<ArquivoDeFoto, "id">;
  receipts!: EntityTable<ComprovanteNoAparelho, "id">;
  outbox!: EntityTable<ItemDaFila, "seq">;
  meta!: EntityTable<Meta, "chave">;

  constructor(nome = "pmoc") {
    super(nome);
    this.version(1).stores({
      visits: "id",
      records: "id, [visitaId+ocorrenciaId], visitaId",
      notes: "id, &[visitaId+equipamentoId], visitaId",
      photos: "id, visitaId, [visitaId+equipamentoId]",
      photoFiles: "id",
      receipts: "id, &visitaId",
      outbox: "++seq, visitaId, alvoId, estado",
      meta: "chave",
    });
  }
}

/** Tabelas apagadas juntas (troca de técnico no aparelho, visita que saiu). */
export const TABELAS_DA_VISITA = ["records", "notes", "photos", "receipts", "outbox"] as const;

let instancia: BancoLocal | null = null;

/** Banco do app (um por origem). */
export function bancoLocal(): BancoLocal {
  instancia ??= new BancoLocal();
  return instancia;
}

export async function lerMeta<T>(db: BancoLocal, chave: ChaveMeta): Promise<T | undefined> {
  return (await db.meta.get(chave))?.valor as T | undefined;
}

export async function gravarMeta(db: BancoLocal, chave: ChaveMeta, valor: unknown): Promise<void> {
  await db.meta.put({ chave, valor });
}
