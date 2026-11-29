import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ChatFn, DsMessage, DsResult } from "../src/deepseek.ts";
import { EXAMPLES } from "../src/drafts.ts";
import { runToEnd, startTurn } from "../src/runner.ts";
import { SqliteStore } from "../src/store.ts";
import { parseToolArgs } from "../src/toolargs.ts";
import { excerptAround } from "../src/web.ts";

const usage = { prompt_tokens: 100, completion_tokens: 10 };
const call = (name: string, args: unknown, id = name): DsResult["message"] => ({ role: "assistant", content: null, tool_calls: [{ id, type: "function", function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) } }] });
const say = (content: string): DsResult["message"] => ({ role: "assistant", content });
const isFactCheck = (messages: DsMessage[]) => String(messages[0].content).startsWith("Eres Lupa, la verificadora");

/** Responde por orden a los agentes y aparte a la comprobación de datos de Lupa. */
function script(replies: (DsResult["message"] | ((messages: DsMessage[]) => DsResult["message"]))[], facts: string[], finish: string[] = []) {
  const seen: DsMessage[][] = [];
  const chat: ChatFn = async (req) => {
    if (isFactCheck(req.messages)) return { message: say(facts.shift() ?? '{"datos":[],"otros":[]}'), usage, model: "deepseek-flash", finishReason: "stop" };
    seen.push(req.messages);
    const next = replies.shift();
    if (!next) throw new Error("sin más respuestas");
    return { message: typeof next === "function" ? next(req.messages) : next, usage, model: "deepseek-flash", finishReason: finish.shift() ?? "stop" };
  };
  return { chat, seen };
}
const opts = { review: false, suggest: false };
const lastTool = (m: DsMessage[]) => String([...m].reverse().find((x) => x.role === "tool")?.content ?? "");
const slides = (cifra = "490 €") => [EXAMPLES.carrusel.portada, { tipo: "dato", cifra, texto: "Auditoría con plan" }, EXAMPLES.carrusel.cta];
const piece = (extra = {}) => ({ titulo: "Precio de la auditoría", caption: "Texto #GEO", slides: slides(), datos: [], ...extra });

describe("argumentos de las herramientas", () => {
  it("arregla lo que no cambia el contenido", () => {
    for (const [raw, want] of [
      ['{"a":1,}', { a: 1 }],
      ['```json\n{"a":[1,2,],"b":"x, ]"}\n```', { a: [1, 2], b: "x, ]" }],
      ['{"a":"línea 1\nlínea 2","b":"dijo \\"hola\\",}"}', { a: "línea 1\nlínea 2", b: 'dijo "hola",}' }],
      ['"{\\"a\\":1}"', { a: 1 }],
      ["", {}],
    ] as const) {
      const r = parseToolArgs(raw);
      assert.ok(r.ok, raw);
      assert.deepEqual(r.args, want);
    }
  });

  it("explica lo que no se puede arreglar y nunca completa una llamada cortada", () => {
    const bad = parseToolArgs('{"titulo": "Hola" "caption": "x"}', { required: ["titulo", "caption"] });
    assert.ok(!bad.ok && /Falla cerca de/.test(bad.error) && /Campos obligatorios: titulo, caption/.test(bad.error), JSON.stringify(bad));
    const cut = parseToolArgs('{"slides":[{"tipo":"portada"},', { truncated: true });
    assert.ok(!cut.ok && /se cortó por longitud/.test(cut.error));
    for (const raw of ["[1]", "null", "7"]) assert.equal(parseToolArgs(raw).ok, false, raw);
  });

  it("busca dentro de una página larga y enseña el contexto literal", () => {
    const text = `${"relleno ".repeat(2000)}Artículo 50. Obligaciones de transparencia de los responsables. ${"final ".repeat(2000)}`;
    const out = excerptAround(text, "artículo 50 transparencia", 3000);
    assert.match(out, /Artículo 50\. Obligaciones de transparencia de los responsables\./);
    assert.ok(out.length <= 3100);
    assert.equal(excerptAround("corto", "nada", 3000), "corto");
    assert.equal(excerptAround(text, "", 100).length, 101);
    assert.match(excerptAround(text, "inexistente", 100), /^relleno/);
  });
});

