/**
 * Etapa 2 – FL-01 no navegador: TL-001 a TL-004 (04 §4.1, §4.5), estados SEM_ACESSO e SESSAO_EXPIRADA
 * (04 §1.2), RN-194 (ADM só acessa TL-004 até ativar o segundo fator) e SEG-16 (token fora da URL).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { gerarPkcs12 } from "../fixtures/certificado";
import { E2E, usuario } from "./dados";
import { totp } from "./totp";

/**
 * Cada login sai de um IP próprio (`x-real-ip`, o cabeçalho que o servidor de E2E confia). O limite
 * por IP (SEG-60) só zera depois de 1 min sem tentativas, e o spec faz mais de 20 logins seguidos.
 */
let ipDoTeste = 0;

/**
 * Abre o menu do usuário (doc 08 §3.9) até `item` aparecer: o clique logo após a navegação pode chegar
 * antes da hidratação e não abrir o menu.
 */
async function abrirMenuDoUsuario(page: Page, item: ReturnType<Page["getByRole"]>) {
  const menu = page.getByRole("button", { name: /^Menu do usuário/ });
  await expect(async () => {
    if ((await menu.getAttribute("aria-expanded")) !== "true") await menu.click();
    await expect(item).toBeVisible({ timeout: 1_000 });
  }).toPass();
}

/** Valor de um item da DescriptionList (`dt` = rótulo, primeiro `dd` = valor). */
const valorDoTermo = (page: Page, rotulo: string) =>
  page
    .locator("dl > div")
    .filter({ has: page.locator("dt", { hasText: new RegExp(`^${rotulo}$`) }) })
    .locator("dd")
    .first();

/** "Sair" fica no menu do usuário (doc 08 §3.9); na TL-004 é um botão direto. */
async function sair(page: Page) {
  const botao = page.getByRole("button", { name: "Sair" });
  const menu = page.getByRole("button", { name: /^Menu do usuário/ });
  await expect(menu.or(botao).first()).toBeVisible(); // a página pode ainda estar carregando
  if (await menu.count()) await abrirMenuDoUsuario(page, botao);
  await botao.click();
}

async function entrar(page: Page, email: string, senha: string) {
  ipDoTeste += 1;
  await page.setExtraHTTPHeaders({
    "x-real-ip": `10.0.${Math.floor(ipDoTeste / 250)}.${ipDoTeste % 250}`,
  });
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha", { exact: true }).fill(senha);
  await page.getByRole("button", { name: "Entrar" }).click();
}

const ultimoLink = () => {
  const arquivos = readdirSync(E2E.emailDir).sort();
  const texto = readFileSync(join(E2E.emailDir, arquivos.at(-1) as string), "utf8");
  return texto.match(/(\/senha\/definir\?token=[\w-]+)/)?.[1] as string;
};

let segredoAdm = "";

test("sem sessão: rota protegida leva ao login com retorno (SESSAO_EXPIRADA)", async ({ page }) => {
  await page.goto("/cliente");
  await expect(page).toHaveURL(/\/login\?voltar=%2Fcliente/);
  await expect(page.getByText("Sua sessão expirou. Entre de novo.")).toBeVisible();
});

test("E-01.1: senha errada mostra mensagem única", async ({ page }) => {
  await entrar(page, usuario("CLIENTE").email, "senha totalmente errada");
  await expect(page.locator('[data-tom="danger"]')).toHaveText("E-mail ou senha incorretos.");
  await entrar(page, "ninguem@exemplo.test", "senha totalmente errada");
  await expect(page.locator('[data-tom="danger"]')).toHaveText("E-mail ou senha incorretos.");
});

test("CLIENTE entra no portal e não acessa a administração (CA-01.3)", async ({ page }) => {
  const u = usuario("CLIENTE");
  await entrar(page, u.email, u.senha);
  await expect(page).toHaveURL(/\/cliente$/);
  await expect(page.getByRole("button", { name: `Menu do usuário: ${u.nome}` })).toBeVisible();
  const r = await page.goto("/adm");
  expect(r?.status()).toBe(403);
  await expect(page.getByText("Você não tem acesso a esta página.")).toBeVisible();
});

test("TECNICO entra no app e volta para a rota pedida", async ({ page }) => {
  const u = usuario("TECNICO");
  await page.goto("/tecnico");
  await page.getByLabel("E-mail").fill(u.email);
  await page.getByLabel("Senha", { exact: true }).fill(u.senha);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/tecnico$/);
  await sair(page);
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/tecnico");
  await expect(page).toHaveURL(/\/login\?voltar=/);
});

