import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, type Brand } from "./config.ts";
import { words } from "./learning.ts";
import { fetchHtml, pageText } from "./web.ts";

/**
 * Biblioteca de conocimiento de cada marca: documentos en conocimiento/<marca>/*.md que los
 * agentes consultan antes de escribir (servicios, precios, casos, preguntas frecuentes, posts que
 * funcionaron, respuestas del CEO…). Los que empiezan por "web-" se importan de la web de la marca
 * y se sustituyen al reimportar; el resto los escribe el equipo.
 * Formato: "# Título", una línea opcional "Fuente: <url>" y el texto.
 */

export type KnowledgeDoc = { file: string; title: string; source: string | null; text: string; updated: string; imported: boolean };
export type KnowledgeHit = { documento: string; fuente: string | null; texto: string };

const CHUNK_CHARS = 900;
const FILE_RE = /^[a-z0-9][\w-]{0,80}\.md$/;

export function knowledgeDir(brand: string, root = join(ROOT, "conocimiento")): string {
  if (!/^[a-z0-9-]+$/.test(brand)) throw new Error("Marca no válida");
  return join(root, brand);
}

export function parseDoc(file: string, raw: string, updated = ""): KnowledgeDoc {
  const lines = raw.replace(/\r/g, "").split("\n");
  let title = file.replace(/\.md$/, "");
  let source: string | null = null;
  if (lines[0]?.startsWith("# ")) title = lines.shift()!.slice(2).trim();
  while (lines.length && !lines[0].trim()) lines.shift();
  const m = lines[0]?.match(/^Fuente:\s*(\S+)/i);
  if (m) {
    source = m[1];
    lines.shift();
  }
  return { file, title, source, text: lines.join("\n").trim(), updated, imported: file.startsWith("web-") };
}

export function loadKnowledge(brand: string, root?: string): KnowledgeDoc[] {
  const dir = knowledgeDir(brand, root);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => FILE_RE.test(f))
    .sort()
    .map((f) => parseDoc(f, readFileSync(join(dir, f), "utf8"), statSync(join(dir, f)).mtime.toISOString()));
}

function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60) || "documento"
  );
}

function serializeDoc(title: string, text: string, source?: string | null): string {
  return `# ${title.trim()}\n${source ? `Fuente: ${source}\n` : ""}\n${text.trim()}\n`;
}

export function saveDoc(brand: string, doc: { title: string; text: string; source?: string | null; file?: string }, root?: string): string {
  const title = doc.title.trim();
  const text = doc.text.trim();
  if (!title || title.length > 150) throw new Error("El título tiene que tener entre 1 y 150 caracteres");
  if (!text) throw new Error("El documento está vacío");
  if (text.length > 60_000) throw new Error("El documento es demasiado largo (máximo 60.000 caracteres)");
  const dir = knowledgeDir(brand, root);
  mkdirSync(dir, { recursive: true });
  let file = doc.file ?? `${slug(title)}.md`;
  if (!FILE_RE.test(file)) throw new Error("Nombre de archivo no válido");
  // Un documento nuevo con el mismo título no pisa al anterior.
  if (!doc.file) for (let i = 2; existsSync(join(dir, file)); i++) file = `${slug(title)}-${i}.md`;
  writeFileSync(join(dir, file), serializeDoc(title, text, doc.source));
  return file;
}

export function deleteDoc(brand: string, file: string, root?: string): void {
  if (!FILE_RE.test(file)) throw new Error("Nombre de archivo no válido");
  rmSync(join(knowledgeDir(brand, root), file), { force: true });
}

/** Trozos de ~900 caracteres por párrafos, para devolver solo lo relevante. */
export function chunkDoc(doc: KnowledgeDoc): string[] {
  const chunks: string[] = [];
  let cur = "";
  for (const line of doc.text.split("\n")) {
    if (cur && cur.length + line.length > CHUNK_CHARS) {
      chunks.push(cur);
      cur = "";
    }
    cur += (cur ? "\n" : "") + line;
  }
  if (cur) chunks.push(cur);
  return chunks.map((c) => (c.length > CHUNK_CHARS * 2 ? c.slice(0, CHUNK_CHARS * 2) + "…" : c));
}

/** Palabras sin plural ("precios" → "precio", "auditorías" → "auditoria") para que coincidan. */
export function terms(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of words(text)) out.add(w.length > 5 && w.endsWith("es") && !w.endsWith("ies") ? w.slice(0, -2) : w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w);
  return out;
}

