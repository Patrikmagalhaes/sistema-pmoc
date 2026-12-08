/**
 * Etapa 6 – app do técnico (PWA; FL-11): TL-200 a TL-203 e TL-207 no celular de referência (360×640,
 * doc 08 §1.3), com o banco local e a sincronização (05 §6.4). Com `E2E_NEXT=start` (build de
 * produção), também o service worker: o app abre e navega sem rede (05 §6.3).
 * A técnica do app e a visita de hoje vêm do servidor de E2E (`popularVisitasDoTecnico`).
 */
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { pngDeTeste } from "../fixtures/png";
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
  // O primeiro login da execução compila `/api/auth` e `/tecnico` no `next dev`: passa dos 20 s.
  await expect(page).toHaveURL(/\/tecnico$/, { timeout: 60_000 });
}

/**
 * Service worker instalado e a página do app desta versão guardada (ela entra no cache já na
 * instalação). Cada teste é um contexto novo, com instalação nova: sem esperar, a página pode ainda
 * não estar guardada quando a conexão cai.
 */
async function esperarAppGuardado(page: Page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect
    .poll(() =>
      page.evaluate(async () => (await caches.keys()).some((k) => k.startsWith("pmoc-tecnico-"))),
    )
    .toBe(true);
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
  // Primeira consulta a `/api/sync/v1/finalizadas`: o `next dev` compila a rota agora (no CI, às
  // vezes passa dos 20 s padrão).
  await expect(page.getByText("Nenhuma visita finalizada.")).toBeVisible({ timeout: 60_000 });
});

