import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { cleanText, decodeEntities } from "./radar.ts";

/**
 * Lectura de páginas web para Radar y Brújula: texto legible de una URL y auditoría SEO/GEO
 * de una página (títulos, metadatos, encabezados, datos estructurados, robots, sitemap, llms.txt).
 */

const UA = "Mozilla/5.0 (compatible; ElevatecAgentes/1.0; +https://elevatectechlearn.com)";

/** Solo http(s) públicos: el modelo elige las URLs y no debe poder leer la red local. */
export function assertPublicUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`URL no válida: ${raw}`);
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error("Solo se pueden leer páginas http o https");
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const privateHost =
    (isIP(h) > 0 && isPrivateIp(h)) ||
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    /^(127\.|10\.|0\.|169\.254\.|192\.168\.)/.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    h === "::1" ||
    /^f[cd][0-9a-f]{2}:/.test(h) ||
    /^fe80:/.test(h);
  if (privateHost) throw new Error("No se pueden leer direcciones de la red local");
  return u;
}

/** Direcciones que no son de internet: este PC, la red local y rangos reservados. */
const PRIVATE = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const)
  PRIVATE.addSubnet(net, bits, "ipv4");
// Las IPv4 escritas como IPv6 (::ffff:…) se pasan a IPv4 antes de comprobarlas.
for (const [net, bits] of [["::", 127], ["64:ff9b::", 96], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) PRIVATE.addSubnet(net, bits, "ipv6");
export function isPrivateIp(ip: string): boolean {
  const v6 = ip.toLowerCase();
  const mapped = v6.match(/^(?:0*:)*:?ffff:(\d+\.\d+\.\d+\.\d+)$/)?.[1] ?? (() => {
    const hex = v6.match(/^(?:0*:)*:?ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (!hex) return null;
    const n = (parseInt(hex[1], 16) << 16) | parseInt(hex[2], 16);
    return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
  })();
  if (mapped) return isPrivateIp(mapped);
  // Una IPv4 nunca coincide con un rango IPv6.
  return isIP(ip) === 4 ? PRIVATE.check(ip, "ipv4") : PRIVATE.check(ip, "ipv6");
}

/**
 * Comprueba también a qué IP apunta el nombre: un dominio público puede apuntar a 127.0.0.1.
 * `resolve` se puede cambiar en los tests.
 */
export async function assertPublicHost(u: URL, resolve: (host: string) => Promise<string[]> = async (host) => (await lookup(host, { all: true })).map((a) => a.address)): Promise<void> {
  const h = u.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  let ips: string[];
  try {
    ips = isIP(h) ? [h] : await resolve(h);
  } catch {
    throw new Error(`No se encuentra el dominio ${h}`);
  }
  if (!ips.length || ips.some(isPrivateIp)) throw new Error("No se pueden leer direcciones de la red local");
}

/**
 * Pide una URL pública siguiendo como mucho 5 redirecciones, y comprueba cada salto: una página
 * pública no puede redirigir a la red local.
 */
export async function safeFetch(raw: string, init: RequestInit & { timeout: number }, resolve?: (host: string) => Promise<string[]>): Promise<Response> {
  let u = assertPublicUrl(raw);
  for (let hop = 0; ; hop++) {
    await assertPublicHost(u, resolve);
    const res = await fetch(u, { ...init, redirect: "manual", signal: AbortSignal.timeout(init.timeout) });
    const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!next) return Object.defineProperty(res, "url", { value: u.toString() });
    if (hop >= 5) throw new Error("Demasiadas redirecciones");
    await res.body?.cancel();
    u = assertPublicUrl(new URL(next, u).toString());
  }
}

export async function fetchHtml(raw: string): Promise<{ url: string; status: number; html: string }> {
  const res = await safeFetch(raw, {
    headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "es-ES,es;q=0.9,en;q=0.8" },
    timeout: 15_000,
  });
  const type = res.headers.get("content-type") ?? "";
  if (!/html|xml|text/i.test(type)) throw new Error(`No es una página web (${type || "sin tipo"})`);
  const html = (await res.text()).slice(0, 8_000_000);
  return { url: res.url, status: res.status, html };
}

