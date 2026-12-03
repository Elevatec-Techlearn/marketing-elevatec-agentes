import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Brand } from "./config.ts";
import { checkScenes, END, FIRST, hyperframes, LEAD, MIN_SCENE, planReel, REEL_ASSETS, settledTimes, writeComposition, type Plan, type ReelSpec, type Voice } from "./motion.ts";
import { piecesDir, plain, slug, type PieceInfo } from "./pieces.ts";
import { alignWords, type Heard } from "./words.ts";

/**
 * Reels automáticos: Musa elige las escenas animadas, sus textos y sus assets (src/motion.ts) y la
 * frase que se oye en cada una. Aquí se genera la voz cedar de OpenAI, se mide cuándo se dice cada
 * palabra, HyperFrames renderiza las animaciones en local, ffmpeg mezcla voz, música y efectos, y
 * se revisa el resultado antes de entregarlo. Sin OPENAI_API_KEY sale sin voz ni subtítulos.
 * Resultado: piezas/<marca>/<fecha>-reel-<título>/reel.mp4.
 */

export type { ReelSpec } from "./motion.ts";

export const VOICE = "cedar";
export const VOICE_INSTRUCTIONS =
  "Locución en español de España (castellano peninsular, nunca acento latino). Voz cálida, cercana y natural, con una sonrisa en la voz. Ritmo ágil pero claro, de vídeo divulgativo para redes, sin tono de anuncio. Pronuncia ChatGPT a la inglesa (chat-yi-pi-ti) y GEO como la palabra «geo».";
/** gpt-4o-mini-tts cuesta unos 0,015 $ por minuto de audio, y whisper-1 (tiempos por palabra), 0,006 $. */
export const TTS_USD_PER_MIN = 0.015;
export const STT_USD_PER_MIN = 0.006;

/** La voz se acelera un poco, sin cambiar el tono, como en el reel de GEO. */
const TEMPO = 1.08;
const SR = 48000;
/** Medido en los reels hechos: la voz cedar dice unos 15 caracteres por segundo, más ~0,5 s por escena. */
export const CHARS_PER_SECOND = 15;
export const MAX_SECONDS = 60;
/** Parte mínima del guion que hay que reconocer en la voz para darla por buena. */
export const MIN_MATCH = 0.6;

/** Duración aproximada del reel antes de generarlo (s). */
/**
 * Duración que tendrá el reel, con la misma cuenta que el plan del montaje (y la vista previa):
 * la voz de cada escena (15 caracteres por segundo), su entrada, la duración mínima de una escena
 * y el cierre de la última. Al montar, la voz real puede cambiarla uno o dos segundos.
 */
export function estimateDuration(escenas: { locucion?: string }[]): number {
  let total = 0;
  escenas.forEach((e, i) => {
    const voice = Math.max(0.8, (e?.locucion?.length ?? 0) / CHARS_PER_SECOND) + (i ? LEAD : FIRST);
    total += i === escenas.length - 1 ? Math.max(voice, 2.2) + END : Math.max(voice + 0.05, MIN_SCENE);
  });
  return Math.round(total);
}

/** Caracteres de locución que caben en `seconds` con `scenes` escenas (la inversa de la cuenta de arriba). */
export function voiceBudget(seconds: number, scenes: number): number {
  const fixed = FIRST + LEAD * Math.max(0, scenes - 1) + 0.05 * Math.max(0, scenes - 1) + END;
  return Math.max(0, Math.round((seconds - fixed) * CHARS_PER_SECOND));
}

