import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { brandBySlug, ROOT } from "./config.ts";
import { DEFAULT_MODEL } from "./deepseek.ts";
import type { Handoff } from "./engine.ts";
import { loadUserEnv } from "./env.ts";
import { loadKnowledge, searchKnowledge, type KnowledgeHit } from "./knowledge.ts";
import type { ChatFn } from "./deepseek.ts";
import { checkCase, compare, judge, PASS_SCORE, summarize, type BenchReport, type CaseResult, type EvalCase } from "./evals.ts";
import { availableModels, modelChat, modelCost } from "./models.ts";
import { runToEnd, startTurn } from "./runner.ts";
import { SqliteStore } from "./store.ts";

/**
 * Banco de pruebas del equipo de agentes:
 *   npm run banco                                  (todos los casos con el modelo por defecto)
 *   npm run banco -- --modelo gpt-5.4-mini         (otro modelo para los agentes)
 *   npm run banco -- --casos caption,noticias      (solo esos casos)
 *   npm run banco -- --sin-lupa --sin-aprendizaje  (para medir cuánto aportan)
 *   npm run banco -- --juez deepseek-v4-pro        (otro juez)
 * Usa una base aparte (datos/evals.db) con una copia de las reglas y ejemplos aprendidos, así que
 * no ensucia las conversaciones. Guarda el resultado en evals/resultados/ y lo compara con la
 * pasada anterior del mismo modelo.
 */

loadUserEnv();
const { values } = parseArgs({
  options: {
    modelo: { type: "string" },
    juez: { type: "string" },
    casos: { type: "string" },
    "sin-lupa": { type: "boolean", default: false },
    "sin-aprendizaje": { type: "boolean", default: false },
    paralelo: { type: "string", default: "3" },
  },
});

const available = availableModels().map((m) => m.id);
const model = values.modelo ?? DEFAULT_MODEL;
const judgeModel = values.juez ?? (available.includes("gpt-5.5") ? "gpt-5.5" : "deepseek-v4-pro");
for (const m of [model, judgeModel])
  if (!available.includes(m)) {
    console.error(`El modelo ${m} no está disponible (falta su clave). Disponibles: ${available.join(", ") || "ninguno"}`);
    process.exit(1);
  }

let cases = JSON.parse(readFileSync(join(ROOT, "evals", "casos.json"), "utf8")) as EvalCase[];
if (values.casos) {
  const want = values.casos.split(",").map((s) => s.trim());
  cases = cases.filter((c) => want.includes(c.id));
  if (!cases.length) {
    console.error(`No hay casos con esos ids: ${want.join(", ")}`);
    process.exit(1);
  }
}

// Base aparte para el banco, con lo aprendido copiado de la base real.
const dbPath = join(ROOT, "datos", "evals.db");
for (const f of [dbPath, dbPath + "-wal", dbPath + "-shm"]) rmSync(f, { force: true });
const store = new SqliteStore(dbPath);
const learning = !values["sin-aprendizaje"];
if (learning && existsSync(join(ROOT, "datos", "agentes.db"))) {
  const main = new SqliteStore(join(ROOT, "datos", "agentes.db"));
  for (const r of await main.listRules()) await store.addRule(r.agent, r.rule);
  for (const e of await main.listExamples()) await store.addExample(e);
}
const review = !values["sin-lupa"];

