import { describe, expect, it } from "vitest";
import { destinoDaNotificacao } from "./destino";

const ID = "00000000-0000-4000-8000-000000000001";

describe("FL-19 passo 3: a notificação leva à tela do recurso (doc 04 §4.0)", () => {
  it("ADM: visita → TL-131, PMOC → TL-120, pendências do local → TL-100", () => {
    expect(destinoDaNotificacao("ADM", "visit", ID)).toBe(`/adm/visitas/${ID}`);
    expect(destinoDaNotificacao("ADM", "pmoc", ID)).toBe(`/adm/pmocs/${ID}`);
    expect(destinoDaNotificacao("ADM", "site", ID)).toBe("/adm");
  });

  it("TECNICO: visita → TL-201", () => {
    expect(destinoDaNotificacao("TECNICO", "visit", ID)).toBe(`/tecnico/visitas/${ID}`);
    expect(destinoDaNotificacao("TECNICO", "pmoc", ID)).toBeNull();
  });

  it("CLIENTE: visita → cronograma TL-301, PMOC → TL-303, relatório → TL-305 (RN-104)", () => {
    expect(destinoDaNotificacao("CLIENTE", "visit", ID)).toBe("/cliente/visitas");
    expect(destinoDaNotificacao("CLIENTE", "pmoc", ID)).toBe(`/cliente/pmocs/${ID}`);
    expect(destinoDaNotificacao("CLIENTE", "visit_report", ID)).toBe(`/cliente/relatorios/${ID}`);
    expect(destinoDaNotificacao("CLIENTE", "site", ID)).toBeNull();
  });

  it("sem recurso (ex.: JOB_FALHOU) ou tipo desconhecido: fica na lista", () => {
    expect(destinoDaNotificacao("ADM", null, null)).toBeNull();
    expect(destinoDaNotificacao("ADM", "outro", ID)).toBeNull();
  });
});
