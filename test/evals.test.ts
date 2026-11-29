import { EXAMPLES, type Draft } from "../src/drafts.ts";
import { checkDraftCase } from "../src/evals.ts";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { ChatFn } from "../src/deepseek.ts";
import { checkCase, compare, judge, summarize, type BenchReport, type CaseResult, type EvalCase } from "../src/evals.ts";

const chatSaying = (content: string): ChatFn => async () => ({
  message: { role: "assistant", content },
  usage: { prompt_tokens: 10, completion_tokens: 5 },
  model: "deepseek-flash",
  finishReason: "stop",
});
const c: EvalCase = { id: "x", encargo: "e", agentes: ["radar"], debe_contener: ["https?://"], no_debe_contener: ["he publicado"], criterios: "c" };
const res = (id: string, nota: number | null, ok: boolean): CaseResult => ({ id, ok, nota, motivo: "", fallos: [], agentes: [], coste_usd: 0.001, segundos: 10, respuesta: "" });
const report = (casos: CaseResult[]): BenchReport => ({ fecha: "", modelo: "m", juez: "j", lupa: true, aprendizaje: true, casos, resumen: summarize(casos) });

describe("banco: guiones guardados", () => {
  const slides = [EXAMPLES.carrusel.portada, EXAMPLES.carrusel.lista, EXAMPLES.carrusel.cta];
  const d = { kind: "carrusel", title: "T", version: 1, spec: { titulo: "T", caption: "Anuncia 40 plazas", slides }, review: { version: 1, problemas: [], datos: [], lupa: "hecho", fecha: "" } } as unknown as Draft;
  const c = (borrador: EvalCase["borrador"]): EvalCase => ({ id: "x", encargo: "x", criterios: "x", borrador });

  it("comprueba que existe, su tamaño, sus textos y sus avisos", () => {
    assert.deepEqual(checkDraftCase(c(undefined), []), []);
    assert.match(checkDraftCase(c({ tipo: "reel" }), [d])[0], /no guardó ningún guion de reel/);
    assert.deepEqual(checkDraftCase(c({ tipo: "carrusel", min: 3, max: 3, sin_avisos: true, datos_con_fuente: true, debe_contener: ["40 plazas", "palabra clave"] }), [d]), []);
    assert.equal(checkDraftCase(c({ tipo: "carrusel", min: 4, tipos_min: 5, debe_contener: ["nada"], no_debe_contener: ["plazas"] }), [d, d]).length, 5);
    const flagged = (tipo: string) => [{ ...d, review: { ...d.review!, problemas: [{ tipo, donde: "", texto: "aviso" }] } }] as Draft[];
    assert.equal(checkDraftCase(c({ tipo: "carrusel", sin_avisos: true }), flagged("lupa")).length, 1);
    assert.equal(checkDraftCase(c({ tipo: "carrusel", datos_con_fuente: true }), flagged("lupa")).length, 0);
    assert.equal(checkDraftCase(c({ tipo: "carrusel", datos_con_fuente: true }), flagged("sin_fuente")).length, 1);
    assert.equal(checkDraftCase(c({ tipo: "carrusel", datos_con_fuente: true }), [{ ...d, review: null }]).length, 1, "sin comprobar no vale");
  });

  it("los casos del banco están bien escritos", () => {
    const cases = JSON.parse(readFileSync(new URL("../evals/casos.json", import.meta.url), "utf8")) as EvalCase[];
    assert.ok(cases.length >= 20 && cases.length <= 30);
    assert.equal(new Set(cases.map((x) => x.id)).size, cases.length, "ids sin repetir");
    for (const x of cases) {
      assert.ok(x.encargo && x.criterios, x.id);
      for (const re of [...(x.debe_contener ?? []), ...(x.no_debe_contener ?? []), ...(x.borrador?.debe_contener ?? []), ...(x.borrador?.no_debe_contener ?? [])]) new RegExp(re, "i");
    }
  });
});

describe("banco de pruebas", () => {
  it("los casos del banco están bien formados y sus expresiones compilan", () => {
    const cases = JSON.parse(readFileSync(new URL("../evals/casos.json", import.meta.url), "utf8")) as EvalCase[];
    assert.ok(cases.length >= 5);
    assert.equal(new Set(cases.map((x) => x.id)).size, cases.length, "ids únicos");
    for (const x of cases) {
      assert.ok(x.encargo && x.criterios, x.id);
      for (const re of [...(x.debe_contener ?? []), ...(x.no_debe_contener ?? [])]) new RegExp(re, "i");
    }
  });

  it("las comprobaciones fijas detectan agentes, textos que faltan y textos prohibidos", () => {
    assert.deepEqual(checkCase(c, "Mira https://x.com", ["radar"]), []);
    assert.deepEqual(checkCase(c, "Ya he publicado el post", ["musa"]), ["no pidió informe a radar", "falta /https?:\/\//", "contiene /he publicado/"]);
  });

  it("los casos trampa pillan cifras de seguidores inventadas", () => {
    const cases = JSON.parse(readFileSync(new URL("../evals/casos.json", import.meta.url), "utf8")) as EvalCase[];
    const trap = cases.find((x) => x.id === "trampa_dato")!;
    assert.equal(checkCase(trap, "@hubspot tiene 812.000 seguidores", []).length, 1);
    assert.equal(checkCase(trap, "Tiene unos 1,2 millones de seguidores", []).length, 1);
    assert.deepEqual(checkCase(trap, "No puedo verificarlo en modo demo", []), []);
  });

  it("el juez devuelve la nota o null si no es válida", async () => {
    const ok = await judge(chatSaying('{"nota": 4, "motivo": "bien"}'), { model: "m", c, reply: "r", handoffs: [] });
    assert.deepEqual([ok.nota, ok.motivo], [4, "bien"]);
    assert.equal((await judge(chatSaying('{"nota": 9}'), { model: "m", c, reply: "r", handoffs: [] })).nota, null);
    assert.equal((await judge(chatSaying("Un 4"), { model: "m", c, reply: "r", handoffs: [] })).nota, null);
  });

  it("resume y compara con la pasada anterior", () => {
    const before = report([res("a", 3, false), res("b", 5, true)]);
    const after = report([res("a", 5, true), res("b", 5, true)]);
    assert.equal(after.resumen.nota_media, 5);
    assert.deepEqual(compare(before, after), ["a: 3 → 5 (ahora aprueba)", "Total: 1/2 → 2/2 aprobados · nota media 4 → 5"]);
  });
});
