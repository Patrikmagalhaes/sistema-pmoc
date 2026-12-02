import "server-only";
import { FORMATO_CHAVE } from "./chave";
import type { Armazenamento } from "./index";

/**
 * Supabase Storage (05 §3.7) pela API HTTP, sem biblioteca: bucket **privado**, chave decidida pelo
 * servidor (SEG-50), objeto nunca sobrescrito (`x-upsert: false`, RN-126). Erros sobem só com o
 * status e o código do Storage, nunca a chave secreta.
 */
export interface OpcoesSupabase {
  /** `https://{projeto}.supabase.co` */
  url: string;
  /** Chave secreta (`sb_secret_...`) ou a `service_role` antiga (JWT). */
  chave: string;
  bucket: string;
  fetch?: typeof fetch;
}

export class ErroDoStorage extends Error {
  constructor(
    readonly operacao: string,
    readonly status: number,
    readonly codigo: string | null,
  ) {
    super(`Storage recusou ${operacao} (${status}${codigo ? `, ${codigo}` : ""}).`);
    this.name = "ErroDoStorage";
  }
}

/** Resposta de erro do Storage: o código às vezes vem só no corpo (`statusCode` "404" ou "409"). */
async function codigoDoErro(r: Response): Promise<{ status: string; erro: string | null }> {
  try {
    const c = (await r.json()) as { statusCode?: unknown; error?: unknown };
    return {
      status: typeof c.statusCode === "string" ? c.statusCode : String(r.status),
      erro: typeof c.error === "string" ? c.error.slice(0, 60) : null,
    };
  } catch {
    return { status: String(r.status), erro: null };
  }
}

export function armazenamentoSupabase(o: OpcoesSupabase): Armazenamento {
  const base = `${o.url.replace(/\/+$/, "")}/storage/v1`;
  const f = o.fetch ?? fetch;
  // A chave nova vai só no `apikey`; a antiga (JWT) também no `Authorization`.
  const auth: Record<string, string> = { apikey: o.chave };
  if (o.chave.startsWith("eyJ")) auth.authorization = `Bearer ${o.chave}`;
  const caminho = (chave: string) => {
    if (!FORMATO_CHAVE.test(chave)) throw new Error("Chave de armazenamento inválida.");
    return `${encodeURIComponent(o.bucket)}/${chave}`;
  };
  const falha = async (operacao: string, r: Response) => {
    const c = await codigoDoErro(r);
    return new ErroDoStorage(operacao, r.status, c.erro ?? c.status);
  };

  return {
    async urlDeEnvio(chave) {
      // A validade da URL de envio é a do Supabase (fixa); tamanho e tipo são conferidos na
      // confirmação pelo sha256 e tamanho declarados (SEG-52, SEG-53) e pelo limite do bucket.
      const r = await f(`${base}/object/upload/sign/${caminho(chave)}`, {
        method: "POST",
        headers: { ...auth, "x-upsert": "false" },
      });
      if (!r.ok) throw await falha("a URL de envio", r);
      const { url } = (await r.json()) as { url: string };
      return `${base}${url}`;
    },

    async ler(chave) {
      const r = await f(`${base}/object/authenticated/${caminho(chave)}`, { headers: auth });
      if (r.ok) return Buffer.from(await r.arrayBuffer());
      if (r.status === 404) return null;
      const c = await codigoDoErro(r);
      if (r.status === 400 && c.status === "404") return null;
      throw new ErroDoStorage("a leitura", r.status, c.erro ?? c.status);
    },

    async gravar(chave, bytes, mime) {
      const r = await f(`${base}/object/${caminho(chave)}`, {
        method: "POST",
        headers: { ...auth, "content-type": mime, "x-upsert": "false" },
        body: new Uint8Array(bytes),
      });
      if (!r.ok) throw await falha("a gravação", r); // chave já usada: 409 (RN-126)
    },

    async urlDeLeitura(chave, segundos) {
      const r = await f(`${base}/object/sign/${caminho(chave)}`, {
        method: "POST",
        headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({ expiresIn: segundos }),
      });
      if (!r.ok) throw await falha("a URL de leitura", r);
      const { signedURL } = (await r.json()) as { signedURL: string };
      return `${base}${signedURL}`;
    },
  };
}
