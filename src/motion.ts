import { spawn } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, type Brand } from "./config.ts";
import { esc, plain } from "./pieces.ts";
import { captionGroups, cueTimes, type Word } from "./words.ts";

/**
 * Composición animada de los reels. Musa elige el tipo de cada escena, sus textos y sus assets;
 * aquí se validan, se calcula en qué palabra aparece cada elemento, el tema, la transición y los
 * efectos, y se escribe la carpeta que HyperFrames convierte en vídeo. Las animaciones están en
 * assets/reel/reel.js: el modelo no escribe HTML ni código.
 */

export type Item = { titulo: string; texto?: string };
type Base = { locucion: string };
export type ReelScene = Base &
  (
    | { tipo: "gancho"; titulo: string; objeto?: string }
    | { tipo: "chat"; pregunta: string; respuestas: { titulo: string; ok: boolean }[] }
    | { tipo: "dato"; cifra: string; texto: string; fuente?: string; clip?: string }
    | { tipo: "barras"; titulo: string; barras: { titulo: string; valor: number; etiqueta: string }[]; fuente?: string }
    | { tipo: "tarjetas"; titulo: string; puntos: (Item & { icono?: string })[]; cierre?: string }
    | { tipo: "pasos"; titulo: string; pasos: Item[] }
    | { tipo: "comparacion"; titulo: string; antes: string[]; despues: string[]; titulo_antes?: string; titulo_despues?: string }
    | { tipo: "web"; titulo: string; captura: string }
    | { tipo: "movil"; titulo: string; puntos: Item[]; insignia?: string }
    | { tipo: "frase"; titulo: string; fuente?: string; clip?: string }
    | { tipo: "cronologia"; titulo: string; hitos: Item[] }
    | { tipo: "cta"; titulo: string; texto?: string; boton: string; objeto?: string }
  );
export type SceneType = ReelScene["tipo"];
export type ReelSpec = { titulo: string; caption: string; escenas: ReelScene[] };

export const SCENE_TYPES: SceneType[] = ["gancho", "chat", "dato", "barras", "tarjetas", "pasos", "comparacion", "web", "movil", "frase", "cronologia", "cta"];
export const REEL_ASSETS = join(ROOT, "assets", "reel");
type Library = {
  objetos: Record<string, string>;
  clips: Record<string, string>;
  capturas: Record<string, { que: string; url: string; foco: [number, number] }>;
  iconos: string[];
};
export const LIBRARY = JSON.parse(readFileSync(join(REEL_ASSETS, "assets.json"), "utf8")) as Library;

/** Catálogo de assets en una línea por tipo, para la descripción de la herramienta. */
export function libraryText(): string {
  const list = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => `${k} (${v})`).join("; ");
  return `Objetos 3D: ${list(LIBRARY.objetos)}. Clips de fondo: ${list(LIBRARY.clips)}. Capturas reales de la web de Elevatec: ${list(Object.fromEntries(Object.entries(LIBRARY.capturas).map(([k, v]) => [k, v.que])))}. Iconos: ${LIBRARY.iconos.join(", ")}.`;
}

// ── Validación ──

const MAX = { titulo: 70, pregunta: 90, cifra: 12, texto: 90, fuente: 70, boton: 30, insignia: 16, etiqueta: 14, item: 40, itemTexto: 90 };
/** Listas de cada tipo: campo, mínimo y máximo de elementos. */
const LISTS: Partial<Record<SceneType, [string, number, number][]>> = {
  chat: [["respuestas", 1, 3]],
  barras: [["barras", 2, 4]],
  tarjetas: [["puntos", 2, 4]],
  pasos: [["pasos", 2, 4]],
  comparacion: [["antes", 1, 3], ["despues", 1, 3]],
  movil: [["puntos", 2, 4]],
  cronologia: [["hitos", 2, 4]],
};