test("RN-194: ADM sem segundo fator só acessa TL-004; ativa e recebe 10 códigos", async ({
  page,
}) => {
  const u = usuario("ADM");
  await entrar(page, u.email, u.senha);
  await expect(page).toHaveURL(/\/conta\/segundo-fator$/);
  await page.goto("/adm");
  await expect(page).toHaveURL(/\/conta\/segundo-fator$/);

  await page.getByLabel("Confirme sua senha").fill(u.senha);
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(page.getByAltText("QR code para o aplicativo autenticador")).toBeVisible();
  segredoAdm = (await page.locator('[data-slot="chave"]').textContent()) ?? "";
  expect(segredoAdm).toMatch(/^[A-Z2-7]+=*$/);

  await page.getByLabel("Código do aplicativo").fill("000000");
  await page.getByRole("button", { name: "Confirmar código" }).click();
  await expect(page.locator('[data-tom="danger"]')).toHaveText("Código incorreto.");

  await page.getByLabel("Código do aplicativo").fill(totp(segredoAdm));
  await page.getByRole("button", { name: "Confirmar código" }).click();
  await expect(
    page.getByRole("list", { name: "Códigos de recuperação" }).getByRole("listitem"),
  ).toHaveCount(10);
  const concluir = page.getByRole("button", { name: "Concluir" });
  await expect(concluir).toBeDisabled();
  await page.getByLabel("Guardei os códigos em local seguro").check();
  await concluir.click();
  await expect(page).toHaveURL(/\/adm$/);
  await expect(page.getByRole("button", { name: `Menu do usuário: ${u.nome}` })).toBeVisible();
});

test("ADM com segundo fator: login pede o código do aplicativo", async ({ page }) => {
  test.skip(!segredoAdm, "depende do teste anterior");
  const u = usuario("ADM");
  await entrar(page, u.email, u.senha);
  await expect(page.getByLabel("Código do aplicativo autenticador")).toBeVisible();
  await page.getByLabel("Código do aplicativo autenticador").fill(totp(segredoAdm));
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/adm$/);
  await page.goto("/conta/segundo-fator");
  await expect(page.getByText(/Segundo fator ativo desde \d{2}\/\d{2}\/\d{4}/)).toBeVisible();
});

test("recuperação: resposta genérica, token sai da URL (SEG-16) e a nova senha funciona", async ({
  page,
}) => {
  const u = usuario("CLIENTE");
  await page.goto("/senha/esqueci");
  await page.getByLabel("E-mail").fill(u.email);
  await page.getByRole("button", { name: "Enviar link" }).click();
  await expect(
    page.getByText("Se o e-mail estiver cadastrado, você receberá um link."),
  ).toBeVisible();

  await page.goto(ultimoLink());
  await expect(page).toHaveURL(/\/senha\/definir$/); // sem ?token=
  await page.getByLabel("Nova senha").fill("curta");
  await page.getByLabel("Repetir senha").fill("curta");
  await page.getByRole("button", { name: "Salvar senha" }).click();
  await expect(page.getByText("A senha precisa ter pelo menos 8 caracteres.")).toBeVisible();

  await page.getByLabel("Nova senha").fill("nova frase da cliente");
  await page.getByLabel("Repetir senha").fill("nova frase da cliente");
  await page.getByRole("button", { name: "Salvar senha" }).click();
  await expect(page).toHaveURL(/\/login\?senha=alterada/);
  await expect(page.getByText("Senha alterada. Entre com a nova senha.")).toBeVisible();
  await entrar(page, u.email, "nova frase da cliente");
  await expect(page).toHaveURL(/\/cliente$/);
});

test("E-01.4: link inválido mostra só 'Pedir novo link'", async ({ page }) => {
  await page.goto("/senha/definir?token=token-que-nao-existe-123456");
  await expect(page).toHaveURL(/\/senha\/definir$/);
  await expect(page.getByText("Link inválido ou expirado.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Pedir novo link" })).toBeVisible();
  await expect(page.getByLabel("Nova senha")).toHaveCount(0);
});

// ---- TL-106 / TL-107 – gestão de usuários pelo ADM (FL-05) ------------------------------------

async function entrarAdm(page: Page) {
  const u = usuario("ADM");
  await entrar(page, u.email, u.senha);
  await page.getByLabel("Código do aplicativo autenticador").fill(totp(segredoAdm));
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/adm$/);
}

test("isolamento: CLIENTE e TECNICO não abrem a gestão de usuários (CA-01.3)", async ({ page }) => {
  for (const perfil of ["CLIENTE", "TECNICO"] as const) {
    const u = usuario(perfil);
    await entrar(page, u.email, perfil === "CLIENTE" ? "nova frase da cliente" : u.senha);
    await expect(page).not.toHaveURL(/\/login/);
    for (const rota of [
      "/adm/usuarios",
      "/adm/usuarios/novo",
      "/adm/tipos",
      "/adm/tipos/novo",
      "/adm/clientes",
      "/adm/clientes/novo",
      "/adm/locais/novo",
      "/adm/contratos/novo",
      "/adm/equipamentos/novo",
      "/adm/empresa",
      "/adm/empresa/certificado",
    ]) {
      const r = await page.goto(rota);
      expect(r?.status(), `${perfil} ${rota}`).toBe(403);
    }
    await page
      .getByRole("button", { name: "Ir para o início" })
      .or(page.getByRole("link", { name: "Ir para o início" }))
      .click();
    await sair(page);
    await expect(page).toHaveURL(/\/login$/);
  }
});

