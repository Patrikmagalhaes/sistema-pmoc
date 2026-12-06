# Checklist de go-live (Etapa 10)

**Fonte:** 06 §8.1 (GL-01 a GL-32). **Critério da Etapa 10 (doc 07):** todos os itens **B** cumpridos.
**Estado em 02/12/2026**, na branch `etapa-10-operacao`. Coluna "Código": o que o repositório já
garante (teste ou implementação). Coluna "Falta": o que só o operador ou o usuário pode fazer.

## Bloqueantes (B)

| ID | Item | Código | Falta |
|---|---|---|---|
| GL-01 | Isolamento entre clientes em todas as rotas | ✅ `tests/isolation/*`, testes de isolamento de cada etapa (inclui TL-140 e download por URL assinada) | CI verde no PR final |
| GL-02 | RLS e `app_rw` sem `BYPASSRLS` | ✅ `tests/isolation/rls.test.ts`, `foundation.test.ts` | Conferir `\dp` em produção depois da 1ª migração |
| GL-03 | API REST do Supabase sem acesso para `anon`/`authenticated`; bucket privado | — | Painel do Supabase: desligar a Data API (ou revogar `anon`/`authenticated`); criar o bucket **privado**; chamar a API com a chave pública e receber erro |
| GL-04 | 2 ADMs ativos, todos com MFA | ✅ MFA obrigatório para ADM (RN-194) | Criar o 1º ADM ([primeiro-adm.md](primeiro-adm.md)) e o 2º pela TL-106 |
| GL-05 | MFA em todas as contas de provedor (SEG-73) | — | GitHub, Vercel, Supabase, Cloudflare, Anthropic, Resend, Sentry, Better Stack, domínio, gerenciador de senhas, e-mail |
| GL-06 | Bloqueio por tentativas e limites de login/recuperação | ✅ Etapa 2 (`acesso.spec.ts`, `acesso.test.ts`) | — |
| GL-07 | Sessão (SEG-10) e revogação | ✅ Etapa 2 | — |
| GL-08 | Cabeçalhos de segurança e CSP ativa | ✅ `tests/e2e/cabecalhos.spec.ts` (Etapa 10) | `SUPABASE_URL` e `NEXT_PUBLIC_SENTRY_DSN` na Vercel (entram na CSP); conferir o console do navegador em produção |
| GL-09 | Nenhum segredo no repositório; secret scanning e push protection | ✅ `.env*` no `.gitignore` | GitHub → Settings → Code security: ligar secret scanning e push protection |
| GL-10 | Variáveis de produção separadas do preview | — | Vercel: cada variável da lista abaixo só em **Production**; preview com banco e chaves de staging |
| GL-11 | `pnpm audit` sem alta/crítica | ✅ passo do CI | CI verde |
| GL-12 | Backup externo diário há 7 dias, com heartbeat | ✅ `backup.yml`, `backup-ensaio` no CI | Configuração da [restaurar-backup.md](restaurar-backup.md) e 7 dias rodando |
| GL-13 | Teste de restauração completo e cronometrado | ✅ runbook | Fazer e anotar em [historico-testes.md](historico-testes.md) |
| GL-14 | Chave privada `age` e `CERT_ENCRYPTION_KEY` no gerenciador com acesso de emergência | — | Guardar as duas (SPOF-01, SPOF-07) |
| GL-15 | Sentry recebendo erros do servidor e do PWA, sem dados pessoais | ✅ Etapa 10 (`src/lib/sentry.ts` testado) | Projeto na região UE, "Prevent Storing of IP Addresses", notificações desligadas; DSNs na Vercel; erro de teste: no navegador, `setTimeout(() => { throw new Error("teste do Sentry") })` no console e conferir o evento sem e-mail, cookie nem query string |
| GL-16 | Monitores 1, 2, 3 e 5 do Better Stack | ✅ `/api/health/ready`, heartbeats do J-01 e do J-08 | Criar: (1) página `/login`, (2) API `/api/health/ready`, (3) heartbeat do J-01 → `HEARTBEAT_J01_URL` na Vercel, (5) heartbeat do J-08 → `HEARTBEAT_J08_URL` no ambiente `backup` |
| GL-17 | Limites de gasto (FIN-10 a FIN-12) | — | Vercel US$ 20 sem pausar deploys; Supabase spend cap ligado; Anthropic US$ 40/mês |
| GL-18 | Assinatura do RT validada no verificador oficial | ✅ parte local do S-02 | Validar no verificador do ITI um PMOC emitido com o A1 real (CA-13.1) |
| GL-19 | `audit_log` imutável e `security_event` gravando | ✅ `foundation.test.ts`, `acesso.test.ts` | — |
| GL-20 | Logs sem senha, token ou e-mail | ✅ `tests/integration/logs.test.ts` (LG-34, Etapa 10) | — |
| GL-21 | PWA: perda de rede sem perda de dado | ✅ `tecnico.spec.ts` (com service worker) | Teste manual num iPhone e num Android ([spike-s06.md](spike-s06.md), pendente) |
| GL-22 | Runbooks | ✅ [deploy-e-rollback](deploy-e-rollback.md), [restaurar-backup](restaurar-backup.md), [acesso-emergencia](acesso-emergencia.md), [trocar-certificado](trocar-certificado.md), [rotacionar-segredos](rotacionar-segredos.md), [incidente](incidente.md) | Ler uma vez e ajustar ao seu jeito |
| GL-23 | PDF de 200 equipamentos dentro da meta | ✅ S-01 (AF-11) | Conferir a duração na Vercel no primeiro PMOC grande |
| GL-30 | Política de privacidade, termo de uso e canal do titular | ✅ TL-008, TL-009 (rascunho) e `PRIVACIDADE_EMAIL` | **Texto [A VALIDAR – advogado]**: assumir por escrito ou revisar; criar o e-mail do canal |
| GL-31 | Cláusula de aceite da assinatura eletrônica e de proteção de dados no contrato | — | Contrato modelo [A VALIDAR – advogado] |

