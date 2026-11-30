-- Etapa 6 – execução da visita no app (FL-11; RN-084, RN-086, RN-149; 02 §11.2 CF-08 e CF-09; AF-16).
-- O trigger de auditoria exige contexto (aviso no topo de 0006_triggers.sql).
SELECT set_config('app.source', 'SISTEMA', true);

-- 1. `sync_review_reason` ganha CF-08 e CF-09 (decisão do usuário de 30/11/2026; 03 §4).
ALTER TABLE sync_review_item DROP CONSTRAINT sync_review_item_reason_check;
ALTER TABLE sync_review_item ADD CONSTRAINT sync_review_item_reason_check CHECK (reason IN (
  'AGENDA_ALTERADA_PELO_ADM', 'VISITA_JA_REGISTRADA', 'VISITA_REATRIBUIDA', 'EQUIPAMENTO_INATIVADO',
  'OCORRENCIA_FORA_DO_PLANO', 'VISITA_CANCELADA', 'OCORRENCIA_JA_RESOLVIDA'));

-- 2. `occurrence_record` (03 §2.7): natureza copiada do plano no INSERT e imutável; unidade copiada
-- do plano quando o valor é preenchido (DEC-30); ocorrência imutável; registro finalizado não volta a
-- rascunho (RN-084, RN-087: a correção do ADM altera o registro finalizado, sem "desfinalizar").
CREATE FUNCTION trg_occurrence_record_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_nature text;
  v_unit   varchar(20);
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.occurrence_id <> OLD.occurrence_id OR NEW.activity_nature <> OLD.activity_nature THEN
      RAISE EXCEPTION 'ocorrência e natureza do registro são imutáveis (03 §2.7)'
        USING ERRCODE = '23514', CONSTRAINT = 'occurrence_record_immutable';
    END IF;
    IF OLD.finalized_at IS NOT NULL AND NEW.finalized_at IS NULL THEN
      RAISE EXCEPTION 'registro finalizado não volta a rascunho (RN-084, RN-087)'
        USING ERRCODE = '23514', CONSTRAINT = 'occurrence_record_finalized';
    END IF;
  END IF;

  SELECT pa.nature, pa.unit INTO v_nature, v_unit
    FROM occurrence o JOIN pmoc_activity pa ON pa.id = o.pmoc_activity_id
   WHERE o.id = NEW.occurrence_id;
  IF TG_OP = 'INSERT' THEN
    NEW.activity_nature := v_nature;
  END IF;
  IF NEW.measured_value IS NULL THEN
    NEW.measurement_unit := NULL;
  ELSIF TG_OP = 'INSERT' OR NEW.measured_value IS DISTINCT FROM OLD.measured_value
        OR OLD.measurement_unit IS NULL THEN
    NEW.measurement_unit := v_unit;
  ELSE
    NEW.measurement_unit := OLD.measurement_unit;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER occurrence_record_rules BEFORE INSERT OR UPDATE ON occurrence_record
  FOR EACH ROW EXECUTE FUNCTION trg_occurrence_record_rules();

-- 3. Estado da ocorrência acompanha o registro finalizado (RN-086, RN-090, RN-091): ao finalizar ou
-- corrigir o resultado de um registro finalizado, a ocorrência vai para `OK`/`NOK`.
CREATE FUNCTION trg_occurrence_record_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.finalized_at IS NOT NULL THEN
    UPDATE occurrence SET status = NEW.result
     WHERE id = NEW.occurrence_id AND status IS DISTINCT FROM NEW.result;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER occurrence_record_status AFTER INSERT OR UPDATE OF finalized_at, result ON occurrence_record
  FOR EACH ROW EXECUTE FUNCTION trg_occurrence_record_status();

-- 4. 03 §2.7: `occurrence.status IN ('OK','NOK')` só com registro finalizado de mesmo resultado.
CREATE FUNCTION trg_occurrence_needs_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM occurrence_record r
     WHERE r.occurrence_id = NEW.id AND r.finalized_at IS NOT NULL AND r.result = NEW.status
  ) THEN
    RAISE EXCEPTION 'ocorrência OK/NOK exige registro finalizado com o mesmo resultado (03 §2.7)'
      USING ERRCODE = '23514', CONSTRAINT = 'occurrence_status_record';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER occurrence_needs_record BEFORE INSERT OR UPDATE OF status ON occurrence
  FOR EACH ROW WHEN (NEW.status IN ('OK', 'NOK')) EXECUTE FUNCTION trg_occurrence_needs_record();

-- 5. Texto padrão TERMO_COMPROVANTE, versão 1 (TL-206; AF-16; doc 07 Etapa 6). Texto PROVISÓRIO: o
-- definitivo será escrito pelo usuário e entrará como versão 2 numa nova migração de dados (tabela [I]).
-- Só repete o que RN-189 já diz; nada aqui é regra normativa.
INSERT INTO standard_text (code, version, body) VALUES (
  'TERMO_COMPROVANTE',
  1,
  '[A VALIDAR – texto provisório] Declaro que acompanhei a visita técnica descrita acima, no local e na data indicados. Este comprovante não substitui a assinatura do relatório da visita.'
);
