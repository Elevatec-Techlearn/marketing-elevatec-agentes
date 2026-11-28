import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createReadStream, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { AGENT_ROSTER, RULE_TARGETS } from "./agents.ts";
import { loadBrands, ROOT, type Brand } from "./config.ts";
import { deleteDoc, importWebsite, loadKnowledge, saveDoc } from "./knowledge.ts";
import { carouselZip, listPieces, pieceFile } from "./pieces.ts";
import { loadUserEnv } from "./env.ts";
import { availableEngines } from "./geo.ts";
import { availableModels } from "./models.ts";
import { normalizeUsername } from "./instagram-analysis.ts";
import { DEMO_USERNAMES, isDemoMode } from "./instagram-demo.ts";
import { purgeDemoData, refreshProfile } from "./instagram.ts";
import { runToEnd, startTask, startTurn } from "./runner.ts";
import { DEFAULT_TASKS, describeSchedule, isDue, nextOccurrence, validateTask, type TaskInput } from "./schedule.ts";
import { SqliteStore } from "./store.ts";

/**
 * Web local de los agentes: http://localhost:4321 (solo accesible desde este PC).
 * Los encargos corren en segundo plano en este proceso y la página sondea su estado.
 */

loadUserEnv();
const PORT = Number(process.env.PORT) || 4321;
const store = new SqliteStore(join(ROOT, "datos", "agentes.db"));
const active = new Map<string, Promise<unknown>>();

/** Lanza la ejecución en segundo plano (una sola vez por ejecución). */
function launch(runId: string) {
  if (active.has(runId)) return;
  const p = runToEnd(store, runId)
    .catch((e) => console.error(`[agentes] ejecución ${runId}:`, e instanceof Error ? e.message : e))
    .finally(() => active.delete(runId));
  active.set(runId, p);
}

/** Perfiles en seguimiento: se actualizan si sus datos tienen más de 7 días (se mira cada hora). */
let refreshing = false;
async function refreshTracked() {
  if (refreshing || !process.env.META_IG_ACCESS_TOKEN) return;
  refreshing = true;
  try {
    const week = Date.now() - 7 * 86_400_000;
    for (const p of await store.listProfiles({ trackedOnly: true })) {
      if (p.fetched_at && Date.parse(p.fetched_at) > week) continue;
      try {
        await refreshProfile(store, p.username);
        console.log(`[lince] @${p.username} actualizado`);
      } catch (e) {
        console.error(`[lince] @${p.username}:`, e instanceof Error ? e.message : e);
      }
    }
  } finally {
    refreshing = false;
  }
}

/** Tareas automáticas: se mira cada minuto si toca alguna (y al arrancar, por si el PC estaba apagado). */
let checkingTasks = false;
async function runDueTasks() {
  if (checkingTasks) return;
  checkingTasks = true;
  try {
    const now = new Date();
    for (const task of await store.listTasks()) {
      if (!isDue(task, now)) continue;
      try {
        const { runId } = await startTask(store, task, now);
        launch(runId);
        console.log(`[tareas] «${task.name}» lanzada`);
      } catch (e) {
        console.error(`[tareas] «${task.name}»:`, e instanceof Error ? e.message : e);
      }
    }
  } finally {
    checkingTasks = false;
  }
}

function taskInput(b: Record<string, unknown>): TaskInput {
  const t: TaskInput = {
    name: String(b.name ?? ""),
    prompt: String(b.prompt ?? ""),
    brand: String(b.brand ?? ""),
    frequency: String(b.frequency ?? "") as TaskInput["frequency"],
    weekday: b.weekday == null || b.weekday === "" ? null : Number(b.weekday),
    monthday: b.monthday == null || b.monthday === "" ? null : Number(b.monthday),
    time: String(b.time ?? ""),
    enabled: b.enabled !== false,
  };
  if (t.brand && !loadBrands().some((x) => x.slug === t.brand)) throw new Error(`No hay ninguna marca ${t.brand}`);
  const errs = validateTask(t);
  if (errs.length) throw new Error(errs.join(". "));
  return t;
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 100_000) throw new Error("Petición demasiado grande");
  }
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

function send(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(data));
}

/** El encargo al que respondía un mensaje de Atlas: el último mensaje del usuario anterior a él. */
async function previousUserText(threadId: string, messageId: string): Promise<string> {
  const msgs = await store.listMessages(threadId);
  const i = msgs.findIndex((x) => x.id === messageId);
  return msgs.slice(0, i).reverse().find((x) => x.role === "user")?.content ?? "";
}

