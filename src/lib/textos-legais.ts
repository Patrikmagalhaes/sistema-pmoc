/**
 * Política de privacidade e termo de uso (06 LG-50, LG-42, LG-17, LG-25; GL-30; RNF-05.4). RASCUNHO
 * montado a partir do doc 06 §2 por decisão do usuário (02/12/2026): todo o texto é [A VALIDAR –
 * advogado] e a página mostra o aviso. Mudar o texto = mudar este arquivo e a versão.
 */

export const VERSAO_TEXTOS_LEGAIS = "Rascunho de 06/12/2026";

export const AVISO_RASCUNHO =
  "Rascunho em revisão: este texto ainda não foi revisado juridicamente e pode mudar.";

export interface SecaoLegal {
  titulo: string;
  paragrafos?: string[];
  itens?: string[];
}

/** `{canal}` é trocado pelo e-mail do canal do titular (LG-25) ou pela orientação de falar com o ADM. */
export const POLITICA_DE_PRIVACIDADE: SecaoLegal[] = [
  {
    titulo: "Quem trata os dados",
    paragrafos: [
      "Este sistema é operado pela empresa responsável pela manutenção dos sistemas de climatização (a empresa executora), que decide como os dados pessoais tratados aqui são usados e responde por eles como controladora. O papel da empresa em relação aos dados do PMOC de cada cliente ainda está em definição.",
    ],
  },
  {
    titulo: "Quais dados tratamos e para quê",
    itens: [
      "Administradores e técnicos: nome, e-mail, telefone (opcional), dados de acesso e sessões (endereço IP, navegador, data e hora), para acesso e segurança do sistema e para identificar quem registrou cada informação.",
      "Técnicos: horários de início e fim das visitas e autoria dos registros de manutenção, para o registro do serviço executado (PMOC).",
      "Usuários dos clientes: nome, e-mail, telefone (opcional) e sessões, para acesso ao portal e assinatura de documentos.",
      "Quem assina um documento no portal: nome, e-mail, data e hora com fuso, endereço IP, navegador, resumo (hash) do documento e o texto do aceite, como prova da assinatura.",
      "Quem assina o comprovante de visita no celular do técnico: nome digitado e imagem da assinatura, como prova da visita. Não coletamos CPF nem localização.",
      "Responsável técnico: nome, título, registro profissional, telefone, e-mail e certificado digital, por exigência do PMOC e para a assinatura digital dos documentos.",
      "Fotos dos equipamentos: o técnico é orientado a fotografar só o equipamento; se uma pessoa aparecer, a imagem é tratada apenas como registro técnico.",
      "Qualquer usuário: endereço IP e ações no sistema, para segurança, auditoria e prova.",
    ],
    paragrafos: ["Não coletamos dados sensíveis (como dados de saúde)."],
  },
  {
    titulo: "Bases legais",
    paragrafos: [
      "Conforme o caso: execução de contrato, cumprimento de obrigação legal, exercício regular de direitos e legítimo interesse (art. 7º da Lei 13.709/2018, LGPD).",
    ],
  },
  {
    titulo: "Com quem compartilhamos",
    paragrafos: [
      "Usamos fornecedores que tratam dados por conta da empresa executora. Alguns processam dados fora do Brasil:",
    ],
    itens: [
      "Supabase (banco de dados e arquivos), em São Paulo.",
      "Vercel (hospedagem do sistema), com funções em São Paulo; registros técnicos podem ser processados nos EUA.",
      "Anthropic (geração do texto do relatório da visita por inteligência artificial, modelo Claude), que processa os dados fora do Brasil: há transferência internacional. Recebe só os registros técnicos da visita (equipamentos, atividades, resultados, medições, observações e legendas das fotos); não recebe dados do cliente nem do local (nome, CNPJ, endereço, cidade) nem nome, e-mail, telefone ou IP de pessoas. E-mails e telefones digitados nas observações são removidos antes do envio.",
      "Resend (envio dos e-mails de senha e de segurança), nos EUA.",
      "Sentry (registro de erros do sistema), com o identificador do usuário e sem outros dados pessoais.",
      "Better Stack (monitoramento de disponibilidade), sem dados pessoais.",
      "Cloudflare R2 (cópia de segurança cifrada).",
    ],
  },
  {
    titulo: "Por quanto tempo guardamos",
    paragrafos: [
      "Os documentos do PMOC, relatórios, registros de execução, fotos e assinaturas ficam guardados enquanto forem necessários para cumprir obrigações legais e para prova; nada é eliminado automaticamente. Os prazos de guarda estão em definição.",
      "Mantemos cópias de segurança diárias por 30 dias e mensais por 12 meses. Um dado eliminado do sistema continua nas cópias de segurança até que elas expirem.",
    ],
  },
  {
    titulo: "Seus direitos",
    paragrafos: [
      "Você pode pedir a confirmação e o acesso aos seus dados, a correção, a anonimização, o bloqueio ou a eliminação do que não for necessário, a portabilidade e informações sobre com quem os dados são compartilhados. Nome e telefone você corrige em Minha conta. Dados necessários para cumprir obrigação legal ou para prova podem ser mantidos; nesse caso, explicamos o motivo na resposta.",
      "Para os demais pedidos, {canal}",
    ],
  },
  {
    titulo: "Segurança",
    paragrafos: [
      "Os dados trafegam com criptografia (HTTPS) e ficam cifrados no armazenamento. O acesso é individual, com senha, e com segundo fator para administradores. Cada cliente vê apenas os próprios dados.",
    ],
  },
  {
    titulo: "Cookies",
    paragrafos: [
      "Usamos apenas os cookies necessários para manter a sua sessão. Não usamos cookies de publicidade nem de rastreamento.",
    ],
  },
];