test("ADM cria técnico; o link inicial define a senha e o técnico entra (FL-05, DFT-01)", async ({
  page,
}) => {
  test.skip(!segredoAdm, "depende do segundo fator do ADM");
  await entrarAdm(page);
  await page.getByRole("link", { name: "Usuários" }).click();
  await expect(page).toHaveURL(/\/adm\/usuarios$/);
  await page.getByRole("link", { name: "Novo usuário" }).click();

  await page.getByRole("button", { name: "Salvar" }).click(); // UF-01: valida antes de enviar
  await expect(page.getByText("Informe o nome.")).toBeVisible();

  await page.getByLabel("Nome").fill("Rafael Técnico Novo");
  await page.getByLabel("E-mail").fill("rafael.novo@exemplo.test");
  await page.getByLabel("Perfil").selectOption("TECNICO");
  await page.getByLabel("Telefone (opcional)").fill("11987654321");
  await expect(page.getByLabel("Telefone (opcional)")).toHaveValue("(11) 98765-4321"); // UF-03
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(
    page.getByText("Usuário criado. Enviamos o link para definir a senha."),
  ).toBeVisible();
  // RN-179: depois de criado, o perfil é só leitura (sem campo editável)
  await expect(page.getByLabel("Perfil")).toHaveCount(0);
  await expect(valorDoTermo(page, "Perfil")).toHaveText("Técnico");

  // E-mail repetido (E-05.1)
  await page.goto("/adm/usuarios/novo");
  await page.getByLabel("Nome").fill("Duplicado");
  await page.getByLabel("E-mail").fill("rafael.novo@exemplo.test");
  await page.getByLabel("Perfil").selectOption("TECNICO");
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.locator('[data-slot="erro-campo"]')).toHaveText("Este e-mail já está em uso.");

  // Lista com busca (UL-02: filtro na URL)
  await page.goto("/adm/usuarios");
  await page.getByLabel("Buscar").fill("rafael.novo");
  await page.getByRole("button", { name: "Filtrar" }).click();
  await expect(page).toHaveURL(/busca=rafael\.novo/);
  await expect(page.locator("tbody tr")).toHaveCount(1);

  // O técnico define a senha pelo link e entra
  await sair(page);
  await expect(page).toHaveURL(/\/login$/);
  await page.goto(ultimoLink());
  await page.getByLabel("Nova senha").fill("frase do rafael novo");
  await page.getByLabel("Repetir senha").fill("frase do rafael novo");
  await page.getByRole("button", { name: "Salvar senha" }).click();
  await expect(page).toHaveURL(/\/login\?senha=alterada/); // espera gravar antes de sair da página
  await entrar(page, "rafael.novo@exemplo.test", "frase do rafael novo");
  await expect(page).toHaveURL(/\/tecnico$/);
});

test("ADM inativa com confirmação; o usuário perde o acesso; reativar devolve (RN-141, UF-09)", async ({
  page,
}) => {
  test.skip(!segredoAdm, "depende do segundo fator do ADM");
  await entrarAdm(page);
  await page.goto("/adm/usuarios?busca=rafael.novo");
  await page.getByRole("link", { name: "Rafael Técnico Novo" }).click();
  await page.getByRole("button", { name: "Inativar", exact: true }).click();
  await expect(page.getByText(/O usuário perde o acesso na hora/)).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Inativar usuário" }).click();
  await expect(
    page.getByText("Usuário inativado. As sessões dele foram encerradas."),
  ).toBeVisible();
  await expect(page.locator('h1 + [data-slot="estado"]')).toContainText("Inativo");

  // Inativo some da lista padrão (UL-03) e aparece com o filtro
  await page.goto("/adm/usuarios?busca=rafael.novo");
  await expect(page.getByText("Nenhum resultado para os filtros.")).toBeVisible();
  await page.goto("/adm/usuarios?busca=rafael.novo&situacao=INATIVO");
  await expect(page.locator("tbody tr")).toHaveCount(1);

  // Próprio ADM: "Inativar" desabilitado (E-05.2)
  await page.goto(`/adm/usuarios?busca=${encodeURIComponent(usuario("ADM").email)}&situacao=TODOS`);
  await page
    .locator("tbody")
    .getByRole("link", { name: usuario("ADM").nome })
    .click();
  await expect(page.getByRole("button", { name: "Inativar" })).toBeDisabled();

  await sair(page);
  await expect(page).toHaveURL(/\/login$/);
  await entrar(page, "rafael.novo@exemplo.test", "frase do rafael novo");
  await expect(page.locator('[data-tom="danger"]')).toHaveText("E-mail ou senha incorretos."); // E-01.2

  await entrarAdm(page);
  await page.goto("/adm/usuarios?busca=rafael.novo&situacao=INATIVO");
  await page.getByRole("link", { name: "Rafael Técnico Novo" }).click();
  await page.getByRole("button", { name: "Reativar" }).click();
  await expect(page.getByText("Usuário reativado.")).toBeVisible();
});

// ---- TL-005 – Minha conta (fica por último: troca a senha do técnico de teste) -----------------

