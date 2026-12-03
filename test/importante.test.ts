import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { brandBySlug } from "../src/config.ts";
import type { ChatFn, DsMessage, DsResult } from "../src/deepseek.ts";
import { buildDraft, EXAMPLES, reviewDraft } from "../src/drafts.ts";
import type { Evidence } from "../src/evidence.ts";
import { checkFacts, nearbyFigures, pieceTexts } from "../src/factcheck.ts";
import { normalizeUsername } from "../src/instagram-analysis.ts";
import { looksEnglish } from "../src/engine.ts";
import { reviewReply } from "../src/learning.ts";
import { runToEnd, startTurn } from "../src/runner.ts";
import { SqliteStore } from "../src/store.ts";

const brand = brandBySlug("elevatec");
const usage = { prompt_tokens: 50_000, completion_tokens: 1_500 };
const ev = (id: string, texto: string, tipo: Evidence["tipo"] = "pagina"): Evidence => ({ id, tipo, titulo: id, url: `https://e.com/${id}`, texto });

describe("Lupa no da falsos avisos", () => {
  const table = ev("F1", "Canal | Visitas | Cuota\nBúsqueda orgánica | 1.200.000 | 50,8%\nDirecto | 400.000 | 17,1%\nRedes sociales | 90.000 | 3,8%");

  it("acepta una cifra de una tabla aunque la cita no sea literal, pero no una cifra que no está", () => {
    assert.ok(nearbyFigures("La búsqueda orgánica es el 50,8 % de las visitas", table.texto));
    assert.equal(nearbyFigures("La búsqueda orgánica es el 60,8 % de las visitas", table.texto), false);
    assert.equal(nearbyFigures("Las redes sociales son el 50,8 % de las visitas de pago", table.texto), false, "la cifra está, pero junto a otras palabras");
    const r = checkFacts([{ donde: "Slide 2, cifra", texto: "50,8 %" }], [{ dato: "La búsqueda orgánica es el 50,8 % de las visitas", fuente: "F1", cita: "Búsqueda orgánica: 50,8 %" }], [table]);
    assert.deepEqual(r.problemas, []);
    assert.equal(r.datos[0].estado, "sin_revisar");
  });

  it("las fechas del campo «fuente» no son cifras sin respaldo, y los decimales salen con coma", () => {
    const texts = pieceTexts({ slides: [{ tipo: "dato", cifra: "40,2 %", texto: "Algo", fuente: "TechCrunch, 01/12/2026" }] }, "Slide");
    const r = checkFacts(texts, [], []);
    assert.equal(r.problemas.length, 1);
    assert.match(r.problemas[0].texto, /La cifra 40,2 no tiene/);
    assert.equal(r.problemas[0].donde, "Slide 1, cifra");
  });

  it("la revisión de la respuesta conoce los servicios de la marca y respeta los datos de la persona", async () => {
    const seen: DsMessage[][] = [];
    const chat: ChatFn = async (req) => {
      seen.push(req.messages);
      return { message: { role: "assistant", content: '{"aprobada":true,"problemas":[]}' }, usage, model: "deepseek-flash", finishReason: "stop" };
    };
    await reviewReply(chat, { model: "deepseek-flash", brand, today: "2026-12-03", rules: [], request: "Post con un 30 % de descuento", brandFacts: "Servicios: e-commerce Shopify", reports: [], reply: "Hacemos Shopify", truncated: false });
    const system = String(seen[0][0].content);
    assert.match(system, /e-commerce Shopify/);
    assert.match(system, /da la persona en su PETICIÓN[^.]*descuento/);
  });
});

