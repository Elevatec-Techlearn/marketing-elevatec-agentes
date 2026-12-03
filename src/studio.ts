import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, type Brand } from "./config.ts";
import type { ChatFn } from "./deepseek.ts";
import { checkSpec, cleanSpec, EXAMPLES, FIELDS, type Draft, type DraftKind, type PieceSpec } from "./drafts.ts";
import { figuresIn, findGap, pieceTexts, type Dato } from "./factcheck.ts";
import { modelCost } from "./models.ts";
import { LIBRARY, planReel, REEL_ASSETS, reelHtml, type ReelSpec } from "./motion.ts";
import { plain, slideHtml, type CarouselSpec, type PieceInfo } from "./pieces.ts";
import { CHARS_PER_SECOND } from "./reels.ts";
import type { PieceMeta, Rule } from "./store.ts";
import { alignWords } from "./words.ts";

/**
 * Lo que usa el Estudio: vista previa en vivo (también la animación de los reels, sin montar el
 * vídeo), rehacer una sola slide o escena, y el orden de las piezas (estados y versiones).
 */

// ── Vista previa ──

/**
 * Reproductor de la vista previa de un reel. Va dentro de un marco aislado y solo se comunica con
 * la página con mensajes: recibe play, pause y seek, y devuelve por dónde va.
 */
const PLAYER = `(() => {
  const vids = [...document.querySelectorAll("video")];
  for (const v of vids) { v.muted = true; v.preload = "auto"; }
  let tl = null, t = 0, playing = false, last = 0, told = 0, raf = 0;
  const total = window.REEL.total;
  const say = (reel) => parent.postMessage({ reel, t, total, playing }, "*");
  function show() {
    tl.seek(t, false);
    for (const v of vids) {
      const start = +v.dataset.start, dur = +v.dataset.duration, rate = +v.dataset.playbackRate || 1;
      const on = t >= start && t < start + dur;
      // HyperFrames enseña los clips al montar; aquí los mueve este reproductor.
      v.style.visibility = on ? "inherit" : "hidden";
      if (!on) { v.pause(); continue; }
      const want = (t - start) * rate;
      if (playing) {
        v.playbackRate = rate;
        if (v.paused) v.play().catch(() => {});
        if (Math.abs(v.currentTime - want) > 0.5) v.currentTime = want;
      } else {
        v.pause();
        if (Math.abs(v.currentTime - want) > 0.04) v.currentTime = want;
      }
    }
  }
  function frame(now) {
    if (!playing) return;
    t = Math.min(total, t + Math.min(0.1, (now - last) / 1000));
    last = now;
    if (t >= total) playing = false;
    show();
    if (!playing || now - told > 66) { told = now; say("time"); }
    if (playing) raf = requestAnimationFrame(frame);
  }
  addEventListener("message", (e) => {
    if (e.source !== parent || !tl || !e.data) return;
    const { reel, t: to } = e.data;
    if (reel === "clip") {
      const url = URL.createObjectURL(e.data.blob);
      for (const v of vids) if (v.dataset.clip === e.data.clip) { v.src = url; v.addEventListener("loadeddata", show, { once: true }); }
      return;
    }
    if (typeof to === "number" && Number.isFinite(to)) t = Math.max(0, Math.min(total, to));
    cancelAnimationFrame(raf);
    playing = reel === "play";
    if (playing && t >= total) t = 0;
    show();
    say("time");
    if (playing) { last = performance.now(); raf = requestAnimationFrame(frame); }
  });
  addEventListener("error", (e) => parent.postMessage({ reel: "error", message: String(e.message).slice(0, 200) }, "*"));
  const wait = setInterval(() => {
    tl = window.__timelines && window.__timelines.main;
    if (!tl) return;
    clearInterval(wait);
    show();
    say("ready");
  }, 40);
})();`;

const asset = (path: string) => readFileSync(join(REEL_ASSETS, path));
const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", ttf: "font/ttf" };
const uris = new Map<string, string>();
/** Archivo del motor como data: (los que no existen se dejan como están). */
function dataUri(path: string): string {
  if (!uris.has(path)) {
    if (!existsSync(join(REEL_ASSETS, path))) return path;
    uris.set(path, `data:${MIME[path.split(".").pop()!]};base64,${asset(path).toString("base64")}`);
  }
  return uris.get(path)!;
}

