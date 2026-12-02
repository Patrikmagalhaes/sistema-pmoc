/**
 * Etapa 10 – TL-140 Pedidos de titular no navegador (06 §2.5, LG-20; SEG-12): registrar o pedido,
 * exportar os dados do usuário com a senha (JSON e PDF) e concluir com a resposta.
 */
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { usuarioPorEmail } from "./dados";
import { totp } from "./totp";

const adm = usuarioPorEmail("adm.lgpd.e2e@exemplo.test");
const tecnico = usuarioPorEmail("tecnico.e2e@exemplo.test");

/** FL-01 + RN-194: primeira entrada do ADM novo, ativando o segundo fator na TL-004. */
async function entrar(page: Page) {
  await page.setExtraHTTPHeaders({ "x-real-ip": "10.9.0.31" }); // IP próprio (SEG-60)
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(adm.email);
  await page.getByLabel("Senha", { exact: true }).fill(adm.senha);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/conta\/segundo-fator$/, { timeout: 60_000 });
  await page.getByLabel("Confirme sua senha").fill(adm.senha);
  await page.getByRole("button", { name: "Continuar" }).click();
  const segredo = (await page.locator('[data-slot="chave"]').textContent()) ?? "";
  await page.getByLabel("Código do aplicativo").fill(totp(segredo));
  await page.getByRole("button", { name: "Confirmar código" }).click();
  await page.getByLabel("Guardei os códigos em local seguro").check();
  await page.getByRole("button", { name: "Concluir" }).click();
  await expect(page).toHaveURL(/\/adm$/, { timeout: 60_000 });
}

test("TL-140: registra o pedido, exporta os dados com a senha e conclui", async ({ page }) => {
  test.setTimeout(240_000); // `next dev` compila a rota na primeira visita
  await entrar(page);
  await page.getByRole("link", { name: "Pedidos de titular (LGPD)" }).first().click();
  await expect(page.getByRole("heading", { name: "Pedidos de titular" })).toBeVisible();

  // Registrar pedido (prazo = recebido + 15 dias, LG-20).
  await page.getByRole("button", { name: "Registrar pedido" }).first().click();
  const registrar = page.getByRole("dialog", { name: "Registrar pedido" });
  await registrar.getByLabel("Nome do titular").fill(tecnico.nome);
  await registrar.getByLabel("E-mail").fill(tecnico.email);
  // Pelo e-mail: o acesso.spec renomeia este técnico (TL-005) antes deste spec no CI.
  const opcao = registrar.locator("option", { hasText: `(${tecnico.email})` });
  await registrar
    .getByLabel(/Usuário do sistema/)
    .selectOption((await opcao.getAttribute("value")) ?? "");
  await registrar.getByLabel("Tipo").selectOption({ label: "Confirmação e acesso" });
  await registrar.getByLabel("Recebido em").fill("2026-11-30");
  await registrar.getByRole("button", { name: "Registrar pedido" }).click();
  await expect(page.getByText("Pedido registrado.")).toBeVisible();
  const linha = page.getByRole("row").filter({ hasText: tecnico.email });
  await expect(linha.getByText("15/12/2026")).toBeVisible();
  await expect(linha.getByText("Aberto")).toBeVisible();

  // Exportar: senha errada recusa; certa oferece JSON e PDF (SEG-12).
  await linha.getByRole("button", { name: "Exportar dados do usuário" }).click();
  const exportar = page.getByRole("dialog", { name: "Exportar dados do usuário" });
  await exportar.getByLabel("Confirme sua senha").fill("senha errada");
  await exportar.getByRole("button", { name: "Exportar" }).click();
  await expect(exportar.getByText("Senha incorreta.")).toBeVisible();
  await exportar.getByLabel("Confirme sua senha").fill(adm.senha);
  await exportar.getByRole("button", { name: "Exportar" }).click();
  const [json] = await Promise.all([
    page.waitForEvent("download"),
    exportar.getByRole("button", { name: "Baixar JSON" }).click(),
  ]);
  const dados = JSON.parse(readFileSync((await json.path()) as string, "utf8"));
  expect(dados.dados.cadastro).toMatchObject({ email: tecnico.email, perfil: "TECNICO" });
  const [pdf] = await Promise.all([
    page.waitForEvent("download"),
    exportar.getByRole("button", { name: "Baixar PDF" }).click(),
  ]);
  expect(
    readFileSync((await pdf.path()) as string)
      .subarray(0, 5)
      .toString(),
  ).toBe("%PDF-");
  await exportar.getByText("Fechar", { exact: true }).click();

  // Concluir com a resposta obrigatória.
  await linha.getByRole("button", { name: "Concluir" }).click();
  const concluir = page.getByRole("dialog", { name: "Concluir pedido" });
  await concluir.getByRole("button", { name: "Concluir" }).click();
  await expect(concluir.getByText("Descreva o que foi respondido ou feito.")).toBeVisible();
  await concluir.getByLabel("Resposta").fill("Dados enviados por e-mail ao titular.");
  await concluir.getByRole("button", { name: "Concluir" }).click();
  await expect(page.getByText("Pedido concluído.")).toBeVisible();
  await expect(linha.getByText("Concluído")).toBeVisible();
  await expect(linha.getByText("Dados enviados por e-mail ao titular.")).toBeVisible();
});

test("LG-50 / GL-30: política e termo abrem sem login, com o aviso de rascunho, a partir do login", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByRole("link", { name: "Política de privacidade" }).click();
  await expect(page).toHaveURL(/\/privacidade$/);
  await expect(page.getByRole("heading", { name: "Política de privacidade" })).toBeVisible();
  await expect(page.getByText(/Rascunho em revisão/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Seus direitos" })).toBeVisible();
  await page.getByRole("link", { name: "Termo de uso" }).click();
  await expect(page).toHaveURL(/\/termos$/);
  await expect(page.getByRole("heading", { name: "Termo de uso" })).toBeVisible();
  await expect(page.getByText(/Rascunho em revisão/)).toBeVisible();
});
