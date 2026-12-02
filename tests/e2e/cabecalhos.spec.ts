/**
 * 06 SEG-49: cabeçalhos de segurança em `/login`, numa página ADM e numa rota de API (SEG-40 a SEG-46),
 * e a página funcionando com a CSP ativa (sem violação no console).
 */
import { type APIResponse, expect, test } from "@playwright/test";

function conferirFixos(r: APIResponse) {
  const h = r.headers();
  expect(h["strict-transport-security"]).toBe("max-age=63072000; includeSubDomains");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["permissions-policy"]).toBe(
    "camera=(self), geolocation=(), microphone=(), payment=(), usb=()",
  );
  expect(h["cross-origin-opener-policy"]).toBe("same-origin");
}

function conferirCsp(r: APIResponse) {
  const csp = r.headers()["content-security-policy"] ?? "";
  expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain("object-src 'none'");
}

test("/login: cabeçalhos, CSP com nonce novo a cada requisição e página interativa", async ({
  page,
  request,
}) => {
  const a = await request.get("/login");
  const b = await request.get("/login");
  conferirFixos(a);
  conferirCsp(a);
  expect(a.headers()["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(a.headers()["content-security-policy"]).not.toBe(b.headers()["content-security-policy"]);

  const violacoes: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy/i.test(m.text())) violacoes.push(m.text());
  });
  await page.goto("/login");
  // Botão "Mostrar senha" só funciona depois da hidratação: os scripts com nonce rodaram.
  const senha = page.getByLabel("Senha", { exact: true });
  await expect(async () => {
    await page.getByRole("button", { name: "Mostrar senha" }).click({ timeout: 1_000 });
    await expect(senha).toHaveAttribute("type", "text", { timeout: 1_000 });
  }).toPass();
  expect(violacoes).toEqual([]);
});

test("página ADM sem sessão: mesmos cabeçalhos e CSP", async ({ request }) => {
  const r = await request.get("/adm", { maxRedirects: 0 });
  conferirFixos(r);
  conferirCsp(r);
});

test("rota de API: cabeçalhos fixos, sem cache", async ({ request }) => {
  const r = await request.get("/api/health");
  expect(r.status()).toBe(200);
  conferirFixos(r);
  expect(r.headers()["cache-control"]).toBe("no-store");
});

test("páginas de senha: Referrer-Policy no-referrer (SEG-16, SEG-44)", async ({ request }) => {
  const r = await request.get("/senha/esqueci");
  expect(r.headers()["referrer-policy"]).toBe("no-referrer");
  conferirCsp(r);
});