test("TL-005: técnico corrige os dados, vê as sessões e troca a senha (LG-21, SEG-04, SEG-13)", async ({
  browser,
}) => {
  const u = usuario("TECNICO");
  // Duas sessões: a segunda deve cair quando a senha mudar (SEG-04).
  const outro = await browser.newContext();
  const pagina2 = await outro.newPage();
  await entrar(pagina2, u.email, u.senha);
  await expect(pagina2).toHaveURL(/\/tecnico$/);

  const page = await (await browser.newContext()).newPage();
  await entrar(page, u.email, u.senha);
  await expect(page).toHaveURL(/\/tecnico$/);
  const minhaConta = page.getByRole("link", { name: "Minha conta" });
  await abrirMenuDoUsuario(page, minhaConta);
  await minhaConta.click();
  await expect(page).toHaveURL(/\/conta$/);

  // SEG-12: o e-mail aparece, mas só o administrador o troca (não há campo de e-mail)
  await expect(page.getByText(u.email)).toBeVisible();
  await expect(page.getByLabel("E-mail")).toHaveCount(0);
  await page.getByLabel("Nome").fill("Tiago Técnico Corrigido");
  await page.getByRole("button", { name: "Salvar dados" }).click();
  await expect(page.getByText("Dados salvos.")).toBeVisible();

  await expect(page.getByText("Esta sessão")).toBeVisible();
  await expect(page.getByRole("button", { name: "Encerrar", exact: true })).toHaveCount(1);

  await page.getByLabel("Senha atual").fill("senha errada qualquer");
  await page.getByLabel("Nova senha", { exact: true }).fill("frase nova do tecnico");
  await page.getByLabel("Repetir nova senha").fill("frase nova do tecnico");
  await page.getByRole("button", { name: "Trocar senha" }).click();
  await expect(page.getByText("Senha atual incorreta.")).toBeVisible();

  await page.getByLabel("Senha atual").fill(u.senha);
  await page.getByRole("button", { name: "Trocar senha" }).click();
  await expect(page.getByText("Senha alterada. As outras sessões foram encerradas.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Encerrar", exact: true })).toHaveCount(0);

  // A outra sessão caiu; a senha nova vale.
  await pagina2.goto("/tecnico");
  await expect(pagina2).toHaveURL(/\/login\?voltar=/);
  await entrar(pagina2, u.email, "frase nova do tecnico");
  await expect(pagina2).toHaveURL(/\/tecnico$/);
  await outro.close();
});

// ---- Etapa 3 – TL-104 / TL-105 – biblioteca (FL-03; RF-08) ------------------------------------

test("FL-03: ADM cria tipo com grupo, inclui atividades e inativa (CA-08.1, E-03.2, E-03.5, RN-051)", async ({
  page,
}) => {
  test.skip(!segredoAdm, "depende do segundo fator do ADM");
  await entrarAdm(page);
  await page.getByRole("link", { name: "Tipos de equipamento" }).click();
  await page.getByRole("link", { name: "Novo tipo" }).first().click();

  await page.getByLabel("Nome", { exact: true }).fill("Janela E2E");
  await page.getByLabel("Sigla").fill("jne");
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByText("Inclua ao menos um grupo.")).toBeVisible(); // E-03.2
  await page.getByLabel("Grupo 1").fill("Parede");
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("heading", { name: "Janela E2E (JNE)" })).toBeVisible();
  await expect(page.getByText("Tipo criado.")).toBeVisible();

  // CA-08.1: medição sem unidade é recusada
  await page.getByRole("button", { name: "Nova atividade" }).click();
  await page.getByLabel("Título").fill("Medir tensão");
  await page.getByLabel("Periodicidade padrão").selectOption("MT");
  await page.getByLabel("Natureza").selectOption("MEDICAO");
  await page.getByRole("button", { name: "Incluir atividade" }).click();
  await expect(page.getByText("Informe a unidade da medição.")).toBeVisible();
  await page.getByLabel("Unidade").fill("V");
  await page.getByLabel("Exige foto").check();
  await page.getByRole("button", { name: "Incluir atividade" }).click();
  await expect(page.getByText("Atividade incluída.")).toBeVisible();

  await page.getByRole("button", { name: "Nova atividade" }).click();
  await page.getByLabel("Título").fill("Limpar filtro");
  await page.getByLabel("Periodicidade padrão").selectOption("MM");
  await page.getByLabel("Natureza").selectOption("VERIFICACAO");
  await page.getByRole("button", { name: "Incluir atividade" }).click();
  await expect(page.getByText("Atividade incluída.")).toBeVisible();

  // RN-051: mensal antes de trimestral
  const tabela = page.getByRole("table", { name: "Atividades padrão" }).locator("tbody tr");
  await expect(tabela.nth(0)).toContainText("Limpar filtro");
  await expect(tabela.nth(1)).toContainText("Medir tensão");
  await expect(tabela.nth(1)).toContainText("Medição (V)");

  // E-03.5: mudar a periodicidade avisa que PMOCs criados não mudam
  await tabela.nth(0).getByRole("button", { name: "Editar" }).click();
  await page.getByLabel("Periodicidade padrão").selectOption("MS");
  await page.getByRole("button", { name: "Salvar atividade" }).click();
  await expect(page.getByText("A nova periodicidade não altera PMOCs já criados.")).toBeVisible();

  // E-03.2: o único grupo de tipo ativo não pode ser inativado
  const grupos = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Grupos permitidos" }) });
  await grupos.getByRole("button", { name: "Inativar", exact: true }).click();
  await grupos.getByRole("dialog").getByRole("button", { name: "Inativar grupo" }).click();
  await expect(grupos.getByText("Inclua ao menos um grupo.")).toBeVisible();
  await grupos.getByRole("button", { name: "Voltar" }).click();

  // Tipo sem uso: inativar (UF-09) e ver na lista só com o filtro (UL-03)
  await page
    .locator("header")
    .filter({ has: page.getByRole("heading", { level: 1 }) })
    .getByRole("button", { name: "Inativar", exact: true })
    .click();
  await page.getByRole("dialog").getByRole("button", { name: "Inativar tipo" }).click();
  await expect(page.locator('h1 + [data-slot="estado"]')).toHaveText("Inativo");
  await page.goto("/adm/tipos");
  await expect(page.getByRole("link", { name: "Janela E2E" })).toHaveCount(0);
  await page.getByLabel("Mostrar inativos").check();
  await page.getByRole("button", { name: "Aplicar" }).click();
  await expect(page.getByRole("link", { name: "Janela E2E" })).toBeVisible();
});