function brandOrThrow(slug: string): Brand {
  const b = loadBrands().find((x) => x.slug === slug);
  if (!b) throw new Error(`No hay ninguna marca ${slug}`);
  return b;
}

function parseUser(raw: unknown): string {
  const u = normalizeUsername(String(raw ?? ""));
  if (!u) throw new Error(`"${raw}" no es un usuario de Instagram válido`);
  return u;
}

async function route(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = url.pathname;
  const method = req.method ?? "GET";
  let m: RegExpMatchArray | null;

  if (method === "GET" && (path === "/" || path === "/index.html")) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(readFileSync(join(ROOT, "public", "index.html")));
  }
  // Archivos de las piezas creadas por los agentes (PNG, HTML, caption, vídeo).
  if (method === "GET" && (m = path.match(/^\/piezas\/([a-z0-9-]+)\/([\w-]+)\/([\w.-]+)$/))) {
    const file = pieceFile(m[1], m[2], m[3]);
    if (!file) return send(res, 404, { error: "No encontrado" });
    const types: Record<string, string> = { png: "image/png", html: "text/html; charset=utf-8", txt: "text/plain; charset=utf-8", json: "application/json; charset=utf-8", mp4: "video/mp4" };
    const type = types[file.split(".").pop()!] ?? "application/octet-stream";
    const size = statSync(file).size;
    // Los vídeos se sirven por trozos (Range) para poder avanzar y retroceder en el reproductor.
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ""));
    if (range && (range[1] || range[2])) {
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start >= size || start > end) {
        res.writeHead(416, { "Content-Range": `bytes */${size}` });
        return res.end();
      }
      res.writeHead(206, { "Content-Type": type, "Content-Range": `bytes ${start}-${end}/${size}`, "Accept-Ranges": "bytes", "Content-Length": end - start + 1, "Cache-Control": "no-cache" });
      return void createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { "Content-Type": type, "Content-Length": size, "Accept-Ranges": "bytes", "Cache-Control": "no-cache" });
    return void createReadStream(file).pipe(res);
  }
  if (!path.startsWith("/api/")) return send(res, 404, { error: "No encontrado" });

  // Solo peticiones de la propia página: otra web abierta en el navegador no puede usar la API.
  if (method !== "GET") {
    const origin = req.headers.origin;
    if (origin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return send(res, 403, { error: "Origen no permitido" });
  }

  if (method === "GET" && path === "/api/estado") {
    const month = new Date();
    month.setUTCDate(1);
    month.setUTCHours(0, 0, 0, 0);
    return send(res, 200, {
      claves: {
        deepseek: !!process.env.DEEPSEEK_API_KEY,
        meta: !!(process.env.META_IG_ACCESS_TOKEN && process.env.META_IG_USER_ID),
      },
      instagram_demo: isDemoMode(),
      cuentas_demo: isDemoMode() ? DEMO_USERNAMES : [],
      motores_geo: availableEngines(),
      modelos: availableModels(),
      agentes: AGENT_ROSTER,
      marcas: loadBrands().map((b) => ({ slug: b.slug, name: b.name, interna: b.interna, instagram: b.instagram })),
      gasto_mes: await store.spend(month.toISOString()),
    });
  }
  if (method === "GET" && path === "/api/threads") return send(res, 200, await store.listThreads());
  if ((m = path.match(/^\/api\/threads\/([\w-]+)$/))) {
    if (method === "DELETE") {
      await store.deleteThread(m[1]);
      return send(res, 200, { ok: true });
    }
    const thread = await store.getThread(m[1]);
    if (!thread) return send(res, 404, { error: "Conversación no encontrada" });
    const running = await store.runningRuns(thread.id);
    return send(res, 200, { thread, messages: await store.listMessages(thread.id), runningRunId: running.at(-1)?.id ?? null });
  }
  if (method === "POST" && path === "/api/turn") {
    const b = await body(req);
    const r = await startTurn(store, { threadId: (b.threadId as string) || null, brand: (b.brand as string) || null, text: String(b.text ?? ""), model: (b.model as string) || null });
    launch(r.runId);
    return send(res, 200, r);
  }
  if (method === "GET" && (m = path.match(/^\/api\/runs\/([\w-]+)$/))) {
    const run = await store.getRun(m[1]);
    if (!run) return send(res, 404, { error: "Ejecución no encontrada" });
    if (run.status === "running") launch(run.id);
    return send(res, 200, { status: run.status, activity: run.activity, error: run.error, cost_usd: run.cost_usd, steps: run.steps });
  }
  // Aprendizaje: 👍 guarda la respuesta como ejemplo del agente; 👎 con nota la convierte en regla.
  if (method === "POST" && (m = path.match(/^\/api\/messages\/([\w-]+)\/rating$/))) {
    const msg = await store.getMessage(m[1]);
    if (!msg || (msg.role !== "assistant" && msg.role !== "handoff") || msg.meta.error) return send(res, 404, { error: "Mensaje no valorable" });
    const b = await body(req);
    if (b.rating === "up") {
      const task = msg.role === "handoff" ? String(msg.meta.task ?? "") : await previousUserText(msg.thread_id, msg.id);
      const example = await store.addExample({ agent: msg.agent, task, content: msg.content });
      await store.updateMessageMeta(msg.id, { rating: "up", example_id: example.id });
      return send(res, 200, { ok: true, example });
    }
    if (b.rating === "down") {
      const note = String(b.note ?? "").trim().slice(0, 500);
      const rule = note ? await store.addRule(msg.agent, note) : null;
      await store.updateMessageMeta(msg.id, { rating: "down", ...(note ? { note, rule_id: rule!.id } : {}) });
      return send(res, 200, { ok: true, rule });
    }
    return send(res, 400, { error: "La valoración tiene que ser up o down" });
  }
  if (method === "GET" && path === "/api/learning")
    return send(res, 200, { rules: await store.listRules(), examples: await store.listExamples(), targets: RULE_TARGETS });
  if (method === "POST" && path === "/api/rules") {
    const b = await body(req);
    const agent = String(b.agent ?? "");
    const rule = String(b.rule ?? "").trim();
    if (!RULE_TARGETS.includes(agent)) return send(res, 400, { error: "Agente no válido" });
    if (!rule || rule.length > 500) return send(res, 400, { error: "La regla tiene que tener entre 1 y 500 caracteres" });
    return send(res, 200, await store.addRule(agent, rule));
  }
  if (method === "DELETE" && (m = path.match(/^\/api\/(rules|examples)\/([\w-]+)$/))) {
    await (m[1] === "rules" ? store.deleteRule(m[2]) : store.deleteExample(m[2]));
    return send(res, 200, { ok: true });
  }
  // Biblioteca de conocimiento de cada marca (conocimiento/<marca>/*.md).
  if ((m = path.match(/^\/api\/knowledge\/([a-z0-9-]+)(?:\/([\w.-]+))?$/))) {
    const brand = brandOrThrow(m[1]);
    const file = m[2];
    if (method === "GET" && !file)
      return send(res, 200, loadKnowledge(brand.slug).map(({ text, ...d }) => ({ ...d, chars: text.length })));
    if (method === "GET" && file) {
      const doc = loadKnowledge(brand.slug).find((d) => d.file === file);
      return doc ? send(res, 200, doc) : send(res, 404, { error: "Documento no encontrado" });
    }
    if (method === "POST" && file === "importar") {
      const r = await importWebsite(brand);
      return send(res, 200, r);
    }
    if (method === "POST" && !file) {
      const b = await body(req);
      if (typeof b.file === "string" && b.file.startsWith("web-")) return send(res, 400, { error: "Las páginas de la web se cambian en la web y se reimportan" });
      const saved = saveDoc(brand.slug, { title: String(b.title ?? ""), text: String(b.text ?? ""), file: typeof b.file === "string" ? b.file : undefined });
      return send(res, 200, { file: saved });
    }
    if (method === "DELETE" && file) {
      deleteDoc(brand.slug, file);
      return send(res, 200, { ok: true });
    }
  }
  if (method === "GET" && (m = path.match(/^\/api\/piezas\/([a-z0-9-]+)\/([\w-]+)\/zip$/))) {
    const zip = carouselZip(m[1], m[2]);
    if (!zip) return send(res, 404, { error: "Carrusel no encontrado" });
    res.writeHead(200, { "Content-Type": "application/zip", "Content-Length": zip.data.length, "Content-Disposition": `attachment; filename="${zip.filename}"`, "Cache-Control": "no-store" });
    return void res.end(zip.data);
  }
  if (method === "GET" && (m = path.match(/^\/api\/piezas\/([a-z0-9-]+)$/))) return send(res, 200, listPieces(brandOrThrow(m[1]).slug));
  // Tareas automáticas.
  if (method === "GET" && path === "/api/tareas") {
    const now = new Date();
    return send(
      res,
      200,
      (await store.listTasks()).map((t) => ({ ...t, horario: describeSchedule(t), proxima: t.enabled ? (nextOccurrence(t, now)?.toISOString() ?? null) : null })),
    );
  }
  if (method === "POST" && path === "/api/tareas") return send(res, 200, await store.createTask(taskInput(await body(req))));
  if ((m = path.match(/^\/api\/tareas\/([\w-]+)(\/ejecutar)?$/))) {
    const task = await store.getTask(m[1]);
    if (!task) return send(res, 404, { error: "Tarea no encontrada" });
    if (method === "POST" && m[2]) {
      const r = await startTask(store, task);
      launch(r.runId);
      return send(res, 200, r);
    }
    if (method === "PUT" && !m[2]) {
      const b = await body(req);
      // Solo activar o pausar, o la tarea completa.
      if (Object.keys(b).length === 1 && typeof b.enabled === "boolean") await store.updateTask(task.id, { enabled: b.enabled, ...(b.enabled ? { last_run_at: new Date().toISOString() } : {}) });
      // Al cambiar el horario no se lanza en el acto por una cita que ya pasó.
      else await store.updateTask(task.id, { ...taskInput({ ...task, ...b }), last_run_at: new Date().toISOString() });
      return send(res, 200, await store.getTask(task.id));
    }
    if (method === "DELETE" && !m[2]) {
      await store.deleteTask(task.id);
      return send(res, 200, { ok: true });
    }
  }
  // Seguimiento: encargos recientes, resumen del periodo y eventos paso a paso.
  if (method === "GET" && path === "/api/seguimiento") {
    const days = Math.min(Math.max(Number(url.searchParams.get("dias")) || 30, 1), 365);
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    return send(res, 200, { dias: days, resumen: await store.traceStats(since), encargos: await store.listRuns(100) });
  }
  if (method === "GET" && (m = path.match(/^\/api\/runs\/([\w-]+)\/eventos$/))) {
    const run = await store.getRun(m[1]);
    if (!run) return send(res, 404, { error: "Ejecución no encontrada" });
    const thread = await store.getThread(run.thread_id);
    const { state: _state, ...info } = run;
    return send(res, 200, { encargo: { ...info, title: thread?.title ?? "" }, eventos: await store.listRunEvents(run.id) });
  }
  if (method === "GET" && path === "/api/profiles") return send(res, 200, await store.listProfiles());
  if (method === "POST" && path === "/api/profiles") {
    const b = await body(req);
    const u = parseUser(b.username);
    await refreshProfile(store, u);
    if (b.track) await store.setTracked(u, true);
    return send(res, 200, { ok: true });
  }
  if (method === "POST" && (m = path.match(/^\/api\/profiles\/([\w.]+)\/(refresh|track)$/))) {
    const u = parseUser(m[1]);
    if (m[2] === "refresh") await refreshProfile(store, u);
    else await store.setTracked(u, (await body(req)).tracked === true);
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: "No encontrado" });
}

