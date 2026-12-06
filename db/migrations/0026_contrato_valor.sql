-- Etapa 11.2 – valor total e índice de reajuste do contrato (DEC-43; RN-195; 03 `contract`, DM-24).
-- `NOT NULL` direto, sem valor padrão (DM-24): não existe contrato sem valor, e nenhum valor é
-- inventado. Numa base que já tenha contratos, esta migração falha de propósito (a base da
-- demonstração local é recriada a partir das migrações e do seed).
ALTER TABLE contract
  ADD COLUMN total_value        numeric(12,2) NOT NULL,
  ADD COLUMN adjustment_index   text NOT NULL,
  ADD COLUMN adjustment_percent numeric(5,2);

-- Enum `contract_adjustment_index` (DM-02: text + CHECK).
ALTER TABLE contract
  ADD CONSTRAINT contract_total_value_positive CHECK (total_value > 0),
  ADD CONSTRAINT contract_adjustment_index_check
    CHECK (adjustment_index IN ('IGP_M', 'IPCA', 'INPC', 'SEM_REAJUSTE', 'PERCENTUAL_FIXO')),
  -- % só com PERCENTUAL_FIXO, e obrigatório nele.
  ADD CONSTRAINT contract_adjustment_percent_when_fixed
    CHECK ((adjustment_index = 'PERCENTUAL_FIXO') = (adjustment_percent IS NOT NULL)),
  -- [A VALIDAR: limites] (RN-195; E-06.10).
  ADD CONSTRAINT contract_adjustment_percent_range
    CHECK (adjustment_percent > 0 AND adjustment_percent <= 100);
