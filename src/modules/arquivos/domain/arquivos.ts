/** Regras puras de arquivo enviado (06 SEG-50 a SEG-53). Sem banco nem Storage. */
import { FOTO, MENSAGEM_FOTO } from "@/lib/execucao";

interface TipoAceito {
  ext: string;
  /** SEG-53: primeiros bytes do formato. */
  assinatura: readonly number[];
}

interface RegraFinalidade {
  /** SEG-51: tipos aceitos (SVG proibido). */
  tipos: Readonly<Record<string, TipoAceito>>;
  /** SEG-52 [A VALIDAR]. */
  tamanhoMax: number;
  /** Mensagem do tipo ou tamanho não aceito. */
  mensagem: string;
}

const PNG: TipoAceito = { ext: "png", assinatura: [0x89, 0x50, 0x4e, 0x47] };
const JPEG: TipoAceito = { ext: "jpg", assinatura: [0xff, 0xd8, 0xff] };
/** "RIFF"; os bytes 8 a 11 ("WEBP") são conferidos em `assinaturaConfere`. */
const WEBP: TipoAceito = { ext: "webp", assinatura: [0x52, 0x49, 0x46, 0x46] };

/** Finalidades com envio pelo navegador. As demais (PDF manual) entram com as etapas delas. */
export const FINALIDADES = {
  LOGO_EMPRESA: {
    tipos: { "image/png": PNG, "image/jpeg": JPEG },
    tamanhoMax: 2 * 1024 * 1024,
    mensagem: "Envie uma imagem PNG ou JPEG de até 2 MB.", // E-02.2
  },
  /** RN-185, AF-17: o app envia JPEG; PNG e WebP ficam aceitos como a regra diz. */
  FOTO: {
    tipos: { "image/jpeg": JPEG, "image/png": PNG, "image/webp": WEBP },
    tamanhoMax: FOTO.bytesMaximos,
    mensagem: MENSAGEM_FOTO.FORMATO,
  },
} as const satisfies Record<string, RegraFinalidade>;

export type Finalidade = keyof typeof FINALIDADES;

/** Prazo da URL de envio [A VALIDAR] (05 §3.7 não fixa; o de leitura é 5 min). */
export const PRAZO_ENVIO_S = 10 * 60;

export const SHA256 = /^[0-9a-f]{64}$/;

/** SEG-51 / SEG-52: `null` se aceito; senão a mensagem. */
export function conferirEnvio(f: Finalidade, mime: string, tamanho: number): string | null {
  const r: RegraFinalidade = FINALIDADES[f];
  return r.tipos[mime] && tamanho > 0 && tamanho <= r.tamanhoMax ? null : r.mensagem;
}

/** SEG-50: `{kind}/{yyyy}/{mm}/{uuid}.{ext}`; o nome original nunca entra na chave. */
export function chaveDoObjeto(f: Finalidade, mime: string, agora: Date, uuid: string): string {
  const r: RegraFinalidade = FINALIDADES[f];
  const ext = r.tipos[mime]?.ext;
  if (!ext) throw new Error("Tipo de arquivo não aceito.");
  const mes = String(agora.getUTCMonth() + 1).padStart(2, "0");
  return `${f.toLowerCase()}/${agora.getUTCFullYear()}/${mes}/${uuid}.${ext}`;
}

/**
 * PNG bem formado: assinatura completa, 1º bloco `IHDR` de 13 bytes e blocos encadeados até o `IEND`
 * sem passar do fim (o que vier depois do `IEND` é ignorado, como no decodificador). O tamanho do
 * bloco é lido sem sinal e cada passo avança ≥ 12 bytes: a leitura sempre termina. Motivo: o png-js
 * 2.0.0 do @react-pdf lê esse tamanho com sinal e entra em laço infinito em arquivo malformado, o
 * que travaria a emissão do PDF até o limite da função.
 */
export function pngBemFormado(bytes: Uint8Array): boolean {
  const ASSINATURA = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 8 + 25 + 12 || !ASSINATURA.every((b, i) => bytes[i] === b)) return false;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tipo = (p: number) => String.fromCharCode(...bytes.subarray(p, p + 4));
  let pos = 8;
  let primeiro = true;
  while (pos + 12 <= bytes.length) {
    const tamanho = dv.getUint32(pos); // sem sinal (big-endian)
    const t = tipo(pos + 4);
    const proximo = pos + 12 + tamanho;
    if (proximo > bytes.length) return false;
    if (primeiro && (t !== "IHDR" || tamanho !== 13)) return false;
    if (t === "IEND") return true;
    primeiro = false;
    pos = proximo;
  }
  return false;
}

/** SEG-53: os primeiros bytes conferem com o formato declarado; PNG também precisa ser bem formado. */
export function assinaturaConfere(f: Finalidade, mime: string, bytes: Uint8Array): boolean {
  const r: RegraFinalidade = FINALIDADES[f];
  const a = r.tipos[mime]?.assinatura;
  if (!a?.every((b, i) => bytes[i] === b)) return false;
  if (mime === "image/webp") return String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP";
  return mime === "image/png" ? pngBemFormado(bytes) : true;
}

/**
 * Arquivos gravados pelo servidor (sem envio direto do navegador ao armazenamento), por `file_kind`
 * (03 `stored_file`). A imagem da assinatura do comprovante chega no corpo do `push` (AF-10).
 */
export const GERADOS = {
  PMOC_PDF: { mime: "application/pdf", ext: "pdf" },
  COMPROVANTE_PDF: { mime: "application/pdf", ext: "pdf" },
  COMPROVANTE_ASSINATURA_IMG: { mime: "image/png", ext: "png" },
  /** PDF do relatório enviado para assinatura (RN-127; 03 `visit_report_version.pdf_file_id`). */
  RELATORIO_PDF: { mime: "application/pdf", ext: "pdf" },
  /** PDF final com a página de evidências da assinatura do cliente (RN-125; 03 `client_signed_pdf_file_id`). */
  PMOC_PDF_ASSINADO_CLIENTE: { mime: "application/pdf", ext: "pdf" },
  RELATORIO_PDF_ASSINADO_CLIENTE: { mime: "application/pdf", ext: "pdf" },
  /** Ficha atualizada do PMOC, sem assinatura (RN-131; 03 `pmoc_ficha_export`). */
  FICHA_ATUALIZADA_PDF: { mime: "application/pdf", ext: "pdf" },
} as const;

export type ArquivoGerado = keyof typeof GERADOS;

/** SEG-50: a mesma forma de chave dos enviados, `{kind}/{yyyy}/{mm}/{uuid}.{ext}`. */
export function chaveDoArquivoGerado(k: ArquivoGerado, agora: Date, uuid: string): string {
  const mes = String(agora.getUTCMonth() + 1).padStart(2, "0");
  return `${k.toLowerCase()}/${agora.getUTCFullYear()}/${mes}/${uuid}.${GERADOS[k].ext}`;
}
