# Runbook – Backup externo (J-08) e restauração

**Quando usar:** no teste trimestral de restauração (DSP-14, RNF-13), antes do go-live (GL-13) e nos
desastres DR-2, DR-4, DR-5 e DR-7 (06 §4.3).
**Quem executa:** o operador, num computador com Docker (ou um Postgres local) e a chave **privada** do
`age`, que só existe no gerenciador de senhas (06 §1.6).
**Fontes:** 05 §3.9 (J-08) e §7.5; 06 §4.2 (DSP-10 a DSP-16), §4.3, §1.6, GL-12 a GL-14.

## Como o backup funciona

| Peça | Onde | O quê |
|---|---|---|
| Workflow | `.github/workflows/backup.yml`, todo dia às 05:00 UTC (02:00 em São Paulo) e à mão (`Run workflow`) | Roda `scripts/backup/banco.sh` e `scripts/backup/arquivos.sh` |
| Banco | `daily/pmoc-{data}.dump.age` (e `monthly/` no dia 1) | `pg_dump --format=custom` dos esquemas `public` e `pgboss`, com o papel `backup_ro`, validado com `pg_restore --list` e cifrado com `age` antes de sair do runner |
| Manifesto | `manifest/{data}.json` | `sha256` e tamanho do arquivo cifrado, conferidos baixando de volta do R2 |
| Arquivos | `files/{storage_key}.age` | Objetos do Storage registrados em `stored_file` nos últimos 3 dias, um a um, cifrados; o que já está no R2 é pulado |
| Heartbeat | Better Stack, monitor 5 | Só é chamado se as duas partes terminaram sem erro (DSP-13) |
| Ensaio no CI | Job `backup-ensaio` do `ci.yml` | Mesmo dump, restaurado num banco novo, com a contagem de linhas de cada tabela comparada |

## Configuração inicial (uma vez, antes do go-live)

1. **Chaves `age`** (num computador seu, nunca no GitHub):
   ```bash
   age-keygen -o pmoc-backup-chave.txt   # mostra a chave pública (age1...)
   ```
   Guarde o arquivo inteiro (chave **privada**) no gerenciador de senhas, com acesso de emergência, e
   uma cópia impressa fora do escritório (GL-14; [A VALIDAR]). Apague o arquivo do computador.
2. **Cloudflare R2** (conta separada do Supabase, com MFA, SEG-73): crie o bucket com jurisdição UE se
   disponível (LG-41) e configure:
   - bucket lock: `daily/` 35 dias, `monthly/` 400 dias, `files/` 400 dias [A VALIDAR] (DSP-12);
   - regra de ciclo de vida que apaga depois desses prazos;
   - um token de API com permissão de leitura e escrita **só neste bucket**.
3. **Papel `backup_ro` no Supabase**: o `db/bootstrap.sql` já cria; defina a senha com
   `BACKUP_RO_PASSWORD` no `pnpm db:migrate` com `DATABASE_ADMIN_URL`. A migração `0025_backup.sql` dá a
   ele leitura também na fila (`pgboss`).