function stripNoise(html: string): string {
  return html.replace(/<(script|style|noscript|svg|template|iframe)[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ");
}

/** Texto principal de la página, con saltos de línea en los bloques. */
export function pageText(html: string, max = 6000): string {
  const body = stripNoise(html.match(/<body[\s\S]*<\/body>/i)?.[0] ?? html)
    .replace(/<(header|nav|footer)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|section|article|br|tr)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n");
  const text = decodeEntities(body.replace(/<[^>]+>/g, " "))
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
  return text.length > max ? text.slice(0, max) + "…" : text;
}

/**
 * Trozo literal de un texto largo donde más aparece lo que se busca (o el principio si no se busca
 * nada o no está). Sirve para encontrar un artículo concreto en una ley o en una página muy larga.
 */
export function excerptAround(text: string, query: string, max: number): string {
  if (text.length <= max) return text;
  const norm = (t: string) => t.toLowerCase().replace(/[áàä]/g, "a").replace(/[éèë]/g, "e").replace(/[íìï]/g, "i").replace(/[óòö]/g, "o").replace(/[úùü]/g, "u");
  const hay = norm(text);
  const terms = [...new Set(norm(query).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3 || /\d/.test(w)))];
  let best = { score: 0, at: 0 };
  const step = Math.max(200, Math.floor(max / 3));
  for (let at = 0; at < text.length; at += step) {
    const part = hay.slice(at, at + max);
    let score = 0;
    for (const t of terms) {
      const times = part.split(t).length - 1;
      if (times) score += 10 + Math.min(times, 5);
    }
    if (score > best.score) best = { score, at };
  }
  if (!best.score) return text.slice(0, max) + "…";
  return (best.at ? "…" : "") + text.slice(best.at, best.at + max) + (best.at + max < text.length ? "…" : "");
}

function attr(tagHtml: string, name: string): string | null {
  const m = tagHtml.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return m ? decodeEntities(m[2] ?? m[3] ?? m[4] ?? "") : null;
}

function metaContent(html: string, key: string): string | null {
  for (const m of html.matchAll(/<meta\s[^>]*>/gi)) {
    const t = m[0];
    if ((attr(t, "name") ?? attr(t, "property") ?? "").toLowerCase() === key) return attr(t, "content");
  }
  return null;
}

function headings(html: string, level: number): string[] {
  return [...html.matchAll(new RegExp(`<h${level}[^>]*>([\\s\\S]*?)</h${level}>`, "gi"))].map((m) => cleanText(m[1])).filter(Boolean);
}

function jsonLdTypes(html: string): string[] {
  const types = new Set<string>();
  const visit = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== "object") return;
    const o = node as Record<string, unknown>;
    const t = o["@type"];
    if (typeof t === "string") types.add(t);
    else if (Array.isArray(t)) t.forEach((x) => typeof x === "string" && types.add(x));
    if (o["@graph"]) visit(o["@graph"]);
  };
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      visit(JSON.parse(m[1]));
    } catch {
      types.add("(JSON-LD con errores)");
    }
  }
  return [...types];
}

export type PageAudit = {
  url: string;
  titulo: string | null;
  titulo_caracteres: number;
  descripcion: string | null;
  descripcion_caracteres: number;
  noindex: boolean;
  canonical: string | null;
  idioma: string | null;
  h1: string[];
  h2: string[];
  open_graph: { titulo: boolean; descripcion: boolean; imagen: boolean };
  datos_estructurados: string[];
  palabras: number;
  imagenes: number;
  /** Sin atributo alt (las decorativas, con alt="", son correctas y van aparte). */
  imagenes_sin_alt: number;
  imagenes_decorativas: number;
  enlaces_internos: number;
  enlaces_externos: number;
  avisos: string[];
};

