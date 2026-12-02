#!/usr/bin/env bash
# J-08, banco (06 DSP-10, DSP-11): pg_dump --format=custom pela conexão direta com o papel backup_ro,
# validado com pg_restore --list, cifrado com age ANTES de sair do runner, enviado ao R2 com manifesto
# (sha256 e tamanho) e conferido baixando de volta. O dump vai para um arquivo (não para um pipe): em
# pipe o formato custom sai sem os índices de dados e a restauração fora de ordem falha. O arquivo em
# claro fica só no disco efêmero do runner e é apagado logo depois de cifrado.
set -euo pipefail
: "${BACKUP_DATABASE_URL:?}" "${AGE_RECIPIENT:?}" "${R2_ENDPOINT:?}" "${R2_BUCKET:?}"

DATA=$(TZ=America/Sao_Paulo date +%F)
DIR=$(mktemp -d)
trap 'rm -rf "$DIR"' EXIT
ARQ="pmoc-${DATA}.dump.age"
s3() { aws s3 --endpoint-url "$R2_ENDPOINT" --only-show-errors "$@"; }

inicio=$(date +%s)
echo "pg_dump…"
pg_dump "$BACKUP_DATABASE_URL" --no-password --format=custom --schema=public --schema=pgboss \
  --file="$DIR/pmoc.dump"
pg_restore --list "$DIR/pmoc.dump" > /dev/null # arquivo legível pelo pg_restore
echo "cifrando…"
age -r "$AGE_RECIPIENT" -o "$DIR/$ARQ" "$DIR/pmoc.dump"
rm -f "$DIR/pmoc.dump"
SHA=$(sha256sum "$DIR/$ARQ" | cut -d' ' -f1)
BYTES=$(stat -c %s "$DIR/$ARQ")

# DSP-12: daily/ (35 dias) sempre; monthly/ (400 dias) no dia 1.
DESTINOS=("daily/$ARQ")
if [ "$(TZ=America/Sao_Paulo date +%d)" = "01" ]; then DESTINOS+=("monthly/$ARQ"); fi
for d in "${DESTINOS[@]}"; do
  s3 cp "$DIR/$ARQ" "s3://$R2_BUCKET/$d"
  s3 cp "s3://$R2_BUCKET/$d" "$DIR/conferencia"
  if [ "$(sha256sum "$DIR/conferencia" | cut -d' ' -f1)" != "$SHA" ]; then
    echo "::error::sha256 do objeto no R2 difere do enviado ($d)"
    exit 1
  fi
  rm -f "$DIR/conferencia"
done

jq -n --arg data "$DATA" --arg sha "$SHA" --argjson bytes "$BYTES" \
  --argjson segundos "$(( $(date +%s) - inicio ))" \
  '{data: $data, arquivos: $ARGS.positional, sha256: $sha, bytes: $bytes, segundos: $segundos}' \
  --args "${DESTINOS[@]}" > "$DIR/manifest.json"
s3 cp "$DIR/manifest.json" "s3://$R2_BUCKET/manifest/${DATA}.json"
echo "Banco: ${DESTINOS[*]} (${BYTES} bytes, sha256 ${SHA})"
