/**
 * Comprovante de visita no aparelho (TL-206; RN-189; 05 §6.9; AF-10): o conteúdo exibido ao
 * responsável é montado dos registros locais (`montarConteudoDoComprovante`) e resumido em `sha256`
 * sobre o JSON canônico, o mesmo texto que o servidor confere. Funciona sem conexão.
 */
import {
  type ConteudoDoComprovante,
  montarConteudoDoComprovante,
  textoDoComprovante,
} from "@/lib/comprovante";
import { aRegistrar } from "@/lib/execucao";
import type { DadosDaExecucao } from "./execucao";
import { sha256Hex } from "./photos";
import { enderecoCompleto } from "./visitas";

/**
 * 05 §6.9: data, início e fim, técnico, local, equipamentos atendidos com OK/NOK por atividade e
 * quantidade de fotos. Só as ocorrências que o técnico registra (as resolvidas pelo escritório e as
 * fora do plano não são dele). `fim` = hora do aparelho ao abrir o comprovante.
 */
export function conteudoDoComprovante(
  d: DadosDaExecucao,
  tecnico: string,
  fim: Date,
): ConteudoDoComprovante {
  const v = d.visita;
  return montarConteudoDoComprovante({
    visitaId: v.id,
    inicio: v.iniciadaEm ?? v.iniciadaNoAparelhoEm ?? fim.toISOString(),
    fim: fim.toISOString(),
    tecnico,
    local: { codigo: v.local.codigo, nome: v.local.nome, endereco: enderecoCompleto(v.local) },
    equipamentos: v.equipamentos,
    atividades: v.atividades.filter((a) => aRegistrar(a.estado)),
    registros: new Map(d.registros.map((r) => [r.ocorrenciaId, r])),
    fotos: d.fotos.filter((f) => !f.excluida).length,
  });
}

/** `sha256` do texto canônico (UTF-8), como o servidor calcula. */
export const sha256DoConteudo = (c: ConteudoDoComprovante) =>
  sha256Hex(new Blob([textoDoComprovante(c)]));

/** Imagem da assinatura em base64, como vai no `push` (`assinaturaPng`). */
export async function base64DoBlob(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binario = "";
  const passo = 0x8000; // em partes: `fromCharCode` com milhares de argumentos estoura a pilha
  for (let i = 0; i < bytes.length; i += passo) {
    binario += String.fromCharCode(...bytes.subarray(i, i + passo));
  }
  return btoa(binario);
}
