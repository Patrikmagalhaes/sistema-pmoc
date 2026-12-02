#!/usr/bin/env bash
# Ensaio do J-08 no CI (06 DSP-10, DSP-11, DSP-14): o mesmo pg_dump do backup (papel backup_ro,
# cifrado com age), decifrado e restaurado num banco novo do mesmo servidor, com a contagem de linhas
# de cada tabela comparada. Não substitui o teste trimestral com o backup real do R2 (GL-13).
#   ORIGEM_BACKUP_URL  backup_ro no banco de origem
#   ADMIN_URL          superusuário (cria o banco do ensaio)
#   ORIGEM_ADMIN_URL   superusuário no banco de origem (conta as linhas sem RLS)
set -euo pipefail
: "${ORIGEM_BACKUP_URL:?}" "${ADMIN_URL:?}" "${ORIGEM_ADMIN_URL:?}"

DIR=$(mktemp -d)
trap 'rm -rf "$DIR"' EXIT
age-keygen -o "$DIR/chave.txt" 2> /dev/null
DESTINATARIO=$(age-keygen -y "$DIR/chave.txt")

inicio=$(date +%s)
# Mesmo caminho do banco.sh: dump em arquivo, validado, cifrado.
echo "pg_dump (backup_ro)…"
pg_dump "$ORIGEM_BACKUP_URL" --no-password --format=custom --schema=public --schema=pgboss \
  --file="$DIR/pmoc.dump"
pg_restore --list "$DIR/pmoc.dump" > /dev/null
echo "cifrando e decifrando…"
age -r "$DESTINATARIO" -o "$DIR/pmoc.dump.age" "$DIR/pmoc.dump"
rm -f "$DIR/pmoc.dump"
age -d -i "$DIR/chave.txt" -o "$DIR/restaurar.dump" "$DIR/pmoc.dump.age"

echo "banco novo…"
psql "$ADMIN_URL" -qAtX -c "DROP DATABASE IF EXISTS pmoc_restaurado" \
  -c "CREATE DATABASE pmoc_restaurado OWNER pmoc_owner"
RESTAURADO_URL="${ADMIN_URL%/*}/pmoc_restaurado"
# Extensões e permissões de banco antes do dump (o dump por esquema não traz extensões).
psql "$RESTAURADO_URL" -qAtX -v ON_ERROR_STOP=1 -f db/bootstrap.sql
echo "pg_restore…"
# O banco novo já tem o esquema public (criado com o banco; o bootstrap põe as extensões nele): a
# entrada "SCHEMA - public" do índice sai da lista; comentário e permissões do esquema continuam.
pg_restore --list "$DIR/restaurar.dump" | grep -Ev '^[0-9]+; [0-9]+ [0-9]+ SCHEMA - public ' \
  > "$DIR/lista.txt"
pg_restore --exit-on-error --use-list="$DIR/lista.txt" --dbname="$RESTAURADO_URL" \
  "$DIR/restaurar.dump"
echo "Restauração: $(( $(date +%s) - inicio )) s"

CONTAGEM="SELECT string_agg(format('%s=%s', t, (xpath('/row/n/text()',
  query_to_xml(format('SELECT count(*) AS n FROM %I.%I', s, t), false, true, '')))[1]::text), ' '
  ORDER BY s, t) FROM (SELECT table_schema AS s, table_name AS t FROM information_schema.tables
  WHERE table_schema IN ('public', 'pgboss') AND table_type = 'BASE TABLE') x"
antes=$(psql "$ORIGEM_ADMIN_URL" -AtX -c "$CONTAGEM")
depois=$(psql "$RESTAURADO_URL" -AtX -c "$CONTAGEM")
if [ "$antes" != "$depois" ]; then
  echo "::error::contagens diferentes depois da restauração"
  diff <(tr ' ' '\n' <<< "$antes") <(tr ' ' '\n' <<< "$depois") || true
  exit 1
fi
echo "Contagens iguais em $(tr ' ' '\n' <<< "$antes" | wc -l) tabelas."
