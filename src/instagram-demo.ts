import type { IgMedia } from "./instagram-analysis.ts";
import type { IgProfileData } from "./instagram-graph.ts";
import type { Snapshot } from "./store.ts";

/**
 * Modo demo de Instagram: mientras no haya token de Meta, Lince y Cifra trabajan con cuentas de
 * ejemplo inventadas (todas empiezan por "demo_"), para probar el circuito completo. Los datos son
 * deterministas (siempre salen iguales para la misma cuenta y día) y no tienen enlaces reales.
 * Al guardar el token se pasa solo a la API oficial y estos datos se borran.
 */

export const DEMO_PREFIX = "demo_";

export function isDemoMode(): boolean {
  return !(process.env.META_IG_ACCESS_TOKEN && process.env.META_IG_USER_ID);
}

type Format = "reel" | "carrusel" | "imagen";
type DemoAccount = {
  name: string;
  bio: string;
  followers: number;
  /** Peso de cada formato en sus publicaciones. */
  mix: Record<Format, number>;
  /** Engagement base por formato. */
  er: Record<Format, number>;
  /** Horas habituales de publicación (UTC). */
  hours: number[];
  /** Días entre publicaciones. */
  every: number;
  /** Seguidores ganados por semana (para el histórico de Cifra). */
  growth: number;
};

export const DEMO_ACCOUNTS: Record<string, DemoAccount> = {
  demo_elevatec: {
    name: "Elevatec (demo)",
    bio: "Cuenta de ejemplo que hace de la propia marca. Agencia de IA y CTO externo.",
    followers: 1850,
    mix: { reel: 0.35, carrusel: 0.35, imagen: 0.3 },
    er: { reel: 0.031, carrusel: 0.038, imagen: 0.014 },
    hours: [8, 17],
    every: 4,
    growth: 22,
  },
  demo_agencia_ia: {
    name: "Agencia IA Madrid (demo)",
    bio: "Cuenta de ejemplo: agencia de IA con mucho reel hablado a cámara.",
    followers: 12400,
    mix: { reel: 0.7, carrusel: 0.2, imagen: 0.1 },
    er: { reel: 0.042, carrusel: 0.025, imagen: 0.009 },
    hours: [17, 19],
    every: 2,
    growth: 180,
  },
  demo_geo_lab: {
    name: "GEO Lab (demo)",
    bio: "Cuenta de ejemplo: divulgación de SEO y GEO con carruseles educativos.",
    followers: 5300,
    mix: { reel: 0.25, carrusel: 0.65, imagen: 0.1 },
    er: { reel: 0.028, carrusel: 0.055, imagen: 0.012 },
    hours: [7, 12],
    every: 3,
    growth: 95,
  },
  demo_cto_express: {
    name: "CTO Express (demo)",
    bio: "Cuenta de ejemplo: consultora tecnológica grande con poca interacción.",
    followers: 28000,
    mix: { reel: 0.15, carrusel: 0.25, imagen: 0.6 },
    er: { reel: 0.012, carrusel: 0.009, imagen: 0.004 },
    hours: [10],
    every: 3,
    growth: 40,
  },
  demo_automatiza: {
    name: "Automatiza Pymes (demo)",
    bio: "Cuenta de ejemplo: automatización para pymes, reels con muchas reproducciones.",
    followers: 8900,
    mix: { reel: 0.6, carrusel: 0.3, imagen: 0.1 },
    er: { reel: 0.036, carrusel: 0.03, imagen: 0.01 },
    hours: [13, 20],
    every: 2,
    growth: 140,
  },
};

export const DEMO_USERNAMES = Object.keys(DEMO_ACCOUNTS);

/** La cuenta de ejemplo que hace de la marca propia (para Cifra). */
export const DEMO_OWN_ACCOUNT = "demo_elevatec";

const HOOKS = [
  "3 automatizaciones que tu equipo debería dejar de hacer a mano",
  "¿Te recomienda ChatGPT? Haz esta prueba en 2 minutos",
  "El error más caro al meter IA en una pyme",
  "Así preparamos una web para que la citen los motores de IA",
  "Qué es un CTO externo y cuándo te compensa",
  "Probamos 4 herramientas de IA para atención al cliente",
  "La checklist que usamos antes de automatizar un proceso",
  "SEO vs GEO: lo que cambia y lo que no",
  "Un agente de IA no es un chatbot: te lo explicamos en 30 segundos",
  "Cómo medir si la IA te ahorra horas de verdad",
  "Lo que nadie te cuenta de integrar un CRM",
  "5 preguntas que hacer antes de contratar una agencia de IA",
];
const BODIES = [
  "Te lo contamos paso a paso.",
  "Guárdalo para cuando lo necesites.",
  "Si te ha servido, compártelo con tu equipo.",
  "Escríbenos «IA» y te mandamos la plantilla.",
];
const TAGS = ["ia", "inteligenciaartificial", "automatizacion", "marketingdigital", "seo", "geo", "pymes", "chatgpt", "transformaciondigital", "crm"];

