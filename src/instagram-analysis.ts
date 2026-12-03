/**
 * Análisis de perfiles y hashtags de Instagram para Lince (funciones puras, sin red).
 * Engagement de un post = (likes + comentarios) / seguidores del perfil.
 * Días y horas en hora de Madrid.
 */

export type IgMedia = {
  id: string;
  caption: string | null;
  media_type: string | null;
  media_product_type: string | null;
  permalink: string | null;
  timestamp: string | null;
  like_count: number | null;
  comments_count: number | null;
  view_count: number | null;
};

export type Format = "reel" | "carrusel" | "imagen" | "vídeo";

export type TopPost = {
  permalink: string | null;
  format: Format;
  hook: string;
  likes: number | null;
  comments: number | null;
  views: number | null;
  engagement: number | null;
  posted_at: string | null;
};

export type ProfileStats = {
  posts_analyzed: number;
  avg_engagement: number | null;
  median_engagement: number | null;
  posts_per_week: number | null;
  days_since_last_post: number | null;
  formats: { format: Format; posts: number; avg_engagement: number | null; avg_views: number | null }[];
  best_weekdays: string[];
  best_hours: string[];
  top_posts: TopPost[];
  top_hashtags: string[];
  avg_caption_words: number | null;
};

/** "@Foo.Bar", "instagram.com/foo.bar/?hl=es" → "foo.bar". Devuelve null si no es un usuario válido. */
/** Rutas de Instagram que no son cuentas: publicaciones, reels, historias… */
const NOT_ACCOUNTS = new Set(["p", "reel", "reels", "tv", "stories", "explore", "accounts", "direct", "about", "legal", "developer"]);

