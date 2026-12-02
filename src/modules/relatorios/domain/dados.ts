/**
 * Dados do relatório da visita (RF-24, RF-25; RN-127, RN-128; 03 §2.9 `data_snapshot`). Funções puras:
 * o retrato da visita, a entrada da IA (só dados da visita e do local, RN-128, RN-172) e a montagem
 * do texto a partir da saída estruturada da IA (05 §3.12).
 *
 * A montagem garante a regra que não pode depender da IA: toda atividade `NOK` (não efetuada,
 * decisão F1) e toda marcada "requer corretiva" (RN-193) entra em "Necessidades de manutenção
 * corretiva" (CA-24.1), com texto padrão se a IA não a citou. Equipamento ou atividade que a IA
 * citar e que não está no registro é descartado (RNF-10.2).
 */

export type Resultado = "OK" | "NOK";

/** Retrato da visita congelado no envio (`visit_report_version.data_snapshot`, versão 1). */
export interface DadosDoRelatorioV1 {
  versaoDoEsquema: 1;
  empresa: {
    razaoSocial: string;
    cnpj: string;
    telefone: string;
    logoArquivoId: string | null;
  };
  cliente: { razaoSocial: string; nomeFantasia: string | null; cnpj: string };
  local: {
    codigo: string;
    nome: string;
    logradouro: string;
    numero: string | null;
    semNumero: boolean;
    complemento: string | null;
    bairro: string | null;
    cidade: string;
    uf: string;
    cep: string;
  };
  visita: {
    id: string;
    /** `YYYY-MM-DD`, 1º dia do mês de referência. */
    mesReferencia: string;
    /** `YYYY-MM-DD`. */
    dataDeExecucao: string;
    /** ISO; `null` no lançamento pelo painel sem início no app. */
    inicio: string | null;
    /** ISO (`finished_at`). */
    fim: string | null;
    tecnicoExecutor: string;
  };
  /** Elaborador do relatório (`author_user_id`, RN-127). */
  elaborador: string;
  equipamentos: EquipamentoDoRelatorio[];
}

export interface EquipamentoDoRelatorio {
  id: string;
  tag: string;
  tipo: string;
  ambiente: string;
  marca: string | null;
  modelo: string | null;
  /** Observação geral do equipamento na visita (`visit_equipment_note`). */
  observacao: string | null;
  atividades: AtividadeDoRelatorio[];
  fotos: { id: string; arquivoId: string; legenda: string | null }[];
}

export interface AtividadeDoRelatorio {
  ocorrenciaId: string;
  titulo: string;
  natureza: "VERIFICACAO" | "MEDICAO";
  unidade: string | null;
  resultado: Resultado;
  valor: number | null;
  requerCorretiva: boolean;
  observacao: string | null;
}

// ---------------------------------------------------------------------------------------------
// Entrada da IA (RN-128, RN-172; 06 LG-05)
// ---------------------------------------------------------------------------------------------

