# Runbook – Deploy e rollback

**Quando usar:** em todo deploy de produção e quando um deploy der erro (DR-1).
**Quem executa:** o operador.
**Fontes:** 05 §7.1 a §7.3 (MG-01 a MG-04); 06 §4.3 (DR-1, DR-2), §4.5 (DSP-30 a DSP-36).

## Deploy comum (sem migração de risco)

1. PR na branch curta, CI verde (biome, tipos, unitários, PDF, integração, auditoria de dependências,
   build, E2E e `backup-ensaio`).
2. Abra o preview da Vercel do PR e confira a tela alterada.
3. Junte na `main` (fast-forward). A Vercel publica sozinha; a troca é atômica (DSP-30).
4. **Teste de fumaça** (DSP-35), em até 5 minutos:
   - `https://{dominio}/api/health` → `200 {"status":"ok","version":...}` com a versão nova;
   - `https://{dominio}/api/health/ready` → `200`;
   - a página `/login` abre.
5. Olhe o Sentry por 15 minutos: erro novo depois do deploy = rollback.

## Deploy com migração

Siga a ordem de DSP-33 (expandir → migrar → contrair):

1. **Backup sob demanda** no painel do Supabase (MG-03). Anote a hora.
2. Migração de **expansão**: `pnpm db:migrate` com `DATABASE_OWNER_URL` de produção (segredo do ambiente
   `production` do GitHub, nunca no seu computador por padrão; MG-01). Migração com trava longa: na janela
   de domingo, 20:00 às 23:00 (DSP-20 [A VALIDAR]).
3. Deploy do código que funciona com as duas formas do banco.
4. Migração de **contração** em outro dia, no mínimo 7 dias depois (prazo do PWA offline).

Nunca altere o banco de produção pelo painel do Supabase (MG-01).

## Rollback (DR-1)

1. Vercel → projeto → **Deployments** → o último deploy bom → **Instant Rollback**. Leva segundos.
2. Repita o teste de fumaça.
3. Corrija o código numa branch, com um teste que reproduz o problema; o deploy seguinte desfaz o
   rollback ("Undo Rollback" fica disponível no painel).
4. Rollback **não** desfaz migração. Com a ordem expandir → migrar → contrair, o código anterior funciona
   com o banco atual. Se a migração estragou dados (DR-2): pare, corrija com nova migração ou restaure o
   backup sob demanda do passo 1 ([restaurar-backup.md](restaurar-backup.md)).

## Mensagem "O sistema foi atualizado"

Depois de um deploy, quem estava com a página aberta pode ver "O sistema foi atualizado. Recarregue a
página." (DSP-32). É esperado; o PWA do técnico não é afetado (usa `/api/sync/v1`).
