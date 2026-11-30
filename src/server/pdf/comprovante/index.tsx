import "server-only";
import { renderToBuffer } from "@react-pdf/renderer";
import { DocumentoComprovante, type EntradaPdfComprovante } from "./documento";

export type { EntradaPdfComprovante } from "./documento";

/** PDF do comprovante, gerado ao receber, na mesma requisição (05 §6.9; RN-188). */
export function gerarPdfComprovante(e: EntradaPdfComprovante): Promise<Buffer> {
  return renderToBuffer(<DocumentoComprovante e={e} />);
}
