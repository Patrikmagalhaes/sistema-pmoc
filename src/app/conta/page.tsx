import { KeyRound } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Area } from "@/components/area";
import { AdmShell } from "@/components/layout/adm-shell";
import { LinksLegais } from "@/components/textos-legais";
import { buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Page, PageHeader } from "@/components/ui/page-header";
import { formatarData, ROTULO_PERFIL } from "@/lib/formato";
import { minhaConta, minhasSessoes, segundoFatorAtivoDesde } from "@/modules/acesso";
import { listarClientesParaSelecao } from "@/modules/clientes";
import { contarNaoLidas } from "@/modules/notificacoes";
import { getAuth } from "@/server/auth";
import { exigirArea } from "@/server/auth/sessao";
import type { RequestContext } from "@/server/context";
import { getDatabase } from "@/server/db";
import { getEnv } from "@/server/env";
import { DadosForm } from "./dados-form";
import { SenhaForm } from "./senha-form";
import { Sessoes } from "./sessoes";

export const runtime = "nodejs";
export const metadata = { title: "Minha conta – Sistema PMOC" };

/**
 * TL-005 – Minha conta (todos os perfis; 04 §4.5). ADM sem segundo fator vai antes para TL-004.
 * Template T-FORM com seções Dados · Senha · Sessões · Meus dados (LGPD) (doc 08 §7.4), dentro da
 * moldura da área do perfil (aberta pelo menu do usuário).
 */
export default async function MinhaContaPage() {
  const s = await exigirArea(["ADM", "TECNICO", "CLIENTE"]);
  const deps = getAuth().deps;
  const [u, sessoes, desde, clientes] = await Promise.all([
    minhaConta(s.ctx, deps),
    minhasSessoes(s.ctx, s.sessaoId, deps),
    s.usuario.perfil === "ADM" ? segundoFatorAtivoDesde(s.ctx, deps) : Promise.resolve(null),
    s.usuario.perfil === "CLIENTE" ? listarClientesParaSelecao(s.ctx, deps) : Promise.resolve([]),
  ]);
  const cliente = clientes.find((c) => c.id === u.clientId)?.razaoSocial;
  const canal = getEnv().PRIVACIDADE_EMAIL;
  const perfil = ROTULO_PERFIL[u.perfil];

  const conteudo = (
    <Page largura="form">
      <PageHeader titulo="Minha conta" meta={cliente ? `${perfil} · ${cliente}` : perfil} />
      <DadosForm
        rowVersion={u.rowVersion}
        nome={u.nome}
        email={u.email}
        telefone={u.telefone}
        vinculo={cliente ? `${perfil} · ${cliente}` : perfil}
      />
      <SenhaForm />
      <Sessoes
        sessoes={sessoes.map((x) => ({
          ...x,
          criadaEm: x.criadaEm.toISOString(),
          ultimoUso: x.ultimoUso.toISOString(),
        }))}
      />

      {u.perfil === "ADM" && (
        <Card
          titulo="Segundo fator"
          descricao={`Ativo${desde ? ` desde ${formatarData(desde)}` : ""}.`}
          acao={
            <Link href="/conta/segundo-fator" className={buttonClasses({ variant: "secondary" })}>
              <KeyRound size={20} aria-hidden="true" />
              Gerar novos códigos de recuperação
            </Link>
          }
        />
      )}

      <Card titulo="Seus dados (LGPD)">
        <div className="flex max-w-prose flex-col gap-3 text-body text-text">
          <p>
            Você pode pedir a confirmação e o acesso aos seus dados, a correção, a anonimização, o
            bloqueio ou a eliminação do que não for necessário, a portabilidade e informações sobre
            com quem os dados são compartilhados. Nome e telefone você corrige aqui mesmo.
          </p>
          <p>
            Para os demais pedidos,{" "}
            {canal ? (
              <>
                escreva para <a href={`mailto:${canal}`}>{canal}</a>.
              </>
            ) : (
              "fale com o administrador do sistema."
            )}
          </p>
          <LinksLegais />
        </div>
      </Card>
    </Page>
  );

  return (
    <Moldura perfil={u.perfil} nome={u.nome} ctx={s.ctx}>
      {conteudo}
    </Moldura>
  );
}

async function Moldura({
  perfil,
  nome,
  ctx,
  children,
}: {
  perfil: keyof typeof ROTULO_PERFIL;
  nome: string;
  ctx: RequestContext;
  children: ReactNode;
}) {
  // Sino da moldura (FL-19): o contador inicial vem do servidor.
  const naoLidas = await contarNaoLidas(ctx, { db: getDatabase() });
  if (perfil === "ADM")
    return (
      <AdmShell nome={nome} perfil={ROTULO_PERFIL.ADM} naoLidas={naoLidas}>
        {children}
      </AdmShell>
    );
  return (
    <Area
      titulo={perfil === "CLIENTE" ? "Portal do cliente" : "Visitas"}
      nome={nome}
      perfil={ROTULO_PERFIL[perfil]}
      largura={perfil === "CLIENTE" ? "portal" : "pwa"}
      notificacoes={{
        href: perfil === "CLIENTE" ? "/cliente/notificacoes" : "/tecnico/notificacoes",
        naoLidas,
      }}
    >
      {children}
    </Area>
  );
}
