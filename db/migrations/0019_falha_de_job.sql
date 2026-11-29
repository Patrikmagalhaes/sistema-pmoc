-- Etapa 5 – notificação de falha final de job (05 §3.9 "falha final gera notificação para os ADMs";
-- 06 OBS-36). Decisão do usuário de 29/11/2026 (delegada): novo valor `JOB_FALHOU` em
-- `notification_event` (03 §4, E11). Vale para os jobs da fila (J-01 a J-03 hoje); o "job falhou" que
-- a decisão A2 a eliminou era o do PDF em fila, que não existe mais.
ALTER TABLE notification DROP CONSTRAINT notification_event_type_check;
ALTER TABLE notification ADD CONSTRAINT notification_event_type_check CHECK (event_type IN (
  'VISITA_AGENDADA', 'VISITA_REMARCADA', 'VISITA_CANCELADA', 'TECNICO_TROCADO',
  'PMOC_AGUARDANDO_ASSINATURA', 'RELATORIO_AGUARDANDO_ASSINATURA', 'RELATORIO_ASSINADO',
  'OCORRENCIAS_PENDENTES', 'JOB_FALHOU'));