export function validateReel(spec: ReelSpec): { errors: string[]; warnings: string[] } {
  if (!spec || typeof spec !== "object") return { errors: ["El reel no es un objeto"], warnings: [] };
  const escenas = Array.isArray(spec.escenas) ? spec.escenas : [];
  const { errors, warnings } = checkScenes(escenas);
  if (typeof spec.titulo !== "string" || !spec.titulo.trim()) errors.unshift("Falta el título del reel");
  if (typeof spec.caption !== "string" || !spec.caption.trim()) errors.unshift("Falta el caption");
  let total = 0;
  escenas.forEach((s, i) => {
    const l = s?.locucion;
    if (typeof l !== "string" || !l.trim()) return errors.push(`Escena ${i + 1}: falta la «locucion» (la frase que se oye)`);
    total += l.length;
    if (l.length > 170) errors.push(`Escena ${i + 1}: la locución tiene ${l.length} caracteres y la escena quedaría parada; acórtala a unos 120 o repártela en dos escenas`);
    else if (l.length > 140) warnings.push(`Escena ${i + 1}: la locución es larga (${l.length} caracteres) y la escena se hará lenta; lo ideal son 50-120`);
  });
  const secs = estimateDuration(escenas);
  if (secs > MAX_SECONDS) {
    const cut = Math.ceil((secs - MAX_SECONDS + 3) * CHARS_PER_SECOND);
    errors.push(`Saldría un reel de unos ${secs} s (${total} caracteres de locución); el máximo son ${MAX_SECONDS} s: recorta unos ${cut} caracteres de locución o quita una escena`);
  }
  return { errors, warnings };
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

/** Dice qué palabras se oyen en un audio y cuándo. */
export type Listener = (wav: string) => Promise<Heard[]>;

/** Tiempos por palabra con whisper-1 de OpenAI. */
export const openaiListener: Listener = async (wav) => {
  const form = new FormData();
  form.append("file", new Blob([readFileSync(wav)], { type: "audio/wav" }), "voz.wav");
  form.append("model", "whisper-1");
  form.append("language", "es");
  form.append("response_format", "verbose_json");
  form.append("timestamp_granularities[]", "word");
  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: form,
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`El reconocimiento de voz respondió ${res.status}`);
  return ((await res.json()) as { words?: Heard[] }).words ?? [];
};

/** Renderiza la composición y la revisa. Devuelve los fallos encontrados (vacío si está bien). */
export type Studio = {
  check: (dir: string, times: number[]) => Promise<string[]>;
  render: (dir: string, out: string) => Promise<void>;
};

const PROBLEMS: Record<string, string> = {
  content_overlap: "dos textos se montan uno sobre otro",
  text_occluded: "un texto queda tapado",
  text_box_overflow: "un texto se sale de su caja",
  clipped_text: "un texto sale cortado",
  canvas_overflow: "un texto se sale de la pantalla",
};

/** Fallos graves del informe de HyperFrames (errores de la página o textos cortados o tapados). */
export function checkErrors(json: string): string[] {
  const start = json.indexOf("{");
  const report = JSON.parse(json.slice(start, json.lastIndexOf("}") + 1)) as Record<string, { findings?: { severity?: string; code?: string; message?: string; selector?: string; text?: string }[] }>;
  return ["lint", "runtime", "layout", "motion"].flatMap((k) => (report[k]?.findings ?? []).filter((f) => f.severity === "error").map((f) => {
      const scene = f.selector?.match(/#s(\d+)\b/)?.[1];
      return `${scene ? `escena ${Number(scene) + 1}: ` : ""}${PROBLEMS[f.code ?? ""] ?? `${f.code}: ${f.message}`}${f.text ? ` («${f.text.slice(0, 60)}»)` : ""}`;
    }));
}

export const localStudio: Studio = {
  async check(dir, times) {
    const { code, out } = await hyperframes(["check", dir, "--safe-zone", "reels", "--at", times.join(","), "--json"], 120_000);
    try {
      return checkErrors(out);
    } catch {
      throw new Error(`La revisión de la composición falló (código ${code}): ${out.trim().split("\n").slice(-2).join(" ").slice(0, 300)}`);
    }
  },
  async render(dir, out) {
    const r = await hyperframes(["render", dir, "-o", out, "-q", "delivery"], 420_000);
    if (r.code !== 0 || !existsSync(out)) throw new Error(`HyperFrames no pudo montar el vídeo: ${r.out.trim().split("\n").slice(-3).join(" ").slice(0, 300)}`);
  },
};

/** Los montajes van de uno en uno: cada uno usa varios Chrome a la vez. */
let queue: Promise<unknown> = Promise.resolve();
function inQueue<T>(job: () => Promise<T>): Promise<T> {
  const next = queue.then(job, job);
  queue = next.catch(() => {});
  return next;
}

/** Comprueba el vídeo final: tamaño, duración, audio y que no haya tramos en negro. */
export async function verifyVideo(run: Runner, file: string, total: number): Promise<string[]> {
  const info = JSON.parse(await run("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration", "-of", "json", file])) as {
    streams?: { codec_type: string; width?: number; height?: number }[];
    format?: { duration?: string };
  };
  const problems: string[] = [];
  const v = info.streams?.find((x) => x.codec_type === "video");
  if (v?.width !== 1080 || v?.height !== 1920) problems.push(`el vídeo mide ${v?.width}×${v?.height}`);
  if (!info.streams?.some((x) => x.codec_type === "audio")) problems.push("falta el audio");
  const dur = Number(info.format?.duration);
  if (!(Math.abs(dur - total) < 0.5)) problems.push(`dura ${dur} s en vez de ${total} s`);
  const black = await run("ffmpeg", ["-i", file, "-an", "-vf", "blackdetect=d=0.4:pix_th=0.02,metadata=mode=print:key=lavfi.black_start:file=-", "-f", "null", "-"]);
  const at = black.match(/black_start=([\d.]+)/)?.[1];
  if (at) problems.push(`hay un tramo en negro en el segundo ${at}`);
  return problems;
}

