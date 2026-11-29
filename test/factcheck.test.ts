import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ChatFn } from "../src/deepseek.ts";
import { addEvidence, evidenceFrom, findEvidence, isOfficial, MAX_ITEMS, quoteFound, type Evidence } from "../src/evidence.ts";
import { checkFacts, figuresIn, pieceTexts, reviewFacts } from "../src/factcheck.ts";

const brand = { name: "Elevatec", web: "https://elevatectechlearn.com", instagram: "elevatectechlearn", kit: {} };
const evidence: Evidence[] = [];
addEvidence(evidence, [
  { tipo: "pagina", titulo: "Estudio de Cosmo5", url: "https://medio.es/estudio", texto: "Solo el **14,3 %** de las fuentes que consultan los modelos es propia de la marca. El resto, el 85,7 %, es de terceros." },
  { tipo: "pagina", titulo: "Comisión Europea", url: "https://digital-strategy.ec.europa.eu/es/codigo", texto: "Las obligaciones de transparencia se aplican desde el 2 de agosto de 2026." },
  { tipo: "usuario", titulo: "Lo que ha escrito la persona", url: null, texto: "El webinar es el 15 de enero de 2027 y hay cuarenta plazas." },
  { tipo: "demo", titulo: "analizar_perfil", url: null, texto: '{"usuario":"@demo_elevatec","seguidores":4210}' },
]);
const t = (texto: string, donde = "Slide 1, título") => [{ donde, texto }];

describe("registro de fuentes", () => {
  it("guarda una fuente por resultado, sin repetir, y descarta lo que no son datos", () => {
    const items = evidenceFrom("buscar_en_web", {}, { resultados: [{ titulo: "A", url: "https://a.es/1", medio: "A", fecha: "2026-11-26", resumen: "Sube un 20 %" }, null] });
    assert.deepEqual([items.length, items[0].url], [1, "https://a.es/1"]);
    const list: Evidence[] = [];
    addEvidence(list, [...items, ...items]);
    addEvidence(list, evidenceFrom("leer_pagina", { url: "https://b.es" }, { titulo: "B", texto: "Hola" }));
    assert.deepEqual(list.map((e) => [e.id, e.url]), [["F1", "https://a.es/1"], ["F2", "https://b.es"]]);
    for (const tool of ["crear_reel", "ver_borrador", "ver_fuentes", "visibilidad_ia"]) assert.deepEqual(evidenceFrom(tool, {}, { x: "20 %" }), [], tool);
    assert.deepEqual(evidenceFrom("leer_pagina", {}, { error: "403" }), []);
    assert.equal(evidenceFrom("analizar_perfil", {}, { usuario: "@demo_x", seguidores: 10 }, true)[0].tipo, "demo");
    assert.equal(evidenceFrom("analizar_perfil", {}, { usuario: "@real", seguidores: 10 }, true)[0].tipo, "herramienta");
  });

  it("reconoce la cita literal aunque cambie el formato, pero no una inventada ni a medias", () => {
    const text = evidence[0].texto;
    assert.ok(quoteFound("solo el 14,3 % de las fuentes que consultan los modelos", text));
    assert.ok(quoteFound("Solo el 14,3 % … es de terceros", text));
    assert.ok(!quoteFound("es de terceros … Solo el 14,3 %", text), "los trozos van en orden");
    assert.ok(!quoteFound("solo el 4,3 % de las fuentes", text));
    assert.ok(!quoteFound("solo el 14,3 % de las fuentes es de terceros", text));
    assert.ok(!quoteFound("fuente", text), "demasiado corta");
    assert.ok(!quoteFound("", text));
  });

  it("cuando se llena, salen las búsquedas antiguas y se conservan las páginas leídas y lo que escribió la persona", () => {
    const list: Evidence[] = [];
    addEvidence(list, [{ tipo: "usuario", titulo: "", url: null, texto: "encargo" }, { tipo: "pagina", titulo: "Ley", url: "https://boe.es/1", texto: "texto de la ley" }]);
    for (let i = 0; i < MAX_ITEMS + 20; i++) addEvidence(list, [{ tipo: "busqueda", titulo: "", url: null, texto: `resultado ${i}` }]);
    const [last] = addEvidence(list, [{ tipo: "pagina", titulo: "Última", url: "https://boe.es/2", texto: "última página leída" }]);
    assert.equal(list.length, MAX_ITEMS);
    assert.ok(list.some((e) => e.id === last), "lo último que se lee siempre se puede citar");
    assert.ok(list.some((e) => e.id === "F1") && list.some((e) => e.id === "F2"));
    assert.equal(new Set(list.map((e) => e.id)).size, MAX_ITEMS, "no se repiten ids");
    assert.ok(!list.some((e) => e.texto === "resultado 0"));
  });

  it("busca por contenido y solo da por oficiales los dominios reales", () => {
    assert.equal(findEvidence(evidence, "obligaciones de transparencia")[0].id, "F2");
    assert.equal(findEvidence(evidence, "").length, 4);
    assert.ok(isOfficial("https://eur-lex.europa.eu/x") && isOfficial("https://www.boe.es/y"));
    for (const bad of ["https://europa.eu.ejemplo.com", "https://miboe.es", "https://ejemplo.com/boe.es", "no es url", null]) assert.ok(!isOfficial(bad), String(bad));
  });
});

