/**
 * Conteúdo do comprovante de visita (RN-189; 05 §6.9; TL-206; AF-10): o que o responsável vê e
 * assina, montado no aparelho a partir dos registros locais, gravado em
 * `visit_receipt.content_snapshot` e resumido em `content_sha256` (JSON canônico). O servidor só
 * confere o hash; não recalcula o conteúdo. Sem texto da IA, CPF, cargo nem geolocalização.
 */
import { jsonCanonico } from "./json-canonico";

export interface AtividadeNoComprovante {
  titulo: string;
  resultado: "OK" | "NOK";
  /** RN-193: "requer corretiva" (só com OK). */
  requerCorretiva: boolean;
}

export interface EquipamentoNoComprovante {
  tag: string;
  tipo: string;
  ambiente: string;
  atividades: AtividadeNoComprovante[];
}

export interface ConteudoDoComprovante {
  /** Formato deste objeto; muda se os campos mudarem. */
  formato: 1;
  visitaId: string;
  /** Hora do aparelho no início da visita (ISO). */
  inicio: string;
  /** Hora do aparelho ao abrir o comprovante (ISO). */
  fim: string;
  tecnico: string;
  local: { codigo: string; nome: string; endereco: string };
  equipamentos: EquipamentoNoComprovante[];
  fotos: number;
}

/** Entrada para montar o conteúdo (dados locais da visita). */
export interface DadosParaComprovante {
  visitaId: string;
  inicio: string;
  fim: string;
  tecnico: string;
  local: { codigo: string; nome: string; endereco: string };
  equipamentos: { id: string; tag: string; tipo: string; ambiente: string }[];
  atividades: { ocorrenciaId: string; equipamentoId: string; titulo: string }[];
  registros: ReadonlyMap<string, { resultado: "OK" | "NOK" | null; requerCorretiva: boolean }>;
  fotos: number;
}

/**
 * Equipamentos atendidos = os que têm ao menos uma atividade marcada, na ordem recebida (RN-051);
 * atividade sem marcação não entra (o comprovante só é coletado com zero faltantes, TL-204).
 */
export function montarConteudoDoComprovante(d: DadosParaComprovante): ConteudoDoComprovante {
  const equipamentos: EquipamentoNoComprovante[] = [];
  for (const e of d.equipamentos) {
    const atividades: AtividadeNoComprovante[] = [];
    for (const a of d.atividades) {
      if (a.equipamentoId !== e.id) continue;
      const r = d.registros.get(a.ocorrenciaId);
      if (!r?.resultado) continue;
      atividades.push({
        titulo: a.titulo,
        resultado: r.resultado,
        requerCorretiva: r.resultado === "OK" && r.requerCorretiva,
      });
    }
    if (atividades.length > 0) {
      equipamentos.push({ tag: e.tag, tipo: e.tipo, ambiente: e.ambiente, atividades });
    }
  }
  return {
    formato: 1,
    visitaId: d.visitaId,
    inicio: d.inicio,
    fim: d.fim,
    tecnico: d.tecnico,
    local: d.local,
    equipamentos,
    fotos: d.fotos,
  };
}

/** Texto que entra no `sha256` (o aparelho usa WebCrypto; o servidor, `node:crypto`). */
export const textoDoComprovante = (c: ConteudoDoComprovante) => jsonCanonico(c);

/** TL-206: nome do responsável, 3 a 120 caracteres. */
export const NOME_DO_RESPONSAVEL = { min: 3, max: 120 } as const;

/** Implementação: tamanho máximo da imagem PNG da assinatura (vai em base64 no `push`). */
export const ASSINATURA_BYTES_MAX = 300 * 1024;