4. **GitHub → Settings → Environments → `backup`**, segredos:

   | Segredo | Valor |
   |---|---|
   | `BACKUP_DATABASE_URL` | `postgres://backup_ro:{senha}@db.{projeto}.supabase.co:5432/postgres?sslmode=require` (conexão **direta**, não o pooler; DSP-10) |
   | `AGE_RECIPIENT` | a chave pública `age1...` |
   | `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `SUPABASE_STORAGE_BUCKET` | os mesmos do Storage da aplicação |
   | `R2_ENDPOINT` | `https://{conta}.r2.cloudflarestorage.com` |
   | `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | do token do passo 2 |
   | `HEARTBEAT_J08_URL` | URL do heartbeat do monitor 5 do Better Stack (alerta se faltar por 26 h, OBS-31) |

5. Confira a versão maior do Postgres do projeto (Settings → Infrastructure). Se não for 17, troque
   `PG_MAJOR` em `backup.yml` e a imagem do job `backup-ensaio` do `ci.yml`.
6. Rode o workflow à mão com **"Copiar todos os arquivos"** marcado (primeira cópia completa). Depois,
   o agendamento diário copia só os novos.
7. GL-12: deixe rodar 7 dias e confira no R2 os 7 `daily/` e no Better Stack os heartbeats.

## Teste de restauração (trimestral; GL-13 antes do go-live)

Cronometre do passo 1 ao 7 e anote em [historico-testes.md](historico-testes.md).

1. **Baixe** o dump mais recente e o manifesto (painel do R2 ou `aws s3 cp --endpoint-url ...`).
2. **Confira** o `sha256` do arquivo cifrado contra o manifesto:
   ```bash
   sha256sum pmoc-AAAA-MM-DD.dump.age   # igual ao "sha256" de manifest/AAAA-MM-DD.json
   ```
3. **Suba um Postgres local** da mesma versão maior da produção:
   ```bash
   docker run -d --name pmoc-restauracao -e POSTGRES_PASSWORD=postgres -p 55432:5432 postgres:17
   ```
4. **Prepare o banco** (papéis, extensões e permissões; o dump por esquema não traz extensões):
   ```bash
   psql postgres://postgres:postgres@localhost:55432/postgres -c "CREATE DATABASE pmoc"
   psql postgres://postgres:postgres@localhost:55432/pmoc -v ON_ERROR_STOP=1 -f db/bootstrap.sql
   psql postgres://postgres:postgres@localhost:55432/pmoc -c "ALTER DATABASE pmoc OWNER TO pmoc_owner"
   ```
5. **Decifre e restaure** (a chave privada vem do gerenciador de senhas para um arquivo temporário):
   ```bash
   age -d -i chave.txt -o pmoc.dump pmoc-AAAA-MM-DD.dump.age
   pg_restore --list pmoc.dump | grep -Ev '^[0-9]+; [0-9]+ [0-9]+ SCHEMA - public ' > lista.txt
   pg_restore --exit-on-error --use-list=lista.txt \
     --dbname=postgres://postgres:postgres@localhost:55432/pmoc pmoc.dump
   ```
   O banco novo já tem o esquema `public`, então a criação dele sai da lista (senão o `pg_restore`
   para em `schema "public" already exists`); comentário e permissões do esquema continuam. Restaure
   de um **arquivo**, não de um pipe. Apague `chave.txt`, `pmoc.dump` e `lista.txt` em seguida.
6. **Confira**:
   ```sql
   SELECT count(*) FROM schema_migration;                  -- igual ao número de arquivos em db/migrations
   SELECT max(occurred_at) FROM audit_log;                 -- perto da hora do backup
   SELECT count(*) FROM pmoc_version; SELECT count(*) FROM stored_file;
   SELECT max(started_at) FROM job_run WHERE job_name = 'J-01';
   ```
   (`pnpm audit:verify` é do selo de auditoria, que é "Depois", INT-18.)
7. **Arquivos de amostra** (INT-13): escolha 10 linhas de `stored_file`, baixe `files/{storage_key}.age`,
   decifre e compare o `sha256sum` com `stored_file.sha256`.
8. Remova o contêiner (`docker rm -f pmoc-restauracao`) e apague os arquivos baixados.

## Desastres (06 §4.3)

| Caso | Use este runbook assim |
|---|---|
| DR-2 (migração estragou dados) | Prefira o backup sob demanda do painel do Supabase feito antes da migração (MG-03). O R2 é a segunda opção. |
| DR-4 / DR-5 (Supabase fora ou conta perdida) | Passos 1 a 5 num Postgres gerenciado novo (outro projeto Supabase ou outro provedor), rode `pnpm db:migrate` para conferir que nada falta e aponte `DATABASE_URL` e `DATABASE_DIRECT_URL` para ele. Arquivos: copie `files/` decifrando para o novo Storage, na mesma chave. |
| DR-7 (arquivo sumido ou corrompido) | Baixe `files/{storage_key}.age`, decifre, confira o `sha256` com `stored_file.sha256` e grave de volta no Storage na mesma chave. |
| DR-8 (chave privada perdida) | Gere novo par (passo 1 da configuração), troque `AGE_RECIPIENT` e rode o workflow com "todos os arquivos". Os backups antigos ficam ilegíveis. |

## Se o backup falhar (INC-08)

1. GitHub → Actions → `backup` → a execução com erro: o passo que falhou diz se foi banco, arquivos ou R2.
2. Corrija e rode à mão (`Run workflow`).
3. Se passou de 24 h sem backup bom, faça também um backup sob demanda no painel do Supabase.

## Limites conhecidos

- O dump é de `public` e `pgboss`. Papéis e extensões vêm do `db/bootstrap.sql` (passo 4); as tabelas
  `auth_*` estão em `public` e vão junto.
- Objeto enviado ao Storage sem `stored_file` (envio preparado e nunca confirmado) não é copiado: não
  é referenciado por nada.
- Registros que o técnico enviou depois do último backup se perdem numa restauração (TD-04, RPO de 24 h).
