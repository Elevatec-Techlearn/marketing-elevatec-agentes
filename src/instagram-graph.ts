import type { IgMedia } from "./instagram-analysis.ts";

/**
 * API oficial de Instagram (Graph API con Facebook Login) para Lince. Solo servidor.
 * - Business Discovery: perfil y publicaciones de otras cuentas business/creator por su @.
 * - Hashtag Search: top de un hashtag (máximo 30 hashtags distintos cada 7 días).
 * Variables de entorno: META_IG_ACCESS_TOKEN (token de usuario de larga
 * duración o de usuario del sistema con instagram_basic, instagram_manage_insights y
 * pages_read_engagement) y META_IG_USER_ID (id de la cuenta de Instagram de Elevatec).
 */

const GRAPH = "https://graph.facebook.com";

export type IgProfileData = {
  ig_id: string;
  username: string;
  name: string | null;
  biography: string | null;
  website: string | null;
  profile_picture_url: string | null;
  followers_count: number | null;
  follows_count: number | null;
  media_count: number | null;
};

function config() {
  const token = process.env.META_IG_ACCESS_TOKEN;
  const userId = process.env.META_IG_USER_ID;
  if (!token || !userId)
    throw new Error("Falta configurar META_IG_ACCESS_TOKEN y META_IG_USER_ID en el servidor");
  return { token, userId, version: process.env.META_GRAPH_VERSION || "v26.0" };
}

type GraphError = { message?: string; code?: number; error_subcode?: number };

function friendlyError(e: GraphError, status: number): string {
  const msg = e.message ?? `HTTP ${status}`;
  if (e.code === 190 || e.code === 102) return "El token de Meta ha caducado o no es válido: hay que renovarlo";
  if (e.code === 4 || e.code === 17 || e.code === 32 || e.code === 613)
    return "Límite de llamadas de Meta alcanzado: espera un rato antes de seguir";
  return msg;
}

async function graph<T>(path: string, params: Record<string, string>): Promise<T> {
  const { token, version } = config();
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`${GRAPH}/${version}/${path}?${qs}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: GraphError };
  if (!res.ok || json.error) throw new Error(friendlyError(json.error ?? {}, res.status));
  return json;
}

const MEDIA_FIELDS = "id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count";

type RawMedia = Partial<IgMedia> & { id: string };

function toMedia(m: RawMedia): IgMedia {
  return {
    id: m.id,
    caption: m.caption ?? null,
    media_type: m.media_type ?? null,
    media_product_type: m.media_product_type ?? null,
    permalink: m.permalink ?? null,
    timestamp: m.timestamp ?? null,
    like_count: m.like_count ?? null,
    comments_count: m.comments_count ?? null,
    view_count: m.view_count ?? null,
  };
}

/**
 * Perfil y últimas publicaciones de una cuenta business/creator. `username` ya normalizado
 * (minúsculas, [a-z0-9._]); va dentro de la expresión de campos, así que no se acepta otro.
 */
export async function businessDiscovery(
  username: string,
  limit = 25,
): Promise<{ profile: IgProfileData; media: IgMedia[] }> {
  if (!/^[a-z0-9._]{1,30}$/.test(username)) throw new Error(`Usuario de Instagram no válido: ${username}`);
  const { userId } = config();
  const n = Math.min(Math.max(1, Math.round(limit)), 50);
  const fields = (mediaFields: string) =>
    `business_discovery.username(${username}){id,username,name,biography,website,profile_picture_url,followers_count,follows_count,media_count,media.limit(${n}){${mediaFields}}}`;

  type Raw = {
    business_discovery?: Omit<IgProfileData, "ig_id"> & { id: string; media?: { data?: RawMedia[] } };
  };
  const fetchRaw = async (mediaFields: string) => {
    try {
      return await graph<Raw>(userId, { fields: fields(mediaFields) });
    } catch (e) {
      throw notBusinessHint(username, e instanceof Error ? e.message : "");
    }
  };
  let raw: Raw;
  try {
    raw = await fetchRaw(MEDIA_FIELDS + ",view_count");
  } catch (e) {
    // Si la versión de la API no acepta view_count, se repite sin reproducciones.
    if (!/view_count/i.test(e instanceof Error ? e.message : "")) throw e;
    raw = await fetchRaw(MEDIA_FIELDS);
  }
  const bd = raw.business_discovery;
  if (!bd) throw new Error(`@${username}: Meta no devolvió datos`);
  return {
    profile: {
      ig_id: bd.id,
      username: bd.username ?? username,
      name: bd.name ?? null,
      biography: bd.biography ?? null,
      website: bd.website ?? null,
      profile_picture_url: bd.profile_picture_url ?? null,
      followers_count: bd.followers_count ?? null,
      follows_count: bd.follows_count ?? null,
      media_count: bd.media_count ?? null,
    },
    media: (bd.media?.data ?? []).map(toMedia),
  };
}

/** Business Discovery solo ve cuentas business/creator públicas: el error de Meta no lo dice claro. */
function notBusinessHint(username: string, msg: string): Error {
  if (/business|creator|cannot be found|does not exist|invalid user/i.test(msg) || /\(#100\)|\(#110\)/.test(msg))
    return new Error(
      `@${username} no está disponible: no existe, es privada o es una cuenta personal (la API oficial solo da cuentas business/creator)`,
    );
  return new Error(`@${username}: ${msg}`);
}

/** Id fijo y global de un hashtag. Cada hashtag nuevo cuenta para el límite de 30 cada 7 días. */
export async function hashtagId(tag: string): Promise<string> {
  const { userId } = config();
  const res = await graph<{ data?: { id: string }[] }>("ig_hashtag_search", { user_id: userId, q: tag });
  const id = res.data?.[0]?.id;
  if (!id) throw new Error(`Instagram no reconoce el hashtag #${tag}`);
  return id;
}

/** Publicaciones más populares del hashtag (máx. 50). La API no devuelve el autor. */
export async function hashtagTopMedia(id: string, limit = 50): Promise<IgMedia[]> {
  const { userId } = config();
  const res = await graph<{ data?: RawMedia[] }>(`${id}/top_media`, {
    user_id: userId,
    fields: "id,caption,media_type,comments_count,like_count,permalink,timestamp",
    limit: String(Math.min(Math.max(1, limit), 50)),
  });
  return (res.data ?? []).map(toMedia);
}
