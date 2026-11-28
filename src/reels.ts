import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, type Brand } from "./config.ts";
import { checkCarousel, ORBIT, piecesDir, plain, screenshotAt, slideBody, slug, esc, type PieceInfo, type Slide } from "./pieces.ts";

/**
 * Reels automáticos: Musa escribe las escenas (los mismos tipos que las slides del carrusel) y la
 * frase que se oye en cada una. Cada escena se pinta en vertical (1080×1920) en varios estados para
 * que el texto aparezca por partes mientras habla la voz; ffmpeg lo monta con un zoom lento,
 * fundidos, la voz cedar de OpenAI y una base musical de tonos puros (sin derechos de terceros).
 * Sin OPENAI_API_KEY sale solo con música. Resultado: piezas/<marca>/<fecha>-<título>/reel.mp4.
 */

export type ReelScene = Slide & { locucion: string };
export type ReelSpec = { titulo: string; caption: string; escenas: ReelScene[] };

export const VOICE = "cedar";
export const VOICE_INSTRUCTIONS =
  "Locución en español de España (castellano peninsular, nunca acento latino). Voz cálida, cercana y natural, con una sonrisa en la voz. Ritmo ágil pero claro, de vídeo divulgativo para redes, sin tono de anuncio. Pronuncia ChatGPT a la inglesa (chat-yi-pi-ti) y GEO como la palabra «geo».";
/** gpt-4o-mini-tts cuesta unos 0,015 $ por minuto de audio. */
export const TTS_USD_PER_MIN = 0.015;

const W = 1080;
const H = 1920;
const FPS = 30;
/** Fundido entre escenas (s). */
const XF = 0.35;
/** La escena aparece este tiempo antes de su frase, y se queda este otro después (s). */
const LEAD = 0.3;
const TAIL = 0.55;
/** La voz se acelera un poco, sin cambiar el tono, como en el reel de GEO. */
const TEMPO = 1.08;
const SR = 48000;
/** Medido en los reels hechos: la voz cedar dice unos 15 caracteres por segundo, más ~0,5 s por escena. */
export const CHARS_PER_SECOND = 15;
export const MAX_SECONDS = 60;

/** Duración aproximada del reel antes de generarlo (s). */
export function estimateDuration(escenas: { locucion?: string }[]): number {
  const chars = escenas.reduce((n, e) => n + (e.locucion?.length ?? 0), 0);
  return Math.round(chars / CHARS_PER_SECOND + 0.5 * escenas.length);
}

export function validateReel(spec: ReelSpec): { errors: string[]; warnings: string[] } {
  if (!spec || typeof spec !== "object") return { errors: ["El reel no es un objeto"], warnings: [] };
  const escenas = Array.isArray(spec.escenas) ? spec.escenas : [];
  const { errors, warnings } = checkCarousel({ titulo: spec.titulo, caption: spec.caption, slides: escenas });
  const fixed = errors.map((e) => e.replace(/slides?/gi, (m) => (m.toLowerCase() === "slides" ? "escenas" : "Escena")).replace("La primera Escena", "La primera escena"));
  escenas.forEach((s, i) => {
    const l = (s as ReelScene).locucion;
    if (typeof l !== "string" || !l.trim()) fixed.push(`Escena ${i + 1}: falta la «locucion» (la frase que se oye)`);
    else if (l.length > 300) fixed.push(`Escena ${i + 1}: la locución tiene ${l.length} caracteres; acórtala a unos 200`);
  });
  const total = escenas.reduce((n, s) => n + ((s as ReelScene).locucion?.length ?? 0), 0);
  const secs = estimateDuration(escenas as ReelScene[]);
  if (secs > MAX_SECONDS) {
    const cut = Math.ceil((secs - MAX_SECONDS + 3) * CHARS_PER_SECOND);
    fixed.push(`Saldría un reel de unos ${secs} s (${total} caracteres de locución); el máximo son ${MAX_SECONDS} s: recorta unos ${cut} caracteres de locución o quita una escena`);
  }
  return { errors: fixed, warnings };
}

/** Cuántos estados tiene una escena: el titular primero y luego cada parte que aparece. */
export function sceneStates(s: Slide): number {
  switch (s.tipo) {
    case "portada":
      return 1 + (s.subtitulo ? 1 : 0);
    case "dato":
      return 2;
    case "lista":
      return 1 + s.puntos.length;
    case "pasos":
      return s.titulo ? 1 + s.pasos.length : s.pasos.length;
    case "frase":
      return 1 + (s.texto ? 1 : 0);
    case "cta":
      return 2 + (s.texto ? 1 : 0);
  }
}

