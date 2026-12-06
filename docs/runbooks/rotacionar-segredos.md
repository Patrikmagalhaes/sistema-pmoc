# Runbook – Rotacionar segredos

**Quando usar:** rotação anual (06 §1.6) e vazamento ou suspeita (INC-05).
**Quem executa:** o operador.
**Fontes:** 06 §1.6 (SEG-70 a SEG-76), INC-05; `.env` local e `src/server/env.ts` (lista de variáveis).

Regra geral: preview **nunca** recebe credencial de produção (SEG-72). Depois de trocar uma variável
na Vercel, faça **Redeploy** de produção e o teste de fumaça de [deploy-e-rollback.md](deploy-e-rollback.md).

## Ordem em caso de vazamento (INC-05)

1. **O que vazou**, primeiro.
2. `BETTER_AUTH_SECRET`, se a suspeita for ampla (derruba todas as sessões e o segundo fator dos
   ADMs; ver a tabela).
3. Senhas do banco (`app_rw`, `pmoc_owner`, `backup_ro`).
4. Chave do Storage (`SUPABASE_SERVICE_KEY`).
5. As demais (abaixo).
6. Varra o repositório e os logs; se o segredo foi commitado, remova-o do histórico do git.

## Como trocar cada um

| Segredo | Onde gerar | Onde trocar | Efeito |
|---|---|---|---|
| `BETTER_AUTH_SECRET` | `openssl rand -base64 32` | Vercel (Production) | Encerra todas as sessões **e invalida o segundo fator de todos os ADMs** (o segredo TOTP é cifrado com ele). Depois da troca, rode [acesso-emergencia.md](acesso-emergencia.md) com `SEGUNDO_FATOR` para cada ADM, que reconfigura o aplicativo no próximo login. Troca sem perder o TOTP: [A VALIDAR na biblioteca] |
| Senha do `app_rw` | Supabase → SQL com o dono: `ALTER ROLE app_rw PASSWORD '...'` (pela conexão direta) | `DATABASE_URL` e `DATABASE_DIRECT_URL` na Vercel | Conexões antigas caem no redeploy |
| Senha do `pmoc_owner` | idem, com o usuário `postgres` | Segredo do ambiente `production` do GitHub (migrações) e gerenciador de senhas | Só migrações |
| Senha do `backup_ro` | idem | Segredo `BACKUP_DATABASE_URL` do ambiente `backup` do GitHub | Rode o workflow `backup` à mão para conferir |
| `SUPABASE_SERVICE_KEY` | Supabase → Settings → API Keys → nova chave secreta; revogue a antiga depois | Vercel e ambiente `backup` do GitHub | — |
| `CRON_SECRET` | `openssl rand -base64 32` | Vercel (a Vercel envia sozinha) | — |
| `CERT_ENCRYPTION_KEY` | ver [trocar-certificado.md](trocar-certificado.md) | — | Exige reenviar o certificado |
| `ANTHROPIC_API_KEY` | Console da Anthropic | Vercel | — |
| `RESEND_API_KEY` | Resend → API Keys | Vercel | — |
| `SENTRY_AUTH_TOKEN` | Sentry → Organization Tokens | Vercel (build) | Só envio de mapas de código |
| `HEARTBEAT_J01_URL`, `HEARTBEAT_J08_URL` | Better Stack → recriar o heartbeat | Vercel / ambiente `backup` | — |
| `R2_ACCESS_KEY_ID`/`R2_SECRET_ACCESS_KEY` | Cloudflare → R2 → token novo só do bucket | Ambiente `backup` do GitHub | — |
| Chave `age` do backup | ver [restaurar-backup.md](restaurar-backup.md) (DR-8) | `AGE_RECIPIENT` | Backups antigos seguem com a chave antiga: guarde as duas até expirarem |

Registre cada rotação (data, o quê, por quê) no gerenciador de senhas.
