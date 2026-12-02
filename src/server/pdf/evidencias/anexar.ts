import "server-only";

/**
 * PDF final da assinatura do cliente (RN-125; ADR-08; 06 INT-12). Decisão do usuário de 02/12/2026:
 * as páginas de evidências entram por **update incremental** (ISO 32000-1 §7.5.6) no PDF aceito, que
 * fica intacto no começo do arquivo final. No PMOC, a assinatura PAdES do RT continua válida para a
 * revisão que ela cobre; o validador mostra que houve alteração depois dela (as páginas acrescentadas).
 *
 * As páginas vêm de um segundo PDF, desenhado pelo @react-pdf/renderer com as fontes padrão. Os
 * objetos alcançáveis a partir de cada página (conteúdo, recursos, fontes) são copiados com números
 * novos, a partir do `/Size` do original; a árvore `/Pages` da raiz ganha as páginas no fim.
 *
 * Aceita o PDF do @react-pdf/renderer com ou sem updates anteriores (o do RT, `campo-assinatura.ts`):
 * tabelas xref clássicas, sem object streams. Outro formato é recusado, em vez de produzir um arquivo
 * inválido.
 */

export class ErroAnexoPdf extends Error {}

const latin = (b: Buffer) => b.toString("latin1");

interface Revisoes {
  /** Deslocamento de cada objeto na revisão mais recente (número → posição). */
  offsets: Map<number, number>;
  tamanho: number;
  raiz: number;
  info: string | null;
  id: string | null;
  ultimoXref: number;
}

/** Uma seção xref clássica e o trailer que a segue. */
function lerSecao(pdf: string, inicio: number, offsets: Map<number, number>): string {
  if (!pdf.startsWith("xref", inicio)) {
    throw new ErroAnexoPdf("PDF com xref em stream não é aceito.");
  }
  const tr = pdf.indexOf("trailer", inicio);
  if (tr < 0) throw new ErroAnexoPdf("PDF sem trailer.");
  const linhas = pdf
    .slice(inicio + 4, tr)
    .trim()
    .split(/\r?\n|\r/);
  for (let i = 0; i < linhas.length; ) {
    const [ini, qtd] = (linhas[i] ?? "").trim().split(/\s+/).map(Number) as [number, number];
    if (!Number.isInteger(ini) || !Number.isInteger(qtd)) {
      throw new ErroAnexoPdf("Tabela xref fora do formato esperado.");
    }
    i++;
    for (let k = 0; k < qtd; k++, i++) {
      const [pos, , tipo] = (linhas[i] ?? "").trim().split(/\s+/);
      // A revisão mais nova é lida primeiro: o que já está no mapa prevalece.
      if (!offsets.has(ini + k)) offsets.set(ini + k, tipo === "n" ? Number(pos) : -1);
    }
  }
  const fim = pdf.indexOf("startxref", tr);
  return pdf.slice(tr, fim < 0 ? undefined : fim);
}

/** Percorre as revisões pela cadeia de `/Prev`, da mais nova para a mais antiga. */
function lerRevisoes(pdf: string): Revisoes {
  const sx = pdf.lastIndexOf("startxref");
  const ultimoXref = Number(/startxref\s+(\d+)/.exec(pdf.slice(sx))?.[1]);
  if (sx < 0 || !Number.isInteger(ultimoXref)) throw new ErroAnexoPdf("PDF sem startxref.");
  const offsets = new Map<number, number>();
  const trailer = lerSecao(pdf, ultimoXref, offsets);
  let prev = /\/Prev\s+(\d+)/.exec(trailer)?.[1];
  for (let n = 0; prev !== undefined; n++) {
    if (n > 64) throw new ErroAnexoPdf("Cadeia de revisões longa demais.");
    const t = lerSecao(pdf, Number(prev), offsets);
    prev = /\/Prev\s+(\d+)/.exec(t)?.[1];
  }
  for (const [k, v] of offsets) if (v < 0) offsets.delete(k);
  const tamanho = Number(/\/Size\s+(\d+)/.exec(trailer)?.[1]);
  const raiz = Number(/\/Root\s+(\d+)\s+0\s+R/.exec(trailer)?.[1]);
  if (!tamanho || !raiz) throw new ErroAnexoPdf("Trailer do PDF fora do formato esperado.");
  return {
    offsets,
    tamanho,
    raiz,
    info: /\/Info\s+(\d+\s+\d+\s+R)/.exec(trailer)?.[1] ?? null,
    id: /\/ID\s*(\[[^\]]*\])/.exec(trailer)?.[1] ?? null,
    ultimoXref,
  };
}

/** Fim de uma string literal `( … )` que começa em `i`, com parênteses aninhados e escapes. */
function fimDaString(s: string, i: number): number {
  let nivel = 0;
  for (let k = i; k < s.length; k++) {
    const c = s[k];
    if (c === "\\") k++;
    else if (c === "(") nivel++;
    else if (c === ")" && --nivel === 0) return k + 1;
  }
  throw new ErroAnexoPdf("String do PDF sem fechamento.");
}