/** HTML vertical de una escena con las primeras `reveal + 1` partes visibles (las demás ocupan su sitio). */
export function sceneHtml(spec: ReelSpec, i: number, reveal: number, brand: Pick<Brand, "name" | "instagram">, css: string): string {
  const s = spec.escenas[i];
  const last = i === spec.escenas.length - 1;
  const cls = s.tipo === "cta" ? "slide cta on" : i % 2 === 1 ? "slide paper on" : "slide on";
  const handle = brand.instagram ? "@" + esc(brand.instagram) : esc(brand.name);
  const source = (s.tipo === "dato" || s.tipo === "frase") && s.fuente ? `<span class="src">Fuente: ${esc(s.fuente)}</span>` : "<span></span>";
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>${esc(plain(spec.titulo))} · escena ${i + 1}</title>
<style>${css}
html, body { width: ${W}px; height: ${H}px; }
/* Márgenes que deja libres la interfaz de Instagram (arriba el perfil, abajo el texto y los botones). */
.slide { padding: 250px 110px 400px 96px; }
/* Todo un 20 % más grande que en el carrusel: el reel se ve en el móvil a pantalla completa. */
.body { gap: 40px; zoom: 1.2; }
.kicker { font-size: 28px; }
.top .handle { font-size: 26px; font-weight: 600; color: var(--grey); }
.slide.cta .top .handle { color: rgba(255,255,255,.75); }
.card.nolead { grid-template-columns: 1fr; }
.step h3 { margin-top: 6px; }
.hide { visibility: hidden; }
</style></head><body>
<section class="${cls}">
  <div class="top"><span class="brand">${esc(brand.name)}<b>.</b></span><span class="handle">${handle}</span></div>
  <div class="body">${slideBody(s)}</div>
  <div class="foot">${source}<span></span></div>
  ${i === 0 || last ? ORBIT : ""}
</section>
<script>
const body = document.querySelector(".body");
// Partes que aparecen una a una: cada elemento y cada tarjeta o paso de una lista.
const units = [];
for (const el of body.children) {
  if (el.classList.contains("cards") || el.classList.contains("steps")) units.push(...el.children);
  else units.push(el);
}
// El primer estado enseña hasta el titular (o la cifra, o el primer paso si no hay titular).
const first = units.findIndex((u) => u.matches("h1,h2,.mega,.card,.step"));
units.forEach((u, k) => { if (k > first + ${reveal}) u.classList.add("hide"); });
for (const mega of document.querySelectorAll(".mega")) {
  mega.style.whiteSpace = "nowrap";
  for (let k = 0; k < 30 && mega.scrollWidth > mega.clientWidth; k++) mega.style.fontSize = parseFloat(getComputedStyle(mega).fontSize) * 0.95 + "px";
}
for (let k = 0; k < 10 && body.scrollHeight > body.clientHeight + 2; k++)
  for (const el of body.querySelectorAll("h1,h2,h3,.lead,.card p,.step p,.mega"))
    el.style.fontSize = parseFloat(getComputedStyle(el).fontSize) * 0.95 + "px";
</script>
</body></html>`;
}

export type SceneTiming = { start: number; dur: number; voiceAt: number; reveals: number[] };

/** Tiempos del montaje: cuándo empieza cada escena, cuánto dura y cuándo aparece cada parte. */
export function planTimeline(states: number[], voiceDurs: (number | null)[]): { scenes: SceneTiming[]; total: number } {
  const scenes: SceneTiming[] = [];
  let t = 0;
  states.forEach((n, i) => {
    const v = voiceDurs[i];
    const dur = Math.round((v != null ? Math.max(2.4, LEAD + v + TAIL) : Math.max(2.6, 1.6 + 0.9 * n)) * 100) / 100;
    // Las partes aparecen repartidas en el primer 80 % de la frase (o cada 0,9 s sin voz).
    const reveals = Array.from({ length: n - 1 }, (_, k) => (v != null ? LEAD + (v * 0.8 * (k + 1)) / n : 0.6 + 0.9 * k));
    scenes.push({ start: t, dur, voiceAt: t + LEAD, reveals: reveals.map((x) => Math.round(x * 100) / 100) });
    t += dur - XF;
  });
  const last = scenes.at(-1)!;
  return { scenes, total: Math.round((last.start + last.dur) * 100) / 100 };
}

// ── Herramientas externas (inyectables en los tests) ──

export type Runner = (cmd: "ffmpeg" | "ffprobe", args: string[]) => Promise<string>;

export const runTool: Runner = (cmd, args) =>
  new Promise((resolve, reject) => {
    const p = spawn(cmd, cmd === "ffmpeg" ? ["-v", "error", "-y", ...args] : args, { windowsHide: true });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", (e) => reject(new Error(`No se pudo ejecutar ${cmd}: ${e.message}. ¿Está instalado?`)));
    p.on("exit", (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} falló: ${err.trim().split("\n").slice(-3).join(" ")}`))));
  });