// ---- Etapa 3 – TL-108 a TL-110 – clientes e locais (FL-04; RF-05, RF-06) -----------------------

test("FL-04: ADM cria cliente e local; código gerado; exclusão bloqueada com motivo (E-04.1, E-04.2, E-04.7)", async ({
  page,
}) => {
  test.skip(!segredoAdm, "depende do segundo fator do ADM");
  await entrarAdm(page);
  await page.getByRole("link", { name: "Clientes", exact: true }).click();
  await page.getByRole("link", { name: "Novo cliente" }).first().click();

  await page.getByLabel("Razão social").fill("Clínica E2E Ltda");
  await page.getByLabel("CNPJ").fill("11222333000181"); // já é do Cliente A (seed)
  await page.getByLabel("Logradouro").fill("Rua das Flores");
  await page.getByLabel("s/n").check();
  await expect(page.getByLabel("Número")).toBeDisabled();
  await page.getByLabel("Cidade").fill("Florianópolis");
  await page.getByLabel("UF").selectOption("SC");
  await page.getByLabel("CEP").fill("8802030");
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByText("O CEP tem 8 dígitos.")).toBeVisible(); // CA-05.3
  await page.getByLabel("CEP").fill("88020300");
  await expect(page.getByLabel("CEP")).toHaveValue("88020-300");
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.locator('[data-tom="danger"]')).toContainText(
    "Já existe cliente com este CNPJ: Clínica Alfa Ltda.",
  );
  await expect(page.getByRole("link", { name: "Abrir o cliente existente" })).toBeVisible();

  await page.getByLabel("CNPJ").fill("12345678000196");
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByText("CNPJ inválido.")).toBeVisible(); // E-04.1
  await page.getByLabel("CNPJ").fill("12ABC34501DE35");
  await expect(page.getByLabel("CNPJ")).toHaveValue("12.ABC.345/01DE-35");
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("heading", { name: "Clínica E2E Ltda" })).toBeVisible();
  await expect(page.getByText("Cliente criado.")).toBeVisible();

  // Aba Locais: novo local com código gerado (DM-19)
  await page.getByRole("link", { name: "Locais" }).click();
  await expect(page.getByText("Cadastre o primeiro local deste cliente.")).toBeVisible();
  await page.getByRole("link", { name: "Novo local" }).click();
  await page.getByLabel("Nome do local").fill("Unidade Centro");
  await page.getByLabel("Logradouro").fill("Av. Beira-Mar");
  await page.getByLabel("Número", { exact: true }).fill("500");
  await page.getByLabel("Cidade").fill("Florianópolis");
  await page.getByLabel("UF").selectOption("SC");
  await page.getByLabel("CEP").fill("88015000");
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByText(/Local criado com o código L\d{3,}\./)).toBeVisible();
  const codigo =
    (await page.getByText(/Local criado com o código/).textContent())?.match(/L\d{3,}/)?.[0] ?? "";
  expect(codigo).toMatch(/^L\d{3,}$/);

  // E-04.7: cliente com local vivo não pode ser excluído
  await page.getByRole("link", { name: "Clínica E2E Ltda" }).click();
  await expect(page).toHaveURL(/\/adm\/clientes\/[0-9a-f-]+\?aba=locais/); // o local também tem aba "Dados"
  await page.getByRole("link", { name: "Dados" }).click();
  await expect(page.getByRole("button", { name: "Excluir cliente" })).toBeDisabled();
  await expect(page.getByText("Exclua antes os locais deste cliente.")).toBeVisible();

  // Local sem contrato nem equipamento: exclui com motivo opcional
  await page.getByRole("link", { name: "Locais" }).click();
  await expect(page.locator("tbody")).toContainText(codigo);
  await page.getByRole("link", { name: "Unidade Centro" }).click();
  await page.getByRole("button", { name: "Excluir local" }).click();
  await page.getByLabel("Motivo (opcional)").fill("cadastro de teste");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Excluir / })
    .click();
  await expect(page.getByText("Cadastre o primeiro local deste cliente.")).toBeVisible();

  // Aba Usuários: "Novo usuário" abre a TL-107 com perfil e cliente travados (FL-04 passo 4)
  await page.getByRole("link", { name: "Usuários" }).last().click();
  await expect(page.getByText("O cliente não terá acesso ao portal")).toBeVisible();
  await page.getByRole("link", { name: "Novo usuário" }).click();
  await expect(page.getByLabel("Perfil")).toHaveCount(0);
  await expect(valorDoTermo(page, "Perfil")).toHaveText("Cliente");
});

