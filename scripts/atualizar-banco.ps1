# Aplica as migracoes novas num banco que ja existe (docs/runbooks/atualizar-versao.md).
# Diferente do criar-banco.ps1, NAO mexe nos papeis nem nas senhas: so entra como pmoc_owner.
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

$pooler = Read-Valor "1/2  Texto do Session pooler (pode ser com [YOUR-PASSWORD])"
if ($pooler -notmatch "postgres(?:ql)?://postgres\.([a-z0-9]+):.*@([^:/@]+):\d+/postgres") {
    Write-Host "Esse nao parece o texto do Session pooler (postgresql://postgres.CODIGO:...@...:5432/postgres)."
    exit 1
}
$ref = $Matches[1]
$servidor = $Matches[2]

$owner = Read-Valor "2/2  PMOC_OWNER_PASSWORD" "PMOC_OWNER_PASSWORD"
Clear-Host
Write-Host "Projeto $ref em $servidor. Aplicando as migracoes novas..."

try {
    $env:DATABASE_OWNER_URL = "postgresql://pmoc_owner.${ref}:$([uri]::EscapeDataString($owner))@${servidor}:5432/postgres?sslmode=require"
    Set-Location (Split-Path $PSScriptRoot -Parent)
    $ErrorActionPreference = "Continue"
    corepack pnpm db:migrate
    $codigo = $LASTEXITCODE
}
finally {
    Remove-Item Env:DATABASE_OWNER_URL -ErrorAction SilentlyContinue
}
if ($codigo -ne 0) {
    Write-Host ""
    Write-Host "Falhou. Se a mensagem fala em 'password authentication failed', confira a senha;"
    Write-Host "se a senha acabou de ser trocada, espere uns 10 minutos e rode de novo."
}
exit $codigo