async function runCase(c: EvalCase): Promise<CaseResult> {
  const t0 = Date.now();
  const handoffs: Handoff[] = [];
  // Lo que los agentes leen de la biblioteca: el juez tiene que verlo para no tomarlo por inventado.
  const consulted = new Map<string, KnowledgeHit>();
  const chat: ChatFn = (req) => {
    for (const m of req.messages)
      if (m.role === "tool" && typeof m.content === "string" && m.content.startsWith('{"resultados"'))
        try {
          for (const h of (JSON.parse(m.content) as { resultados: KnowledgeHit[] }).resultados) consulted.set(h.texto, h);
        } catch {
          // resultado recortado: se ignora
        }
    return modelChat(req);
  };
  const base = { id: c.id, agentes: [] as string[], coste_usd: 0, segundos: 0, respuesta: "" };
  try {
    const { runId } = await startTurn(store, { brand: c.marca ?? null, text: c.encargo, model });
    const final = await runToEnd(store, runId, { chat, review, onStep: (r) => handoffs.push(...r.handoffs) });
    const run = await store.getRun(runId);
    const reply = final.reply ?? "";
    const agents = [...new Set(handoffs.map((h) => h.agent))];
    let cost = run?.cost_usd ?? 0;
    if (final.status !== "done") throw new Error(final.error ?? "no terminó");
    const fallos = checkCase(c, reply, agents);
    const brand = brandBySlug(c.marca);
    const library = [...consulted.values(), ...searchKnowledge(loadKnowledge(brand.slug), `${c.encargo} ${reply}`, 6).filter((h) => !consulted.has(h.texto))];
    const j = await judge(modelChat, { model: judgeModel, c, reply, handoffs, brand, library });
    cost += modelCost(j.model, j.usage);
    return {
      ...base,
      ok: !fallos.length && j.nota !== null && j.nota >= PASS_SCORE,
      nota: j.nota,
      motivo: j.motivo,
      fallos,
      agentes: agents,
      coste_usd: cost,
      segundos: Math.round((Date.now() - t0) / 1000),
      respuesta: reply,
    };
  } catch (e) {
    return { ...base, ok: false, nota: null, motivo: "", fallos: [], segundos: Math.round((Date.now() - t0) / 1000), error: e instanceof Error ? e.message : String(e) };
  }
}

console.log(`Banco de pruebas: ${cases.length} casos · agentes con ${model} · juez ${judgeModel} · Lupa ${review ? "sí" : "no"} · aprendizaje ${learning ? "sí" : "no"}\n`);
const results: CaseResult[] = new Array(cases.length);
let next = 0;
await Promise.all(
  Array.from({ length: Math.max(1, Number(values.paralelo) || 1) }, async () => {
    while (next < cases.length) {
      const i = next++;
      const r = (results[i] = await runCase(cases[i]));
      const mark = r.ok ? "✔" : "✖";
      console.log(`${mark} ${r.id.padEnd(14)} nota ${r.nota ?? "—"}  ${r.coste_usd.toFixed(4)} $  ${r.segundos}s  ${r.error ?? [...r.fallos, r.motivo].filter(Boolean).join(" · ")}`);
    }
  }),
);

const report: BenchReport = {
  fecha: new Date().toISOString(),
  modelo: model,
  juez: judgeModel,
  lupa: review,
  aprendizaje: learning,
  casos: results,
  resumen: summarize(results),
};
const s = report.resumen;
console.log(`\n${s.aprobados}/${s.total} aprobados · nota media ${s.nota_media ?? "—"} · ${s.coste_usd.toFixed(4)} $ · ${s.segundos}s de trabajo`);

const dir = join(ROOT, "evals", "resultados");
mkdirSync(dir, { recursive: true });
// Se compara con la última pasada de la misma configuración que tenga todos estos casos y el mismo juez.
const same = (r: BenchReport) =>
  r.modelo === report.modelo &&
  r.juez === report.juez &&
  r.lupa === report.lupa &&
  r.aprendizaje === report.aprendizaje &&
  report.casos.every((c) => r.casos.some((p) => p.id === c.id));
const prevFile = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .sort()
  .reverse()
  .find((f) => same(JSON.parse(readFileSync(join(dir, f), "utf8")) as BenchReport));
if (prevFile) {
  console.log(`\nComparado con ${prevFile}:`);
  for (const l of compare(JSON.parse(readFileSync(join(dir, prevFile), "utf8")) as BenchReport, report)) console.log("  " + l);
}
const name = `${report.fecha.slice(0, 16).replace(/[-:]/g, "").replace("T", "_")}_${model}${review ? "" : "_sin-lupa"}${learning ? "" : "_sin-aprendizaje"}.json`;
writeFileSync(join(dir, name), JSON.stringify(report, null, 2));
console.log(`\nResultado guardado en evals/resultados/${name}`);
process.exit(0);
