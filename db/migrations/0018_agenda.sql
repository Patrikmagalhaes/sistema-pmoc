-- Etapa 5 – agenda do ADM (RF-17, RF-18; FL-10). Trigger da regra que a agenda passa a usar (doc 07:
-- entra na etapa do módulo que o usa). Sem mudança de dados.

-- RN-073 (03 `visit.technician_user_id`): ao atribuir ou trocar o técnico, ele precisa ser `TECNICO`
-- `ATIVO` naquele momento. Técnico inativado depois continua na visita (RN-074: o ADM reatribui).
CREATE FUNCTION trg_visit_technician() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.technician_user_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM app_user u
    WHERE u.id = NEW.technician_user_id AND u.role = 'TECNICO' AND u.status = 'ATIVO'
  ) THEN
    RAISE EXCEPTION 'técnico da visita precisa ser TECNICO ATIVO (RN-073)'
      USING ERRCODE = '23514', CONSTRAINT = 'visit_technician_active';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER visit_technician BEFORE INSERT OR UPDATE OF technician_user_id ON visit
  FOR EACH ROW WHEN (NEW.technician_user_id IS NOT NULL)
  EXECUTE FUNCTION trg_visit_technician();
