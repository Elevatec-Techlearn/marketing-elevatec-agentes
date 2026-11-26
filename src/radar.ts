/**
 * Noticias para Radar: lee los RSS/Atom de los medios configurados en config/radar-fuentes.json
 * (los RSS de los medios están pensados para leerse así) y filtra por tema y fecha.
 */

export type Source = { nombre: string; url: string; idioma: string; tema: string };
export type NewsItem = { title: string; link: string; source: string; published_at: string | null; summary: string };

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", iexcl: "¡", iquest: "¿", laquo: "«", raquo: "»",
  ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", hellip: "…", mdash: "—", ndash: "–", euro: "€", middot: "·",
};
// Vocales acentuadas, ñ, ü y ç en mayúscula y minúscula (&eacute; &Ntilde; …).
for (const [base, accents] of Object.entries({ a: "áàâä", e: "éèêë", i: "íìîï", o: "óòôö", u: "úùûü" }))
  ["acute", "grave", "circ", "uml"].forEach((kind, k) => {
    ENTITIES[base + kind] = accents[k];
    ENTITIES[base.toUpperCase() + kind] = accents[k].toUpperCase();
  });
Object.assign(ENTITIES, { ntilde: "ñ", Ntilde: "Ñ", ccedil: "ç", Ccedil: "Ç" });

export function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n: string) => ENTITIES[n] ?? ENTITIES[n.toLowerCase()] ?? m);
}

/** Texto limpio: sin CDATA, etiquetas ni espacios repetidos. */
export function cleanText(s: string): string {
  const raw = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  return decodeEntities(decodeEntities(raw).replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function tag(block: string, name: string): string | null {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  return m ? m[1] : null;
}

function isoDate(s: string | null): string | null {
  if (!s) return null;
  const t = Date.parse(cleanText(s));
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/** RSS 2.0 (<item>) y Atom (<entry>). */
export function parseFeed(xml: string, source: string): NewsItem[] {
  const items: NewsItem[] = [];
  for (const m of xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)) {
    const b = m[0];
    const link = cleanText(tag(b, "link") ?? tag(b, "guid") ?? "");
    const title = cleanText(tag(b, "title") ?? "");
    if (!title || !/^https?:\/\//.test(link)) continue;
    items.push({
      title,
      link,
      source,
      published_at: isoDate(tag(b, "pubDate") ?? tag(b, "dc:date")),
      summary: cleanText(tag(b, "description") ?? "").slice(0, 400),
    });
  }
  for (const m of xml.matchAll(/<entry[\s>][\s\S]*?<\/entry>/gi)) {
    const b = m[0];
    const href =
      b.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i)?.[1] ??
      b.match(/<link[^>]*href=["']([^"']+)["']/i)?.[1] ??
      "";
    const title = cleanText(tag(b, "title") ?? "");
    const link = decodeEntities(href);
    if (!title || !/^https?:\/\//.test(link)) continue;
    items.push({
      title,
      link,
      source,
      published_at: isoDate(tag(b, "published") ?? tag(b, "updated")),
      summary: cleanText(tag(b, "summary") ?? tag(b, "content") ?? "").slice(0, 400),
    });
  }
  return items;
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/**
 * "agentes ia, marketing" → grupos separados por comas (basta uno); dentro de un grupo,
 * todas las palabras. Sin tildes ni mayúsculas. Consulta vacía = todo.
 */
export function matchesQuery(item: Pick<NewsItem, "title" | "summary">, query: string): boolean {
  const groups = query
    .split(",")
    .map((g) => fold(g).split(/\s+/).filter(Boolean))
    .filter((g) => g.length);
  if (!groups.length) return true;
  const text = fold(`${item.title} ${item.summary}`);
  return groups.some((words) => words.every((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(text)));
}

export async function fetchNews(
  sources: Source[],
  opts: { query?: string; days?: number; now?: Date; limit?: number } = {},
): Promise<{ items: NewsItem[]; errores: string[] }> {
  const since = (opts.now ?? new Date()).getTime() - (opts.days ?? 7) * 86_400_000;
  const errores: string[] = [];
  const lists = await Promise.all(
    sources.map(async (s) => {
      try {
        const res = await fetch(s.url, {
          headers: { "User-Agent": "ElevatecRadar/1.0 (+https://elevatectechlearn.com)", Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" },
          signal: AbortSignal.timeout(12_000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return parseFeed(await res.text(), s.nombre);
      } catch (e) {
        errores.push(`${s.nombre}: ${e instanceof Error ? e.message : "error"}`);
        return [];
      }
    }),
  );
  const seen = new Set<string>();
  const items = lists
    .flat()
    .filter((n) => !n.published_at || Date.parse(n.published_at) >= since)
    .filter((n) => matchesQuery(n, opts.query ?? ""))
    .filter((n) => (seen.has(n.link) ? false : (seen.add(n.link), true)))
    .sort((a, b) => (b.published_at ?? "").localeCompare(a.published_at ?? ""))
    .slice(0, opts.limit ?? 40);
  return { items, errores };
}
