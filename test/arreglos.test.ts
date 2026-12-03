import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ChatFn, DsMessage, DsResult } from "../src/deepseek.ts";
import { EXAMPLES, misplacedFields, requestedSeconds } from "../src/drafts.ts";
import { replyGap } from "../src/engine.ts";
import { blockedRequest } from "../src/guard.ts";
import { runToEnd, startTurn } from "../src/runner.ts";
import { SqliteStore } from "../src/store.ts";
import { assertPublicHost, assertPublicUrl, isPrivateIp, safeFetch } from "../src/web.ts";

describe("peticiones al servidor local", () => {
  const ok = { host: "localhost:4321", method: "GET", hasBody: false };
  it("solo atiende a la propia página", () => {
    assert.equal(blockedRequest(ok, 4321), null);
    assert.equal(blockedRequest({ ...ok, host: "127.0.0.1:4321" }, 4321), null);
    // Una web que apunta su dominio a este PC no puede leer nada.
    for (const host of ["attacker.example:4321", "localhost:3000", "localhost", "", undefined]) assert.ok(blockedRequest({ ...ok, host }, 4321), String(host));
    const post = { ...ok, method: "POST", origin: "http://localhost:4321", contentType: "application/json", hasBody: true };
    assert.equal(blockedRequest(post, 4321), null);
    assert.equal(blockedRequest({ ...post, origin: undefined }, 4321), null);
    assert.equal(blockedRequest({ ...post, hasBody: false, contentType: undefined }, 4321), null);
    for (const origin of ["http://localhost:3000", "http://evil.com", "null", "http://localhost:4321.evil.com", "https://localhost:4321"]) assert.ok(blockedRequest({ ...post, origin }, 4321), origin);
    // Un formulario de otra web solo puede mandar texto plano o formulario.
    for (const contentType of ["text/plain", "application/x-www-form-urlencoded", undefined]) assert.ok(blockedRequest({ ...post, contentType }, 4321), String(contentType));
  });
});

