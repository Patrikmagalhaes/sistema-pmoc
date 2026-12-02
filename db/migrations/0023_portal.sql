-- Etapa 9 – portal do cliente (RF-27, RF-32; FL-16; TL-300 a TL-306).
-- O trigger de auditoria exige contexto (aviso no topo de 0006_triggers.sql).
SELECT set_config('app.source', 'SISTEMA', true);

-- TL-300, TL-301, TL-304 e TL-305 mostram o técnico da visita. A RLS de `app_user` só mostra ao CLIENTE
-- os usuários do próprio cliente (05 §4.2); esta função devolve só os nomes do técnico atribuído e do
-- executor, e só de visita que quem pergunta já enxerga (`app_visible_client`, mesma regra da RLS).
-- SECURITY DEFINER com search_path fixo; execução só para app_rw.
CREATE FUNCTION app_nomes_da_visita(p_visit_id uuid) RETURNS TABLE (tecnico text, executor text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.name, e.name
    FROM visit v
    LEFT JOIN app_user t ON t.id = v.technician_user_id
    LEFT JOIN app_user e ON e.id = v.executed_by_user_id
   WHERE v.id = p_visit_id
     AND v.deleted_at IS NULL
     AND app_visible_client(v.client_id)
$$;
REVOKE ALL ON FUNCTION app_nomes_da_visita(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_nomes_da_visita(uuid) TO app_rw;
