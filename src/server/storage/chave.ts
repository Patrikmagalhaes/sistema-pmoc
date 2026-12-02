/** SEG-50: a chave vem do servidor (`{kind}/{yyyy}/{mm}/{uuid}.{ext}`); nada fora disso vira caminho. */
export const FORMATO_CHAVE = /^[a-z_]+\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.[a-z0-9]{2,4}$/;
