import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { slotGrid } from "../src/instagram-analysis.ts";
import { periodStart, profileCard, quantile, runBoard } from "../src/panels.ts";
import { SqliteStore, type IgProfile, type RunSummary, type Snapshot } from "../src/store.ts";

const now = new Date("2026-11-29T15:00:00Z");
const run = (p: Partial<RunSummary>) => ({ status: "done", cost_usd: 0.01, created_at: "2026-11-29T10:00:00Z", completed_at: "2026-11-29T10:00:30Z", review: { approved: true }, ...p }) as RunSummary;

describe("datos de los gráficos de seguimiento", () => {
  it("calcula medianas y percentiles, y nada si no hay datos", () => {
    assert.equal(quantile([3, 1, 2], 0.5), 2);
    assert.equal(quantile([10, 20], 0.5), 15);
    assert.equal(quantile([], 0.9), null);
  });

  it("el periodo empieza en la medianoche de Madrid, en invierno y en verano", () => {
    assert.equal(periodStart(1, now), "2026-11-28T23:00:00.000Z");
    assert.equal(periodStart(7, now), "2026-11-22T23:00:00.000Z");
    assert.equal(periodStart(1, new Date("2026-07-10T10:00:00Z")), "2026-07-09T22:00:00.000Z");
    // A las 23:30 UTC en Madrid ya es el día siguiente.
    assert.equal(periodStart(1, new Date("2026-11-29T23:30:00Z")), "2026-11-29T23:00:00.000Z");
  });

  it("agrupa por día de Madrid, incluye los días sin encargos y no cuenta los fallidos en la duración", () => {
    const b = runBoard(
      [
        run({}),
        run({ status: "failed", completed_at: "2026-11-29T12:00:00Z", review: null }),
        run({ created_at: "2026-11-27T23:30:00Z", completed_at: "2026-11-27T23:31:30Z", review: { approved: true, corrected: true } }),
        run({ status: "running", completed_at: null, review: null }),
        run({ review: { skipped: true } }),
      ],
      30,
      now,
    );
    assert.deepEqual(b.por_dia.map((d) => [d.dia, d.encargos, d.fallidos]), [
      ["2026-11-23", 0, 0], ["2026-11-24", 0, 0], ["2026-11-25", 0, 0], ["2026-11-26", 0, 0], ["2026-11-27", 0, 0], ["2026-11-28", 1, 0], ["2026-11-29", 4, 1],
    ]);
    assert.equal(b.por_dia[5].mediana_ms, 90_000);
    assert.equal(b.por_dia[0].mediana_ms, null);
    assert.equal(b.mediana_ms, 30_000);
    assert.deepEqual([b.terminados, b.en_curso], [3, 1]);
    assert.deepEqual(b.revision, { a_la_primera: 1, corregidas: 1, sin_revisar: 1 });
  });

  it("sin encargos enseña una semana vacía, sin errores", () => {
    const b = runBoard([], 90, now);
    assert.equal(b.por_dia.length, 7);
    assert.deepEqual([b.mediana_ms, b.p90_ms, b.terminados], [null, null, 0]);
  });

  it("la lista de encargos respeta el periodo y dice qué agentes participaron", async () => {
    const store = new SqliteStore(":memory:");
    const t = await store.createThread({ title: "T", brand: "elevatec" });
    await store.addMessages([{ thread_id: t.id, role: "user", agent: "atlas", content: "Hazme un post" }]);
    const old = await store.createRun(t.id, {}, "");
    const fresh = await store.createRun(t.id, {}, "");
    store.db.prepare("UPDATE agent_runs SET created_at = '2026-01-01T00:00:00.000Z' WHERE id = ?").run(old.id);
    const add = store.db.prepare("INSERT INTO agent_run_events (run_id, step, seq, agent, kind, created_at) VALUES (?,?,?,?,'modelo','')");
    add.run(fresh.id, 0, 0, "atlas");
    add.run(fresh.id, 1, 0, "musa");
    add.run(fresh.id, 2, 0, "atlas");
    const runs = await store.listRuns(10, "2026-06-01T00:00:00.000Z");
    assert.deepEqual(runs.map((r) => r.id), [fresh.id]);
    assert.deepEqual(runs[0].agents, ["atlas", "musa"]);
    assert.equal(runs[0].request, "Hazme un post");
    assert.deepEqual((await store.listRuns()).find((r) => r.id === old.id)!.agents, []);
  });
});

describe("datos de los gráficos de Instagram", () => {
  const snap = (taken_on: string, followers_count: number | null) => ({ taken_on, followers_count }) as Snapshot;
  const card = (snaps: Snapshot[]) => profileCard({ username: "a" } as IgProfile, snaps, [], { own: true, demo: false });

  it("da el crecimiento solo si hay un dato de hace 30 días, y dice desde cuándo cuenta", () => {
    const c = card([snap("2026-11-28", 1200), snap("2026-11-01", null), snap("2026-10-27", 1100), snap("2026-10-01", 1000)]);
    assert.deepEqual(c.historico.map((x) => x.seguidores), [1000, 1100, 1200]);
    assert.deepEqual(c.cambio, { desde: "2026-10-27", seguidores: 100 });
    assert.equal(card([snap("2026-11-28", 1200), snap("2026-11-20", 1100)]).cambio, null);
    assert.deepEqual([card([]).cambio, card([]).historico], [null, []]);
  });

  it("reparte las publicaciones por día y franja de Madrid", () => {
    const grid = slotGrid([
      { posted_at: "2026-11-24T09:00:00Z", engagement: 0.02 }, // martes, 10 h
      { posted_at: "2026-11-24T10:30:00Z", engagement: 0.04 },
      { posted_at: "2026-11-28T23:30:00Z", engagement: 0.01 }, // en Madrid ya es domingo, 0:30
      { posted_at: null, engagement: 0.5 },
      { posted_at: "2026-11-24T09:00:00Z", engagement: null },
    ]);
    assert.equal(grid.length, 2);
    const tuesday = grid.find((c) => c.dia === "martes")!;
    assert.deepEqual([tuesday.franja, tuesday.posts], [1, 2]);
    assert.ok(Math.abs(tuesday.engagement - 0.03) < 1e-9);
    assert.deepEqual([grid.find((c) => c.dia === "domingo")!.franja], [0]);
  });
});