/**
 * Los navegadores pueden impedir que un marco aislado cargue archivos de localhost, así que la
 * vista previa lo lleva todo dentro. Los clips pesan más: la página los baja una vez y se los pasa.
 */
export type Preview = { tipo: "carrusel"; html: string[] } | { tipo: "reel"; html: string; escenas: { inicio: number; fin: number; reposo: number }[]; total: number; clips: string[] };

/** Vista previa de un guion, guardado o a medio editar. Lanza si le falta algo imprescindible. */
export function preview(kind: DraftKind, raw: Record<string, unknown>, brand: Brand): Preview {
  const spec = cleanSpec(kind, raw);
  // Los textos largos no impiden verla; lo que falta o sobra, sí.
  const missing = checkSpec(kind, { ...spec, titulo: spec.titulo || "-", caption: spec.caption || "-" }).errors.filter((e) => !/caracteres|Saldría un reel/.test(e));
  if (missing.length) throw new Error(missing[0]);
  if (kind === "carrusel") {
    const css = readFileSync(join(ROOT, "assets", "carrusel.css"), "utf8");
    return { tipo: "carrusel", html: spec.slides!.map((_, i) => slideHtml(spec as CarouselSpec, i, brand, css)) };
  }
  const reel = spec as ReelSpec;
  // Sin voz todavía: la duración de cada frase se calcula por su longitud.
  const plan = planReel(reel.escenas, reel.escenas.map((s) => {
    const dur = Math.max(0.8, s.locucion.length / CHARS_PER_SECOND);
    return { dur, words: alignWords(s.locucion, [], dur).words };
  }));
  const html = reelHtml(reel, plan, brand)
    .replace(/ src="clips\/([a-z0-9-]+)\.mp4"/g, (_, clip: string) => ` data-clip="${clip}"`)
    .replace(/(?:objetos|capturas)\/[a-z0-9-]+\.(?:png|jpg)/g, dataUri)
    .replace("<head>", () => `<head>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src blob:">`)
    .replace('<link rel="stylesheet" href="reel.css">', () => `<style>${asset("reel.css").toString("utf8").replace(/fonts\/[a-z0-9-]+\.ttf/g, dataUri)}</style>`)
    .replace(/<script src="(gsap\.min\.js|reel\.js)"><\/script>/g, (_, f: string) => `<script>${asset(f).toString("utf8")}</script>`)
    .replace("</body>", () => `<script>${PLAYER}</script>\n</body>`);
  return {
    tipo: "reel",
    html,
    // `reposo`: un momento con todo ya colocado, para enseñar la escena parada.
    escenas: plan.scenes.map((s, i) => ({ inicio: s.start, fin: s.end, reposo: Math.round((i === plan.scenes.length - 1 ? s.end - 0.4 : s.end - 0.08) * 100) / 100 })),
    total: plan.total,
    clips: [...new Set(plan.scenes.flatMap((s) => (s.clip ? [s.clip] : [])))],
  };
}

/** Ruta de un clip de fondo del motor de reels, o null si no es uno de ellos. */
export function previewClip(name: string): string | null {
  return Object.hasOwn(LIBRARY.clips, name) ? join(REEL_ASSETS, "clips", `${name}.mp4`) : null;
}

// ── Rehacer una parte ──

const numbers = (texts: { texto: string }[]) => new Set(texts.flatMap((t) => figuresIn(t.texto)));

/**
 * Propone otra versión de una sola slide o escena. No guarda nada: la persona la ve y decide.
 * No puede traer cifras que no estén ya en la pieza o en sus datos.
 */
