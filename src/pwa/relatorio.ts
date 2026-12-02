/**
 * Texto do relatório guardado no aparelho enquanto o técnico revisa (TL-205; FL-12 passo 4; PW-01;
 * E-12.4). Fica em `meta.rascunhosDeRelatorio`, por visita, com a versão do servidor em que a edição
 * começou: se a versão do servidor mudou (geração nova, ADM mexeu), o texto do aparelho não passa por
 * cima (E-12.7) e a tela avisa.
 */
import { type BancoLocal, gravarMeta, lerMeta } from "./db";

export interface RascunhoDoRelatorio {
  texto: string;
  /** `row_version` da versão do relatório quando a edição começou. */
  rowVersion: number;
  /** ISO, hora do aparelho. */
  em: string;
}

type Rascunhos = Record<string, RascunhoDoRelatorio>;

const todos = async (db: BancoLocal) =>
  (await lerMeta<Rascunhos>(db, "rascunhosDeRelatorio")) ?? {};

export async function lerRascunho(
  db: BancoLocal,
  visitaId: string,
): Promise<RascunhoDoRelatorio | null> {
  return (await todos(db))[visitaId] ?? null;
}

export async function gravarRascunho(
  db: BancoLocal,
  visitaId: string,
  r: Omit<RascunhoDoRelatorio, "em">,
  agora = new Date(),
): Promise<void> {
  await db.transaction("rw", db.meta, async () => {
    const t = await todos(db);
    t[visitaId] = { ...r, em: agora.toISOString() };
    await gravarMeta(db, "rascunhosDeRelatorio", t);
  });
}

export async function apagarRascunho(db: BancoLocal, visitaId: string): Promise<void> {
  await db.transaction("rw", db.meta, async () => {
    const t = await todos(db);
    if (!(visitaId in t)) return;
    delete t[visitaId];
    await gravarMeta(db, "rascunhosDeRelatorio", t);
  });
}

/**
 * Texto que a tela abre: o do aparelho, se começou na versão que o servidor tem agora e é diferente
 * do servidor; senão o do servidor. `descartado` = havia texto no aparelho de uma versão antiga.
 */
export function textoInicial(
  rascunho: RascunhoDoRelatorio | null,
  servidor: { texto: string | null; rowVersion: number },
): { texto: string; doAparelho: boolean; descartado: boolean } {
  const doServidor = servidor.texto ?? "";
  if (!rascunho) return { texto: doServidor, doAparelho: false, descartado: false };
  if (rascunho.rowVersion !== servidor.rowVersion) {
    return { texto: doServidor, doAparelho: false, descartado: rascunho.texto !== doServidor };
  }
  return { texto: rascunho.texto, doAparelho: rascunho.texto !== doServidor, descartado: false };
}