/** Fim do dicionário `<< … >>` que começa em `i` (aninhamento, strings e hexadecimais). */
function fimDoDicionario(s: string, i: number): number {
  let nivel = 0;
  for (let k = i; k < s.length; ) {
    if (s.startsWith("<<", k)) {
      nivel++;
      k += 2;
    } else if (s.startsWith(">>", k)) {
      k += 2;
      if (--nivel === 0) return k;
    } else if (s[k] === "<") {
      const f = s.indexOf(">", k);
      if (f < 0) throw new ErroAnexoPdf("String hexadecimal sem fechamento.");
      k = f + 1;
    } else if (s[k] === "(") {
      k = fimDaString(s, k);
    } else {
      k++;
    }
  }
  throw new ErroAnexoPdf("Dicionário do PDF sem fechamento.");
}

interface Objeto {
  /** Dicionário `<< … >>` ou valor direto (número, array…). */
  valor: string;
  /** Bytes do stream, quando o objeto é um stream. */
  stream: string | null;
}

function lerObjeto(pdf: string, offsets: Map<number, number>, n: number): Objeto {
  const pos = offsets.get(n);
  if (pos === undefined) throw new ErroAnexoPdf(`Objeto ${n} fora da tabela xref.`);
  const cab = new RegExp(`^${n}\\s+0\\s+obj\\s*`).exec(pdf.slice(pos, pos + 32));
  if (!cab) throw new ErroAnexoPdf(`Objeto ${n} não confere.`);
  const ini = pos + cab[0].length;
  if (!pdf.startsWith("<<", ini)) {
    const fim = pdf.indexOf("endobj", ini);
    if (fim < 0) throw new ErroAnexoPdf(`Objeto ${n} sem endobj.`);
    return { valor: pdf.slice(ini, fim).trim(), stream: null };
  }
  const fimDic = fimDoDicionario(pdf, ini);
  const valor = pdf.slice(ini, fimDic);
  const depois = /^\s*stream(\r\n|\n)/.exec(pdf.slice(fimDic, fimDic + 16));
  if (!depois) return { valor, stream: null };
  const tam = /\/Length\s+(\d+)(\s+0\s+R)?/.exec(valor);
  if (!tam) throw new ErroAnexoPdf(`Stream ${n} sem /Length.`);
  const comprimento = tam[2]
    ? Number(lerObjeto(pdf, offsets, Number(tam[1])).valor)
    : Number(tam[1]);
  const inicioDados = fimDic + depois[0].length;
  const stream = pdf.slice(inicioDados, inicioDados + comprimento);
  if (!/^\s*endstream/.test(pdf.slice(inicioDados + comprimento, inicioDados + comprimento + 16))) {
    throw new ErroAnexoPdf(`Stream ${n} com /Length que não confere.`);
  }
  return { valor, stream };
}

/** Aplica `f` a cada referência `n 0 R` fora das strings do valor. */
function trocarReferencias(valor: string, f: (n: number) => string): string {
  let r = "";
  for (let k = 0; k < valor.length; ) {
    if (valor[k] === "(") {
      const fim = fimDaString(valor, k);
      r += valor.slice(k, fim);
      k = fim;
      continue;
    }
    const m = /^(\d+)\s+(\d+)\s+R\b/.exec(valor.slice(k, k + 24));
    if (m && (k === 0 || !/[\d.]/.test(valor[k - 1] as string))) {
      r += f(Number(m[1]));
      k += m[0].length;
      continue;
    }
    r += valor[k];
    k++;
  }
  return r;
}

const referencias = (valor: string) => {
  const ns: number[] = [];
  trocarReferencias(valor, (n) => {
    ns.push(n);
    return "";
  });
  return ns;
};

const semParent = (dic: string) => dic.replace(/\/Parent\s+\d+\s+0\s+R/, "");

/** Páginas da árvore `/Pages`, em ordem. */
function paginasDe(pdf: string, offsets: Map<number, number>, pages: number): number[] {
  const r: number[] = [];
  const visitar = (n: number, nivel: number) => {
    if (nivel > 32) throw new ErroAnexoPdf("Árvore de páginas profunda demais.");
    const { valor } = lerObjeto(pdf, offsets, n);
    if (/\/Type\s*\/Page\b(?!s)/.test(valor)) {
      r.push(n);
      return;
    }
    const kids = /\/Kids\s*\[([^\]]*)\]/.exec(valor);
    if (!kids) throw new ErroAnexoPdf("/Kids fora do formato esperado.");
    for (const k of referencias(kids[1] as string)) visitar(k, nivel + 1);
  };
  visitar(pages, 0);
  return r;
}

function tabelaXref(entradas: Map<number, number>): string {
  const nums = [...entradas.keys()].sort((a, b) => a - b);
  const linha = (pos: number) => `${String(pos).padStart(10, "0")} 00000 n \n`;
  let r = "xref\n0 1\n0000000000 65535 f \n";
  for (let i = 0; i < nums.length; ) {
    let j = i;
    while (j + 1 < nums.length && (nums[j + 1] as number) === (nums[j] as number) + 1) j++;
    r += `${nums[i]} ${j - i + 1}\n`;
    for (let k = i; k <= j; k++) r += linha(entradas.get(nums[k] as number) as number);
    i = j + 1;
  }
  return r;
}

