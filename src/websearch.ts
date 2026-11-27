import { assertPublicUrl } from "./web.ts";

/**
 * Búsqueda web y lectura de páginas con las API de herramientas de DeepSeek
 * (https://api-docs.deepseek.com/guides/search/). Usan la misma DEEPSEEK_API_KEY.
 * Cuestan 0,75 $ por cada 1.000 peticiones correctas; las fallidas o vacías no se cobran.
 * Solo se envían consultas y URLs públicas, nunca datos personales de clientes.
 */

export const WEB_REQUEST_COST = 0.75 / 1000;
const BASE = "https://api.deepseek.com/v1/tools";

export type WebResult = { titulo: string; url: string; medio: string | null; fecha: string | null; resumen: string; autoridad: number | null };

type FetchFn = typeof fetch;

function errorMessage(status: number, message: string): string {
  if (status === 401) return "La API key de DeepSeek no es válida";
  if (status === 402) return "No queda saldo en DeepSeek para buscar en la web";
  if (status === 403) return "DeepSeek ha rechazado la búsqueda por su política de uso";
  if (status === 404) return "No se pudo leer contenido útil de esa página";
  if (status === 429) return "Demasiadas búsquedas seguidas, inténtalo en unos segundos";
  if (status >= 500) return "La búsqueda de DeepSeek no responde ahora mismo";
  return message || `Búsqueda ${status}`;
}

async function call<T>(path: string, body: unknown, fetchFn: FetchFn): Promise<T> {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) throw new Error("DEEPSEEK_API_KEY no está configurada");
  const res = await fetchFn(`${BASE}/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok) throw new Error(errorMessage(res.status, json.error?.message ?? ""));
  return json;
}

/**
 * Consulta con los operadores que entiende el buscador: idioma (lang:) y fecha mínima (after:).
 * La consulta final no puede pasar de 128 caracteres.
 */
export function buildQuery(q: string, opts: { since?: string; lang?: string } = {}): string {
  const extra = [opts.lang && opts.lang !== "todos" ? `lang:${opts.lang}` : "", opts.since && /^\d{4}(-\d{2}(-\d{2})?)?$/.test(opts.since) ? `after:${opts.since}` : ""]
    .filter(Boolean)
    .join(" ");
  const room = 128 - (extra ? extra.length + 1 : 0);
  return [q.trim().replace(/\s+/g, " ").slice(0, room).trim(), extra].filter(Boolean).join(" ");
}

export async function webSearch(
  query: string,
  opts: { count?: number; since?: string; lang?: string; fetchFn?: FetchFn } = {},
): Promise<{ consulta: string; resultados: WebResult[] }> {
  const q = buildQuery(query, opts);
  if (!q) throw new Error("La búsqueda está vacía");
  const count = Math.min(Math.max(opts.count ?? 8, 1), 15);
  const json = await call<{ results?: { title?: string; url?: string; site_name?: string; date?: string | null; snippet?: string; summary?: string; authority?: number }[] }>(
    "search",
    { query: q, count },
    opts.fetchFn ?? fetch,
  );
  return {
    consulta: q,
    resultados: (json.results ?? [])
      .filter((r) => r.url)
      .map((r) => ({
        titulo: (r.title ?? "").trim() || r.url!,
        url: r.url!,
        medio: r.site_name ?? null,
        fecha: r.date ? r.date.slice(0, 10) : null,
        resumen: (r.snippet || r.summary || "").replace(/\s+/g, " ").trim().slice(0, 500),
        autoridad: typeof r.authority === "number" && r.authority >= 0 ? r.authority : null,
      })),
  };
}

/** Lee una página pública y la devuelve en Markdown (sirve también para webs hechas con JavaScript). */
export async function webFetch(url: string, opts: { max?: number; fetchFn?: FetchFn } = {}): Promise<{ url: string; titulo: string | null; texto: string }> {
  const u = assertPublicUrl(url);
  const json = await call<{ title?: string; content?: string }>("fetch", { url: u.toString() }, opts.fetchFn ?? fetch);
  const max = opts.max ?? 6000;
  const text = (json.content ?? "").trim();
  return { url: u.toString(), titulo: json.title?.trim() || null, texto: text.length > max ? text.slice(0, max) + "…" : text };
}
