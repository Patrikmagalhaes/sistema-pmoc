import "server-only";
import { renderToBuffer } from "@react-pdf/renderer";
import { DocumentoRelatorio, type EntradaPdfRelatorio } from "./documento";

export type { EntradaPdfRelatorio, ImagemDoPdf } from "./documento";

/** PDF do relatório, gerado na requisição do envio e da prévia (05 MOD-07; decisão A2 a). */
export function gerarPdfRelatorio(e: EntradaPdfRelatorio): Promise<Buffer> {
  return renderToBuffer(<DocumentoRelatorio e={e} />);
}
