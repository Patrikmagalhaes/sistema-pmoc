/**
 * O que cada tela do relatório oferece em cada estado da versão atual (doc 02 §7.6; FL-12, FL-14;
 * TL-133, TL-205; RN-127, RN-129, RN-130, RN-133, RN-167). A conexão (E-12.4) é da tela do app.
 */
import { LIMITE_POR_VERSAO } from "./ia";

/** `PAINEL` = TL-133 (ADM); `APP` = TL-205 (técnico). */
export type Canal = "PAINEL" | "APP";

export type EstadoDaVersao = "RASCUNHO" | "AGUARDANDO_ASSINATURA" | "ASSINADO_CLIENTE";

export interface AcoesDoRelatorio {
  gerar: boolean;
  editar: boolean;
  previsualizar: boolean;
  enviar: boolean;
  baixarPdf: boolean;
  retirar: boolean;
  registrarObservacao: boolean;
  criarNovaVersao: boolean;
}

const NENHUMA: AcoesDoRelatorio = {
  gerar: false,
  editar: false,
  previsualizar: false,
  enviar: false,
  baixarPdf: false,
  retirar: false,
  registrarObservacao: false,
  criarNovaVersao: false,
};

export function acoesDoRelatorio(a: {
  canal: Canal;
  /** RN-167: o técnico só escreve no relatório da visita que finalizou (E-12.8: só leitura). */
  escreve: boolean;
  /** `null`: visita ainda não registrada, sem relatório (TL-133 "Visita não registrada"). */
  estado: EstadoDaVersao | null;
  geracoes: number;
}): AcoesDoRelatorio {
  if (a.estado === null) return NENHUMA;
  const enviado = a.estado !== "RASCUNHO";
  if (!a.escreve) return { ...NENHUMA, baixarPdf: enviado };
  if (a.estado === "RASCUNHO") {
    return {
      ...NENHUMA,
      gerar: a.geracoes < LIMITE_POR_VERSAO,
      editar: true,
      previsualizar: true,
      enviar: true,
    };
  }
  const painel = a.canal === "PAINEL";
  return {
    ...NENHUMA,
    baixarPdf: true,
    retirar: painel && a.estado === "AGUARDANDO_ASSINATURA",
    registrarObservacao: painel && a.estado === "AGUARDANDO_ASSINATURA",
    criarNovaVersao: painel && a.estado === "ASSINADO_CLIENTE",
  };
}
