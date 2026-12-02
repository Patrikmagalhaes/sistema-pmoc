-- Etapa 10 – J-08 (06 DSP-10): o backup_ro lê também a fila (esquema pgboss), para o dump trazer o
-- sistema inteiro. As tabelas de public já são lidas por apply_app_grants().
GRANT USAGE ON SCHEMA pgboss TO backup_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA pgboss TO backup_ro;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA pgboss TO backup_ro;
-- Partições criadas depois pelo dono (nova fila por migração) também.
ALTER DEFAULT PRIVILEGES IN SCHEMA pgboss GRANT SELECT ON TABLES TO backup_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA pgboss GRANT SELECT ON SEQUENCES TO backup_ro;
