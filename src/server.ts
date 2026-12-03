import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { pipeline } from "node:stream";
import { ACCESS_PAGE, accessToken, Attempts, blockedRequest, hasAccess, isLoopback, localHosts, networkAddresses } from "./guard.ts";
import { join } from "node:path";
import { AGENT_ROSTER, RULE_TARGETS } from "./agents.ts";
import { loadBrands, ROOT, type Brand } from "./config.ts";
import { deleteDoc, importWebsite, loadKnowledge, saveDoc } from "./knowledge.ts";
import { backupDue, backupInfo, makeBackup } from "./backup.ts";
import { DEFAULT_MODEL } from "./deepseek.ts";
import { buildDraft, checkSpec, cleanDatos, cleanSpec, draftDetail, draftSummary, EDITABLE, isClean, reviewDraft, type Draft } from "./drafts.ts";
import { proposeRule, rulesFor } from "./learning.ts";
import { modelChat, modelCost } from "./models.ts";
import { carouselZip, listPieces, pieceFile, pieceThumb, slideHtml, type CarouselSpec } from "./pieces.ts";
import { runTool } from "./reels.ts";
import { checkPieceState, organize, preview, previewClip, rewritePart } from "./studio.ts";
import { periodStart, profileCard, runBoard } from "./panels.ts";
import { loadUserEnv } from "./env.ts";
import { availableEngines } from "./geo.ts";
import { availableModels } from "./models.ts";
import { normalizeUsername, slotGrid } from "./instagram-analysis.ts";
import { DEMO_OWN_ACCOUNT, DEMO_PREFIX, DEMO_USERNAMES, isDemoMode } from "./instagram-demo.ts";
import { purgeDemoData, refreshProfile } from "./instagram.ts";
import { runToEnd, startTask, startTurn } from "./runner.ts";
import { DEFAULT_TASKS, describeSchedule, isDue, nextOccurrence, TZ, validateTask, type TaskInput } from "./schedule.ts";
import { SqliteStore, type PieceMeta } from "./store.ts";

/**
 * Web local de los agentes: http://localhost:4321 (solo accesible desde este PC).
 * Los encargos corren en segundo plano en este proceso y la página sondea su estado.
 */

loadUserEnv();
const PORT = Number(process.env.PORT) || 4321;
/**
 * Modo red local (para probar en el móvil): con AGENTES_CODIGO, el servidor también atiende a las
 * otras direcciones de este PC (wifi, Tailscale…), y desde fuera del PC hay que escribir ese código.
 * Sin la variable, solo responde dentro del propio PC, como siempre.
 */
const ACCESS_CODE = (process.env.AGENTES_CODIGO ?? "").trim();
if (ACCESS_CODE && ACCESS_CODE.length < 6) throw new Error("AGENTES_CODIGO tiene que tener al menos 6 caracteres");
const HOSTS = ACCESS_CODE ? new Set([...localHosts(PORT), ...networkAddresses().map((a) => `${a}:${PORT}`)]) : localHosts(PORT);
const attempts = new Attempts();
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

/** Copia de seguridad diaria: se mira al arrancar y cada hora (si el PC estaba apagado, se hace al encenderlo). */
async function dailyBackup() {
  if (!backupDue()) return;
  try {
    const s = await makeBackup(store.db);
    console.log(`[copias] ${s.base} y ${s.archivos_copiados} archivos nuevos`);
  } catch (e) {
    console.error("[copias]", e instanceof Error ? e.message : e);
  }
}

/** Comprueba los datos de un guion guardado y apunta el coste en su encargo. */
async function checkDraft(d: Draft): Promise<Draft> {
  const t0 = Date.now();
  const { review, cost } = await reviewDraft({
    kind: d.kind,
    spec: d.spec,
    datos: d.datos,
    evidence: d.evidence,
    version: d.version,
    brand: brandOrThrow(d.brand),
    today: new Date().toLocaleDateString("sv-SE", { timeZone: TZ }),
    rules: rulesFor(await store.listRules(), ["lupa", "musa"]),
    model: DEFAULT_MODEL,
    chat: modelChat,
  });
  await store.saveDraftReview(d.id, review);
  if (d.run_id) await store.addRunCost(d.run_id, cost, { agent: "lupa", name: "comprobar_guion", detail: `${d.title}: ${review.problemas.length} avisos`, ok: review.lupa === "hecho", ms: Date.now() - t0 });
  return (await store.getDraft(d.id))!;
}

