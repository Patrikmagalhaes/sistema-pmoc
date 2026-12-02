import { describe, expect, it, vi } from "vitest";
import { ErroDeEnvioDeEmail, resendEmailSender } from "./index";

/** 05 §3.10: e-mail de produção pelo Resend; LG-30 (erro sem destinatário nem conteúdo). */
describe("e-mail pelo Resend (05 §3.10)", () => {
  it("envia texto do remetente configurado", async () => {
    const send = vi.fn(async () => ({ error: null }));
    await resendEmailSender({ emails: { send } }, "PMOC <nao-responda@exemplo.com.br>").send({
      to: "ana@exemplo.com.br",
      subject: "Defina sua senha",
      text: "link",
    });
    expect(send).toHaveBeenCalledWith({
      from: "PMOC <nao-responda@exemplo.com.br>",
      to: "ana@exemplo.com.br",
      subject: "Defina sua senha",
      text: "link",
    });
  });

  it("erro do provedor sobe só com código e status", async () => {
    const send = vi.fn(async () => ({
      error: { name: "validation_error", statusCode: 422 },
    }));
    const e = await resendEmailSender({ emails: { send } }, "x <x@x.com>")
      .send({ to: "ana@exemplo.com.br", subject: "s", text: "segredo" })
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ErroDeEnvioDeEmail);
    expect((e as Error).message).toBe(
      "Envio de e-mail recusado pelo provedor (validation_error, 422).",
    );
  });
});
