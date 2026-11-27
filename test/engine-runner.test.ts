import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { brandBySlug } from "../src/config.ts";
import { deepseekCost, isPeak, type ChatFn, type DsResult } from "../src/deepseek.ts";
import { initialState, MAX_ROUNDS, stepRun, type RunContext } from "../src/engine.ts";
import { runToEnd, startTurn } from "../src/runner.ts";
import { SqliteStore } from "../src/store.ts";

const usage = { prompt_tokens: 1000, completion_tokens: 100 };

/** Modelo simulado: devuelve las respuestas en orden y guarda lo que recibió. */
function fakeChat(replies: (DsResult["message"] | Error)[]) {
  const calls: Parameters<ChatFn>[0][] = [];
  const chat: ChatFn = async (req) => {
    calls.push(req);
    const next = replies.shift();
    if (!next) throw new Error("sin más respuestas");
    if (next instanceof Error) throw next;
    return { message: next, usage, model: "deepseek-flash", finishReason: "stop" };
  };
  return { chat, calls };
}
const delegate = (id: string, agente: string, encargo: string): DsResult["message"] => ({
  role: "assistant",
  content: null,
  tool_calls: [{ id, type: "function", function: { name: "pedir_a_agente", arguments: JSON.stringify({ agente, encargo }) } }],
});
const say = (content: string): DsResult["message"] => ({ role: "assistant", content });

function ctxWith(chat: ChatFn): RunContext {
  return { store: new SqliteStore(":memory:"), brand: brandBySlug("elevatec"), today: "2026-11-26", chat, sources: [], extraCost: 0 };
}

describe("motor de agentes", () => {
  it("Atlas delega en Radar y Musa en orden, recibe sus informes y responde", async () => {
    const both: DsResult["message"] = { role: "assistant", content: null, tool_calls: [...delegate("a", "radar", "noticias").tool_calls!, ...delegate("b", "musa", "ideas").tool_calls!] };
    const { chat, calls } = fakeChat([both, say("3 noticias"), say("5 ideas"), say("Resumen")]);
    const state = initialState([{ role: "user", content: "Novedades e ideas" }]);
    const ctx = ctxWith(chat);

    await stepRun(state, ctx, chat);
    assert.deepEqual(state.stack.map((f) => f.agent), ["atlas", "radar"]);
    assert.ok(calls[0].tools!.some((t) => t.function.name === "pedir_a_agente"));

    const r2 = await stepRun(state, ctx, chat);
    assert.match(String(calls[1].messages[0].content), /Eres Radar/);
    assert.deepEqual(calls[1].messages.slice(1), [{ role: "user", content: "noticias" }], "Radar solo ve su encargo");
    assert.ok(!calls[1].tools!.some((t) => t.function.name === "pedir_a_agente"), "solo Atlas delega");
    assert.equal(r2.handoffs[0].agent, "radar");
    assert.equal(state.stack.at(-1)!.agent, "musa");

    await stepRun(state, ctx, chat);
    const toolIds = state.stack[0].messages.filter((m) => m.role === "tool").map((m) => (m as { tool_call_id: string }).tool_call_id);
    assert.deepEqual(toolIds, ["a", "b"]);
    const end = await stepRun(state, ctx, chat);
    assert.deepEqual([end.done, end.reply], [true, "Resumen"]);
  });

  it("agentes inexistentes y herramientas desconocidas vuelven como error al modelo", async () => {
    const { chat } = fakeChat([
      { role: "assistant", content: null, tool_calls: [...delegate("x", "hacker", "algo").tool_calls!, { id: "y", type: "function", function: { name: "borrar_todo", arguments: "{}" } }] },
    ]);
    const state = initialState([{ role: "user", content: "hola" }]);
    await stepRun(state, ctxWith(chat), chat);
    const errors = state.stack[0].messages.filter((m) => m.role === "tool").map((m) => String(m.content));
    assert.match(errors[0], /no válido/);
    assert.match(errors[1], /herramienta desconocida/);
  });

  it("tras MAX_ROUNDS el agente tiene que responder sin herramientas", async () => {
    const { chat, calls } = fakeChat([{ ...delegate("z", "lince", "otra vez"), content: "Te resumo lo que tengo" }]);
    const state = initialState([{ role: "user", content: "hola" }]);
    state.stack[0].rounds = MAX_ROUNDS;
    const out = await stepRun(state, ctxWith(chat), chat);
    assert.equal(calls[0].toolChoice, "none");
    assert.deepEqual([out.done, out.reply], [true, "Te resumo lo que tengo"]);
  });

  it("Radar con su herramienta de fuentes (sin red)", async () => {
    const { chat } = fakeChat([
      { role: "assistant", content: null, tool_calls: [{ id: "f", type: "function", function: { name: "fuentes", arguments: "{}" } }] },
    ]);
    const state = initialState([]);
    state.stack.push({ agent: "radar", messages: [{ role: "user", content: "qué lees" }], rounds: 0, callId: "c", task: "qué lees", queue: [], toolsUsed: [] });
    const ctx = ctxWith(chat);
    ctx.sources = [{ nombre: "Xataka", url: "https://x", idioma: "es", tema: "tecnología" }];
    const out = await stepRun(state, ctx, chat);
    assert.match(out.activity, /Radar repasa sus fuentes/);
    assert.match(String(state.stack.at(-1)!.messages.at(-1)!.content), /Xataka/);
  });
});

