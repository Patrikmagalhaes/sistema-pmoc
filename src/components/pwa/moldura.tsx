"use client";
import { Bell, ChevronLeft, ClipboardList, WifiOff } from "lucide-react";
import { usePathname } from "next/navigation";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { ContadorDoSino, useNaoLidas } from "@/components/layout/sino";
import { UserMenu } from "@/components/layout/user-menu";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/cn";
import { useConectado, usePreparo, useSincronizacao } from "@/pwa/contexto";
import { LinkDoTecnico, naPaginaDoApp, useRota, voltar } from "@/pwa/navegacao";
import { caminho, type Rota, telaAcima, telaDePrimeiroNivel } from "@/pwa/rotas";
import { IndicadorDeEnvios } from "./indicador-de-envios";

/**
 * Moldura do app do técnico (doc 08 §4.1.3; T-EXEC): barra de título com `‹`, título e envios
 * pendentes (TL-207); `OfflineBanner`; avisos do app (sessão, versão, aparelho); conteúdo; barra
 * inferior "Visitas | Notificações" nas telas de 1º nível. As telas empilhadas usam a `ActionBar`.
 */
export function MolduraDoTecnico({
  nome,
  perfil,
  naoLidas,
  children,
}: {
  nome: string;
  perfil: string;
  naoLidas: number;
  children: ReactNode;
}) {
  const atual = usePathname();
  const conectado = useConectado();
  const [titulo, setTitulo] = useState<string | null>(null);
  const primeiroNivel = telaDePrimeiroNivel(atual);
  const noApp = naPaginaDoApp(atual);
  const raiz = useRef<HTMLDivElement>(null);
  const topo = useRef<HTMLElement>(null);

  // `--altura-topo`: altura atual da barra (cresce com a faixa "Sem conexão"), para o que fica fixo
  // logo abaixo dela (cabeçalho do equipamento no TL-203, doc 08 FE-H6.4).
  useEffect(() => {
    const r = raiz.current;
    const t = topo.current;
    if (!r || !t || typeof ResizeObserver === "undefined") return;
    const medir = () => r.style.setProperty("--altura-topo", `${t.offsetHeight}px`);
    const observador = new ResizeObserver(medir);
    observador.observe(t);
    medir();
    return () => observador.disconnect();
  }, []);

  return (
    <TituloContexto.Provider value={setTitulo}>
      <div ref={raiz} className="flex min-h-dvh flex-col bg-page">
        <a
          href="#conteudo"
          className="sr-only z-toast rounded-md bg-surface px-4 py-2 text-link shadow-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        >
          Pular para o conteúdo
        </a>
        <header
          ref={topo}
          className="sticky top-0 z-nav border-b border-border bg-surface pt-[env(safe-area-inset-top)]"
        >
          <div className="mx-auto flex h-(--size-topbar) max-w-content-pwa items-center gap-1 px-2">
            {!primeiroNivel && noApp && <BotaoVoltar />}
            {/* Texto da barra; o `h1` fica no cabeçalho de cada tela. */}
            <p
              aria-hidden="true"
              className={cn("min-w-0 flex-1 truncate text-h3 text-text", primeiroNivel && "pl-2")}
            >
              {titulo ?? tituloPadrao(atual)}
            </p>
            <IndicadorDeEnvios />
            <UserMenu nome={nome} perfil={perfil} />
          </div>
          {!conectado && (
            <div className="border-t border-warning-border bg-warning-bg text-warning-text">
              <p
                role="status"
                className="mx-auto flex max-w-content-pwa items-center gap-2 px-4 py-2 text-small"
              >
                <WifiOff size={16} className="shrink-0" aria-hidden="true" />
                Sem conexão – seus dados ficam salvos no aparelho
              </p>
            </div>
          )}
        </header>
        <main
          id="conteudo"
          tabIndex={-1}
          className="mx-auto flex w-full max-w-content-pwa flex-1 flex-col gap-4 px-4 pt-4 pb-32 outline-none"
        >
          <AvisosDoApp />
          <ConteudoDoApp>{children}</ConteudoDoApp>
        </main>
        {primeiroNivel && <BarraInferior naoLidas={naoLidas} />}
      </div>
    </TituloContexto.Provider>
  );
}

const TituloContexto = createContext<(t: string | null) => void>(() => undefined);

/** A tela informa o título da barra (ex.: local da visita, TAG do equipamento). */
export function useTituloDaTela(titulo: string | null): void {
  const definir = useContext(TituloContexto);
  useEffect(() => {
    definir(titulo);
    return () => definir(null);
  }, [titulo, definir]);
}

function tituloPadrao(atual: string): string {
  if (atual.startsWith("/tecnico/notificacoes")) return "Notificações";
  if (atual.startsWith("/tecnico/envios")) return "Envios pendentes";
  if (atual.startsWith("/tecnico/visitas")) return "Visita";
  return "Minhas visitas";
}

