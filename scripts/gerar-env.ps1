# Monta as variaveis de ambiente do Dokploy e copia para a area de transferencia
# (docs/runbooks/instalar-vps.md, passo 6). Nada e gravado em disco.
# Sem acentos de proposito: o Windows PowerShell 5.1 le o arquivo como ANSI.
$ErrorActionPreference = "Stop"

function Read-Valor([string]$pergunta, [string]$nome, [switch]$opcional) {
    $v = (Read-Host $pergunta).Trim()
    # Aceita a linha inteira (NOME=valor) ou so o valor.
    if ($nome) { $v = $v -replace "^$nome=", "" }
    $v = $v.Trim('"')
    if (-not $v -and -not $opcional) { Write-Host "Valor vazio. Rode o script de novo."; exit 1 }
    return $v
}

$pooler = Read-Valor "1/8  Texto do Session pooler (pode ser com [YOUR-PASSWORD])"
if ($pooler -notmatch "postgres(?:ql)?://postgres\.([a-z0-9]+):.*@([^:/@]+):\d+/postgres") {
    Write-Host "Esse nao parece o texto do Session pooler (postgresql://postgres.CODIGO:...@...:5432/postgres)."
    exit 1
}
$ref = $Matches[1]
$servidor = $Matches[2]

$app = Read-Valor "2/8  APP_RW_PASSWORD" "APP_RW_PASSWORD"
$auth = Read-Valor "3/8  BETTER_AUTH_SECRET" "BETTER_AUTH_SECRET"
$cron = Read-Valor "4/8  CRON_SECRET" "CRON_SECRET"
$cert = Read-Valor "5/8  CERT_ENCRYPTION_KEY" "CERT_ENCRYPTION_KEY"
$supabase = Read-Valor "6/8  Secret key do Supabase (sb_secret_...)"
$resend = Read-Valor "7/8  API key do Resend (re_...)"
$anthropic = Read-Valor "8/8  API key da Anthropic (sem chave: so aperte Enter)" -opcional
$dominio = "thermoteste.tech"

$usuario = "app_rw.${ref}:$([uri]::EscapeDataString($app))@${servidor}"
$linhas = @(
    "DATABASE_URL=postgresql://${usuario}:6543/postgres?sslmode=require",
    "DATABASE_DIRECT_URL=postgresql://${usuario}:5432/postgres?sslmode=require&uselibpqcompat=true",
    "BETTER_AUTH_SECRET=$auth",
    "APP_URL=https://$dominio",
    "CRON_SECRET=$cron",
    "CERT_ENCRYPTION_KEY=$cert",
    "SUPABASE_URL=https://$ref.supabase.co",
    "SUPABASE_SERVICE_KEY=$supabase",
    "SUPABASE_STORAGE_BUCKET=arquivos",
    "RESEND_API_KEY=$resend",
    "EMAIL_REMETENTE=Sistema PMOC <nao-responda@$dominio>",
    "ANTHROPIC_API_KEY=$anthropic"
)
Set-Clipboard -Value ($linhas -join "`n")
Clear-Host
Write-Host "Pronto: 12 variaveis copiadas (projeto $ref em $servidor)."
Write-Host "Cole no Dokploy, aba Environment, e salve. Depois copie qualquer outra coisa para limpar."