/** Volumen final para Instagram (LUFS). */
const LOUDNESS = -14;

/** Mide el volumen real y corrige lo que le falte; un limitador evita que los picos distorsionen. */
export async function fixLoudness(run: Runner, input: string, output: string): Promise<void> {
  const log = await run("ffmpeg", ["-i", input, "-vn", "-af", "ebur128=metadata=1,ametadata=mode=print:key=lavfi.r128.I:file=-", "-f", "null", "-"]);
  const measured = Number([...log.matchAll(/lavfi\.r128\.I=(-?[\d.]+)/g)].at(-1)?.[1] ?? LOUDNESS);
  const gain = Math.max(-6, Math.min(6, LOUDNESS - measured));
  await run("ffmpeg", ["-i", input, "-vn", "-af", `volume=${gain.toFixed(2)}dB,alimiter=limit=0.84:level=false`, "-ar", String(SR), "-ac", "2", output]);
}

/** Mezcla de voz, música que baja con la voz y efectos, al volumen de Instagram. */
async function mixAudio(run: Runner, work: string, plan: Plan, voices: boolean): Promise<string> {
  const total = plan.total;
  await run("ffmpeg", ["-filter_complex", musicGraph(total), "-map", "[music]", "-ar", String(SR), join(work, "music.wav")]);
  const inputs = ["-i", join(work, "music.wav")];
  const graph: string[] = [];
  const mix: string[] = [];
  let n = 1;
  if (voices) {
    plan.scenes.forEach((sc, i) => {
      inputs.push("-i", join(work, `voz${i}.wav`));
      graph.push(`[${n}:a]adelay=${Math.round(sc.voiceAt * 1000)}:all=1[v${i}]`);
      n++;
    });
    graph.push(`${plan.scenes.map((_, i) => `[v${i}]`).join("")}amix=inputs=${plan.scenes.length}:normalize=0,apad,atrim=0:${total},asplit=2[key][voice]`);
    graph.push("[0:a]volume=0.2[m]", "[m][key]sidechaincompress=threshold=0.02:ratio=8:attack=15:release=400:makeup=1[bed]", "[voice]volume=1.6[talk]");
    mix.push("[bed]", "[talk]");
  } else {
    graph.push("[0:a]volume=0.5[bed]");
    mix.push("[bed]");
  }
  plan.sfx.forEach((fx, k) => {
    inputs.push("-i", join(REEL_ASSETS, "sfx", fx.file));
    graph.push(`[${n}:a]aresample=${SR},atrim=0:1.4,afade=t=out:st=0.8:d=0.6,volume=${fx.volume},adelay=${Math.round(fx.at * 1000)}:all=1[fx${k}]`);
    mix.push(`[fx${k}]`);
    n++;
  });
  graph.push(`${mix.join("")}amix=inputs=${mix.length}:normalize=0,apad,atrim=0:${total},loudnorm=I=${LOUDNESS}:LRA=7:TP=-1.5[out]`);
  const raw = join(work, "mix0.wav");
  const out = join(work, "mix.wav");
  await run("ffmpeg", [...inputs, "-filter_complex", graph.join(";"), "-map", "[out]", "-ar", String(SR), "-ac", "2", raw]);
  await fixLoudness(run, raw, out);
  return out;
}

export type ReelResult = { info: PieceInfo; costUsd: number };

