/**
 * Leitura das visitas guardadas no aparelho para as telas (TL-200, TL-201): ordem, "Atrasada"
 * (RN-109), endereço e atividades por equipamento. Regras puras, sem banco nem rede.
 */
import { visitaAtrasada } from "@/lib/agenda";
import { hojeEmSaoPaulo } from "@/lib/hoje";
import { estadoNoAparelho } from "./acoes";
import type { VisitaNoAparelho } from "./db";

type Local = VisitaNoAparelho["local"];

/** TL-200 "Próximas": `AGENDADA` e `EM_ANDAMENTO`, por data e horário (FL-11 passo 1). */
export function proximas(visitas: readonly VisitaNoAparelho[]): VisitaNoAparelho[] {
  return visitas
    .filter((v) => {
      const e = estadoNoAparelho(v);
      return e === "AGENDADA" || e === "EM_ANDAMENTO";
    })
    .sort(
      (a, b) =>
        a.agenda.data.localeCompare(b.agenda.data) ||
        (a.agenda.horario ?? "99:99").localeCompare(b.agenda.horario ?? "99:99") ||
        a.id.localeCompare(b.id),
    );
}

/** Dia do início em São Paulo: o do servidor ou, ainda não enviado, o do aparelho. */
export function diaDoInicio(v: VisitaNoAparelho): string | null {
  const inicio = v.iniciadaEm ?? v.iniciadaNoAparelhoEm;
  return inicio ? hojeEmSaoPaulo(new Date(inicio)) : null;
}

/** RN-109 com os dados do aparelho (etiqueta "Atrasada", doc 08 FE-H1.2). */
export const atrasada = (v: VisitaNoAparelho, hoje: string) =>
  visitaAtrasada(estadoNoAparelho(v), v.agenda.data, diaDoInicio(v), hoje);

const numero = (l: Local) => l.numero ?? "s/n";

/** TL-200: "Rua X, 100 – Bairro, Cidade". */
export function enderecoResumido(l: Local): string {
  const rua = `${l.logradouro}, ${numero(l)}`;
  return [rua, [l.bairro, l.cidade].filter(Boolean).join(", ")].join(" – ");
}

/** TL-201 e comprovante: "Rua X, 100, Sala 2, Bairro, Cidade/UF, CEP 00000-000". */
export function enderecoCompleto(l: Local): string {
  const cep = l.cep.length === 8 ? `CEP ${l.cep.slice(0, 5)}-${l.cep.slice(5)}` : null;
  return [l.logradouro, numero(l), l.complemento, l.bairro, `${l.cidade}/${l.uf}`, cep]
    .filter((x) => x !== null && x !== "")
    .join(", ");
}

/**
 * TL-201 "Abrir endereço no mapa" (UI) [A VALIDAR]: busca do endereço no Google Maps, que abre o
 * app de mapas instalado ou o navegador. Trocar só aqui.
 */
export const urlDoMapa = (l: Local) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(enderecoCompleto(l))}`;

/** Atividades de cada equipamento, na ordem recebida (RN-051). */
export function atividadesPorEquipamento(
  v: VisitaNoAparelho,
): Map<string, VisitaNoAparelho["atividades"]> {
  const m = new Map<string, VisitaNoAparelho["atividades"]>();
  for (const a of v.atividades) {
    const lista = m.get(a.equipamentoId) ?? [];
    lista.push(a);
    m.set(a.equipamentoId, lista);
  }
  return m;
}
