/**
 * Aparelho do técnico (03 §2.11 `device`; AF-03): `device_id` gerado na primeira abertura e o técnico
 * dono dos dados locais. Outro técnico no mesmo aparelho (SD-01: nunca dados de outro técnico):
 * sem nada pendente, o aparelho é limpo e ganha `device_id` novo (o antigo é do outro técnico no
 * servidor); com envio pendente, nada é apagado (OF-05) e o app pede o técnico anterior.
 */
import { type BancoLocal, ESTADOS_PENDENTES, gravarMeta, lerMeta } from "./db";

export type PreparoDoAparelho = "OK" | "PENDENCIAS_DE_OUTRO_TECNICO";

export async function prepararAparelho(
  db: BancoLocal,
  usuarioId: string,
): Promise<PreparoDoAparelho> {
  return db.transaction("rw", db.tables, async () => {
    const dono = await lerMeta<string>(db, "usuarioId");
    if (dono && dono !== usuarioId) {
      const pendentes = await db.outbox.filter((i) => ESTADOS_PENDENTES.includes(i.estado)).count();
      if (pendentes > 0) return "PENDENCIAS_DE_OUTRO_TECNICO";
      for (const t of db.tables) await t.clear();
    }
    if (dono !== usuarioId) await gravarMeta(db, "usuarioId", usuarioId);
    if (!(await lerMeta<string>(db, "aparelhoId"))) {
      await gravarMeta(db, "aparelhoId", crypto.randomUUID());
    }
    return "OK";
  });
}

export async function aparelhoId(db: BancoLocal): Promise<string> {
  const id = await lerMeta<string>(db, "aparelhoId");
  if (id) return id;
  const novo = crypto.randomUUID();
  await gravarMeta(db, "aparelhoId", novo);
  return novo;
}

/**
 * 05 §6.8: sem contato com o servidor depois da permissão offline, o app mostra e guarda o que já
 * foi registrado, mas não deixa iniciar visita nova até reconectar.
 */
export async function permissaoOfflineVencida(
  db: BancoLocal,
  agora = new Date(),
): Promise<boolean> {
  const ate = await lerMeta<string>(db, "permissaoOfflineAte");
  return ate === undefined || new Date(ate).getTime() < agora.getTime();
}