// ---- Etapa 3 – TL-112 – contratos (FL-06; RF-07, RF-15; RN-143, RN-144, RN-192) ---------------

/** Seed: local "Unidade Alfa Centro" (L001) com contrato 01/01/2026–31/12/2026 e PMOC em rascunho. */
const LOCAL_SEED_A = "00000000-0000-4000-8000-0000000000e1";
const CONTRATO_SEED_A = "00000000-0000-4000-8000-0000000000f1";

test("FL-06: sobreposição, renovar, confirmar renovação e cancelar (CA-07.1, CA-07.2, CA-07.4, CA-07.5, CA-15.2, RN-192, RN-144)", async ({
  page,
}) => {
  test.skip(!segredoAdm, "depende do segundo fator do ADM");
  await entrarAdm(page);
  await page.goto(`/adm/locais/${LOCAL_SEED_A}?aba=contratos`);
  await expect(page.locator("tbody tr")).toHaveCount(1);

  // CA-07.1: período sobreposto
  await page.getByRole("link", { name: "Novo contrato" }).click();
  await page.getByLabel("Data de início").fill("2026-06-01");
  await page.getByLabel("Data de fim").fill("2027-05-31");
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByText("Informe o nº da ART.")).toBeVisible(); // CA-07.2
  await expect(page.getByText("Informe o valor total do contrato.")).toBeVisible(); // CA-07.4
  await expect(page.getByText("Escolha o índice de reajuste.")).toBeVisible(); // E-06.9
  await page.getByLabel("Nº da ART").fill("ART-E2E-1");
  // Máscara de R$ (TL-112): os dígitos preenchem da direita, com 2 casas
  await page.getByLabel("Valor total").fill("1200000");
  await expect(page.getByLabel("Valor total")).toHaveValue("R$ 12.000,00");
  await page.getByLabel("Índice de reajuste").selectOption({ label: "IPCA" });
  await expect(page.getByLabel("Percentual de reajuste (%)")).toHaveCount(0); // CA-07.5
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.locator('[data-slot="erro-campo"]')).toHaveText(
    "Período sobrepõe o contrato 01/01/2026–31/12/2026.",
  );

  // Renovar: início sugerido no dia seguinte ao fim
  await page.goto(`/adm/contratos/${CONTRATO_SEED_A}`);
  await page.getByRole("link", { name: "Renovar" }).click();
  await expect(page.getByRole("heading", { name: "Renovar contrato" })).toBeVisible();
  await expect(page.getByLabel("Data de início")).toHaveValue("2027-01-01");
  // CA-15.2 / RN-197: valor, índice e % vêm do anterior (seed: R$ 98.765,43, fixo de 4,32 %)
  await expect(page.getByLabel("Valor total")).toHaveValue("R$ 98.765,43");
  await expect(page.getByLabel("Índice de reajuste")).toHaveValue("PERCENTUAL_FIXO");
  await expect(page.getByLabel("Percentual de reajuste (%)")).toHaveValue("4,32");
  await page.getByLabel("Valor total").fill("1260000");
  // E-06.10: o % é limpo quando o índice muda e volta a ser exigido com "Percentual fixo"
  await page.getByLabel("Índice de reajuste").selectOption({ label: "IPCA" });
  await expect(page.getByLabel("Percentual de reajuste (%)")).toHaveCount(0);
  await page.getByLabel("Índice de reajuste").selectOption({ label: "Percentual fixo" });
  await expect(page.getByLabel("Percentual de reajuste (%)")).toHaveValue("");
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(
    page.getByText("Informe o percentual de reajuste (maior que 0 e até 100)."),
  ).toBeVisible();
  await page.getByLabel("Índice de reajuste").selectOption({ label: "IPCA" });
  await page.getByLabel("Data de fim").fill("2027-12-31");
  await page.getByLabel("Nº da ART").fill("ART-E2E-2");
  await page.getByLabel("Código TH (opcional)").fill("TH12326");
  await page.getByLabel("Revisão (opcional)").fill("R1");
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByText("Contrato salvo: 12 meses.")).toBeVisible();
  await expect(page.getByText("Renovação ainda não confirmada")).toBeVisible();
  await expect(page.getByLabel("Valor total")).toHaveValue("R$ 12.600,00");
  await expect(page.getByLabel("Índice de reajuste")).toHaveValue("IPCA");

  // Confirmar renovação (UF-09): o PMOC anterior vira Histórico
  await page.getByRole("button", { name: "Confirmar renovação" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirmar renovação" }).click();
  await expect(
    page.getByText(/Renovação confirmada em .* por Ana Administradora E2E/),
  ).toBeVisible();
  await page.getByRole("link", { name: "01/01/2026 a 31/12/2026" }).click();
  await expect(
    page.locator("section").filter({ hasText: "Estado do PMOC" }).getByText("Histórico"),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Renovar" })).toHaveCount(0);

  // Cancelar o contrato novo: motivo obrigatório; depois tudo somente leitura (E-06.7)
  await page.goto(`/adm/locais/${LOCAL_SEED_A}?aba=contratos`);
  await page.getByRole("link", { name: "01/01/2027" }).click();
  await page.getByRole("button", { name: "Cancelar contrato", exact: true }).click();
  await page.getByLabel("Data de cancelamento").fill("2027-03-15");
  await page.getByRole("dialog").getByRole("button", { name: "Cancelar contrato" }).click();
  await expect(page.getByText("Informe o motivo do cancelamento.")).toBeVisible();
  await page.getByLabel("Motivo").fill("Imóvel vendido");
  await page.getByRole("dialog").getByRole("button", { name: "Cancelar contrato" }).click();
  await expect(page.getByText("Contrato cancelado em 15/03/2027: Imóvel vendido")).toBeVisible();
  await expect(page.getByRole("button", { name: "Salvar" })).toHaveCount(0);
  // Contrato cancelado: só leitura (a ART aparece, sem campo editável)
  await expect(page.getByLabel("Nº da ART")).toHaveCount(0);
  await expect(valorDoTermo(page, "Nº da ART")).toHaveText("ART-E2E-2");
  await expect(valorDoTermo(page, "Valor total")).toHaveText("R$ 12.600,00");
  await expect(valorDoTermo(page, "Índice de reajuste")).toHaveText("IPCA");
});

// ---- Etapa 3 – TL-111 – equipamentos (FL-07; RF-09; RN-046, RN-048) ---------------------------

/** Seed: local L002 (Cliente B) com PMOC em rascunho. */
const LOCAL_SEED_B = "00000000-0000-4000-8000-0000000000e2";

test("FL-07: TAG gerada e não reaproveitada; ambiente obrigatório; inativar e excluir (CA-09.1 a CA-09.3, E-07.3)", async ({
  page,
}) => {
  test.skip(!segredoAdm, "depende do segundo fator do ADM");
  await entrarAdm(page);

  // Local com PMOC em rascunho: incluir equipamento é permitido e recalcula o plano (FL-07 passo 5)
  await page.goto(`/adm/locais/${LOCAL_SEED_B}?aba=equipamentos`);
  await page.getByRole("link", { name: "Novo equipamento" }).click();
  await expect(page.getByRole("heading", { name: "Novo equipamento" })).toBeVisible();
  await expect(page.getByText(/ainda não está disponível/)).toHaveCount(0);

  // L001: depois do FL-06, o PMOC do seed é histórico; já existe L001-SPL-001
  await page.goto(`/adm/locais/${LOCAL_SEED_A}?aba=equipamentos`);
  await expect(page.getByRole("link", { name: "L001-SPL-001" })).toBeVisible();
  await page.getByRole("link", { name: "Novo equipamento" }).click();
  // a aba do local também tem um "Tipo" (filtro): espera a TL-111
  await expect(page.getByRole("heading", { name: "Novo equipamento" })).toBeVisible();
  await page.getByLabel("Tipo").selectOption({ label: "Split" });
  await expect(valorDoTermo(page, "TAG")).toHaveText("Será gerada ao salvar: L001-SPL-NNN");
  await page.getByLabel("Grupo").selectOption({ label: "Hi-Wall" });
  await page.getByLabel("Capacidade (opcional)").fill("0");
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByText("Informe o ambiente.")).toBeVisible(); // CA-09.3
  await expect(page.getByText("A capacidade deve ser maior que zero.")).toBeVisible(); // E-07.3
  await page.getByLabel("Ambiente / localização interna").fill("Consultório 03");
  await page.getByLabel("Capacidade (opcional)").fill("12.000");
  await expect(page.getByLabel("Unidade da capacidade")).toHaveValue("BTU/h"); // RN-052
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByText("Equipamento criado com a TAG L001-SPL-002.")).toBeVisible(); // CA-09.1
  // RN-049: o tipo fica travado desde a criação (aparece, sem campo editável)
  await expect(page.getByLabel("Tipo")).toHaveCount(0);
  await expect(valorDoTermo(page, "Tipo")).toHaveText("Split");
  await expect(page.getByLabel("Capacidade (opcional)")).toHaveValue("12000");

  // Inativar (UF-09): some da lista; aparece com "Mostrar inativos" (UL-03)
  await page.getByRole("button", { name: "Inativar", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Inativar equipamento" }).click();
  await expect(page.locator('h1 + [data-slot="estado"]')).toHaveText("Inativo");
  await page.getByRole("link", { name: /\(L001\)/ }).click();
  await expect(page.getByRole("link", { name: "L001-SPL-001" })).toBeVisible();
  await expect(page.getByRole("link", { name: "L001-SPL-002" })).toHaveCount(0);
  await page.getByLabel("Mostrar inativos").check();
  await page.getByRole("button", { name: "Aplicar" }).click();
  await page.getByRole("link", { name: "L001-SPL-002" }).click();

  // Sem registro: exclui (RN-048); o próximo não reaproveita o sequencial (CA-09.2)
  await page.getByRole("button", { name: "Excluir equipamento" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Excluir / })
    .click();
  await expect(page).toHaveURL(/aba=equipamentos/);
  await page.getByRole("link", { name: "Novo equipamento" }).click();
  // a aba do local também tem um "Tipo" (filtro): espera a TL-111
  await expect(page.getByRole("heading", { name: "Novo equipamento" })).toBeVisible();
  await page.getByLabel("Tipo").selectOption({ label: "Split" });
  await page.getByLabel("Grupo").selectOption({ label: "Hi-Wall" });
  await page.getByLabel("Ambiente / localização interna").fill("Recepção");
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByText("Equipamento criado com a TAG L001-SPL-003.")).toBeVisible();
});