describe("del encargo al guion por aprobar", () => {
  it("Musa cita lo que leyó otro agente, se comprueba y queda pendiente sin montar nada", async () => {
    const store = new SqliteStore(":memory:");
    const { chat, seen } = script(
      [
        call("pedir_a_agente", { agente: "pluma", encargo: "Busca el precio" }),
        call("consultar_biblioteca", { consulta: "precio auditoría GEO con plan de acción 490" }),
        say("La auditoría cuesta 490 €"),
        call("pedir_a_agente", { agente: "musa", encargo: "Haz un carrusel con el precio: 490 €" }),
        call("ver_fuentes", { busca: "490 auditoría" }),
        (m) => {
          const f = (JSON.parse(lastTool(m).split("\n(Fuentes")[0]) as { fuentes: { id: string; extracto: string }[] }).fuentes.find((x) => /490/.test(x.extracto))!;
          const at = f.extracto.indexOf("490");
          const cita = f.extracto.slice(Math.max(0, f.extracto.lastIndexOf(" ", at - 20) + 1), at + 5).trim();
          return call("crear_carrusel", piece({ datos: [{ dato: "La auditoría cuesta 490 €", fuente: f.id, cita }] }));
        },
        say("Guion listo"),
        say("Aquí tienes el guion"),
      ],
      ['{"datos":[{"n":1,"veredicto":"respaldado","motivo":"ok"}],"otros":[]}'],
    );
    const { runId, threadId } = await startTurn(store, { brand: "elevatec", text: "Hazme un carrusel con el precio de la auditoría" });
    const r = await runToEnd(store, runId, { chat, ...opts });
    assert.equal(r.status, "done", r.error);
    const [d] = await store.listDrafts();
    assert.deepEqual([d.status, d.version, d.piece_id, d.run_id, d.thread_id], ["pendiente", 1, null, runId, threadId]);
    assert.deepEqual(d.review!.problemas, []);
    assert.equal(d.review!.datos[0].estado, "respaldado");
    assert.match(d.review!.datos[0].url!, /^https:\/\/elevatectechlearn\.com/);
    assert.ok(d.evidence.some((e) => e.tipo === "usuario"), "lo que escribió la persona también vale como fuente");
    const saved = seen.map(lastTool).find((t) => t.includes('"guardado":true'))!;
    assert.match(saved, /#guion\/[\w-]+/);
    assert.match(saved, /todavía no está montado/);
    const answer = (await store.listMessages(threadId)).at(-1)!;
    assert.deepEqual(answer.meta.drafts, [{ id: d.id, tipo: "carrusel", titulo: "Precio de la auditoría" }]);
  });

  it("Musa recibe lo que escribió la persona, literal, y lo puede citar; los demás agentes solo ven su encargo", async () => {
    const store = new SqliteStore(":memory:");
    const { chat, seen } = script(
      [
        call("pedir_a_agente", { agente: "pluma", encargo: "Un texto" }),
        say("texto"),
        call("pedir_a_agente", { agente: "musa", encargo: "Carrusel del webinar" }),
        (m) => {
          const task = String(m.find((x) => x.role === "user")?.content);
          const [, id, text] = task.match(/(F\d+): «(.*)»/)!;
          return call("crear_carrusel", piece({ slides: [EXAMPLES.carrusel.portada, { tipo: "dato", cifra: "40 plazas", texto: "Webinar gratuito" }, EXAMPLES.carrusel.cta], datos: [{ dato: "40 plazas", fuente: id, cita: text }] }));
        },
        say("Hecho"),
        say("Listo"),
      ],
      ['{"datos":[{"n":1,"veredicto":"respaldado"}],"otros":[]}'],
    );
    const { runId } = await startTurn(store, { brand: "elevatec", text: "Anuncia nuestro webinar con 40 plazas" });
    await runToEnd(store, runId, { chat, ...opts });
    const [d] = await store.listDrafts();
    assert.deepEqual([d.review!.problemas, d.review!.datos[0].titulo], [[], "Lo que ha escrito la persona"]);
    assert.ok(!String(seen[1][1].content).includes("40 plazas"), "Pluma solo ve su encargo");
  });

  it("un dato sin fuente vuelve a Musa una vez; la corrección usa el mismo guion y a la tercera se queda como está", async () => {
    const store = new SqliteStore(":memory:");
    const bad = call("crear_carrusel", piece({ slides: slides("87 %") }));
    const { chat, seen } = script(
      [call("pedir_a_agente", { agente: "musa", encargo: "Carrusel" }), bad, call("crear_carrusel", piece({ slides: slides("88 %") })), call("crear_carrusel", piece({ slides: slides("89 %") })), say("Hecho"), say("Listo")],
      [],
    );
    const { runId } = await startTurn(store, { brand: "elevatec", text: "Hazme un carrusel" });
    await runToEnd(store, runId, { chat, ...opts });
    const drafts = await store.listDrafts();
    assert.equal(drafts.length, 1, "no crea un guion por intento");
    assert.equal(drafts[0].version, 2);
    assert.match(JSON.stringify(drafts[0].spec), /88 %/);
    assert.deepEqual(drafts[0].review!.problemas.map((p) => p.tipo), ["sin_fuente"], "el fallo queda a la vista de quien aprueba");
    const results = seen.map(lastTool);
    assert.ok(results.some((t) => /La cifra 87 no tiene/.test(t) && /una sola vez/.test(t)));
    assert.ok(results.some((t) => /No lo rehagas más/.test(t)));
    assert.ok(results.some((t) => /ya has guardado 2 versiones, y la 2 tiene tus últimos cambios/.test(t)));
  });

  it("si Atlas pide después otra corrección, Musa puede guardarla, con un tope en todo el encargo", async () => {
    const store = new SqliteStore(":memory:");
    const ask = (id: string) => call("pedir_a_agente", { agente: "musa", encargo: "Corrige" }, id);
    let n = 80;
    const save = () => (): DsResult["message"] => call("crear_carrusel", piece({ slides: slides(`${n++} %`) }), `s${n}`);
    const { chat, seen } = script(
      [ask("a"), save(), save(), save(), say("1"), ask("b"), save(), save(), say("2"), ask("c"), save(), say("3"), say("Listo")],
      [],
    );
    const { runId } = await startTurn(store, { brand: "elevatec", text: "Hazme un carrusel" });
    const r = await runToEnd(store, runId, { chat, ...opts });
    assert.equal(r.status, "done", r.error);
    const drafts = await store.listDrafts();
    assert.deepEqual([drafts.length, drafts[0].version], [1, 4]);
    assert.match(JSON.stringify(drafts[0].spec), /84 %/, "queda la última corrección que pidió Atlas");
    assert.equal(new Set(seen.map(lastTool).filter((t) => /Esta llamada no ha cambiado nada/.test(t))).size, 2);
  });

  it("no se guarda un guion con huecos y Atlas no puede pedir correcciones sin fin", async () => {
    const store = new SqliteStore(":memory:");
    const ask = (id: string) => call("pedir_a_agente", { agente: "musa", encargo: "Otra vez" }, id);
    const gap = [EXAMPLES.carrusel.portada, EXAMPLES.carrusel.lista, { ...EXAMPLES.carrusel.cta, texto: "Apúntate en [ENLACE]" }];
    const { chat, seen } = script(
      [ask("a"), call("crear_carrusel", piece({ slides: gap })), call("crear_carrusel", piece({ slides: [gap[0], gap[1], EXAMPLES.carrusel.cta] })), say("1"), ask("b"), say("2"), ask("c"), say("3"), ask("d"), say("Entrego lo que hay")],
      [],
    );
    const { runId, threadId } = await startTurn(store, { brand: "elevatec", text: "Hazme un carrusel" });
    const r = await runToEnd(store, runId, { chat, ...opts });
    assert.deepEqual([r.status, r.reply], ["done", "Entrego lo que hay"]);
    assert.ok(seen.map(lastTool).some((t) => /hueco sin rellenar \(«\[ENLACE\]»\)/.test(t)));
    assert.ok(seen.map(lastTool).some((t) => /Ya le has hecho 3 encargos a Musa/.test(t) && /#guion\//.test(t)));
    assert.equal((await store.listDrafts())[0].version, 1);

    // Si el encargo se corta, el guion guardado se sigue viendo en la respuesta.
    const run = await store.createRun(threadId, { ...((await store.getRun(runId))!.state as object), stack: [{}] }, "x");
    await store.updateRun(run.id, { steps: 999 });
    assert.equal((await runToEnd(store, run.id, { chat, ...opts })).status, "failed");
    const last = (await store.listMessages(threadId)).at(-1)!;
    assert.match(last.content, /sigue disponible/);
    assert.equal((last.meta.drafts as unknown[]).length, 1);
  });

  it("si la persona pide un número de slides, no se guarda con otro", async () => {
    const store = new SqliteStore(":memory:");
    const three = [EXAMPLES.carrusel.portada, EXAMPLES.carrusel.lista, EXAMPLES.carrusel.cta];
    const { chat, seen } = script(
      [call("pedir_a_agente", { agente: "musa", encargo: "Carrusel" }), call("crear_carrusel", piece({ slides: three })), call("crear_carrusel", piece({ slides: [three[0], three[1], EXAMPLES.carrusel.frase, three[2]] })), say("Hecho"), say("Listo")],
      [],
    );
    const { runId } = await startTurn(store, { brand: "elevatec", text: "Hazme un carrusel de 4 slides" });
    await runToEnd(store, runId, { chat, ...opts });
    assert.ok(seen.map(lastTool).some((t) => /pidió 4 slides en total y hay 3/.test(t)));
    assert.deepEqual((await store.listDrafts()).map((d) => [d.version, d.spec.slides!.length]), [[1, 4]]);
  });

  it("los fallos de formato llegan con un ejemplo y los argumentos rotos, con la explicación", async () => {
    const store = new SqliteStore(":memory:");
    const { chat, seen } = script(
      [
        call("pedir_a_agente", { agente: "musa", encargo: "Carrusel" }),
        call("crear_carrusel", '{"titulo": "x" "caption"'),
        call("crear_carrusel", '{"titulo":"x","slides":['),
        call("crear_carrusel", piece({ slides: [EXAMPLES.carrusel.portada, { tipo: "lista", titulo: "Solo uno", puntos: ["a"] }, EXAMPLES.carrusel.cta] })),
        call("crear_carrusel", JSON.stringify(piece({ slides: JSON.stringify([EXAMPLES.carrusel.portada, EXAMPLES.carrusel.lista, EXAMPLES.carrusel.cta]) })).replace(/}$/, ",}")),
        say("Hecho"),
        say("Listo"),
      ],
      [],
      ["stop", "stop", "length"],
    );
    const { runId } = await startTurn(store, { brand: "elevatec", text: "Hazme un carrusel" });
    await runToEnd(store, runId, { chat, ...opts });
    const results = seen.map(lastTool);
    assert.ok(results.some((t) => /no son JSON válido/.test(t) && /Campos obligatorios: titulo, caption, slides, datos/.test(t)));
    assert.ok(results.some((t) => /se cortó por longitud/.test(t)));
    assert.ok(results.some((t) => /pon entre 2 y 4 puntos/.test(t) && /ejemplos_correctos/.test(t) && /Primer punto/.test(t)));
    assert.equal((await store.listDrafts()).length, 1, "la última llamada, con fallos menores, se arregla sola");
    assert.equal((await store.listDrafts())[0].spec.slides!.length, 3);
  });

  it("para cambiar un guion que ha editado la persona hay que leerlo antes, y sus fuentes se conservan", async () => {
    const store = new SqliteStore(":memory:");
    const spec = { titulo: "Precio", caption: "c #x", slides: slides() as never };
    const datos = [{ dato: "Cuesta 490 €", fuente: "F1", cita: "cuesta 490 € en España" }];
    const d = await store.createDraft({ title: "Precio", spec, datos, evidence: [{ id: "F1", tipo: "biblioteca", titulo: "Precios", url: "https://elevatectechlearn.com/precios", texto: "La auditoría cuesta 490 € en España." }], updated_by: "musa", brand: "elevatec", kind: "carrusel" });
    await store.editDraft(d.id, 1, { title: "Precio (editado)", spec, datos, updated_by: "usuario" });
    const { chat, seen } = script(
      [
        call("pedir_a_agente", { agente: "musa", encargo: `Cambia el guion ${d.id}` }),
        call("crear_carrusel", piece({ borrador_id: d.id })),
        call("ver_borrador", { borrador_id: `http://localhost:4321/#guion/${d.id}` }),
        (m) => {
          const seenDraft = JSON.parse(lastTool(m)) as { version: number; datos: unknown[] };
          return call("crear_carrusel", piece({ titulo: "Precio (cambiado)", borrador_id: d.id, version: seenDraft.version, datos: seenDraft.datos }));
        },
        say("Hecho"),
        say("Listo"),
      ],
      ['{"datos":[{"n":1,"veredicto":"respaldado"}],"otros":[]}'],
    );
    const { runId } = await startTurn(store, { brand: "elevatec", text: "Cambia el título del guion" });
    await runToEnd(store, runId, { chat, ...opts });
    assert.ok(seen.map(lastTool).some((t) => /La persona ha editado este guion/.test(t)));
    const after = (await store.getDraft(d.id))!;
    assert.deepEqual([after.title, after.version, after.updated_by], ["Precio (cambiado)", 3, "musa"]);
    assert.deepEqual(after.review!.problemas, [], "la cita antigua sigue teniendo su fuente");
    assert.equal(after.datos[0].fuente, "F2", "F1 de este encargo es lo que ha escrito la persona");
  });

  it("en las últimas vueltas Musa solo puede guardar: investigar sin parar no deja la pieza sin guion", async () => {
    const store = new SqliteStore(":memory:");
    const offered: string[][] = [];
    let rounds = 0;
    const chat: ChatFn = async (req) => {
      const answer = (message: DsResult["message"]) => ({ message, usage, model: "deepseek-flash", finishReason: "stop" });
      if (isFactCheck(req.messages)) return answer(say('{"datos":[],"otros":[]}'));
      if (!String(req.messages[0].content).startsWith("Eres Musa")) return answer(rounds ? say("Listo") : call("pedir_a_agente", { agente: "musa", encargo: "Carrusel" }));
      rounds++;
      const tools = (req.tools ?? []).map((t) => t.function.name);
      offered.push(tools);
      if (lastTool(req.messages).includes('"guardado":true')) return answer(say("Guion guardado"));
      if (tools.includes("ver_fuentes")) return answer(call("ver_fuentes", { busca: "algo" }, `c${rounds}`));
      // Aunque insista en consultar, la herramienta ya no está y tiene que guardar.
      if (!req.messages.some((m) => m.role === "tool" && String(m.content).includes("Ya no se puede consultar más"))) return answer(call("ver_fuentes", {}, `c${rounds}`));
      return answer(call("crear_carrusel", piece({ slides: [EXAMPLES.carrusel.portada, EXAMPLES.carrusel.lista, EXAMPLES.carrusel.cta] }), `c${rounds}`));
    };
    const { runId } = await startTurn(store, { brand: "elevatec", text: "Hazme un carrusel" });
    const r = await runToEnd(store, runId, { chat, ...opts });
    assert.equal(r.status, "done", r.error);
    assert.equal((await store.listDrafts()).length, 1);
    assert.deepEqual(offered[7], ["crear_carrusel", "crear_reel"]);
  });

  it("no deja tocar guiones de otra marca, ya montados ni de otro tipo", async () => {
    const store = new SqliteStore(":memory:");
    const make = (extra = {}) => store.createDraft({ title: "T", spec: { titulo: "T", caption: "c", slides: [] }, datos: [], evidence: [], updated_by: "musa", brand: "elevatec", kind: "carrusel", ...extra });
    const other = await make({ brand: "otra" });
    const reel = await make({ kind: "reel" });
    const built = await make();
    await store.setDraft(built.id, { status: "montado", piece_id: "p" });
    const ids = [other.id, reel.id, built.id];
    const { chat, seen } = script(
      [call("pedir_a_agente", { agente: "musa", encargo: "x" }), ...ids.map((id) => call("crear_carrusel", piece({ borrador_id: id }))), call("ver_borrador", { borrador_id: other.id }), say("Hecho"), say("Listo")],
      [],
    );
    const { runId } = await startTurn(store, { brand: "elevatec", text: "x" });
    await runToEnd(store, runId, { chat, ...opts });
    const results = seen.map(lastTool);
    assert.equal(new Set(results.filter((t) => /No hay ningún guion de carrusel con el id/.test(t))).size, 2);
    assert.ok(results.some((t) => /está «montado» y ya no se puede cambiar/.test(t)));
    assert.ok(results.some((t) => /No hay ningún guion con ese id en esta marca/.test(t)));
    for (const id of ids) assert.equal((await store.getDraft(id))!.version, 1);
    assert.equal((await store.listDrafts()).length, 3);
  });
});
