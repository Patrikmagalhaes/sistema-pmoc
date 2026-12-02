/**
 * Etapa 7 – painel do ADM no navegador: lançamento manual e correção (FL-13; TL-131, TL-132; RF-29;
 * RN-090, RN-092; CA-29.1; DFT-13; UF-10) e resolução de pendências (FL-15; TL-100, TL-134; RF-30;
 * RN-091; CA-30.1; E-15.3, E-15.6) e o relatório pelo painel na visita lançada (FL-12, FL-14; TL-133;
 * Etapa 8).
 *
 * Independente dos outros specs: usa o ADM próprio da Etapa 7 (ativa o segundo fator no primeiro
 * teste) e o PMOC do app do técnico: a visita do mês seguinte (`A_AGENDAR`), que o tecnico.spec não
 * usa, e as pendências dos meses 3 e 4 criadas pelo servidor de E2E.
 */
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { mesDeReferencia } from "../../src/lib/agenda";
import { hojeEmSaoPaulo } from "../../src/lib/hoje";
import { pngDeTeste } from "../fixtures/png";
import { E2E, usuarioPorEmail } from "./dados";
import { totp } from "./totp";

const adm = usuarioPorEmail("adm.lancamento.e2e@exemplo.test");
const paula = usuarioPorEmail("tecnico.app.e2e@exemplo.test");
const visitaId = (
  JSON.parse(readFileSync(E2E.demoFile, "utf8")) as { tecnico: { visitaAAgendarId: string } }
).tecnico.visitaAAgendarId;

/** Segredo TOTP do ADM, guardado no primeiro login (os testes deste arquivo rodam em ordem). */
let segredo = "";

/**
 * FL-01 + RN-194: na primeira vez, o ADM novo ativa o segundo fator na TL-004; depois, entra com o
 * código do aplicativo.
 */
async function entrar(page: Page) {
  await page.setExtraHTTPHeaders({ "x-real-ip": "10.9.0.7" }); // IP próprio (SEG-60)
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(adm.email);
  await page.getByLabel("Senha", { exact: true }).fill(adm.senha);
  await page.getByRole("button", { name: "Entrar" }).click();
  if (segredo) {
    await page.getByLabel("Código do aplicativo autenticador").fill(totp(segredo));
    await page.getByRole("button", { name: "Entrar" }).click();
  } else {
    await expect(page).toHaveURL(/\/conta\/segundo-fator$/);
    await page.getByLabel("Confirme sua senha").fill(adm.senha);
    await page.getByRole("button", { name: "Continuar" }).click();
    segredo = (await page.locator('[data-slot="chave"]').textContent()) ?? "";
    await page.getByLabel("Código do aplicativo").fill(totp(segredo));
    await page.getByRole("button", { name: "Confirmar código" }).click();
    await page.getByLabel("Guardei os códigos em local seguro").check();
    await page.getByRole("button", { name: "Concluir" }).click();
  }
  await expect(page).toHaveURL(/\/adm$/, { timeout: 60_000 });
}

