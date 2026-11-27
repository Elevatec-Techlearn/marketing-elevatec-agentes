import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { startTask } from "../src/runner.ts";
import { DEFAULT_TASKS, describeSchedule, isDue, lastOccurrence, madridToDate, nextOccurrence, validateTask, type Task } from "../src/schedule.ts";
import { SqliteStore } from "../src/store.ts";

const weekly: Task = {
  id: "t",
  name: "Resumen",
  prompt: "Resumen semanal",
  brand: "",
  frequency: "semanal",
  weekday: 1,
  monthday: null,
  time: "08:00",
  enabled: true,
  last_run_at: null,
  last_thread_id: null,
  created_at: "2026-11-23T10:00:00.000Z",
};

describe("tareas automáticas: horarios", () => {
  it("convierte la hora de Madrid a UTC en invierno y en verano", () => {
    assert.equal(madridToDate(2026, 11, 30, 8, 0).toISOString(), "2026-11-30T07:00:00.000Z");
    assert.equal(madridToDate(2026, 7, 6, 8, 0).toISOString(), "2026-07-06T06:00:00.000Z");
  });

  it("encuentra la última y la próxima cita", () => {
    // Sábado 28/11/2026 a las 10:00 de Madrid.
    const sat = new Date("2026-11-28T09:00:00Z");
    assert.equal(lastOccurrence(weekly, sat)?.toISOString(), "2026-11-23T07:00:00.000Z");
    assert.equal(nextOccurrence(weekly, sat)?.toISOString(), "2026-11-30T07:00:00.000Z");
    const monthly = { frequency: "mensual" as const, weekday: null, monthday: 1, time: "09:00" };
    assert.equal(lastOccurrence(monthly, sat)?.toISOString(), "2026-11-01T08:00:00.000Z");
    assert.equal(nextOccurrence(monthly, sat)?.toISOString(), "2026-12-01T08:00:00.000Z");
    const daily = { frequency: "diaria" as const, weekday: null, monthday: null, time: "11:00" };
    assert.equal(lastOccurrence(daily, sat)?.toISOString(), "2026-11-27T10:00:00.000Z", "hoy aún no han dado las 11");
  });

  it("toca cuando la cita es posterior a la última ejecución, y solo una vez", () => {
    const mondayAfter = new Date("2026-11-30T07:00:30Z");
    assert.equal(isDue(weekly, new Date("2026-11-30T06:59:00Z")), false, "antes de la hora");
    assert.equal(isDue(weekly, mondayAfter), true);
    assert.equal(isDue({ ...weekly, last_run_at: mondayAfter.toISOString() }, new Date("2026-11-30T09:00:00Z")), false, "ya se hizo");
    // PC apagado el lunes: al arrancar el martes se hace una vez.
    assert.equal(isDue(weekly, new Date("2026-12-01T10:00:00Z")), true);
    assert.equal(isDue({ ...weekly, enabled: false }, mondayAfter), false, "pausada");
    assert.equal(isDue({ ...weekly, created_at: "2026-11-30T07:30:00Z" }, new Date("2026-11-30T08:00:00Z")), false, "creada después de la cita de hoy");
  });

  it("valida y describe el horario", () => {
    assert.deepEqual(validateTask({ ...weekly }), []);
    assert.ok(validateTask({ ...weekly, time: "25:00" }).some((e) => /HH:MM/.test(e)));
    assert.ok(validateTask({ ...weekly, weekday: null }).some((e) => /día de la semana/.test(e)));
    assert.ok(validateTask({ ...weekly, frequency: "mensual", monthday: 31 }).some((e) => /entre el 1 y el 28/.test(e)));
    assert.equal(describeSchedule(weekly), "Cada lunes a las 08:00");
    assert.equal(describeSchedule({ frequency: "mensual", weekday: null, monthday: 1, time: "09:00" }), "El día 1 de cada mes a las 09:00");
    for (const t of DEFAULT_TASKS) assert.deepEqual(validateTask(t), [], t.name);
  });
});

describe("tareas automáticas: base de datos y ejecución", () => {
  it("crea las tareas por defecto una sola vez, aunque luego se borren", async () => {
    const store = new SqliteStore(":memory:");
    assert.equal(await store.seedTasks(DEFAULT_TASKS), 2);
    for (const t of await store.listTasks()) await store.deleteTask(t.id);
    assert.equal(await store.seedTasks(DEFAULT_TASKS), 0);
    assert.equal((await store.listTasks()).length, 0);
  });

  it("guarda, pausa y edita tareas", async () => {
    const store = new SqliteStore(":memory:");
    const t = await store.createTask({ ...weekly, frequency: "mensual", weekday: 3, monthday: 15 });
    assert.deepEqual([t.weekday, t.monthday, t.enabled], [null, 15, true], "solo guarda el día que aplica");
    await store.updateTask(t.id, { enabled: false, time: "10:30" });
    const u = (await store.getTask(t.id))!;
    assert.deepEqual([u.enabled, u.time], [false, "10:30"]);
  });

  it("al lanzarla crea una conversación con su nombre y la marca como hecha", async () => {
    const store = new SqliteStore(":memory:");
    const task = await store.createTask(weekly);
    const now = new Date("2026-11-30T07:00:30Z");
    const { threadId, runId } = await startTask(store, task, now);
    const thread = (await store.getThread(threadId))!;
    assert.equal(thread.title, "⏱ Resumen · 30/11");
    assert.equal((await store.getRun(runId))!.status, "running");
    assert.equal((await store.listMessages(threadId))[0].content, "Resumen semanal");
    const after = (await store.getTask(task.id))!;
    assert.deepEqual([after.last_run_at, after.last_thread_id], [now.toISOString(), threadId]);
    assert.equal(isDue(after, new Date("2026-11-30T08:00:00Z")), false);
  });
});