/** Generador pseudoaleatorio con semilla (mulberry32): los mismos datos cada vez. */
function rng(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(r: () => number, items: T[]): T {
  return items[Math.floor(r() * items.length)];
}

function pickFormat(r: () => number, mix: Record<Format, number>): Format {
  let x = r();
  for (const f of ["reel", "carrusel", "imagen"] as Format[]) {
    x -= mix[f];
    if (x <= 0) return f;
  }
  return "imagen";
}

function notFound(username: string): Error {
  return new Error(
    `@${username} no existe en modo demo (todavía no hay token de Meta). Cuentas de ejemplo: ${DEMO_USERNAMES.map((u) => "@" + u).join(", ")}.`,
  );
}

/** Mismo formato que businessDiscovery() de la API oficial. */
export function demoBusinessDiscovery(username: string, limit = 25, now = new Date()): { profile: IgProfileData; media: IgMedia[] } {
  const acc = DEMO_ACCOUNTS[username];
  if (!acc) throw notFound(username);
  const day = now.toISOString().slice(0, 10);
  const r = rng(`${username}:${day}`);
  const n = Math.min(Math.max(1, limit), 50);
  const media: IgMedia[] = [];
  let t = now.getTime() - (1 + Math.floor(r() * 2)) * 86_400_000;
  for (let i = 0; i < n; i++) {
    const format = pickFormat(r, acc.mix);
    const date = new Date(t);
    date.setUTCHours(pick(r, acc.hours), Math.floor(r() * 60), 0, 0);
    const likes = Math.round(acc.followers * acc.er[format] * (0.55 + r()));
    const hook = pick(r, HOOKS);
    const tags = [pick(r, TAGS), pick(r, TAGS), pick(r, TAGS)].filter((x, k, a) => a.indexOf(x) === k);
    media.push({
      id: `${username}_${day}_${i}`,
      caption: `${hook}\n\n${pick(r, BODIES)}\n\n${tags.map((x) => "#" + x).join(" ")}`,
      media_type: format === "reel" ? "VIDEO" : format === "carrusel" ? "CAROUSEL_ALBUM" : "IMAGE",
      media_product_type: format === "reel" ? "REELS" : "FEED",
      permalink: null,
      timestamp: date.toISOString(),
      like_count: likes,
      comments_count: Math.round(likes * (0.02 + r() * 0.06)),
      view_count: format === "reel" ? Math.round(acc.followers * (0.8 + r() * 2.7)) : null,
    });
    t -= (acc.every + Math.floor(r() * 3) - 1) * 86_400_000;
  }
  return {
    profile: {
      ig_id: `demo-${username}`,
      username,
      name: acc.name,
      biography: acc.bio,
      website: null,
      profile_picture_url: null,
      followers_count: acc.followers,
      follows_count: Math.round(acc.followers * 0.08),
      media_count: 120 + Math.round(acc.followers / 100),
    },
    media,
  };
}

/** Top de un hashtag en modo demo: publicaciones de las cuentas de ejemplo que lo usan. */
export function demoHashtagTop(tag: string, now = new Date()): IgMedia[] {
  const r = rng(`#${tag}`);
  return DEMO_USERNAMES.flatMap((u) => demoBusinessDiscovery(u, 12, now).media)
    .map((m): IgMedia | null => {
      const has = !!m.caption?.includes("#" + tag);
      return has || r() < 0.25 ? { ...m, caption: has ? m.caption : `${m.caption} #${tag}`, view_count: null } : null;
    })
    .filter((m): m is IgMedia => m !== null)
    .slice(0, 30);
}

/** Histórico semanal inventado de las últimas 8 semanas, para que Cifra vea evolución. */
export function demoSnapshots(username: string, now = new Date()): Snapshot[] {
  const acc = DEMO_ACCOUNTS[username];
  if (!acc) return [];
  return Array.from({ length: 8 }, (_, w) => {
    const d = new Date(now.getTime() - (w + 1) * 7 * 86_400_000);
    return {
      username,
      taken_on: d.toISOString().slice(0, 10),
      followers_count: acc.followers - acc.growth * (w + 1),
      media_count: 120 + Math.round(acc.followers / 100) - 2 * (w + 1),
      avg_engagement: Math.round(((acc.er.reel + acc.er.carrusel + acc.er.imagen) / 3) * (1 - 0.02 * (w + 1)) * 1e5) / 1e5,
    };
  });
}
