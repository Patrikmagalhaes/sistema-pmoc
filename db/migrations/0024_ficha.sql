-- Etapa 9 – ficha atualizada do PMOC (RF-16; FL-09 "ficha atualizada"; RN-131; DM-16; VP-8).
-- O trigger de auditoria exige contexto (aviso no topo de 0006_triggers.sql).
SELECT set_config('app.source', 'SISTEMA', true);

-- O cabeçalho do PDF leva o logo da empresa (`stored_file` LOGO_EMPRESA, sem cliente). A RLS de
-- `stored_file` o esconde do CLIENTE (05 §4.2), que também baixa a ficha. Esta função devolve a chave
-- e o tipo só de arquivo LOGO_EMPRESA: o logo sai impresso em todo PDF, não é dado do cliente.
-- SECURITY DEFINER com search_path fixo; execução só para app_rw.
CREATE FUNCTION app_logo_para_pdf(p_file_id uuid) RETURNS TABLE (storage_key text, mime_type text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT f.storage_key, f.mime_type
    FROM stored_file f
   WHERE f.id = p_file_id AND f.kind = 'LOGO_EMPRESA'
$$;
REVOKE ALL ON FUNCTION app_logo_para_pdf(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_logo_para_pdf(uuid) TO app_rw;
