/**
 * Rótulos (UI) da TL-140. Os tipos seguem os nomes dos direitos do doc 06 §2.5 (LG-20 a LG-24); o
 * doc 04 não traz rótulo para `data_subject_request_type`.
 */
export const ROTULO_TIPO_DE_PEDIDO: Record<string, string> = {
  CONFIRMACAO_ACESSO: "Confirmação e acesso",
  CORRECAO: "Correção",
  ANONIMIZACAO_ELIMINACAO: "Anonimização, bloqueio ou eliminação",
  INFORMACAO_COMPARTILHAMENTO: "Informação sobre compartilhamento",
  PORTABILIDADE: "Portabilidade",
};