test("FL-13: o ADM lança a visita que o técnico não lançou, finaliza e corrige (CA-29.1)", async ({
  page,
}) => {
  test.setTimeout(300_000); // `next dev` compila TL-131 e TL-132 na primeira visita
  await entrar(page);
  const blocos = page.locator("details");

  await test.step("TL-131 → TL-132: 'Lançar manualmente' mostra o que falta", async () => {
    await page.goto(`/adm/visitas/${visitaId}`);
    await page.getByRole("link", { name: "Lançar manualmente" }).first().click();
    // Primeira visita à TL-132: o `next dev` compila a rota agora (passa dos 20 s).
    await expect(page).toHaveURL(new RegExp(`/adm/visitas/${visitaId}/lancamento$`), {
      timeout: 60_000,
    });
    await expect(page.getByRole("heading", { name: "Lançamento manual" })).toBeVisible();
    await expect(page.getByText("Faltam 6 itens.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Finalizar visita" })).toBeDisabled();
  });

  await test.step("FL-13 passos 2 e 3: data, executor, OK em lote, medição e foto", async () => {
    await page.getByLabel("Data de execução").fill(hojeEmSaoPaulo(new Date()));
    await page.getByLabel("Técnico executor").selectOption({ label: paula.nome });
    await expect(blocos).toHaveCount(2);
    for (const bloco of await blocos.all()) {
      await bloco.getByRole("button", { name: "Marcar todas como OK" }).click(); // DFT-13
      const medicao = bloco.getByRole("group", { name: "Medir tensão de alimentação" });
      await medicao.getByRole("button", { name: "OK", exact: true }).click();
      await medicao.getByLabel("Valor medido").fill("220");
      await bloco.locator('input[type="file"]').setInputFiles({
        name: "bandeja.png",
        mimeType: "image/png",
        buffer: pngDeTeste(),
      });
      const dialogo = page.getByRole("dialog");
      await dialogo.getByLabel("Legenda").fill("Bandeja");
      await dialogo.getByRole("button", { name: "Enviar foto" }).click();
      await expect(dialogo).toBeHidden({ timeout: 60_000 }); // 1ª chamada compila as actions
      await expect(bloco.getByRole("img", { name: "Bandeja" })).toBeVisible();
    }
    await expect(page.getByText("Nada faltando para finalizar.")).toBeVisible();
  });

  await test.step("RN-084: 'Salvar rascunho' grava sem finalizar", async () => {
    await page.getByRole("button", { name: "Salvar rascunho" }).click();
    await expect(page.getByText("Rascunho salvo.")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("button", { name: "Salvar rascunho" })).toBeDisabled();
  });

  await test.step("FL-13 passos 4 e 5: finalizar registra a visita pelo painel", async () => {
    await page.getByRole("button", { name: "Finalizar visita" }).click();
    const dialogo = page.getByRole("dialog");
    await expect(dialogo.getByText(`executada por ${paula.nome}`)).toBeVisible();
    await dialogo.getByRole("button", { name: "Finalizar visita" }).click();
    await expect(page).toHaveURL(new RegExp(`/adm/visitas/${visitaId}$`), { timeout: 60_000 });
    await expect(page.getByText("Painel do ADM")).toBeVisible();
    await expect(page.getByText(paula.nome).first()).toBeVisible();
  });

  await test.step("FL-13 corrigir: OK → NOK exige observação; motivo opcional (UF-10)", async () => {
    await page.getByRole("link", { name: "Corrigir registros" }).click();
    await expect(page.getByRole("heading", { name: "Corrigir registros" })).toBeVisible();
    const filtro = blocos.first().getByRole("group", { name: "Limpar filtros de ar" });
    await filtro.getByRole("button", { name: "NOK – não efetuado" }).click();
    await page.getByRole("button", { name: "Salvar correção" }).click();
    await expect(filtro.getByText("Descreva por que a atividade não foi efetuada.")).toBeVisible();
    await filtro.getByLabel("Observação da atividade").fill("Sem acesso ao forro");
    await page.getByLabel("Motivo da correção").fill("Informado pelo técnico");
    await page.getByRole("button", { name: "Salvar correção" }).click();
    await expect(page.getByText("Correção salva.")).toBeVisible();
    await expect(
      filtro.getByRole("button", { name: "NOK – não efetuado", pressed: true }),
    ).toBeVisible();
  });
});

