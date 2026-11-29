import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync as read } from "node:fs";
import { carouselZip, createCarousel, listPieces, pieceFile, slideHtml, validateCarousel, type CarouselSpec } from "../src/pieces.ts";

const brand = { slug: "elevatec", name: "Elevatec", instagram: "elevatectechlearn" };
const css = read(new URL("../assets/carrusel.css", import.meta.url), "utf8");
const spec: CarouselSpec = {
  titulo: "La IA no te recomienda",
  caption: "Caption #GEO",
  slides: [
    { tipo: "portada", antetitulo: "GEO", titulo: "Tu web está bien. La IA *no te recomienda.*" },
    { tipo: "dato", cifra: "85 %", texto: "de las fuentes son de terceros", fuente: "Cosmo5" },
    { tipo: "lista", titulo: "Dónde te lee", puntos: [{ titulo: "Reseñas" }, { titulo: "Directorios", texto: "Con NAP coherente" }] },
    { tipo: "cta", titulo: "¿Qué dice la IA de ti?", boton: "Enlace en bio" },
  ],
};

describe("carruseles", () => {
  it("valida tipos, campos obligatorios, longitudes y número de slides", () => {
    assert.deepEqual(validateCarousel(spec), []);
    const bad = validateCarousel({
      titulo: "",
      caption: "x",
      slides: [
        { tipo: "dato", cifra: "123456789012345678901234567890", texto: "" },
        { tipo: "lista", titulo: "x", puntos: [{ titulo: "solo uno" }] },
        { tipo: "video" } as never,
      ],
    });
    assert.ok(bad.includes("Falta el título del carrusel"));
    assert.ok(bad.some((e) => /cifra.*acórtalo a unos 18/.test(e)));
    assert.ok(bad.some((e) => /falta «texto»/.test(e)));
    assert.ok(bad.some((e) => /entre 2 y 4 puntos/.test(e)));
    assert.ok(bad.some((e) => /tipo «video» no válido/.test(e)));
    assert.ok(bad.includes("La primera slide tiene que ser de tipo portada"));
    assert.ok(validateCarousel({ ...spec, slides: spec.slides.slice(0, 2) }).includes("Tiene que tener entre 3 y 10 slides"));
  });

  it("escapa el HTML del modelo, resalta entre asteriscos y numera", () => {
    const evil: CarouselSpec = { ...spec, slides: [{ tipo: "portada", titulo: 'Hola <img src=x onerror="alert(1)"> *azul*' }, ...spec.slides.slice(1)] };
    const html = slideHtml(evil, 0, brand, css);
    assert.ok(!html.includes("<img src=x"));
    assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
    assert.match(html, /<span class="hl">azul<\/span>/);
    assert.match(html, /01 \/ 04/);
    assert.match(html, /@elevatectechlearn/);
    assert.match(slideHtml(spec, 1, brand, css), /Fuente: Cosmo5/);
    assert.match(slideHtml(spec, 3, brand, css), /class="slide cta on"/);
    assert.doesNotMatch(slideHtml(spec, 3, brand, css), /Desliza/, "la última no pide deslizar");
  });

  it("crea la carpeta con HTML, PNG, caption y ficha, y la lista", async () => {
    const root = mkdtempSync(join(tmpdir(), "piezas-"));
    try {
      const shots: string[] = [];
      const screenshot = async (_html: string, png: string) => {
        shots.push(png);
        writeFileSync(png, "png");
      };
      const a = await createCarousel(spec, brand, { root, screenshot, today: "2026-11-28" });
      const b = await createCarousel(spec, brand, { root, screenshot, today: "2026-11-28" });
      assert.equal(a.id, "2026-11-28-la-ia-no-te-recomienda");
      assert.equal(b.id, "2026-11-28-la-ia-no-te-recomienda-2", "no pisa la anterior");
      assert.deepEqual(a.imagenes, ["01.png", "02.png", "03.png", "04.png"]);
      assert.equal(shots.length, 8);
      assert.equal(readFileSync(join(root, "elevatec", a.id, "CAPTION.txt"), "utf8"), "Caption #GEO\n");
      assert.deepEqual(listPieces("elevatec", root).map((p) => p.id).sort(), [a.id, b.id]);
      assert.ok(pieceFile("elevatec", a.id, "01.png", root));
      assert.equal(pieceFile("elevatec", a.id, "../../../etc/passwd", root), null);
      assert.equal(pieceFile("elevatec", "..", "pieza.json", root), null);
      assert.equal(pieceFile("elevatec", a.id, "nada.png", root), null);

      // El ZIP lleva todas las slides en orden y el caption al final.
      const zip = carouselZip("elevatec", a.id, root)!;
      assert.equal(zip.filename, `${a.id}.zip`);
      const end = zip.data.length - 22;
      assert.equal(zip.data.readUInt32LE(end), 0x06054b50);
      const names: string[] = [];
      for (let at = zip.data.readUInt32LE(end + 16); at < end; ) {
        assert.equal(zip.data.readUInt32LE(at), 0x02014b50);
        const len = zip.data.readUInt16LE(at + 28);
        names.push(zip.data.toString("utf8", at + 46, at + 46 + len));
        assert.equal(zip.data.readUInt32LE(zip.data.readUInt32LE(at + 42)), 0x04034b50, "apunta a su cabecera");
        at += 46 + len;
      }
      assert.deepEqual(names, ["01.png", "02.png", "03.png", "04.png", "CAPTION.txt"]);
      assert.equal(carouselZip("elevatec", "no-existe", root), null);
      assert.equal(carouselZip("..", a.id, root), null);
      await assert.rejects(createCarousel({ ...spec, slides: [] }, brand, { root, screenshot }), /entre 3 y 10/);
      const longTitle = "Un titular demasiado largo para la portada que aun así se puede encajar reduciendo la letra un poco";
      const soft = await createCarousel({ ...spec, slides: [{ tipo: "portada", titulo: longTitle }, ...spec.slides.slice(1)] }, brand, { root, screenshot });
      assert.equal(soft.slides, 4, "pasarse un poco del largo no bloquea");
      assert.match(soft.avisos?.[0] ?? "", /«titulo» es largo \(\d+ caracteres; lo recomendable son 90\)/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
