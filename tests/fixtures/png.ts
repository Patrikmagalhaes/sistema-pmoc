import { randomBytes } from "node:crypto";

/** PNG 1×1 válido (IHDR, IDAT e IEND). */
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

/**
 * Logo de teste: PNG válido com bytes aleatórios depois do IEND (o decodificador para no IEND), para
 * cada envio ter um SHA-256 diferente. Não usar "assinatura + bytes aleatórios": o png-js 2.0.0 lê o
 * tamanho do bloco com sinal e entra em laço infinito em parte desses arquivos (a emissão do PDF trava).
 */
export const pngDeTeste = () => Buffer.concat([PNG_1X1, randomBytes(16)]);
