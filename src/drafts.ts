import type { Brand } from "./config.ts";
import type { ChatFn } from "./deepseek.ts";
import type { Evidence } from "./evidence.ts";
import { checkFacts, pieceTexts, reviewFacts, type Dato, type DraftReview } from "./factcheck.ts";
import { words } from "./learning.ts";
import { modelCost } from "./models.ts";
import { LIBRARY, type ReelScene, type SceneType } from "./motion.ts";
import { checkCarousel, createCarousel, plain, type CarouselSpec, type Slide } from "./pieces.ts";
import { createReel, estimateDuration, validateReel, type ReelSpec } from "./reels.ts";
import type { Rule, Store } from "./store.ts";

/**
 * Guiones por aprobar. Musa no monta piezas: guarda un guion con sus datos y fuentes, se comprueba
 * y espera a que una persona lo edite o lo apruebe en la web. Cada cambio sube la versión, y solo
 * se monta la versión exacta que se ha aprobado.
 */

export type DraftKind = "carrusel" | "reel";
export type DraftStatus = "pendiente" | "montando" | "montado" | "error" | "descartado";
export type PieceSpec = { titulo: string; caption: string; slides?: Slide[]; escenas?: ReelScene[] };
export type Draft = {
  id: string;
  brand: string;
  kind: DraftKind;
  title: string;
  spec: PieceSpec;
  datos: Dato[];
  evidence: Evidence[];
  /** null mientras se comprueba. Si su `version` no es la del guion, es de una versión anterior. */
  review: DraftReview | null;
  status: DraftStatus;
  version: number;
  updated_by: "musa" | "usuario";
  thread_id: string | null;
  run_id: string | null;
  piece_id: string | null;
  /** Pieza de la que es otra versión. */
  origin: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
};
/** Una versión guardada de un guion. */
export type DraftVersion = Pick<Draft, "version" | "title" | "spec" | "datos" | "review" | "updated_by"> & { created_at: string };
/** Lo que se puede editar o volver a montar. */
export const EDITABLE: DraftStatus[] = ["pendiente", "error"];

// ── Campos de cada tipo: sirven para limpiar lo que llega y para pintar el editor ──

export type Field = {
  campo: string;
  tipo: "texto" | "largo" | "numero" | "si_no" | "opcion" | "lista" | "textos";
  opciones?: string[];
  campos?: Field[];
};
const text = (...names: string[]): Field[] => names.map((campo) => ({ campo, tipo: "texto" }));
const long = (...names: string[]): Field[] => names.map((campo) => ({ campo, tipo: "largo" }));
const option = (campo: string, opciones: string[]): Field => ({ campo, tipo: "opcion", opciones });
const items = (campo: string, ...extra: Field[]): Field => ({ campo, tipo: "lista", campos: [...text("titulo"), ...extra] });
const objects = option("objeto", Object.keys(LIBRARY.objetos));
const clips = option("clip", Object.keys(LIBRARY.clips));

export const FIELDS: { carrusel: Record<Slide["tipo"], Field[]>; reel: Record<SceneType, Field[]> } = {
  carrusel: {
    portada: [...text("antetitulo", "titulo"), ...long("subtitulo")],
    dato: [...text("antetitulo", "cifra"), ...long("texto"), ...text("fuente")],
    lista: [...text("antetitulo", "titulo"), items("puntos", ...long("texto"))],
    pasos: [...text("antetitulo", "titulo"), items("pasos", ...long("texto"))],
    frase: [...text("antetitulo", "titulo"), ...long("texto"), ...text("fuente")],
    cta: [...text("antetitulo", "titulo"), ...long("texto"), ...text("boton")],
  },
  reel: {
    gancho: [...text("titulo"), objects],
    chat: [...long("pregunta"), items("respuestas", { campo: "ok", tipo: "si_no" })],
    dato: [...text("cifra"), ...long("texto"), ...text("fuente"), clips],
    barras: [...text("titulo"), items("barras", { campo: "valor", tipo: "numero" }, ...text("etiqueta")), ...text("fuente")],
    tarjetas: [...text("titulo"), items("puntos", ...long("texto"), option("icono", LIBRARY.iconos)), option("cierre", ["candado", "check"])],
    pasos: [...text("titulo"), items("pasos", ...long("texto"))],
    comparacion: [...text("titulo", "titulo_antes"), { campo: "antes", tipo: "textos" }, ...text("titulo_despues"), { campo: "despues", tipo: "textos" }],
    web: [...text("titulo"), option("captura", Object.keys(LIBRARY.capturas))],
    movil: [...text("titulo"), items("puntos"), ...text("insignia")],
    frase: [...long("titulo"), ...text("fuente"), clips],
    cronologia: [...text("titulo"), items("hitos", ...long("texto"))],
    cta: [...text("titulo"), ...long("texto"), ...text("boton"), objects],
  },
};