function BotaoVoltar() {
  const rota: Rota = useRota();
  return (
    <button
      type="button"
      aria-label="Voltar"
      onClick={() => voltar(telaAcima(rota))}
      className="inline-flex size-12 shrink-0 items-center justify-center rounded-md text-text hover:bg-surface-muted"
    >
      <ChevronLeft size={24} aria-hidden="true" />
    </button>
  );
}

/** Barra inferior (doc 08 §4.1.3): "Visitas" (TL-200) e "Notificações" (TL-010) com contador. */
function BarraInferior({ naoLidas }: { naoLidas: number }) {
  const atual = usePathname();
  const n = useNaoLidas(naoLidas);
  const itens = [
    { href: caminho.minhasVisitas(), rotulo: "Visitas", icone: ClipboardList, n: 0 },
    { href: caminho.notificacoes(), rotulo: "Notificações", icone: Bell, n },
  ];
  return (
    <nav
      aria-label="Navegação principal"
      className="fixed inset-x-0 bottom-0 z-nav border-t border-border bg-surface pb-[env(safe-area-inset-bottom)]"
    >
      <ul className="mx-auto flex h-16 max-w-content-pwa">
        {itens.map((i) => {
          const ativo = i.href === "/tecnico" ? atual === "/tecnico" : atual.startsWith(i.href);
          const Icone = i.icone;
          return (
            <li key={i.href} className="flex-1">
              <LinkDoTecnico
                href={i.href}
                aria-current={ativo ? "page" : undefined}
                aria-label={i.n > 0 ? `${i.rotulo}, ${i.n} não lidas` : undefined}
                className={cn(
                  "relative flex h-full flex-col items-center justify-center gap-1 text-small no-underline hover:no-underline",
                  ativo ? "font-semibold text-action" : "text-text-muted",
                )}
              >
                <Icone size={24} aria-hidden="true" />
                {i.rotulo}
                {i.n > 0 && <ContadorDoSino n={i.n} />}
              </LinkDoTecnico>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Barra de ações fixa da tela empilhada (doc 08 §3.15, T-EXEC): uma ação primária, largura total. */
export function ActionBar({ children }: { children: ReactNode }) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-sticky border-t border-border bg-surface pb-[env(safe-area-inset-bottom)]">
      <div className="mx-auto flex max-w-content-pwa flex-col gap-2 px-4 py-3">{children}</div>
    </div>
  );
}

/** Avisos que valem para todas as telas: sessão expirada, versão antiga, aparelho de outro técnico. */
function AvisosDoApp() {
  const s = useSincronizacao();
  const atual = usePathname();
  if (s.falha === "SESSAO_EXPIRADA") {
    return (
      <Alert
        tom="warning"
        titulo="Sua sessão expirou."
        acao={
          <a
            href={`/login?voltar=${encodeURIComponent(atual)}`}
            className="inline-flex h-12 items-center rounded-md bg-action px-4 text-body-strong text-text-on-action no-underline hover:no-underline"
          >
            Entrar
          </a>
        }
      >
        Entre de novo para continuar enviando. Seus dados estão salvos no aparelho.
      </Alert>
    );
  }
  if (s.falha === "VERSAO_ANTIGA") {
    return (
      <Alert
        tom="warning"
        titulo="Atualize o aplicativo."
        acao={
          <Button variant="primary" size="lg" onClick={() => void atualizarApp()}>
            Atualizar
          </Button>
        }
      />
    );
  }
  if (s.falha === "APARELHO_DE_OUTRO_USUARIO") {
    return <Alert tom="danger">{s.mensagem}</Alert>;
  }
  return null;
}

/** 05 §7.4: ativa a versão nova já baixada pelo service worker e recarrega (a fila fica guardada). */
async function atualizarApp(): Promise<void> {
  const reg = await navigator.serviceWorker?.getRegistration();
  await reg?.update().catch(() => undefined);
  const nova = reg?.waiting;
  if (!nova) {
    window.location.reload();
    return;
  }
  navigator.serviceWorker.addEventListener("controllerchange", () => window.location.reload(), {
    once: true,
  });
  nova.postMessage({ type: "SKIP_WAITING" });
}

/** O app só mostra as telas com o aparelho pronto (banco aberto e do técnico certo, SD-01). */
function ConteudoDoApp({ children }: { children: ReactNode }) {
  const preparo = usePreparo();
  const sair = useCallback(async () => {
    await authClient.signOut();
    window.location.assign("/login");
  }, []);
  if (preparo === "PENDENCIAS_DE_OUTRO_TECNICO") {
    return (
      <Alert
        tom="warning"
        titulo="Este aparelho tem envios de outro técnico."
        acao={
          <Button size="lg" onClick={() => void sair()}>
            Sair
          </Button>
        }
      >
        Eles ainda não chegaram ao escritório. Entre com o usuário desse técnico para enviar.
      </Alert>
    );
  }
  if (preparo === "SEM_ARMAZENAMENTO") {
    return (
      <Alert tom="danger" titulo="Este navegador não guarda dados no aparelho.">
        Abra o app instalado na tela de início ou use outro navegador.
      </Alert>
    );
  }
  return children;
}