/** Referências curtas que a IA devolve: `E1`, `E2`... e `A1`, `A2`... na ordem do registro. */
export interface EntradaDaIa {
  local: { nome: string; cidade: string; uf: string };
  visita: { mesDeReferencia: string; dataDeExecucao: string };
  equipamentos: {
    ref: string;
    tag: string;
    tipo: string;
    ambiente: string;
    marca: string | null;
    modelo: string | null;
    observacao: string | null;
    atividades: {
      ref: string;
      titulo: string;
      natureza: "VERIFICACAO" | "MEDICAO";
      resultado: Resultado;
      valor: number | null;
      unidade: string | null;
      requerCorretiva: boolean;
      observacao: string | null;
    }[];
    legendasDasFotos: string[];
  }[];
}

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu;
/** Telefone: 9 ou mais dígitos, com espaço, ponto, hífen ou parênteses entre eles. */
const TELEFONE = /[+(]?(?:\d[\s().-]*){8,}\d/g;
export const SEM_CONTATO = "[contato removido]";

/**
 * RN-172: texto livre (observação, legenda) sem e-mail nem telefone antes de ir para a IA. O técnico
 * pode ter digitado o contato de alguém; o relatório não precisa dele.
 */
export function semContato(texto: string | null): string | null {
  if (texto === null) return null;
  const t = texto.replace(EMAIL, SEM_CONTATO).replace(TELEFONE, SEM_CONTATO).trim();
  return t === "" ? null : t;
}

/**
 * Só os dados da visita e os cadastrais do local (RN-128): sem nome, e-mail ou telefone de pessoas
 * (RN-172; LG-05: o nome do técnico não vai, o PDF o imprime a partir do retrato), sem CNPJ e sem
 * endereço completo, que o texto não usa.
 */
export function entradaDaIa(d: DadosDoRelatorioV1): EntradaDaIa {
  let a = 0;
  return {
    local: { nome: d.local.nome, cidade: d.local.cidade, uf: d.local.uf },
    visita: {
      mesDeReferencia: d.visita.mesReferencia.slice(0, 7),
      dataDeExecucao: d.visita.dataDeExecucao,
    },
    equipamentos: d.equipamentos.map((e, i) => ({
      ref: `E${i + 1}`,
      tag: e.tag,
      tipo: e.tipo,
      ambiente: e.ambiente,
      marca: e.marca,
      modelo: e.modelo,
      observacao: semContato(e.observacao),
      atividades: e.atividades.map((x) => {
        a += 1;
        return {
          ref: `A${a}`,
          titulo: x.titulo,
          natureza: x.natureza,
          resultado: x.resultado,
          valor: x.valor,
          unidade: x.valor === null ? null : x.unidade,
          requerCorretiva: x.requerCorretiva,
          observacao: semContato(x.observacao),
        };
      }),
      legendasDasFotos: e.fotos
        .map((f) => semContato(f.legenda))
        .filter((l): l is string => l !== null),
    })),
  };
}

// ---------------------------------------------------------------------------------------------
// Saída da IA → texto do relatório (RF-24.2; RN-128)
// ---------------------------------------------------------------------------------------------

/** Saída estruturada pedida à IA (05 §3.12). O esquema Zod fica em `domain/ia.ts`. */
export interface SaidaDaIa {
  resumo: string;
  equipamentos: { ref: string; situacao: string }[];
  necessidadesDeCorretiva: { ref: string; descricao: string }[];
}

/** Títulos das seções do texto (RF-24.2) [A VALIDAR: P6]. */
export const SECOES = {
  RESUMO: "Resumo da visita",
  EQUIPAMENTOS: "Situação por equipamento",
  CORRETIVAS: "Necessidades de manutenção corretiva",
} as const;

export const SEM_CORRETIVA =
  "Nenhuma necessidade de manutenção corretiva foi apontada nos registros desta visita.";

/** Atividade que obrigatoriamente entra nas necessidades de corretiva (RN-128, RN-193, F1). */
export const exigeCorretiva = (x: AtividadeDoRelatorio) =>
  x.resultado === "NOK" || x.requerCorretiva;

const limpo = (s: string | undefined) => {
  const t = s?.replace(/\s+/g, " ").trim();
  return t ? t : null;
};

const rotuloDaAtividade = (x: AtividadeDoRelatorio) =>
  x.resultado === "NOK" ? "não efetuada" : "requer corretiva";

/** Texto padrão quando a IA não descreveu uma necessidade obrigatória (CA-24.1). */
function descricaoPadrao(x: AtividadeDoRelatorio): string {
  const obs = limpo(x.observacao ?? undefined);
  const base =
    x.resultado === "NOK"
      ? "Atividade não efetuada nesta visita."
      : "Foi indicada a necessidade de manutenção corretiva.";
  return obs ? `${base} Observação registrada: ${obs}` : base;
}

/** Situação padrão do equipamento quando a IA não o descreveu. */
function situacaoPadrao(e: EquipamentoDoRelatorio): string {
  const ok = e.atividades.filter((x) => x.resultado === "OK").length;
  const nok = e.atividades.length - ok;
  const corretiva = e.atividades.filter((x) => x.requerCorretiva).length;
  const partes = [`${ok} atividade(s) executada(s)`];
  if (nok > 0) partes.push(`${nok} não efetuada(s)`);
  if (corretiva > 0) partes.push(`${corretiva} com indicação de corretiva`);
  return `${partes.join("; ")}.`;
}

/**
 * Texto do relatório (vai para o editor como `final_text`, FL-12 passo 3). Segue a ordem do registro;
 * referências desconhecidas e repetidas são ignoradas.
 */
export function montarTexto(d: DadosDoRelatorioV1, saida: SaidaDaIa): string {
  const situacoes = new Map<string, string>();
  for (const s of saida.equipamentos) {
    const t = limpo(s.situacao);
    if (t && !situacoes.has(s.ref)) situacoes.set(s.ref, t);
  }
  const descricoes = new Map<string, string>();
  for (const n of saida.necessidadesDeCorretiva) {
    const t = limpo(n.descricao);
    if (t && !descricoes.has(n.ref)) descricoes.set(n.ref, t);
  }

  const linhasEquipamentos: string[] = [];
  const linhasCorretivas: string[] = [];
  let a = 0;
  d.equipamentos.forEach((e, i) => {
    const refE = `E${i + 1}`;
    linhasEquipamentos.push(
      `${e.tag} – ${e.tipo}, ${e.ambiente}: ${situacoes.get(refE) ?? situacaoPadrao(e)}`,
    );
    for (const x of e.atividades) {
      a += 1;
      const ia = descricoes.get(`A${a}`);
      if (exigeCorretiva(x)) {
        linhasCorretivas.push(
          `- ${e.tag} – ${x.titulo} (${rotuloDaAtividade(x)}): ${ia ?? descricaoPadrao(x)}`,
        );
      } else if (ia) {
        // Atividade OK em que a observação aponta um problema (RF-24.2).
        linhasCorretivas.push(`- ${e.tag} – ${x.titulo}: ${ia}`);
      }
    }
    const doEquipamento = descricoes.get(refE);
    if (doEquipamento) linhasCorretivas.push(`- ${e.tag}: ${doEquipamento}`);
  });

  const resumo = limpo(saida.resumo) ?? "";
  return [
    SECOES.RESUMO,
    resumo,
    "",
    SECOES.EQUIPAMENTOS,
    ...linhasEquipamentos,
    "",
    SECOES.CORRETIVAS,
    ...(linhasCorretivas.length > 0 ? linhasCorretivas : [SEM_CORRETIVA]),
  ]
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