export function normalizeUsername(raw: string): string | null {
  let s = raw.trim().toLowerCase();
  const fromUrl = s.match(/instagram\.com\/([^/?#\s]+)/);
  if (fromUrl) s = fromUrl[1];
  s = s.replace(/^@/, "").replace(/\/+$/, "");
  if (fromUrl && NOT_ACCOUNTS.has(s)) return null;
  // Instagram no admite nombres que empiecen o acaben en punto ni con dos puntos seguidos.
  return /^[a-z0-9._]{1,30}$/.test(s) && !/^\.|\.$|\.\./.test(s) ? s : null;
}

/** "#IAGenerativa" → "iagenerativa". Solo letras, números y _ (sin espacios); si no, null. */
export function normalizeHashtag(raw: string): string | null {
  const s = raw.trim().replace(/^#/, "").toLowerCase();
  return /^[\p{L}\p{N}_]{1,100}$/u.test(s) ? s : null;
}

export function formatOf(m: Pick<IgMedia, "media_type" | "media_product_type">): Format {
  if (m.media_product_type === "REELS") return "reel";
  if (m.media_type === "CAROUSEL_ALBUM") return "carrusel";
  if (m.media_type === "VIDEO") return "vídeo";
  return "imagen";
}

/** null si el perfil oculta los likes o no sabemos sus seguidores. */
export function engagementOf(m: Pick<IgMedia, "like_count" | "comments_count">, followers: number | null): number | null {
  if (!followers || followers <= 0 || m.like_count == null) return null;
  return (m.like_count + (m.comments_count ?? 0)) / followers;
}

/** Primera línea del caption, recortada: es el gancho que se ve en el feed. */
export function hookOf(caption: string | null, max = 140): string {
  const first = (caption ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  return first.length > max ? first.slice(0, max - 1).trimEnd() + "…" : first;
}

export function hashtagsIn(caption: string | null): string[] {
  return [...(caption ?? "").matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => m[1].toLowerCase());
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const round = (n: number | null, d = 5) => (n == null ? null : Math.round(n * 10 ** d) / 10 ** d);

const MADRID_PARTS = new Intl.DateTimeFormat("es-ES", {
  timeZone: "Europe/Madrid",
  weekday: "long",
  hour: "numeric",
  hourCycle: "h23",
});

function madridSlot(iso: string): { weekday: string; hour: number } {
  const parts = MADRID_PARTS.formatToParts(new Date(iso));
  return {
    weekday: parts.find((p) => p.type === "weekday")?.value ?? "",
    hour: Number(parts.find((p) => p.type === "hour")?.value ?? 0),
  };
}

/** Las claves con mejor engagement medio entre las que tienen al menos `min` posts. */
function bestBy<T extends string>(rows: { key: T; er: number }[], min: number, take: number): T[] {
  const groups = new Map<T, number[]>();
  for (const r of rows) groups.set(r.key, [...(groups.get(r.key) ?? []), r.er]);
  return [...groups.entries()]
    .filter(([, v]) => v.length >= min)
    .sort((a, b) => (avg(b[1]) ?? 0) - (avg(a[1]) ?? 0))
    .slice(0, take)
    .map(([k]) => k);
}

const HOUR_BANDS = ["madrugada (0-7 h)", "mañana (7-12 h)", "mediodía (12-16 h)", "tarde (16-20 h)", "noche (20-24 h)"] as const;
function band(hour: number): (typeof HOUR_BANDS)[number] {
  if (hour < 7) return HOUR_BANDS[0];
  if (hour < 12) return HOUR_BANDS[1];
  if (hour < 16) return HOUR_BANDS[2];
  if (hour < 20) return HOUR_BANDS[3];
  return HOUR_BANDS[4];
}

export type SlotCell = { dia: string; franja: number; posts: number; engagement: number };
/** Interacción media por día de la semana y franja horaria de Madrid (franja: posición en HOUR_BANDS). */
export function slotGrid(posts: { posted_at: string | null; engagement: number | null }[]): SlotCell[] {
  const cells = new Map<string, { dia: string; franja: number; list: number[] }>();
  for (const p of posts) {
    if (!p.posted_at || p.engagement == null) continue;
    const { weekday, hour } = madridSlot(p.posted_at);
    const franja = HOUR_BANDS.indexOf(band(hour));
    const key = `${weekday}:${franja}`;
    if (!cells.has(key)) cells.set(key, { dia: weekday, franja, list: [] });
    cells.get(key)!.list.push(p.engagement);
  }
  return [...cells.values()].map((c) => ({ dia: c.dia, franja: c.franja, posts: c.list.length, engagement: avg(c.list)! }));
}

export function analyzeProfile(followers: number | null, posts: IgMedia[], now = new Date()): ProfileStats {
  const rows = posts.map((p) => ({ p, format: formatOf(p), er: engagementOf(p, followers) }));
  const ers = rows.map((r) => r.er).filter((x): x is number => x != null);

  const dated = posts.map((p) => p.timestamp).filter((t): t is string => !!t).sort();
  let perWeek: number | null = null;
  let sinceLast: number | null = null;
  if (dated.length) {
    const first = Date.parse(dated[0]);
    const last = Date.parse(dated[dated.length - 1]);
    const days = Math.max(1, (last - first) / 86_400_000);
    perWeek = dated.length > 1 ? (dated.length - 1) / (days / 7) : null;
    sinceLast = Math.floor((now.getTime() - last) / 86_400_000);
  }

  const formats = (["reel", "carrusel", "imagen", "vídeo"] as Format[])
    .map((format) => {
      const fr = rows.filter((r) => r.format === format);
      const fers = fr.map((r) => r.er).filter((x): x is number => x != null);
      const views = fr.map((r) => r.p.view_count).filter((x): x is number => x != null);
      return {
        format,
        posts: fr.length,
        avg_engagement: round(avg(fers)),
        avg_views: views.length ? Math.round(avg(views)!) : null,
      };
    })
    .filter((f) => f.posts > 0);

  const timed = rows.filter((r) => r.er != null && r.p.timestamp);
  const slots = timed.map((r) => ({ ...madridSlot(r.p.timestamp!), er: r.er! }));
  const ranked = [...rows].sort((a, b) => (b.er ?? -1) - (a.er ?? -1));
  const topHalf = ranked.slice(0, Math.max(1, Math.ceil(ranked.length / 2)));
  const tagCount = new Map<string, number>();
  for (const r of topHalf) for (const t of hashtagsIn(r.p.caption)) tagCount.set(t, (tagCount.get(t) ?? 0) + 1);
  const words = posts.map((p) => (p.caption ?? "").split(/\s+/).filter(Boolean).length).filter((n) => n > 0);

  return {
    posts_analyzed: posts.length,
    avg_engagement: round(avg(ers)),
    median_engagement: round(median(ers)),
    posts_per_week: perWeek == null ? null : Math.round(perWeek * 10) / 10,
    days_since_last_post: sinceLast,
    formats,
    best_weekdays: bestBy(slots.map((s) => ({ key: s.weekday, er: s.er })), 2, 2),
    best_hours: bestBy(slots.map((s) => ({ key: band(s.hour), er: s.er })), 2, 2),
    top_posts: ranked.slice(0, 5).map((r) => ({
      permalink: r.p.permalink,
      format: r.format,
      hook: hookOf(r.p.caption),
      likes: r.p.like_count,
      comments: r.p.comments_count,
      views: r.p.view_count,
      engagement: round(r.er),
      posted_at: r.p.timestamp,
    })),
    top_hashtags: [...tagCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([t]) => t),
    avg_caption_words: words.length ? Math.round(avg(words)!) : null,
  };
}

export type HashtagStats = {
  posts_analyzed: number;
  formats: { format: Format; posts: number; avg_interactions: number | null }[];
  top_posts: (Omit<TopPost, "engagement"> & { interactions: number | null })[];
  related_hashtags: string[];
};

/** Top de un hashtag: sin autor ni seguidores (la API no los da), se ordena por interacciones. */
export function analyzeHashtag(tag: string, posts: IgMedia[]): HashtagStats {
  const inter = (p: IgMedia) => (p.like_count == null ? null : p.like_count + (p.comments_count ?? 0));
  const ranked = [...posts].sort((a, b) => (inter(b) ?? -1) - (inter(a) ?? -1));
  const formats = (["reel", "carrusel", "imagen", "vídeo"] as Format[])
    .map((format) => {
      const fp = posts.filter((p) => formatOf(p) === format);
      const xs = fp.map(inter).filter((x): x is number => x != null);
      return { format, posts: fp.length, avg_interactions: xs.length ? Math.round(avg(xs)!) : null };
    })
    .filter((f) => f.posts > 0);
  const related = new Map<string, number>();
  for (const p of posts)
    for (const t of hashtagsIn(p.caption)) if (t !== tag) related.set(t, (related.get(t) ?? 0) + 1);
  return {
    posts_analyzed: posts.length,
    formats,
    top_posts: ranked.slice(0, 8).map((p) => ({
      permalink: p.permalink,
      format: formatOf(p),
      hook: hookOf(p.caption),
      likes: p.like_count,
      comments: p.comments_count,
      views: p.view_count,
      interactions: inter(p),
      posted_at: p.timestamp,
    })),
    related_hashtags: [...related.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([t]) => t),
  };
}
