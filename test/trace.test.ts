import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ChatFn, DsResult } from "../src/deepseek.ts";
import { runToEnd, startTurn } from "../src/runner.ts";
import { SqliteStore } from "../src/store.ts";

const usage = { prompt_tokens: 1000, completion_tokens: 100 };
function fakeChat(replies: (DsResult["message"] | Error)[]) {
  const chat: ChatFn = async () => {
    const next = replies.shift();
    if (!next) throw new Error("sin más respuestas");
    if (next instanceof Error) throw next;
    return { message: next, usage, model: "deepseek-flash", finishReason: "stop" };
  };
  return chat;
}
const call = (id: string, name: string, args: unknown): DsResult["message"] => ({
  role: "assistant",
  content: null,
  tool_calls: [{ id, type: "function", function: { name, arguments: JSON.stringify(args) } }],
});
const say = (content: string): DsResult["message"] => ({ role: "assistant", content });

describe("seguimiento de encargos", () => {
  it("guarda cada paso: modelo, encargo, herramienta, informe, revisión y respuesta", async () => {
    const store = new SqliteStore(":memory:");
    const chat = fakeChat([
      call("a", "pedir_a_agente", { agente: "pluma", encargo: "caption" }),
      call("b", "kit_de_marca", {}),
      call("c", "herramienta_que_no_existe", {}),
      say("Caption listo"),
      say("Aquí tienes el caption"),
      say(JSON.stringify({ aprobada: true, problemas: [] })),
    ]);
    const { runId } = await startTurn(store, { text: "Hazme un caption" });
    const final = await runToEnd(store, runId, { chat });
    assert.equal(final.status, "done");

    const events = await store.listRunEvents(runId);
    const kinds = events.map((e) => `${e.agent}:${e.kind}${e.name && e.kind !== "modelo" && e.kind !== "revision" ? ":" + e.name : ""}`);
    assert.deepEqual(kinds, [
      "atlas:modelo",
      "atlas:encargo:pluma",
      "pluma:modelo",
      "pluma:herramienta:kit_de_marca",
      "pluma:modelo",
      "pluma:herramienta:herramienta_que_no_existe",
      "pluma:modelo",
      "pluma:informe:atlas",
      "atlas:modelo",
      "lupa:revision",
      "atlas:respuesta",
    ]);
    assert.equal(events.find((e) => e.name === "kit_de_marca")!.ok, true);
    assert.equal(events[0].input_tokens, 1000);
    assert.ok((events[0].cost_usd ?? 0) > 0);
    assert.equal(events.find((e) => e.kind === "revision")!.detail, "aprobada");
    const unknown = events.find((e) => e.name === "herramienta_que_no_existe")!;
    assert.deepEqual([unknown.ok, unknown.detail], [false, "herramienta desconocida"]);
  });

  it("un error de herramienta sale como fallo, con su detalle", async () => {
    const store = new SqliteStore(":memory:");
    const chat = fakeChat([call("x", "pedir_a_agente", { agente: "radar", encargo: "lee" }), call("y", "leer_pagina", { url: "http://127.0.0.1/admin" }), say("No pude leerla"), say("Resumen")]);
    const { runId } = await startTurn(store, { text: "Lee esto" });
    await runToEnd(store, runId, { chat, review: false });
    const failed = (await store.listRunEvents(runId)).filter((e) => e.ok === false);
    assert.equal(failed.length, 1);
    assert.equal(failed[0].name, "leer_pagina");
    assert.match(failed[0].detail ?? "", /127\.0\.0\.1/);

    const [run] = await store.listRuns();
    assert.equal(run.tool_errors, 1);
    const stats = await store.traceStats("2000-01-01");
    assert.equal(stats.runs, 1);
    assert.deepEqual(stats.per_tool.map((t) => [t.name, t.calls, t.errors]), [["leer_pagina", 1, 1]]);
    assert.deepEqual(stats.per_agent.map((a) => a.agent).sort(), ["atlas", "radar"]);
  });

  it("los errores del modelo quedan registrados y el resumen junta valoraciones y revisiones", async () => {
    const store = new SqliteStore(":memory:");
    const { runId } = await startTurn(store, { text: "hola" });
    const final = await runToEnd(store, runId, { chat: fakeChat([new Error("La API key de DeepSeek no es válida")]), review: false });
    assert.equal(final.status, "failed");
    const events = await store.listRunEvents(runId);
    assert.deepEqual([events[0].kind, events[0].ok, events[0].detail], ["error", false, "La API key de DeepSeek no es válida"]);

    const ok = await startTurn(store, { text: "otra" });
    await runToEnd(store, ok.runId, { chat: fakeChat([say("Hola"), say(JSON.stringify({ aprobada: true, problemas: [] }))]) });
    const reply = (await store.listMessages(ok.threadId)).at(-1)!;
    await store.updateMessageMeta(reply.id, { rating: "up" });
    const stats = await store.traceStats("2000-01-01");
    assert.deepEqual([stats.runs, stats.failed, stats.rated_up, stats.rated_down], [2, 1, 1, 0]);
    const runs = await store.listRuns();
    assert.equal(runs.find((r) => r.id === ok.runId)!.rating, "up");
    assert.equal(runs.find((r) => r.id === ok.runId)!.review?.approved, true);
  });
});