/** Perfiles de Instagram con su histórico y sus horas, para los gráficos. */
async function profileCards() {
  const own = new Set([...loadBrands().map((b) => b.instagram), DEMO_OWN_ACCOUNT].filter(Boolean));
  const out = [];
  for (const p of await store.listProfiles()) {
    out.push(profileCard(p, await store.snapshots(p.username, 60), slotGrid(await store.postTimes(p.username, 60)), { own: own.has(p.username), demo: p.username.startsWith(DEMO_PREFIX) }));
  }
  return out;
}

/** Piezas montadas de una marca con su estado, su guion y su grupo de versiones. */
async function library(brand: string) {
  return organize(listPieces(brand), await store.listPieceMeta(brand), await store.listDrafts({ brand }));
}

/** Lo que enseña el inicio: qué espera a la persona, qué está en marcha y qué viene después. */
async function today(brand: string) {
  const now = new Date();
  const drafts = (await store.listDrafts({ brand })).filter((d) => EDITABLE.includes(d.status) || d.status === "montando").map(draftSummary);
  const running = [];
  for (const r of await store.runningRuns()) {
    const t = await store.getThread(r.thread_id);
    if (t) running.push({ conversacion: t.id, titulo: t.title, actividad: r.activity, desde: r.created_at });
  }
  const tasks = (await store.listTasks())
    .flatMap((t) => {
      const next = t.enabled ? nextOccurrence(t, now) : null;
      return next ? [{ id: t.id, nombre: t.name, proxima: next.toISOString(), conversacion: t.last_thread_id }] : [];
    })
    .sort((a, b) => a.proxima.localeCompare(b.proxima))
    .slice(0, 4);
  const pieces = await library(brand);
  const week = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const runs = (await store.listRuns(60)).filter((r) => r.created_at >= week);
  const backup = await backupInfo();
  const avisos: { tipo: string; texto: string; vista: string }[] = [];
  if (!process.env.DEEPSEEK_API_KEY) avisos.push({ tipo: "mal", texto: "Falta la clave de DeepSeek: los agentes no pueden trabajar.", vista: "chat" });
  if (backup.error) avisos.push({ tipo: "mal", texto: `La última copia de seguridad falló: ${backup.error.mensaje}`, vista: "team" });
  else if (!backup.ultima || now.getTime() - Date.parse(backup.ultima.fecha) > 3 * 86_400_000) avisos.push({ tipo: "ojo", texto: "Hace más de tres días que no hay copia de seguridad.", vista: "team" });
  if (isDemoMode()) avisos.push({ tipo: "info", texto: "Instagram usa cuentas de ejemplo hasta que se configure el acceso de Meta.", vista: "instagram" });
  const failed = runs.filter((r) => r.status === "failed").length;
  if (failed) avisos.push({ tipo: "ojo", texto: failed === 1 ? "Un encargo de esta semana no terminó." : `${failed} encargos de esta semana no terminaron.`, vista: "trace" });
  return {
    guiones: drafts,
    en_marcha: running,
    tareas: tasks,
    // Solo la versión más reciente de cada pieza.
    listas: pieces.filter((p) => p.estado === "lista").filter((p, i, all) => all.findIndex((x) => x.grupo === p.grupo) === i).slice(0, 6),
    // Cuántas hay en total (una por grupo de versiones, como en Piezas › Listas).
    listas_total: new Set(pieces.filter((p) => p.estado === "lista").map((p) => p.grupo)).size,
    semana: {
      encargos: runs.length,
      montadas: pieces.filter((p) => p.creada >= week).length,
      publicadas: pieces.filter((p) => p.estado === "publicada" && (p.publicada ?? "") >= week.slice(0, 10)).length,
      coste_usd: runs.reduce((n, r) => n + r.cost_usd, 0),
    },
    copia: backup.ultima?.fecha ?? null,
    avisos,
  };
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

/** Error que se devuelve con su código (los demás son 500). */
class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  // Se junta en bytes: si una «ñ» llega partida entre dos trozos, no se rompe.
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 100_000) throw new HttpError(413, "Petición demasiado grande");
    chunks.push(chunk as Buffer);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
  } catch {
    throw new HttpError(400, "La petición no es un JSON válido");
  }
}


