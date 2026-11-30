# Runbook – Spike S-06 no celular (PWA no iPhone)

**Quando usar:** antes da Etapa 6 (docs/07), para aprovar ou reprovar o S-06 (docs/05 §10.4).
**Quem executa:** o dono do projeto, com um iPhone (iOS 17+) e um Android (Chrome).
**Critério:** nada perdido; envio completo ao reconectar.
**Dados:** só fictícios. As fotos de teste podem ser de qualquer coisa, sem pessoas nem documentos.

## O que vai precisar

- O PC com o projeto e o `cloudflared` instalado (`winget install --id Cloudflare.cloudflared`; o
  Windows pede permissão de administrador).
- O PC ligado e com internet **no 1º dia** (instalar) e **no último dia** (enviar). Nos dias do meio,
  não precisa.
- No iPhone: algumas fotos na galeria tiradas pela câmera do próprio iPhone (formato HEIC, o padrão
  em Ajustes > Câmera > Formatos > "Alta Eficiência").

## Dia 1 – instalar e gravar

1. No PC: `pnpm spike:s06`. Espere aparecer "Abra no celular: https://….trycloudflare.com" e o QR
   code.
2. **iPhone:** abra o endereço no **Safari** (o QR code abre pela câmera). Toque em Compartilhar >
   **Adicionar à Tela de Início** > Adicionar. Feche o Safari.
3. Abra o **ícone "S-06"** da tela de início (não o Safari). No painel, confira "Aberto da tela de
   início: sim" e "Service worker controla a página: sim". Se não estiver "sim", feche o app e abra de
   novo.
4. Toque em **Pedir armazenamento persistente**. Anote a mensagem.
5. **Tirar foto (câmera):** tire 3 fotos, uma com o celular em pé e uma deitado. Confira nas
   miniaturas que nenhuma ficou girada.
6. **Escolher da galeria:** escolha 2 fotos da câmera do iPhone. **Galeria pedindo HEIC:** escolha as
   mesmas 2. A legenda de cada miniatura mostra o tipo que o iPhone entregou (ex.: `image/heic` ou
   `image/jpeg`) e o resultado.
7. Toque em **Encher até 300 MB de fotos** e espere a mensagem final (pode levar alguns minutos).
   Confira "MB só no aparelho" ≈ 300.
8. Toque em **Enviar relatório ao PC**. O terminal do PC mostra "Relatório recebido".
9. Ligue o **modo avião**. Feche o app (deslize para cima na lista de apps abertos). Abra de novo pelo
   ícone: o app tem que abrir, com as mesmas contagens. Tire mais 1 foto.

No PC já pode encerrar (`Ctrl+C`). As fotos e os relatórios ficam em `tmp/s06/dados`.

## Dias 2 e 3 – sem conexão

10. Continue em **modo avião**. Uma vez por dia, abra o app pelo ícone e confira que as contagens
    não mudaram. Use o celular normalmente (outros apps, câmera, bloqueio de tela).

## Último dia – reconectar e enviar

11. No PC: `pnpm spike:s06` de novo. **O endereço do túnel muda a cada vez.**
12. No iPhone: desligue o modo avião e abra o app pelo ícone. Em **Servidor**, apague o endereço e
    cole o **novo** endereço mostrado no PC.
13. Toque em **Enviar tudo** e espere. Se parar no meio (sinal fraco), toque de novo: continua de
    onde parou.
14. Toque em **Conferir com o servidor**. O esperado é "Nada perdido: N de N no servidor, sha256
    igual".
15. Toque em **Enviar relatório ao PC**.

## Android

Repita os passos no Chrome: no passo 2, use o menu ⋮ > **Instalar app** (ou "Adicionar à tela
inicial"). Os 3 dias offline podem correr ao mesmo tempo que os do iPhone.

## Resultado

Mande os relatórios (`tmp/s06/dados/relatorios/*.json`) ou diga "terminei o S-06": a IA de código lê
os relatórios e registra o resultado em docs/05 §10.4.

| Reprova se | O que fazer |
|---|---|
| Qualquer foto faltando ou com sha256 diferente na conferência | Pare. A decisão entre seguir com PWA ou ir para Capacitor é do usuário (05 §6.11). |
| O app não abre sem conexão depois de instalado | Idem. |
| Os dados sumiram entre um dia e outro | Idem: é o gatilho 1 de 05 §6.11. |
| HEIC não converte | Não reprova sozinho se o iPhone entregar JPEG pela galeria e pela câmera; registrar. |
| `persist()` negado | Não reprova sozinho; registrar (o iOS concede por heurística). |