test("FL-12 e FL-14 pelo painel: texto sem IA, envio, observação e retirada (TL-133; RF-29.2)", async ({
  page,
}) => {
  test.setTimeout(300_000); // `next dev` compila a TL-133 e as actions na primeira visita
  await entrar(page);

  await test.step("TL-131 → TL-133: a visita registrada no FL-13 tem o relatório em rascunho", async () => {
    await page.goto(`/adm/visitas/${visitaId}`);
    await page.getByRole("link", { name: "Relatório", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/adm/visitas/${visitaId}/relatorio$`), {
      timeout: 60_000,
    });
    await expect(page.getByRole("heading", { name: "Relatório da visita" })).toBeVisible();
    await expect(page.getByText("Rascunho").first()).toBeVisible();
    await expect(page.getByText("Gere o texto com IA ou escreva o relatório.")).toBeVisible();
  });

  await test.step("E-12.1: sem a IA, a geração falha e o editor fica livre (RNF-10.4)", async () => {
    await page.getByRole("button", { name: "Gerar com IA" }).click();
    await expect(
      page.getByText("Não foi possível gerar o texto. Tente de novo ou escreva o texto."),
    ).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText("Gerações com IA restantes nesta versão: 2.")).toBeVisible();
  });

  await test.step("FL-12 passos 4 a 7: escreve, salva e envia direto ao cliente (RN-127)", async () => {
    await page
      .getByLabel("Texto do relatório")
      .fill("Visita preventiva realizada pelo escritório.");
    await page.getByRole("button", { name: "Salvar texto" }).click();
    await expect(page.getByText("Texto salvo.")).toBeVisible();
    await page.getByRole("button", { name: "Enviar para assinatura do cliente" }).click();
    const dialogo = page.getByRole("dialog");
    await expect(
      dialogo.getByText(
        "O cliente receberá o relatório para assinar. Você não poderá editar depois.",
      ),
    ).toBeVisible();
    await dialogo.getByRole("button", { name: "Enviar" }).click();
    await expect(page.getByText("Relatório enviado para assinatura do cliente.")).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByText("Aguardando assinatura").first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Baixar PDF" })).toBeVisible();
  });

  await test.step("RN-133: observação de acompanhamento sem mudar o estado", async () => {
    await page.getByLabel("Observação de acompanhamento").fill("Cliente pediu prazo.");
    await page.getByRole("button", { name: "Registrar observação" }).click();
    await expect(page.getByText("Observação registrada.")).toBeVisible();
    await expect(page.getByText("Cliente pediu prazo.")).toBeVisible();
  });

  await test.step("RN-129: retirar de assinatura com motivo volta a rascunho", async () => {
    await page.getByRole("button", { name: "Retirar de assinatura" }).click();
    const dialogo = page.getByRole("dialog");
    await dialogo.getByLabel("Motivo").fill("Corrigir o texto");
    await dialogo.getByRole("button", { name: "Retirar" }).click();
    await expect(page.getByText("Relatório retirado de assinatura.")).toBeVisible();
    await expect(page.getByLabel("Texto do relatório")).toHaveValue(
      "Visita preventiva realizada pelo escritório.",
    );
  });
});

/** `YYYY-MM-01` do mês `n` do contrato (o 1º é o mês corrente, como em `popularVisitasDoTecnico`). */
function mesDoContrato(n: number) {
  const [a, m] = hojeEmSaoPaulo(new Date()).split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(a, m - 1 + (n - 1), 1));
  return mesDeReferencia(d.toISOString().slice(0, 10));
}

test("FL-15: resolve pendências da mesma visita em lote (TL-134; CA-30.1; E-15.3)", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await entrar(page);
  const grupo = page.locator("#pendencias");
  const linha = (mes: string) =>
    grupo.getByRole("row").filter({ hasText: "Limpar filtros de ar" }).filter({ hasText: mes });
  const mes3 = linha(mesDoContrato(3));
  const mes4 = linha(mesDoContrato(4));
  await expect(mes3).toHaveCount(2);
  await expect(mes4).toHaveCount(1);
  const resolver = page.getByRole("button", { name: "Resolver selecionadas" });

  await test.step("E-15.3: visitas diferentes não vão no mesmo lote", async () => {
    for (const l of await mes3.all()) await l.getByRole("checkbox").check();
    await mes4.getByRole("checkbox").check();
    await expect(page.getByText("3 selecionadas")).toBeVisible();
    await expect(resolver).toBeDisabled();
    await expect(
      page.getByText("Selecione ocorrências da mesma visita ou do mesmo mês."),
    ).toBeVisible();
    await mes4.getByRole("checkbox").uncheck();
    await expect(resolver).toBeEnabled();
  });

  const dialogo = page.getByRole("dialog");
  const todas = dialogo.getByRole("group", { name: "Aplicar a todas" });

  await test.step("CA-30.1: dispensar sem observação é recusado; aviso E-15.6", async () => {
    await resolver.click();
    await expect(
      dialogo.getByText("A resolução de pendência não gera relatório para o cliente."),
    ).toBeVisible();
    await todas.getByLabel("Resultado").selectOption({ label: "Dispensar" });
    await todas.getByRole("button", { name: "Aplicar" }).click();
    await dialogo.getByRole("button", { name: "Confirmar" }).click();
    await expect(dialogo.getByText("Informe a observação.")).toHaveCount(2);
  });

  await test.step("RN-091: OK com data de execução para as duas", async () => {
    await todas.getByLabel("Resultado").selectOption({ label: "OK" });
    await todas.getByLabel("Data de execução").fill(hojeEmSaoPaulo(new Date()));
    await todas.getByRole("button", { name: "Aplicar" }).click();
    await dialogo.getByRole("button", { name: "Confirmar" }).click();
    // 1ª chamada da action no `next dev`: compila agora.
    await expect(page.getByText("2 pendências resolvidas.")).toBeVisible({ timeout: 60_000 });
    await expect(dialogo).toBeHidden();
    await expect(mes3).toHaveCount(0);
    await expect(mes4).toHaveCount(1);
  });
});