/** Errores de las escenas (bloquean, en un lenguaje que el modelo pueda corregir) y avisos. */
export function checkScenes(escenas: ReelScene[]): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (escenas.length < 3 || escenas.length > 9) errors.push("Tiene que tener entre 3 y 9 escenas");
  escenas.forEach((raw, i) => {
    const s = raw as unknown as Record<string, unknown>;
    const n = `Escena ${i + 1}`;
    const tipo = s?.tipo as SceneType;
    if (!SCENE_TYPES.includes(tipo)) return errors.push(`${n}: tipo ${tipo ? `«${String(tipo).slice(0, 30)}» ` : "vacío o "}no válido (usa ${SCENE_TYPES.join(", ")})`);
    const long = (name: string, v: unknown, max: number) => {
      if (typeof v !== "string" || v.length <= max) return;
      if (v.length > Math.round(max * 1.5)) errors.push(`${n}: «${name}» tiene ${v.length} caracteres; acórtalo a unos ${max}`);
      else warnings.push(`${n}: «${name}» es largo (${v.length} caracteres; lo recomendable son ${max}), se ha reducido la letra`);
    };
    const need = (name: string, v: unknown = s[name]) => {
      if (typeof v !== "string" || !v.trim()) errors.push(`${n} (${tipo}): falta «${name}»`);
    };
    if (tipo !== "chat" && tipo !== "dato") need("titulo");
    if (tipo === "chat") need("pregunta");
    if (tipo === "dato") {
      need("cifra");
      need("texto");
      if (typeof s.cifra === "string" && s.cifra.trim() && !/\d/.test(s.cifra)) errors.push(`${n}: «cifra» tiene que llevar un número`);
    }
    if (tipo === "cta") need("boton");
    for (const f of ["titulo", "pregunta", "cifra", "texto", "fuente", "boton", "insignia"] as const) long(f, s[f], MAX[f]);
    for (const f of ["titulo_antes", "titulo_despues"]) long(f, s[f], MAX.item);
    for (const [field, min, max] of LISTS[tipo] ?? []) {
      const list = s[field];
      if (!Array.isArray(list) || list.length < min || list.length > max) {
        errors.push(`${n} (${tipo}): «${field}» necesita entre ${min} y ${max} elementos`);
        continue;
      }
      list.forEach((it: unknown, k) => {
        const name = `${field} ${k + 1}`;
        if (tipo === "comparacion") {
          need(name, it);
          return long(name, it, MAX.item);
        }
        const o = (it ?? {}) as Record<string, unknown>;
        need(`${name}: titulo`, o.titulo);
        long(`${name}: titulo`, o.titulo, tipo === "chat" ? 50 : MAX.item);
        long(`${name}: texto`, o.texto, MAX.itemTexto);
        if (tipo === "barras") {
          need(`${name}: etiqueta`, o.etiqueta);
          long(`${name}: etiqueta`, o.etiqueta, MAX.etiqueta);
          if (!(Number(o.valor) >= 0) || o.valor === "" || o.valor == null) errors.push(`${n}: «${name}: valor» tiene que ser un número`);
        }
        if (tipo === "chat" && typeof o.ok !== "boolean") errors.push(`${n}: «${name}: ok» tiene que ser true o false`);
        if (tipo === "tarjetas" && o.icono && !LIBRARY.iconos.includes(String(o.icono))) warnings.push(`${n}: no existe el icono «${o.icono}», se usa el de IA`);
      });
    }
    if (tipo === "barras" && Array.isArray(s.barras) && s.barras.every((b) => !Number((b as { valor?: unknown })?.valor))) errors.push(`${n}: alguna barra tiene que ser mayor que 0`);
    if (tipo === "web" && !Object.hasOwn(LIBRARY.capturas, String(s.captura))) errors.push(`${n}: captura no válida (usa ${Object.keys(LIBRARY.capturas).join(", ")})`);
    if (s.objeto && !Object.hasOwn(LIBRARY.objetos, String(s.objeto))) warnings.push(`${n}: no existe el objeto «${s.objeto}», se usa otro`);
    if (s.clip && !Object.hasOwn(LIBRARY.clips, String(s.clip))) warnings.push(`${n}: no existe el clip «${s.clip}», se usa otro`);
  });
  if (escenas.length) {
    if (escenas[0]?.tipo !== "gancho") errors.push("La primera escena tiene que ser de tipo gancho");
    if (escenas.at(-1)?.tipo !== "cta") errors.push("La última escena tiene que ser de tipo cta");
    if (escenas.slice(1, -1).some((s) => s?.tipo === "gancho" || s?.tipo === "cta")) errors.push("gancho y cta solo van al principio y al final");
    escenas.slice(1).forEach((s, i) => {
      if (s?.tipo && s.tipo === escenas[i]?.tipo) errors.push(`Las escenas ${i + 1} y ${i + 2} son las dos de tipo ${s.tipo}: cambia una para que el reel sea variado`);
    });
  }
  return { errors, warnings };
}

