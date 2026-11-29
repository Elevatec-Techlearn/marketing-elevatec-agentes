import { brandBySlug, loadSources } from "./config.ts";
import { loadKnowledge } from "./knowledge.ts";
import { DEFAULT_MODEL, type ChatFn } from "./deepseek.ts";
import { suggestReplies } from "./suggest.ts";
import { availableModels, modelChat, modelCost } from "./models.ts";
import { initialState, MAX_STEPS, stepRun, type Handoff, type RunContext, type RunState } from "./engine.ts";
import type { RunStatus, Store } from "./store.ts";
import { TZ, type Task } from "./schedule.ts";

/**
 * Ejecución de encargos: guarda el mensaje, crea la ejecución de Atlas y la avanza paso a paso.
 * Lo usan la web local y la línea de comandos (y, en el panel, cada petición hará un stepOnce).
 */

const HISTORY = 12;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isTransient = (msg: string) => /no responde|Límite|timeout|aborted|fetch failed|network|ECONNRESET/i.test(msg);

export async function startTurn(
  store: Store,
  input: { threadId?: string | null; brand?: string | null; text: string; model?: string | null; title?: string },
): Promise<{ threadId: string; runId: string }> {
  const text = input.text.trim();
  if (!text) throw new Error("El encargo está vacío");
  if (text.length > 6000) throw new Error("El encargo es demasiado largo (máximo 6.000 caracteres)");

  if (input.model && !availableModels().some((m) => m.id === input.model))
    throw new Error(`El modelo ${input.model} no está disponible (falta su clave)`);
  let threadId = input.threadId ?? null;
  if (threadId) {
    if (!(await store.getThread(threadId))) throw new Error("Conversación no encontrada");
    if ((await store.runningRuns(threadId)).length) throw new Error("Atlas sigue trabajando en el encargo anterior de esta conversación");
  } else {
    threadId = (await store.createThread({ title: (input.title ?? text).slice(0, 80), brand: brandBySlug(input.brand).slug })).id;
  }
  await store.addMessages([{ thread_id: threadId, role: "user", agent: "atlas", content: text }]);
  const run = await store.createRun(threadId, initialState(await store.history(threadId, HISTORY), input.model ?? undefined), "Atlas lee tu encargo");
  await store.touchThread(threadId);
  return { threadId, runId: run.id };
}

export type StepReport = {
  status: RunStatus;
  activity: string | null;
  error?: string;
  handoffs: Handoff[];
  reply?: string;
};

/** Avanza la ejecución una llamada al modelo y guarda lo que haya salido. */
export type StepOptions = {
  /** Lupa revisa la respuesta final antes de entregarla (por defecto sí). */
  review?: boolean;
  /** Al terminar, propone 2-3 respuestas para seguir (por defecto sí). */
  suggest?: boolean;
};

