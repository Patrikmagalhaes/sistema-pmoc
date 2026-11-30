/**
 * Spike S-06: banco local (Dexie 4.4 sobre IndexedDB, 05 §6.3). Metadados e `Blob` em tabelas separadas:
 * contar e somar 1.000 fotos não lê os 300 MB, e o `Blob` sai sozinho quando o servidor confirma (OF-05).
 */
import Dexie, { type EntityTable } from "dexie";

export type Origem = "camera" | "galeria" | "sintetica";

export interface Foto {
  id: string;
  origem: Origem;
  tipoOriginal: string;
  bytesOriginal: number;
  bytes: number;
  sha256: string;
  largura?: number;
  altura?: number;
  metodo?: string;
  ms?: number;
  criadaEm: string;
  estado: "LOCAL" | "ENVIADA";
  enviadaEm?: string;
}

export interface Arquivo {
  id: string;
  blob: Blob;
}

export interface Evento {
  seq?: number;
  em: string;
  tipo: string;
  dados: Record<string, unknown>;
}

export interface Meta {
  chave: string;
  valor: string;
}

export const db = new Dexie("pmoc-spike-s06") as Dexie & {
  fotos: EntityTable<Foto, "id">;
  arquivos: EntityTable<Arquivo, "id">;
  eventos: EntityTable<Evento, "seq">;
  meta: EntityTable<Meta, "chave">;
};

db.version(1).stores({
  fotos: "id, estado, criadaEm",
  arquivos: "id",
  eventos: "++seq, tipo",
  meta: "chave",
});

export async function lerMeta(chave: string): Promise<string | undefined> {
  return (await db.meta.get(chave))?.valor;
}

export async function gravarMeta(chave: string, valor: string): Promise<void> {
  await db.meta.put({ chave, valor });
}

export async function registrar(tipo: string, dados: Record<string, unknown> = {}): Promise<void> {
  await db.eventos.add({ em: new Date().toISOString(), tipo, dados });
}
