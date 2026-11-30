/** Codificador PNG mínimo (RGB, 8 bits) para os ícones do spike e a foto de teste, sem dependência. */
import { crc32, deflateSync } from "node:zlib";

function bloco(tipo: string, dados: Buffer): Buffer {
  const tam = Buffer.alloc(4);
  tam.writeUInt32BE(dados.length);
  const corpo = Buffer.concat([Buffer.from(tipo, "ascii"), dados]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(corpo));
  return Buffer.concat([tam, corpo, crc]);
}

export function png(w: number, h: number, cor: (x: number, y: number) => [number, number, number]) {
  const linha = 1 + w * 3;
  const bruto = Buffer.alloc(linha * h);
  for (let y = 0; y < h; y++) {
    bruto[y * linha] = 0; // filtro "None"
    for (let x = 0; x < w; x++) {
      const [r, g, b] = cor(x, y);
      const i = y * linha + 1 + x * 3;
      bruto[i] = r;
      bruto[i + 1] = g;
      bruto[i + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bits por canal
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    bloco("IHDR", ihdr),
    bloco("IDAT", deflateSync(bruto)),
    bloco("IEND", Buffer.alloc(0)),
  ]);
}

/** Ícone do spike: fundo verde com um anel branco. */
export function icone(lado: number): Buffer {
  const c = lado / 2;
  return png(lado, lado, (x, y) => {
    const d = Math.hypot(x + 0.5 - c, y + 0.5 - c) / lado;
    return d > 0.2 && d < 0.3 ? [255, 255, 255] : [15, 92, 76];
  });
}