export async function stepOnce(store: Store, runId: string, chat: ChatFn = modelChat, opts: StepOptions = {}): Promise<StepReport> {
  const run = await store.getRun(runId);
  if (!run) throw new Error("Ejecución no encontrada");
  if (run.status !== "running") return { status: run.status, activity: null, error: run.error ?? undefined, handoffs: [] };

  /** Guiones guardados en este encargo: se enseñan con un botón para revisarlos. */
  const savedDrafts = async (state: RunState): Promise<{ id: string; tipo: string; titulo: string }[]> => {
    const all = await Promise.all(Object.keys(state.saves ?? {}).map((id) => store.getDraft(id)));
    return all.flatMap((d) => (d ? [{ id: d.id, tipo: d.kind, titulo: d.title }] : []));
  };
  const fail = async (message: string): Promise<StepReport> => {
    const drafts = await savedDrafts(run.state as RunState);
    await store.updateRun(run.id, { status: "failed", error: message, completed_at: new Date().toISOString() });
    await store.addMessages([
      { thread_id: run.thread_id, run_id: run.id, role: "assistant", agent: "atlas", content: `No he podido terminar el encargo: ${message}${drafts.length ? ". El guion que ya estaba guardado sigue disponible para revisarlo." : ""}`, meta: { error: true, ...(drafts.length ? { drafts } : {}) } },
    ]);
    return { status: "failed", activity: null, error: message, handoffs: [] };
  };
  if (run.steps >= MAX_STEPS) return fail("se ha alargado demasiado; prueba a dividirlo en encargos más pequeños");

  const thread = await store.getThread(run.thread_id);
  const brand = brandBySlug(thread?.brand);
  const ctx: RunContext = {
    store,
    brand,
    knowledge: loadKnowledge(brand.slug),
    today: new Date().toLocaleDateString("sv-SE", { timeZone: TZ }),
    chat,
    sources: loadSources(),
    extraCost: 0,
    learned: { rules: await store.listRules(), examples: await store.listExamples() },
    review: opts.review ?? true,
    runId: run.id,
    threadId: run.thread_id,
  };
  const state = run.state as RunState;

  let out: Awaited<ReturnType<typeof stepRun>>;
  try {
    out = await stepRun(state, ctx, chat);
  } catch (e) {
    const message = e instanceof Error ? e.message : "error";
    const errors = (state.errors ?? 0) + 1;
    await store.addRunEvents(run.id, run.steps, [
      { agent: state.stack.at(-1)?.agent ?? "atlas", kind: "error", name: null, detail: message, ok: false, ms: null, input_tokens: null, output_tokens: null, cost_usd: null },
    ]);
    if (isTransient(message) && errors < 3) {
      await store.updateRun(run.id, { state: { ...state, errors }, activity: "Reintentando…" });
      return { status: "running", activity: "Reintentando…", handoffs: [] };
    }
    return fail(message);
  }

  await store.addRunEvents(
    run.id,
    run.steps,
    out.trace.map((e) => ({
      agent: e.agent,
      kind: e.kind,
      name: e.name ?? null,
      detail: e.detail ?? null,
      ok: e.ok ?? null,
      ms: e.ms ?? null,
      input_tokens: e.input_tokens ?? null,
      output_tokens: e.output_tokens ?? null,
      cost_usd: e.cost_usd ?? null,
    })),
  );
  // Sugerencias de respuesta para seguir la conversación (si fallan, no hay y ya está).
  let suggestions: string[] = [];
  let suggestCost = 0;
  if (out.done && opts.suggest !== false && out.reply) {
    try {
      const request = [...(await store.listMessages(run.thread_id))].reverse().find((m) => m.role === "user")?.content ?? "";
      const model = process.env.DEEPSEEK_API_KEY ? DEFAULT_MODEL : (state.model ?? DEFAULT_MODEL);
      const sug = await suggestReplies(chat, { model, request, reply: out.reply });
      suggestions = sug.replies;
      suggestCost = modelCost(sug.model, sug.usage);
    } catch {
      // sin sugerencias
    }
  }
  const drafts = out.done ? await savedDrafts(out.state) : [];
  const finalMeta = { ...(drafts.length ? { drafts } : {}), ...(out.review ? { review: out.review } : {}), ...(suggestions.length ? { suggestions } : {}) };
  await store.addMessages([
    ...out.handoffs.map((h) => ({
      thread_id: run.thread_id,
      run_id: run.id,
      role: "handoff" as const,
      agent: h.agent,
      content: h.content,
      meta: { task: h.task, tools: h.tools },
    })),
    ...(out.done
      ? [{ thread_id: run.thread_id, run_id: run.id, role: "assistant" as const, agent: "atlas", content: out.reply ?? "", ...(Object.keys(finalMeta).length ? { meta: finalMeta } : {}) }]
      : []),
  ]);
  const finished = new Date().toISOString();
  await store.updateRun(run.id, {
    state: out.state,
    activity: out.activity,
    steps: run.steps + 1,
    input_tokens: run.input_tokens + (out.usage.prompt_tokens ?? 0),
    output_tokens: run.output_tokens + (out.usage.completion_tokens ?? 0),
    cost_usd: run.cost_usd + out.cost + suggestCost,
    model: out.model,
    ...(out.done ? { status: "done" as const, completed_at: finished } : {}),
  });
  if (out.done) await store.touchThread(run.thread_id);
  return { status: out.done ? "done" : "running", activity: out.activity, handoffs: out.handoffs, reply: out.reply };
}

/** Lanza una tarea automática: conversación nueva con el nombre de la tarea y la fecha. */
export async function startTask(store: Store, task: Task, now = new Date()): Promise<{ threadId: string; runId: string }> {
  const day = now.toLocaleDateString("es-ES", { timeZone: TZ, day: "2-digit", month: "2-digit" });
  const r = await startTurn(store, { brand: task.brand || null, text: task.prompt, title: `⏱ ${task.name} · ${day}` });
  await store.updateTask(task.id, { last_run_at: now.toISOString(), last_thread_id: r.threadId });
  return r;
}

/** Encadena pasos hasta que la ejecución termina. */
export async function runToEnd(
  store: Store,
  runId: string,
  opts: StepOptions & { chat?: ChatFn; onStep?: (r: StepReport) => void } = {},
): Promise<StepReport> {
  for (;;) {
    const r = await stepOnce(store, runId, opts.chat, opts);
    opts.onStep?.(r);
    if (r.status !== "running") return r;
    if (r.activity === "Reintentando…") await sleep(3000);
  }
}