describe("comprobación de datos", () => {
  it("detecta las cifras que hay que respaldar y deja las que no", () => {
    assert.deepEqual(figuresIn("El catorce coma tres por ciento en 2026"), ["14.3", "2026"]);
    assert.deepEqual(figuresIn("Desde 3.000 € y un 8 %"), ["3000", "8"]);
    assert.deepEqual(figuresIn("*78 clínicas* y 1,50 €"), ["78", "1.5"]);
    for (const same of ["15 M €", "15 millones de euros", "15.000.000 €", "15 000 000 EUR", "quince millones"]) assert.deepEqual(figuresIn(same), ["15000000"], same);
    assert.deepEqual(figuresIn("3 mil euros y 2 mil millones"), ["3000", "2000000000"]);
    assert.deepEqual(figuresIn("El artículo 50 multa con 15 M € o el 3 %"), ["15000000", "3"]);
    assert.deepEqual(figuresIn("Artículo 50 y 40 empresas"), ["40"], "una cifra después de un artículo sí cuenta");
    assert.deepEqual(figuresIn("Artículo 50 y 12.5 % de ventas"), ["12.5"]);
    for (const ok of ["artículo 50.2 y 50.4 deben cumplir", "Directrices C/2026/6005, apdo. 154", "párrafos 12 y 13", "artículo 50", "Art. 99.4.g) del Reglamento (UE) 2024/1689", "los artículos 50 y 99", "Ley Orgánica 3/2018", "3 pasos y 10 ideas", "GPT-5.5, n8n, MP4 y Llama-70B", "#IA2026 @cuenta2027 https://x.com/2026", "Tres motivos"]) assert.deepEqual(figuresIn(ok), [], ok);
  });

  it("recoge los textos de la pieza con su sitio y sin los campos técnicos", () => {
    const texts = pieceTexts({ titulo: "interno 99", caption: "Cap", escenas: [{ tipo: "barras", titulo: "Uno", locucion: "Voz", barras: [{ titulo: "B", valor: 77, etiqueta: "77 %" }] }, null] }, "Escena");
    assert.deepEqual(texts.map((x) => `${x.donde}: ${x.texto}`), ["Escena 1, título: Uno", "Escena 1, locución: Voz", "Escena 1, barras: B", "Escena 1, barras: 77 %", "Caption: Cap"]);
  });

  it("acepta un dato con su cita real y corrige el número de fuente equivocado", () => {
    const r = checkFacts(t("Solo el 14,3 % es tuyo"), [{ dato: "El 14,3 % de las fuentes es propio", fuente: "F9", cita: "Solo el 14,3 % de las fuentes" }], evidence);
    assert.deepEqual(r.problemas, []);
    assert.deepEqual([r.datos[0].fuente, r.datos[0].url, r.datos[0].estado], ["F1", "https://medio.es/estudio", "sin_revisar"]);
  });

  it("señala cifras sin dato, citas inventadas, citas sin la cifra y datos de ejemplo", () => {
    const kinds = (texto: string, datos: { dato: string; fuente: string; cita: string }[]) => checkFacts(t(texto), datos, evidence).problemas.map((p) => p.tipo);
    assert.deepEqual(kinds("Ahorra un 40 %", []), ["sin_fuente"]);
    assert.deepEqual(kinds("Ahorra un 40 %", [{ dato: "Ahorro del 40 %", fuente: "F1", cita: "las empresas ahorran un 40 %" }]), ["cita", "sin_fuente"]);
    assert.deepEqual(kinds("El 90 % es propio", [{ dato: "El 90 % es propio", fuente: "F1", cita: "Solo el 14,3 % de las fuentes" }]), ["cita", "sin_fuente"], "una cita real no respalda otra cifra");
    assert.deepEqual(kinds("4.210 seguidores", [{ dato: "4.210 seguidores", fuente: "F4", cita: '"usuario":"@demo_elevatec","seguidores":4210' }]), ["demo", "sin_fuente"]);
  });

  it("si la cifra está en lo que escribió la persona, dice qué fuente hay que citar", () => {
    const r = checkFacts(t("40 plazas · 15 de enero de 2027"), [], evidence);
    assert.equal(r.problemas.length, 1, "sigue haciendo falta la cita");
    assert.match(r.problemas[0].texto, /ha escrito la persona: añade su dato con la fuente F3/);
    assert.doesNotMatch(checkFacts(t("99 plazas"), [], evidence).problemas[0].texto, /F\d/);
    assert.doesNotMatch(checkFacts(t("4.210 seguidores"), [], evidence).problemas[0].texto, /F4/, "los datos de ejemplo no se proponen");
  });

  it("avisa de los huecos sin rellenar", () => {
    for (const bad of ["Apúntate: [PENDIENTE: enlace]", "El [FECHA] a las [HORA]", "Desde XX euros", "Fecha por confirmar"]) assert.deepEqual(checkFacts(t(bad), [], evidence).problemas.map((p) => p.tipo), ["hueco"], bad);
    assert.deepEqual(checkFacts(t("Enlace en la bio (gratis)"), [], evidence).problemas, []);
  });

  it("reconoce la misma cifra escrita de otra forma y no confunde millones con unidades", () => {
    const law: Evidence[] = [{ id: "F1", tipo: "pagina", titulo: "Ley", url: "https://eur-lex.europa.eu/x", texto: "multas administrativas de hasta 15 000 000 EUR o el 3 % del volumen" }];
    const dato = [{ dato: "El artículo 50 se sanciona con hasta 15 millones", fuente: "F1", cita: "hasta 15 000 000 EUR o el 3 %" }];
    assert.deepEqual(checkFacts(t("15 M € o 3 %"), dato, law).problemas, []);
    assert.deepEqual(checkFacts(t("15 mil euros"), dato, law).problemas.map((p) => p.tipo), ["sin_fuente"]);
  });

  it("acepta lo que ha escrito la persona, con fechas en número y cifras en letra", () => {
    const datos = [{ dato: "15 de enero de 2027, 40 plazas", fuente: "F3", cita: "El webinar es el 15 de enero de 2027 y hay cuarenta plazas" }];
    assert.deepEqual(checkFacts(t("15/01/2027 · 40 plazas"), datos, evidence).problemas, []);
  });

  it("las normas necesitan una fuente oficial aunque la cita sea real", () => {
    const blog: Evidence[] = [{ id: "F1", tipo: "pagina", titulo: "Blog", url: "https://blog.com", texto: "El artículo 50 obliga a etiquetar desde el 2 de diciembre de 2026." }];
    const dato = [{ dato: "Artículo 50: 2 de diciembre de 2026", fuente: "F1", cita: "El artículo 50 obliga a etiquetar desde el 2 de diciembre de 2026" }];
    assert.deepEqual(checkFacts(t("El artículo 50 del *AI Act* te obliga a etiquetar"), dato, blog).problemas.map((p) => p.tipo), ["norma"]);
    const ok = [{ dato: "Se aplican desde el 2 de agosto de 2026", fuente: "F2", cita: "se aplican desde el 2 de agosto de 2026" }];
    assert.deepEqual(checkFacts(t("El AI Act se aplica desde agosto de 2026"), ok, evidence).problemas, []);
    assert.deepEqual(checkFacts(t("Multiplica tus ventas, leyendo mejor a tus clientes"), [], evidence).problemas, [], "no confunde otras palabras");
    assert.deepEqual(checkFacts(t("Hablaremos de uso responsable y normativa"), [], evidence).problemas, [], "nombrar un tema no es afirmar una norma");
    assert.deepEqual(checkFacts(t("Un proveedor que te obliga a apostar a ciegas, sin obligación de nada"), [], evidence).problemas, []);
    assert.deepEqual(checkFacts(t("Tienes una obligación nueva: etiquetar"), [], []).problemas.map((p) => p.tipo), ["norma"]);
  });
});

