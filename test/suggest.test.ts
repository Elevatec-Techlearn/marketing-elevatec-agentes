import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ChatFn, DsResult } from "../src/deepseek.ts";
import { runToEnd, startTurn } from "../src/runner.ts";
import { SqliteStore } from "../src/store.ts";
import { parseSuggestions } from "../src/suggest.ts";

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

describe("sugerencias de respuesta", () => {
  it("limpia, quita repetidas y se queda con 3 como mucho", () => {
    assert.deepEqual(
      parseSuggestions('Aquí van: {"sugerencias": ["Sí, termina los reels", "«Sí, termina los reels»", "  Pide a Pluma\\n la versión de LinkedIn ", "", 4, "Otra", "Y otra"]}'),
      ["Sí, termina los reels", "Pide a Pluma la versión de LinkedIn", "Otra"],
    );
    assert.deepEqual(parseSuggestions("No tengo nada"), []);
    assert.deepEqual(parseSuggestions('{"sugerencias": "no es una lista"}'), []);
  });

  it("se guardan con la respuesta final y su coste se suma al encargo", async () => {
    const store = new SqliteStore(":memory:");
    const { chat, calls } = fakeChat([say("Te he preparado el caption. ¿Pido a Pluma la versión de LinkedIn?"), say('{"sugerencias": ["Sí, pide la versión de LinkedIn", "No, así está bien"]}')]);
    const { threadId, runId } = await startTurn(store, { text: "Hazme un caption" });
    await runToEnd(store, runId, { chat, review: false });
    const last = (await store.listMessages(threadId)).at(-1)!;
    assert.deepEqual(last.meta.suggestions, ["Sí, pide la versión de LinkedIn", "No, así está bien"]);
    assert.match(String(calls[1].messages[1].content), /ENCARGO DE LA PERSONA:\nHazme un caption/);
    const run = (await store.getRun(runId))!;
    assert.ok(run.cost_usd > 0);
  });

  it("si fallan, la respuesta se entrega igual, sin sugerencias", async () => {
    const store = new SqliteStore(":memory:");
    const { chat } = fakeChat([say("Hecho"), new Error("caído")]);
    const { threadId, runId } = await startTurn(store, { text: "hola" });
    const final = await runToEnd(store, runId, { chat, review: false });
    assert.equal(final.status, "done");
    assert.equal((await store.listMessages(threadId)).at(-1)!.meta.suggestions, undefined);
  });
});