const server = createServer((req, res) => {
  route(req, res).catch((e) => send(res, 400, { error: e instanceof Error ? e.message : "Error" }));
});

server.listen(PORT, "127.0.0.1", async () => {
  console.log(`Agentes de Elevatec en http://localhost:${PORT}`);
  if (!process.env.DEEPSEEK_API_KEY) console.log("Aviso: falta DEEPSEEK_API_KEY; los agentes no podrán responder.");
  if (isDemoMode())
    console.log("Instagram en modo demo (cuentas de ejemplo) hasta que guardes META_IG_ACCESS_TOKEN y META_IG_USER_ID.");
  else {
    const purged = await purgeDemoData(store);
    if (purged) console.log(`Token de Meta encontrado: borrados ${purged} perfiles de ejemplo del modo demo.`);
  }
  // Retoma los encargos que quedaron a medias si se cerró el programa.
  for (const run of await store.runningRuns()) launch(run.id);
  const seeded = await store.seedTasks(DEFAULT_TASKS);
  if (seeded) console.log(`Creadas ${seeded} tareas automáticas de ejemplo (pestaña Equipo).`);
  void runDueTasks();
  setInterval(() => void runDueTasks(), 60_000);
  void refreshTracked();
  setInterval(() => void refreshTracked(), 3_600_000);
});