// ---- Etapa 3 – TL-102 / TL-103 – empresa, RT e certificado (FL-02; RF-04; DM-11) ----------------

/** PNG 1×1 válido (o navegador mostra a prévia). */
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

test("FL-02: logo enviado e servido, RT salvo e certificado A1 enviado (E-02.2, E-02.3, E-02.6)", async ({
  page,
}) => {
  test.skip(!segredoAdm, "depende do segundo fator do ADM");
  await entrarAdm(page);
  await page
    .getByRole("navigation", { name: "Menu principal" })
    .getByRole("link", { name: "Empresa e RT" })
    .click();
  await expect(page.getByRole("heading", { name: "Empresa executora e RT" })).toBeVisible();

  // E-02.2: formato não aceito
  const empresa = page.locator("form").first();
  await empresa.getByLabel("Logo").setInputFiles({
    name: "logo.gif",
    mimeType: "image/gif",
    buffer: Buffer.from("GIF89a"),
  });
  await expect(empresa.getByText("Envie uma imagem PNG ou JPEG de até 2 MB.")).toBeVisible();

  // Logo PNG: vai direto ao armazenamento (SEG-50) e é confirmado ao salvar (SEG-53)
  await empresa.getByLabel("Logo").setInputFiles({
    name: "logo.png",
    mimeType: "image/png",
    buffer: PNG_1X1,
  });
  await empresa.getByRole("button", { name: "Salvar empresa" }).click();
  await expect(page.getByText("Dados da empresa salvos.")).toBeVisible();
  await page.reload();
  const src = await page.getByAltText("Logo da empresa").getAttribute("src");
  expect(src).toMatch(/^\/api\/arquivos\/[0-9a-f-]{36}$/);
  const logo = await page.request.get(String(src));
  expect(logo.status()).toBe(200);
  expect(logo.headers()["content-type"]).toBe("image/png");
  // SEG-29a: sem Origin nem X-App-Version, o preparo de envio é recusado
  const semOrigem = await page.request.post("/api/arquivos", {
    data: { finalidade: "LOGO_EMPRESA" },
  });
  expect(semOrigem.status()).toBe(403);

  // RT (RF-04.3)
  const rt = page.locator("form").nth(1);
  await rt.getByLabel("Telefone do RT").fill("47988887777");
  await rt.getByRole("button", { name: "Salvar RT" }).click();
  await expect(page.getByText("Dados do RT salvos.")).toBeVisible();

  // TL-103: senha errada (E-02.3); depois o certificado vira o atual, com aviso do titular (E-02.6)
  await page.getByRole("link", { name: "Gerenciar certificado" }).click();
  await expect(page.getByRole("heading", { name: "Certificado do RT" })).toBeVisible();
  const p12 = gerarPkcs12({
    nome: "Maria Certificada",
    senha: "senha-do-a1",
    validoDe: new Date(Date.now() - 86_400_000),
    validoAte: new Date(Date.now() + 400 * 86_400_000),
  });
  const arquivo = { name: "rt.pfx", mimeType: "application/x-pkcs12", buffer: p12 };
  await page.getByLabel("Arquivo do certificado (.pfx ou .p12)").setInputFiles(arquivo);
  await page.getByLabel("Senha do certificado").fill("errada");
  await page.getByRole("button", { name: "Enviar certificado" }).click();
  await expect(page.locator('[data-slot="erro-campo"]')).toHaveText(
    "Senha do certificado incorreta.",
  );
  await expect(page.getByLabel("Senha do certificado")).toHaveValue(""); // RN-121
  await page.getByLabel("Senha do certificado").fill("senha-do-a1");
  await page.getByRole("button", { name: "Enviar certificado" }).click();
  await expect(
    page.getByText("Certificado de Maria Certificada enviado. Ele passa a ser o atual."),
  ).toBeVisible();
  await expect(
    page.getByText("O titular do certificado (Maria Certificada) é diferente do RT cadastrado."),
  ).toBeVisible();
  const linha = page.locator("tbody tr").first();
  await expect(linha).toContainText("Maria Certificada");
  await expect(linha).toContainText("atual");
  await expect(linha).toContainText("Válido");
});