async function duration(run: Runner, file: string): Promise<number> {
  const out = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
  const d = parseFloat(out);
  if (!Number.isFinite(d)) throw new Error(`No se pudo medir ${file}`);
  return d;
}

export type Speaker = (text: string, wavOut: string) => Promise<void>;

/** Una frase con la voz cedar, sin silencios al principio y al final, a 48 kHz mono. */
export function openaiSpeaker(run: Runner): Speaker {
  return async (text, wavOut) => {
    const key = process.env.OPENAI_API_KEY;
    if (!key) throw new Error("Falta OPENAI_API_KEY para la voz");
    const res = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "gpt-4o-mini-tts", voice: VOICE, input: text, instructions: VOICE_INSTRUCTIONS, response_format: "wav" }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`La voz de OpenAI respondió ${res.status}`);
    const raw = wavOut.replace(/\.wav$/, ".raw.wav");
    writeFileSync(raw, Buffer.from(await res.arrayBuffer()));
    const trim = "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.03";
    await run("ffmpeg", ["-i", raw, "-af", `${trim},areverse,${trim},areverse,atempo=${TEMPO}`, "-ar", String(SR), "-ac", "1", "-c:a", "pcm_s16le", wavOut]);
    rmSync(raw, { force: true });
  };
}

/** Base musical de tonos puros (100 BPM, Do-Sol-Lam-Fa), la misma del reel de GEO. */
function musicGraph(total: number): string {
  const D = total.toFixed(2);
  const FO = Math.max(0, total - 2.2).toFixed(2);
  return `aevalsrc='st(0, mod(t,9.6)); st(1, floor(ld(0)/2.4)); st(2, mod(ld(0),2.4));st(3, if(eq(ld(1),0),130.81, if(eq(ld(1),1),98.00, if(eq(ld(1),2),110.00, 87.31))));st(4, if(eq(ld(1),2), 1.1892, 1.2599));st(5, min(1, ld(2)/0.5) * min(1, (2.4-ld(2))/0.35));(sin(2*PI*ld(3)*2*t)*0.45 + sin(2*PI*ld(3)*2*ld(4)*t)*0.32 + sin(2*PI*ld(3)*3*t)*0.30 + sin(2*PI*ld(3)*t)*0.35) * ld(5)':s=48000:d=${D},lowpass=f=1400,volume=0.55[pad];aevalsrc='st(0, mod(t,9.6)); st(1, floor(ld(0)/2.4)); st(2, floor(mod(ld(0),2.4)/0.3)); st(6, mod(ld(0),0.3));st(3, if(eq(ld(1),0),523.25, if(eq(ld(1),1),392.00, if(eq(ld(1),2),440.00, 349.23))));st(4, if(eq(ld(1),2), 1.1892, 1.2599));st(7, if(eq(ld(2),0),1, if(eq(ld(2),1),ld(4), if(eq(ld(2),2),1.4983, if(eq(ld(2),3),2, if(eq(ld(2),4),1.4983, if(eq(ld(2),5),ld(4), if(eq(ld(2),6),1, 1.4983))))))));st(8, min(1, ld(6)/0.008) * exp(-ld(6)*9));(sin(2*PI*ld(3)*ld(7)*t) + sin(2*PI*ld(3)*ld(7)*2*t)*0.25) * ld(8)':s=48000:d=${D},lowpass=f=4200,aecho=0.8:0.5:300|600:0.25|0.12,volume=0.26[pluck];aevalsrc='st(0, mod(t,0.6));sin(2*PI*(48+70*exp(-ld(0)*28))*ld(0)) * exp(-ld(0)*10)':s=48000:d=${D},lowpass=f=180,volume=0.42[kick];aevalsrc='st(0, mod(t+0.3,0.6));(random(1)*2-1) * exp(-ld(0)*70)':s=48000:d=${D},highpass=f=7000,volume=0.09[hat];[pad][pluck][kick][hat]amix=inputs=4:normalize=0,highpass=f=35,alimiter=limit=0.85,afade=t=in:st=0:d=1.2,afade=t=out:st=${FO}:d=2.2[music]`;
}

