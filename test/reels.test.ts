import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createReel, planTimeline, sceneHtml, sceneStates, validateReel, type ReelSpec, type Runner } from "../src/reels.ts";

const brand = { slug: "elevatec", name: "Elevatec", instagram: "elevatectechlearn" };
const css = readFileSync(new URL("../assets/carrusel.css", import.meta.url), "utf8");
const spec: ReelSpec = {
  titulo: "Te recomienda ChatGPT",
  caption: "Caption #GEO",
  escenas: [
    { tipo: "portada", titulo: "¿Te recomienda *ChatGPT*?", subtitulo: "Haz la prueba", locucion: "¿Te recomienda ChatGPT? Haz la prueba." },
    { tipo: "pasos", titulo: "La prueba", pasos: [{ titulo: "Pregunta" }, { titulo: "Mira" }, { titulo: "Repite" }], locucion: "Pregunta, mira y repite cada mes." },
    { tipo: "cta", titulo: "Pide tu auditoría", boton: "Enlace en bio", locucion: "Pide tu auditoría gratis." },
  ],
};

describe("reels", () => {
  it("valida escenas y locución", () => {
    assert.deepEqual(validateReel(spec).errors, []);
    const bad = validateReel({ ...spec, escenas: [{ ...spec.escenas[0], locucion: "" }, spec.escenas[2] as never] });
    assert.ok(bad.errors.some((e) => /entre 3 y 10 escenas/.test(e)));
    assert.ok(bad.errors.some((e) => /Escena 1: falta la «locucion»/.test(e)));
    const five = [spec.escenas[0], spec.escenas[1], spec.escenas[1], spec.escenas[1], spec.escenas[2]];
    const long = validateReel({ ...spec, escenas: five.map((e) => ({ ...e, locucion: "x".repeat(290) })) as never });
    assert.ok(long.errors.some((e) => /Saldría un reel de unos \d+ s .*recorta unos \d+ caracteres/.test(e)));
    assert.ok(validateReel({ ...spec, escenas: [spec.escenas[1], spec.escenas[0], spec.escenas[2]] }).errors.includes("La primera escena tiene que ser de tipo portada"));
  });

  it("calcula la duración antes de generar (15 caracteres por segundo y medio segundo por escena)", async () => {
    const { estimateDuration } = await import("../src/reels.ts");
    assert.equal(estimateDuration([{ locucion: "x".repeat(600) }, { locucion: "x".repeat(150) }]), 51);
  });

  it("cuenta los estados de cada escena: titular y luego cada parte", () => {
    assert.deepEqual(spec.escenas.map(sceneStates), [2, 4, 2]);
    assert.equal(sceneStates({ tipo: "pasos", pasos: [{ titulo: "a" }, { titulo: "b" }] }), 2, "sin titular, el primer paso va con el primer estado");
    assert.equal(sceneStates({ tipo: "dato", cifra: "85 %", texto: "t" }), 2);
    assert.equal(sceneStates({ tipo: "cta", titulo: "t", texto: "x", boton: "b" }), 3);
  });

  it("la escena vertical escapa el texto, lleva la cuenta y revela por partes", () => {
    const evil = { ...spec, escenas: [{ ...spec.escenas[0], titulo: "<script>alert(1)</script> hola" }, ...spec.escenas.slice(1)] } as ReelSpec;
    const html = sceneHtml(evil, 0, 0, brand, css);
    assert.ok(!html.includes("<script>alert(1)"));
    assert.match(html, /width: 1080px; height: 1920px/);
    assert.match(html, /@elevatectechlearn/);
    assert.match(sceneHtml(spec, 1, 2, brand, css), /k > first \+ 2/);
  });

  it("reparte los tiempos: fundidos solapados y partes dentro de la frase", () => {
    const { scenes, total } = planTimeline([2, 4, 2], [3, 5, 2]);
    assert.deepEqual(scenes.map((s) => s.dur), [3.85, 5.85, 2.85]);
    assert.deepEqual(scenes.map((s) => Math.round(s.start * 100) / 100), [0, 3.5, 9]);
    assert.equal(total, 11.85);
    assert.deepEqual(scenes[1].reveals, [1.3, 2.3, 3.3]);
    assert.ok(scenes[1].reveals.every((r) => r < scenes[1].dur));
    const mute = planTimeline([2, 2, 2], [null, null, null]);
    assert.ok(mute.scenes.every((s) => s.dur >= 2.6));
  });

  it("monta el reel: imágenes, voz, clips, fundidos, música y vídeo final; limpia lo intermedio", async () => {
    const root = mkdtempSync(join(tmpdir(), "reels-"));
    try {
      const calls: string[][] = [];
      const run: Runner = async (cmd, args) => {
        calls.push([cmd, ...args]);
        if (cmd === "ffprobe") return "2.5\n";
        writeFileSync(args.at(-1)!, "x");
        return "";
      };
      const spoken: string[] = [];
      const r = await createReel(spec, brand, {
        root,
        run,
        today: "2026-11-28",
        speak: async (text, wav) => {
          spoken.push(text);
          writeFileSync(wav, "wav");
        },
        screenshot: async (_html, png) => writeFileSync(png, "png"),
      });
      const dir = join(root, "elevatec", r.info.id);
      assert.equal(r.info.id, "2026-11-28-reel-te-recomienda-chatgpt");
      assert.deepEqual([r.info.tipo, r.info.video, r.info.voz, r.info.slides], ["reel", "reel.mp4", true, 3]);
      assert.deepEqual(spoken, spec.escenas.map((e) => e.locucion));
      for (const f of ["reel.mp4", "01.png", "02.png", "03.png", "CAPTION.txt", "GUION.txt", "pieza.json"]) assert.ok(existsSync(join(dir, f)), f);
      assert.ok(!existsSync(join(dir, "_trabajo")), "borra la carpeta de trabajo");
      const ff = calls.filter((c) => c[0] === "ffmpeg").map((c) => c.join(" "));
      assert.equal(ff.filter((c) => /clip\d\.mp4$/.test(c)).length, 3, "un clip por escena");
      assert.ok(ff.some((c) => c.includes("xfade=transition=fade")));
      assert.ok(ff.some((c) => c.includes("sidechaincompress")), "la música baja con la voz");
      assert.ok(ff.at(-1)!.includes("+faststart"));
      assert.ok(r.costUsd > 0);
      assert.match(readFileSync(join(dir, "GUION.txt"), "utf8"), /^1\. \[0\.0 s\] ¿Te recomienda ChatGPT\?/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("sin voz sale solo con música, y si algo falla no deja la carpeta a medias", async () => {
    const root = mkdtempSync(join(tmpdir(), "reels-"));
    try {
      const run: Runner = async (cmd, args) => {
        if (cmd === "ffprobe") return "2\n";
        writeFileSync(args.at(-1)!, "x");
        return "";
      };
      const shot = async (_h: string, png: string) => writeFileSync(png, "png");
      const r = await createReel(spec, brand, { root, run, speak: null, screenshot: shot });
      assert.equal(r.info.voz, false);
      assert.equal(r.costUsd, 0);
      const failing: Runner = async (cmd) => {
        if (cmd === "ffmpeg") throw new Error("ffmpeg falló: códec");
        return "2";
      };
      await assert.rejects(createReel({ ...spec, titulo: "Otro" }, brand, { root, run: failing, speak: null, screenshot: shot }), /códec/);
      assert.ok(!existsSync(join(root, "elevatec", `${r.info.id.slice(0, 10)}-reel-otro`)));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
