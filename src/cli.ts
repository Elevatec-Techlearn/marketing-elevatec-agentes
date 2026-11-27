import { join } from "node:path";
import { parseArgs } from "node:util";
import { agentCard } from "./agents.ts";
import { ROOT } from "./config.ts";
import { loadUserEnv } from "./env.ts";
import { runToEnd, startTurn } from "./runner.ts";
import { SqliteStore } from "./store.ts";

/**
 * Encargo a Atlas desde la terminal:
 *   npm run cli -- "Analiza @hubspot y dame 3 ideas de reels"
 *   npm run cli -- --marca elevatec --informes "Novedades de IA de esta semana"
 *   npm run cli -- --seguir "Ahora los captions"        (continúa la última conversación)
 *   npm run cli -- --hilo 58addac6 "Ahora los captions" (continúa esa conversación)
 *   npm run cli -- --modelo gpt-5.4-mini "…"            (otro modelo: ver src/models.ts)
 * Se guarda en la misma base que la web local, así que luego se ve allí.
 */

loadUserEnv();
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    marca: { type: "string" },
    informes: { type: "boolean", default: false },
    seguir: { type: "boolean", default: false },
    hilo: { type: "string" },
    modelo: { type: "string" },
  },
});
const text = positionals.join(" ").trim();
if (!text) {
  console.error('Uso: npm run cli -- [--marca elevatec] [--informes] [--seguir | --hilo <id>] "tu encargo"');
  process.exit(1);
}

const store = new SqliteStore(join(ROOT, "datos", "agentes.db"));
let threadId: string | null = null;
if (values.hilo || values.seguir) {
  const threads = await store.listThreads(200);
  const t = values.hilo ? threads.find((x) => x.id.startsWith(values.hilo!)) : threads[0];
  if (!t) {
    console.error(values.hilo ? `No hay ninguna conversación que empiece por ${values.hilo}` : "No hay conversaciones");
    process.exit(1);
  }
  threadId = t.id;
  console.log(`Sigo la conversación «${t.title}»`);
}
const { runId } = await startTurn(store, { threadId, brand: values.marca, text, model: values.modelo });
let last = "";
const final = await runToEnd(store, runId, {
  onStep: (r) => {
    if (r.activity && r.activity !== last && r.status === "running") console.log(`… ${r.activity}`);
    last = r.activity ?? "";
    if (values.informes)
      for (const h of r.handoffs) console.log(`\n── Informe de ${agentCard(h.agent).name} ──\n${h.content}\n`);
  },
});
const run = await store.getRun(runId);
if (final.status === "done") console.log(`\n${final.reply}\n`);
else console.error(`\nNo se pudo terminar: ${final.error}`);
console.log(`(${run?.steps ?? 0} pasos · ${(run?.cost_usd ?? 0).toFixed(4)} $)`);
process.exit(final.status === "done" ? 0 : 1);