describe("leer páginas sin llegar a la red local", () => {
  it("reconoce las direcciones privadas, también escritas de otras formas", () => {
    for (const ip of ["127.0.0.1", "10.2.3.4", "100.64.1.1", "172.20.0.1", "192.168.1.1", "169.254.1.1", "0.0.0.0", "::1", "::", "::ffff:7f00:1", "::ffff:c0a8:101", "fd00::1", "fe80::1"]) assert.ok(isPrivateIp(ip), ip);
    for (const ip of ["8.8.8.8", "172.32.0.1", "2a00:1450:4003::200e"]) assert.equal(isPrivateIp(ip), false, ip);
    for (const u of ["http://[::ffff:127.0.0.1]:4321/", "http://[::]/", "http://localhost.:4321/", "http://100.64.0.1/", "http://[::ffff:192.168.1.1]/"]) assert.throws(() => assertPublicUrl(u), u);
  });

  it("comprueba a qué IP apunta el nombre", async () => {
    const dns = (ips: string[]) => async () => ips;
    await assert.rejects(assertPublicHost(new URL("http://localtest.me/"), dns(["127.0.0.1"])), /red local/);
    await assert.rejects(assertPublicHost(new URL("http://mixto.example/"), dns(["93.184.216.34", "10.0.0.1"])), /red local/);
    await assert.rejects(assertPublicHost(new URL("http://nada.example/"), async () => { throw new Error("ENOTFOUND"); }), /No se encuentra/);
    await assertPublicHost(new URL("https://elevatectechlearn.com/"), dns(["76.76.21.21"]));
  });

  it("una página pública no puede redirigir a la red local", async () => {
    const real = globalThis.fetch;
    const asked: string[] = [];
    globalThis.fetch = (async (u: URL) => {
      asked.push(String(u));
      if (String(u).startsWith("https://a.example")) return new Response(null, { status: 302, headers: { location: "https://b.example/final" } });
      if (String(u).startsWith("https://b.example")) return new Response("<p>ok</p>", { headers: { "content-type": "text/html" } });
      return new Response(null, { status: 301, headers: { location: "http://127.0.0.1:4321/api/threads" } });
    }) as typeof fetch;
    try {
      const dns = async () => ["93.184.216.34"];
      const res = await safeFetch("https://a.example/", { timeout: 1000 }, dns);
      assert.equal(res.url, "https://b.example/final");
      assert.equal(await res.text(), "<p>ok</p>");
      await assert.rejects(safeFetch("https://c.example/", { timeout: 1000 }, dns), /red local/);
      assert.ok(!asked.some((u) => u.includes("127.0.0.1")), "no llega a pedir la dirección local");
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe("Musa no pierde cambios sin avisar", () => {
  it("detecta textos en campos que ese tipo no tiene", () => {
    const raw = { slides: [EXAMPLES.carrusel.portada, { tipo: "dato", titulo: "Las menciones pesan más", cifra: "0,664", notas: "interno" }, EXAMPLES.carrusel.cta] };
    const out = misplacedFields("carrusel", raw);
    assert.equal(out.length, 1, "«notas» no es un texto de la pieza y no se señala");
    assert.match(out[0], /^Slide 2 \(dato\) no tiene el campo «titulo».*antetitulo, cifra, texto, fuente/);
    assert.deepEqual(misplacedFields("reel", { escenas: [EXAMPLES.reel.gancho, { ...EXAMPLES.reel.frase, boton: "" }] }), [], "los vacíos y la locución no cuentan");
    assert.deepEqual(misplacedFields("carrusel", { slides: "nada" }), []);
  });
});

describe("duración pedida de un reel", () => {
  it("entiende las formas habituales de pedirla", () => {
    const r = (t: string) => requestedSeconds(t);
    assert.deepEqual(r("Hazme un reel corto, de unos 20 segundos"), { min: 16, max: 24, target: 20, text: "unos 20 s" });
    assert.deepEqual(r("reel de 30-40 s"), { min: 27, max: 44, target: 35, text: "30-40 s" });
    assert.equal(r("un reel de un minuto")!.target, 60);
    assert.equal(r("máximo 30 segundos")!.max, 32);
    assert.ok(r("al menos 30 segundos")!.min >= 28);
    for (const none of ["hazme un reel", "en 2 minutos", "20 s y luego 30 s", "un reel de 500 segundos", "la versión 2.5 s"]) assert.equal(r(none), null, none);
  });
});

describe("respuestas sin huecos", () => {
  it("encuentra textos por rellenar, pero no los enlaces", () => {
    assert.equal(replyGap("Escríbenos con el código [SERVICIO Y CONDICIONES DEL 30%]"), "[SERVICIO Y CONDICIONES DEL 30%]");
    assert.equal(replyGap("Más en [nuestra web](https://elevatectechlearn.com)"), null);
    assert.equal(replyGap("Todo listo, sin huecos."), null);
  });
});

// ── En un encargo completo ──
const usage = { prompt_tokens: 100, completion_tokens: 10 };
const call = (name: string, args: unknown): DsResult["message"] => ({ role: "assistant", content: null, tool_calls: [{ id: name, type: "function", function: { name, arguments: JSON.stringify(args) } }] });
const say = (content: string): DsResult["message"] => ({ role: "assistant", content });
function script(replies: DsResult["message"][], lupa: string[] = []) {
  const seen: DsMessage[][] = [];
  const chat: ChatFn = async (req) => {
    const first = String(req.messages[0].content);
    if (first.startsWith("Eres Lupa, la verificadora")) return { message: say('{"datos":[],"otros":[]}'), usage, model: "deepseek-flash", finishReason: "stop" };
    if (first.startsWith("Eres Lupa, el control")) return { message: say(lupa.shift() ?? '{"aprobada":true,"problemas":[]}'), usage, model: "deepseek-flash", finishReason: "stop" };
    seen.push(req.messages);
    const next = replies.shift();
    if (!next) throw new Error("sin más respuestas");
    return { message: next, usage, model: "deepseek-flash", finishReason: "stop" };
  };
  return { chat, seen };
}
const lastTool = (m: DsMessage[]) => String([...m].reverse().find((x) => x.role === "tool")?.content ?? "");
const opts = { review: false, suggest: false };
const carousel = (second: Record<string, unknown>) => ({ titulo: "Menciones", caption: "Texto", datos: [], slides: [EXAMPLES.carrusel.portada, second, EXAMPLES.carrusel.cta] });

describe("guardar guiones en un encargo", () => {
  it("un campo que no existe se rechaza, y guardar lo mismo no crea otra versión", async () => {
    const store = new SqliteStore(":memory:");
    const dato = { tipo: "dato", antetitulo: "Ahrefs", cifra: "0,664", texto: "Correlación de las menciones" };
    const { chat, seen } = script([
      call("pedir_a_agente", { agente: "musa", encargo: "Carrusel" }),
      call("crear_carrusel", carousel(dato)),
      say("Guardado"),
      say("Listo"),
    ]);
    const { runId } = await startTurn(store, { brand: "elevatec", text: "Hazme un carrusel sobre menciones" });
    await runToEnd(store, runId, { chat, ...opts });
    const [d] = await store.listDrafts();
    const again = script([
      call("pedir_a_agente", { agente: "musa", encargo: `Cambia solo el título de la slide 2 del guion ${d.id}` }),
      call("crear_carrusel", { ...carousel({ ...dato, titulo: "Las menciones pesan más" }), borrador_id: d.id }),
      call("crear_carrusel", { ...carousel(dato), borrador_id: d.id }),
      say("No he podido cambiarlo"),
      say("Listo"),
    ]);
    const next = await startTurn(store, { brand: "elevatec", text: "Cambia el título de la slide 2", threadId: (await store.getRun(runId))!.thread_id });
    await runToEnd(store, next.runId, { chat: again.chat, ...opts });
    const tools = again.seen.map(lastTool);
    assert.ok(tools.some((t) => /Slide 2 \(dato\) no tiene el campo «titulo»/.test(t)), "explica el campo que no existe");
    assert.ok(tools.some((t) => /"sin_cambios":true/.test(t) && /No digas que lo has cambiado/.test(t)), "avisa de que no ha cambiado nada");
    assert.equal((await store.getDraft(d.id))!.version, 1, "no hay versiones nuevas iguales");
    assert.ok(seen.length > 0);
  });

  it("un reel se ajusta a la duración que pidió la persona", async () => {
    const store = new SqliteStore(":memory:");
    const scene = (tipo: keyof typeof EXAMPLES.reel, locucion: string) => ({ ...EXAMPLES.reel[tipo], locucion });
    const line = "Una frase de locución de unos cincuenta caracteres, más o menos.";
    const long = [scene("gancho", line), scene("pasos", line + " " + line), scene("frase", line + " " + line), scene("web", line + " " + line), scene("cta", line)];
    const short = [scene("gancho", "Así trabajamos."), scene("pasos", line), scene("frase", line), scene("cta", "Escríbenos y lo vemos.")];
    const { chat, seen } = script([
      call("pedir_a_agente", { agente: "musa", encargo: "Reel de 15 segundos" }),
      call("crear_reel", { titulo: "Método", caption: "Texto", datos: [], escenas: long }),
      call("crear_reel", { titulo: "Método", caption: "Texto", datos: [], escenas: short }),
      say("Guardado"),
      say("Listo"),
    ]);
    const { runId } = await startTurn(store, { brand: "elevatec", text: "Hazme un reel de 15 segundos sobre nuestro método" });
    await runToEnd(store, runId, { chat, ...opts });
    const msg = seen.map(lastTool).find((t) => /pidió unos 15 s/.test(t));
    assert.ok(msg && /caracteres/.test(msg), "dice cuántos caracteres hacen falta");
    assert.deepEqual((await store.listDrafts()).map((d) => d.spec.escenas!.length), [4]);
  });

  it("una respuesta final con un hueco por rellenar vuelve a Atlas aunque Lupa la apruebe", async () => {
    const store = new SqliteStore(":memory:");
    const { chat, seen } = script([say("Publica esto: «30 % en [SERVICIO]»"), say("Publica esto: «30 % en la auditoría»")]);
    const { runId } = await startTurn(store, { brand: "elevatec", text: "Un post con un 30 % de descuento" });
    await runToEnd(store, runId, { chat, suggest: false });
    assert.ok(seen.some((m) => m.some((x) => /hueco por rellenar \(«\[SERVICIO\]»\)/.test(String(x.content)))));
    const { messages } = (await store.getThread((await store.getRun(runId))!.thread_id)) ? { messages: await store.history((await store.getRun(runId))!.thread_id, 5) } : { messages: [] };
    assert.match(String(messages.at(-1)?.content), /en la auditoría/);
  });
});

describe("modo red local para el móvil", () => {
  it("con código, solo entra quien lo sabe, y pocos intentos", async () => {
    const { Attempts, accessToken, blockedRequest, hasAccess, isLoopback } = await import("../src/guard.ts");
    const hosts = new Set(["localhost:4321", "127.0.0.1:4321", "192.168.1.40:4321"]);
    assert.equal(blockedRequest({ host: "192.168.1.40:4321", method: "GET", hasBody: false }, 4321, hosts), null);
    assert.equal(blockedRequest({ host: "192.168.1.40:4321", origin: "http://192.168.1.40:4321", method: "POST", contentType: "application/json", hasBody: true }, 4321, hosts), null);
    assert.ok(blockedRequest({ host: "192.168.1.40:4321", origin: "http://localhost:4321", method: "POST", contentType: "application/json", hasBody: true }, 4321, hosts), "el origen es la dirección por la que se entra");
    assert.ok(blockedRequest({ host: "evil.example:4321", method: "GET", hasBody: false }, 4321, hosts));
    const code = "K7P2Q9";
    assert.ok(hasAccess(`tema=x; acceso=${accessToken(code)}`, code));
    for (const c of [undefined, "", `acceso=${accessToken("OTRO12")}`, `acceso=${accessToken(code)}x`, "acceso=K7P2Q9"]) assert.equal(hasAccess(c, code), false, String(c));
    assert.equal(hasAccess(`acceso=${accessToken(code)}`, ""), false, "sin código no hay acceso");
    assert.ok(isLoopback("127.0.0.1") && isLoopback("::1") && isLoopback("::ffff:127.0.0.1"));
    assert.equal(isLoopback("192.168.1.50"), false);
    const a = new Attempts(3, 1000);
    for (let i = 0; i < 3; i++) a.fail("m", 0);
    assert.ok(a.locked("m", 10));
    assert.equal(a.locked("m", 2000), false, "se desbloquea solo");
    a.ok("m");
    assert.equal(a.locked("m", 10), false);
  });
});
