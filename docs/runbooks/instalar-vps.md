# Runbook – Instalar numa VPS (Dokploy + Supabase)

**Quando usar:** numa instalação nova (teste em `thermoteste.tech`; depois, a VPS do cliente).
**Quem executa:** o operador.
**Fontes:** 05 ADR-02, §3.7, §3.9; 06 SEG-29b, SEG-70, GL-02, GL-03.

Cada instalação tem **o próprio** projeto Supabase e **os próprios** segredos. Guarde tudo num
gerenciador de senhas; nada vai para o git, para o chat ou para e-mail.

## Onde paramos no teste (07/12/2026)

**Feito:** passos 1 a 5 (projeto Supabase em São Paulo, bucket, banco migrado, registros do Resend no
DNS, chave do Resend). No Dokploy: projeto `pmoc-teste` e aplicação `sistema-pmoc` criados.

**Falta, nesta ordem:**

1. Conferir se o `A` do `@` é o IP da VPS (em 07/12 apontava para `189.12.107.224`; o IP certo é o do
   endereço usado para abrir o painel).
2. Painel com HTTPS (início do passo 6).
3. Ligar o GitHub, escolher `main` e `Dockerfile`; variáveis; domínio; **Deploy** (passo 6). A imagem
   nunca foi construída: o primeiro deploy é o primeiro teste dela.
4. Passos 7 e 8.
5. Conferir "Verified" no Resend antes do passo 8; depois, atualizar o Ubuntu e reiniciar a VPS
   (havia reinício pendente) e apagar o app `Hello World` do Dokploy.

## 1. DNS

No painel do domínio, registro `A`, nome `@`, valor = IP da VPS. Apague outro `A` ou `AAAA` do `@`.

## 2. Supabase

1. **New project**, região **South America (São Paulo)**. Guarde a senha do banco (use só letras e números).
2. Desligue a **Data API** (Project Settings → Data API) (GL-03).
3. **Storage → New bucket**: nome `arquivos`, **privado**, limite de 50 MB, tipos
   `image/jpeg, image/png, application/pdf`.
4. Anote a **Project URL** e crie/copie a **Secret key** (`sb_secret_...`) em API Keys.
5. Botão **Connect**: anote o endereço do **Session pooler** (porta 5432) e do **Transaction pooler**
   (porta 6543). Nos dois, o usuário tem o formato `usuario.REF`, em que `REF` é o código do projeto.
   A conexão direta não é usada (só IPv6 no plano grátis).

## 3. Segredos

Gere uma vez, no computador:

```
node -e "const c=require('crypto');for(const n of ['PMOC_OWNER_PASSWORD','APP_RW_PASSWORD','BACKUP_RO_PASSWORD','BETTER_AUTH_SECRET','CRON_SECRET'])console.log(n+'='+c.randomBytes(24).toString('hex'));console.log('CERT_ENCRYPTION_KEY='+c.randomBytes(32).toString('base64'))"
```

## 4. Criar o banco

Jeito mais simples (pergunta um valor por vez):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\criar-banco.ps1
```

Alternativa manual: no computador, na `main`, em PowerShell. Troque `REF`, `HOST`, `SENHA_DO_BANCO` e as três senhas.
**As cinco linhas são obrigatórias:** sem uma das senhas, o papel fica sem senha.

```powershell
$env:DATABASE_ADMIN_URL  = "postgresql://postgres.REF:SENHA_DO_BANCO@HOST:5432/postgres?sslmode=require"
$env:DATABASE_OWNER_URL  = "postgresql://pmoc_owner.REF:PMOC_OWNER_PASSWORD@HOST:5432/postgres?sslmode=require"
$env:PMOC_OWNER_PASSWORD = "..."
$env:APP_RW_PASSWORD     = "..."
$env:BACKUP_RO_PASSWORD  = "..."
corepack pnpm db:migrate
```

Deve terminar com "N migração(ões) aplicada(s)". Depois **feche o terminal** (apaga as variáveis).

## 5. Resend

Adicione o domínio, crie no DNS os registros que o Resend mostrar, espere "Verified" e gere uma API key.

## 6. Dokploy

**Antes de tudo, painel com HTTPS** (para os segredos não trafegarem abertos): no DNS, registro `A`
`painel` → IP da VPS; no Dokploy, **Web Server** → domínio `painel.thermoteste.tech`, HTTPS ligado,
Let's Encrypt. Passe a usar só `https://painel.thermoteste.tech`. Se a conta do GitHub ainda não estiver
ligada, o menu é **Git** (em Settings).

1. **Create Project → Create Service → Application**.
2. **Provider:** GitHub, repositório `sistema-pmoc`, branch de produção (`main`).
3. **Build Type:** `Dockerfile`, caminho `./Dockerfile`.
4. **Environment:** o script abaixo pergunta um valor por vez e copia tudo pronto para colar (o domínio
   está fixo nele; troque na VPS do cliente):

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\gerar-env.ps1
   ```

   O resultado tem este formato:

```
DATABASE_URL=postgresql://app_rw.REF:APP_RW_PASSWORD@HOST:6543/postgres?sslmode=require
DATABASE_DIRECT_URL=postgresql://app_rw.REF:APP_RW_PASSWORD@HOST:5432/postgres?sslmode=require&uselibpqcompat=true
BETTER_AUTH_SECRET=
APP_URL=https://thermoteste.tech
CRON_SECRET=
CERT_ENCRYPTION_KEY=
SUPABASE_URL=https://REF.supabase.co
SUPABASE_SERVICE_KEY=
SUPABASE_STORAGE_BUCKET=arquivos
RESEND_API_KEY=
EMAIL_REMETENTE=Sistema PMOC <nao-responda@thermoteste.tech>
ANTHROPIC_API_KEY=
```

   `uselibpqcompat=true` vai **só** na `DATABASE_DIRECT_URL`. Sem chave da Anthropic, deixe vazia.
5. **Domains:** host `thermoteste.tech`, porta `3000`, HTTPS ligado, certificado Let's Encrypt.
6. **Deploy**. Acompanhe o log; o primeiro build é demorado.
7. Confira `https://thermoteste.tech/api/health` e `/api/health/ready` (200) e a tela `/login`.

## 7. Tarefas agendadas

Na aplicação, aba **Schedules**, duas tarefas no contêiner da aplicação:

| Nome | Cron (UTC) | Comando |
|---|---|---|
| diario | `5 3 * * *` | `node scripts/cron.mjs diario` |
| fila | `* * * * *` | `node scripts/cron.mjs fila` |

Rode as duas à mão uma vez: o log mostra `202` (diario) e `200` (fila).

## 8. Primeiro ADM

No terminal do contêiner da aplicação (Dokploy → Docker → terminal):

```
node --conditions=react-server --import tsx db/primeiro-adm.ts --nome "Nome Completo" --email pessoa@exemplo.com
```

Depois siga o [primeiro-adm.md](primeiro-adm.md) a partir do passo 2.

## Antes de usar com dados reais

Este runbook monta o ambiente de **teste**. Para clientes reais, cumpra o [go-live.md](go-live.md):
plano pago ou backup externo, teste de restauração, monitores, segundo ADM e demais itens **B**.
