// Chama uma rota de cron de dentro do contêiner (tarefa agendada do Dokploy; 05 §3.9, SEG-29b).
// Uso: node scripts/cron.mjs diario | fila
const rota = process.argv[2];
if (rota !== "diario" && rota !== "fila") {
  console.error("Uso: node scripts/cron.mjs diario|fila");
  process.exit(2);
}
const res = await fetch(`http://127.0.0.1:3000/api/cron/${rota}`, {
  headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
});
console.log(`${rota}: ${res.status}`);
process.exitCode = res.ok ? 0 : 1;
