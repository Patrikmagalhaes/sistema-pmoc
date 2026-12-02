import Link from "next/link";
import { Logo } from "@/components/brand/logo";
import { Alert } from "@/components/ui/alert";
import { cn } from "@/lib/cn";
import { AVISO_RASCUNHO, type SecaoLegal, VERSAO_TEXTOS_LEGAIS } from "@/lib/textos-legais";

/** Links da política de privacidade e do termo de uso (06 LG-50; GL-30): login, portal e ADM. */
export function LinksLegais({ canal, className }: { canal?: string | null; className?: string }) {
  return (
    <nav
      aria-label="Documentos legais"
      className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-caption", className)}
    >
      <Link href="/privacidade">Política de privacidade</Link>
      <Link href="/termos">Termo de uso</Link>
      {canal && (
        <span className="text-text-muted">
          Privacidade: <a href={`mailto:${canal}`}>{canal}</a>
        </span>
      )}
    </nav>
  );
}

/** Página pública de texto legal (sem login), com o aviso de rascunho [A VALIDAR – advogado]. */
export function PaginaDeTextoLegal({
  titulo,
  secoes,
  canal,
}: {
  titulo: string;
  secoes: SecaoLegal[];
  canal: string | null;
}) {
  const comCanal = (t: string) =>
    t.replace("{canal}", canal ? `escreva para ${canal}.` : "fale com o administrador do sistema.");
  return (
    <main className="flex min-h-dvh flex-col items-center gap-6 bg-page px-4 py-8">
      <Logo />
      <article className="w-full max-w-content-form rounded-lg border border-border bg-surface p-6 shadow-1 md:p-8">
        <h1 className="text-h2 text-text">{titulo}</h1>
        <p className="mt-1 text-small text-text-muted">{VERSAO_TEXTOS_LEGAIS}</p>
        <Alert tom="warning" className="mt-4">
          {AVISO_RASCUNHO}
        </Alert>
        <div className="mt-6 flex flex-col gap-6 text-body text-text">
          {secoes.map((s) => (
            <section key={s.titulo} className="flex flex-col gap-2">
              <h2 className="text-h3 text-text">{s.titulo}</h2>
              {s.paragrafos?.map((p) => (
                <p key={p}>{comCanal(p)}</p>
              ))}
              {s.itens && (
                <ul className="flex list-disc flex-col gap-1 pl-5">
                  {s.itens.map((i) => (
                    <li key={i}>{i}</li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      </article>
      <LinksLegais />
    </main>
  );
}
