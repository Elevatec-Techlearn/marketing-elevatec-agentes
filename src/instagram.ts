import {
  analyzeHashtag,
  analyzeProfile,
  engagementOf,
  type HashtagStats,
  type ProfileStats,
} from "./instagram-analysis.ts";
import { DEMO_PREFIX, demoBusinessDiscovery, demoHashtagTop, demoSnapshots, isDemoMode } from "./instagram-demo.ts";
import { businessDiscovery, hashtagId, hashtagTopMedia } from "./instagram-graph.ts";
import type { IgProfile, Snapshot, Store } from "./store.ts";

/**
 * Datos de Instagram de Lince y Cifra: consulta la API oficial, guarda perfil, publicaciones
 * y la foto del día, y devuelve el análisis.
 */

/** Meta permite 30 hashtags distintos en 7 días por cuenta. */
export const HASHTAG_WEEKLY_LIMIT = 30;

export type ProfileReport = {
  username: string;
  name: string | null;
  biography: string | null;
  website: string | null;
  followers: number | null;
  following: number | null;
  posts_total: number | null;
  tracked: boolean;
  fetched_at: string | null;
  stats: ProfileStats;
};

const todayUtc = () => new Date().toISOString().slice(0, 10);

function toReport(p: IgProfile): ProfileReport {
  return {
    username: p.username,
    name: p.name,
    biography: p.biography,
    website: p.website,
    followers: p.followers_count,
    following: p.follows_count,
    posts_total: p.media_count,
    tracked: p.tracked,
    fetched_at: p.fetched_at,
    stats: p.stats as ProfileStats,
  };
}

/** Consulta el perfil en Meta, lo guarda y devuelve el análisis de sus últimas publicaciones. */
export async function refreshProfile(store: Store, username: string, limit = 25): Promise<ProfileReport> {
  const demo = isDemoMode();
  let data: Awaited<ReturnType<typeof businessDiscovery>>;
  try {
    data = demo ? demoBusinessDiscovery(username, limit) : await businessDiscovery(username, limit);
  } catch (e) {
    await store.setProfileError(username, e instanceof Error ? e.message : "error");
    throw e;
  }
  const { profile, media } = data;
  const followers = profile.followers_count;
  const stats = analyzeProfile(followers, media);
  const fetchedAt = new Date().toISOString();

  const saved = await store.saveProfile({
    username,
    ig_id: profile.ig_id,
    name: profile.name,
    biography: profile.biography,
    website: profile.website,
    profile_picture_url: profile.profile_picture_url,
    followers_count: followers,
    follows_count: profile.follows_count,
    media_count: profile.media_count,
    stats,
    fetched_at: fetchedAt,
  });
  await store.savePosts(
    media.map((m) => ({
      id: m.id,
      username,
      hashtag: null,
      caption: m.caption,
      media_type: m.media_type,
      media_product_type: m.media_product_type,
      permalink: m.permalink,
      posted_at: m.timestamp,
      like_count: m.like_count,
      comments_count: m.comments_count,
      view_count: m.view_count,
      engagement: engagementOf(m, followers),
      fetched_at: fetchedAt,
    })),
  );
  await store.saveSnapshot({
    username,
    taken_on: todayUtc(),
    followers_count: followers,
    media_count: profile.media_count,
    avg_engagement: stats.avg_engagement,
  });
  if (demo) for (const s of demoSnapshots(username)) await store.saveSnapshot(s);
  return toReport(saved);
}

/** Borra los datos de las cuentas de ejemplo (al pasar a la API real). */
export async function purgeDemoData(store: Store): Promise<number> {
  return store.deleteIgByPrefix(DEMO_PREFIX);
}

/** Perfil ya guardado (sin llamar a Meta), o null si nunca se ha consultado. */
export async function storedProfile(store: Store, username: string): Promise<ProfileReport | null> {
  const p = await store.getProfile(username);
  return p?.fetched_at ? toReport(p) : null;
}

/** Devuelve el perfil guardado si es reciente; si no, lo vuelve a consultar en Meta. */
export async function profileReport(store: Store, username: string, maxAgeHours = 24, limit = 25) {
  const stored = await storedProfile(store, username);
  if (stored?.fetched_at && Date.now() - Date.parse(stored.fetched_at) < maxAgeHours * 3_600_000) return stored;
  return refreshProfile(store, username, limit);
}

export type HashtagReport = { hashtag: string; stats: HashtagStats; hashtags_this_week: number };

/** Top de un hashtag. Lleva la cuenta del límite semanal antes de gastar uno nuevo. */
export async function hashtagReport(store: Store, tag: string): Promise<HashtagReport> {
  // En modo demo no se gasta del límite semanal de Meta ni se guarda nada.
  if (isDemoMode()) return { hashtag: tag, stats: analyzeHashtag(tag, demoHashtagTop(tag)), hashtags_this_week: 0 };
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const known = await store.getHashtag(tag);
  const used = await store.countHashtagsSince(weekAgo);
  let id = known?.hashtag_id;
  if (!id) {
    if (used >= HASHTAG_WEEKLY_LIMIT)
      throw new Error(
        `Esta semana ya se han consultado ${used} hashtags distintos (Meta permite ${HASHTAG_WEEKLY_LIMIT} cada 7 días). Repite uno ya consultado o espera unos días.`,
      );
    id = await hashtagId(tag);
  }
  await store.saveHashtag(tag, id);

  const media = await hashtagTopMedia(id);
  const fetchedAt = new Date().toISOString();
  await store.savePosts(
    media.map((m) => ({
      id: m.id,
      username: null,
      hashtag: tag,
      caption: m.caption,
      media_type: m.media_type,
      media_product_type: m.media_product_type,
      permalink: m.permalink,
      posted_at: m.timestamp,
      like_count: m.like_count,
      comments_count: m.comments_count,
      view_count: null,
      engagement: null,
      fetched_at: fetchedAt,
    })),
    { keepExisting: true },
  );
  return { hashtag: tag, stats: analyzeHashtag(tag, media), hashtags_this_week: known ? used : used + 1 };
}

export type AccountTrend = {
  usuario: string;
  seguidores: number | null;
  cambio_7_dias: number | null;
  cambio_30_dias: number | null;
  engagement_medio: number | null;
  engagement_hace_30_dias: number | null;
  historico: Snapshot[];
};

/** Evolución de una cuenta con las fotos guardadas (una por día de consulta). */
export async function accountTrend(store: Store, username: string): Promise<AccountTrend> {
  const snaps = await store.snapshots(username, 60);
  const latest = snaps[0];
  const ago = (days: number) => {
    const limit = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    return snaps.find((s) => s.taken_on <= limit) ?? null;
  };
  const diff = (old: Snapshot | null) =>
    old && latest?.followers_count != null && old.followers_count != null ? latest.followers_count - old.followers_count : null;
  return {
    usuario: "@" + username,
    seguidores: latest?.followers_count ?? null,
    cambio_7_dias: diff(ago(7)),
    cambio_30_dias: diff(ago(30)),
    engagement_medio: latest?.avg_engagement ?? null,
    engagement_hace_30_dias: ago(30)?.avg_engagement ?? null,
    historico: snaps.slice(0, 12),
  };
}
