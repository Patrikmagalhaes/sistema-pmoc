/**
 * Fotos no aparelho (RN-185; RNF-11; PW-05; 05 §6.7 e §6.10): qualquer formato que o navegador abra
 * (no iPhone, inclusive HEIC) vira JPEG com o lado maior e a qualidade de `FOTO` [A VALIDAR], mais
 * uma miniatura pequena que fica até a visita sair do aparelho. Código do spike S-06
 * (`tests/spikes/s06/pagina/fotos.ts`), trazido para cá na Etapa 6.
 */
import { FOTO } from "@/lib/execucao";

/**
 * Miniatura da grade do TL-203 (96×96 px, doc 08 `PhotoCapture`) com folga para tela de alta
 * densidade; ~20 KB (05 §6.7). Implementação.
 */
export const MINIATURA = { ladoMaior: 320, qualidade: 0.6 } as const;

/** Tamanho final mantendo a proporção; nunca amplia. */
export function dimensoesFinais(w: number, h: number, ladoMaior: number = FOTO.ladoMaior) {
  const escala = Math.min(1, ladoMaior / Math.max(w, h));
  return {
    largura: Math.max(1, Math.round(w * escala)),
    altura: Math.max(1, Math.round(h * escala)),
  };
}

type Fonte = { desenho: CanvasImageSource; w: number; h: number; liberar: () => void };

/** O aparelho não abriu a imagem (formato que o navegador não decodifica). */
export class ImagemIlegivel extends Error {}

async function decodificar(arquivo: Blob): Promise<Fonte> {
  try {
    // `from-image` aplica a orientação do EXIF (foto em pé continua em pé).
    const bmp = await createImageBitmap(arquivo, { imageOrientation: "from-image" });
    return { desenho: bmp, w: bmp.width, h: bmp.height, liberar: () => bmp.close() };
  } catch {
    // Safari antigo não abre alguns formatos em createImageBitmap; <img> usa o decodificador do sistema.
    const url = URL.createObjectURL(arquivo);
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch (e) {
      URL.revokeObjectURL(url);
      throw new ImagemIlegivel(arquivo.type || "tipo desconhecido", { cause: e });
    }
    return {
      desenho: img,
      w: img.naturalWidth,
      h: img.naturalHeight,
      liberar: () => URL.revokeObjectURL(url),
    };
  }
}

async function redesenhar(fonte: Fonte, ladoMaior: number, qualidade: number): Promise<Blob> {
  const { largura, altura } = dimensoesFinais(fonte.w, fonte.h, ladoMaior);
  const canvas = document.createElement("canvas");
  canvas.width = largura;
  canvas.height = altura;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D indisponível");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(fonte.desenho, 0, 0, largura, altura);
    return await new Promise<Blob>((ok, falha) =>
      canvas.toBlob(
        (b) => (b ? ok(b) : falha(new Error("toBlob devolveu vazio"))),
        FOTO.tipoGerado,
        qualidade,
      ),
    );
  } finally {
    // O iOS só devolve a memória do canvas quando ele encolhe; sem isso, várias fotos seguidas estouram.
    canvas.width = 0;
    canvas.height = 0;
  }
}

export interface FotoPreparada {
  /** JPEG comprimido que vai ao servidor. */
  arquivo: Blob;
  miniatura: Blob;
  sha256: string;
}

/** Converte a foto escolhida (câmera ou galeria) e gera a miniatura e o `sha256` do envio. */
export async function prepararFoto(original: Blob): Promise<FotoPreparada> {
  const fonte = await decodificar(original);
  let arquivo: Blob;
  try {
    arquivo = await redesenhar(fonte, FOTO.ladoMaior, FOTO.qualidade);
  } finally {
    fonte.liberar();
  }
  // A miniatura sai do JPEG já reduzido: decodificar 1600 px gasta menos memória que o original.
  const reduzida = await decodificar(arquivo);
  let miniatura: Blob;
  try {
    miniatura = await redesenhar(reduzida, MINIATURA.ladoMaior, MINIATURA.qualidade);
  } finally {
    reduzida.liberar();
  }
  return { arquivo, miniatura, sha256: await sha256Hex(arquivo) };
}

export async function sha256Hex(blob: Blob): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, "0")).join("");
}