/** Un ejemplo correcto de cada tipo: se enseña al modelo cuando falla en ese tipo. */
export const EXAMPLES: { carrusel: Record<Slide["tipo"], Slide>; reel: Record<SceneType, ReelScene> } = {
  carrusel: {
    portada: { tipo: "portada", antetitulo: "Tema", titulo: "Un titular con su palabra *clave*", subtitulo: "Una frase que da ganas de seguir" },
    dato: { tipo: "dato", antetitulo: "Contexto", cifra: "CIFRA", texto: "Qué significa la cifra", fuente: "Quién la publica" },
    lista: { tipo: "lista", titulo: "Titular de la lista", puntos: [{ titulo: "Primer punto", texto: "Explicación corta" }, { titulo: "Segundo punto" }] },
    pasos: { tipo: "pasos", titulo: "Titular de los pasos", pasos: [{ titulo: "Primer paso", texto: "Qué hay que hacer" }, { titulo: "Segundo paso" }] },
    frase: { tipo: "frase", titulo: "Una idea con fuerza", texto: "El porqué en una frase" },
    cta: { tipo: "cta", titulo: "Qué gana quien actúa", texto: "Cómo funciona", boton: "Texto del botón" },
  },
  reel: {
    gancho: { tipo: "gancho", titulo: "Un titular *corto*", objeto: "cerebro", locucion: "Una frase natural que engancha." },
    chat: { tipo: "chat", pregunta: "¿Qué me recomiendas?", respuestas: [{ titulo: "Lo que no funciona", ok: false }, { titulo: "Lo que sí funciona", ok: true }], locucion: "No es lo que no funciona. Es lo que sí funciona." },
    dato: { tipo: "dato", cifra: "00 %", texto: "Qué significa la cifra", fuente: "Quién la publica", clip: "nucleo", locucion: "La cifra dicha con palabras y lo que significa." },
    barras: { tipo: "barras", titulo: "Qué se *compara*", barras: [{ titulo: "Primera opción", valor: 0, etiqueta: "00 %" }, { titulo: "Segunda opción", valor: 1, etiqueta: "00 %" }], locucion: "La primera opción frente a la segunda." },
    tarjetas: { tipo: "tarjetas", titulo: "Lo que *cuenta*", puntos: [{ titulo: "Claridad", texto: "Explicación corta", icono: "lupa" }, { titulo: "Orden", icono: "check" }], cierre: "check", locucion: "Cuentan la claridad y el orden." },
    pasos: { tipo: "pasos", titulo: "Cómo se *hace*", pasos: [{ titulo: "Pregunta", texto: "Como lo haría un cliente" }, { titulo: "Compara" }], locucion: "Primero pregunta. Después compara." },
    comparacion: { tipo: "comparacion", titulo: "Dos formas de trabajar", titulo_antes: "Antes", titulo_despues: "Después", antes: ["Copiar a mano"], despues: ["Todo conectado"], locucion: "Antes, copiar a mano. Después, todo conectado." },
    web: { tipo: "web", titulo: "Mira los *proyectos*", captura: "proyectos", locucion: "Puedes ver los proyectos en la web." },
    movil: { tipo: "movil", titulo: "Todo en tu móvil", puntos: [{ titulo: "Avisos" }, { titulo: "Informes" }], insignia: "Sin líos", locucion: "Recibes avisos e informes." },
    frase: { tipo: "frase", titulo: "Primero *claridad*", clip: "piezas", locucion: "Primero claridad." },
    cronologia: { tipo: "cronologia", titulo: "Las *fases*", hitos: [{ titulo: "Diagnóstico", texto: "Entender el problema" }, { titulo: "Propuesta" }], locucion: "Primero el diagnóstico. Luego la propuesta." },
    cta: { tipo: "cta", titulo: "Hablemos de tu *proyecto*", boton: "Escríbenos", objeto: "mensaje", locucion: "Escríbenos y lo vemos." },
  },
};

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === "object" && !Array.isArray(x);
/** A veces el modelo manda una lista o un objeto escrito como texto. */
function unwrap(v: unknown): unknown {
  if (typeof v !== "string" || !/^\s*[[{]/.test(v)) return v;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
}
const toText = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

function cleanFields(raw: Obj, fields: Field[]): Obj {
  const out: Obj = {};
  for (const f of fields) {
    const v = f.tipo === "lista" || f.tipo === "textos" ? unwrap(raw[f.campo]) : raw[f.campo];
    if (v === undefined || v === null || v === "") continue;
    if (f.tipo === "lista") out[f.campo] = Array.isArray(v) ? v.map((x) => cleanFields(isObj(x) ? x : { titulo: x }, f.campos!)) : [];
    else if (f.tipo === "textos") out[f.campo] = Array.isArray(v) ? v.map((x) => toText(isObj(x) ? x.titulo : x)).filter(Boolean) : toText(v) ? [toText(v)] : [];
    else if (f.tipo === "numero") out[f.campo] = typeof v === "string" ? (/^-?\d+([.,]\d+)?$/.test(v.trim()) ? Number(v.trim().replace(",", ".")) : v) : v;
    else if (f.tipo === "si_no") out[f.campo] = v === "true" ? true : v === "false" ? false : v;
    // La plantilla ya pone «Fuente:» delante.
    else if (f.campo === "fuente" && toText(v)) out[f.campo] = toText(v).replace(/^fuentes?\s*:\s*/i, "");
    else if (toText(v)) out[f.campo] = toText(v);
  }
  return out;
}

/** Nombres que el modelo mezcla entre carrusel y reel: usan los mismos campos. */
const ALIASES: Record<DraftKind, Record<string, string>> = {
  carrusel: { gancho: "portada", tarjetas: "lista", cierre: "cta" },
  reel: { portada: "gancho", lista: "tarjetas", cierre: "cta" },
};
/** Campos que solo tiene un tipo: si falta el tipo, lo delatan. */
const TELLS: Record<DraftKind, Record<string, string>> = {
  carrusel: { boton: "cta", cifra: "dato", pasos: "pasos", puntos: "lista", subtitulo: "portada" },
  reel: { boton: "cta", respuestas: "chat", cifra: "dato", barras: "barras", antes: "comparacion", captura: "web", hitos: "cronologia", pasos: "pasos" },
};
/** El tipo tal cual si existe; si no, su equivalente claro (sin tildes, con otro nombre o por sus campos). */
function partType(kind: DraftKind, s: Obj): string {
  const all = FIELDS[kind];
  const given = toText(s.tipo);
  if (Object.hasOwn(all, given)) return given;
  const simple = given.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").trim();
  if (Object.hasOwn(all, simple)) return simple;
  if (Object.hasOwn(ALIASES[kind], simple)) return ALIASES[kind][simple];
  if (given) return given;
  return Object.entries(TELLS[kind]).find(([field]) => Object.hasOwn(s, field) && s[field] !== "" && s[field] != null)?.[1] ?? "";
}

/** Deja solo los campos que existen, con su tipo. Lo que falte o sobre lo dice la validación. */
export function cleanSpec(kind: DraftKind, raw: Obj): PieceSpec {
  const key = kind === "carrusel" ? "slides" : "escenas";
  const parts = unwrap(raw[key]);
  const all = FIELDS[kind] as Record<string, Field[]>;
  return {
    titulo: toText(raw.titulo).replace(/\s*\((?:reel|carrusel)?[\s,]*(?:de\s*)?\d+(?:\s*[-–]\s*\d+)?\s*(?:s|seg|segundos|slides|escenas|diapositivas)\)\s*$/i, "").slice(0, 160),
    caption: toText(raw.caption).slice(0, 2200),
    [key]: (Array.isArray(parts) ? parts : []).map((p) => {
      const s = isObj(p) ? p : {};
      const tipo = partType(kind, s);
      const fields = Object.hasOwn(all, tipo) ? all[tipo] : [];
      return { tipo, ...cleanFields(s, kind === "reel" ? [...fields, { campo: "locucion", tipo: "largo" }] : fields) };
    }),
  };
}

/** Todos los nombres de campo que existen en algún tipo (los demás no son textos de la pieza). */
const KNOWN_FIELDS = new Set(Object.values(FIELDS).flatMap((types) => Object.values(types as Record<string, Field[]>).flatMap((fs) => fs.flatMap((f) => [f.campo, ...(f.campos ?? []).map((c) => c.campo)]))));
/**
 * Textos que llegan en un campo que ese tipo no tiene (por ejemplo, «titulo» en una slide «dato»).
 * cleanSpec los quitaría sin avisar y el cambio se perdería.
 */
export function misplacedFields(kind: DraftKind, raw: Obj): string[] {
  const parts = unwrap(raw[kind === "carrusel" ? "slides" : "escenas"]);
  const all = FIELDS[kind] as Record<string, Field[]>;
  const label = kind === "carrusel" ? "Slide" : "Escena";
  return (Array.isArray(parts) ? parts : []).flatMap((p, i) => {
    if (!isObj(p)) return [];
    const tipo = partType(kind, p);
    if (!Object.hasOwn(all, tipo)) return [];
    const own = [...all[tipo].map((f) => f.campo), ...(kind === "reel" ? ["locucion"] : [])];
    const extra = Object.keys(p).filter((k) => k !== "tipo" && !own.includes(k) && KNOWN_FIELDS.has(k) && p[k] !== "" && p[k] != null);
    return extra.map((k) => `${label} ${i + 1} (${tipo}) no tiene el campo «${k}», así que no se vería: sus campos son ${own.join(", ")}. Pon ese texto en uno de ellos o cambia el tipo`);
  });
}

export function cleanDatos(raw: unknown): Dato[] {
  const list = unwrap(raw);
  return (Array.isArray(list) ? list : [])
    .filter(isObj)
    .map((d) => ({ dato: toText(d.dato).slice(0, 400), fuente: toText(d.fuente).slice(0, 12), cita: toText(d.cita).slice(0, 1200) }))
    .filter((d) => d.dato)
    .slice(0, 40);
}

export function checkSpec(kind: DraftKind, spec: PieceSpec): { errors: string[]; warnings: string[] } {
  return kind === "carrusel" ? checkCarousel(spec as CarouselSpec) : validateReel(spec as ReelSpec);
}

const NUMBER_WORDS = ["tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez"];
/**
 * Cuántas slides o escenas ha pedido la persona («de 4 slides», «con cinco escenas»). Null si no lo
 * dice, si da varias cifras o un intervalo, o si no es un número que se pueda hacer.
 */
export function requestedParts(kind: DraftKind, message: string): number | null {
  const unit = kind === "carrusel" ? "(?:slides?|diapositivas|l[áa]minas)" : "escenas";
  const found = [...message.toLowerCase().matchAll(new RegExp(`(?<!\\p{L})(\\d+|${NUMBER_WORDS.join("|")})\\s+${unit}(?!\\p{L})`, "gu"))];
  if (found.length !== 1) return null;
  // «5-7 slides», «entre 5 y 7», «máximo 6», «unas 6»… dejan margen.
  if (/(?:\d\s*[-–]|\b(?:o|y|a)|m[áa]ximo(?: de)?|m[íi]nimo(?: de)?|unas|unos|hasta|menos de|m[áa]s de|al menos|como mucho|primeras|[úu]ltimas|las|otras)\s*$/u.test(message.toLowerCase().slice(0, found[0].index))) return null;
  const n = Number(found[0][1]) || NUMBER_WORDS.indexOf(found[0][1]) + 3;
  return n >= 3 && n <= (kind === "carrusel" ? 10 : 9) ? n : null;
}

/**
 * Duración que pide la persona para un reel: «de 25 segundos», «unos 20 s», «30-40 s»,
 * «máximo 30 segundos», «un minuto». Null si no pide ninguna o no está clara.
 */
export function requestedSeconds(message: string): { min: number; max: number; target: number; text: string } | null {
  const t = message.toLowerCase().replace(/\bun minuto\b/g, "60 segundos").replace(/\bmedio minuto\b/g, "30 segundos");
  const found = [...t.matchAll(/(?<![\d,.])(\d{1,3})(?:\s*(?:-|–|a|y)\s*(\d{1,3}))?\s*(?:s|seg|segs|segundos)\b/g)];
  if (found.length !== 1) return null;
  const a = Number(found[0][1]), b = found[0][2] ? Number(found[0][2]) : null;
  const before = t.slice(0, found[0].index);
  if (a < 8 || a > 90 || (b && (b < a || b > 90))) return null;
  if (b) return { min: Math.floor(a * 0.9), max: Math.ceil(b * 1.1), target: (a + b) / 2, text: `${a}-${b} s` };
  if (/(?:m[áa]ximo(?: de)?|como mucho|hasta|menos de|no m[áa]s de)\s*$/.test(before)) return { min: Math.min(15, a), max: Math.ceil(a * 1.05), target: a * 0.9, text: `como mucho ${a} s` };
  if (/(?:m[íi]nimo(?: de)?|al menos|m[áa]s de)\s*$/.test(before)) return { min: Math.floor(a * 0.95), max: Math.max(a + 15, 60), target: a * 1.1, text: `al menos ${a} s` };
  return { min: Math.floor(a * 0.8), max: Math.ceil(a * 1.2), target: a, text: `unos ${a} s` };
}

/** Ejemplos correctos de los tipos que han fallado (como mucho 2), para que el modelo los corrija. */
export function examplesFor(kind: DraftKind, spec: PieceSpec, errors: string[]): unknown[] {
  const parts = (kind === "carrusel" ? spec.slides : spec.escenas) ?? [];
  const types = new Set<string>();
  for (const e of errors) {
    // Los fallos de longitud se entienden solos; el ejemplo ayuda cuando falta o sobra algo.
    if (/caracteres/.test(e)) continue;
    const n = Number(e.match(/^(?:Slide|Escena) (\d+)/)?.[1]);
    if (n && parts[n - 1]?.tipo) types.add(parts[n - 1].tipo);
  }
  const all = EXAMPLES[kind] as Record<string, unknown>;
  return [...types].filter((t) => Object.hasOwn(all, t)).slice(0, 2).map((t) => all[t]);
}

export type ReviewInput = { kind: DraftKind; spec: PieceSpec; datos: Dato[]; evidence: Evidence[]; version: number; brand: Brand; today: string; rules: Rule[]; model: string; chat: ChatFn };

/** Comprueba los datos de un guion: primero el código y después Lupa. Devuelve también lo que ha costado. */
export async function reviewDraft(d: ReviewInput): Promise<{ review: DraftReview; cost: number }> {
  const texts = pieceTexts(d.spec as unknown as Obj, d.kind === "carrusel" ? "Slide" : "Escena");
  const code = checkFacts(texts, d.datos, d.evidence);
  const lupa = await reviewFacts(d.chat, { model: d.model, brand: d.brand, today: d.today, rules: d.rules, texts, datos: code.datos, evidence: d.evidence });
  return {
    review: { version: d.version, problemas: [...code.problemas, ...lupa.problemas].slice(0, 20), datos: lupa.datos, lupa: lupa.lupa, fecha: new Date().toISOString() },
    cost: lupa.usage ? modelCost(lupa.model, lupa.usage) : 0,
  };
}

/** La comprobación es de esta versión, Lupa ha podido hacerla y no hay fallos. */
export function isClean(d: Pick<Draft, "version" | "review">): boolean {
  return !!d.review && d.review.version === d.version && d.review.lupa === "hecho" && d.review.problemas.length === 0;
}

/** Guion de este mismo encargo que el modelo está corrigiendo aunque no haya puesto su id. */
export function sameDraft(drafts: Draft[], kind: DraftKind, title: string): Draft | null {
  const want = words(title);
  return (
    drafts.find((d) => {
      if (d.kind !== kind || !EDITABLE.includes(d.status) || d.updated_by !== "musa") return false;
      const have = words(d.title);
      const common = [...want].filter((w) => have.has(w)).length;
      return common >= 1 && common / Math.max(1, Math.min(want.size, have.size)) >= 0.5;
    }) ?? null
  );
}

/** Resumen para listas: sin el texto de las fuentes. */
export function draftSummary(d: Draft) {
  const parts = (d.kind === "carrusel" ? d.spec.slides : d.spec.escenas) ?? [];
  return {
    id: d.id,
    marca: d.brand,
    tipo: d.kind,
    titulo: plain(d.title),
    estado: d.status,
    version: d.version,
    partes: parts.length,
    duracion: d.kind === "reel" ? estimateDuration(d.spec.escenas ?? []) : null,
    problemas: d.review?.version === d.version ? d.review.problemas.length : null,
    comprobado: d.review?.version === d.version && d.review.lupa === "hecho",
    datos: d.datos.length,
    pieza: d.piece_id,
    error: d.error,
    actualizado: d.updated_at,
  };
}

/** Guion completo para el editor, con el título y el enlace de cada fuente pero sin su texto entero. */
export function draftDetail(d: Draft) {
  return { ...draftSummary(d), spec: d.spec, datos_origen: d.datos, revision: d.review, conversacion: d.thread_id, editado_por: d.updated_by, origen: d.origin, campos: FIELDS[d.kind] };
}

export type Builders = { carrusel: (spec: CarouselSpec, brand: Brand) => Promise<{ id: string }>; reel: (spec: ReelSpec, brand: Brand) => Promise<{ info: { id: string }; costUsd: number }> };
const BUILDERS: Builders = { carrusel: (s, b) => createCarousel(s, b), reel: (s, b) => createReel(s, b) };

/**
 * Monta un guion que ya está reservado («montando»). Apunta el resultado y el coste en su encargo.
 * Nunca lanza: si falla, el guion queda en «error» con el motivo y se puede corregir o reintentar.
 */
export async function buildDraft(store: Store, d: Draft, brand: Brand, builders: Builders = BUILDERS): Promise<void> {
  const t0 = Date.now();
  let cost = 0;
  let error: string | null = null;
  try {
    let pieceId: string;
    if (d.kind === "carrusel") pieceId = (await builders.carrusel(d.spec as CarouselSpec, brand)).id;
    else {
      const r = await builders.reel(d.spec as ReelSpec, brand);
      pieceId = r.info.id;
      cost = r.costUsd;
    }
    await store.setDraft(d.id, { status: "montado", piece_id: pieceId, error: null });
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
    cost = Number((e as { cost?: unknown })?.cost) || 0;
    await store.setDraft(d.id, { status: "error", error });
  }
  if (d.run_id) await store.addRunCost(d.run_id, cost, { agent: "musa", name: "montar_pieza", detail: error ? `${d.title} → ${error}` : d.title, ok: !error, ms: Date.now() - t0 });
}