/** Auditoría de una página a partir de su HTML (sin red). */
export function auditHtml(html: string, url: string): PageAudit {
  const head = html.match(/<head[\s\S]*?<\/head>/i)?.[0] ?? html;
  const title = cleanText(head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "") || null;
  const description = metaContent(head, "description")?.trim() || null;
  const robots = (metaContent(head, "robots") ?? "").toLowerCase();
  const canonicalTag = [...head.matchAll(/<link\s[^>]*>/gi)].map((m) => m[0]).find((t) => (attr(t, "rel") ?? "").toLowerCase() === "canonical");
  const lang = attr(html.match(/<html[^>]*>/i)?.[0] ?? "", "lang");
  const clean = stripNoise(html);
  const words = cleanText(clean.match(/<body[\s\S]*<\/body>/i)?.[0] ?? clean).split(/\s+/).filter((w) => /\p{L}/u.test(w)).length;
  const imgs = [...html.matchAll(/<img\s[^>]*>/gi)].map((m) => m[0]);
  const host = new URL(url).hostname;
  let internal = 0;
  let external = 0;
  for (const m of html.matchAll(/<a\s[^>]*>/gi)) {
    const href = attr(m[0], "href");
    if (!href || href.startsWith("#") || /^(mailto|tel|javascript):/i.test(href)) continue;
    try {
      if (new URL(href, url).hostname === host) internal++;
      else external++;
    } catch {
      /* enlace roto: no cuenta */
    }
  }
  const h1 = headings(clean, 1);
  const ld = jsonLdTypes(html);

  const audit: PageAudit = {
    url,
    titulo: title,
    titulo_caracteres: title?.length ?? 0,
    descripcion: description,
    descripcion_caracteres: description?.length ?? 0,
    noindex: robots.includes("noindex"),
    canonical: canonicalTag ? attr(canonicalTag, "href") : null,
    idioma: lang,
    h1,
    h2: headings(clean, 2).slice(0, 12),
    open_graph: {
      titulo: !!metaContent(head, "og:title"),
      descripcion: !!metaContent(head, "og:description"),
      imagen: !!metaContent(head, "og:image"),
    },
    datos_estructurados: ld,
    palabras: words,
    imagenes: imgs.length,
    imagenes_sin_alt: imgs.filter((t) => attr(t, "alt") === null).length,
    imagenes_decorativas: imgs.filter((t) => attr(t, "alt") !== null && !attr(t, "alt")!.trim()).length,
    enlaces_internos: internal,
    enlaces_externos: external,
    avisos: [],
  };

  const a = audit.avisos;
  if (!title) a.push("Falta el <title>.");
  else if (title.length > 60) a.push(`El título tiene ${title.length} caracteres: Google corta hacia los 60.`);
  if (!description) a.push("Falta la meta descripción.");
  else if (description.length > 160) a.push(`La meta descripción tiene ${description.length} caracteres: mejor por debajo de 160.`);
  if (audit.noindex) a.push("La página tiene noindex: no saldrá en Google.");
  if (h1.length !== 1) a.push(`Tiene ${h1.length} H1: lo recomendable es uno.`);
  if (!audit.canonical) a.push("No tiene canonical.");
  if (!lang) a.push("Falta el atributo lang en <html>.");
  if (!ld.length) a.push("No tiene datos estructurados (JSON-LD): ayudan a Google y a los motores de IA a entender la página.");
  if (audit.imagenes_sin_alt) a.push(`${audit.imagenes_sin_alt} de ${audit.imagenes} imágenes sin texto alternativo.`);
  if (words < 300) a.push(`Solo ${words} palabras de contenido: poco texto para posicionar y para que la IA la cite.`);
  if (!audit.open_graph.imagen) a.push("Sin og:image: al compartirla en redes no saldrá imagen.");
  return audit;
}

async function exists(url: string): Promise<boolean> {
  try {
    const res = await safeFetch(url, { headers: { "User-Agent": UA }, timeout: 8_000 });
    const type = res.headers.get("content-type") ?? "";
    return res.ok && !/html/i.test(type);
  } catch {
    return false;
  }
}

/** Auditoría de la página y de los ficheros del sitio que leen Google y los motores de IA. */
export async function auditSite(raw: string): Promise<PageAudit & { robots_txt: boolean; sitemap_xml: boolean; llms_txt: boolean }> {
  const page = await fetchHtml(raw);
  if (page.status >= 400) throw new Error(`La página responde con error HTTP ${page.status}`);
  const audit = auditHtml(page.html, page.url);
  const origin = new URL(page.url).origin;
  const [robots, sitemap, llms] = await Promise.all([
    exists(`${origin}/robots.txt`),
    exists(`${origin}/sitemap.xml`),
    exists(`${origin}/llms.txt`),
  ]);
  if (!robots) audit.avisos.push("No hay robots.txt.");
  if (!sitemap) audit.avisos.push("No hay sitemap.xml en la raíz.");
  if (!llms) audit.avisos.push("No hay llms.txt: es opcional, pero ayuda a los motores de IA a entender el sitio.");
  return { ...audit, robots_txt: robots, sitemap_xml: sitemap, llms_txt: llms };
}
