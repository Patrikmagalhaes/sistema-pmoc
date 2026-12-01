/**
 * Regras puras da execução da visita, usadas no aparelho (TL-203, TL-204, offline) e no servidor
 * (sincronização e finalização): o que falta para finalizar (RN-085), rascunho válido (CHECKs de
 * `occurrence_record`, 03 §2.7) e limites de foto (RN-185, AF-17). Sem acesso a banco nem a rede.
 */

export type Resultado = "OK" | "NOK";

/** Limite de texto livre (observações) para proteger o banco e o PDF (implementação). */
export const TEXTO_MAX = 5000;

/** Implementação: tamanho da legenda da foto. */
export const LEGENDA_MAX = 500;
export type NaturezaDaAtividade = "VERIFICACAO" | "MEDICAO";

/** Uma ocorrência ativa da visita, com o que a atividade do plano exige. */
export interface AtividadeDaVisita {
  ocorrenciaId: string;
  equipamentoId: string;
  natureza: NaturezaDaAtividade;
  /** `pmoc_activity.requires_photo` (RN-185; AF-02). */
  exigeFoto: boolean;
}

/** Registro como está no aparelho ou no servidor (`occurrence_record`), rascunho ou não. */
export interface RegistroLocal {
  resultado: Resultado | null;
  valorMedido: number | null;
  requerCorretiva: boolean;
  observacao: string | null;
}

/** Motivos do TL-204 ("sem marcação", "sem valor", ...). */
export type Faltante =
  | "SEM_MARCACAO"
  | "SEM_VALOR"
  | "NOK_SEM_OBSERVACAO"
  | "CORRETIVA_SEM_OBSERVACAO"
  | "SEM_FOTO";

export const MENSAGEM_FALTANTE: Record<Faltante, string> = {
  SEM_MARCACAO: "sem marcação",
  SEM_VALOR: "sem valor",
  NOK_SEM_OBSERVACAO: "NOK sem observação",
  CORRETIVA_SEM_OBSERVACAO: "requer corretiva sem observação",
  SEM_FOTO: "sem foto",
};

/** Mensagens dos campos em erro no TL-203 (E-11.5, E-11.6; RN-193 com o texto da UI). */
export const mensagemDoCampo = {
  valor: (unidade: string | null) => `Informe o valor em ${unidade ?? "unidade do plano"}.`,
  nok: "Descreva por que a atividade não foi efetuada.",
  corretiva: "Descreva o problema encontrado.",
} as const;

const temTexto = (s: string | null | undefined) => (s ?? "").trim() !== "";

/**
 * RN-185 [A VALIDAR]: quantas fotos do equipamento na visita satisfazem `requires_photo`. Hoje,
 * 1 foto vale para todas as atividades do equipamento que exigem foto (03 §2.8 `photo`).
 */
export const FOTOS_PARA_ATIVIDADE_QUE_EXIGE = 1;

/** RN-085: o que falta numa atividade; vazio = pronta para finalizar. */
export function faltantesDoRegistro(
  atividade: AtividadeDaVisita,
  registro: RegistroLocal | null,
  fotosDoEquipamento: number,
): Faltante[] {
  const f: Faltante[] = [];
  const r = registro?.resultado ?? null;
  if (r === null) f.push("SEM_MARCACAO");
  if (r === "OK" && atividade.natureza === "MEDICAO" && registro?.valorMedido == null) {
    f.push("SEM_VALOR"); // RN-082
  }
  if (r === "NOK" && !temTexto(registro?.observacao)) f.push("NOK_SEM_OBSERVACAO"); // RN-083
  if (registro?.requerCorretiva && !temTexto(registro.observacao)) {
    f.push("CORRETIVA_SEM_OBSERVACAO"); // RN-193
  }
  if (atividade.exigeFoto && fotosDoEquipamento < FOTOS_PARA_ATIVIDADE_QUE_EXIGE) {
    f.push("SEM_FOTO"); // RN-185
  }
  return f;
}

export interface FaltantesDaAtividade {
  ocorrenciaId: string;
  equipamentoId: string;
  faltantes: Faltante[];
}

/**
 * Ocorrências da visita que o técnico registra e a finalização leva a `OK`/`NOK` (RN-086, inclusive
 * `PENDENTE`). Já `OK`/`NOK` foi resolvida pelo escritório (CF-09, RN-091); `NAO_PREVISTA` saiu do
 * plano (CF-06): nenhuma das duas conta como faltante nem é finalizada pelo app.
 */