test("05 §6.3: com o service worker, o app abre e navega sem conexão", async ({
  page,
  context,
}) => {
  test.skip(!producao, "Service worker só no build de produção (E2E_NEXT=start).");
  await entrar(page);
  await expect(cartao(page)).toBeVisible();
  await esperarAppGuardado(page);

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

/** Atividade no TL-203 (`ChecklistItem`), pelo título. */
const atividade = (page: Page, titulo: string) =>
  page.getByRole("article", { name: new RegExp(titulo) });

test("FL-11: TL-202 e TL-203 – registrar OK/NOK, valor, observação e foto sem conexão; o servidor recebe ao reconectar (RF-21, PW-01 a PW-03, E-11.8, E-11.9)", async ({
  page,
  context,
  browser,
}) => {
  await entrar(page);
  await cartao(page).click();
  // A visita pode ter sido iniciada no primeiro teste.
  const iniciar = page.getByRole("button", { name: "Iniciar visita" });
  await expect(iniciar.or(page.getByRole("button", { name: "Continuar" }))).toBeVisible();
  if (await iniciar.isVisible()) {
    await iniciar.click();
    await page.getByRole("dialog").getByRole("button", { name: "Iniciar visita" }).click();
  } else {
    await page.getByRole("button", { name: "Continuar" }).click();
  }

  // TL-202: progresso por equipamento e da visita (doc 08 FE-H1.6).
  await expect(page).toHaveURL(/\/execucao$/);
  await expect(page.getByText("0 de 3 atividades", { exact: true })).toHaveCount(2);
  await expect(page.getByText("0 de 2 equipamentos completos · 0 de 6 atividades")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  if (producao) await esperarAppGuardado(page); // para reabrir sem rede mais abaixo

  // Sem conexão, tudo é gravado no aparelho (E-11.8).
  await context.setOffline(true);
  await expect(page.getByText(SEM_CONEXAO)).toBeVisible();
  await page.getByRole("link").filter({ hasText: "Sala 101" }).click();
  await expect(page).toHaveURL(/\/equipamentos\/[0-9a-f-]+$/);
  // A URL muda antes de a tela nova ser desenhada: espera o TL-203 (no TL-202 o texto aparece 2x).
  await expect(atividade(page, "Limpar filtros de ar")).toBeVisible();
  await expect(page.getByText("0 de 3 atividades")).toBeVisible();

  const limpar = atividade(page, "Limpar filtros de ar");
  await limpar.getByRole("button", { name: "OK", exact: true }).click();
  await expect(limpar.getByRole("button", { name: "OK", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(limpar.getByText("Salvo no aparelho")).toBeVisible();

  // Medição: OK pede o valor (E-11.5), com vírgula decimal (E-11.7).
  const medir = atividade(page, "Medir tensão de alimentação");
  await medir.getByRole("button", { name: "OK", exact: true }).click();
  const valor = medir.getByLabel("Valor medido");
  await valor.fill("22o");
  await expect(valor).toHaveValue(""); // texto não entra
  await valor.fill("220,5");
  await valor.blur();
  await expect(medir.getByText("V", { exact: true })).toBeVisible();

  // NOK pede observação (E-11.6); a atividade exige foto (RN-185).
  const dreno = atividade(page, "Verificar dreno e bandeja");
  await expect(dreno.getByText("Foto obrigatória")).toBeVisible();
  await dreno.getByRole("button", { name: "NOK – não efetuado" }).click();
  const obs = dreno.getByLabel("Observação da atividade");
  await obs.focus();
  await obs.blur();
  await expect(dreno.getByText("Descreva por que a atividade não foi efetuada.")).toBeVisible();
  await obs.fill("Bandeja sem acesso pelo forro");
  await obs.blur();
  await expect(dreno.getByText("Descreva por que a atividade não foi efetuada.")).toHaveCount(0);

  if (!producao) {
    // Foto da galeria, convertida no aparelho (PW-05), com legenda e vínculo à atividade.
    // (No build de produção o armazenamento recusa por desenho até existir o Supabase, 05 §3.7.)
    await page.getByLabel("Galeria").setInputFiles({
      name: "bandeja.png",
      mimeType: "image/png",
      buffer: pngDeTeste(),
    });
    const dialogo = page.getByRole("dialog", { name: "Nova foto" });
    await dialogo.getByLabel("Legenda").fill("Bandeja");
    await dialogo.getByLabel("Atividade").selectOption({ label: "Verificar dreno e bandeja" });
    await dialogo.getByRole("button", { name: "Salvar foto" }).click();
    await expect(page.getByText("1/10")).toBeVisible();
    await expect(page.getByText("Bandeja · Verificar dreno e bandeja")).toBeVisible();
    await expect(page.getByText("3 de 3 atividades")).toBeVisible();
  } else {
    await expect(page.getByText("2 de 3 atividades")).toBeVisible();
  }

  // Observação geral do equipamento (RF-21.5).
  await page.getByLabel("Observação geral do equipamento").fill("Ruído no compressor");

  // Próximo e anterior, sem rede: o que foi gravado volta do aparelho (E-11.9).
  await page.getByRole("button", { name: "Próximo equipamento" }).click();
  await expect(page.getByText("0 de 3 atividades")).toBeVisible();
  await page.getByRole("button", { name: "Equipamento anterior" }).click();
  await expect(
    atividade(page, "Limpar filtros de ar").getByRole("button", { name: "OK", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(atividade(page, "Medir tensão").getByLabel("Valor medido")).toHaveValue("220,5");
  await expect(page.getByLabel("Observação geral do equipamento")).toHaveValue(
    "Ruído no compressor",
  );
  if (producao) {
    // App fechado e aberto de novo sem rede (service worker): nada se perde.
    await page.reload();
    await expect(page.getByText(SEM_CONEXAO)).toBeVisible();
    await expect(atividade(page, "Medir tensão").getByLabel("Valor medido")).toHaveValue("220,5");
  }

  // Volta a conexão: envia sozinho (gatilho `online`).
  await context.setOffline(false);
  await expect(page.getByRole("link", { name: "Envios: tudo enviado" })).toBeVisible();
  await expect(atividade(page, "Limpar filtros de ar").getByText("Enviado")).toBeVisible();

  // Conferir no servidor: outro aparelho (banco local vazio) recebe o que foi enviado.
  const outro = await browser.newContext({
    viewport: { width: 360, height: 640 },
    isMobile: true,
    hasTouch: true,
  });
  const p2 = await outro.newPage();
  await entrar(p2);
  await cartao(p2).click();
  await p2.getByRole("button", { name: "Continuar" }).click();
  await expect(
    p2.getByText(
      producao
        ? "0 de 2 equipamentos completos · 2 de 6 atividades"
        : "1 de 2 equipamentos completos · 3 de 6 atividades",
    ),
  ).toBeVisible();
  await p2.getByRole("link").filter({ hasText: "Sala 101" }).click();
  await expect(
    atividade(p2, "Verificar dreno").getByRole("button", { name: "NOK – não efetuado" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(atividade(p2, "Verificar dreno").getByLabel("Observação da atividade")).toHaveValue(
    "Bandeja sem acesso pelo forro",
  );
  await expect(atividade(p2, "Medir tensão").getByLabel("Valor medido")).toHaveValue("220,5");
  await expect(p2.getByLabel("Observação geral do equipamento")).toHaveValue("Ruído no compressor");
  if (!producao) await expect(p2.getByText("1/10")).toBeVisible();
  await outro.close();
});

test("FL-11 até o fim: faltantes no TL-204, comprovante sem conexão (TL-206), reconectar e finalizar (RN-085 a RN-087, RN-189, E-11.12, PW-08)", async ({
  page,
  context,
}) => {
  test.skip(
    producao,
    "Foto obrigatória e PDF do comprovante usam o armazenamento, que recusa por desenho no build de produção até o Supabase (05 §3.7).",
  );
  // Continua o teste anterior: a Sala 101 já está registrada; falta a Sala 102.
  await entrar(page);
  await cartao(page).click();
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByRole("button", { name: "Revisar e finalizar" }).click();
  await expect(page).toHaveURL(/\/finalizar$/);
  await expect(page.getByRole("heading", { name: "Faltam 3 itens" })).toBeVisible();
  await expect(page.getByText("sem marcação, sem foto")).toBeVisible();
  await expect(page.getByRole("button", { name: "Finalizar visita" })).toBeDisabled();
  await expect(page.getByText("Complete os itens que faltam para finalizar.")).toBeVisible();

  // Sem conexão: "Ir ao item faltante" leva à atividade e mostra o que falta (RN-085).
  await context.setOffline(true);
  await page.getByRole("link", { name: /Verificar dreno e bandeja/ }).click();
  await expect(page).toHaveURL(/\/equipamentos\/[0-9a-f-]+\?atividade=/);
  const dreno = atividade(page, "Verificar dreno e bandeja");
  await expect(dreno.getByText("Falta: sem marcação, sem foto.")).toBeVisible();
  await expect(page.getByText("Tire pelo menos uma foto do equipamento.")).toBeVisible();

  await atividade(page, "Limpar filtros de ar")
    .getByRole("button", { name: "OK", exact: true })
    .click();
  const medir = atividade(page, "Medir tensão de alimentação");
  await medir.getByRole("button", { name: "OK", exact: true }).click();
  await medir.getByLabel("Valor medido").fill("127");
  await medir.getByLabel("Valor medido").blur();
  await dreno.getByRole("button", { name: "OK", exact: true }).click();
  await page.getByLabel("Galeria").setInputFiles({
    name: "dreno.png",
    mimeType: "image/png",
    buffer: pngDeTeste(),
  });
  await page
    .getByRole("dialog", { name: "Nova foto" })
    .getByRole("button", { name: "Salvar foto" })
    .click();
  await expect(page.getByText("3 de 3 atividades")).toBeVisible();

  // TL-204 sem conexão: nada faltando, mas finalizar exige conexão (E-11.12; DFT-07).
  await page.getByRole("button", { name: "Revisar e finalizar" }).click();
  await expect(page.getByRole("heading", { name: "Nada faltando" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Finalizar visita" })).toBeDisabled();
  await expect(page.getByText("Conecte-se para finalizar. Seus dados estão salvos.")).toBeVisible();

  // TL-206 sem conexão: conteúdo dos registros do aparelho, termo, nome e assinatura.
  await page.getByRole("link", { name: "Coletar comprovante" }).click();
  await expect(page.getByRole("heading", { name: "Comprovante de visita" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Equipamentos atendidos" })).toBeVisible();
  await expect(page.getByText("Fotos: 2")).toBeVisible();
  await expect(page.getByText(/Declaro que acompanhei a visita técnica/)).toBeVisible();
  const confirmar = page.getByRole("button", { name: "Confirmar" });
  await expect(confirmar).toBeDisabled();
  await page.getByLabel("Nome do responsável").fill("Zelador Fictício");
  const area = page.getByRole("img", { name: "Área de assinatura do responsável" });
  await area.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const caixa = await area.boundingBox();
  if (!caixa) throw new Error("Área de assinatura sem tamanho.");
  await page.mouse.move(caixa.x + 30, caixa.y + 30);
  await page.mouse.down();
  await page.mouse.move(caixa.x + 150, caixa.y + 80, { steps: 8 });
  await page.mouse.move(caixa.x + 220, caixa.y + 40, { steps: 8 });
  await page.mouse.up();
  await confirmar.click();
  await expect(page).toHaveURL(/\/finalizar$/);
  await expect(page.getByText("Comprovante salvo.")).toBeVisible();
  await expect(page.getByText("Comprovante não enviado")).toBeVisible();

  // Reconecta: tudo vai ao servidor (o PDF do comprovante é gerado lá) e a finalização libera.
  await context.setOffline(false);
  await expect(page.getByRole("link", { name: "Envios: tudo enviado" })).toBeVisible();
  await expect(page.getByText(/^Comprovante enviado em /)).toBeVisible();
  const finalizar = page.getByRole("button", { name: "Finalizar visita" });
  await expect(finalizar).toBeEnabled();
  await finalizar.click();
  const dialogo = page.getByRole("dialog", { name: "Finalizar a visita?" });
  await expect(
    dialogo.getByText("Depois de finalizar você não altera mais os registros."),
  ).toBeVisible();
  await dialogo.getByRole("button", { name: "Finalizar visita" }).click();

  // "Concluído": vai para o relatório (TL-205), em rascunho. Gerar e enviar exigem a IA e o
  // armazenamento, que este spec não tem (`next start`); o envio é coberto no relatorio.spec.
  await expect(page).toHaveURL(/\/tecnico\/visitas\/[0-9a-f-]+\/relatorio$/);
  await expect(page.getByText("Visita finalizada.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Relatório da visita" })).toBeVisible();
  await expect(page.getByText("Rascunho")).toBeVisible();
  await expect(page.getByLabel("Texto do relatório")).toBeVisible();

  // Conferido no servidor: a visita está nas Finalizadas e saiu do aparelho (PW-08).
  await page.getByRole("button", { name: "Voltar" }).click();
  await expect(page).toHaveURL(/\/tecnico\?aba=finalizadas$/);
  await expect(page.getByText("Torre A")).toBeVisible();
  await page.getByRole("link", { name: "Próximas" }).click();
  await expect(page).toHaveURL(/\/tecnico\?aba=proximas$/);
  // Só a visita finalizada some: o emissao.spec agenda outra para este técnico no dia 15 do mês,
  // que entra na janela de 7 dias do app (05 §6.7) entre os dias 8 e 16.
  await expect(page.getByRole("link", { name: /Torre A/ })).toHaveCount(0);
});
