/**
 * Spike S-06: conversão da foto no aparelho (RN-185; RNF-11; 05 §6.7 e §6.10). Qualquer formato que o
 * navegador decodifique (no iPhone, inclusive HEIC) vira JPEG com lado maior de 1600 px e qualidade 0,7.
 * Se o S-06 aprovar, este arquivo vai para `src/pwa/photos.ts` na Etapa 6.
 */

/** [A VALIDAR] em 05 §6.7: valores isolados aqui para mudar num lugar só. */
export const FOTO = { ladoMaior: 1600, qualidade: 0.7 } as const;

export interface FotoConvertida {
  blob: Blob;
  largura: number;
  altura: number;
  /** Qual caminho de decodificação funcionou; o S-06 registra isso por aparelho. */
  metodo: "createImageBitmap" | "img";
  ms: number;
}

/** Tamanho final mantendo a proporção; nunca amplia. */
export function dimensoesFinais(w: number, h: number, ladoMaior: number = FOTO.ladoMaior) {
  const escala = Math.min(1, ladoMaior / Math.max(w, h));
  return {
    largura: Math.max(1, Math.round(w * escala)),
    altura: Math.max(1, Math.round(h * escala)),
  };
}

type Fonte = { desenho: CanvasImageSource; w: number; h: number; liberar: () => void };

async function decodificar(arquivo: Blob): Promise<Fonte & { metodo: FotoConvertida["metodo"] }> {
  try {
    // `from-image` aplica a orientação do EXIF (foto em pé continua em pé).
    const bmp = await createImageBitmap(arquivo, { imageOrientation: "from-image" });
    return {
      desenho: bmp,
      w: bmp.width,
      h: bmp.height,
      liberar: () => bmp.close(),
      metodo: "createImageBitmap",
    };
  } catch {
    // Safari antigo não decodifica alguns formatos em createImageBitmap; <img> usa o decodificador do sistema.
    const url = URL.createObjectURL(arquivo);
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch (e) {
      URL.revokeObjectURL(url);
      throw new Error(
        `O aparelho não conseguiu abrir a imagem (${arquivo.type || "tipo desconhecido"})`,
        {
          cause: e,
        },
      );
    }
    return {
      desenho: img,
      w: img.naturalWidth,
      h: img.naturalHeight,
      liberar: () => URL.revokeObjectURL(url),
      metodo: "img",
    };
  }
}

export async function converterParaJpeg(arquivo: Blob): Promise<FotoConvertida> {
  const inicio = performance.now();
  const fonte = await decodificar(arquivo);
  const { largura, altura } = dimensoesFinais(fonte.w, fonte.h);
  const canvas = document.createElement("canvas");
  canvas.width = largura;
  canvas.height = altura;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D indisponível");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(fonte.desenho, 0, 0, largura, altura);
    const blob = await new Promise<Blob>((ok, falha) =>
      canvas.toBlob(
        (b) => (b ? ok(b) : falha(new Error("toBlob devolveu vazio"))),
        "image/jpeg",
        FOTO.qualidade,
      ),
    );
    return {
      blob,
      largura,
      altura,
      metodo: fonte.metodo,
      ms: Math.round(performance.now() - inicio),
    };
  } finally {
    fonte.liberar();
    // O iOS só devolve a memória do canvas quando ele encolhe; sem isso, várias fotos seguidas estouram.
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function sha256Hex(blob: Blob): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, "0")).join("");
}