export async function rewritePart(
  chat: ChatFn,
  input: { kind: DraftKind; spec: PieceSpec; index: number; instruction: string; datos: Dato[]; brand: Brand; rules: Rule[]; model: string },
): Promise<{ part: Record<string, unknown>; cost: number }> {
  const key = input.kind === "carrusel" ? "slides" : "escenas";
  const unit = input.kind === "carrusel" ? "slide" : "escena";
  const parts = (input.spec[key] ?? []) as unknown as Record<string, unknown>[];
  const current = parts[input.index];
  if (!current) throw new Error(`No existe esa ${unit}`);
  const fixed = input.index === 0 || (input.kind === "reel" && input.index === parts.length - 1);
  const types = fixed ? [String(current.tipo)] : Object.keys(FIELDS[input.kind]).filter((t) => !["portada", "gancho", ...(input.kind === "reel" ? ["cta"] : [])].includes(t));
  const forms = types.map((t) => JSON.stringify((EXAMPLES[input.kind] as Record<string, unknown>)[t])).join("\n");
  const allText = pieceTexts(input.spec as unknown as Record<string, unknown>, input.kind === "carrusel" ? "Slide" : "Escena");
  const allowed = numbers([...allText, ...input.datos.map((d) => ({ texto: `${d.dato} ${d.cita}` })), { texto: input.instruction }]);
  const system = `Eres Musa, la creativa del equipo de marketing de ${input.brand.name}. Reescribes UNA ${unit} de un ${input.kind}, en español y con el tono de la marca (${input.brand.kit.tone ?? "directo y claro"}).
- Cumple lo que pide la persona. Si no pide nada concreto, propón una versión claramente distinta y mejor: otro enfoque u otra forma de contarlo, no las mismas palabras cambiadas.
- Tiene que encajar con la anterior y la siguiente, sin repetirlas.
- No añadas cifras, fechas, clientes, resultados ni afirmaciones que no estén ya en la pieza o en sus datos. No cambies el sentido de un dato. No dejes huecos como «[ENLACE]».
- ${input.kind === "carrusel" ? "Titulares de hasta 90 caracteres y textos de hasta 140 en listas y pasos, y de hasta 260 en el resto" : "Titulares de hasta 70 caracteres, elementos de hasta 40 y «locucion» de 50-120, natural y nombrando los elementos en el mismo orden"}. Listas de 2 a 4 elementos (chat y comparacion, de 1 a 3). La palabra clave del titular va entre *asteriscos*.
- ${fixed ? `Mantén el tipo «${current.tipo}».` : `Puedes cambiar el tipo si así se cuenta mejor${input.kind === "reel" ? ", pero no puede ser igual que el de la escena anterior o la siguiente" : ""}.`}${input.rules.length ? `\nReglas del equipo:\n${input.rules.map((r) => `- ${r.rule}`).join("\n")}` : ""}
Formato (ejemplos de cada tipo que puedes usar; copia solo la forma):
${forms}
Contesta SOLO con el objeto JSON de la ${unit}.`;
  const ask = `PIEZA ENTERA:\n${JSON.stringify(parts)}\n\nDATOS CON FUENTE (los únicos que puedes usar):\n${input.datos.map((d) => `- ${d.dato}`).join("\n") || "(ninguno)"}\n\n${unit.toUpperCase()} QUE TIENES QUE REESCRIBIR (la ${input.index + 1} de ${parts.length}):\n${JSON.stringify(current)}\n\nLO QUE PIDE LA PERSONA: ${input.instruction.trim() || "Otra versión, distinta y mejor."}`;

  const messages: Parameters<ChatFn>[0]["messages"] = [{ role: "system", content: system }, { role: "user", content: ask }];
  let cost = 0;
  let problem = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await chat({ model: input.model, messages, maxTokens: 1500, temperature: 0.9 });
    cost += modelCost(res.model, res.usage);
    const raw = res.message.content ?? "";
    let part: Record<string, unknown> | null = null;
    try {
      const value = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? "") as Record<string, unknown>;
      part = (cleanSpec(input.kind, { [key]: [value] })[key] as unknown as Record<string, unknown>[])[0];
    } catch {
      problem = "La respuesta no es un objeto JSON válido";
    }
    if (part) {
      const label = `${unit === "slide" ? "Slide" : "Escena"} ${input.index + 1}`;
      const next = { ...input.spec, titulo: input.spec.titulo || "-", caption: input.spec.caption || "-", [key]: parts.map((p, i) => (i === input.index ? part : p)) } as PieceSpec;
      // Solo cuentan los fallos de esta parte (y de tener al lado otra del mismo tipo).
      const errors = checkSpec(input.kind, next).errors.filter((e) => e.startsWith(label) || new RegExp(`^Las escenas .*\\b${input.index + 1}\\b`).test(e));
      const texts = pieceTexts({ [key]: [part] }, unit === "slide" ? "Slide" : "Escena");
      const extra = [...numbers(texts)].filter((n) => !allowed.has(n));
      const gap = texts.map((t) => findGap(t.texto)).find(Boolean);
      if (!types.includes(String(part.tipo))) problem = `El tipo tiene que ser ${types.join(", ")}`;
      else if (errors.length) problem = errors.join("; ");
      else if (extra.length) problem = `Has añadido cifras que no están en la pieza ni en sus datos: ${extra.join(", ")}`;
      else if (gap) problem = `Has dejado un hueco sin rellenar: ${gap}`;
      else return { part, cost };
    }
    messages.push({ role: "assistant", content: raw || "(vacío)" }, { role: "user", content: `No vale: ${problem}. Corrígelo y contesta solo con el objeto JSON.` });
  }
  throw Object.assign(new Error(`Musa no ha conseguido una versión válida (${problem}). Prueba a pedirlo de otra forma.`), { cost });
}

