import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG_SYNC } from "./config";
import { enviarDepoisDeGravar } from "./gatilhos";
import type { Sincronizador } from "./motor";

function falso(proximaTentativaEm: number | null = null) {
  return {
    sincronizar: vi.fn(async () => undefined),
    estado: () => ({ proximaTentativaEm }),
  } as unknown as Sincronizador & { sincronizar: ReturnType<typeof vi.fn> };
}

const janela = (onLine: boolean) => ({ navigator: { onLine } }) as unknown as Window;

describe("enviarDepoisDeGravar (PW-01)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("toques seguidos geram uma rodada só, depois do último", () => {
    const s = falso();
    enviarDepoisDeGravar(s, janela(true));
    vi.advanceTimersByTime(CONFIG_SYNC.envioDepoisDeGravarMs - 1);
    enviarDepoisDeGravar(s, janela(true));
    vi.advanceTimersByTime(CONFIG_SYNC.envioDepoisDeGravarMs - 1);
    expect(s.sincronizar).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(s.sincronizar).toHaveBeenCalledTimes(1);
  });

  it("sem conexão ou com nova tentativa marcada depois de falha, não envia", () => {
    const semRede = falso();
    enviarDepoisDeGravar(semRede, janela(false));
    const emEspera = falso(Date.now() + 60_000);
    enviarDepoisDeGravar(emEspera, janela(true));
    vi.runAllTimers();
    expect(semRede.sincronizar).not.toHaveBeenCalled();
    expect(emEspera.sincronizar).not.toHaveBeenCalled();
  });
});
