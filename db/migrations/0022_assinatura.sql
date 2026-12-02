-- Etapa 9 – assinatura eletrônica simples do cliente (RF-14, RF-26; FL-17; RN-122 a RN-125, RN-133).
-- Triggers de regra que a assinatura passa a usar (doc 07: entram na etapa do módulo que os usa).
-- O trigger de auditoria exige contexto (aviso no topo de 0006_triggers.sql).
SELECT set_config('app.source', 'SISTEMA', true);

-- 1. RN-122, RN-124, RN-133 e 03 §2.10: quem assina é o próprio usuário da requisição, `CLIENTE`
-- `ATIVO` do cliente dono do documento; o documento é a versão atual e está aguardando assinatura
-- (PMOC ainda `EMITIDO`, E-17.4); o hash aceito é o `pdf_sha256` da versão (E-17.3). A linha da versão
-- fica travada até o fim da transação: duas assinaturas ao mesmo tempo esperam uma pela outra, e a
-- segunda cai no UNIQUE parcial (E-17.1).
CREATE FUNCTION trg_document_signature_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_ok      boolean;
  v_client  uuid;
  v_status  text;
  v_current boolean;
  v_sha     text;
  v_pmoc    text;
BEGIN
  IF nullif(current_setting('app.actor_role', true), '') IS DISTINCT FROM 'CLIENTE'
     OR NEW.signer_user_id IS DISTINCT FROM nullif(current_setting('app.actor_user_id', true), '')::uuid THEN
    RAISE EXCEPTION 'só o próprio usuário do cliente assina; o ADM nunca assina pelo cliente (RN-122, RN-133)'
      USING ERRCODE = '23514', CONSTRAINT = 'document_signature_signer';
  END IF;
  SELECT u.role = 'CLIENTE' AND u.status = 'ATIVO' AND u.client_id = NEW.client_id
    INTO v_ok FROM app_user u WHERE u.id = NEW.signer_user_id;
  IF NOT coalesce(v_ok, false) THEN
    RAISE EXCEPTION 'assinante precisa ser usuário CLIENTE ATIVO do cliente do documento (RN-122)'
      USING ERRCODE = '23514', CONSTRAINT = 'document_signature_signer';
  END IF;

  IF NEW.document_type = 'PMOC_VERSAO' THEN
    SELECT pv.client_id, pv.status, pv.is_current, pv.pdf_sha256, p.status
      INTO v_client, v_status, v_current, v_sha, v_pmoc
      FROM pmoc_version pv JOIN pmoc p ON p.id = pv.pmoc_id
     WHERE pv.id = NEW.pmoc_version_id
       FOR UPDATE OF pv;
  ELSE
    SELECT rv.client_id, rv.status, rv.is_current, rv.pdf_sha256, 'EMITIDO'
      INTO v_client, v_status, v_current, v_sha, v_pmoc
      FROM visit_report_version rv
     WHERE rv.id = NEW.visit_report_version_id
       FOR UPDATE;
  END IF;
  IF v_client IS DISTINCT FROM NEW.client_id OR v_status IS DISTINCT FROM 'AGUARDANDO_ASSINATURA'
     OR NOT coalesce(v_current, false) OR v_pmoc IS DISTINCT FROM 'EMITIDO' THEN
    RAISE EXCEPTION 'documento não está aguardando assinatura (RN-122)'
      USING ERRCODE = '23514', CONSTRAINT = 'document_signature_state';
  END IF;
  IF v_sha IS DISTINCT FROM NEW.document_sha256 THEN
    RAISE EXCEPTION 'o documento aceito não é a versão atual (E-17.3)'
      USING ERRCODE = '23514', CONSTRAINT = 'document_signature_hash';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER document_signature_rules BEFORE INSERT ON document_signature
  FOR EACH ROW EXECUTE FUNCTION trg_document_signature_rules();

