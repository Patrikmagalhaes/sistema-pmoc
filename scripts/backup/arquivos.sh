#!/usr/bin/env bash
# J-08, arquivos (05 §7.5; 06 DSP-12; RN-126): copia para o R2 os objetos do Storage registrados em
# stored_file nos últimos 3 dias (TODOS=1: todos), cada um cifrado com age em files/{chave}.age.
# Objeto já copiado é pulado (os arquivos nunca mudam). Qualquer falha derruba o job (sem heartbeat).
set -euo pipefail
: "${BACKUP_DATABASE_URL:?}" "${AGE_RECIPIENT:?}" "${R2_ENDPOINT:?}" "${R2_BUCKET:?}"
: "${SUPABASE_URL:?}" "${SUPABASE_SERVICE_KEY:?}" "${SUPABASE_STORAGE_BUCKET:?}"

FILTRO="WHERE created_at >= now() - interval '3 days'"
if [ "${TODOS:-0}" = "1" ]; then FILTRO=""; fi
mapfile -t CHAVES < <(psql "$BACKUP_DATABASE_URL" --no-password -AtX \
  -c "SELECT storage_key FROM stored_file $FILTRO ORDER BY created_at")

CABECALHOS=(-H "apikey: $SUPABASE_SERVICE_KEY")
# Chave antiga (JWT service_role) também vai no Authorization; a nova (sb_secret_...) só no apikey.
if [[ "$SUPABASE_SERVICE_KEY" == eyJ* ]]; then
  CABECALHOS+=(-H "Authorization: Bearer $SUPABASE_SERVICE_KEY")
fi

TMP=$(mktemp)
trap 'rm -f "$TMP"' EXIT
copiados=0
pulados=0
for chave in "${CHAVES[@]}"; do
  # SEG-50: a chave vem do servidor; mesmo assim, nada fora do formato vira caminho.
  if [[ ! "$chave" =~ ^[a-z_]+/[0-9]{4}/[0-9]{2}/[0-9a-f-]{36}\.[a-z0-9]{2,4}$ ]]; then
    echo "::error::chave fora do formato: $chave"
    exit 1
  fi
  destino="files/${chave}.age"
  if aws s3api head-object --endpoint-url "$R2_ENDPOINT" --bucket "$R2_BUCKET" --key "$destino" \
    > /dev/null 2>&1; then
    pulados=$((pulados + 1))
    continue
  fi
  curl -fsS "${CABECALHOS[@]}" \
    "$SUPABASE_URL/storage/v1/object/authenticated/$SUPABASE_STORAGE_BUCKET/$chave" \
    | age -r "$AGE_RECIPIENT" -o "$TMP"
  aws s3 cp --endpoint-url "$R2_ENDPOINT" --only-show-errors "$TMP" "s3://$R2_BUCKET/$destino"
  copiados=$((copiados + 1))
done
echo "Arquivos: ${copiados} copiados, ${pulados} já estavam no R2 (de ${#CHAVES[@]} registrados)."
