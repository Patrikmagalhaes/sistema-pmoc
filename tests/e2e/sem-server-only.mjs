/**
 * Scripts de teste fora do Next (servidor de E2E, demonstração): o pacote `server-only` lança fora do
 * bundler do Next; aqui ele vira um módulo vazio, como o alias dos testes do Vitest
 * (`tests/stubs/server-only.ts`). Substitui `--conditions=react-server`, que trocava também o React
 * pela versão de servidor e quebrava a geração do PDF (@react-pdf) na emissão feita pelo script.
 * Uso: `node --import tsx --import ./tests/e2e/sem-server-only.mjs <script>.ts`.
 */
import { register } from "node:module";

const ganchos = `
export async function resolve(especificador, contexto, proximo) {
  if (especificador === "server-only") {
    return { url: "data:text/javascript,export%20%7B%7D", shortCircuit: true };
  }
  return proximo(especificador, contexto);
}`;

register(`data:text/javascript,${encodeURIComponent(ganchos)}`);
