import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkScenes, hyperframesEnv, LIBRARY, libraryText, planReel, REEL_ASSETS, reelHtml, SCENE_TYPES, writeComposition, type ReelScene, type ReelSpec } from "../src/motion.ts";
import { checkErrors, createReel, estimateDuration, fixLoudness, validateReel, verifyVideo, type Runner, type Studio } from "../src/reels.ts";
import { alignWords } from "../src/words.ts";

const brand = { slug: "elevatec", name: "Elevatec", instagram: "elevatectechlearn" };
const all: ReelScene[] = [
  { tipo: "gancho", titulo: "¿Te recomienda la *IA*?", locucion: "¿Te recomienda la IA?" },
  { tipo: "chat", pregunta: "¿Qué me recomiendas?", respuestas: [{ titulo: "Lo que dices tú", ok: false }], locucion: "No basta con lo que dices tú." },
  { tipo: "dato", cifra: "14,3 %", texto: "de las fuentes", locucion: "El catorce coma tres por ciento." },
  { tipo: "barras", titulo: "Fuentes", barras: [{ titulo: "Terceros", valor: 85.7, etiqueta: "85,7 %" }, { titulo: "Tú", valor: 14.3, etiqueta: "14,3 %" }], locucion: "Casi todo es de terceros." },
  { tipo: "tarjetas", titulo: "Qué cuenta", puntos: [{ titulo: "Reseñas", icono: "estrella" }, { titulo: "Prensa", icono: "prensa" }], cierre: "check", locucion: "Cuentan las reseñas y la prensa." },
  { tipo: "pasos", titulo: "La prueba", pasos: [{ titulo: "Pregunta" }, { titulo: "Repite" }], locucion: "Pregunta y repite." },
  { tipo: "comparacion", titulo: "Dos formas", antes: ["A mano"], despues: ["Solo"], locucion: "Antes a mano. Después, solo." },
  { tipo: "web", titulo: "Nuestros *proyectos*", captura: "proyectos", locucion: "Mira nuestros proyectos." },
  { tipo: "movil", titulo: "En tu móvil", puntos: [{ titulo: "Avisos" }, { titulo: "Informes" }], locucion: "Con avisos e informes." },
  { tipo: "frase", titulo: "Primero *claridad*", locucion: "Primero claridad." },
  { tipo: "cronologia", titulo: "Fases", hitos: [{ titulo: "Enero", texto: "Inicio" }, { titulo: "Marzo" }], locucion: "De enero a marzo." },
  { tipo: "cta", titulo: "Pide tu *auditoría*", boton: "Enlace en bio", locucion: "Pide tu auditoría gratis." },
];
const spec: ReelSpec = { titulo: "Te recomienda la IA", caption: "Caption #GEO", escenas: [all[0], all[4], all[2], all[11]] };
const fakeVoices = (escenas: ReelScene[]) =>
  escenas.map((s) => {
    const dur = s.locucion.length / 15;
    return { dur, words: alignWords(s.locucion, [], dur).words };
  });

