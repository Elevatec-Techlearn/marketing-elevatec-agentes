import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT, type Brand } from "./config.ts";
import { makeZip } from "./zip.ts";

/**
 * De la idea a la pieza: Musa describe el carrusel como datos (tipo de slide y textos) y aquí se
 * pinta con la plantilla de la marca (assets/carrusel.css) y se pasa a PNG 1080×1350 con Chrome.
 * El modelo nunca escribe HTML: todo el texto se escapa. Las piezas se guardan en
 * piezas/<marca>/<fecha>-<titulo>/ con slides.html, 01.png…, CAPTION.txt y pieza.json.
 */

export type Point = { titulo: string; texto?: string };
export type Slide =
  | { tipo: "portada"; antetitulo?: string; titulo: string; subtitulo?: string }
  | { tipo: "dato"; antetitulo?: string; cifra: string; texto: string; fuente?: string }
  | { tipo: "lista"; antetitulo?: string; titulo: string; puntos: Point[] }
  | { tipo: "pasos"; antetitulo?: string; titulo?: string; pasos: Point[] }
  | { tipo: "frase"; antetitulo?: string; titulo: string; texto?: string; fuente?: string }
  | { tipo: "cta"; antetitulo?: string; titulo: string; texto?: string; boton: string };
export type CarouselSpec = { titulo: string; slides: Slide[]; caption: string };

export type PieceInfo = {
  id: string;
  marca: string;
  titulo: string;
  tipo: "carrusel" | "reel";
  slides: number;
  /** Reels: el vídeo y su duración en segundos. */
  video?: string;
  duracion?: number;
  /** Reels: si lleva locución (sin clave de OpenAI va solo con música). */
  voz?: boolean;
  /** Avisos de longitud (no impiden crearlo). */
  avisos?: string[];
  creada: string;
  imagenes: string[];
  caption: string;
};

const LIMITS = { titulo: 90, antetitulo: 40, subtitulo: 160, texto: 260, cifra: 18, fuente: 120, boton: 40, punto: 60 };
const TYPES = ["portada", "dato", "lista", "pasos", "frase", "cta"];

export function piecesDir(root = join(ROOT, "piezas")): string {
  return root;
}

/** Errores que impiden crear el carrusel, en un lenguaje que el modelo pueda corregir. */
export function validateCarousel(spec: CarouselSpec): string[] {
  return checkCarousel(spec).errors;
}

/**
 * Errores de estructura (bloquean) y avisos de longitud. Pasarse del largo recomendado solo avisa:
 * la plantilla reduce la letra para que quepa. Bloquea a partir de un 50 % más.
 */
export function checkCarousel(spec: CarouselSpec): { errors: string[]; warnings: string[] } {
  const errs: string[] = [];
  const warns: string[] = [];
  if (!spec || typeof spec !== "object") return { errors: ["El carrusel no es un objeto"], warnings: [] };
  if (!spec.titulo?.trim()) errs.push("Falta el título del carrusel");
  if (!spec.caption?.trim()) errs.push("Falta el caption");
  if (!Array.isArray(spec.slides) || spec.slides.length < 3 || spec.slides.length > 10) errs.push("Tiene que tener entre 3 y 10 slides");
  (spec.slides ?? []).forEach((s, i) => {
    const n = `Slide ${i + 1}`;
    if (!TYPES.includes(s?.tipo)) return errs.push(`${n}: tipo ${s?.tipo ? `«${String(s.tipo).slice(0, 30)}» ` : "vacío o "}no válido (usa ${TYPES.join(", ")})`);
    const long = (field: string, value: unknown, max: number) => {
      if (typeof value !== "string" || value.length <= max) return;
      if (value.length > Math.round(max * 1.5)) errs.push(`${n}: «${field}» tiene ${value.length} caracteres; acórtalo a unos ${max}`);
      else warns.push(`${n}: «${field}» es largo (${value.length} caracteres; lo recomendable son ${max}), se ha reducido la letra`);
    };
    const need = (field: string, value: unknown) => {
      if (typeof value !== "string" || !value.trim()) errs.push(`${n} (${s.tipo}): falta «${field}»`);
    };
    const r = s as Record<string, unknown>;
    long("antetitulo", r.antetitulo, LIMITS.antetitulo);
    long("titulo", r.titulo, LIMITS.titulo);
    long("subtitulo", r.subtitulo, LIMITS.subtitulo);
    long("texto", r.texto, LIMITS.texto);
    long("fuente", r.fuente, LIMITS.fuente);
    if (s.tipo === "portada" || s.tipo === "lista" || s.tipo === "frase" || s.tipo === "cta") need("titulo", r.titulo);
    if (s.tipo === "dato") {
      need("cifra", r.cifra);
      need("texto", r.texto);
      long("cifra", r.cifra, LIMITS.cifra);
    }
    if (s.tipo === "cta") {
      need("boton", r.boton);
      long("boton", r.boton, LIMITS.boton);
    }
    if (s.tipo === "lista" || s.tipo === "pasos") {
      const items = (s.tipo === "lista" ? s.puntos : s.pasos) as Point[] | undefined;
      if (!Array.isArray(items) || items.length < 2 || items.length > 4) errs.push(`${n} (${s.tipo}): pon entre 2 y 4 ${s.tipo === "lista" ? "puntos" : "pasos"}`);
      else
        items.forEach((p, j) => {
          if (!p?.titulo?.trim()) errs.push(`${n}: el elemento ${j + 1} no tiene título`);
          long(`elemento ${j + 1} título`, p?.titulo, LIMITS.punto);
          long(`elemento ${j + 1} texto`, p?.texto, 140);
        });
    }
  });
  if (spec.slides?.length && spec.slides[0].tipo !== "portada") errs.push("La primera slide tiene que ser de tipo portada");
  return { errors: errs, warnings: warns };
}