## Desejáveis (D, até 4 semanas depois)

| ID | Item | Estado |
|---|---|---|
| GL-24 | Selo diário de auditoria | Depois (`audit_seal`, doc 03 E2) |
| GL-25 | Tela "Saúde do sistema" | Depois (D7.6) |
| GL-26 | Web Vitals | — |
| GL-27 | Teste de carga | Bloqueante só com mais de 60 usuários simultâneos no ano 1 |
| GL-28 | Verificação semanal de hash (INT-13) | — |
| GL-29 | Registro das operações de tratamento e encarregado | [A VALIDAR – advogado] |
| GL-32 | Ensaio do DR-4 | — |

## Variáveis de produção (Vercel, só Production)

`DATABASE_URL` (pooler, `app_rw`) · `DATABASE_DIRECT_URL` (direta, `app_rw`, fila) ·
`BETTER_AUTH_SECRET` · `APP_URL` · `AUTH_IP_HEADERS` · `CRON_SECRET` · `CERT_ENCRYPTION_KEY` ·
`SUPABASE_URL` · `SUPABASE_SERVICE_KEY` · `SUPABASE_STORAGE_BUCKET` · `RESEND_API_KEY` ·
`EMAIL_REMETENTE` · `PRIVACIDADE_EMAIL` · `ANTHROPIC_API_KEY` · `SENTRY_DSN` ·
`NEXT_PUBLIC_SENTRY_DSN` · `SENTRY_ORG` · `SENTRY_PROJECT` · `SENTRY_AUTH_TOKEN` ·
`HEARTBEAT_J01_URL`. Descrição de cada uma no `.env` local e em `src/server/env.ts`. Nunca `IA_RELATORIO=demonstracao` nem
`CSP_MODO=relatorio` em produção.

Antes do primeiro acesso real: Resend com o domínio verificado (SPF e DKIM) e Storage com limite de
50 MB e tipos `image/jpeg`, `image/png` e `application/pdf` no bucket.