// ── Guion técnico: tiempos, entradas, temas, transiciones y efectos ──

/** Duración de las transiciones, y cuánto antes de su frase empieza cada escena (s). */
export const TRANSITION = 0.5;
export const LEAD = 0.3;
export const FIRST = 0.25;
export const END = 2.2;
export const MIN_SCENE = 2.4;

export type Theme = "claro" | "oscuro" | "azul";
export type Transition = "iris" | "barrido" | "zoom" | "cortina" | "empuje";
export type Voice = { dur: number; words: Word[] };
export type Sfx = { file: string; at: number; volume: number };
export type PlannedScene = { start: number; end: number; voiceAt: number; cues: number[]; tema: Theme; trans: Transition | null; clip: string | null; click: number; sign: number };
/** Dos instantes por escena con todo ya colocado, antes de que empiece la transición siguiente. */
export function settledTimes(plan: Plan): number[] {
  return plan.scenes.flatMap((s, i) => (i === plan.scenes.length - 1 ? [s.end - 0.6, s.end - 0.2] : [s.end - 0.14, s.end - 0.03])).map(round);
}
export type Plan = { scenes: PlannedScene[]; caps: Word[][]; sfx: Sfx[]; total: number };

/**
 * Ritmo de cada tipo: separación mínima entre elementos, cuándo entra el primero como tarde
 * (tras empezar la frase) y cuánto queda en pantalla el último, en segundos.
 */
const PACE: Partial<Record<SceneType, { gap: number; first: number; hold: number }>> = {
  chat: { gap: 0.9, first: 1.8, hold: 1.2 },
  barras: { gap: 0.6, first: 1.2, hold: 1.3 },
  tarjetas: { gap: 0.9, first: 1.2, hold: 1.1 },
  pasos: { gap: 1, first: 0.9, hold: 1.1 },
  comparacion: { gap: 0.6, first: 0.8, hold: 1 },
  movil: { gap: 0.6, first: 1.4, hold: 1.1 },
  cronologia: { gap: 1, first: 0.9, hold: 1.1 },
  frase: { gap: 0.08, first: 0.6, hold: 0.7 },
};

const round = (x: number) => Math.round(x * 100) / 100;
const words = (t: string) => plain(t).split(/\s+/).filter(Boolean);

/** Texto de cada elemento que entra por separado: la voz marca cuándo aparece. */
export function anchors(s: ReelScene): string[] {
  switch (s.tipo) {
    case "gancho":
      return [s.titulo.match(/\*([^*]+)\*/)?.[1] ?? plain(s.titulo)];
    case "chat":
      return s.respuestas.map((r) => plain(r.titulo));
    case "dato":
      return [s.cifra];
    case "barras":
      return s.barras.map((b) => `${plain(b.titulo)} ${b.etiqueta}`);
    case "tarjetas":
    case "movil":
      return s.puntos.map((p) => plain(p.titulo));
    case "pasos":
      return s.pasos.map((p) => plain(p.titulo));
    case "comparacion":
      // El hueco del medio deja leer el último «antes» antes de que cambie el panel.
      return [...s.antes.map(plain), "", ...s.despues.map(plain)];
    case "web":
      return [plain(s.titulo)];
    case "frase":
      return words(s.titulo);
    case "cronologia":
      return s.hitos.map((h) => plain(`${h.titulo} ${h.texto ?? ""}`));
    case "cta":
      return [plain(s.boton)];
  }
}

