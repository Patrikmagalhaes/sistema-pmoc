"use client";
/**
 * Contexto do app do técnico (PWA): banco local, sincronização e dados do técnico, montados uma vez
 * no layout de `/tecnico` (persistem entre as telas). Ganchos para as telas lerem o banco local ao
 * vivo (`liveQuery` do Dexie), o estado da sincronização e a conexão.
 */
import { liveQuery } from "dexie";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { aparelhoId, type PreparoDoAparelho, prepararAparelho } from "./aparelho";
import { type BancoLocal, bancoLocal } from "./db";
import { type ApiDoAparelho, criarApi } from "./sync/api";
import { sincronizarAutomaticamente } from "./sync/gatilhos";
import { criarSincronizador, type EstadoDaSincronizacao, type Sincronizador } from "./sync/motor";

export interface UsuarioDoApp {
  id: string;
  nome: string;
}

export type PreparoDoApp =
  | "PREPARANDO"
  | PreparoDoAparelho
  /** Navegador sem IndexedDB (ex.: janela privada antiga): o app não guarda nada. */
  | "SEM_ARMAZENAMENTO";

export interface App {
  db: BancoLocal;
  api: ApiDoAparelho;
  sincronizador: Sincronizador;
  usuario: UsuarioDoApp;
  preparo: PreparoDoApp;
}

const Contexto = createContext<{ app: App | null; preparo: PreparoDoApp }>({
  app: null,
  preparo: "PREPARANDO",
});

export function ProvedorDoApp({
  usuario,
  children,
}: {
  usuario: UsuarioDoApp;
  children: ReactNode;
}) {
  const { id, nome } = usuario;
  const [base, setBase] = useState<Omit<App, "preparo"> | null>(null);
  const [preparo, setPreparo] = useState<PreparoDoApp>("PREPARANDO");

  useEffect(() => {
    if (typeof indexedDB === "undefined") {
      setPreparo("SEM_ARMAZENAMENTO");
      return;
    }
    const db = bancoLocal();
    const api = criarApi({ fetch: (u, i) => fetch(u, i), aparelhoId: () => aparelhoId(db) });
    const sincronizador = criarSincronizador({ db, api });
    setBase({ db, api, sincronizador, usuario: { id, nome } });

    let parar: (() => void) | undefined;
    let ativo = true;
    prepararAparelho(db, id)
      .then((r) => {
        if (!ativo) return;
        setPreparo(r);
        if (r !== "OK") return;
        // 05 §6.10: pedir armazenamento persistente (o sistema apaga menos).
        void navigator.storage?.persist?.().catch(() => undefined);
        parar = sincronizarAutomaticamente(sincronizador);
      })
      .catch((e: unknown) => {
        console.error("Banco local indisponível", e);
        if (ativo) setPreparo("SEM_ARMAZENAMENTO");
      });
    return () => {
      ativo = false;
      parar?.();
    };
  }, [id, nome]);

  const valor = useMemo(
    () => ({ app: base ? { ...base, preparo } : null, preparo }),
    [base, preparo],
  );
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

/** `null` até o app abrir o banco local (primeira renderização e no servidor). */
export const useApp = () => useContext(Contexto).app;

/** Situação do aparelho: preparando, pronto, com envios de outro técnico ou sem IndexedDB. */
export const usePreparo = () => useContext(Contexto).preparo;

/** App pronto para ler e gravar: banco aberto e aparelho do técnico certo. */
export function useAppPronto(): App | null {
  const app = useApp();
  return app?.preparo === "OK" ? app : null;
}

/**
 * Consulta ao banco local que se atualiza sozinha quando os dados mudam (Dexie `liveQuery`).
 * `undefined` enquanto carrega (TL-202 "Carregando": dados do aparelho de imediato).
 */
export function useConsulta<T>(
  consulta: (db: BancoLocal) => Promise<T>,
  deps: readonly unknown[],
): T | undefined {
  const app = useAppPronto();
  const [valor, setValor] = useState<{ deps: readonly unknown[]; v: T } | undefined>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a consulta muda junto com `deps`.
  useEffect(() => {
    if (!app) return;
    const assinatura = liveQuery(() => consulta(app.db)).subscribe({
      next: (v) => setValor({ deps, v }),
      error: (e: unknown) => console.error("Consulta ao banco local", e),
    });
    return () => assinatura.unsubscribe();
  }, [app, ...deps]);
  // Resultado de outra consulta (deps antigas) não vale: carregando.
  if (!valor || valor.deps.length !== deps.length || valor.deps.some((d, i) => d !== deps[i])) {
    return undefined;
  }
  return valor.v;
}

const ESTADO_PARADO: EstadoDaSincronizacao = {
  emAndamento: false,
  falha: null,
  mensagem: null,
  falhasSeguidas: 0,
  proximaTentativaEm: null,
};
const nada = () => () => undefined;

/** Estado da sincronização (OF-06): em andamento, última falha. */
export function useSincronizacao(): EstadoDaSincronizacao {
  const s = useApp()?.sincronizador;
  return useSyncExternalStore(
    s ? (f) => s.ouvir(f) : nada,
    () => s?.estado() ?? ESTADO_PARADO,
    () => ESTADO_PARADO,
  );
}

function ouvirConexao(f: () => void): () => void {
  window.addEventListener("online", f);
  window.addEventListener("offline", f);
  return () => {
    window.removeEventListener("online", f);
    window.removeEventListener("offline", f);
  };
}

/** Conexão do aparelho (`OFFLINE`, 04 §1.2). No servidor, conectado. */
export const useConectado = () =>
  useSyncExternalStore(
    ouvirConexao,
    () => navigator.onLine,
    () => true,
  );