/**
 * Devolve `original` seguido de um update incremental que acrescenta, no fim do documento, todas as
 * páginas de `paginas`. Os bytes de `original` não mudam (o `sha256` do documento aceito continua
 * sendo o dos primeiros `original.length` bytes do arquivo final).
 */
export function anexarPaginas(original: Buffer, paginas: Buffer): Buffer {
  const alvo = latin(original);
  const rev = lerRevisoes(alvo);
  const catalogo = lerObjeto(alvo, rev.offsets, rev.raiz).valor;
  const pagesAlvo = Number(/\/Pages\s+(\d+)\s+0\s+R/.exec(catalogo)?.[1]);
  if (!pagesAlvo) throw new ErroAnexoPdf("Catálogo sem /Pages.");
  const dicPages = lerObjeto(alvo, rev.offsets, pagesAlvo).valor;
  const kids = /\/Kids\s*\[([^\]]*)\]/.exec(dicPages);
  const count = /\/Count\s+(\d+)/.exec(dicPages);
  if (!kids || !count) throw new ErroAnexoPdf("/Pages fora do formato esperado.");

  const fonte = latin(paginas);
  const rf = lerRevisoes(fonte);
  const pagesFonte = Number(
    /\/Pages\s+(\d+)\s+0\s+R/.exec(lerObjeto(fonte, rf.offsets, rf.raiz).valor)?.[1],
  );
  const novasPaginas = paginasDe(fonte, rf.offsets, pagesFonte);
  if (novasPaginas.length === 0) throw new ErroAnexoPdf("PDF de evidências sem página.");

  // Objetos alcançáveis a partir das páginas, sem subir pelo /Parent; numerados a partir do /Size.
  const novoNumero = new Map<number, number>();
  const objetos = new Map<number, Objeto>();
  const fila = [...novasPaginas];
  while (fila.length > 0) {
    const n = fila.shift() as number;
    if (novoNumero.has(n)) continue;
    const o = lerObjeto(fonte, rf.offsets, n);
    if (/\/Type\s*\/(Catalog|Pages)\b/.test(o.valor) && !novasPaginas.includes(n)) {
      throw new ErroAnexoPdf("Página de evidências aponta para fora dela.");
    }
    novoNumero.set(n, rev.tamanho + novoNumero.size);
    objetos.set(n, o);
    fila.push(...referencias(novasPaginas.includes(n) ? semParent(o.valor) : o.valor));
  }
  const renumerar = (v: string) =>
    trocarReferencias(v, (n) => {
      const novo = novoNumero.get(n);
      if (novo === undefined) throw new ErroAnexoPdf(`Referência ${n} sem destino.`);
      return `${novo} 0 R`;
    });

  const pedacos: Buffer[] = [];
  let tamanho = original.length;
  const escrever = (s: string) => {
    const b = Buffer.from(s, "latin1");
    pedacos.push(b);
    tamanho += b.length;
  };
  const entradas = new Map<number, number>();
  // O update começa numa linha nova depois do `%%EOF` anterior.
  if (original[original.length - 1] !== 0x0a) escrever("\n");

  for (const [antigo, o] of objetos) {
    const n = novoNumero.get(antigo) as number;
    entradas.set(n, tamanho);
    const valor = novasPaginas.includes(antigo)
      ? `<<${renumerar(semParent(o.valor)).slice(2, -2)}\n/Parent ${pagesAlvo} 0 R\n>>`
      : renumerar(o.valor);
    if (o.stream === null) escrever(`${n} 0 obj\n${valor}\nendobj\n`);
    else escrever(`${n} 0 obj\n${valor}\nstream\n${o.stream}\nendstream\nendobj\n`);
  }

  const refsNovas = novasPaginas.map((p) => `${novoNumero.get(p)} 0 R`).join(" ");
  const pagesNovo = dicPages
    .replace(/\/Kids\s*\[([^\]]*)\]/, (_, k: string) => `/Kids [${k.trim()} ${refsNovas}]`)
    .replace(/\/Count\s+(\d+)/, `/Count ${Number(count[1]) + novasPaginas.length}`);
  entradas.set(pagesAlvo, tamanho);
  escrever(`${pagesAlvo} 0 obj\n${pagesNovo}\nendobj\n`);

  const inicioXref = tamanho;
  escrever(tabelaXref(entradas));
  escrever(
    [
      "trailer",
      "<<",
      `/Size ${rev.tamanho + novoNumero.size}`,
      `/Root ${rev.raiz} 0 R`,
      ...(rev.info ? [`/Info ${rev.info}`] : []),
      ...(rev.id ? [`/ID ${rev.id}`] : []),
      `/Prev ${rev.ultimoXref}`,
      ">>",
      "startxref",
      String(inicioXref),
      "%%EOF",
      "",
    ].join("\n"),
  );
  return Buffer.concat([original, ...pedacos]);
}