const BASE: Record<SceneType, Theme> = {
  gancho: "claro", chat: "claro", dato: "oscuro", barras: "claro", tarjetas: "claro", pasos: "oscuro",
  comparacion: "claro", web: "azul", movil: "azul", frase: "oscuro", cronologia: "claro", cta: "azul",
};

/** Clip de fondo de cada escena. Las de frase y dato llevan siempre uno, sin repetir el anterior. */
function pickClips(escenas: ReelScene[]): (string | null)[] {
  const all = Object.keys(LIBRARY.clips);
  let prev = "";
  return escenas.map((s) => {
    if (s.tipo !== "dato" && s.tipo !== "frase") return null;
    const own = s.clip && all.includes(s.clip) ? s.clip : null;
    const clip = own ?? all.find((c) => c !== prev && !escenas.some((e) => "clip" in e && e.clip === c)) ?? all.find((c) => c !== prev) ?? all[0];
    prev = clip;
    return clip;
  });
}

/** Temas: se evita repetir el de la escena anterior; el cierre siempre es azul. */
function pickThemes(escenas: ReelScene[], clips: (string | null)[]): Theme[] {
  const out: Theme[] = [];
  escenas.forEach((s, i) => {
    let t = BASE[s.tipo];
    if (!clips[i] && s.tipo !== "cta") {
      const next = escenas[i + 1]?.tipo === "cta" ? "azul" : null;
      const options: Theme[] = [t, "claro", "oscuro", "azul"];
      t = options.find((x) => x !== out[i - 1] && x !== next) ?? t;
    }
    out.push(t);
  });
  return out;
}

/** Transiciones variadas: nunca dos iguales seguidas, y el iris solo si cambia el fondo. */
function pickTransitions(themes: Theme[]): (Transition | null)[] {
  const cycle: Transition[] = ["iris", "barrido", "zoom", "cortina", "empuje"];
  let at = 0;
  return themes.map((t, i) => {
    if (!i) return null;
    if (cycle[at % cycle.length] === "iris" && themes[i - 1] === t) at++;
    return cycle[at++ % cycle.length];
  });
}

