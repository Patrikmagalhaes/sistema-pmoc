/**
 * Etapa 9 – portal do cliente no navegador (FL-16, FL-17; TL-300 a TL-307; RF-14, RF-16, RF-26, RF-27,
 * RF-32; CA-14.2, CA-27.2, CA-32.2; E-17.5; RN-162).
 *
 * Independente dos outros specs: usa a usuária e o cliente próprios do `popularPortal` (PMOC emitido,
 * visita do mês 1 lançada pelo ADM com o relatório enviado e a do mês 2 agendada).
 */
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { E2E, usuarioPorEmail } from "./dados";

const rita = usuarioPorEmail("cliente.portal.e2e@exemplo.test");
const demo = JSON.parse(readFileSync(E2E.demoFile, "utf8")) as {
  pmocId: string;
  portal: { pmocId: string; relatorioId: string; localNome: string };
};

async function entrar(page: Page) {
  await page.setExtraHTTPHeaders({ "x-real-ip": "10.9.0.21" }); // IP próprio (SEG-60)
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(rita.email);
  await page.getByLabel("Senha", { exact: true }).fill(rita.senha);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/cliente$/, { timeout: 60_000 });
}

/** TL-307: lê o aceite, marca "Li o documento e concordo" e confirma (FL-17 passos 3 a 5). */
async function assinar(page: Page) {
  await page.getByRole("button", { name: "Assinar" }).click();
  const dialogo = page.getByRole("dialog", { name: "Assinar documento" });
  await expect(dialogo.getByText(/Declaro que li o documento exibido/)).toBeVisible();
  await expect(dialogo.getByText(rita.email)).toBeVisible();
  const confirmar = dialogo.getByRole("button", { name: "Confirmar assinatura" });
  await expect(confirmar).toBeDisabled(); // E-17.5
  await dialogo.getByLabel("Li o documento e concordo").check();
  await confirmar.click();
  await expect(page.getByText(new RegExp(`^Assinado por ${rita.nome} em `))).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByRole("button", { name: "Assinar" })).toHaveCount(0); // CA-14.2
}

/** RN-196: textos que denunciariam o valor ou o reajuste do contrato da demonstração. */
const SEM_VALOR_DO_CONTRATO = /12\.000,00|12000|Percentual fixo|reajuste|Valor total/i;

test("FL-16 e FL-17: a cliente vê o início, assina o PMOC e o relatório e baixa a ficha", async ({
  page,
}) => {
  test.setTimeout(300_000); // `next dev` compila cada tela do portal na primeira visita
  await entrar(page);

  await test.step("TL-300: aguardando assinatura e próximas visitas", async () => {
    await expect(page.getByRole("heading", { name: "Início" })).toBeVisible();
    await expect(page.getByRole("link", { name: `PMOC – ${demo.portal.localNome}` })).toBeVisible();
    await expect(
      page.getByRole("link", { name: `Relatório da visita – ${demo.portal.localNome}` }),
    ).toBeVisible();
    await expect(page.getByText(/às 09:30/)).toBeVisible();
  });

  await test.step("TL-302 → TL-303: assina o PMOC (RF-14)", async () => {
    await page.getByRole("link", { name: "PMOCs" }).first().click();
    await expect(page).toHaveURL(/\/cliente\/pmocs$/, { timeout: 60_000 });
    // CA-07.7 / RN-196: nada de valor, índice ou % do contrato (demo: R$ 12.000,00, fixo de 5,00 %)
    await expect(page.locator("main")).not.toContainText(SEM_VALOR_DO_CONTRATO);
    await page
      .getByRole("link", { name: new RegExp(demo.portal.localNome) })
      .first()
      .click();
    await expect(page).toHaveURL(new RegExp(`/cliente/pmocs/${demo.portal.pmocId}$`), {
      timeout: 60_000,
    });
    await expect(page.getByText("Aguardando sua assinatura")).toBeVisible();
    await expect(page.locator("main")).not.toContainText(SEM_VALOR_DO_CONTRATO);
    await assinar(page);
    await expect(page.getByRole("link", { name: "Baixar PDF assinado" })).toBeVisible(); // CA-27.2
  });

  await test.step("TL-303: ficha atualizada (RF-16.2; RN-131)", async () => {
    await page.getByRole("button", { name: "Baixar ficha atualizada" }).click();
    const link = page.getByRole("link", { name: /^Abrir a ficha gerada às / });
    await expect(link).toBeVisible({ timeout: 60_000 });
    const pdf = await page.request.get((await link.getAttribute("href")) as string);
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()["content-type"]).toBe("application/pdf");
  });

  await test.step("TL-304 → TL-305: assina o relatório (RF-26)", async () => {
    await page.getByRole("link", { name: "Relatórios" }).first().click();
    await expect(page).toHaveURL(/\/cliente\/relatorios$/, { timeout: 60_000 });
    await page
      .getByRole("link", { name: /Visita de|\d{2}\/\d{2}\/\d{4}/ })
      .first()
      .click();
    await expect(page).toHaveURL(new RegExp(`/cliente/relatorios/${demo.portal.relatorioId}$`), {
      timeout: 60_000,
    });
    await assinar(page);
  });

  await test.step("TL-301 e TL-306: somente leitura (CA-32.2)", async () => {
    await page.getByRole("link", { name: "Cronograma de visitas" }).first().click();
    await expect(page).toHaveURL(/\/cliente\/visitas$/, { timeout: 60_000 });
    await expect(page.getByText("09:30")).toBeVisible();
    await page.getByRole("link", { name: "Realizadas" }).click();
    await expect(page.getByRole("link", { name: "Abrir relatório" })).toBeVisible({
      timeout: 60_000,
    });
    await page.getByRole("link", { name: "Equipamentos" }).first().click();
    await expect(page).toHaveURL(/\/cliente\/equipamentos$/, { timeout: 60_000 });
    await expect(page.getByText("Salão de vendas")).toBeVisible();
    await expect(page.getByRole("button", { name: /Editar|Excluir|Salvar/ })).toHaveCount(0);
  });

  await test.step("RN-162: PMOC de outro cliente é 404", async () => {
    const r = await page.goto(`/cliente/pmocs/${demo.pmocId}`);
    expect(r?.status()).toBe(404);
  });
});