export const TERMO_DE_USO: SecaoLegal[] = [
  {
    titulo: "O sistema",
    paragrafos: [
      "Este sistema registra o Plano de Manutenção, Operação e Controle (PMOC) dos sistemas de climatização atendidos pela empresa executora: cadastro dos equipamentos, cronograma, visitas, relatórios e documentos assinados.",
    ],
  },
  {
    titulo: "Acesso",
    itens: [
      "Não há cadastro público: o acesso é criado pela empresa executora para cada pessoa.",
      "A senha é pessoal e não pode ser compartilhada. Administradores usam também o segundo fator.",
      "Cada cliente vê apenas os dados e documentos dos próprios locais.",
      "Avise a empresa executora se suspeitar de uso indevido da sua conta.",
    ],
  },
  {
    titulo: "Assinatura eletrônica no portal",
    paragrafos: [
      "Ao assinar um documento no portal, você confirma que leu e concorda com o documento exibido. O sistema guarda, como prova, seu nome, e-mail, data e hora, endereço IP, navegador e o resumo (hash) do documento. A validade dessa forma de assinatura entre as partes depende do contrato de serviço com a empresa executora.",
    ],
  },
  {
    titulo: "Uso permitido",
    itens: [
      "Usar o sistema apenas para o acompanhamento e o registro da manutenção.",
      "Não tentar acessar dados de outros clientes nem burlar os controles de acesso.",
      "Registrar informações verdadeiras nas visitas e nos relatórios.",
    ],
  },
  {
    titulo: "Disponibilidade",
    paragrafos: [
      "O sistema pode ficar indisponível em manutenções ou falhas dos fornecedores. O aplicativo do técnico guarda os registros no aparelho e os envia quando a conexão volta.",
    ],
  },
  {
    titulo: "Dados pessoais",
    paragrafos: ["O tratamento de dados pessoais segue a Política de privacidade."],
  },
  {
    titulo: "Alterações",
    paragrafos: [
      "Este termo pode ser atualizado. A versão em vigor fica sempre nesta página, com a data.",
    ],
  },
];