export function planReel(escenas: ReelScene[], voices: (Voice | null)[]): Plan {
  const clips = pickClips(escenas);
  const themes = pickThemes(escenas, clips);
  const trans = pickTransitions(themes);
  const scenes: PlannedScene[] = [];
  const caps: Word[][] = [];
  const sfx: Sfx[] = [];
  let start = 0;
  escenas.forEach((s, i) => {
    const v = voices[i];
    const labels = anchors(s);
    const voiceAt = start + (i ? LEAD : FIRST);
    const dur = v?.dur ?? Math.max(2.4, 1.2 + 0.9 * Math.min(labels.length, 5));
    const voiceEnd = voiceAt + dur;
    const last = i === escenas.length - 1;
    const end = last ? Math.max(voiceEnd, start + 2.2) + END : Math.max(voiceEnd + 0.05, start + MIN_SCENE);
    const pace = PACE[s.tipo];
    const cues = cueTimes(labels, v?.words ?? [], dur, pace ? { gap: pace.gap, first: pace.first, limit: end - voiceAt - pace.hold } : {}).map((c) => round(voiceAt + c));
    if (s.tipo === "comparacion") cues.splice(s.antes.length, 1);
    const click = round(Math.max(voiceEnd - 0.15, start + 1.8));
    scenes.push({ start: round(start), end: round(end), voiceAt: round(voiceAt), cues, tema: themes[i], trans: trans[i], clip: clips[i], click, sign: round(Math.max(voiceEnd + 0.08, click + 0.2)) });
    if (v) for (const g of captionGroups(v.words)) caps.push(g.map((w) => ({ text: w.text, start: round(voiceAt + w.start), end: round(voiceAt + w.end) })));

    // Efectos: pocos y siempre con una causa en pantalla. El pico del sonido cae con el movimiento.
    if (i) sfx.push({ file: i % 2 ? "whoosh.mp3" : "whoosh-short.mp3", at: start + TRANSITION / 2 - 0.16, volume: i % 2 ? 0.36 : 0.28 });
    if (s.tipo === "dato") sfx.push({ file: "impact-bass-1.mp3", at: Math.max(start + 0.35, cues[0] - 0.35) + 0.8, volume: 0.13 });
    else if (s.tipo === "cta") sfx.push({ file: "click.mp3", at: click - 0.05, volume: 1.2 });
    else if (["chat", "tarjetas", "pasos", "movil", "cronologia"].includes(s.tipo)) for (const c of cues) sfx.push({ file: "pop.mp3", at: Math.max(c, start + 0.5), volume: 0.42 });
    else if (s.tipo === "barras" || s.tipo === "comparacion") for (const c of cues) sfx.push({ file: "click.mp3", at: Math.max(c, start + 0.5), volume: 0.8 });
    start = end;
  });
  // Un grupo de subtítulos se apaga como tarde cuando empieza el siguiente.
  caps.forEach((g, k) => {
    const next = caps[k + 1]?.[0].start;
    const w = g[g.length - 1];
    if (next != null) w.end = Math.min(Math.max(w.end, Math.min(next, w.end + 0.2)), next);
  });
  return { scenes, caps, sfx: sfx.map((x) => ({ ...x, at: round(Math.max(0, x.at)) })).sort((a, b) => a.at - b.at), total: round(start) };
}

// ── Carpeta de la composición ──

