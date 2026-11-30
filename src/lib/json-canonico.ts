/**
 * Serialização canônica de JSON para o `content_sha256` do comprovante (03 §2.11 `visit_receipt`):
 * chaves de objeto em ordem de código Unicode, sem espaços, arrays na ordem original. O aparelho e o
 * servidor calculam o mesmo texto; o hash é feito por quem chama (WebCrypto ou `node:crypto`).
 * Aceita só o que o JSON representa sem ambiguidade: `undefined`, função e número não finito são
 * recusados (em vez de sumirem em silêncio como em `JSON.stringify`).
 */
export function jsonCanonico(valor: unknown): string {
  if (valor === null || typeof valor === "boolean" || typeof valor === "string") {
    return JSON.stringify(valor);
  }
  if (typeof valor === "number") {
    if (!Number.isFinite(valor)) throw new TypeError("Número não finito no JSON canônico.");
    return JSON.stringify(valor);
  }
  if (Array.isArray(valor)) return `[${valor.map(jsonCanonico).join(",")}]`;
  if (typeof valor === "object") {
    const o = valor as Record<string, unknown>;
    const chaves = Object.keys(o).sort();
    return `{${chaves.map((k) => `${JSON.stringify(k)}:${jsonCanonico(o[k])}`).join(",")}}`;
  }
  throw new TypeError(`Valor ${typeof valor} não cabe no JSON canônico.`);
}