export type ReelResult = { info: PieceInfo; costUsd: number };

/** Crea el reel completo. Tarda entre uno y dos minutos. */
export async function createReel(
  spec: ReelSpec,
  brand: Pick<Brand, "slug" | "name" | "instagram">,
  opts: { root?: string; today?: string; run?: Runner; speak?: Speaker | null; screenshot?: (html: string, png: string) => Promise<void> } = {},
): Promise<ReelResult> {
  const { errors, warnings } = validateReel(spec);
  if (errors.length) throw new Error(errors.join("; "));
  const run = opts.run ?? runTool;
  const speak = opts.speak === undefined ? (process.env.OPENAI_API_KEY ? openaiSpeaker(run) : null) : opts.speak;
  const shot = opts.screenshot ?? ((html: string, png: string) => screenshotAt(html, png, W, H));
  const css = readFileSync(join(ROOT, "assets", "carrusel.css"), "utf8");

  const root = piecesDir(opts.root);
  const date = opts.today ?? new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });
  let id = `${date}-reel-${slug(spec.titulo)}`;
  for (let k = 2; existsSync(join(root, brand.slug, id)); k++) id = `${date}-reel-${slug(spec.titulo)}-${k}`;
  const dir = join(root, brand.slug, id);
  const work = join(dir, "_trabajo");
  mkdirSync(work, { recursive: true });

  try {
    // 1. Imágenes de cada estado de cada escena.
    const states = spec.escenas.map(sceneStates);
    const jobs: (() => Promise<void>)[] = [];
    spec.escenas.forEach((_, i) => {
      for (let k = 0; k < states[i]; k++)
        jobs.push(async () => {
          const html = join(work, `e${i}_${k}.html`);
          writeFileSync(html, sceneHtml(spec, i, k, brand, css));
          await shot(html, join(work, `e${i}_${k}.png`));
        });
    });
    const images = (async () => {
      for (let k = 0; k < jobs.length; k += 3) await Promise.all(jobs.slice(k, k + 3).map((j) => j()));
    })();

    // 2. Voz de cada escena (a la vez que las imágenes).
    const voices = (async (): Promise<(number | null)[]> => {
      if (!speak) return spec.escenas.map(() => null);
      return Promise.all(
        spec.escenas.map(async (s, i) => {
          const wav = join(work, `voz${i}.wav`);
          await speak(s.locucion.trim(), wav);
          return duration(run, wav);
        }),
      );
    })();
    const [voiceDurs] = await Promise.all([voices, images]);

    // 3. Un clip por escena: las partes aparecen con un fundido y la imagen se acerca despacio.
    const { scenes, total } = planTimeline(states, voiceDurs);
    for (let i = 0; i < scenes.length; i++) {
      const sc = scenes[i];
      const inputs: string[] = [];
      for (let k = 0; k < states[i]; k++) inputs.push("-loop", "1", "-framerate", String(FPS), "-t", sc.dur.toFixed(2), "-i", join(work, `e${i}_${k}.png`));
      let graph = "[0:v]setsar=1[b0];";
      for (let k = 1; k < states[i]; k++)
        graph += `[${k}:v]format=rgba,fade=t=in:st=${sc.reveals[k - 1]}:d=0.35:alpha=1[s${k}];[b${k - 1}][s${k}]overlay=shortest=1[b${k}];`;
      const last = `b${states[i] - 1}`;
      graph += `[${last}]scale=w='2*trunc(${W}*(1+0.035*t/${sc.dur.toFixed(2)})/2)':h=-2:eval=frame:flags=bicubic,crop=${W}:${H},fps=${FPS},format=yuv420p[v]`;
      await run("ffmpeg", [...inputs, "-filter_complex", graph, "-map", "[v]", "-t", sc.dur.toFixed(2), "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", join(work, `clip${i}.mp4`)]);
    }

    // 4. Escenas encadenadas con fundidos.
    const clipInputs = scenes.flatMap((_, i) => ["-i", join(work, `clip${i}.mp4`)]);
    let chain = "";
    let prev = "0:v";
    for (let i = 1; i < scenes.length; i++) {
      const out = i === scenes.length - 1 ? "v" : `x${i}`;
      chain += `[${prev}][${i}:v]xfade=transition=fade:duration=${XF}:offset=${scenes[i].start.toFixed(2)}[${out}];`;
      prev = out;
    }
    await run("ffmpeg", [...clipInputs, "-filter_complex", chain.replace(/;$/, ""), "-map", "[v]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p", join(work, "video.mp4")]);

    // 5. Audio: música que baja cuando habla la voz, al volumen de Instagram.
    await run("ffmpeg", ["-filter_complex", musicGraph(total), "-map", "[music]", "-ar", String(SR), join(work, "music.wav")]);
    const mix = join(work, "mix.wav");
    if (voiceDurs.every((d) => d != null)) {
      const vin = scenes.flatMap((_, i) => ["-i", join(work, `voz${i}.wav`)]);
      const delays = scenes.map((sc, i) => `[${i}:a]adelay=${Math.round(sc.voiceAt * 1000)}:all=1[d${i}]`).join(";");
      await run("ffmpeg", [...vin, "-filter_complex", `${delays};${scenes.map((_, i) => `[d${i}]`).join("")}amix=inputs=${scenes.length}:normalize=0,apad,atrim=0:${total}[v]`, "-map", "[v]", "-ar", String(SR), "-ac", "1", join(work, "voice.wav")]);
      await run("ffmpeg", [
        "-i", join(work, "music.wav"), "-i", join(work, "voice.wav"), "-filter_complex",
        "[0:a]volume=0.2[m];[1:a]asplit=2[v1][v2];[m][v1]sidechaincompress=threshold=0.02:ratio=8:attack=15:release=400:makeup=1[duck];[duck][v2]amix=inputs=2:normalize=0:weights=1 1.6,loudnorm=I=-14:LRA=7:TP=-1.5[out]",
        "-map", "[out]", "-ar", String(SR), "-ac", "2", mix,
      ]);
    } else {
      await run("ffmpeg", ["-i", join(work, "music.wav"), "-af", "volume=0.5,loudnorm=I=-16:LRA=7:TP=-1.5", "-ar", String(SR), "-ac", "2", mix]);
    }

    // 6. Vídeo final, listo para subir.
    await run("ffmpeg", ["-i", join(work, "video.mp4"), "-i", mix, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", join(dir, "reel.mp4")]);

    // Se quedan el vídeo, una imagen final por escena (miniaturas), el guion y el caption.
    const thumbs: string[] = [];
    spec.escenas.forEach((_, i) => {
      const name = `${String(i + 1).padStart(2, "0")}.png`;
      writeFileSync(join(dir, name), readFileSync(join(work, `e${i}_${states[i] - 1}.png`)));
      thumbs.push(name);
    });
    const guion = spec.escenas.map((s, i) => `${i + 1}. [${scenes[i].start.toFixed(1)} s] ${s.locucion.trim()}`).join("\n");
    writeFileSync(join(dir, "GUION.txt"), guion + "\n");
    writeFileSync(join(dir, "CAPTION.txt"), spec.caption.trim() + "\n");
    const voiceSecs = voiceDurs.reduce<number>((n, d) => n + (d ?? 0), 0);
    const info: PieceInfo = {
      id,
      marca: brand.slug,
      titulo: plain(spec.titulo),
      tipo: "reel",
      slides: spec.escenas.length,
      creada: new Date().toISOString(),
      imagenes: thumbs,
      caption: spec.caption.trim(),
      video: "reel.mp4",
      duracion: total,
      voz: voiceDurs.every((d) => d != null),
      ...(warnings.length ? { avisos: warnings } : {}),
    };
    writeFileSync(join(dir, "pieza.json"), JSON.stringify({ ...info, spec }, null, 2));
    return { info, costUsd: (voiceSecs / TEMPO / 60) * TTS_USD_PER_MIN };
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
