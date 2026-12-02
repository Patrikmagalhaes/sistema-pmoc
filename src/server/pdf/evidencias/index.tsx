import "server-only";
import { renderToBuffer } from "@react-pdf/renderer";
import { anexarPaginas } from "./anexar";
import { type EvidenciasDaAssinatura, PaginaDeEvidencias } from "./documento";

export { ErroAnexoPdf } from "./anexar";
export { dataHoraComFuso, type EvidenciasDaAssinatura } from "./documento";

/**
 * PDF final assinado pelo cliente (RN-125; INT-12): o PDF aceito, intacto, mais a página de
 * evidências por update incremental (decisão do usuário de 02/12/2026). Síncrono (05 J-05).
 */
export async function gerarPdfComEvidencias(
  aceito: Buffer,
  e: EvidenciasDaAssinatura,
): Promise<Buffer> {
  const pagina = await renderToBuffer(<PaginaDeEvidencias e={e} />);
  return anexarPaginas(aceito, pagina);
}