function send(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(data));
}

/** Envía un archivo, entero o por trozos (Range): así se puede avanzar y retroceder en los vídeos. */
function sendFile(req: IncomingMessage, res: ServerResponse, file: string, type: string): void {
  const size = statSync(file).size;
  const base = { "Content-Type": type, "Accept-Ranges": "bytes", "Cache-Control": "no-cache" };
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ""));
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      res.writeHead(416, { "Content-Range": `bytes */${size}` });
      return void res.end();
    }
    res.writeHead(206, { ...base, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1 });
    // pipeline cierra el archivo si el navegador corta (pasa mucho al moverse por un vídeo).
    return void pipeline(createReadStream(file, { start, end }), res, () => {});
  }
  res.writeHead(200, { ...base, "Content-Length": size });
  pipeline(createReadStream(file), res, () => {});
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
  const blocked = blockedRequest({ host: req.headers.host, origin: req.headers.origin, method, contentType: req.headers["content-type"], hasBody: Number(req.headers["content-length"] ?? 0) > 0 || !!req.headers["transfer-encoding"] }, PORT, HOSTS);
  if (blocked) return send(res, 403, { error: blocked });
  // Desde otro aparato de la red, primero el código de acceso.
  const remote = req.socket.remoteAddress ?? "";
  if (ACCESS_CODE && !isLoopback(remote) && !hasAccess(req.headers.cookie, ACCESS_CODE)) {
    if (method === "POST" && path === "/acceso") {
      if (attempts.locked(remote)) return send(res, 429, { error: "Demasiados intentos. Espera 10 minutos." });
      const given = String((await body(req)).codigo ?? "").trim().toUpperCase();
      if (given !== ACCESS_CODE.toUpperCase()) {
        attempts.fail(remote);
        return send(res, 401, { error: "Código incorrecto" });
      }
      attempts.ok(remote);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Set-Cookie": `acceso=${accessToken(ACCESS_CODE)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200` });
      return void res.end('{"ok":true}');
    }
    if (path.startsWith("/api/") || method !== "GET") return send(res, 401, { error: "Falta el código de acceso" });
    res.writeHead(401, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return void res.end(ACCESS_PAGE);
  }

  if (method === "GET" && (path === "/" || path === "/index.html")) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(readFileSync(join(ROOT, "public", "index.html")));
  }
  // Estilos y código de la página (nombres simples: no se puede salir de la carpeta).
  if (method === "GET" && (m = path.match(/^\/(app\.css|js\/[a-z0-9-]+\.js)$/))) {
    const file = join(ROOT, "public", m[1]);
    if (!existsSync(file)) return send(res, 404, { error: "No encontrado" });
    res.writeHead(200, { "Content-Type": m[1].endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8", "Cache-Control": "no-cache" });
    return res.end(readFileSync(file));
  }
  // Miniaturas de las imágenes de las piezas, para las listas (pesan mucho menos).
  if (method === "GET" && (m = path.match(/^\/piezas\/([a-z0-9-]+)\/([\w-]+)\/mini\/([\w-]+\.png)$/))) {
    const thumb = await pieceThumb(m[1], m[2], m[3], runTool);
    if (thumb) return sendFile(req, res, thumb, "image/jpeg");
    const file = pieceFile(m[1], m[2], m[3]);
    return file ? sendFile(req, res, file, "image/png") : send(res, 404, { error: "No encontrado" });
  }
  // Archivos de las piezas creadas por los agentes (PNG, HTML, caption, vídeo).
  if (method === "GET" && (m = path.match(/^\/piezas\/([a-z0-9-]+)\/([\w-]+)\/([\w.-]+)$/))) {
    const file = pieceFile(m[1], m[2], m[3]);
    if (!file) return send(res, 404, { error: "No encontrado" });
    const types: Record<string, string> = { png: "image/png", html: "text/html; charset=utf-8", txt: "text/plain; charset=utf-8", json: "application/json; charset=utf-8", mp4: "video/mp4" };
    const type = types[file.split(".").pop()!] ?? "application/octet-stream";
    return sendFile(req, res, file, type);
  }
  // Clips de fondo de los reels, para la vista previa.
  if (method === "GET" && (m = path.match(/^\/clips\/([a-z0-9-]+)\.mp4$/))) {
    const file = previewClip(m[1]);
    return file ? sendFile(req, res, file, "video/mp4") : send(res, 404, { error: "No encontrado" });
  }
  if (!path.startsWith("/api/")) return send(res, 404, { error: "No encontrado" });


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
  if (method === "GET" && (m = path.match(/^\/api\/piezas\/([a-z0-9-]+)$/))) return send(res, 200, await library(brandOrThrow(m[1]).slug));
  if ((m = path.match(/^\/api\/piezas\/([a-z0-9-]+)\/([\w-]+)\/(estado|version)$/))) {
    const brand = brandOrThrow(m[1]);
    const file = pieceFile(brand.slug, m[2], "pieza.json");
    if (!file) return send(res, 404, { error: "No encuentro esa pieza" });
    const b = await body(req);
    if (method === "PUT" && m[3] === "estado") {
      const status = String(b.estado) as PieceMeta["status"];
      const published = status === "publicada";
      const meta: PieceMeta = { piece_id: m[2], status, published_on: published && b.fecha ? String(b.fecha) : null, link: published && b.enlace ? String(b.enlace).trim() : null };
      const error = checkPieceState(meta);
      if (error) return send(res, 400, { error });
      await store.setPieceMeta(brand.slug, meta);
      return send(res, 200, { ok: true });
    }
    // Otra versión: un guion nuevo con los mismos textos, datos y fuentes. La pieza no se toca.
    if (method === "POST" && m[3] === "version") {
      const piece = JSON.parse(readFileSync(file, "utf8")) as { tipo: Draft["kind"]; titulo: string; caption: string; spec: Record<string, unknown> };
      const from = (await store.listDrafts({ brand: brand.slug })).find((x) => x.piece_id === m![2]);
      const spec = cleanSpec(piece.tipo, { ...piece.spec, titulo: piece.spec.titulo ?? piece.titulo, caption: piece.spec.caption ?? piece.caption });
      const draft = await store.createDraft({ title: spec.titulo, spec, datos: from?.datos ?? [], evidence: from?.evidence ?? [], updated_by: "usuario", brand: brand.slug, kind: piece.tipo, thread_id: from?.thread_id ?? null, run_id: from?.run_id ?? null, origin: m[2] });
      return send(res, 200, { id: draft.id });
    }
    return send(res, 404, { error: "No encontrado" });
  }
  if (method === "GET" && (m = path.match(/^\/api\/hoy\/([a-z0-9-]+)$/))) return send(res, 200, await today(brandOrThrow(m[1]).slug));
  if (method === "POST" && path === "/api/reglas/proponer") {
    const b = await body(req);
    if (!String(b.motivo ?? "").trim()) return send(res, 400, { error: "Falta el motivo" });
    const d = await store.getDraft(String(b.guion ?? ""));
    if (!d) return send(res, 404, { error: "No encuentro ese guion" });
    const r = await proposeRule(modelChat, { model: DEFAULT_MODEL, reason: String(b.motivo), note: String(b.nota ?? ""), piece: d.title, kind: d.kind, rules: await store.listRules() });
    if (d.run_id) await store.addRunCost(d.run_id, modelCost(r.model, r.usage), { agent: "atlas", name: "proponer_regla", detail: String(b.motivo), ok: true, ms: 0 });
    return send(res, 200, { propuesta: r.proposal ? { agente: r.proposal.agent, regla: r.proposal.rule } : null });
  }
  // Guiones por aprobar.
  if (method === "GET" && (m = path.match(/^\/api\/borradores\/([a-z0-9-]+)$/))) {
    const all = await store.listDrafts({ brand: brandOrThrow(m[1]).slug });
    // ?estado=descartado da los descartados (para recuperarlos desde el Archivo).
    const discarded = url.searchParams.get("estado") === "descartado";
    return send(res, 200, all.filter((d) => (discarded ? d.status === "descartado" : EDITABLE.includes(d.status) || d.status === "montando")).map(draftSummary));
  }
  if ((m = path.match(/^\/api\/borrador\/([\w-]+)(?:\/(aprobar|descartar|restaurar|comprobar|vista|previa|rehacer|versiones)(?:\/(\d+))?)?$/))) {
    const d = await store.getDraft(m[1]);
    if (!d) return send(res, 404, { error: "No encuentro ese guion" });
    const action = m[2];
    const changed = () => send(res, 409, { error: "El guion ha cambiado mientras lo mirabas (otra ventana o Musa). Vuelve a abrirlo." });
    if (method === "GET" && !action) return send(res, 200, draftDetail(d));
    // Vista previa de una slide, aislada: sin acceso a la página ni a la API.
    if (method === "GET" && action === "vista" && m[3]) {
      const n = Number(m[3]);
      if (d.kind !== "carrusel" || !d.spec.slides?.[n]) return send(res, 404, { error: "No encontrado" });
      const css = readFileSync(join(ROOT, "assets", "carrusel.css"), "utf8");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "sandbox allow-scripts" });
      return void res.end(slideHtml(d.spec as CarouselSpec, n, brandOrThrow(d.brand), css));
    }
    if (method === "PUT" && !action) {
      const b = await body(req);
      const spec = cleanSpec(d.kind, (b.spec ?? {}) as Record<string, unknown>);
      const { errors } = checkSpec(d.kind, spec);
      if (errors.length) return send(res, 400, { error: errors.join(". ") });
      const datos = b.datos === undefined ? d.datos : cleanDatos(b.datos);
      // Al volver a una versión anterior, vuelven también sus fuentes (Musa pudo quitarlas después).
      const from = Number(b.desde_version);
      const old = Number.isInteger(from) && from > 0 ? await store.draftVersionEvidence(d.id, from) : null;
      const evidence = old ? [...old, ...d.evidence.filter((e) => !old.some((o) => o.id === e.id))] : undefined;
      const saved = await store.editDraft(d.id, Number(b.version), { title: spec.titulo, spec, datos, evidence, updated_by: "usuario" });
      return saved ? send(res, 200, draftDetail(await checkDraft(saved))) : changed();
    }
    if (method === "GET" && action === "versiones") return send(res, 200, (await store.listDraftVersions(d.id)).map((v) => ({ version: v.version, spec: v.spec, datos: v.datos, editado_por: v.updated_by, fecha: v.created_at, avisos: v.review?.version === v.version ? v.review.problemas.length : null })));
    // Vista previa de lo que se está editando, sin guardarlo.
    if (method === "POST" && action === "previa") {
      const b = await body(req);
      return send(res, 200, preview(d.kind, (b.spec ?? d.spec) as Record<string, unknown>, brandOrThrow(d.brand)));
    }
    if (method === "POST" && action === "rehacer") {
      if (!EDITABLE.includes(d.status)) return changed();
      const b = await body(req);
      const t0 = Date.now();
      const index = Number(b.indice);
      const done = async (cost: number, ok: boolean) => {
        if (d.run_id) await store.addRunCost(d.run_id, cost, { agent: "musa", name: "rehacer_parte", detail: `${d.title}: ${d.kind === "reel" ? "escena" : "slide"} ${index + 1}`, ok, ms: Date.now() - t0 });
      };
      try {
        const { part, cost } = await rewritePart(modelChat, {
          kind: d.kind, spec: cleanSpec(d.kind, (b.spec ?? d.spec) as Record<string, unknown>), index, instruction: String(b.instruccion ?? "").slice(0, 600),
          datos: d.datos, brand: brandOrThrow(d.brand), rules: rulesFor(await store.listRules(), ["musa"]), model: DEFAULT_MODEL,
        });
        await done(cost, true);
        return send(res, 200, { parte: part });
      } catch (e) {
        await done((e as { cost?: number }).cost ?? 0, false);
        throw e;
      }
    }
    if (method === "POST" && action === "comprobar") return EDITABLE.includes(d.status) ? send(res, 200, draftDetail(await checkDraft(d))) : changed();
    if (method === "POST" && action) {
      const b = await body(req);
      const version = Number(b.version);
      if (action === "descartar") return (await store.moveDraft(d.id, version, EDITABLE, "descartado")) ? send(res, 200, { ok: true }) : changed();
      if (action === "restaurar") return (await store.moveDraft(d.id, version, ["descartado"], "pendiente")) ? send(res, 200, { ok: true }) : changed();
      if (action === "aprobar") {
        if (version !== d.version) return changed();
        // Con avisos o sin comprobar, quien aprueba tiene que decir que lo ha revisado.
        if (!isClean(d) && b.confirmar !== true) return send(res, 409, { error: "Este guion tiene avisos o no se ha podido comprobar del todo", necesita_confirmar: true });
        const brand = brandOrThrow(d.brand);
        if (!(await store.moveDraft(d.id, version, EDITABLE, "montando"))) return changed();
        buildDraft(store, d, brand).catch((e) => console.error(`[piezas] ${d.id}:`, e instanceof Error ? e.message : e));
        return send(res, 202, draftSummary((await store.getDraft(d.id))!));
      }
    }
    return send(res, 404, { error: "No encontrado" });
  }
  // Copias de seguridad.
  if (path === "/api/copias") {
    if (method === "GET") return send(res, 200, await backupInfo());
    if (method === "POST") {
      await makeBackup(store.db);
      return send(res, 200, await backupInfo());
    }
  }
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
    const since = periodStart(days);
    const runs = await store.listRuns(1000, since);
    return send(res, 200, { dias: days, resumen: await store.traceStats(since), panel: runBoard(runs, days), encargos: runs.slice(0, 200), total: runs.length });
  }
  if (method === "GET" && (m = path.match(/^\/api\/runs\/([\w-]+)\/eventos$/))) {
    const run = await store.getRun(m[1]);
    if (!run) return send(res, 404, { error: "Ejecución no encontrada" });
    const thread = await store.getThread(run.thread_id);
    const { state: _state, ...info } = run;
    return send(res, 200, { encargo: { ...info, title: thread?.title ?? "" }, eventos: await store.listRunEvents(run.id) });
  }
  if (method === "GET" && path === "/api/profiles") return send(res, 200, await profileCards());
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
  route(req, res).catch((e) => {
    // Si ya se estaba enviando una respuesta (un vídeo, por ejemplo), solo se corta.
    if (res.headersSent) return void res.destroy();
    send(res, e instanceof HttpError ? e.status : 400, { error: e instanceof Error ? e.message : "Error" });
  });
});

