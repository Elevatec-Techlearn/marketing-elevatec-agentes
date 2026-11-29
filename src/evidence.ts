import { words } from "./learning.ts";

/**
 * Registro de fuentes de un encargo: lo que los agentes han leído de verdad (biblioteca, páginas,
 * noticias, búsquedas, datos de Instagram…) y lo que ha escrito la persona. Cada fuente tiene un id
 * (F1, F2…). Musa copia de aquí la cita exacta de cada dato, en vez de fiarse de resúmenes.
 */

export type Evidence = {
  id: string;
  tipo: "usuario" | "biblioteca" | "pagina" | "busqueda" | "noticia" | "marca" | "herramienta" | "demo";
  titulo: string;
  url: string | null;
  texto: string;
};
export type NewEvidence = Omit<Evidence, "id">;

export const MAX_ITEMS = 200;
const MAX_CHARS = 8_000;
const MAX_TOTAL = 500_000;
/** Si el registro se llena, lo primero que sale: los resultados de buscar más antiguos (no las páginas leídas). */
const DISPOSABLE: Evidence["tipo"][][] = [["busqueda", "noticia"], ["herramienta", "demo", "biblioteca"], ["pagina"]];

/** Añade fuentes nuevas y devuelve el id de cada una. Las repetidas no se duplican: conservan su id. */
export function addEvidence(list: Evidence[], items: NewEvidence[]): string[] {
  const ids: string[] = [];
  let total = list.reduce((n, e) => n + e.texto.length, 0);
  for (const it of items) {
    const texto = it.texto.trim().slice(0, MAX_CHARS);
    if (!texto) continue;
    const known = list.find((e) => e.texto === texto && e.url === it.url);
    if (known) {
      ids.push(known.id);
      continue;
    }
    const next = list.reduce((n, e) => Math.max(n, Number(e.id.slice(1)) || 0), 0) + 1;
    while (list.length >= MAX_ITEMS || total + texto.length > MAX_TOTAL) {
      const old = DISPOSABLE.map((types) => list.findIndex((e) => types.includes(e.tipo) && !ids.includes(e.id))).find((i) => i >= 0);
      if (old === undefined) return ids;
      total -= list.splice(old, 1)[0].texto.length;
    }
    total += texto.length;
    list.push({ ...it, texto, id: `F${next}` });
    ids.push(`F${next}`);
  }
  return ids;
}

const str = (x: unknown) => (typeof x === "string" ? x : x == null ? "" : String(x));
type Obj = Record<string, unknown>;
const list = (x: unknown): Obj[] => (Array.isArray(x) ? x.filter((i): i is Obj => !!i && typeof i === "object") : []);

/** Herramientas que no aportan datos: no son fuente de nada. */
const NOT_EVIDENCE = new Set(["crear_carrusel", "crear_reel", "ver_borrador", "ver_fuentes", "fuentes", "seguir_perfil"]);
/** Lo que responde un motor de IA no demuestra que algo sea cierto. */
const NOT_FACTS = new Set(["visibilidad_ia"]);

/** Convierte el resultado de una herramienta en fuentes citables. */
export function evidenceFrom(tool: string, args: Obj, result: unknown, demo = false): NewEvidence[] {
  if (NOT_EVIDENCE.has(tool) || NOT_FACTS.has(tool) || !result || typeof result !== "object" || "error" in result) return [];
  const r = result as Obj;
  switch (tool) {
    case "consultar_biblioteca":
      return list(r.resultados).map((x) => ({ tipo: "biblioteca", titulo: str(x.documento), url: str(x.fuente) || null, texto: str(x.texto) }));
    case "leer_pagina":
      return [{ tipo: "pagina", titulo: str(r.titulo) || str(r.url), url: str(r.url) || str(args.url) || null, texto: str(r.texto) }];
    case "buscar_en_web":
      return list(r.resultados).map((x) => ({ tipo: "busqueda", titulo: str(x.titulo), url: str(x.url) || null, texto: [x.titulo, x.medio, x.fecha, x.resumen].map(str).filter(Boolean).join(". ") }));
    case "noticias":
      return list(r.noticias).map((x) => ({ tipo: "noticia", titulo: str(x.titulo), url: str(x.enlace) || null, texto: [x.titulo, x.medio, x.fecha, x.resumen].map(str).filter(Boolean).join(". ") }));
    case "kit_de_marca":
      return [{ tipo: "marca", titulo: "Ficha de la marca", url: str(r.web) || null, texto: Object.values(r).map(str).filter(Boolean).join(". ") }];
    default:
      return [{ tipo: demo && /"@?demo_/.test(JSON.stringify(r)) ? "demo" : "herramienta", titulo: tool, url: null, texto: JSON.stringify(result) }];
  }
}

/** Texto solo con letras y números, sin acentos ni formato, para comparar citas. */
export const flat = (t: string) =>
  t
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\]\(https?:[^)]*\)/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** La cita aparece tal cual en el texto (sin contar formato; «…» separa trozos, que van en orden). */
export function quoteFound(cita: string, texto: string): boolean {
  const parts = cita.split(/…|\.{3}|\[\.+\]/).map(flat).filter(Boolean);
  if (!parts.length || parts.join(" ").length < 8) return false;
  const hay = ` ${flat(texto)} `;
  let from = 0;
  for (const p of parts) {
    const at = hay.indexOf(` ${p} `, from);
    if (at < 0) return false;
    from = at + p.length;
  }
  return true;
}

/** Trozo del texto alrededor de la cita, para que Lupa vea el contexto. */
export function quoteContext(cita: string, texto: string, around = 500): string {
  const key = cita.split(/…|\.{3}/)[0].trim();
  let at = texto.toLowerCase().indexOf(key.toLowerCase());
  for (let n = key.split(/\s+/).length; at < 0 && n >= 3; n--) at = texto.toLowerCase().indexOf(key.split(/\s+/).slice(0, n).join(" ").toLowerCase());
  return at < 0 ? texto.slice(0, around * 2) : texto.slice(Math.max(0, at - around), at + cita.length + around);
}

/** Fuentes que más se parecen a lo que se busca (todas si no se busca nada), con un extracto útil. */
export function findEvidence(all: Evidence[], query: string, n = 6, chars = 1500): { id: string; tipo: string; titulo: string; url: string | null; extracto: string }[] {
  const want = [...words(query), ...(query.match(/\d[\d.,]*/g) ?? [])];
  const scored = all.map((e) => {
    const hay = flat(`${e.titulo} ${e.texto}`);
    return { e, score: want.filter((w) => hay.includes(flat(w))).length };
  });
  const hits = want.length ? scored.filter((x) => x.score > 0).sort((a, b) => b.score - a.score) : scored;
  return hits.slice(0, n).map(({ e }) => {
    // El extracto empieza cerca de la primera parte que coincide con lo buscado.
    const lower = e.texto.toLowerCase();
    const first = Math.min(...want.map((w) => lower.indexOf(w)).filter((i) => i >= 0), Infinity);
    const start = Number.isFinite(first) && e.texto.length > chars ? Math.max(0, first - 300) : 0;
    return { id: e.id, tipo: e.tipo, titulo: e.titulo, url: e.url, extracto: e.texto.slice(start, start + chars) };
  });
}

/** Webs de instituciones que publican o explican las normas. */
export function isOfficial(url: string | null): boolean {
  if (!url) return false;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return /(^|\.)(europa\.eu|boe\.es|aepd\.es|gob\.es|congreso\.es|aesia\.es|incibe\.es|cnmc\.es|gov|gov\.uk|un\.org)$/.test(host);
}
