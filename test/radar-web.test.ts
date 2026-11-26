import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { checkMention } from "../src/geo.ts";
import { cleanText, matchesQuery, parseFeed } from "../src/radar.ts";
import { assertPublicUrl, auditHtml, pageText } from "../src/web.ts";

const RSS = `<?xml version="1.0"?><rss><channel>
<item><title><![CDATA[OpenAI lanza <b>agentes</b> para empresas]]></title><link>https://medio.es/a</link>
<pubDate>Tue, 24 Nov 2026 10:00:00 GMT</pubDate><description>&lt;p&gt;Los agentes de IA llegan a las pymes&lt;/p&gt;</description></item>
<item><title>Sin enlace</title></item>
</channel></rss>`;
const ATOM = `<feed><entry><title>Google presenta Gemini 4</title><link rel="alternate" href="https://blog.google/x"/>
<published>2026-11-20T08:00:00Z</published><summary>Nuevo modelo multimodal</summary></entry></feed>`;

describe("Radar: lectura de RSS y Atom", () => {
  it("lee títulos, enlaces, fechas y resúmenes limpios; descarta entradas sin enlace", () => {
    const items = parseFeed(RSS, "Medio");
    assert.equal(items.length, 1);
    assert.equal(items[0].title, "OpenAI lanza agentes para empresas");
    assert.equal(items[0].summary, "Los agentes de IA llegan a las pymes");
    assert.equal(items[0].published_at, "2026-11-24T10:00:00.000Z");
    const atom = parseFeed(ATOM, "Google");
    assert.deepEqual([atom[0].link, atom[0].published_at], ["https://blog.google/x", "2026-11-20T08:00:00.000Z"]);
  });
  it("el tema admite alternativas con comas y no distingue tildes ni mayúsculas", () => {
    const item = { title: "Los AGENTES de IA llegan a la gestión", summary: "" };
    assert.ok(matchesQuery(item, "agentes ia"));
    assert.ok(matchesQuery(item, "chatgpt, gestion"));
    assert.ok(!matchesQuery(item, "chatgpt"));
    assert.ok(matchesQuery(item, ""));
    assert.ok(!matchesQuery({ title: "Inteligencia artificial", summary: "" }, "ia"), "ia no casa dentro de otra palabra");
  });
  it("cleanText decodifica entidades dobles", () => {
    assert.equal(cleanText("Caf&amp;eacute; &amp;amp; IA"), "Café & IA");
  });
});

const HTML = `<!doctype html><html lang="es"><head><title>Agencia de IA en Madrid | Elevatec</title>
<meta name="description" content="Agentes de IA, SEO/GEO y CTO externo.">
<link rel="canonical" href="https://elevatectechlearn.com/"><meta property="og:image" content="x.png">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization"},{"@type":"WebSite"}]}</script>
</head><body><nav>Menú</nav><h1>Tu agencia de IA</h1><h2>Servicios</h2><p>Texto de prueba con algunas palabras.</p>
<img src="a.png" alt="Logo"><img src="b.png"><img src="c.svg" alt="" aria-hidden="true"><a href="/contacto">Contacto</a><a href="https://otra.com">Fuera</a>
<script>var x = "no cuenta";</script></body></html>`;

describe("Brújula: auditoría de una página", () => {
  const a = auditHtml(HTML, "https://elevatectechlearn.com/");
  it("lee metadatos, encabezados, datos estructurados, imágenes y enlaces", () => {
    assert.equal(a.titulo, "Agencia de IA en Madrid | Elevatec");
    assert.equal(a.idioma, "es");
    assert.equal(a.canonical, "https://elevatectechlearn.com/");
    assert.deepEqual(a.h1, ["Tu agencia de IA"]);
    assert.deepEqual(a.datos_estructurados, ["Organization", "WebSite"]);
    assert.deepEqual([a.imagenes, a.imagenes_sin_alt, a.imagenes_decorativas], [3, 1, 1]);
    assert.deepEqual([a.enlaces_internos, a.enlaces_externos], [1, 1]);
    assert.equal(a.open_graph.imagen, true);
  });
  it("avisa de lo que falla", () => {
    assert.ok(a.avisos.some((x) => x.includes("sin texto alternativo")));
    assert.ok(a.avisos.some((x) => x.includes("palabras de contenido")));
    assert.ok(!a.avisos.some((x) => x.includes("H1")));
  });
  it("el texto de la página quita menús y scripts", () => {
    const t = pageText(HTML);
    assert.ok(t.includes("Tu agencia de IA"));
    assert.ok(!t.includes("Menú") && !t.includes("no cuenta"));
  });
  it("no deja leer la red local", () => {
    for (const u of ["http://localhost:4321/api", "http://127.0.0.1", "http://192.168.1.10", "http://10.0.0.1", "file:///C:/x", "http://[::1]/"])
      assert.throws(() => assertPublicUrl(u), u);
    assert.equal(assertPublicUrl("https://elevatectechlearn.com").hostname, "elevatectechlearn.com");
  });
});

describe("Brújula: ¿nos menciona la IA?", () => {
  it("encuentra la marca sin tildes ni mayúsculas y da la posición", () => {
    const r = checkMention("Te recomiendo:\n1. Agencia X\n2. ELEVATEC, CTO externo e IA\n3. Otra", ["Elevatec"]);
    assert.deepEqual([r.mencionada, r.posicion], [true, 3]);
    assert.equal(checkMention("Nada que ver", ["Elevatec"]).mencionada, false);
  });
});
