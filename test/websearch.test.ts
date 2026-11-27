import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { buildQuery, webFetch, webSearch } from "../src/websearch.ts";

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; body: unknown }[] = [];
  const fn = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { fn, calls };
}

describe("búsqueda web de DeepSeek", () => {
  before(() => {
    process.env.DEEPSEEK_API_KEY ??= "test";
  });

  it("monta la consulta con idioma y fecha sin pasar de 128 caracteres", () => {
    assert.equal(buildQuery("agentes  de IA", { lang: "es,en", since: "2026-11-20" }), "agentes de IA lang:es,en after:2026-11-20");
    assert.equal(buildQuery("x", { lang: "todos", since: "ayer" }), "x");
    assert.ok(buildQuery("a".repeat(300), { lang: "es", since: "2026-01-01" }).length <= 128);
  });

  it("devuelve resultados limpios y pide la consulta montada", async () => {
    const { fn, calls } = fakeFetch(200, {
      results: [
        { title: "Noticia", url: "https://m.com/a", site_name: "Medio", date: "2026-11-24T16:00:00+00:00", snippet: "Extracto  largo", authority: 3 },
        { title: "", url: "https://m.com/b", date: null, summary: "Resumen", authority: -1 },
        { title: "Sin enlace" },
      ],
    });
    const r = await webSearch("novedades IA", { since: "2026-11-20", lang: "es", fetchFn: fn });
    assert.deepEqual(calls[0].body, { query: "novedades IA lang:es after:2026-11-20", count: 8 });
    assert.match(calls[0].url, /\/v1\/tools\/search$/);
    assert.deepEqual(r.resultados, [
      { titulo: "Noticia", url: "https://m.com/a", medio: "Medio", fecha: "2026-11-24", resumen: "Extracto largo", autoridad: 3 },
      { titulo: "https://m.com/b", url: "https://m.com/b", medio: null, fecha: null, resumen: "Resumen", autoridad: null },
    ]);
  });

  it("traduce los errores de la API", async () => {
    await assert.rejects(webSearch("x", { fetchFn: fakeFetch(402, { error: { message: "Insufficient Balance" } }).fn }), /saldo/);
    await assert.rejects(webSearch("x", { fetchFn: fakeFetch(429, {}).fn }), /Demasiadas/);
    await assert.rejects(webSearch("   ", { fetchFn: fakeFetch(200, {}).fn }), /vacía/);
  });

  it("lee páginas públicas y rechaza direcciones internas", async () => {
    const { fn } = fakeFetch(200, { title: "Precios", content: "# Precios\n\nDesde 3.000 €" });
    assert.deepEqual(await webFetch("https://e.com/precios", { fetchFn: fn }), { url: "https://e.com/precios", titulo: "Precios", texto: "# Precios\n\nDesde 3.000 €" });
    await assert.rejects(webFetch("http://127.0.0.1/admin", { fetchFn: fn }));
    await assert.rejects(webFetch("http://192.168.1.1", { fetchFn: fn }));
  });
});
