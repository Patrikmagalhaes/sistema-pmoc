/**
 * Spike S-03: uma chamada do cron num processo próprio. O processo precisa terminar sozinho logo depois
 * de `processarFila` (nenhum timer ou conexão do pg-boss segura o event loop).
 *
 *   node --import tsx tests/spikes/s03/rodar.ts <url> <fila>
 */
import { processarFila } from "./fila";

const [url, fila] = process.argv.slice(2);
if (!url || !fila) {
  console.error("Uso: node --import tsx tests/spikes/s03/rodar.ts <url> <fila>");
  process.exit(1);
}
const r = await processarFila({ connectionString: url, handlers: { [fila]: async () => {} } });
console.log(JSON.stringify(r));
// Sem process.exit: se algo ficar pendurado, o processo não termina e o teste acusa.