export const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** Texto escapado; lo que va entre *asteriscos* sale resaltado en azul. */
export const rich = (t = "") => esc(t).replace(/\*([^*]+)\*/g, '<span class="hl">$1</span>');
export const plain = (t = "") => t.replace(/\*/g, "");

/** Tamaño del titular según su longitud, para que quepa sin desbordar. */
function titleSize(t: string, big: number): number {
  const n = plain(t).length;
  return n <= 30 ? big : n <= 50 ? Math.round(big * 0.85) : n <= 70 ? Math.round(big * 0.72) : Math.round(big * 0.62);
}

export const ORBIT =
  '<svg class="orbit" style="right:-300px;bottom:-260px" width="980" height="980" viewBox="0 0 980 980"><g fill="none" stroke="#1e90ff" stroke-width="2"><ellipse cx="490" cy="490" rx="460" ry="260" transform="rotate(-24 490 490)" opacity=".35"/><ellipse cx="490" cy="490" rx="360" ry="200" transform="rotate(-24 490 490)" opacity=".22"/></g><circle cx="300" cy="700" r="13" fill="#1e90ff"/></svg>';

export function slideBody(s: Slide): string {
  const kicker = s.antetitulo ? `<p class="kicker">${esc(s.antetitulo)}</p>` : "";
  switch (s.tipo) {
    case "portada":
      return `${kicker}<h1 style="font-size:${titleSize(s.titulo, 104)}px">${rich(s.titulo)}</h1>${s.subtitulo ? `<p class="lead">${rich(s.subtitulo)}</p>` : ""}`;
    case "dato": {
      const size = s.cifra.length <= 4 ? 300 : s.cifra.length <= 7 ? 230 : s.cifra.length <= 11 ? 170 : 128;
      return `${kicker}<p class="mega" style="font-size:${size}px">${esc(s.cifra)}</p><p class="lead" style="color:var(--ink);font-weight:600">${rich(s.texto)}</p>`;
    }
    case "lista":
      return `${kicker}<h2 style="font-size:${titleSize(s.titulo, 78)}px">${rich(s.titulo)}</h2><div class="cards${s.puntos.length > 3 ? " compact" : ""}">${s.puntos
        .map((p) => `<div class="card nolead"><h3>${rich(p.titulo)}</h3>${p.texto ? `<p>${rich(p.texto)}</p>` : ""}</div>`)
        .join("")}</div>`;
    case "pasos":
      return `${kicker}${s.titulo ? `<h2 style="font-size:${titleSize(s.titulo, 78)}px">${rich(s.titulo)}</h2>` : ""}<div class="steps${s.pasos.length > 3 ? " compact" : ""}">${s.pasos
        .map((p, i) => `<div class="step"><span class="n">${String(i + 1).padStart(2, "0")}</span><div><h3>${rich(p.titulo)}</h3>${p.texto ? `<p>${rich(p.texto)}</p>` : ""}</div></div>`)
        .join("")}</div>`;
    case "frase":
      return `${kicker}<h2 style="font-size:${titleSize(s.titulo, 78)}px">${rich(s.titulo)}</h2>${s.texto ? `<p class="lead">${rich(s.texto)}</p>` : ""}`;
    case "cta":
      return `${kicker}<h2 style="font-size:${titleSize(s.titulo, 78)}px">${rich(s.titulo)}</h2>${s.texto ? `<p class="lead">${rich(s.texto)}</p>` : ""}<p class="pill">${esc(s.boton)}</p>`;
  }
}

