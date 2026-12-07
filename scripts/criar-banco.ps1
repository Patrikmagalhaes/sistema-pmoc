# Cria os papeis e as tabelas num projeto Supabase novo (docs/runbooks/instalar-vps.md, passo 4).
# Pergunta um valor por vez; nada e gravado em disco nem no historico do terminal.
# Sem acentos de proposito: o Windows PowerShell 5.1 le o arquivo como ANSI.
$ErrorActionPreference = "Stop"

function Read-Valor([string]$pergunta, [string]$nome) {
    $v = (Read-Host $pergunta).Trim()
    # Aceita a linha inteira (NOME=valor) ou so o valor.
    if ($nome) { $v = $v -replace "^$nome=", "" }
    $v = $v.Trim('"')
    if (-not $v) { Write-Host "Valor vazio. Rode o script de novo."; exit 1 }
    return $v
}

$pooler = Read-Valor "1/5  Texto do Session pooler (pode ser com [YOUR-PASSWORD])"
if ($pooler -notmatch "postgres(?:ql)?://postgres\.([a-z0-9]+):.*@([^:/@]+):\d+/postgres") {
    Write-Host "Esse nao parece o texto do Session pooler (postgresql://postgres.CODIGO:...@...:5432/postgres)."
    exit 1
}
$ref = $Matches[1]
$servidor = $Matches[2]

$banco = Read-Valor "2/5  Senha do banco (a do projeto no Supabase)"
$owner = Read-Valor "3/5  PMOC_OWNER_PASSWORD" "PMOC_OWNER_PASSWORD"
$app = Read-Valor "4/5  APP_RW_PASSWORD" "APP_RW_PASSWORD"
$copia = Read-Valor "5/5  BACKUP_RO_PASSWORD" "BACKUP_RO_PASSWORD"
Clear-Host
Write-Host "Projeto $ref em $servidor. Criando o banco..."

$fim = "@${servidor}:5432/postgres?sslmode=require"
try {
    $env:DATABASE_ADMIN_URL = "postgresql://postgres.${ref}:$([uri]::EscapeDataString($banco))$fim"
    $env:DATABASE_OWNER_URL = "postgresql://pmoc_owner.${ref}:$([uri]::EscapeDataString($owner))$fim"
    $env:PMOC_OWNER_PASSWORD = $owner
    $env:APP_RW_PASSWORD = $app
    $env:BACKUP_RO_PASSWORD = $copia
    Set-Location (Split-Path $PSScriptRoot -Parent)
    $ErrorActionPreference = "Continue"
    corepack pnpm db:migrate
    $codigo = $LASTEXITCODE
}
finally {
    Remove-Item Env:DATABASE_ADMIN_URL, Env:DATABASE_OWNER_URL, Env:PMOC_OWNER_PASSWORD, Env:APP_RW_PASSWORD, Env:BACKUP_RO_PASSWORD -ErrorAction SilentlyContinue
}
exit $codigo