export const aRegistrar = (estado: string) => estado === "PREVISTA" || estado === "PENDENTE";

/** RN-085: faltantes da visita, na ordem das atividades recebidas (RN-051). */
export function faltantesDaVisita(
  atividades: readonly AtividadeDaVisita[],
  registros: ReadonlyMap<string, RegistroLocal>,
  fotosPorEquipamento: ReadonlyMap<string, number>,
): FaltantesDaAtividade[] {
  const saida: FaltantesDaAtividade[] = [];
  for (const a of atividades) {
    const faltantes = faltantesDoRegistro(
      a,
      registros.get(a.ocorrenciaId) ?? null,
      fotosPorEquipamento.get(a.equipamentoId) ?? 0,
    );
    if (faltantes.length > 0) {
      saida.push({ ocorrenciaId: a.ocorrenciaId, equipamentoId: a.equipamentoId, faltantes });
    }
  }
  return saida;
}

/** O que nunca pode ser gravado, nem em rascunho (CHECKs sem condição de `finalized_at`). */
export type ProblemaNoRascunho = "CORRETIVA_SEM_OK" | "VALOR_EM_VERIFICACAO" | "VALOR_INVALIDO";

/** `numeric(14,4)`: até 10 dígitos inteiros. */
const LIMITE_DO_VALOR = 1e10;

export function problemaNoRascunho(
  natureza: NaturezaDaAtividade,
  r: RegistroLocal,
): ProblemaNoRascunho | null {
  if (r.requerCorretiva && r.resultado !== "OK") return "CORRETIVA_SEM_OK";
  if (r.valorMedido !== null) {
    if (natureza !== "MEDICAO") return "VALOR_EM_VERIFICACAO";
    if (!Number.isFinite(r.valorMedido) || Math.abs(r.valorMedido) >= LIMITE_DO_VALOR) {
      return "VALOR_INVALIDO";
    }
  }
  return null;
}

/**
 * RN-185, AF-17, RNF-11: tratamento no aparelho e limites do arquivo enviado. Lado maior,
 * qualidade e tipos [A VALIDAR] isolados aqui (valores do S-06, `tests/spikes/s06/pagina/fotos.ts`).
 */
export const FOTO = {
  ladoMaior: 1600,
  qualidade: 0.7,
  tipoGerado: "image/jpeg",
  tiposAceitos: ["image/jpeg", "image/png", "image/webp"] as readonly string[],
  porEquipamento: 10,
  bytesMaximos: 10 * 1024 * 1024,
} as const;

export type ProblemaNaFoto = "FORMATO" | "TAMANHO" | "LIMITE";

export const MENSAGEM_FOTO: Record<ProblemaNaFoto, string> = {
  FORMATO: "Formato de foto não aceito. Use a câmera pelo app.",
  TAMANHO: "A foto passa de 10 MB.", // (UI)
  LIMITE: "Limite de 10 fotos por equipamento.",
};

export function problemaNaFoto(f: {
  tipo: string;
  bytes: number;
  /** Fotos ativas do mesmo equipamento na visita, sem contar esta. */
  jaNoEquipamento: number;
}): ProblemaNaFoto | null {
  if (!FOTO.tiposAceitos.includes(f.tipo)) return "FORMATO";
  if (f.bytes <= 0 || f.bytes > FOTO.bytesMaximos) return "TAMANHO";
  if (f.jaNoEquipamento >= FOTO.porEquipamento) return "LIMITE";
  return null;
}

/** Problema na data de execução informada pelo ADM (TL-132, TL-134). */
export type ProblemaNaDataDeExecucao = "INVALIDA" | "FUTURA";

/** Mensagens do campo "Data de execução" (E-13.4; a de data inválida é da UI). */
export const MENSAGEM_DATA_DE_EXECUCAO: Record<ProblemaNaDataDeExecucao, string> = {
  INVALIDA: "Informe a data de execução.",
  FUTURA: "Data de execução não pode ser futura.",
};

const DATA_ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

/** E-13.4 (RN-031: data real): `YYYY-MM-DD` válida e não depois de hoje em São Paulo. */
export function problemaNaDataDeExecucao(
  data: string | null | undefined,
  hoje: string,
): ProblemaNaDataDeExecucao | null {
  const m = data ? DATA_ISO.exec(data) : null;
  if (!m || !data) return "INVALIDA";
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (d.toISOString().slice(0, 10) !== data) return "INVALIDA";
  return data > hoje ? "FUTURA" : null;
}
