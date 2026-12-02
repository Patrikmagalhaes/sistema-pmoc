/** Pedidos de titular (TL-140; 06 §2.5; 03 `data_subject_request`; AF-16). Regras puras. */

export const TIPOS_DE_PEDIDO = [
  "CONFIRMACAO_ACESSO",
  "CORRECAO",
  "ANONIMIZACAO_ELIMINACAO",
  "INFORMACAO_COMPARTILHAMENTO",
  "PORTABILIDADE",
] as const;
export type TipoDePedido = (typeof TIPOS_DE_PEDIDO)[number];

export type SituacaoDoPedido = "ABERTO" | "CONCLUIDO" | "RECUSADO";

/**
 * 03 `due_on` / 06 LG-20: `received_on` + 15 dias [A VALIDAR – advogado]. Prazos normais da LGPD
 * enquanto OP-Q1 (ME/EPP, prazo em dobro) não for respondida (`docs/auditoria-final.md` §6).
 */
export const PRAZO_DO_PEDIDO_DIAS = 15;

/** TL-140 "Prazo": pedido `ABERTO` a 3 dias ou menos de `due_on` aparece destacado. */
export const DIAS_PARA_DESTACAR = 3;

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** `YYYY-MM-DD` + `dias` (calendário, sem fuso). */
export function somarDias(data: string, dias: number): string {
  const d = new Date(`${data}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

export const prazoDoPedido = (recebidoEm: string) => somarDias(recebidoEm, PRAZO_DO_PEDIDO_DIAS);

/** Destaque do TL-140: aberto e com o prazo em até 3 dias (inclui os já vencidos). */
export function pedidoEmDestaque(
  p: { situacao: SituacaoDoPedido; prazo: string },
  hoje: string,
): boolean {
  return p.situacao === "ABERTO" && p.prazo <= somarDias(hoje, DIAS_PARA_DESTACAR);
}

export interface NovoPedido {
  nome: string;
  email: string;
  tipo: string;
  recebidoEm: string;
}

export type CampoDoPedido = keyof NovoPedido;

/** TL-140 "Registrar pedido": campos obrigatórios, e-mail em formato válido, data não futura. */
export function errosDoPedido(p: NovoPedido, hoje: string): Partial<Record<CampoDoPedido, string>> {
  const e: Partial<Record<CampoDoPedido, string>> = {};
  if (!p.nome.trim()) e.nome = "Informe o nome do titular.";
  if (!p.email.trim()) e.email = "Informe o e-mail.";
  else if (!EMAIL.test(p.email.trim())) e.email = "E-mail inválido.";
  if (!(TIPOS_DE_PEDIDO as readonly string[]).includes(p.tipo)) e.tipo = "Escolha o tipo.";
  if (!DATA.test(p.recebidoEm)) e.recebidoEm = "Informe a data do pedido.";
  else if (p.recebidoEm > hoje) e.recebidoEm = "A data não pode ser futura.";
  return e;
}