/** HTML de una slide (todas comparten la plantilla). Encoge el texto si aun así no cabe. */
export function slideHtml(spec: CarouselSpec, i: number, brand: Pick<Brand, "name" | "instagram">, css: string): string {
  const s = spec.slides[i];
  const total = spec.slides.length;
  const count = `${String(i + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}`;
  const cls = s.tipo === "cta" ? "slide cta on" : i % 2 === 1 ? "slide paper on" : "slide on";
  const source = (s.tipo === "dato" || s.tipo === "frase") && s.fuente ? `<span class="src">Fuente: ${esc(s.fuente.replace(/^fuentes?\s*:\s*/i, ""))}</span>` : `<span>${brand.instagram ? "@" + esc(brand.instagram) : esc(brand.name)}</span>`;
  const swipe = i < total - 1 ? '<span class="swipe">Desliza →</span>' : "<span></span>";
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>${esc(plain(spec.titulo))} · ${i + 1}</title>
<style>${css}
.card.nolead { grid-template-columns: 1fr; }
.step h3 { margin-top: 6px; }
.body:has(.compact) { gap: 26px; }
.cards.compact { gap: 14px; }
.cards.compact .card { padding: 20px 28px; }
.steps.compact { gap: 22px; }
</style></head><body>
<section class="${cls}">
  <div class="top"><span class="brand">${esc(brand.name)}<b>.</b></span><span class="count">${count}</span></div>
  <div class="body">${slideBody(s)}</div>
  <div class="foot">${source}${swipe}</div>
  ${i === 0 ? ORBIT : ""}
</section>
<script>
// La cifra grande va en una sola línea: se reduce hasta que quepa a lo ancho.
for (const mega of document.querySelectorAll(".mega")) {
  mega.style.whiteSpace = "nowrap";
  for (let k = 0; k < 30 && mega.scrollWidth > mega.clientWidth; k++) mega.style.fontSize = parseFloat(getComputedStyle(mega).fontSize) * 0.95 + "px";
}
// Si el texto no cabe, se reduce poco a poco (hasta un 40 %).
const body = document.querySelector(".body");
for (let k = 0; k < 10 && body.scrollHeight > body.clientHeight + 2; k++)
  for (const el of body.querySelectorAll("h1,h2,h3,.lead,.card p,.step p,.mega"))
    el.style.fontSize = parseFloat(getComputedStyle(el).fontSize) * 0.95 + "px";
document.body.dataset.overflow = body.scrollHeight > body.clientHeight + 2 ? "1" : "0";
</script>
</body></html>`;
}

export function slug(text: string): string {
  return (
    plain(text)
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 50) || "carrusel"
  );
}

export function findChrome(): string {
  const candidates = [
    process.env.CHROME,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter((x): x is string => !!x);
  const found = candidates.find((c) => existsSync(c));
  if (!found) throw new Error("No encuentro Chrome ni Edge para pasar el carrusel a PNG (define CHROME con su ruta)");
  return found;
}

export type Screenshot = (htmlPath: string, pngPath: string) => Promise<void>;

/** Captura con Chrome sin ventana, dejando tiempo a que carguen las fuentes. */
export const chromeScreenshot: Screenshot = (htmlPath, pngPath) => screenshotAt(htmlPath, pngPath, 1080, 1350);

/** Captura a un tamaño concreto (los reels van a 1080×1920). */
export const screenshotAt = (htmlPath: string, pngPath: string, width: number, height: number): Promise<void> =>
  new Promise((resolve, reject) => {
    const p = spawn(
      findChrome(),
      [
        "--headless=new",
        "--disable-gpu",
        "--hide-scrollbars",
        "--no-first-run",
        "--force-device-scale-factor=1",
        `--window-size=${width},${height}`,
        "--virtual-time-budget=8000",
        `--screenshot=${pngPath}`,
        pathToFileURL(htmlPath).href,
      ],
      { stdio: "ignore", windowsHide: true },
    );
    const timer = setTimeout(() => {
      p.kill();
      reject(new Error("Chrome tardó demasiado en hacer la captura"));
    }, 60_000);
    p.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    p.on("exit", () => {
      clearTimeout(timer);
      existsSync(pngPath) ? resolve() : reject(new Error("Chrome no generó la imagen"));
    });
  });

/** Crea la carpeta de la pieza, las slides en HTML y PNG, el caption y la ficha. */
export async function createCarousel(
  spec: CarouselSpec,
  brand: Pick<Brand, "slug" | "name" | "instagram">,
  opts: { root?: string; screenshot?: Screenshot; today?: string } = {},
): Promise<PieceInfo> {
  const { errors, warnings } = checkCarousel(spec);
  if (errors.length) throw new Error(errors.join("; "));
  const css = readFileSync(join(ROOT, "assets", "carrusel.css"), "utf8");
  const root = piecesDir(opts.root);
  const date = opts.today ?? new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });
  let id = `${date}-${slug(spec.titulo)}`;
  for (let k = 2; existsSync(join(root, brand.slug, id)); k++) id = `${date}-${slug(spec.titulo)}-${k}`;
  const dir = join(root, brand.slug, id);
  mkdirSync(dir, { recursive: true });
  const shot = opts.screenshot ?? chromeScreenshot;
  const images: string[] = [];
  // De 3 en 3 para no abrir demasiados Chrome a la vez.
  const jobs = spec.slides.map((_, i) => async () => {
    const name = String(i + 1).padStart(2, "0");
    const html = join(dir, `${name}.html`);
    writeFileSync(html, slideHtml(spec, i, brand, css));
    await shot(html, join(dir, `${name}.png`));
    images[i] = `${name}.png`;
  });
  for (let k = 0; k < jobs.length; k += 3) await Promise.all(jobs.slice(k, k + 3).map((j) => j()));
  const caption = spec.caption.trim();
  writeFileSync(join(dir, "CAPTION.txt"), caption + "\n");
  const info: PieceInfo = {
    id,
    marca: brand.slug,
    titulo: plain(spec.titulo),
    tipo: "carrusel",
    slides: spec.slides.length,
    creada: new Date().toISOString(),
    imagenes: images,
    caption,
    ...(warnings.length ? { avisos: warnings } : {}),
  };
  writeFileSync(join(dir, "pieza.json"), JSON.stringify({ ...info, spec }, null, 2));
  return info;
}

export function listPieces(brand: string, root?: string): PieceInfo[] {
  if (!/^[a-z0-9-]+$/.test(brand)) throw new Error("Marca no válida");
  const dir = join(piecesDir(root), brand);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((d) => existsSync(join(dir, d, "pieza.json")))
    .map((d) => {
      const { spec: _spec, ...info } = JSON.parse(readFileSync(join(dir, d, "pieza.json"), "utf8")) as PieceInfo & { spec: unknown };
      return info;
    })
    .sort((a, b) => b.creada.localeCompare(a.creada));
}

/** ZIP de un carrusel con todas sus slides en orden y el caption. Null si no existe o no es un carrusel. */
export function carouselZip(brand: string, id: string, root?: string): { filename: string; data: Buffer } | null {
  const meta = pieceFile(brand, id, "pieza.json", root);
  if (!meta) return null;
  const info = JSON.parse(readFileSync(meta, "utf8")) as PieceInfo;
  if (info.tipo !== "carrusel") return null;
  const files = info.imagenes.map((img) => {
    const path = pieceFile(brand, id, img, root);
    if (!path) throw new Error(`Falta la imagen ${img} de este carrusel`);
    return { name: img, data: readFileSync(path) };
  });
  files.push({ name: "CAPTION.txt", data: Buffer.from(info.caption + "\n", "utf8") });
  return { filename: `${id}.zip`, data: makeZip(files) };
}

/** Ruta segura de un archivo de una pieza, o null si no es válida. */
/**
 * Miniatura JPG (400 px de ancho) de una imagen de una pieza, hecha con ffmpeg la primera vez y
 * guardada en _mini. Si no se puede hacer, null (se sirve la imagen original).
 */
export async function pieceThumb(brand: string, id: string, file: string, run: (cmd: "ffmpeg", args: string[]) => Promise<string>, root?: string): Promise<string | null> {
  const src = /\.png$/.test(file) ? pieceFile(brand, id, file, root) : null;
  if (!src) return null;
  const out = join(piecesDir(root), brand, id, "_mini", file.replace(/\.png$/, ".jpg"));
  if (existsSync(out) && statSync(out).mtimeMs >= statSync(src).mtimeMs) return out;
  try {
    mkdirSync(dirname(out), { recursive: true });
    await run("ffmpeg", ["-i", src, "-vf", "scale=400:-2", "-q:v", "4", out]);
    return existsSync(out) ? out : null;
  } catch {
    return null;
  }
}

export function pieceFile(brand: string, id: string, file: string, root?: string): string | null {
  if (!/^[a-z0-9-]+$/.test(brand) || !/^[\w-]+$/.test(id) || !/^[\w-]+\.(png|html|txt|json|mp4)$/.test(file)) return null;
  const p = join(piecesDir(root), brand, id, file);
  return existsSync(p) ? p : null;
}
