# Runbook – Subir uma versão nova

**Quando usar:** para levar uma mudança do código à produção (teste em `thermoteste.tech`; depois, a VPS
do cliente).
**Quem executa:** o operador.
**Fontes:** 05 ADR-02, §7 (CI/CD), MG-01 a MG-04; 06 SEG-70. Instalação: [instalar-vps.md](instalar-vps.md).

## 1. Preparar (no computador)

1. Criar uma branch curta a partir da `main` (ex.: `textos-padrao`). A `main` continua igual à produção.
2. Fazer a alteração e o commit (Conventional Commits com o ID do requisito).
3. Rodar `biome check`, `tsc --noEmit` e os testes.

## 2. CI no GitHub

4. Enviar a branch (`git push -u origin NOME`). A produção não muda.
5. Acompanhar em **Actions** (cerca de 15 min). As três partes (`check`, `backup-ensaio`, `e2e`) precisam
   ficar verdes. Vermelho: corrigir, enviar de novo, o CI roda outra vez.

## 3. Juntar na `main`

6. Merge da branch na `main` e `git push origin main`. Com o **Autodeploy** ligado, o Dokploy começa o
   deploy sozinho.

## 4. Produção (nesta ordem)

7. **Banco, só se a mudança tem migração nova** (`db/migrations/`). No computador, na `main`:

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\atualizar-banco.ps1
   ```

   Pergunta o texto do Session pooler e a `PMOC_OWNER_PASSWORD`. Deve mostrar `aplicada NNNN_...sql`.
   **Não** use o `criar-banco.ps1` para atualizar: ele regrava as senhas dos papéis, e o pooler do
   Supabase pode recusar a senha nova por alguns minutos (aconteceu em 08/12/2026).
   O banco vem antes do código porque a migração segue o padrão expandir → migrar → contrair (MG-02): a
   versão no ar continua funcionando com o banco novo.
   **Exceção: migração `0028_frequencia_visitas` (DEC-45, Etapa 11.4).** Ela **não** é expandir → migrar →
   contrair: as colunas `visit_frequency` e `visit_months` de `contract` nascem `NOT NULL`, sem valor
   padrão (DM-25). Por isso:
   - com a 0028 aplicada e a versão antiga no ar, **criar e renovar contrato falham** (a versão antiga não
     preenche as colunas novas); o resto da versão antiga funciona;
   - com a versão nova no ar e a 0028 ainda não aplicada, as telas de contrato e a emissão falham.

   Então, para a 0028: (a) com usuários reais, escolher um horário sem uso (enquanto só há dados fictícios, o horário não importa, mas a ordem sim); (b) **desligar o Autodeploy** antes do merge (passo
   6), para o deploy não começar antes da migração; (c) aplicar a migração e, logo em seguida, fazer o
   deploy (passo 8); (d) entre os dois, não criar nem renovar contrato. Depois do deploy, religar o
   Autodeploy.
8. **Deploy:** no Dokploy, aba **Deployments**. Sem Autodeploy, clicar em **Deploy**. Esperar **Done**
   (cerca de 2 min; a versão antiga fica no ar até lá).
9. **Conferir:** `https://thermoteste.tech/api/health/ready` com 200 e `degraded: false`, `/login` com 200
   e a tela ou o PDF que a mudança afetou.

## Se der errado

| Sintoma | O que fazer |
|---|---|
| CI vermelho | Abrir o passo que falhou em **Actions**, corrigir na branch e enviar de novo. |
| Deploy **Error** ou **Cancelled** | Ler o log do deploy. Sem swap, o build pode ser cancelado ([instalar-vps.md](instalar-vps.md), passo 6). |
| Site quebrado depois do deploy | Dokploy → **Deployments** → voltar ao deploy anterior. Migração aplicada não atrapalha a versão antiga (MG-02), **exceto a 0028**: depois dela a versão antiga não cria nem renova contrato e, se um contrato já tiver frequência diferente de mensal, ela trata o contrato como mensal ao emitir ou recalcular o cronograma. Com a 0028, prefira corrigir e subir de novo em vez de voltar. |
| `password authentication failed` no passo 7 | Conferir a senha. Se ela acabou de ser trocada, esperar uns 10 minutos e rodar de novo. |