server.listen(PORT, ACCESS_CODE ? "0.0.0.0" : "127.0.0.1", async () => {
  console.log(`Agentes de Elevatec en http://localhost:${PORT}`);
  if (ACCESS_CODE) console.log(`Modo red local, con código de acceso: ${networkAddresses().map((a) => `http://${a}:${PORT}`).join(" · ")}`);
  if (!process.env.DEEPSEEK_API_KEY) console.log("Aviso: falta DEEPSEEK_API_KEY; los agentes no podrán responder.");
  if (isDemoMode())
    console.log("Instagram en modo demo (cuentas de ejemplo) hasta que guardes META_IG_ACCESS_TOKEN y META_IG_USER_ID.");
  else {
    const purged = await purgeDemoData(store);
    if (purged) console.log(`Token de Meta encontrado: borrados ${purged} perfiles de ejemplo del modo demo.`);
  }
  const stopped = await store.recoverDrafts();
  if (stopped) console.log(`${stopped} guiones se quedaron a medio montar: hay que volver a aprobarlos.`);
  // Retoma los encargos que quedaron a medias si se cerró el programa.
  for (const run of await store.runningRuns()) launch(run.id);
  const seeded = await store.seedTasks(DEFAULT_TASKS);
  if (seeded) console.log(`Creadas ${seeded} tareas automáticas de ejemplo (pestaña Equipo).`);
  void runDueTasks();
  setInterval(() => void runDueTasks(), 60_000);
  void refreshTracked();
  setInterval(() => void refreshTracked(), 3_600_000);
  setTimeout(() => void dailyBackup(), 60_000);
  setInterval(() => void dailyBackup(), 3_600_000);
});
