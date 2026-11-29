import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { brandBySlug } from "../src/config.ts";
import type { ChatFn } from "../src/deepseek.ts";
import { buildDraft, checkSpec, cleanDatos, cleanSpec, draftDetail, draftSummary, EXAMPLES, examplesFor, FIELDS, isClean, reviewDraft, requestedParts, sameDraft, type Draft, type DraftKind } from "../src/drafts.ts";
import type { Evidence } from "../src/evidence.ts";
import { SCENE_TYPES, type ReelScene } from "../src/motion.ts";
import type { Slide } from "../src/pieces.ts";
import { SqliteStore } from "../src/store.ts";

const brand = brandBySlug("elevatec");
const slides: Slide[] = [EXAMPLES.carrusel.portada, EXAMPLES.carrusel.lista, EXAMPLES.carrusel.cta];
const spec = { titulo: "Guía de visibilidad", caption: "Texto #GEO", slides };
const evidence: Evidence[] = [{ id: "F1", tipo: "biblioteca", titulo: "Precios", url: "https://elevatectechlearn.com/precios", texto: "La auditoría con plan cuesta 490 € en España." }];
const content = { title: spec.titulo, spec, datos: [], updated_by: "musa" as const };
const create = (store: SqliteStore, extra = {}) => store.createDraft({ ...content, brand: "elevatec", kind: "carrusel", evidence, ...extra });
const chatWith = (content: string): ChatFn => async () => ({ message: { role: "assistant", content }, usage: { prompt_tokens: 1000, completion_tokens: 100 }, model: "deepseek-flash", finishReason: "stop" });
const ok = chatWith('{"datos":[{"n":1,"veredicto":"respaldado","motivo":"ok"}],"otros":[]}');

describe("limpieza de lo que manda el modelo", () => {
  it("los ejemplos y los campos cubren todos los tipos, son válidos y la limpieza no los cambia", () => {
    assert.deepEqual(Object.keys(FIELDS.reel), SCENE_TYPES);
    assert.deepEqual(Object.keys(EXAMPLES.reel), SCENE_TYPES);
    assert.deepEqual(Object.keys(FIELDS.carrusel), Object.keys(EXAMPLES.carrusel));
    for (const s of Object.values(EXAMPLES.carrusel)) assert.deepEqual(cleanSpec("carrusel", { slides: [s] }).slides, [s]);
    for (const s of Object.values(EXAMPLES.reel)) assert.deepEqual(cleanSpec("reel", { escenas: [s] }).escenas, [s]);
    const { gancho, cta, ...middle } = EXAMPLES.reel;
    const all = Object.values(middle) as ReelScene[];
    for (let i = 0; i < all.length; i += 5) assert.deepEqual(checkSpec("reel", { titulo: "t", caption: "c", escenas: [gancho, ...all.slice(i, i + 5), cta] }).errors, []);
    assert.deepEqual(checkSpec("carrusel", { titulo: "t", caption: "c", slides: Object.values(EXAMPLES.carrusel) }).errors, []);
  });

  it("arregla listas como texto, números con coma, sí/no como texto y elementos sueltos", () => {
    const c = cleanSpec("reel", {
      titulo: " T ",
      caption: 5,
      escenas: JSON.stringify([
        { tipo: "barras", titulo: 2026, barras: [{ titulo: "A", valor: "85,7", etiqueta: 85.7 }], locucion: "x", html: "<script>" },
        { tipo: "chat", pregunta: "P", respuestas: ["Suelta", { titulo: "B", ok: "true" }] },
        { tipo: "comparacion", titulo: "C", antes: "Uno", despues: [{ titulo: "Dos" }, null] },
        { tipo: "constructor", titulo: "x" },
        null,
      ]),
    });
    assert.deepEqual(c, {
      titulo: "T",
      caption: "5",
      escenas: [
        { tipo: "barras", titulo: "2026", barras: [{ titulo: "A", valor: 85.7, etiqueta: "85.7" }], locucion: "x" },
        { tipo: "chat", pregunta: "P", respuestas: [{ titulo: "Suelta" }, { titulo: "B", ok: true }] },
        { tipo: "comparacion", titulo: "C", antes: ["Uno"], despues: ["Dos"] },
        { tipo: "constructor" },
        { tipo: "" },
      ],
    });
    assert.ok(checkSpec("reel", c).errors.length > 3, "lo que falta lo dice la validación, sin romperse");
    for (const raw of [{}, { slides: "no es una lista" }, { slides: {} }]) assert.ok(checkSpec("carrusel", cleanSpec("carrusel", raw)).errors.length);
    assert.deepEqual(cleanDatos('[{"dato":"a","fuente":"F1","cita":"b"},{"cita":"sin dato"},7]'), [{ dato: "a", fuente: "F1", cita: "b" }]);
    assert.deepEqual(cleanDatos("nada"), []);
  });

  it("reconoce el tipo con tilde, con el nombre del otro formato o por sus campos, pero no se lo inventa", () => {
    const types = (kind: DraftKind, parts: unknown[]) => ((cleanSpec(kind, { [kind === "reel" ? "escenas" : "slides"]: parts })[kind === "reel" ? "escenas" : "slides"] ?? []) as { tipo: string }[]).map((p) => p.tipo);
    assert.deepEqual(types("reel", [{ tipo: "Comparación" }, { tipo: "móvil" }, { tipo: "cronología" }, { tipo: "lista" }, { tipo: "portada" }, { boton: "Pide" }, { hitos: [] }]), ["comparacion", "movil", "cronologia", "tarjetas", "gancho", "cta", "cronologia"]);
    assert.deepEqual(types("carrusel", [{ tipo: "tarjetas" }, { tipo: "gancho" }, { cifra: "8 %" }]), ["lista", "portada", "dato"]);
    assert.deepEqual(types("reel", [{ tipo: "explosión", boton: "x" }, { titulo: "solo título" }, { boton: "" }]), ["explosión", "", ""]);
    assert.match(checkSpec("reel", cleanSpec("reel", { escenas: [{ tipo: "explosión" }] })).errors.join(), /tipo «explosión» no válido/);
  });

  it("entiende cuántas slides o escenas se piden y, si hay dudas, no obliga", () => {
    assert.equal(requestedParts("carrusel", "Hazme un carrusel de 4 slides con nuestro método en 4 fases"), 4);
    assert.equal(requestedParts("carrusel", "Con CINCO diapositivas, por favor"), 5);
    assert.equal(requestedParts("reel", "un reel con 6 escenas"), 6);
    assert.equal(requestedParts("reel", "un reel de 4 slides"), null, "las slides son del carrusel");
    for (const m of ["entre 5 y 7 slides", "5-7 slides", "5 o 6 slides", "máximo 6 slides", "unas 6 slides", "uno de 4 slides y otro de 6 slides", "cambia la slide 4", "cambia las 3 slides del final", "las 3 primeras slides", "2 slides", "40 slides", "8 preguntas"])
      assert.equal(requestedParts("carrusel", m), null, m);
  });

  it("enseña un ejemplo del tipo que falla, pero no para los fallos de longitud", () => {
    const bad = cleanSpec("reel", { titulo: "t", caption: "c", escenas: [{ tipo: "gancho", titulo: "x".repeat(120), locucion: "a" }, { tipo: "tarjetas", titulo: "x", locucion: "a" }, { tipo: "cta", titulo: "x", boton: "b", locucion: "a" }] });
    const { errors } = checkSpec("reel", bad);
    assert.deepEqual(examplesFor("reel", bad, errors), [EXAMPLES.reel.tarjetas]);
  });
});