/** Alto entre ancho de un JPEG (para desplazar la captura sin deformarla). */
export function jpegRatio(data: Buffer): number {
  for (let at = 2; at + 9 < data.length; ) {
    if (data[at] !== 0xff) break;
    const marker = data[at + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return data.readUInt16BE(at + 5) / data.readUInt16BE(at + 7);
    at += 2 + data.readUInt16BE(at + 2);
  }
  throw new Error("No se pudo leer el tamaño de la captura");
}

/** JSON que se puede poner dentro de un <script> sin que ningún texto lo cierre. */
const scriptJson = (v: unknown) => JSON.stringify(v).replaceAll("<", "\\u003c");

export function reelHtml(spec: ReelSpec, plan: Plan, brand: Pick<Brand, "name" | "instagram">): string {
  const pickObject = (id: string | undefined, fallback: string) => `objetos/${id && Object.hasOwn(LIBRARY.objetos, id) ? id : fallback}.png`;
  const scenes = spec.escenas.map((s, i) => {
    const { locucion: _locucion, ...rest } = s;
    const extra: Record<string, unknown> = {};
    if (s.tipo === "gancho") extra.objeto = pickObject(s.objeto, "cerebro");
    if (s.tipo === "cta") extra.objeto = pickObject(s.objeto, "mensaje");
    if (s.tipo === "barras") extra.barras = s.barras.map((b) => ({ ...b, valor: Number(b.valor) }));
    if (s.tipo === "web") {
      const c = LIBRARY.capturas[s.captura];
      Object.assign(extra, { captura: `capturas/${s.captura}.jpg`, url: c.url, foco: c.foco, alto: jpegRatio(readFileSync(join(REEL_ASSETS, "capturas", `${s.captura}.jpg`))) });
    }
    return { ...rest, ...extra, ...plan.scenes[i] };
  });
  const sections = plan.scenes.map((p, i) => {
    const dur = round(Math.min(plan.total - p.start, p.end - p.start + TRANSITION + 0.1));
    const rate = Math.min(1, Math.floor((15.3 / dur) * 100) / 100);
    const clip = p.clip
      ? `<div class="clipbox"><video id="v${i}" src="clips/${p.clip}.mp4" data-start="${p.start}" data-duration="${dur}" data-playback-rate="${rate}" data-track-index="${i + 1}" muted playsinline></video></div><div class="shade"></div>`
      : "";
    return `  <section id="s${i}" class="scene ${p.tema}"><div class="bg">${clip}</div><div class="cam"></div></section>`;
  });
  const data = { total: plan.total, transition: TRANSITION, brand: { name: brand.name, handle: brand.instagram ? `@${brand.instagram}` : "" }, scenes, caps: plan.caps };
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=1080, height=1920">
<title>${esc(plain(spec.titulo))}</title>
<link rel="stylesheet" href="reel.css">
<script src="gsap.min.js"></script>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${plan.total}" data-width="1080" data-height="1920" data-fps="30">
${sections.join("\n")}
  <div id="curtain"><i></i><i></i><i></i><i></i><i></i></div>
  <div id="caps"></div>
</div>
<script>window.REEL = ${scriptJson(data)};</script>
<script src="reel.js"></script>
</body>
</html>
`;
}

/** Escribe la carpeta de la composición con solo los assets que usa. */
export function writeComposition(dir: string, spec: ReelSpec, plan: Plan, brand: Pick<Brand, "name" | "instagram">): void {
  mkdirSync(dir, { recursive: true });
  const html = reelHtml(spec, plan, brand);
  writeFileSync(join(dir, "index.html"), html);
  for (const f of ["reel.css", "reel.js", "gsap.min.js"]) copyFileSync(join(REEL_ASSETS, f), join(dir, f));
  cpSync(join(REEL_ASSETS, "fonts"), join(dir, "fonts"), { recursive: true });
  for (const f of new Set(html.match(/(?:objetos|clips|capturas)\/[\w-]+\.(?:png|mp4|jpg)/g) ?? [])) {
    if (!existsSync(join(REEL_ASSETS, f))) continue;
    mkdirSync(join(dir, f.split("/")[0]), { recursive: true });
    copyFileSync(join(REEL_ASSETS, f), join(dir, f));
  }
}

// ── HyperFrames ──

/** Entorno de HyperFrames: sin claves, sin telemetría y sin actualizaciones ni instalaciones. */
export function hyperframesEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const clean = Object.fromEntries(Object.entries(env).filter(([k]) => !/KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|META_IG/i.test(k)));
  return {
    ...clean,
    DO_NOT_TRACK: "1",
    HYPERFRAMES_NO_TELEMETRY: "1",
    HYPERFRAMES_NO_UPDATE_CHECK: "1",
    HYPERFRAMES_NO_AUTO_INSTALL: "1",
    HYPERFRAMES_NO_OPTIONAL_INSTALL: "1",
    HYPERFRAMES_SKIP_SKILLS: "1",
  };
}

/** Ejecuta HyperFrames en local y devuelve su salida y su código. */
export function hyperframes(args: string[], timeoutMs: number): Promise<{ code: number | null; out: string }> {
  const bin = join(ROOT, "node_modules", "hyperframes", "bin", "hyperframes.mjs");
  if (!existsSync(bin)) return Promise.reject(new Error("Falta HyperFrames: ejecuta «npm install --ignore-scripts» en la carpeta de los agentes"));
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [bin, ...args], { cwd: ROOT, env: hyperframesEnv(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    const timer = setTimeout(() => {
      // Cierra también los Chrome que haya abierto.
      if (process.platform === "win32" && p.pid) spawn("taskkill", ["/PID", String(p.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
      else p.kill("SIGKILL");
      reject(new Error("El montaje del vídeo tardó demasiado"));
    }, timeoutMs);
    p.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    p.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out });
    });
  });
}
