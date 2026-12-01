/**
 * Quando o app sincroniza (05 §6.4): ao abrir, ao voltar a conexão (`online`), ao voltar para o
 * primeiro plano (`visibilitychange`), a cada 2 minutos aberto e conectado [A VALIDAR] e na nova
 * tentativa depois de falha (espera crescente). Sem Background Sync: no iOS, nada é enviado com o app
 * fechado. O botão "Sincronizar agora" (TL-207) chama `sincronizar()` direto.
 */
import { CONFIG_SYNC } from "./config";
import type { Sincronizador } from "./motor";

export function sincronizarAutomaticamente(s: Sincronizador, janela: Window = window): () => void {
  const conectado = () => janela.navigator.onLine;
  const rodar = () => {
    if (conectado()) void s.sincronizar();
  };
  const aoVoltar = () => {
    if (janela.document.visibilityState === "visible") rodar();
  };

  let novaTentativa: ReturnType<typeof setTimeout> | undefined;
  const agendarNovaTentativa = () => {
    clearTimeout(novaTentativa);
    const em = s.estado().proximaTentativaEm;
    if (em === null || s.estado().emAndamento) return;
    novaTentativa = setTimeout(rodar, Math.max(0, em - Date.now()));
  };

  janela.addEventListener("online", rodar);
  janela.document.addEventListener("visibilitychange", aoVoltar);
  const intervalo = setInterval(rodar, CONFIG_SYNC.intervaloMs);
  const pararDeOuvir = s.ouvir(agendarNovaTentativa);
  rodar();

  return () => {
    janela.removeEventListener("online", rodar);
    janela.document.removeEventListener("visibilitychange", aoVoltar);
    clearInterval(intervalo);
    clearTimeout(novaTentativa);
    pararDeOuvir();
  };
}

const pedidos = new WeakMap<Sincronizador, ReturnType<typeof setTimeout>>();

/**
 * PW-01 "grava no aparelho e envia em seguida": depois de cada gravação, uma rodada
 * `CONFIG_SYNC.envioDepoisDeGravarMs` após a última (toques seguidos vão juntos). Sem conexão, ou
 * com nova tentativa já marcada depois de falha, não faz nada: o gatilho `online` e a espera
 * crescente cuidam do envio.
 */
export function enviarDepoisDeGravar(s: Sincronizador, janela: Window = window): void {
  clearTimeout(pedidos.get(s));
  pedidos.set(
    s,
    setTimeout(() => {
      pedidos.delete(s);
      const proxima = s.estado().proximaTentativaEm;
      if (!janela.navigator.onLine || (proxima !== null && proxima > Date.now())) return;
      void s.sincronizar();
    }, CONFIG_SYNC.envioDepoisDeGravarMs),
  );
}