describe("el gasto de IA se apunta entero", () => {
  const broken: ChatFn = async () => ({ message: { role: "assistant", content: "no es json" }, usage, model: "deepseek-flash", finishReason: "stop" });

  it("cuenta las revisiones de Lupa aunque su respuesta no se pueda leer", async () => {
    const r = await reviewReply(broken, { model: "deepseek-flash", brand, today: "2026-12-03", rules: [], request: "x", reports: [], reply: "y", truncated: false });
    assert.deepEqual([r.skipped, r.usage.prompt_tokens], [true, 50_000]);
    const d = await reviewDraft({ kind: "carrusel", spec: { titulo: "T", caption: "C", slides: [EXAMPLES.carrusel.portada, EXAMPLES.carrusel.lista, EXAMPLES.carrusel.cta] }, datos: [{ dato: "Cuesta 490 €", fuente: "F1", cita: "cuesta 490 €" }], evidence: [ev("F1", "La auditoría cuesta 490 € en España")], version: 1, brand, today: "2026-12-03", rules: [], model: "deepseek-flash", chat: broken });
    assert.equal(d.review.lupa, "no_pudo");
    assert.ok(d.cost > 0);
  });

  it("un reel que falla a medio montar apunta lo que costó la voz", async () => {
    const store = new SqliteStore(":memory:");
    const t = await store.createThread({ title: "t", brand: "elevatec" });
    const run = await store.createRun(t.id, {}, "x");
    const d = await store.createDraft({ title: "R", spec: { titulo: "R", caption: "c", escenas: [EXAMPLES.reel.gancho, EXAMPLES.reel.pasos, EXAMPLES.reel.cta] }, datos: [], evidence: [], updated_by: "musa", brand: "elevatec", kind: "reel", run_id: run.id });
    await buildDraft(store, d, brand, { carrusel: async () => ({ id: "c" }), reel: async () => { throw Object.assign(new Error("sin ffmpeg"), { cost: 0.012 }); } });
    assert.equal((await store.getRun(run.id))!.cost_usd, 0.012);
  });

  it("reparte el gasto por agente y por herramienta", async () => {
    const store = new SqliteStore(":memory:");
    const t = await store.createThread({ title: "t", brand: "elevatec" });
    const run = await store.createRun(t.id, {}, "x");
    const add = store.db.prepare("INSERT INTO agent_run_events (run_id, step, seq, agent, kind, name, cost_usd, created_at) VALUES (?,?,?,?,?,?,?,'')");
    add.run(run.id, 0, 0, "atlas", "modelo", "m", 0.002);
    add.run(run.id, 1, 0, "musa", "modelo", "m", 0.005);
    add.run(run.id, 1, 1, "musa", "herramienta", "crear_reel", 0.001);
    add.run(run.id, 2, 0, "radar", "herramienta", "noticias", 0);
    const b = await store.spendBreakdown("2000-01-01");
    assert.deepEqual(b.agentes.map((x) => x.agente), ["musa", "atlas"]);
    assert.deepEqual(b.herramientas, [{ herramienta: "crear_reel", usos: 1, coste_usd: 0.001 }]);
  });
});

describe("volver a una versión anterior", () => {
  it("cada versión guarda sus fuentes y se pueden recuperar", async () => {
    const store = new SqliteStore(":memory:");
    const spec = { titulo: "T", caption: "C", slides: [EXAMPLES.carrusel.portada, EXAMPLES.carrusel.lista, EXAMPLES.carrusel.cta] };
    const d = await store.createDraft({ title: "T", spec, datos: [], evidence: [ev("F3", "Dato de F3")], updated_by: "musa", brand: "elevatec", kind: "carrusel" });
    await store.editDraft(d.id, 1, { title: "T", spec, datos: [], evidence: [ev("F4", "Otro")], updated_by: "musa" });
    assert.deepEqual((await store.draftVersionEvidence(d.id, 1))!.map((e) => e.id), ["F3"]);
    assert.deepEqual((await store.draftVersionEvidence(d.id, 2))!.map((e) => e.id), ["F4"]);
    assert.equal(await store.draftVersionEvidence(d.id, 9), null);
  });
});

