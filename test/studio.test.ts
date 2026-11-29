import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brandBySlug } from "../src/config.ts";
import type { ChatFn } from "../src/deepseek.ts";
import { EXAMPLES, type Draft, type PieceSpec } from "../src/drafts.ts";
import { proposeRule } from "../src/learning.ts";
import type { PieceInfo } from "../src/pieces.ts";
import { SqliteStore } from "../src/store.ts";
import { checkPieceState, organize, preview, previewClip, rewritePart, versionKey } from "../src/studio.ts";

const brand = brandBySlug("elevatec");
const carousel = { titulo: "T", caption: "C", slides: [EXAMPLES.carrusel.portada, EXAMPLES.carrusel.lista, EXAMPLES.carrusel.cta] } as PieceSpec;
const reel = { titulo: "T", caption: "C", escenas: [EXAMPLES.reel.gancho, EXAMPLES.reel.web, EXAMPLES.reel.frase, EXAMPLES.reel.cta] } as PieceSpec;
const raw = (s: PieceSpec) => structuredClone(s) as unknown as Record<string, unknown>;

describe("vista previa en vivo", () => {
  it("enseña las slides, aunque falte el título interno o un texto sea largo, y escapa lo que se escribe", () => {
    const r = preview("carrusel", { slides: [{ ...EXAMPLES.carrusel.portada, titulo: `<script>x</script> ${"largo ".repeat(40)}` }, EXAMPLES.carrusel.lista, EXAMPLES.carrusel.cta] }, brand);
    assert.ok(r.tipo === "carrusel");
    assert.equal(r.html.length, 3);
    assert.ok(!r.html[0].includes("<script>x"));
  });

  it("el reel trae su reproductor, los tiempos de cada escena y solo archivos del motor", () => {
    const evil = raw(reel);
    (evil.escenas as Record<string, unknown>[])[0].titulo = "</script><script>alert(1)</script>";
    const r = preview("reel", evil, brand);
    assert.ok(r.tipo === "reel");
    assert.equal(r.html.match(/<\/script>/g)!.length, 4, "los tres de la plantilla y el reproductor");
    assert.ok(!r.html.includes("<script>alert"));
    assert.match(r.html, /e\.source !== parent/);
    assert.equal(r.escenas.length, 4);
    r.escenas.forEach((e, i) => {
      assert.ok(e.reposo > e.inicio && e.reposo < e.fin);
      if (i) assert.equal(e.inicio, r.escenas[i - 1].fin);
    });
    assert.ok(r.clips.length && r.clips.every((c) => r.html.includes(`data-clip="${c}"`) && existsSync(previewClip(c)!)));
    assert.match(r.html, /default-src 'none'/);
    assert.equal(r.html.match(/url\("data:font\/ttf;base64,/g)!.length, 3);
    // No carga nada de fuera: ni código, ni estilos, ni imágenes.
    assert.doesNotMatch(r.html, /<script src=|<link |<base |(?:objetos|capturas|fonts|clips)\/[\w-]+\.(?:png|jpg|ttf|mp4)/);
  });

  it("dice qué falta en vez de romperse", () => {
    assert.throws(() => preview("carrusel", { slides: [EXAMPLES.carrusel.portada] }, brand), /entre 3 y 10 slides/);
    assert.throws(() => preview("reel", { escenas: [{ tipo: "gancho" }, null, {}] }, brand));
    assert.throws(() => preview("reel", {}, brand));
  });

  it("solo sirve los clips del motor", () => {
    for (const bad of ["../reel", "otro", "toString", "__proto__", ""]) assert.equal(previewClip(bad), null, bad);
  });
});

describe("rehacer una parte", () => {
  const usage = { prompt_tokens: 1000, completion_tokens: 100 };
  function replies(...list: unknown[]) {
    const seen: string[] = [];
    const chat: ChatFn = async (req) => {
      seen.push(req.messages.map((m) => m.content).join("\n"));
      const next = list.shift();
      return { message: { role: "assistant", content: typeof next === "string" ? next : JSON.stringify(next) }, usage, model: "deepseek-flash", finishReason: "stop" };
    };
    return { chat, seen };
  }
  const base = { kind: "reel" as const, spec: reel, index: 1, instruction: "Más directo", datos: [{ dato: "Cuesta 490 €", fuente: "F1", cita: "cuesta 490 €" }], brand, rules: [], model: "deepseek-flash" };
  const steps = EXAMPLES.reel.pasos;

  it("propone solo esa parte, con lo que pide la persona, y no cambia nada más", async () => {
    const { chat, seen } = replies("Aquí va:\n```json\n" + JSON.stringify({ ...steps, extra: "<b>" }) + "\n```");
    const r = await rewritePart(chat, base);
    assert.deepEqual(r.part, steps);
    assert.ok(r.cost > 0);
    assert.match(seen[0], /Más directo/);
    assert.deepEqual(reel.escenas![1], EXAMPLES.reel.web);
  });

  it("si añade cifras nuevas, repite el tipo de al lado o deja huecos, se le pide otra vez", async () => {
    for (const [bad, why] of [
      [{ ...steps, titulo: "Ahorra un 70 %" }, /cifras que no están en la pieza.*70/],
      [EXAMPLES.reel.frase, /son las dos de tipo frase/],
      [{ ...steps, titulo: "Escribe a [CORREO]" }, /hueco sin rellenar/],
      [EXAMPLES.reel.cta, /El tipo tiene que ser/],
      ["no es json", /no es un objeto JSON/],
      [{ ...steps, pasos: [] }, /«pasos» necesita entre 2 y 4/],
    ] as const) {
      const { chat, seen } = replies(bad, steps);
      assert.deepEqual((await rewritePart(chat, base)).part, steps);
      assert.match(seen[1], why);
    }
  });

  it("puede usar las cifras que ya tienen fuente o que escribe la persona", async () => {
    const withPrice = { ...steps, titulo: "Desde 490 €" };
    assert.deepEqual((await rewritePart(replies(withPrice).chat, base)).part, withPrice);
    const asked = { ...steps, titulo: "Solo 40 plazas" };
    assert.deepEqual((await rewritePart(replies(asked).chat, { ...base, instruction: "Di que hay 40 plazas" })).part, asked);
  });

  it("la portada y el cierre conservan su tipo, y si falla dos veces lo explica con su coste", async () => {
    await assert.rejects(
      rewritePart(replies(steps, steps).chat, { ...base, index: 0 }),
      (e: Error & { cost?: number }) => /no ha conseguido una versión válida \(El tipo tiene que ser gancho\)/.test(e.message) && e.cost! > 0,
    );
    await assert.rejects(rewritePart(replies().chat, { ...base, index: 9 }), /No existe esa escena/);
    const slide = { ...EXAMPLES.carrusel.pasos };
    assert.deepEqual((await rewritePart(replies(slide).chat, { ...base, kind: "carrusel", spec: carousel })).part, slide);
  });
});

describe("historial y estados", () => {
  const content = { title: "Uno", spec: carousel, datos: [], evidence: [], updated_by: "musa" as const };

  it("guarda cada versión con su comprobación y se puede volver a una anterior como versión nueva", async () => {
    const store = new SqliteStore(":memory:");
    const d = await store.createDraft({ ...content, brand: "elevatec", kind: "carrusel" });
    await store.saveDraftReview(d.id, { version: 1, problemas: [{ tipo: "lupa", donde: "", texto: "x" }], datos: [], lupa: "hecho", fecha: "" });
    await store.editDraft(d.id, 1, { ...content, title: "Dos", updated_by: "usuario" });
    const [two, one] = await store.listDraftVersions(d.id);
    assert.deepEqual([two.version, two.title, two.updated_by, two.review], [2, "Dos", "usuario", null]);
    assert.deepEqual([one.version, one.title, one.review!.problemas.length], [1, "Uno", 1]);
    await store.editDraft(d.id, 2, { ...content, title: one.title, spec: one.spec, datos: one.datos, updated_by: "usuario" });
    assert.deepEqual((await store.listDraftVersions(d.id)).map((v) => v.title), ["Uno", "Dos", "Uno"]);
    assert.equal(await store.editDraft(d.id, 1, content), null);
    assert.equal((await store.listDraftVersions(d.id)).length, 3, "un cambio rechazado no deja versión");
  });

  it("actualiza una base de la fase 1 sin perder los guiones, y los anteriores entran en el historial", async () => {
    const dir = mkdtempSync(join(tmpdir(), "base-"));
    try {
      const path = join(dir, "a.db");
      const old = new SqliteStore(path);
      const d = await old.createDraft({ ...content, brand: "elevatec", kind: "carrusel" });
      old.db.close();
      const db = new DatabaseSync(path);
      db.exec("DROP TABLE piece_draft_versions; DROP TABLE piece_meta; ALTER TABLE piece_drafts DROP COLUMN origin;");
      db.close();
      const store = new SqliteStore(path);
      assert.equal((await store.getDraft(d.id))!.title, "Uno");
      await store.editDraft(d.id, 1, { ...content, title: "Dos" });
      assert.deepEqual((await store.listDraftVersions(d.id)).map((v) => v.title), ["Dos", "Uno"]);
      store.db.close();
      new SqliteStore(path).db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("agrupa las versiones de una pieza sin juntar las que son distintas", () => {
    assert.equal(versionKey("Tareas repetitivas en una pyme: antes y después (v2, 35-45 s)"), versionKey("Tareas repetitivas en una pyme: *antes* y después (v3, dentro de rango)"));
    assert.equal(versionKey("Cómo saberlo · v7 (ajuste 45-60 s)"), versionKey("Cómo saberlo"));
    assert.notEqual(versionKey("Cómo medimos si la IA te recomienda"), versionKey("Cómo medimos si la IA recomienda a un negocio"));
    assert.notEqual(versionKey("Precios (España)"), versionKey("Precios (Estados Unidos)"));

    const p = (id: string, titulo: string, tipo = "reel") => ({ id, titulo, tipo }) as PieceInfo;
    const pieces = [p("a", "Método"), p("b", "Método (v2)"), p("c", "Otro título"), p("d", "Método", "carrusel"), p("e", "Suelta")];
    const drafts = [{ id: "g1", piece_id: "a", origin: null }, { id: "g2", piece_id: "c", origin: "a" }, { id: "g3", piece_id: "e", origin: "borrada" }, { id: "g4", piece_id: null, origin: "a" }] as Pick<Draft, "id" | "piece_id" | "origin">[];
    const out = organize(pieces, [{ piece_id: "b", status: "publicada", published_on: "2026-11-29", link: "https://instagram.com/p/x" }], drafts);
    const of = (id: string) => out.find((x) => x.id === id)!;
    assert.equal(of("a").grupo, of("b").grupo, "mismo título");
    assert.equal(of("a").grupo, of("c").grupo, "hecha a partir de otra, aunque cambie el título");
    assert.notEqual(of("a").grupo, of("d").grupo, "un carrusel no es versión de un reel");
    assert.deepEqual([of("b").estado, of("b").publicada, of("a").estado, of("a").borrador, of("b").borrador], ["publicada", "2026-11-29", "lista", "g1", null]);
    const loop = organize([p("x", "X"), p("y", "Y")], [], [{ id: "1", piece_id: "x", origin: "y" }, { id: "2", piece_id: "y", origin: "x" }]);
    assert.equal(loop.length, 2, "un bucle no lo cuelga");
  });

  it("guarda el estado de las piezas y rechaza fechas y enlaces no válidos", async () => {
    const store = new SqliteStore(":memory:");
    const meta = { piece_id: "a", status: "publicada" as const, published_on: "2026-11-29", link: null };
    await store.setPieceMeta("elevatec", meta);
    await store.setPieceMeta("elevatec", { ...meta, status: "archivada", published_on: null });
    assert.deepEqual((await store.listPieceMeta("elevatec")).map((m) => [m.piece_id, m.status]), [["a", "archivada"]]);
    assert.deepEqual(await store.listPieceMeta("otra"), []);
    assert.equal(checkPieceState({ status: "publicada", published_on: "2026-11-29", link: "https://www.instagram.com/p/abc/" }), null);
    for (const bad of [{ status: "borrada" }, { status: "publicada", published_on: "29/11/2026" }, { status: "publicada", published_on: "2026-13-45" }, { status: "publicada", link: "javascript:alert(1)" }, { status: "publicada", link: "hola" }]) assert.ok(checkPieceState(bad), JSON.stringify(bad));
  });
});

describe("reglas a partir de un descarte", () => {
  const ask = async (content: string) =>
    (await proposeRule(async () => ({ message: { role: "assistant", content }, usage: { prompt_tokens: 1, completion_tokens: 1 }, model: "m", finishReason: "stop" }), { model: "m", reason: "Tono", note: "Suena a anuncio", piece: "P", kind: "reel", rules: [] })).proposal;

  it("propone una regla válida o ninguna, y nunca la guarda", async () => {
    assert.deepEqual(await ask('{"agente":"musa","regla":"No uses frases de anuncio."}'), { agent: "musa", rule: "No uses frases de anuncio." });
    for (const none of ['{"agente":null,"regla":null}', '{"agente":"hacker","regla":"x"}', `{"agente":"musa","regla":"${"x".repeat(400)}"}`, "nada"]) assert.equal(await ask(none), null);
  });
});
