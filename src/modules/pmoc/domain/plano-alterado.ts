/**
 * FL-09 passo 4 (D-07 a): o plano mudou depois da emissão da versão atual? Compara o que o cronograma
 * usa (atividades com a periodicidade, equipamentos `ATIVO` e, desde a DEC-45, os meses de visita do
 * contrato; RN-015, RN-201) com o retrato da versão (`pmoc_version.snapshot`). Voltar ao que estava no
 * PDF apaga a faixa. Mudança de dado descritivo do equipamento (TAG, ambiente) não conta: não muda o
 * cronograma (inferido de RN-015 [A VALIDAR]).
 */
export interface PlanoComparavel {
  /** `{id da atividade do plano}:{periodicidade}`, só dos tipos presentes (como o retrato). */
  atividades: readonly string[];
  equipamentos: readonly string[];
  /** Meses de visita do contrato (RN-199); `null` = retrato anterior à DEC-45 (todos os meses). */
  visitas: readonly number[] | null;
}

const mesmoConjunto = <T>(a: readonly T[], b: readonly T[]) => {
  const x = new Set(a);
  const y = new Set(b);
  return x.size === y.size && [...x].every((v) => y.has(v));
};

/** `meses` = `N` do contrato, para ler o retrato sem meses de visita como "todos os meses". */
export function planoAlteradoDesdeAVersao(
  retrato: PlanoComparavel,
  atual: PlanoComparavel,
  meses: number,
): boolean {
  const todos = Array.from({ length: meses }, (_, i) => i + 1);
  return (
    !mesmoConjunto(retrato.atividades, atual.atividades) ||
    !mesmoConjunto(retrato.equipamentos, atual.equipamentos) ||
    !mesmoConjunto(retrato.visitas ?? todos, atual.visitas ?? todos)
  );
}

/** O plano de hoje no formato do retrato: atividades não removidas dos tipos com equipamento ativo. */
export function planoComparavel(
  plano: readonly { id: string; tipoId: string; periodicidade: string; removida: boolean }[],
  ativos: readonly { id: string; tipoId: string }[],
  visitas: readonly number[],
): PlanoComparavel {
  const presentes = new Set(ativos.map((e) => e.tipoId));
  return {
    atividades: plano
      .filter((a) => !a.removida && presentes.has(a.tipoId))
      .map((a) => `${a.id}:${a.periodicidade}`),
    equipamentos: ativos.map((e) => e.id),
    visitas,
  };
}
