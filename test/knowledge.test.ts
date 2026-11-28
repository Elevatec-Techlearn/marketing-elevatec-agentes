import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brandBySlug } from "../src/config.ts";
import type { ChatFn, DsResult } from "../src/deepseek.ts";
import { initialState, stepRun, type RunContext } from "../src/engine.ts";
import { chunkDoc, deleteDoc, importWebsite, knowledgeIndex, loadKnowledge, parseDoc, saveDoc, searchKnowledge, terms } from "../src/knowledge.ts";
import { SqliteStore } from "../src/store.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "biblio-"));
const doc = (file: string, title: string, text: string) => parseDoc(file, `# ${title}\nFuente: https://x.com/${file}\n\n${text}`);

describe("biblioteca de conocimiento", () => {
  it("lee título, fuente y texto del documento", () => {
    const d = parseDoc("web-precios.md", "# Precios orientativos\nFuente: https://e.com/precios\n\nLa auditoría GEO cuesta 490 €.");
    assert.deepEqual([d.title, d.source, d.text, d.imported], ["Precios orientativos", "https://e.com/precios", "La auditoría GEO cuesta 490 €.", true]);
    assert.equal(parseDoc("faq.md", "Sin título").title, "faq");
  });

  it("quita plurales para que precio y precios coincidan", () => {
    assert.ok(terms("Precios de las auditorías").has("precio"));
    assert.ok(terms("Precios de las auditorías").has("auditoria"));
  });

  it("encuentra el fragmento relevante y da su fuente", () => {
    const docs = [
      doc("web-precios.md", "Precios orientativos", "Auditoría GEO con plan de acción: 490 €.\n\nCTO externo fractional: 2.000 a 5.000 € al mes."),
      doc("web-blog-gpt.md", "Novedades de modelos", "El nuevo modelo baja de precio a la mitad para agentes."),
      doc("faq.md", "Preguntas frecuentes", "Respondemos en menos de 24 horas."),
    ];
    const hits = searchKnowledge(docs, "¿Cuánto cuesta la auditoría GEO?");
    assert.equal(hits[0].documento, "Precios orientativos");
    assert.match(hits[0].texto, /490/);
    assert.equal(hits[0].fuente, "https://x.com/web-precios.md");
    assert.deepEqual(searchKnowledge(docs, "submarinos nucleares"), []);
  });

  it("parte los documentos largos en trozos", () => {
    const long = doc("a.md", "A", Array.from({ length: 50 }, (_, i) => `Línea ${i} con algo de texto para rellenar el trozo`).join("\n"));
    const chunks = chunkDoc(long);
    assert.ok(chunks.length > 1);
    assert.ok(chunks.every((c) => c.length <= 1800));
  });

  it("guarda, lista y borra documentos propios sin pisar uno con el mismo título", () => {
    const root = tmp();
    try {
      const f1 = saveDoc("elevatec", { title: "Preguntas frecuentes", text: "Uno" }, root);
      const f2 = saveDoc("elevatec", { title: "Preguntas frecuentes", text: "Dos" }, root);
      assert.notEqual(f1, f2);
      saveDoc("elevatec", { title: "Preguntas frecuentes", text: "Uno editado", file: f1 }, root);
      const docs = loadKnowledge("elevatec", root);
      assert.deepEqual(docs.map((d) => d.text).sort(), ["Dos", "Uno editado"]);
      deleteDoc("elevatec", f2, root);
      assert.equal(loadKnowledge("elevatec", root).length, 1);
      assert.throws(() => deleteDoc("elevatec", "../agentes.db", root), /no válido/);
      assert.throws(() => loadKnowledge("../otra", root), /no válida/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("importa la web: portada, páginas enlazadas y proyectos, y sustituye la importación anterior", async () => {
    const root = tmp();
    try {
      mkdirSync(join(root, "elevatec"), { recursive: true });
      writeFileSync(join(root, "elevatec", "web-vieja.md"), "# Vieja\n\nborrar");
      writeFileSync(join(root, "elevatec", "faq.md"), "# FAQ\n\nse queda");
      const pages: Record<string, string> = {
        "https://e.com": `<body><a href="/precios">p</a><a href="/proyectos">x</a><a href="/privacidad">l</a><a href="https://otra.com/a">o</a><h1>Portada</h1><p>${"Somos una agencia de IA. ".repeat(5)}</p></body>`,
        "https://e.com/precios": `<body><h1>Precios</h1><p>${"Auditoría GEO 490 €. ".repeat(5)}</p></body>`,
        "https://e.com/proyectos": `<body><h1>Proyectos</h1><a href="/proyectos/crm">c</a><p>${"Lista de proyectos. ".repeat(5)}</p></body>`,
        "https://e.com/proyectos/crm": `<body><h1>Un CRM</h1><p>${"El CRM de ventas. ".repeat(5)}</p></body>`,
      };
      const fetchPage = async (url: string) => {
        const html = pages[url.replace(/\/$/, "")];
        if (!html) throw new Error("404 " + url);
        return { url, status: 200, html };
      };
      const r = await importWebsite({ ...brandBySlug("elevatec"), web: "https://e.com" }, { root, fetchPage });
      assert.equal(r.pages, 4);
      const files = readdirSync(join(root, "elevatec")).sort();
      assert.deepEqual(files, ["faq.md", "web-portada.md", "web-precios.md", "web-proyectos-crm.md", "web-proyectos.md"]);
      assert.equal(loadKnowledge("elevatec", root).find((d) => d.file === "web-precios.md")!.source, "https://e.com/precios");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("Lupa recibe la fuente de cada cifra de la respuesta aunque nadie la buscara", async () => {
    const { evidenceFor } = await import("../src/engine.ts");
    const docs = [
      doc("web-clinicas.md", "IA para clínicas", "Texto general sobre recepcionistas.\n\nEn nuestro estudio, 37 de 77 clínicas auditadas no aparecían en ninguna respuesta."),
      doc("web-precios.md", "Precios", "Auditoría GEO: 490 €."),
    ];
    const read = [{ documento: "Precios", fuente: null, texto: "Auditoría GEO: 490 €." }];
    const ev = evidenceFor("Dato: 37 de 77 clínicas auditadas no salen en la IA. Pide tu auditoría.", read, docs);
    assert.ok(ev.some((x) => x.texto.includes("37 de 77")));
    assert.equal(ev.filter((x) => x.texto === "Auditoría GEO: 490 €.").length, 1, "no repite lo ya leído");
    assert.deepEqual(evidenceFor("Sin cifras aquí.", read, docs), read);
  });

  it("los agentes con biblioteca ven su índice y pueden consultarla", async () => {
    const calls: Parameters<ChatFn>[0][] = [];
    const replies: DsResult["message"][] = [
      { role: "assistant", content: null, tool_calls: [{ id: "k", type: "function", function: { name: "consultar_biblioteca", arguments: JSON.stringify({ consulta: "precio auditoría" }) } }] },
      { role: "assistant", content: "Cuesta 490 €" },
    ];
    const chat: ChatFn = async (req) => {
      calls.push(req);
      return { message: replies.shift()!, usage: { prompt_tokens: 1, completion_tokens: 1 }, model: "deepseek-flash", finishReason: "stop" };
    };
    const knowledge = [doc("web-precios.md", "Precios orientativos", "Auditoría GEO con plan de acción: 490 €.")];
    const ctx: RunContext = { store: new SqliteStore(":memory:"), brand: brandBySlug("elevatec"), today: "2026-11-27", chat, sources: [], extraCost: 0, knowledge };
    const state = initialState([{ role: "user", content: "¿Precio de la auditoría?" }]);
    await stepRun(state, ctx, chat);
    assert.match(String(calls[0].messages[0].content), /BIBLIOTECA DE LA MARCA \(1 documentos: Precios orientativos\)/);
    const result = String(state.stack[0].messages.at(-1)!.content);
    assert.match(result, /490/);
    assert.equal(knowledgeIndex([]), "");
  });
});
