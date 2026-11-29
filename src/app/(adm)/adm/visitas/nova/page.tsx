import { CalendarDays } from "lucide-react";
import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Field, Select } from "@/components/ui/field";
import { Page, PageHeader } from "@/components/ui/page-header";
import { mesDeReferencia } from "@/lib/agenda";
import { listarLocaisParaAvulsa, listarOcorrenciasParaAvulsa } from "@/modules/visitas";
import { exigirArea } from "@/server/auth/sessao";
import { getDatabase } from "@/server/db";
import { NovaVisitaAvulsa } from "./avulsa";

export const metadata = { title: "Nova visita avulsa – Sistema PMOC" };

type SP = Record<string, string | string[] | undefined>;
const um = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : null);

/**
 * FL-10 visita avulsa (RN-063 [A VALIDAR]; doc 08 T-FORM): escolher o local (com PMOC emitido) e o mês
 * de referência, e depois as ocorrências do mês que não estão em outra visita ativa.
 */
export default async function NovaVisitaAvulsaPage({
  searchParams,
}: {
  searchParams: Promise<SP>;
}) {
  const s = await exigirArea(["ADM"]);
  const sp = await searchParams;
  const deps = { db: getDatabase() };
  const locais = await listarLocaisParaAvulsa(s.ctx, deps);
  const local = locais.find((l) => l.localId === um(sp.local)) ?? null;
  const indice = Number(um(sp.mes));
  const mes = local?.meses.find((m) => m.indice === indice) ?? null;
  const itens =
    local && mes
      ? await listarOcorrenciasParaAvulsa(
          s.ctx,
          { localId: local.localId, indice: mes.indice },
          deps,
        )
      : [];
  const migalhas = [{ rotulo: "Agenda", href: "/adm/agenda" }, { rotulo: "Nova visita avulsa" }];

  if (locais.length === 0) {
    return (
      <Page largura="form">
        <PageHeader migalhas={migalhas} titulo="Nova visita avulsa" />
        <EmptyState
          icone={CalendarDays}
          titulo="Nenhum PMOC emitido."
          descricao="A visita avulsa usa as ocorrências de um PMOC emitido."
        />
      </Page>
    );
  }

  return (
    <Page largura="form">
      <PageHeader migalhas={migalhas} titulo="Nova visita avulsa" />
      <Card titulo="Local e mês de referência">
        <form method="get" className="flex flex-col gap-4 md:flex-row md:items-end">
          <Field id="local" label="Local" className="md:flex-1">
            <Select name="local" defaultValue={local?.localId ?? ""}>
              <option value="">Selecione</option>
              {locais.map((l) => (
                <option key={l.localId} value={l.localId}>
                  {l.clienteNome} – {l.localCodigo} {l.localNome}
                </option>
              ))}
            </Select>
          </Field>
          {local && (
            <Field id="mes" label="Mês de referência" className="md:w-48">
              <Select name="mes" defaultValue={mes ? String(mes.indice) : ""}>
                <option value="">Selecione</option>
                {local.meses.map((m) => (
                  <option key={m.indice} value={m.indice}>
                    {mesDeReferencia(m.referencia)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <button type="submit" className={buttonClasses({ variant: "secondary" })}>
            Continuar
          </button>
        </form>
      </Card>

      {local &&
        mes &&
        (itens.length === 0 ? (
          <EmptyState
            icone={CalendarDays}
            titulo="Todas as ocorrências deste mês já estão em uma visita."
            descricao="Para separar parte delas, use “Dividir visita” na visita do mês."
            acao={
              <Link
                href={`/adm/agenda?local=${local.localId}`}
                className={buttonClasses({ variant: "secondary" })}
              >
                Ver a agenda do local
              </Link>
            }
          />
        ) : (
          <NovaVisitaAvulsa
            key={`${local.localId}-${mes.indice}`}
            localId={local.localId}
            indice={mes.indice}
            itens={itens}
          />
        ))}
    </Page>
  );
}