-- 2. 03 §4.2 e VR-5: a versão só passa a `ASSINADO_CLIENTE` com a assinatura gravada e o PDF final
-- (o CHECK da 0003 já exige o arquivo; aqui, também o hash dele).
CREATE FUNCTION trg_version_signed_requires_signature() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_existe boolean;
BEGIN
  IF TG_TABLE_NAME = 'pmoc_version' THEN
    SELECT EXISTS (SELECT 1 FROM document_signature WHERE pmoc_version_id = NEW.id) INTO v_existe;
  ELSE
    SELECT EXISTS (SELECT 1 FROM document_signature WHERE visit_report_version_id = NEW.id) INTO v_existe;
  END IF;
  IF NOT v_existe OR NEW.client_signed_pdf_sha256 IS NULL THEN
    RAISE EXCEPTION 'versão só fica ASSINADO_CLIENTE com a assinatura e o PDF final (VR-5)'
      USING ERRCODE = '23514', CONSTRAINT = 'version_signed_requires_signature';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER pmoc_version_signed BEFORE UPDATE OF status ON pmoc_version
  FOR EACH ROW WHEN (NEW.status = 'ASSINADO_CLIENTE' AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION trg_version_signed_requires_signature();
CREATE TRIGGER visit_report_version_signed BEFORE UPDATE OF status ON visit_report_version
  FOR EACH ROW WHEN (NEW.status = 'ASSINADO_CLIENTE' AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION trg_version_signed_requires_signature();

-- 3. VP-5: o PMOC só fica `ASSINADO_CLIENTE` quando a versão atual está assinada.
CREATE FUNCTION trg_pmoc_signed_requires_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pmoc_version
                  WHERE pmoc_id = NEW.id AND is_current AND status = 'ASSINADO_CLIENTE') THEN
    RAISE EXCEPTION 'PMOC só fica ASSINADO_CLIENTE com a versão atual assinada (VP-5)'
      USING ERRCODE = '23514', CONSTRAINT = 'pmoc_signed_requires_version';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER pmoc_signed BEFORE UPDATE OF status ON pmoc
  FOR EACH ROW WHEN (NEW.status = 'ASSINADO_CLIENTE' AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION trg_pmoc_signed_requires_version();

-- 4. RN-105: a assinatura do relatório notifica os ADMs e o técnico executor. A RLS de `app_user` só
-- mostra ao CLIENTE os usuários do próprio cliente (05 §4.2); esta função devolve só os ids dos
-- destinatários, e só para quem acabou de assinar aquela assinatura. SECURITY DEFINER com search_path
-- fixo; execução só para app_rw.
CREATE FUNCTION app_destinatarios_relatorio_assinado(p_signature_id uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT DISTINCT u.id
    FROM document_signature ds
    JOIN visit_report_version rv ON rv.id = ds.visit_report_version_id
    JOIN visit_report r ON r.id = rv.visit_report_id
    JOIN visit v ON v.id = r.visit_id
    JOIN app_user u ON u.role = 'ADM' OR (u.role = 'TECNICO' AND u.id = v.executed_by_user_id)
   WHERE ds.id = p_signature_id
     AND u.status = 'ATIVO'
     AND ds.signer_user_id = nullif(current_setting('app.actor_user_id', true), '')::uuid
$$;
REVOKE ALL ON FUNCTION app_destinatarios_relatorio_assinado(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_destinatarios_relatorio_assinado(uuid) TO app_rw;

-- O CLIENTE passa a criar, para outros usuários, só a notificação de relatório assinado (RN-105).
ALTER POLICY recipient_only ON notification
  WITH CHECK (
    recipient_user_id = nullif(current_setting('app.actor_user_id', true), '')::uuid
    OR nullif(current_setting('app.actor_role', true), '') IN ('ADM', 'SISTEMA')
    OR (nullif(current_setting('app.actor_role', true), '') = 'TECNICO'
        AND event_type = 'RELATORIO_AGUARDANDO_ASSINATURA')
    OR (nullif(current_setting('app.actor_role', true), '') = 'CLIENTE'
        AND event_type = 'RELATORIO_ASSINADO'));

-- 5. Texto padrão ACEITE_ASSINATURA, versão 1 (TL-307; RN-123; AF-16; doc 07 Etapa 9). Texto
-- PROVISÓRIO (PRD P5 [A VALIDAR]): o definitivo será escrito pelo usuário e entrará como versão 2 numa
-- nova migração de dados (tabela [I]). Só repete o que RN-123 e ADR-08 já dizem; nada aqui é regra
-- normativa nem cláusula jurídica.
INSERT INTO standard_text (code, version, body) VALUES (
  'ACEITE_ASSINATURA',
  1,
  '[A VALIDAR – texto provisório] Declaro que li o documento exibido e concordo com o seu conteúdo. Esta assinatura eletrônica é feita com o meu usuário no portal e registra o meu nome, e-mail, data e hora, endereço IP e o resumo SHA-256 do documento.'
);