/** Crea el reel completo. Tarda entre uno y tres minutos. */
export async function createReel(
  spec: ReelSpec,
  brand: Pick<Brand, "slug" | "name" | "instagram">,
  opts: { root?: string; today?: string; run?: Runner; speak?: Speaker | null; listen?: Listener | null; studio?: Studio } = {},
): Promise<ReelResult> {
  const { errors, warnings } = validateReel(spec);
  if (errors.length) throw new Error(errors.join("; "));
  const run = opts.run ?? runTool;
  const hasKey = !!process.env.OPENAI_API_KEY;
  const speak = opts.speak === undefined ? (hasKey ? openaiSpeaker(run) : null) : opts.speak;
  const listen = opts.listen === undefined ? (hasKey ? openaiListener : null) : opts.listen;
  const studio = opts.studio ?? localStudio;

  const root = piecesDir(opts.root);
  const date = opts.today ?? new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });
  let id = `${date}-reel-${slug(spec.titulo)}`;
  for (let k = 2; existsSync(join(root, brand.slug, id)); k++) id = `${date}-reel-${slug(spec.titulo)}-${k}`;
  const dir = join(root, brand.slug, id);
  const work = join(dir, "_trabajo");
  mkdirSync(work, { recursive: true });

  let costUsd = 0;
  try {
    // 1. Voz de cada escena y tiempo de cada palabra. Si la voz no dice el guion, se repite una vez.
    const notes: string[] = [];
    const voice = async (text: string, i: number): Promise<Voice> => {
      const wav = join(work, `voz${i}.wav`);
      for (let attempt = 1; ; attempt++) {
        await speak!(text, wav);
        const dur = await duration(run, wav);
        costUsd += ((dur * TEMPO) / 60) * TTS_USD_PER_MIN;
        let heard: Heard[] | null = null;
        if (listen) {
          try {
            heard = await listen(wav);
            costUsd += (dur / 60) * STT_USD_PER_MIN;
          } catch (e) {
            notes.push(`Escena ${i + 1}: no se pudieron medir las palabras (${e instanceof Error ? e.message : e}); los subtítulos van con tiempos aproximados`);
          }
        }
        const { words, match } = alignWords(text, heard ?? [], dur);
        if (!heard || match >= MIN_MATCH) return { dur, words };
        if (attempt === 2) {
          notes.push(`Escena ${i + 1}: solo se reconoce el ${Math.round(match * 100)} % de la locución; escúchala antes de publicar`);
          return { dur, words };
        }
      }
    };
    const voices: (Voice | null)[] = speak ? await Promise.all(spec.escenas.map((s, i) => voice(s.locucion.trim(), i))) : spec.escenas.map(() => null);

    // 2. Guion técnico y composición animada; 3. mezcla de audio.
    const plan = planReel(spec.escenas, voices);
    const comp = join(work, "composicion");
    writeComposition(comp, spec, plan, brand);
    const mix = await mixAudio(run, work, plan, !!speak);

    // 4. Revisión de la composición y montaje, de uno en uno.
    const silent = join(work, "video.mp4");
    await inQueue(async () => {
      const problems = await studio.check(comp, settledTimes(plan));
      if (problems.length) throw new Error(`la revisión ha encontrado fallos: ${problems.slice(0, 3).join(" | ")}. Prueba con textos más cortos o con otro tipo de escena`);
      await studio.render(comp, silent);
    });

    // 5. Vídeo final, comprobado antes de entregarlo.
    const video = join(dir, "reel.mp4");
    await run("ffmpeg", ["-i", silent, "-i", mix, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-t", String(plan.total), "-movflags", "+faststart", video]);
    const bad = await verifyVideo(run, video, plan.total);
    if (bad.length) throw new Error(`el vídeo final no está bien: ${bad.join("; ")}`);

    // Se quedan el vídeo, una imagen por escena (miniaturas), el guion y el caption.
    const thumbs: string[] = [];
    for (const [i, sc] of plan.scenes.entries()) {
      const name = `${String(i + 1).padStart(2, "0")}.png`;
      await run("ffmpeg", ["-ss", Math.max(sc.start, sc.end - 0.25).toFixed(2), "-i", video, "-frames:v", "1", join(dir, name)]);
      thumbs.push(name);
    }
    writeFileSync(join(dir, "GUION.txt"), spec.escenas.map((s, i) => `${i + 1}. [${plan.scenes[i].start.toFixed(1)} s] ${s.locucion.trim()}`).join("\n") + "\n");
    writeFileSync(join(dir, "CAPTION.txt"), spec.caption.trim() + "\n");
    const avisos = [...warnings, ...notes];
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
      duracion: plan.total,
      voz: !!speak,
      ...(avisos.length ? { avisos } : {}),
    };
    writeFileSync(join(dir, "pieza.json"), JSON.stringify({ ...info, spec }, null, 2));
    return { info, costUsd };
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    // La voz ya se ha pagado aunque el montaje falle: el coste viaja con el error.
    throw Object.assign(e instanceof Error ? e : new Error(String(e)), { cost: costUsd });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
