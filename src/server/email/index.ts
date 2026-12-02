import "server-only";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** E-mail de segurança da conta (06 SEG-19; exceção a RN-100, 05 §3.10 decisão B4 a). */
export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface EmailSender {
  send(msg: EmailMessage): Promise<void>;
}

/**
 * Desenvolvimento: grava o e-mail em `tmp/emails/` (fora do git) em vez de enviar. Não é log: o link de
 * senha precisa chegar a quem testa, e o conteúdo nunca vai para o console (LG-30).
 */
export function fileEmailSender(dir = join(process.cwd(), "tmp", "emails")): EmailSender {
  return {
    async send(msg) {
      mkdirSync(dir, { recursive: true });
      const name = `${new Date().toISOString().replace(/[:.]/g, "-")}.txt`;
      writeFileSync(join(dir, name), `Para: ${msg.to}\nAssunto: ${msg.subject}\n\n${msg.text}\n`);
    },
  };
}

/** Testes: guarda as mensagens em memória. */
export function memoryEmailSender(): EmailSender & { sent: EmailMessage[] } {
  const sent: EmailMessage[] = [];
  return {
    sent,
    async send(msg) {
      sent.push(msg);
    },
  };
}

/** O que o adaptador usa do cliente do Resend (os testes trocam por um falso). */
export interface ClienteResend {
  emails: {
    send(p: { from: string; to: string; subject: string; text: string }): Promise<{
      error: { name: string; statusCode: number | null } | null;
    }>;
  };
}

/** Falha do Resend: só nome e status, nunca destinatário nem conteúdo (LG-30). */
export class ErroDeEnvioDeEmail extends Error {
  constructor(
    readonly codigo: string,
    readonly status: number | null,
  ) {
    super(`Envio de e-mail recusado pelo provedor (${codigo}${status ? `, ${status}` : ""}).`);
    this.name = "ErroDeEnvioDeEmail";
  }
}

/**
 * Produção (05 §3.10): Resend, só texto, do remetente configurado (domínio próprio com SPF e DKIM).
 * Erro do provedor sobe como exceção (quem chama decide; nunca descarta em silêncio).
 */
export function resendEmailSender(cliente: ClienteResend, remetente: string): EmailSender {
  return {
    async send(msg) {
      const { error } = await cliente.emails.send({
        from: remetente,
        to: msg.to,
        subject: msg.subject,
        text: msg.text,
      });
      if (error) throw new ErroDeEnvioDeEmail(error.name, error.statusCode);
    },
  };
}

/** Produção sem provedor configurado: falha no envio (nunca descarta o e-mail em silêncio). */
export function unconfiguredEmailSender(): EmailSender {
  return {
    async send() {
      throw new Error("Envio de e-mail de produção ainda não configurado (Resend, doc 05 §3.10).");
    },
  };
}