describe("encargo completo en la base local", () => {
  it("guarda el mensaje, los informes, la respuesta y el coste", async () => {
    const store = new SqliteStore(":memory:");
    const { chat } = fakeChat([delegate("c1", "pluma", "caption auditoría"), say("Caption: ¿Te recomienda ChatGPT?"), say("Aquí tienes el caption")]);
    const { threadId, runId } = await startTurn(store, { text: "Escríbeme un caption" });
    const final = await runToEnd(store, runId, { chat, review: false });
    assert.equal(final.status, "done");
    const msgs = await store.listMessages(threadId);
    assert.deepEqual(msgs.map((m) => `${m.role}:${m.agent}`), ["user:atlas", "handoff:pluma", "assistant:atlas"]);
    assert.equal(msgs[1].meta.task, "caption auditoría");
    const run = (await store.getRun(runId))!;
    assert.deepEqual([run.status, run.steps, run.input_tokens], ["done", 3, 3000]);
    assert.ok(run.cost_usd > 0);
    assert.equal((await store.spend("2000-01-01")).runs, 1);
    await assert.rejects(startTurn(store, { threadId: "no-existe", text: "x" }), /no encontrada/);
  });

  it("un error que no es pasajero cierra el encargo con un mensaje", async () => {
    const store = new SqliteStore(":memory:");
    const { chat } = fakeChat([new Error("La API key de DeepSeek no es válida")]);
    const { threadId, runId } = await startTurn(store, { text: "hola" });
    const final = await runToEnd(store, runId, { chat, review: false });
    assert.equal(final.status, "failed");
    const last = (await store.listMessages(threadId)).at(-1)!;
    assert.match(last.content, /API key de DeepSeek/);
    assert.equal(last.meta.error, true);
  });

  it("los errores pasajeros se reintentan", async () => {
    const store = new SqliteStore(":memory:");
    const { chat } = fakeChat([new Error("DeepSeek no responde ahora mismo"), say("ok")]);
    const { runId } = await startTurn(store, { text: "hola" });
    const steps: string[] = [];
    // Sin esperar los 3 s del reintento: se avanza a mano.
    const { stepOnce } = await import("../src/runner.ts");
    steps.push((await stepOnce(store, runId, chat, { review: false })).activity ?? "");
    steps.push((await stepOnce(store, runId, chat, { review: false })).status);
    assert.deepEqual(steps, ["Reintentando…", "done"]);
  });
});

describe("almacén local", () => {
  it("perfiles: guardar conserva el seguimiento; hashtags cuentan por semana", async () => {
    const s = new SqliteStore(":memory:");
    const base = { username: "hubspot", ig_id: "1", name: "HubSpot", biography: null, website: null, profile_picture_url: null, followers_count: 100, follows_count: 1, media_count: 5, stats: { avg_engagement: 0.02 }, fetched_at: "2026-11-26T00:00:00Z" };
    await s.saveProfile(base);
    assert.equal(await s.setTracked("hubspot", true), true);
    await s.saveProfile({ ...base, followers_count: 120 });
    const p = (await s.getProfile("hubspot"))!;
    assert.deepEqual([p.tracked, p.followers_count, (p.stats as { avg_engagement: number }).avg_engagement], [true, 120, 0.02]);
    assert.equal(await s.setTracked("noexiste", true), false);
    await s.saveHashtag("ia", "123");
    await s.saveHashtag("ia", "123");
    assert.equal(await s.countHashtagsSince("2000-01-01"), 1);
  });
});

describe("coste de DeepSeek", () => {
  it("punta de lunes a viernes 01-04 y 06-10 UTC; fuera de punta, la mitad", () => {
    assert.equal(isPeak(new Date("2026-11-25T07:30:00Z")), true);
    assert.equal(isPeak(new Date("2026-11-28T07:30:00Z")), false);
    const u = { prompt_tokens: 1_000_000, completion_tokens: 1_000_000, prompt_cache_hit_tokens: 500_000, prompt_cache_miss_tokens: 500_000 };
    const peak = deepseekCost("deepseek-flash", u, new Date("2026-11-25T07:00:00Z"));
    assert.ok(Math.abs(peak - (0.003 + 0.15 + 1.2)) < 1e-9);
    assert.ok(Math.abs(deepseekCost("deepseek-flash", u, new Date("2026-11-25T12:00:00Z")) - peak / 2) < 1e-9);
  });
});

describe("llamadas a herramientas escritas como texto (DSML)", () => {
  const dsml = "<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name=\"leer_pagina\">\n</｜｜DSML｜｜ invoke>";

  it("se quitan del texto y se conserva lo escrito antes", async () => {
    const { stripToolMarkup } = await import("../src/engine.ts");
    assert.equal(stripToolMarkup(dsml), "");
    assert.equal(stripToolMarkup("Informe completo.\n" + dsml), "Informe completo.");
    assert.equal(stripToolMarkup("Sin marcas"), "Sin marcas");
  });

  it("si el informe es solo una llamada en texto, se le pide de nuevo sin herramientas", async () => {
    const { chat, calls } = fakeChat([delegate("r", "radar", "noticias"), say(dsml), say("3 noticias reales"), say("Resumen")]);
    const state = initialState([{ role: "user", content: "Novedades" }]);
    const ctx = ctxWith(chat);
    await stepRun(state, ctx, chat);
    const retry = await stepRun(state, ctx, chat);
    assert.equal(retry.handoffs.length, 0, "no entrega la basura como informe");
    assert.equal(state.stack.at(-1)!.agent, "radar");
    const r3 = await stepRun(state, ctx, chat);
    assert.equal(calls[2].toolChoice, "none");
    assert.match(String(calls[2].messages.at(-1)!.content), /límite de consultas/);
    assert.equal(r3.handoffs[0].content, "3 noticias reales");
    const end = await stepRun(state, ctx, chat);
    assert.equal(end.reply, "Resumen");
  });
});