describe("guiones por aprobar", () => {
  it("cada edición sube la versión y una edición sobre una versión antigua no entra", async () => {
    const store = new SqliteStore(":memory:");
    const d = await create(store);
    assert.deepEqual([d.version, d.status, d.review], [1, "pendiente", null]);
    const e = (await store.editDraft(d.id, 1, { ...content, title: "Nuevo", updated_by: "usuario" }))!;
    assert.deepEqual([e.version, e.title, e.updated_by, e.evidence.length], [2, "Nuevo", "usuario", 1]);
    assert.equal(await store.editDraft(d.id, 1, content), null, "otra ventana tenía la versión 1");
    assert.equal((await store.getDraft(d.id))!.title, "Nuevo");
  });

  it("solo se monta la versión aprobada y solo una vez", async () => {
    const store = new SqliteStore(":memory:");
    const d = await create(store);
    await store.editDraft(d.id, 1, content);
    assert.equal(await store.moveDraft(d.id, 1, ["pendiente", "error"], "montando"), false, "se aprobó una versión que ya cambió");
    const both = await Promise.all([store.moveDraft(d.id, 2, ["pendiente", "error"], "montando"), store.moveDraft(d.id, 2, ["pendiente", "error"], "montando")]);
    assert.deepEqual(both.sort(), [false, true], "doble clic");
    assert.equal(await store.editDraft(d.id, 2, content), null, "no se edita mientras se monta");
    assert.equal(await store.recoverDrafts(), 1);
    const after = (await store.getDraft(d.id))!;
    assert.equal(after.status, "error");
    assert.match(after.error!, /interrumpió/);
    assert.equal(await store.moveDraft(d.id, 2, ["pendiente", "error"], "montando"), true, "se puede reintentar");
  });

  it("una comprobación atrasada no vale para una versión nueva", async () => {
    const store = new SqliteStore(":memory:");
    const d = await create(store);
    const { review } = await reviewDraft({ ...d, brand, today: "2026-11-29", rules: [], model: "deepseek-flash", chat: ok });
    await store.editDraft(d.id, 1, content);
    await store.saveDraftReview(d.id, review);
    assert.equal((await store.getDraft(d.id))!.review, null);
    assert.equal(isClean({ version: 2, review }), false);
    assert.equal(isClean({ version: 1, review }), true);
    assert.equal(isClean({ version: 1, review: { ...review, lupa: "no_pudo" } }), false, "sin Lupa no se da por comprobado");
    assert.equal(isClean({ version: 1, review: null }), false);
  });

  it("comprueba los datos con el código y con Lupa, y suma lo que cuesta", async () => {
    const withPrice = { ...spec, slides: [slides[0], { tipo: "dato" as const, cifra: "490 €", texto: "Auditoría con plan" }, slides[2]] };
    const base = { kind: "carrusel" as DraftKind, spec: withPrice, evidence, version: 3, brand, today: "2026-11-29", rules: [], model: "deepseek-flash", chat: ok };
    const none = await reviewDraft({ ...base, datos: [] });
    assert.deepEqual(none.review.problemas.map((p) => [p.tipo, p.donde]), [["sin_fuente", "Slide 2, cifra"]]);
    const good = await reviewDraft({ ...base, datos: [{ dato: "Cuesta 490 €", fuente: "F1", cita: "cuesta 490 € en España" }] });
    assert.deepEqual([good.review.problemas, good.review.datos[0].estado, good.review.version], [[], "respaldado", 3]);
    assert.ok(good.cost > 0);
  });

  it("al montar guarda la pieza o el error, y apunta el coste en su encargo", async () => {
    const store = new SqliteStore(":memory:");
    const thread = await store.createThread({ title: "t", brand: "elevatec" });
    const run = await store.createRun(thread.id, {}, "x");
    const reel = { titulo: "R", caption: "c", escenas: [EXAMPLES.reel.gancho, EXAMPLES.reel.pasos, EXAMPLES.reel.cta] };
    const d = await store.createDraft({ title: "R", spec: reel, datos: [], evidence: [], updated_by: "musa", brand: "elevatec", kind: "reel", run_id: run.id, thread_id: thread.id });
    const builders = { carrusel: async () => ({ id: "c" }), reel: async () => ({ info: { id: "pieza-1" }, costUsd: 0.01 }) };
    await buildDraft(store, d, brand, builders);
    assert.deepEqual([(await store.getDraft(d.id))!.status, (await store.getDraft(d.id))!.piece_id], ["montado", "pieza-1"]);
    assert.equal((await store.getRun(run.id))!.cost_usd, 0.01);
    await buildDraft(store, d, brand, { ...builders, reel: async () => { throw new Error("sin ffmpeg"); } });
    const failed = (await store.getDraft(d.id))!;
    assert.deepEqual([failed.status, failed.error], ["error", "sin ffmpeg"]);
    const events = (await store.listRunEvents(run.id)).filter((e) => e.name === "montar_pieza");
    assert.deepEqual(events.map((e) => e.ok), [true, false]);
    await store.deleteThread(thread.id);
    assert.ok(await store.getDraft(d.id), "borrar la conversación no borra el guion");
    await buildDraft(store, failed, brand, builders);
    assert.equal((await store.getDraft(d.id))!.status, "montado", "se monta aunque ya no exista el encargo");
  });

  it("reconoce el guion que se está corrigiendo, sin pisar otros ni lo que ha editado la persona", async () => {
    const d = { id: "a", kind: "carrusel", title: "Guía de visibilidad en IA", status: "pendiente", updated_by: "musa" } as Draft;
    assert.equal(sameDraft([d], "carrusel", "Guía de visibilidad en IA (corregida)")?.id, "a");
    assert.equal(sameDraft([d], "carrusel", "Precios de automatización"), null);
    assert.equal(sameDraft([d], "reel", d.title), null);
    assert.equal(sameDraft([{ ...d, updated_by: "usuario" }], "carrusel", d.title), null);
    assert.equal(sameDraft([{ ...d, status: "montado" }], "carrusel", d.title), null);
  });

  it("las listas y el editor no llevan el texto entero de las fuentes", async () => {
    const store = new SqliteStore(":memory:");
    const d = await create(store);
    for (const view of [draftSummary(d), draftDetail(d)]) assert.ok(!JSON.stringify(view).includes("cuesta 490"));
    assert.deepEqual([draftSummary(d).partes, draftSummary(d).problemas, draftSummary(d).comprobado], [3, null, false]);
    assert.equal((await store.listDrafts({ brand: "otra" })).length, 0);
    assert.equal((await store.listDrafts({ brand: "elevatec" })).length, 1);
  });
});
