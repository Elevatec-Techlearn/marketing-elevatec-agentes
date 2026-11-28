import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { brandBySlug } from "../src/config.ts";
import type { ChatFn, DsResult } from "../src/deepseek.ts";
import { initialState, stepRun, type RunContext } from "../src/engine.ts";
import { learnedBlock, pickExamples, reviewReply } from "../src/learning.ts";
import { runToEnd, startTurn } from "../src/runner.ts";
import { SqliteStore, type Example } from "../src/store.ts";

const usage = { prompt_tokens: 100, completion_tokens: 10 };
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
const say = (content: string): DsResult["message"] => ({ role: "assistant", content });
const verdict = (aprobada: boolean, problemas: string[] = []) => say(JSON.stringify({ aprobada, problemas }));
const ex = (agent: string, task: string, created_at = "2026-11-01"): Example => ({ id: task, agent, task, content: `respuesta a ${task}`, created_at });

describe("aprendizaje: reglas y ejemplos", () => {
  it("elige los ejemplos del agente que más se parecen al encargo", () => {
    const all = [ex("pluma", "caption para reel de ChatGPT"), ex("pluma", "newsletter mensual"), ex("musa", "caption para reel de ChatGPT"), ex("pluma", "caption carrusel de SEO")];
    const got = pickExamples(all, "pluma", "Escribe el caption del reel sobre ChatGPT");
    assert.deepEqual(got.map((e) => e.task), ["caption para reel de ChatGPT", "caption carrusel de SEO"]);
    assert.deepEqual(pickExamples(all, "pluma", "algo sin relación"), []);
  });

  it("el bloque lleva las reglas del agente y las de todos, no las de otros", () => {
    const rules = [
      { id: "1", agent: "pluma", rule: "Nada de emojis de fuego", created_at: "" },
      { id: "2", agent: "todos", rule: "Tutea siempre", created_at: "" },
      { id: "3", agent: "lince", rule: "Solo cuentas verificadas", created_at: "" },
    ];
    const block = learnedBlock({ rules, examples: [ex("pluma", "caption reel")] }, "pluma", "caption del reel");
    assert.match(block, /Nada de emojis de fuego/);
    assert.match(block, /Tutea siempre/);
    assert.doesNotMatch(block, /verificadas/);
    assert.match(block, /respuesta a caption reel/);
    assert.equal(learnedBlock({ rules: [], examples: [] }, "pluma", "x"), "");
  });

  it("el agente recibe lo aprendido en su prompt de sistema", async () => {
    const { chat, calls } = fakeChat([say("Hola")]);
    const ctx: RunContext = {
      store: new SqliteStore(":memory:"),
      brand: brandBySlug("elevatec"),
      today: "2026-11-27",
      chat,
      sources: [],
      extraCost: 0,
      learned: { rules: [{ id: "r", agent: "atlas", rule: "Empieza siempre por la conclusión", created_at: "" }], examples: [] },
    };
    await stepRun(initialState([{ role: "user", content: "hola" }]), ctx, chat);
    assert.match(String(calls[0].messages[0].content), /Empieza siempre por la conclusión/);
  });

  it("la tienda guarda reglas, ejemplos y la valoración del mensaje", async () => {
    const store = new SqliteStore(":memory:");
    const r = await store.addRule("musa", "Ideas con gancho en el primer segundo");
    await store.addExample({ agent: "musa", task: "ideas reels", content: "1. …" });
    assert.equal((await store.listRules("musa")).length, 1);
    assert.equal((await store.listExamples()).length, 1);
    await store.deleteRule(r.id);
    assert.equal((await store.listRules()).length, 0);

    const t = await store.createThread({ title: "x", brand: "elevatec" });
    await store.addMessages([{ thread_id: t.id, role: "assistant", agent: "atlas", content: "hola", meta: { review: { approved: true } } }]);
    const [m] = await store.listMessages(t.id);
    await store.updateMessageMeta(m.id, { rating: "up" });
    assert.deepEqual((await store.getMessage(m.id))!.meta, { review: { approved: true }, rating: "up" });
  });
});

describe("Lupa, control de calidad", () => {
  it("si encuentra fallos, Atlas reescribe y se entrega la versión corregida", async () => {
    const store = new SqliteStore(":memory:");
    const { chat, calls } = fakeChat([say("Tienes 12.000 seguidores"), verdict(false, ["La cifra de 12.000 seguidores no sale de ningún informe"]), say("No tengo datos de seguidores todavía")]);
    const { threadId, runId } = await startTurn(store, { text: "¿Cuántos seguidores tengo?" });
    const final = await runToEnd(store, runId, { chat, suggest: false });
    assert.equal(final.reply, "No tengo datos de seguidores todavía");
    assert.match(String(calls[1].messages[0].content), /Eres Lupa/);
    assert.match(String(calls[2].messages.at(-1)!.content), /12\.000 seguidores no sale/);
    const last = (await store.listMessages(threadId)).at(-1)!;
    assert.deepEqual(last.meta.review, { approved: true, corrected: true, problems: ["La cifra de 12.000 seguidores no sale de ningún informe"] });
    assert.equal(calls.length, 3, "solo devuelve la respuesta una vez");
  });

  it("si la aprueba, se entrega sin más llamadas", async () => {
    const store = new SqliteStore(":memory:");
    const { chat, calls } = fakeChat([say("Hola, ¿en qué te ayudo?"), verdict(true)]);
    const { runId } = await startTurn(store, { text: "hola" });
    const final = await runToEnd(store, runId, { chat, suggest: false });
    assert.equal(final.reply, "Hola, ¿en qué te ayudo?");
    assert.equal(calls.length, 2);
  });

  it("si los informes no caben, Lupa conserva entero el más reciente", async () => {
    const { chat, calls } = fakeChat([verdict(true)]);
    await reviewReply(chat, {
      model: "deepseek-flash",
      brand: brandBySlug("elevatec"),
      today: "2026-11-28",
      rules: [],
      request: "carrusel",
      reports: ["Primer intento: crear_carrusel falló. " + "x".repeat(30_000), "Segundo intento: carrusel creado, enlace #pieza/elevatec/abc"],
      reply: "Hecho",
      truncated: false,
      library: [{ documento: "Precios", fuente: "https://e.com/precios", texto: "Fractional: 2.000-5.000 €/mes" }],
    });
    const content = String(calls[0].messages[1].content);
    assert.match(content, /Informe 2 de 2\nSegundo intento: carrusel creado/);
    assert.match(content, /Informe 1 de 2\nPrimer intento.*…\(recortado\)/s);
    assert.match(content, /FRAGMENTOS DE LA BIBLIOTECA[\s\S]*2\.000-5\.000 €\/mes/);
  });

  it("si Lupa falla o no devuelve JSON, no bloquea la entrega", async () => {
    const base = { model: "deepseek-flash", brand: brandBySlug("elevatec"), today: "2026-11-27", rules: [], request: "x", reports: [], reply: "y", truncated: false };
    const broken = await reviewReply(fakeChat([new Error("caído")]).chat, base);
    assert.deepEqual([broken.approved, broken.skipped], [true, true]);
    const prose = await reviewReply(fakeChat([say("Me parece bien")]).chat, base);
    assert.deepEqual([prose.approved, prose.skipped], [true, true]);
    const cut = await reviewReply(fakeChat([verdict(true)]).chat, { ...base, truncated: true });
    assert.equal(cut.approved, false);
    assert.match(cut.problems[0], /se cortó/);
  });
});
