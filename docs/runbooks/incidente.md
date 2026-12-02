# Runbook – Incidente

**Quando usar:** sistema fora do ar, suspeita de vazamento entre clientes, conta invadida, segredo
vazado, backup parado (06 §8.2).
**Quem executa:** o operador (responsável pelo incidente); o ADM de contato avisa técnicos e clientes.
**Fontes:** 06 §8.2 (INC-01 a INC-08), §4.3 (DR-1 a DR-9), LG-55.

## Severidade

| Nível | Exemplos | Começar em |
|---|---|---|
| PRI-1 | Fora do ar; suspeita de vazamento entre clientes; conta de provedor ou de ADM invadida; segredo vazado; backup parado há 2 dias | Imediato |
| PRI-2 | Job crítico falhando; PDFs não saem; erro afetando um perfil inteiro | Mesmo dia |
| PRI-3 | Erro isolado; lentidão | Próximo dia útil |

## Passos (todo incidente)

1. **Registrar:** crie `docs/incidentes/{aaaa-mm-dd}-{titulo}.md` com hora de início, sintoma e quem
   avisou. Anote tudo com horário.
2. **Conter:** parar o dano primeiro – rollback ([deploy-e-rollback.md](deploy-e-rollback.md)),
   inativar usuário (TL-107; revoga as sessões), redefinir segundo fator, rotacionar segredo
   ([rotacionar-segredos.md](rotacionar-segredos.md)). O modo manutenção (DSP-21) e o desligamento do
   portal (`PORTAL_DISABLED`) **não existem no MVP** (Depois, D7.7).
3. **Comunicar (PRI-1):** avise o ADM de contato em até 1 h e a cada 2 h até resolver:
   > "Detectamos {sintoma} às {hora}. Impacto: {quem é afetado}. Os técnicos podem continuar
   > trabalhando offline; nada registrado no celular se perde. Próxima atualização às {hora}."
4. **Dados pessoais:** houve acesso, perda ou alteração? Se sim, acione o advogado ou encarregado **no
   mesmo dia**. Comunicação à ANPD e aos titulares em até 3 dias úteis quando houver risco ou dano
   relevante (LG-55, [A VALIDAR – advogado]).
5. **Corrigir:** causa raiz, correção e teste que reproduz o problema.
6. **Encerrar:** registro final em até 5 dias úteis (linha do tempo, causa, impacto, o que muda).
   Guardar por 5 anos.

## Onde olhar

| O quê | Onde |
|---|---|
| Site fora do ar | Better Stack (monitores 1 e 2); `GET /api/health/ready` |
| Erros | Sentry (por `release`, rota, `jobName`, `SYNC-*`) |
| Quem fez o quê | `audit_log` (por `request_id`, `actor_user_id`, `table_name`) |
| Logins, acessos negados, downloads, exportações | `security_event` (`ACESSO_NEGADO`, `DOWNLOAD_ARQUIVO`, `EXPORT_TITULAR`...) |
| Jobs | `job_run`; GitHub Actions (backup) |
| Logs do dia | Vercel → Logs (só 1 dia, OBS-04) |

## Roteiros

| ID | Incidente | Conter | Depois |
|---|---|---|---|
| INC-01 | Suspeita de vazamento entre clientes | Inativar o usuário envolvido; se for defeito, rollback para a versão anterior | `security_event` e `audit_log` pelo `request_id`; listar o que foi visto; passo 4 |
| INC-02 | Conta de ADM comprometida | Outro ADM inativa (revoga sessões) e redefine senha e segundo fator | Revisar `audit_log` do usuário; reverter; se o certificado foi usado, INC-06 |
| INC-03 | Celular de técnico perdido | Revogar as sessões do técnico (inativar e reativar, ou "Encerrar" em Minha conta) | Ver o que estava pendente de envio; passo 4 |
| INC-04 | Sistema fora do ar | Better Stack, status da Vercel e do Supabase; rollback se começou após deploy | DR-1, DR-4, DR-6 |
| INC-05 | Segredo vazado | [rotacionar-segredos.md](rotacionar-segredos.md) | Varrer repositório e logs |
| INC-06 | Certificado do RT comprometido | [trocar-certificado.md](trocar-certificado.md) | Reemissão [A VALIDAR – advogado] |
| INC-07 | Conta de provedor invadida | Trocar senha e MFA, revogar tokens e chaves; suporte do provedor | DR-5; conferir backups no R2 |
| INC-08 | Backup parado | [restaurar-backup.md](restaurar-backup.md), "Se o backup falhar" | Backup sob demanda no Supabase se passou de 24 h |

Sem acesso de nenhum ADM: [acesso-emergencia.md](acesso-emergencia.md).