describe("enlaces de Instagram", () => {
  it("una publicación, un reel o un nombre imposible no son una cuenta", () => {
    for (const bad of ["https://www.instagram.com/p/ABC123/", "https://instagram.com/reel/xyz", "instagram.com/stories/abc", "..", "_.", ".abc", "abc.", "a..b"]) assert.equal(normalizeUsername(bad), null, bad);
    assert.equal(normalizeUsername("https://www.instagram.com/elevatectechlearn/?hl=es"), "elevatectechlearn");
    assert.equal(normalizeUsername("@Demo_GEO_Lab "), "demo_geo_lab");
    assert.equal(normalizeUsername("reel"), "reel", "escrito a mano sí puede ser una cuenta");
  });
});

describe("encargos con duración e idioma", () => {
  const say = (content: string): DsResult["message"] => ({ role: "assistant", content });
  const call = (name: string, args: unknown): DsResult["message"] => ({ role: "assistant", content: null, tool_calls: [{ id: name, type: "function", function: { name, arguments: JSON.stringify(args) } }] });

  it("Musa recibe desde el principio los caracteres que caben en la duración pedida", async () => {
    const store = new SqliteStore(":memory:");
    const seen: DsMessage[][] = [];
    const replies = [call("pedir_a_agente", { agente: "musa", encargo: "Reel corto" }), say("Ideas"), say("Listo")];
    const chat: ChatFn = async (req) => {
      seen.push(req.messages);
      return { message: replies.shift() ?? say("fin"), usage, model: "deepseek-flash", finishReason: "stop" };
    };
    const { runId } = await startTurn(store, { brand: "elevatec", text: "Hazme un reel de unos 20 segundos sobre el método" });
    await runToEnd(store, runId, { chat, review: false, suggest: false });
    const musa = seen.find((m) => String(m[0].content).startsWith("Eres Musa"))!;
    assert.match(String(musa[1].content), /Duración pedida: unos 20 s\. La locución entera tiene que sumar unos 248 caracteres con 4 escenas, 242 caracteres con 5 escenas/);
  });

  it("reconoce cuándo le escriben en inglés", () => {
    assert.ok(looksEnglish("Write a short LinkedIn post (about 80 words) announcing our free AI visibility audit."));
    assert.ok(looksEnglish("Make a reel about our method"));
    for (const es of ["Escribe un post de LinkedIn sobre el CTO externo", "Hazme un reel sobre the AI Act", "ok", "Post para LinkedIn"]) assert.equal(looksEnglish(es), false, es);
  });

  it("Atlas contesta en el idioma de la persona", async () => {
    const store = new SqliteStore(":memory:");
    let system = "";
    const chat: ChatFn = async (req) => {
      system ||= String(req.messages[0].content);
      return { message: say("Hi"), usage, model: "deepseek-flash", finishReason: "stop" };
    };
    const { runId } = await startTurn(store, { brand: "elevatec", text: "Write a LinkedIn post" });
    await runToEnd(store, runId, { chat, review: false, suggest: false });
    assert.match(system, /Responde en el idioma en que te escribe la persona/);
    assert.match(system, /IMPORTANTE: la persona te escribe en inglés/);
  });
});

