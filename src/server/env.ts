import "server-only";
import { z } from "zod";

const schema = z.object({
  /** Papel app_rw (sem BYPASSRLS, não é dono). Em produção: pooler do Supabase em modo transação. */
  DATABASE_URL: z.url(),
  /** Segredo do Better Auth (assina cookies e cifra o segredo TOTP). Mínimo 32 caracteres. */
  BETTER_AUTH_SECRET: z.string().min(32),
  /** URL pública do sistema (links dos e-mails; https em produção liga cookies `__Secure-`, SEG-11). */
  APP_URL: z.url(),
  /** SEG-68: cabeçalhos de IP confiáveis, separados por vírgula [A VALIDAR na Vercel]. */
  AUTH_IP_HEADERS: z.string().default("x-real-ip"),
  /** SEG-02 (senha vazada, API externa). Só `false` em teste sem rede; em produção é sempre ligada. */
  AUTH_CHECAR_SENHA_VAZADA: z.enum(["true", "false"]).default("true"),
  /** LG-25: canal do titular (ex.: privacidade@{dominio}) [A VALIDAR: endereço]. */
  PRIVACIDADE_EMAIL: z.email().optional(),
  /** Pasta dos e-mails gravados em desenvolvimento (fora do git). */
  EMAIL_DEV_DIR: z.string().optional(),
  /** 05 §3.13 / DM-11: chave mestra (32 bytes em base64) do certificado do RT. Só servidor. */
  CERT_ENCRYPTION_KEY: z.string().optional(),
  /** Pasta do armazenamento local de arquivos em desenvolvimento (fora do git; 05 §3.7). */
  STORAGE_DEV_DIR: z.string().optional(),
  /**
   * 05 §3.9 (S-03): papel app_rw pela conexão **direta** do Supabase (ou pooler em modo sessão), para
   * o pg-boss; o pooler em modo transação não serve. Sem ela, usa `DATABASE_URL` (desenvolvimento).
   */
  DATABASE_DIRECT_URL: z.url().optional(),
  /** SEG-29b: `Authorization: Bearer` das rotas `/api/cron/*` (a Vercel envia sozinha). Sem ele, 503. */
  CRON_SECRET: z.string().min(32).optional(),
  /**
   * 05 §3.12 / §3.13: chave da API da Anthropic (texto do relatório, RF-24). Só servidor. Sem ela, a
   * geração falha com a E-12.1 e o texto é escrito à mão (RNF-10.4). Vazia vale como ausente.
   */
  ANTHROPIC_API_KEY: z.string().optional(),
  /**
   * Quem gera o texto do relatório (05 §3.12; DEC-44: Anthropic, Claude Sonnet 5.5): `anthropic` (padrão) ou
   * `demonstracao` (texto montado dos registros, sem API e sem custo; só fora de produção).
   */
  IA_RELATORIO: z.enum(["anthropic", "demonstracao"]).default("anthropic"),
  /**
   * 06 §6.5 (monitor 3) / DSP-06: URL do heartbeat do Better Stack do processamento diário (J-01).
   * Opcional; sem ela, nada é enviado. Só servidor: quem tem a URL consegue "bater o ponto" no lugar do job.
   */
  HEARTBEAT_J01_URL: z.url().optional(),
  /** 05 §3.10: chave da API do Resend (e-mails de senha e segurança). Só servidor; vazia = ausente. */
  RESEND_API_KEY: z.string().optional(),
  /**
   * Remetente dos e-mails, no domínio verificado no Resend (SPF e DKIM): ex.
   * `Sistema PMOC <nao-responda@{dominio}>` [A VALIDAR: endereço].
   */
  EMAIL_REMETENTE: z.string().optional(),
  /**
   * 05 §3.7: projeto do Supabase (`https://{projeto}.supabase.co`). Com ele e a chave, o Storage de
   * produção é usado; a CSP também libera esse host (SEG-41).
   */
  SUPABASE_URL: z.url().optional(),
  /** Chave secreta do Supabase (`sb_secret_...` ou a `service_role` antiga). Só servidor (06 §1.6). */
  SUPABASE_SERVICE_KEY: z.string().optional(),
  /** Bucket **privado** dos arquivos (05 §3.7). */
  SUPABASE_STORAGE_BUCKET: z.string().default("arquivos"),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

/** Valida as variáveis na primeira leitura (falha rápido com mensagem clara, sem imprimir valores). */
export function getEnv(): Env {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      const names = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
      throw new Error(`Variáveis de ambiente inválidas ou ausentes: ${names}`);
    }
    cached = parsed.data;
  }
  return cached;
}
