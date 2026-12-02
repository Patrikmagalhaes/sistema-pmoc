import "server-only";
import { renderToBuffer } from "@react-pdf/renderer";
import { DocumentoDoTitular, type PdfDoTitular } from "./documento";

export type { PdfDoTitular, SecaoDoTitular } from "./documento";

/** 06 LG-20: PDF simples da exportação do titular. Síncrono, como os demais PDFs (A2 a). */
export function gerarPdfDoTitular(d: PdfDoTitular): Promise<Buffer> {
  return renderToBuffer(<DocumentoDoTitular d={d} />);
}