// ── Orden de las piezas ──

/** Título sin lo que solo distingue versiones: «(v2, sin cifras)», «· v7», «v3». */
export function versionKey(title: string): string {
  return plain(title)
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\((?=[^)]*\b(?:v\d+|version|reel|\d+ ?s|\d+ (?:slides|escenas)|corregid|ajuste))[^)]*\)/g, " ")
    .replace(/[·:–-]?\s*\bv(?:ersion)?\s?\d+\b.*$/, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export type LibraryPiece = PieceInfo & { estado: "lista" | "publicada" | "archivada"; publicada: string | null; enlace: string | null; borrador: string | null; grupo: string };

/**
 * Añade a cada pieza su estado, su guion y el grupo de versiones al que pertenece: las que salen
 * de un mismo guion y las que tienen el mismo título salvo el número de versión.
 */
export function organize(pieces: PieceInfo[], meta: PieceMeta[], drafts: Pick<Draft, "id" | "piece_id" | "origin">[]): LibraryPiece[] {
  const byId = new Map(pieces.map((p) => [p.id, p]));
  const draftOf = new Map(drafts.flatMap((d) => (d.piece_id ? [[d.piece_id, d] as const] : [])));
  const state = new Map(meta.map((m) => [m.piece_id, m]));
  const group = (id: string, seen = new Set<string>()): string => {
    const p = byId.get(id);
    const parent = draftOf.get(id)?.origin;
    if (parent && byId.has(parent) && !seen.has(parent)) return group(parent, seen.add(id));
    return p ? `${p.tipo}:${versionKey(p.titulo) || p.id}` : id;
  };
  return pieces.map((p) => {
    const m = state.get(p.id);
    return { ...p, estado: m?.status ?? "lista", publicada: m?.published_on ?? null, enlace: m?.link ?? null, borrador: draftOf.get(p.id)?.id ?? null, grupo: group(p.id) };
  });
}

/** Comprueba los datos del estado de una pieza. Devuelve un error o null. */
export function checkPieceState(s: { status: unknown; published_on?: unknown; link?: unknown }): string | null {
  if (!["lista", "publicada", "archivada"].includes(String(s.status))) return "Estado no válido";
  if (s.published_on) {
    const day = String(s.published_on);
    // Date.parse acepta el 31 de febrero (lo pasa a marzo): la fecha tiene que salir igual al volver.
    const real = /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) && new Date(`${day}T12:00:00Z`).toISOString().slice(0, 10) === day;
    if (!real) return "La fecha no es válida";
    if (day > new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)) return "La fecha de publicación no puede ser futura";
  }
  if (s.link) {
    try {
      if (new URL(String(s.link)).protocol !== "https:") return "El enlace tiene que empezar por https://";
    } catch {
      return "El enlace no es válido";
    }
  }
  return null;
}
