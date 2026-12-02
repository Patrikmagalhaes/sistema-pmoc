import "server-only";
import type { AssinaturasDeps } from "@/modules/assinaturas";
import { getDatabase } from "./db";
import { gerarPdfComEvidencias } from "./pdf/evidencias";
import { getArmazenamento } from "./storage";

/** Dependências da assinatura do cliente (FL-17): banco, armazenamento e o PDF final (RN-125). */
export function assinaturasDeps(): AssinaturasDeps {
  return {
    db: getDatabase(),
    armazenamento: getArmazenamento(),
    gerarPdfFinal: gerarPdfComEvidencias,
  };
}
