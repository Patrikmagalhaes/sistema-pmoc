-- Etapa 11.4 – frequência de visitas do contrato (DEC-45; RN-198 a RN-203; 03 `contract`, DM-25).
-- O contrato guarda a frequência e a lista dos meses de visita (índices 1..month_count). O cronograma
-- só prevê atividade em mês de visita (RN-199). Contratos que já existem viram MENSAL com todos os
-- meses, o que dá exatamente o cronograma de antes (RN-199 com MENSAL = RN-023).

-- 03 §4.1: intervalo da frequência fixa; PERSONALIZADA (ou valor desconhecido) = NULL.
CREATE FUNCTION visit_frequency_months(f text) RETURNS smallint
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT CASE f WHEN 'MENSAL' THEN 1 WHEN 'BIMESTRAL' THEN 2 WHEN 'TRIMESTRAL' THEN 3
    WHEN 'SEMESTRAL' THEN 6 WHEN 'ANUAL' THEN 12 END::smallint
$$;

-- RN-198: lista não vazia, de uma dimensão começando em 1, sem NULL, estritamente crescente, toda
-- entre 1 e n; com frequência fixa de intervalo f, igual a 1, 1+f, … <= n. Nunca devolve NULL (um
-- CHECK com NULL passaria).
-- A chamada leva o esquema: o pg_restore recria o CHECK com search_path vazio (ensaio do backup, DSP-14).
CREATE FUNCTION contract_visit_months_ok(f text, meses smallint[], n smallint) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT COALESCE(
    f IS NOT NULL AND meses IS NOT NULL AND n IS NOT NULL
    AND array_ndims(meses) = 1 AND array_lower(meses, 1) = 1 AND cardinality(meses) >= 1
    AND NOT EXISTS (
      SELECT 1 FROM generate_subscripts(meses, 1) AS i
      WHERE meses[i] IS NULL OR meses[i] < 1 OR meses[i] > n
         OR (i > 1 AND meses[i] <= meses[i - 1]))
    AND (f = 'PERSONALIZADA'
         OR meses = ARRAY(SELECT g::smallint FROM generate_series(1, n, public.visit_frequency_months(f)) g)),
    false)
$$;

ALTER TABLE contract
  ADD COLUMN visit_frequency text,
  ADD COLUMN visit_months    smallint[];

-- Contratos existentes: MENSAL com todos os meses. O trigger de regras do contrato (0012) recusa
-- qualquer UPDATE em contrato CANCELADO; esta é uma migração de dados, não uma alteração de negócio,
-- então ele fica desligado só durante o UPDATE. A auditoria continua (contexto SISTEMA).
SELECT set_config('app.source', 'SISTEMA', true);
ALTER TABLE contract DISABLE TRIGGER contract_rules;
UPDATE contract
  SET visit_frequency = 'MENSAL',
      visit_months = ARRAY(SELECT g::smallint FROM generate_series(1, month_count) g);
ALTER TABLE contract ENABLE TRIGGER contract_rules;

-- Enum `visit_frequency` (DM-02: text + CHECK) e a lista válida (RN-198). Sem valor padrão (DM-25).
ALTER TABLE contract
  ALTER COLUMN visit_frequency SET NOT NULL,
  ALTER COLUMN visit_months SET NOT NULL,
  ADD CONSTRAINT contract_visit_frequency_check
    CHECK (visit_frequency IN ('MENSAL', 'BIMESTRAL', 'TRIMESTRAL', 'SEMESTRAL', 'ANUAL', 'PERSONALIZADA')),
  ADD CONSTRAINT contract_visit_months_ok
    CHECK (contract_visit_months_ok(visit_frequency, visit_months, month_count));

-- RN-201: novo motivo do Ø quando a mudança dos meses de visita tira a ocorrência do cronograma.
ALTER TABLE occurrence DROP CONSTRAINT occurrence_unscheduled_reason_check;
ALTER TABLE occurrence ADD CONSTRAINT occurrence_unscheduled_reason_check
  CHECK (unscheduled_reason IN ('RECALCULO_PERIODICIDADE', 'ATIVIDADE_REMOVIDA_DO_PLANO',
    'EQUIPAMENTO_INATIVADO', 'CONTRATO_CANCELADO', 'PENDENCIA_CANCELADA', 'RECALCULO_VISITAS'));