describe("Lupa revisa los datos", () => {
  const datos = checkFacts([], [
    { dato: "El 14,3 % es propio", fuente: "F1", cita: "Solo el 14,3 % de las fuentes" },
    { dato: "El 85,7 % es de terceros", fuente: "F1", cita: "el 85,7 %, es de terceros" },
    { dato: "Todo el mundo tiene que etiquetar", fuente: "F2", cita: "Las obligaciones de transparencia se aplican" },
    { dato: "Inventado", fuente: "F1", cita: "esto no está en ninguna parte" },
  ], evidence).datos;
  const base = { model: "deepseek-flash", brand, today: "2026-11-29", rules: [], texts: t("x"), datos, evidence };
  const reply = (content: string): ChatFn => async () => ({ message: { role: "assistant", content }, usage: { prompt_tokens: 1, completion_tokens: 1 }, model: "deepseek-flash", finishReason: "stop" });

  it("guarda el veredicto de cada dato y lo que falta no se da por bueno", async () => {
    let seen = "";
    const r = await reviewFacts(
      async (req) => {
        seen = String(req.messages[1].content);
        return reply('```json\n{"datos":[{"n":1,"veredicto":"respaldado","motivo":"ok"},{"n":3,"veredicto":"no_respaldado","motivo":"generaliza"},{"n":4,"veredicto":"respaldado"}],"otros":[{"donde":"Slide 2","problema":"Testimonio sin fuente"},{"donde":"Slide 3","problema":"No concreta la frecuencia, pero no afirma nada falso"},{}]}\n```')(req);
      },
      base,
    );
    assert.deepEqual(r.datos.map((d) => d.estado), ["respaldado", "dudoso", "no_respaldado", "no_respaldado"], "el 2 no tiene veredicto; el 4 ya lo rechazó el código y Lupa no lo salva");
    assert.equal(r.problemas.length, 3);
    assert.match(r.problemas[1].texto, /generaliza/);
    assert.match(seen, /<<<FUENTE F2 · Comisión Europea/);
    assert.ok(!seen.includes("DATO 4"));
  });

  it("si no puede revisar, lo dice y no aprueba nada", async () => {
    for (const chat of [reply("no es json"), reply('{"datos":"x"}'), (async () => { throw new Error("503"); }) as ChatFn]) {
      const r = await reviewFacts(chat, base);
      assert.equal(r.lupa, "no_pudo");
      assert.ok(r.datos.every((d) => d.estado !== "respaldado"));
    }
  });
});