describe("reels animados", () => {
  it("acepta los 12 tipos de escena y corrige al modelo con errores claros", () => {
    assert.deepEqual(all.map((s) => s.tipo), SCENE_TYPES);
    const { errors } = checkScenes(all);
    assert.deepEqual(errors, ["Tiene que tener entre 3 y 9 escenas"], "los 12 tipos son válidos; solo sobran escenas");
    assert.deepEqual(validateReel(spec), { errors: [], warnings: [] });
    const bad = validateReel({
      titulo: "",
      caption: "x",
      escenas: [
        { tipo: "dato", cifra: "muchos", texto: "", locucion: "" },
        { tipo: "barras", titulo: "B", barras: [{ titulo: "a", valor: "x", etiqueta: "1" }, { titulo: "b", valor: 2, etiqueta: "2" }], locucion: "x" },
        { tipo: "web", titulo: "W", captura: "constructor", locucion: "x" },
        { tipo: "web", titulo: "W", captura: "proyectos", locucion: "x".repeat(230) },
        { tipo: "chat", pregunta: "P", respuestas: [{ titulo: "sin ok" }], locucion: "x" },
        { tipo: "portada", titulo: "antigua", locucion: "x" },
        null,
      ] as never,
    }).errors;
    for (const re of [/Falta el título/, /falta «texto»/, /«cifra» tiene que llevar un número/, /falta la «locucion»/, /«barras 1: valor» tiene que ser un número/, /Escena 3: captura no válida \(usa auditoria-ia/, /son las dos de tipo web/, /230 caracteres/, /ok» tiene que ser true o false/, /Escena 6: tipo «portada» no válido/, /Escena 7: tipo vacío o no válido/, /La primera escena tiene que ser de tipo gancho/, /La última escena tiene que ser de tipo cta/])
      assert.ok(bad.some((e) => re.test(e)), String(re));
    const soft = checkScenes([{ ...all[0], objeto: "nada" } as ReelScene, { ...all[4], puntos: [{ titulo: "a", icono: "zzz" }, { titulo: "b" }] } as ReelScene, all[11]]);
    assert.deepEqual(soft.errors, []);
    assert.equal(soft.warnings.length, 2, "un objeto o icono que no existe solo avisa");
  });

  it("calcula la duración antes de generar y rechaza más de 60 s", () => {
    assert.equal(estimateDuration([{ locucion: "x".repeat(600) }, { locucion: "x".repeat(150) }]), 51);
    const long = validateReel({ ...spec, escenas: [all[0], all[4], all[2], all[5], all[8], all[11]].map((e) => ({ ...e, locucion: "x".repeat(200) })) as ReelScene[] });
    assert.ok(long.errors.some((e) => /Saldría un reel de unos \d+ s .*recorta unos \d+ caracteres/.test(e)));
  });

  it("todos los assets del catálogo existen", () => {
    for (const k of Object.keys(LIBRARY.objetos)) assert.ok(existsSync(join(REEL_ASSETS, "objetos", `${k}.png`)), k);
    for (const k of Object.keys(LIBRARY.clips)) assert.ok(existsSync(join(REEL_ASSETS, "clips", `${k}.mp4`)), k);
    for (const k of Object.keys(LIBRARY.capturas)) assert.ok(existsSync(join(REEL_ASSETS, "capturas", `${k}.jpg`)), k);
    const js = readFileSync(join(REEL_ASSETS, "reel.js"), "utf8");
    for (const k of LIBRARY.iconos) assert.match(js, new RegExp(`\\n    ${k}: '<`), `falta el dibujo del icono ${k}`);
    for (const t of SCENE_TYPES) assert.match(js, new RegExp(`\\n      ${t}\\(cam, s\\)`), `falta la escena ${t}`);
    assert.match(libraryText(), /nucleo \(documentos volando/);
  });

  it("planifica sin solapes: voces en orden, entradas dentro de su escena y transiciones variadas", () => {
    const plan = planReel(all, fakeVoices(all));
    assert.equal(plan.scenes[0].trans, null);
    plan.scenes.forEach((s, i) => {
      const next = plan.scenes[i + 1];
      const dur = all[i].locucion.length / 15;
      assert.ok(s.end - s.start >= 2.39, `escena ${i + 1} demasiado corta`);
      for (const c of s.cues) assert.ok(c >= s.start && c <= s.end, `entrada fuera de la escena ${i + 1}`);
      if (s.cues.length > 1) assert.ok(s.end - s.cues.at(-1)! >= 0.69, `el último elemento de la escena ${i + 1} (${all[i].tipo}) no se puede leer`);
      s.cues.slice(1).forEach((c, k) => assert.ok(c > s.cues[k], `entradas en orden en la escena ${i + 1}`));
      if (!next) return;
      assert.equal(next.start, s.end);
      assert.ok(next.voiceAt >= s.voiceAt + dur, "las voces no se pisan");
      assert.ok(next.trans && next.trans !== s.trans, "transición distinta de la anterior");
      if (next.trans === "iris") assert.notEqual(next.tema, s.tema);
    });
    assert.equal(plan.scenes[6].cues.length, 2, "la pausa de la comparación no es un elemento");
    assert.ok(plan.scenes[6].cues[1] - plan.scenes[6].cues[0] > 0.7);
    assert.equal(plan.scenes.at(-1)!.tema, "azul");
    assert.notEqual(plan.scenes.at(-2)!.tema, "azul");
    assert.ok(plan.scenes[2].clip && plan.scenes[9].clip && plan.scenes[2].clip !== plan.scenes[9].clip);
    plan.caps.slice(1).forEach((g, i) => assert.ok(g[0].start >= plan.caps[i].at(-1)!.end - 0.001, "un subtítulo cada vez"));
    assert.ok(plan.sfx.every((x) => x.at >= 0 && x.at < plan.total));
    assert.equal(plan.sfx.filter((x) => x.file.startsWith("whoosh")).length, all.length - 1);
    const mute = planReel(all, all.map(() => null));
    assert.equal(mute.caps.length, 0);
    assert.ok(mute.scenes.every((s) => s.end - s.start >= 2.4));
  });

  it("escapa los textos del modelo: nada puede cerrar el script ni colar HTML", () => {
    const evil = "</script><script>alert(1)</script><img src=x onerror=alert(1)>";
    const html = reelHtml({ ...spec, titulo: evil, escenas: [{ ...all[0], titulo: evil } as ReelScene, all[4], all[11]] }, planReel([all[0], all[4], all[11]], [null, null, null]), { name: evil, instagram: null });
    assert.ok(!html.includes("<script>alert"));
    assert.ok(!html.includes("<img src=x"));
    assert.ok(html.includes("\\u003c/script>"), "el < de los datos va escapado");
    assert.equal(html.match(/<\/script>/g)!.length, 3, "solo los tres scripts de la plantilla");
    const js = readFileSync(join(REEL_ASSETS, "reel.js"), "utf8");
    for (const raw of js.match(/\$\{(?:s|p|b|a|m|R\.brand)\.(?:titulo|texto|etiqueta|pregunta|cifra|fuente|boton|insignia|url|name|handle)\}/g) ?? []) assert.fail(`texto sin escapar en reel.js: ${raw}`);
  });

  it("escribe la composición solo con los assets que usa", () => {
    const root = mkdtempSync(join(tmpdir(), "comp-"));
    try {
      const escenas = [all[0], all[7], all[2], all[11]];
      const plan = planReel(escenas, fakeVoices(escenas));
      writeComposition(root, { ...spec, escenas }, plan, brand);
      for (const f of ["index.html", "reel.js", "reel.css", "gsap.min.js", "fonts/inter-800.ttf", "objetos/cerebro.png", "objetos/mensaje.png", "capturas/proyectos.jpg", `clips/${plan.scenes[2].clip}.mp4`]) assert.ok(existsSync(join(root, f)), f);
      assert.ok(!existsSync(join(root, "objetos", "rueda.png")));
      const html = readFileSync(join(root, "index.html"), "utf8");
      assert.match(html, /data-width="1080" data-height="1920"/);
      assert.match(html, /"alto":2\.2\d+/);
      assert.ok(!/https?:\/\//.test(html), "no carga nada de internet");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("HyperFrames no recibe claves y va con la telemetría y las instalaciones desactivadas", () => {
    const env = hyperframesEnv({ PATH: "x", OPENAI_API_KEY: "a", DEEPSEEK_API_KEY: "b", META_IG_ACCESS_TOKEN: "c", META_IG_USER_ID: "d", GITHUB_TOKEN: "e", MI_PASSWORD: "f" });
    assert.deepEqual(Object.keys(env).filter((k) => !/^HYPERFRAMES_|^DO_NOT_TRACK$/.test(k)), ["PATH"]);
    assert.deepEqual([env.DO_NOT_TRACK, env.HYPERFRAMES_NO_TELEMETRY, env.HYPERFRAMES_NO_AUTO_INSTALL, env.HYPERFRAMES_NO_UPDATE_CHECK], ["1", "1", "1", "1"]);
  });

  it("del informe de HyperFrames solo bloquean los errores", () => {
    const report = { ok: false, runtime: { findings: [{ severity: "error", code: "page_error", message: "x is not defined" }] }, layout: { findings: [{ severity: "error", code: "content_overlap", message: "Two text blocks overlap", selector: "#s2 > div > span", text: "Reseñas" }, { severity: "warning", code: "outside_safe_zone", message: "fuera" }] } };
    assert.deepEqual(checkErrors(`ruido previo\n${JSON.stringify(report)}\n`), ["page_error: x is not defined", "escena 3: dos textos se montan uno sobre otro («Reseñas»)"]);
    assert.throws(() => checkErrors("sin informe"));
  });

  it("comprueba el vídeo final: tamaño, audio, duración y tramos en negro", async () => {
    const probe = (v: object, black = ""): Runner => async (cmd) => (cmd === "ffprobe" ? JSON.stringify(v) : black);
    const good = { streams: [{ codec_type: "video", width: 1080, height: 1920 }, { codec_type: "audio" }], format: { duration: "20.02" } };
    assert.deepEqual(await verifyVideo(probe(good), "v.mp4", 20), []);
    assert.deepEqual(await verifyVideo(probe(good, "frame:3 pts:1\nlavfi.black_start=4.5\n"), "v.mp4", 20), ["hay un tramo en negro en el segundo 4.5"]);
    assert.equal((await verifyVideo(probe({ streams: [{ codec_type: "video", width: 720, height: 1280 }], format: { duration: "9" } }), "v.mp4", 20)).length, 3);
  });

  it("corrige el volumen con la última medida y un límite de 6 dB", async () => {
    const apply = async (log: string) => {
      let filter = "";
      await fixLoudness(async (_c, args) => (args.at(-1) === "-" ? log : ((filter = args[args.indexOf("-af") + 1]), "")), "a.wav", "b.wav");
      return filter;
    };
    assert.match(await apply("lavfi.r128.I=-30.0\nlavfi.r128.I=-16.1\n"), /^volume=2\.10dB,alimiter/);
    assert.match(await apply("lavfi.r128.I=-70.0\n"), /^volume=6\.00dB/);
    assert.match(await apply(""), /^volume=0\.00dB/);
  });

  /** ffmpeg y ffprobe de mentira, que apuntan lo que se les pide. */
  function fakeRun(total: () => number, calls: string[][] = []): Runner {
    return async (cmd, args) => {
      calls.push([cmd, ...args]);
      if (cmd === "ffprobe") return args.includes("json") ? JSON.stringify({ streams: [{ codec_type: "video", width: 1080, height: 1920 }, { codec_type: "audio" }], format: { duration: String(total()) } }) : "2\n";
      if (args.at(-1) !== "-") writeFileSync(args.at(-1)!, "x");
      return "";
    };
  }
  const totalOf = (s: ReelSpec, voice = true) => planReel(s.escenas, s.escenas.map((e) => (voice ? { dur: 2, words: alignWords(e.locucion, [], 2).words } : null))).total;
  const studio: Studio = { check: async () => [], render: async (_dir, out) => writeFileSync(out, "v") };

  it("monta el reel: voz medida, revisión, vídeo y mezcla; y limpia lo intermedio", async () => {
    const root = mkdtempSync(join(tmpdir(), "reels-"));
    try {
      const calls: string[][] = [];
      const spoken: string[] = [];
      const order: string[] = [];
      const r = await createReel(spec, brand, {
        root,
        today: "2026-11-28",
        run: fakeRun(() => totalOf(spec), calls),
        speak: async (text, wav) => {
          spoken.push(text);
          writeFileSync(wav, "wav");
        },
        listen: async (wav) => {
          const text = spec.escenas[Number(wav.match(/voz(\d)/)![1])].locucion;
          return alignWords(text, [], 2).words.map((w) => ({ word: w.text, start: w.start, end: w.end }));
        },
        studio: {
          check: async (dir, times) => {
            assert.equal(times.length, 8, "dos instantes por escena");
            assert.ok(times.every((t) => t > 0 && t < totalOf(spec)));
            order.push("revisar");
            assert.ok(existsSync(join(dir, "index.html")));
            return [];
          },
          render: async (_dir, out) => {
            order.push("montar");
            writeFileSync(out, "v");
          },
        },
      });
      const dir = join(root, "elevatec", r.info.id);
      assert.equal(r.info.id, "2026-11-28-reel-te-recomienda-la-ia");
      assert.deepEqual([r.info.tipo, r.info.video, r.info.voz, r.info.slides, r.info.avisos], ["reel", "reel.mp4", true, 4, undefined]);
      assert.deepEqual(spoken, spec.escenas.map((e) => e.locucion));
      assert.deepEqual(order, ["revisar", "montar"]);
      for (const f of ["reel.mp4", "01.png", "04.png", "CAPTION.txt", "GUION.txt", "pieza.json"]) assert.ok(existsSync(join(dir, f)), f);
      assert.ok(!existsSync(join(dir, "_trabajo")), "borra la carpeta de trabajo");
      const mix = calls.map((c) => c.join(" ")).find((c) => c.includes("sidechaincompress"))!;
      assert.match(mix, /whoosh\.mp3/);
      assert.match(mix, /loudnorm=I=-14/);
      assert.ok(r.costUsd > 0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("si la voz no dice el guion la repite una vez y avisa; si no se puede medir, sigue con tiempos aproximados", async () => {
    const root = mkdtempSync(join(tmpdir(), "reels-"));
    try {
      let takes = 0;
      const speak = async (_t: string, wav: string) => {
        takes++;
        writeFileSync(wav, "wav");
      };
      const run = fakeRun(() => totalOf(spec));
      const wrong = await createReel(spec, brand, { root, run, speak, studio, listen: async () => [{ word: "otra", start: 0, end: 1 }] });
      assert.equal(takes, 8, "dos tomas por escena");
      assert.equal(wrong.info.avisos!.filter((a) => /solo se reconoce el 0 %/.test(a)).length, 4);
      takes = 0;
      const deaf = await createReel(spec, brand, {
        root, run, speak, studio,
        listen: async () => {
          throw new Error("503");
        },
      });
      assert.equal(takes, 4);
      assert.ok(deaf.info.avisos!.every((a) => /tiempos aproximados/.test(a)));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("sin voz sale con música, y si la revisión o el montaje fallan no deja la carpeta a medias", async () => {
    const root = mkdtempSync(join(tmpdir(), "reels-"));
    try {
      const run = fakeRun(() => totalOf(spec, false));
      const r = await createReel(spec, brand, { root, run, speak: null, studio });
      assert.deepEqual([r.info.voz, r.costUsd], [false, 0]);
      const other = { ...spec, titulo: "Otro" };
      const folder = join(root, "elevatec", `${r.info.id.slice(0, 10)}-reel-otro`);
      await assert.rejects(createReel(other, brand, { root, run, speak: null, studio: { ...studio, check: async () => ["text_box_overflow: no cabe"] } }), /no cabe\. Prueba con textos más cortos/);
      assert.ok(!existsSync(folder));
      await assert.rejects(createReel(other, brand, { root, run: fakeRun(() => 1), speak: null, studio }), /el vídeo final no está bien: dura 1 s/);
      assert.ok(!existsSync(folder));
      const ok = await createReel(other, brand, { root, run, speak: null, studio });
      assert.ok(existsSync(join(folder, "reel.mp4")), "un fallo no bloquea la cola de montajes");
      assert.equal(ok.info.titulo, "Otro");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
