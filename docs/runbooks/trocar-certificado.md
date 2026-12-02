# Runbook – Trocar o certificado do RT e a chave de cifra

**Quando usar:** certificado e-CPF A1 do RT a vencer (o painel avisa 30 dias antes, RN-114; SPOF-04),
troca de RT, suspeita de comprometimento (INC-06, DR-9) ou rotação da `CERT_ENCRYPTION_KEY`.
**Quem executa:** um ADM (troca do certificado) e o operador (troca da chave).
**Fontes:** 04 TL-103 (DM-11); 05 §3.13; 06 §1.6, SEG-54, INC-06, SPOF-07.

## Trocar o certificado (rotina anual)

1. O RT renova o e-CPF A1 na autoridade certificadora e entrega o arquivo `.pfx`/`.p12` e a senha
   **pessoalmente ou por canal seguro** (nunca por e-mail comum).
2. Um ADM abre **Empresa e RT → Certificado** (TL-103), envia o arquivo e a senha.
3. Confira titular, nº de série, emissor e validade na tela. Aviso "O titular do certificado é diferente
   do RT cadastrado" (E-02.6): pare e confira antes de emitir.
4. O certificado anterior fica no histórico (`is_current = false`); os PDFs já assinados continuam
   válidos. Apague o arquivo do computador de quem enviou.

## Certificado comprometido (INC-06)

1. Peça a **revogação** à autoridade certificadora.
2. Envie um certificado novo (passos acima): a emissão passa a usar o novo na hora.
3. Rotacione a `CERT_ENCRYPTION_KEY` (abaixo).
4. Reemitir PMOCs assinados depois da data do comprometimento: [A VALIDAR – advogado].

## Rotacionar a `CERT_ENCRYPTION_KEY`

Não há script de recriptografia (05 §3.13, [A VALIDAR]); o caminho é trocar a chave e reenviar o
certificado, que o próprio sistema cifra com a chave nova.

1. Gere a chave nova: `openssl rand -base64 32`. Guarde-a no gerenciador de senhas (GL-14, SPOF-07).
2. Vercel → Settings → Environment Variables → `CERT_ENCRYPTION_KEY` (só **Production**) → valor novo →
   **Redeploy**.
3. Até o passo 4, emitir PMOC falha com "A chave de cifra do certificado do RT não está configurada no
   servidor.": o certificado gravado foi cifrado com a chave antiga (`encryption_key_ref` diferente).
   Faça a troca fora do horário de emissão.
4. Um ADM reenvia o certificado atual na TL-103 (arquivo + senha). Pronto: a emissão volta a funcionar.
5. Apague a chave antiga do gerenciador de senhas depois de confirmar uma emissão.

Chave perdida (SPOF-07): mesmo procedimento, a partir do passo 1. Nenhum documento já assinado se perde.
