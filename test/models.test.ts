import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ChatFn } from "../src/deepseek.ts";
import { initialState, stepRun, type RunContext } from "../src/engine.ts";
import { brandBySlug } from "../src/config.ts";
import { modelCost, modelInfo } from "../src/models.ts";
import { SqliteStore } from "../src/store.ts";

describe("modelos", () => {
  it("el modelo elegido llega a todas las llamadas del encargo", async () => {
    const seen: string[] = [];
    const chat: ChatFn = async (req) => {
      seen.push(req.model);
      return { message: { role: "assistant", content: "ok" }, usage: { prompt_tokens: 10, completion_tokens: 5 }, model: req.model, finishReason: "stop" };
    };
    const ctx: RunContext = { store: new SqliteStore(":memory:"), brand: brandBySlug("elevatec"), today: "2026-11-27", chat, sources: [], extraCost: 0 };
    await stepRun(initialState([{ role: "user", content: "hola" }], "gpt-5.4-mini"), ctx, chat);
    await stepRun(initialState([{ role: "user", content: "hola" }]), ctx, chat);
    assert.deepEqual(seen, ["gpt-5.4-mini", "deepseek-flash"]);
  });
  it("coste por proveedor y modelo desconocido = DeepSeek Flash", () => {
    const u = { prompt_tokens: 1_000_000, completion_tokens: 1_000_000 };
    assert.equal(modelCost("gpt-5.5-2026-03-01", u), 12.5);
    assert.equal(modelCost("gpt-5.4-mini", u), 2);
    assert.equal(modelInfo("no-existe").id, "deepseek-flash");
  });
});