describe("detalles menores", () => {
  it("«Fuente:» no sale dos veces", async () => {
    const { cleanSpec } = await import("../src/drafts.ts");
    const { slideHtml } = await import("../src/pieces.ts");
    const spec = cleanSpec("carrusel", { titulo: "T", caption: "C", slides: [EXAMPLES.carrusel.portada, { tipo: "dato", cifra: "0,664", texto: "x", fuente: "Fuente: Ahrefs" }, EXAMPLES.carrusel.cta] });
    assert.equal((spec.slides![1] as { fuente?: string }).fuente, "Ahrefs");
    const html = slideHtml({ ...spec, slides: [spec.slides![0], { ...spec.slides![1], fuente: "fuentes: Ahrefs" } as never, spec.slides![2]] } as never, 1, brand, "");
    assert.match(html, /Fuente: Ahrefs/);
    assert.doesNotMatch(html, /Fuente: fuentes/i);
  });

  it("no acepta fechas de publicación imposibles ni futuras", async () => {
    const { checkPieceState } = await import("../src/studio.ts");
    for (const bad of ["2026-02-31", "2026-04-31", "2030-01-01"]) assert.ok(checkPieceState({ status: "publicada", published_on: bad }), bad);
    assert.equal(checkPieceState({ status: "publicada", published_on: "2026-02-28" }), null);
    assert.equal(checkPieceState({ status: "publicada", published_on: "2024-02-29" }), null);
  });

  it("las miniaturas se hacen una vez y, si falla ffmpeg, se usa la imagen original", async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { pieceThumb } = await import("../src/pieces.ts");
    const root = mkdtempSync(join(tmpdir(), "mini-"));
    try {
      mkdirSync(join(root, "elevatec", "p1"), { recursive: true });
      writeFileSync(join(root, "elevatec", "p1", "01.png"), "png");
      const calls: string[][] = [];
      const ok = async (_: "ffmpeg", args: string[]) => { calls.push(args); writeFileSync(args.at(-1)!, "jpg"); return ""; };
      assert.match(String(await pieceThumb("elevatec", "p1", "01.png", ok, root)), /_mini.01\.jpg$/);
      await pieceThumb("elevatec", "p1", "01.png", ok, root);
      assert.equal(calls.length, 1, "la segunda vez ya está hecha");
      assert.equal(await pieceThumb("elevatec", "p1", "02.png", ok, root), null, "no existe");
      assert.equal(await pieceThumb("elevatec", "p1", "../x.png", ok, root), null);
      rmSync(join(root, "elevatec", "p1", "_mini"), { recursive: true });
      assert.equal(await pieceThumb("elevatec", "p1", "01.png", async () => { throw new Error("sin ffmpeg"); }, root), null);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("una sola duración para los reels", () => {
  it("el guion, el Estudio y la vista previa dan los mismos segundos", async () => {
    const { estimateDuration, voiceBudget } = await import("../src/reels.ts");
    const { preview } = await import("../src/studio.ts");
    for (const escenas of [
      [EXAMPLES.reel.gancho, EXAMPLES.reel.pasos, EXAMPLES.reel.frase, EXAMPLES.reel.cta],
      [EXAMPLES.reel.gancho, EXAMPLES.reel.dato, EXAMPLES.reel.web, EXAMPLES.reel.tarjetas, EXAMPLES.reel.cta].map((e) => ({ ...e, locucion: `${e.locucion} ${"Una frase más para alargar la locución.".repeat(2)}` })),
    ]) {
      const r = preview("reel", { titulo: "T", caption: "C", escenas } as never, brand);
      assert.ok(r.tipo === "reel");
      assert.ok(Math.abs(r.total - estimateDuration(escenas)) <= 1, `${r.total} frente a ${estimateDuration(escenas)}`);
    }
    // Con los caracteres que dice voiceBudget, sale la duración pedida.
    for (const n of [4, 5, 6]) {
      const escenas = Array.from({ length: n }, () => ({ locucion: "x".repeat(Math.round(voiceBudget(25, n) / n)) }));
      assert.ok(Math.abs(estimateDuration(escenas) - 25) <= 1, String(n));
    }
  });

  it("el título interno no repite la duración ni el número de slides", async () => {
    const { cleanSpec } = await import("../src/drafts.ts");
    for (const [t, want] of [["Nuestro método en 4 fases (reel 20 s)", "Nuestro método en 4 fases"], ["Precios (6 slides)", "Precios"], ["Qué es (25-35 s)", "Qué es"], ["Las 3 claves (de 2026)", "Las 3 claves (de 2026)"]])
      assert.equal(cleanSpec("reel", { titulo: t }).titulo, want, t);
  });
});