/** Busca por palabras (con más peso a las raras y al título). Devuelve los mejores trozos. */
export function searchKnowledge(docs: KnowledgeDoc[], query: string, n = 5): KnowledgeHit[] {
  const qs = terms(query);
  // Formas habituales de preguntar por el precio.
  if ([...qs].some((w) => /^(cuesta|coste|costo|tarifa|presupuesto|cobra|cobrai)/.test(w))) qs.add("precio");
  const q = [...qs];
  if (!q.length) return [];
  const items = docs.flatMap((d) => chunkDoc(d).map((text) => ({ d, text, w: terms(text), t: terms(d.title) })));
  if (!items.length) return [];
  const df = new Map(q.map((w) => [w, items.filter((i) => i.w.has(w) || i.t.has(w)).length]));
  const scored = items
    .map((i) => {
      let score = 0;
      for (const w of q) {
        const idf = Math.log(1 + items.length / (1 + (df.get(w) ?? 0)));
        if (i.w.has(w)) score += idf;
        if (i.t.has(w)) score += idf * 1.5;
      }
      return { i, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  const hits: KnowledgeHit[] = [];
  const perDoc = new Map<string, number>();
  for (const { i } of scored) {
    // Como mucho 2 trozos del mismo documento, para variar las fuentes.
    const c = perDoc.get(i.d.file) ?? 0;
    if (c >= 2) continue;
    perDoc.set(i.d.file, c + 1);
    hits.push({ documento: i.d.title, fuente: i.d.source, texto: i.text });
    if (hits.length >= n) break;
  }
  return hits;
}

/** Línea para el prompt: qué documentos hay en la biblioteca. */
export function knowledgeIndex(docs: KnowledgeDoc[]): string {
  if (!docs.length) return "";
  const titles = docs.map((d) => d.title);
  const shown = titles.slice(0, 40).join("; ");
  return `\nBIBLIOTECA DE LA MARCA (${docs.length} documentos: ${shown}${titles.length > 40 ? "…" : ""}). Antes de dar datos de servicios, precios, casos, proyectos, equipo o metodología, consúltala con consultar_biblioteca y usa solo lo que encuentres; si no está, dilo.`;
}

const SKIP = /^\/(aviso-legal|privacidad|cookies|en)(\/|$)|\.(png|jpe?g|webp|svg|css|js|ico|pdf|xml|txt)$/i;

function internalLinks(html: string, base: URL): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/href="([^"#?]+)"/g)) {
    let u: URL;
    try {
      u = new URL(m[1], base);
    } catch {
      continue;
    }
    if (u.host !== base.host || SKIP.test(u.pathname)) continue;
    out.add(u.origin + u.pathname.replace(/\/$/, ""));
  }
  return [...out];
}

function titleOf(html: string, fallback: string): string {
  const raw = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? fallback;
  return pageText(`<body>${raw}</body>`, 150).replace(/\s+/g, " ").trim() || fallback;
}

/**
 * Importa la web de la marca: portada, páginas enlazadas desde ella y, de segundo nivel, las de
 * blog y proyectos. Sustituye los documentos web-* anteriores. Devuelve las páginas importadas.
 */
export async function importWebsite(
  brand: Brand,
  opts: { maxPages?: number; root?: string; fetchPage?: typeof fetchHtml } = {},
): Promise<{ pages: number; errors: string[] }> {
  if (!brand.web) throw new Error(`La marca ${brand.name} no tiene web en config/marcas.json`);
  const fetchPage = opts.fetchPage ?? fetchHtml;
  const max = opts.maxPages ?? 80;
  const home = await fetchPage(brand.web);
  const base = new URL(home.url);
  const queue = [base.origin, ...internalLinks(home.html, base)];
  const seen = new Set<string>();
  const pages: { url: string; html: string }[] = [];
  const errors: string[] = [];
  while (queue.length && pages.length < max) {
    const url = queue.shift()!;
    if (seen.has(url)) continue;
    seen.add(url);
    try {
      const page = url === base.origin ? home : await fetchPage(url);
      if (page.status >= 400) throw new Error(`HTTP ${page.status}`);
      pages.push({ url, html: page.html });
      const depth = new URL(url).pathname.split("/").filter(Boolean).length;
      if (depth === 1 && /^\/(blog|proyectos|casos)/.test(new URL(url).pathname))
        for (const l of internalLinks(page.html, base)) if (/^\/(blog|proyectos|casos)\/./.test(new URL(l).pathname) && !seen.has(l)) queue.push(l);
    } catch (e) {
      errors.push(`${url}: ${e instanceof Error ? e.message : e}`);
    }
  }
  if (!pages.length) throw new Error("No se pudo leer ninguna página de la web");
  const dir = knowledgeDir(brand.slug, opts.root);
  mkdirSync(dir, { recursive: true });
  for (const f of readdirSync(dir)) if (f.startsWith("web-") && f.endsWith(".md")) rmSync(join(dir, f));
  for (const p of pages) {
    const path = new URL(p.url).pathname.replace(/^\/|\/$/g, "") || "portada";
    const text = pageText(p.html, 20_000);
    if (text.length < 80) continue;
    writeFileSync(join(dir, `web-${slug(path)}.md`), serializeDoc(titleOf(p.html, path), text, p.url));
  }
  return { pages: pages.length, errors };
}
