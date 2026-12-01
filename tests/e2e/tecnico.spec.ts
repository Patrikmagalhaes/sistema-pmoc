/**
 * Etapa 6 – app do técnico (PWA; FL-11): TL-200, TL-201 e TL-207 no celular de referência (360×640,
 * doc 08 §1.3), com o banco local e a sincronização (05 §6.4). Com `E2E_NEXT=start` (build de
 * produção), também o service worker: o app abre e navega sem rede (05 §6.3).
 * A técnica do app e a visita de hoje vêm do servidor de E2E (`popularVisitasDoTecnico`).
 */
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { E2E, usuarioPorEmail } from "./dados";

const tecnica = usuarioPorEmail("tecnico.app.e2e@exemplo.test");
const producao = process.env.E2E_NEXT === "start";
const visitaId = () =>
  (JSON.parse(readFileSync(E2E.demoFile, "utf8")) as { tecnico: { visitaId: string } }).tecnico
    .visitaId;

test.use({
  viewport: { width: 360, height: 640 },
  isMobile: true,
  hasTouch: true,
  serviceWorkers: "allow",
});

const SEM_CONEXAO = "Sem conexão – seus dados ficam salvos no aparelho";

async function entrar(page: Page) {
  await page.setExtraHTTPHeaders({ "x-real-ip": "10.9.0.1" });
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(tecnica.email);
  await page.getByLabel("Senha", { exact: true }).fill(tecnica.senha);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/tecnico$/);
}

/** Cartão da visita de hoje em TL-200 ("Torre A (código)"). */
const cartao = (page: Page) => page.getByRole("link", { name: /^Torre A \(/ });

test("FL-11: Próximas vem do aparelho; detalhe; iniciar sem conexão e enviar ao reconectar (E-11.3, PW-03)", async ({
  page,
  context,
}) => {
  await entrar(page);
  await expect(cartao(page)).toBeVisible();
  await expect(cartao(page)).toContainText("Agendada");
  await expect(cartao(page)).toContainText("2 equipamentos");
  // Uma mão, 360 px: sem rolagem horizontal (doc 08 §1.3).
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  await cartao(page).click();
  await expect(page).toHaveURL(new RegExp(`/tecnico/visitas/${visitaId()}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Torre A" })).toBeVisible();
  await expect(page.getByText("Medir tensão de alimentação")).toHaveCount(2);
  await expect(page.getByRole("link", { name: "Abrir endereço no mapa" })).toBeVisible();

  // Sem conexão: o início vale no aparelho e fica na fila (E-11.3; DFT-06).
  await context.setOffline(true);
  await expect(page.getByText(SEM_CONEXAO)).toBeVisible();
  await page.getByRole("button", { name: "Iniciar visita" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Iniciar visita" }).click();
  await expect(page).toHaveURL(/\/execucao$/);
  await page.getByRole("button", { name: "Voltar" }).click();
  await expect(page).toHaveURL(new RegExp(`/tecnico/visitas/${visitaId()}$`));
  await expect(page.getByText("Em andamento")).toBeVisible();
  await expect(page.getByText("Salvo no aparelho")).toBeVisible();

  // TL-207 pelo contador da barra de título: o início está na fila; sem rede, nada a fazer.
  await page.getByRole("link", { name: "Envios pendentes: 1" }).click();
  await expect(page).toHaveURL(/\/tecnico\/envios$/);
  await expect(page.getByText("Início", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sincronizar agora" })).toBeDisabled();

  // Volta a conexão: envia sozinho (gatilho `online`) e baixa o estado do servidor.
  await context.setOffline(false);
  await expect(page.getByText("Tudo enviado.")).toBeVisible();
  // `‹` volta pelo histórico do app: TL-207 → TL-201 (já "Em andamento" pelo servidor) → TL-200.
  await page.getByRole("button", { name: "Voltar" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Torre A" })).toBeVisible();
  await expect(page.getByText("Em andamento")).toBeVisible();
  await page.getByRole("button", { name: "Voltar" }).click();
  await expect(page).toHaveURL(/\/tecnico$/);
  await expect(cartao(page)).toContainText("Em andamento");
  await expect(page.getByRole("link", { name: "Visitas" })).toHaveAttribute("aria-current", "page");
});

test("TL-200: aba Finalizadas vem do servidor; vazia para quem não finalizou visita", async ({
  page,
}) => {
  await entrar(page);
  await page.getByRole("link", { name: "Finalizadas" }).click();
  await expect(page).toHaveURL(/\/tecnico\?aba=finalizadas$/);
  await expect(page.getByText("Nenhuma visita finalizada.")).toBeVisible();
});

test("05 §6.3: com o service worker, o app abre e navega sem conexão", async ({
  page,
  context,
}) => {
  test.skip(!producao, "Service worker só no build de produção (E2E_NEXT=start).");
  await entrar(page);
  await expect(cartao(page)).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // A página do app desta versão fica guardada já na instalação do service worker.
  await expect
    .poll(() =>
      page.evaluate(async () => (await caches.keys()).some((k) => k.startsWith("pmoc-tecnico-"))),
    )
    .toBe(true);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText(SEM_CONEXAO)).toBeVisible();
  await expect(cartao(page)).toBeVisible();
  await cartao(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "Torre A" })).toBeVisible();

  // Tela interna aberta direto sem rede: abre o app guardado.
  await page.goto(`/tecnico/visitas/${visitaId()}`);
  await expect(page.getByText(SEM_CONEXAO)).toBeVisible();
  await expect(
    page
      .getByRole("link", { name: /^Torre A \(/ })
      .or(page.getByRole("heading", { level: 1, name: "Torre A" })),
  ).toBeVisible();
  await context.setOffline(false);
});
