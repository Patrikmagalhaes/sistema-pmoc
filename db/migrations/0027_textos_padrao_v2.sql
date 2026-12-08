-- Textos padrão definitivos, versão 2 (03 §2.11 `standard_text`; AF-16; PRD P2 e P5; TL-206).
-- Aprovados pelo usuário em 08/12/2026: o aceite (P5) e o termo do comprovante ficam com o texto da
-- versão 1 sem o aviso de provisório; as recomendações (P2) foram redigidas pela IA a pedido do
-- usuário. A tabela é só de inclusão (bloco [I]): a versão 1 fica, e quem a gravou continua com ela.
-- Nada aqui é regra normativa nem cita norma como origem.
-- O trigger de auditoria exige contexto (aviso no topo de 0006_triggers.sql).
SELECT set_config('app.source', 'SISTEMA', true);

-- P2 (DEC-19; RN-012): parágrafos separados por linha em branco (um parágrafo por bloco no PDF).
INSERT INTO standard_text (code, version, body) VALUES (
  'RECOMENDACOES_PMOC',
  2,
  'Em caso de falha do equipamento, como parada, ruído ou vibração anormal, gotejamento ou vazamento de água, formação de gelo na tubulação ou perda de rendimento: desligue o equipamento pelo controle remoto ou pelo disjuntor, não tente reparos por conta própria e comunique a empresa executora para atendimento.

Em caso de emergência, como fumaça, fogo, faíscas, cheiro de queimado, choque elétrico ou suspeita de vazamento de fluido refrigerante: desligue a alimentação elétrica do equipamento no quadro de disjuntores, se for seguro fazê-lo; afaste as pessoas e ventile o ambiente; acione o Corpo de Bombeiros (193) ou o SAMU (192) quando houver risco à vida ou à saúde; e, em seguida, comunique a empresa executora.

Não utilize água para combater fogo em equipamento ligado à energia elétrica.

Até o atendimento técnico, mantenha o equipamento desligado e sinalizado. Anote a data, a hora e o que foi observado, para informar ao técnico.

Somente técnicos da empresa executora ou profissionais habilitados podem abrir, reparar ou religar o equipamento após uma falha ou emergência. O equipamento só deve voltar a operar depois da avaliação técnica.

Os contatos da empresa executora e do responsável técnico constam na identificação deste PMOC.'
);

-- P5 (RN-123; TL-307).
INSERT INTO standard_text (code, version, body) VALUES (
  'ACEITE_ASSINATURA',
  2,
  'Declaro que li o documento exibido e concordo com o seu conteúdo. Esta assinatura eletrônica é feita com o meu usuário no portal e registra o meu nome, e-mail, data e hora, endereço IP e o resumo SHA-256 do documento.'
);

-- TL-206 (RN-189).
INSERT INTO standard_text (code, version, body) VALUES (
  'TERMO_COMPROVANTE',
  2,
  'Declaro que acompanhei a visita técnica descrita acima, no local e na data indicados. Este comprovante não substitui a assinatura do relatório da visita.'
);
