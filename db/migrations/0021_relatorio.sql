-- Etapa 8 – relatório da visita (RF-24, RF-25, RF-29; FL-12, FL-14). Triggers de regra que o relatório
-- passa a usar (doc 07: entram na etapa do módulo que os usa).

-- Doc 02 §7.6 e 03 §6.3 (VR-1 a VR-6): a versão nasce em `RASCUNHO`.
CREATE FUNCTION trg_visit_report_version_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'RASCUNHO' OR NOT NEW.is_current THEN
    RAISE EXCEPTION 'versão do relatório nasce em RASCUNHO e atual (VR-1, VR-6)'
      USING ERRCODE = '23514', CONSTRAINT = 'visit_report_version_insert';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER visit_report_version_insert BEFORE INSERT ON visit_report_version
  FOR EACH ROW EXECUTE FUNCTION trg_visit_report_version_insert();

-- Doc 02 §7.6: RASCUNHO -> AGUARDANDO_ASSINATURA (envio, RN-127); AGUARDANDO_ASSINATURA -> RASCUNHO
-- (retirada pelo ADM, RN-129); AGUARDANDO_ASSINATURA -> ASSINADO_CLIENTE (RN-124, Etapa 9).
-- 03 §2.9: a versão enviada não muda de conteúdo (o texto, o retrato e o PDF são o que o cliente vê);
-- a assinada é imutável, exceto deixar de ser a atual (RN-130, VR-6). Em qualquer estado, a identidade
-- da versão e o elaborador não mudam e o contador de gerações da IA só cresce (SEG-65, AF-18).
CREATE FUNCTION trg_visit_report_version_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_role text := nullif(current_setting('app.actor_role', true), '');
BEGIN
  IF (NEW.visit_report_id, NEW.version_number, NEW.author_user_id, NEW.created_at, NEW.created_by_user_id)
     IS DISTINCT FROM
     (OLD.visit_report_id, OLD.version_number, OLD.author_user_id, OLD.created_at, OLD.created_by_user_id) THEN
    RAISE EXCEPTION 'identidade da versão do relatório é imutável'
      USING ERRCODE = '23514', CONSTRAINT = 'visit_report_version_identity';
  END IF;
  IF NEW.ai_generation_count < OLD.ai_generation_count THEN
    RAISE EXCEPTION 'o contador de gerações da IA não diminui (SEG-65)'
      USING ERRCODE = '23514', CONSTRAINT = 'visit_report_version_ai_count';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'RASCUNHO' AND NEW.status = 'AGUARDANDO_ASSINATURA')                 -- RN-127
    OR (OLD.status = 'AGUARDANDO_ASSINATURA' AND NEW.status = 'RASCUNHO' AND v_role = 'ADM') -- RN-129
    OR (OLD.status = 'AGUARDANDO_ASSINATURA' AND NEW.status = 'ASSINADO_CLIENTE')         -- RN-124
  ) THEN
    RAISE EXCEPTION 'transição de versão do relatório não permitida: % -> %', OLD.status, NEW.status
      USING ERRCODE = '23514', CONSTRAINT = 'visit_report_version_status_transition';
  END IF;

  IF OLD.status <> 'RASCUNHO' AND
     (NEW.ai_generation_status, NEW.ai_model, NEW.ai_prompt_version, NEW.ai_generated_text,
      NEW.ai_generated_at, NEW.ai_error_message, NEW.ai_generation_count, NEW.final_text,
      NEW.data_snapshot, NEW.pdf_file_id, NEW.pdf_sha256, NEW.renderer_version,
      NEW.verification_code, NEW.sent_at, NEW.sent_by_user_id)
     IS DISTINCT FROM
     (OLD.ai_generation_status, OLD.ai_model, OLD.ai_prompt_version, OLD.ai_generated_text,
      OLD.ai_generated_at, OLD.ai_error_message, OLD.ai_generation_count, OLD.final_text,
      OLD.data_snapshot, OLD.pdf_file_id, OLD.pdf_sha256, OLD.renderer_version,
      OLD.verification_code, OLD.sent_at, OLD.sent_by_user_id) THEN
    RAISE EXCEPTION 'versão enviada do relatório não é editada; o ADM retira de assinatura (RN-129) ou cria nova versão (RN-130)'
      USING ERRCODE = '23514', CONSTRAINT = 'visit_report_version_sent_immutable';
  END IF;

  IF OLD.status = 'ASSINADO_CLIENTE' AND
     (NEW.withdrawn_at, NEW.withdrawn_by_user_id, NEW.client_signed_pdf_file_id, NEW.client_signed_pdf_sha256)
     IS DISTINCT FROM
     (OLD.withdrawn_at, OLD.withdrawn_by_user_id, OLD.client_signed_pdf_file_id, OLD.client_signed_pdf_sha256) THEN
    RAISE EXCEPTION 'versão assinada do relatório é imutável (VR-5)'
      USING ERRCODE = '23514', CONSTRAINT = 'visit_report_version_signed_immutable';
  END IF;

  IF NEW.is_current IS DISTINCT FROM OLD.is_current AND NOT (
       OLD.is_current AND NOT NEW.is_current AND OLD.status = 'ASSINADO_CLIENTE') THEN
    RAISE EXCEPTION 'só a versão assinada deixa de ser a atual, e não volta (RN-130, VR-6)'
      USING ERRCODE = '23514', CONSTRAINT = 'visit_report_version_current_transition';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER visit_report_version_rules BEFORE UPDATE ON visit_report_version
  FOR EACH ROW EXECUTE FUNCTION trg_visit_report_version_rules();

-- 03 §6.3 VR-6: `visit_report.status` e `current_version_number` acompanham a versão atual.
CREATE FUNCTION trg_visit_report_follow_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE visit_report
     SET status = NEW.status, current_version_number = NEW.version_number,
         updated_by_user_id = nullif(current_setting('app.actor_user_id', true), '')::uuid
   WHERE id = NEW.visit_report_id
     AND (status, current_version_number) IS DISTINCT FROM (NEW.status, NEW.version_number);
  RETURN NULL;
END $$;

CREATE TRIGGER visit_report_follow_version
  AFTER INSERT OR UPDATE OF status, is_current ON visit_report_version
  FOR EACH ROW WHEN (NEW.is_current) EXECUTE FUNCTION trg_visit_report_follow_version();

-- RN-104: o envio pelo técnico (RN-127, RN-167) notifica os usuários do cliente. A política da 0007
-- deixava só ADM e SISTEMA criarem notificação para outro usuário; o técnico passa a criar só esta.
ALTER POLICY recipient_only ON notification
  WITH CHECK (
    recipient_user_id = nullif(current_setting('app.actor_user_id', true), '')::uuid
    OR nullif(current_setting('app.actor_role', true), '') IN ('ADM', 'SISTEMA')
    OR (nullif(current_setting('app.actor_role', true), '') = 'TECNICO'
        AND event_type = 'RELATORIO_AGUARDANDO_ASSINATURA'));
