import { beforeEach, describe, expect, it } from "vitest";
import {
  agenda,
  bancoDeTeste,
  OUTRO_TECNICO,
  TECNICO,
  visitaDoServidor,
} from "../../tests/fixtures/pwa";
import { iniciarVisita } from "./acoes";
import { aparelhoId, permissaoOfflineVencida, prepararAparelho } from "./aparelho";
import { type BancoLocal, gravarMeta, lerMeta } from "./db";
import { aplicarAgenda } from "./sync/aplicar";

let db: BancoLocal;
const v = visitaDoServidor(1);

beforeEach(async () => {
  db = await bancoDeTeste();
});

describe("prepararAparelho (AF-03; SD-01)", () => {
  it("gera o device_id na primeira abertura e o mantém para o mesmo técnico", async () => {
    expect(await prepararAparelho(db, TECNICO)).toBe("OK");
    const id = await lerMeta<string>(db, "aparelhoId");
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await prepararAparelho(db, TECNICO)).toBe("OK");
    expect(await aparelhoId(db)).toBe(id);
  });

  it("outro técnico sem nada pendente: limpa o aparelho e gera device_id novo", async () => {
    await prepararAparelho(db, TECNICO);
    const antigo = await aparelhoId(db);
    await aplicarAgenda(db, agenda([v]), new Date());
    expect(await prepararAparelho(db, OUTRO_TECNICO)).toBe("OK");
    expect(await db.visits.count()).toBe(0);
    expect(await lerMeta(db, "usuarioId")).toBe(OUTRO_TECNICO);
    expect(await aparelhoId(db)).not.toBe(antigo);
  });

  it("outro técnico com envio pendente: nada é apagado (OF-05)", async () => {
    await prepararAparelho(db, TECNICO);
    await aplicarAgenda(db, agenda([v]), new Date());
    await iniciarVisita(db, v.id);
    expect(await prepararAparelho(db, OUTRO_TECNICO)).toBe("PENDENCIAS_DE_OUTRO_TECNICO");
    expect(await db.outbox.count()).toBe(1);
    expect(await lerMeta(db, "usuarioId")).toBe(TECNICO);
  });
});

describe("permissão offline (05 §6.8)", () => {
  it("vence sem contato com o servidor dentro do prazo", async () => {
    const agora = new Date("2026-12-08T10:00:00Z");
    expect(await permissaoOfflineVencida(db, agora)).toBe(true);
    await gravarMeta(db, "permissaoOfflineAte", "2026-12-08T10:00:01Z");
    expect(await permissaoOfflineVencida(db, agora)).toBe(false);
    expect(await permissaoOfflineVencida(db, new Date("2026-12-08T10:00:02Z"))).toBe(true);
  });
});
