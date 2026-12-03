import { agentCard, SPECIALISTS, type AgentSlug, type Specialist } from "./agents.ts";
import type { Brand } from "./config.ts";
import { DEFAULT_MODEL, type ChatFn, type DsMessage, type DsTool, type DsUsage } from "./deepseek.ts";
import { availableEngines, askChatgpt, askDeepseek, checkMention } from "./geo.ts";
import { normalizeHashtag, normalizeUsername, type ProfileStats } from "./instagram-analysis.ts";
import {
  accountTrend,
  HASHTAG_WEEKLY_LIMIT,
  hashtagReport,
  profileReport,
  refreshProfile,
  storedProfile,
  type ProfileReport,
} from "./instagram.ts";
import { DEMO_OWN_ACCOUNT, DEMO_USERNAMES, isDemoMode } from "./instagram-demo.ts";
import { knowledgeIndex, searchKnowledge, type KnowledgeDoc } from "./knowledge.ts";
import { learnedBlock, reviewReply, rulesFor, type Learned, type Review } from "./learning.ts";
import { findGap, pieceTexts } from "./factcheck.ts";
import { madridDay, periodStart } from "./panels.ts";
import { estimateDuration, voiceBudget } from "./reels.ts";
import { modelCost } from "./models.ts";
import { checkSpec, cleanDatos, cleanSpec, draftSummary, EDITABLE, examplesFor, isClean, misplacedFields, requestedParts, requestedSeconds, reviewDraft, sameDraft, type Draft, type DraftKind } from "./drafts.ts";
import { addEvidence, evidenceFrom, findEvidence, quoteFound, type Evidence } from "./evidence.ts";
import { LIBRARY as REEL_LIBRARY, libraryText, SCENE_TYPES } from "./motion.ts";
import { parseToolArgs } from "./toolargs.ts";
import { WEB_REQUEST_COST, webFetch, webSearch } from "./websearch.ts";
import { fetchNews, type Source } from "./radar.ts";
import type { Store } from "./store.ts";
import { auditSite, excerptAround, fetchHtml, pageText } from "./web.ts";

/**
 * Motor de los agentes (DeepSeek con herramientas).
 * Atlas recibe el encargo y delega con `pedir_a_agente`; cada especialista trabaja en su propio
 * hilo de mensajes y devuelve un informe que vuelve a Atlas como resultado de la herramienta.
 * La ejecución es una pila de agentes que avanza un paso (una llamada al modelo) cada vez: en el
 * panel cada paso es una petición (Cloudflare/Vercel cortan las largas); en local se encadenan.
 */

export type RunContext = {
  store: Store;
  brand: Brand;
  today: string;
  /** Modelo que usan las herramientas que preguntan a una IA (visibilidad de Brújula). */
  chat: ChatFn;
  sources: Source[];
  /** Coste de las herramientas que llaman a modelos; stepRun lo suma al paso. */
  extraCost: number;
  /** Reglas y ejemplos aprobados por el equipo (se añaden al prompt de cada agente). */
  learned?: Learned;
  /** Lupa revisa la respuesta final de Atlas antes de entregarla. */
  review?: boolean;
  /** Biblioteca de conocimiento de la marca (conocimiento/<marca>/). */
  knowledge?: KnowledgeDoc[];
  /** Encargo y conversación a los que pertenecen los guiones que se guarden. */
  runId?: string;
  threadId?: string;
  /** Los pone stepRun en cada paso, desde el estado del encargo. */
  model?: string;
  evidence?: Evidence[];
  saves?: Record<string, number>;
  taskSaves?: Record<string, number>;
};

export type Frame = {
  agent: AgentSlug;
  messages: DsMessage[];
  /** Llamadas al modelo hechas en este encargo. */
  rounds: number;
  /** Llamada del agente padre que espera este informe. */
  callId?: string;
  task?: string;
  /** Encargos a otros agentes pendientes de lanzar, en orden. */
  queue: { callId: string; agent: Specialist; task: string }[];
  toolsUsed: string[];
  /** Guiones guardados en esta tarea y cuántas veces. */
  saves?: Record<string, number>;
  /** Ya se le pidió que escribiera el informe tras devolver una llamada a herramienta como texto. */
  forcedFinal?: boolean;
};

/** `model`: el modelo que eligió el usuario para este encargo (todos los agentes lo usan). */
export type RunState = {
  stack: Frame[];
  errors?: number;
  model?: string;
  /** Problemas que encontró Lupa en cada revisión (una devolución como mucho). */
  reviews?: string[][];
  /** Fragmentos de la biblioteca que han leído los agentes en este encargo (Lupa los usa como fuente). */
  library?: { documento: string; fuente: string | null; texto: string }[];
  /** Todo lo que se ha consultado en este encargo, con su id (F1, F2…): es lo que Musa puede citar. */
  evidence?: Evidence[];
  /** Guiones guardados en este encargo y cuántas veces. */
  saves?: Record<string, number>;
  /** Veces que Atlas ha encargado algo a Musa. */
  musaTasks?: number;
};

/** Lo que se guarda en el mensaje final sobre la revisión de Lupa. */
export type ReviewNote = { approved: boolean; corrected: boolean; problems: string[]; skipped?: boolean };

export type Handoff = { agent: AgentSlug; task: string; content: string; tools: string[] };

/** Un evento del encargo, para la pestaña Seguimiento. */
export type TraceEvent = {
  agent: string;
  kind: "modelo" | "herramienta" | "encargo" | "informe" | "revision" | "reintento" | "respuesta" | "error";
  /** Herramienta, agente al que se encarga o modelo. */
  name?: string;
  detail?: string;
  ok?: boolean;
  ms?: number;
  input_tokens?: number;
  output_tokens?: number;
  cost_usd?: number;
};

const brief = (x: unknown, n = 200) => {
  const t = typeof x === "string" ? x : JSON.stringify(x ?? "");
  return t.length > n ? t.slice(0, n) + "…" : t;
};

export type StepOutcome = {
  state: RunState;
  done: boolean;
  /** Respuesta final de Atlas, cuando done. */
  reply?: string;
  /** Revisión de Lupa de la respuesta final, cuando done. */
  review?: ReviewNote;
  /** Qué ha pasado en este paso, en orden. */
  trace: TraceEvent[];
  /** Informes de especialistas terminados en este paso. */
  handoffs: Handoff[];
  activity: string;
  usage: DsUsage;
  model: string;
  cost: number;
};

/** Llamadas al modelo por agente y encargo; en la última se le obliga a responder. */
export const MAX_ROUNDS = 6;
/** Pasos por ejecución antes de darla por fallida. */
export const MAX_STEPS = 60;

/** En la última vuelta: sin herramientas, a escribir. */
/**
 * A quien prepara guiones se le reservan las últimas vueltas para guardarlos: sin esto puede
 * gastarlas todas investigando y la pieza acabaría escrita en el chat, sin comprobar.
 */
const SAVE_ROUNDS = 3;
const SAVE_TOOLS = ["crear_carrusel", "crear_reel"];
const saveNudge = (left: number): DsMessage => ({
  role: "user",
  content: `Se ha acabado el tiempo de investigar (${left === 1 ? "te queda 1 llamada" : `te quedan ${left} llamadas`}). Si te han pedido un carrusel o un reel, guarda ya su guion con crear_carrusel o crear_reel: usa solo datos que puedas citar con lo que ya has leído y quita el resto. Si no te han pedido una pieza o ya está guardada, escribe tu informe.`,
});

const FINAL_NUDGE: DsMessage = {
  role: "user",
  content: "Has llegado al límite de consultas. No llames a más herramientas: escribe ya tu respuesta final completa con lo que tienes, y di qué no has podido comprobar.",
};

/** Quita las llamadas a herramientas que DeepSeek a veces escribe como texto (marcado DSML). */
export function stripToolMarkup(text: string): string {
  const i = text.search(/<[｜|]+\s*DSML\s*[｜|]+/);
  return (i < 0 ? text : text.slice(0, i)).trim();
}
const MAX_TOOL_OUTPUT = 12_000;

type Args = Record<string, unknown>;
type ToolDef = {
  spec: DsTool;
  activity: (args: Args) => string;
  run: (ctx: RunContext, args: Args) => Promise<unknown>;
};

const fn = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []): DsTool => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } },
});

const DELEGATE = fn(
  "pedir_a_agente",
  "Encarga una tarea a un agente del equipo y espera su informe. El agente solo ve el encargo, no esta conversación.",
  {
    agente: {
      type: "string",
      enum: [...SPECIALISTS],
      description:
        "lince: Instagram. musa: ideas de contenido. pluma: textos. radar: noticias y competencia. brujula: SEO y visibilidad en IA. cifra: métricas de la cuenta y gasto.",
    },
    encargo: {
      type: "string",
      description:
        "Qué tiene que hacer, con todo el contexto: handles, URLs, cifras de otros informes si las necesita, cantidad y formato esperado.",
    },
  },
  ["agente", "encargo"],
);

const ig = (raw: unknown) => normalizeUsername(String(raw ?? ""));

function users(raw: unknown, max: number): { ok: string[]; bad: string[] } {
  const list = Array.isArray(raw) ? raw.map(String) : typeof raw === "string" ? raw.split(/[\s,]+/) : [];
  const ok: string[] = [];
  const bad: string[] = [];
  for (const u of list.filter(Boolean)) {
    const n = normalizeUsername(u);
    if (n) {
      if (!ok.includes(n)) ok.push(n);
    } else bad.push(u);
  }
  return { ok: ok.slice(0, max), bad };
}

/** Lo que el modelo necesita de un perfil (sin la foto ni campos vacíos). */
function compactProfile(p: ProfileReport) {
  return {
    usuario: "@" + p.username,
    nombre: p.name,
    bio: p.biography?.slice(0, 220) ?? null,
    web: p.website,
    seguidores: p.followers,
    publicaciones_totales: p.posts_total,
    datos_de: p.fetched_at,
    analisis: p.stats,
  };
}

function rankRow(p: ProfileReport) {
  const s: ProfileStats = p.stats;
  const best = [...s.formats].filter((f) => f.avg_engagement != null).sort((a, b) => b.avg_engagement! - a.avg_engagement!)[0];
  return {
    usuario: "@" + p.username,
    seguidores: p.followers,
    engagement_medio: s.avg_engagement,
    publicaciones_semana: s.posts_per_week,
    dias_desde_ultima: s.days_since_last_post,
    mejor_formato: best?.format ?? null,
    mejor_publicacion: s.top_posts[0]?.permalink ?? null,
  };
}

// ── Herramientas ─────────────────────────────────────────────────────────────────────

const SAVED_PROFILES: ToolDef = {
  spec: fn("perfiles_guardados", "Perfiles de Instagram ya analizados por el equipo, con sus cifras principales y si se siguen cada semana.", {}),
  activity: () => "Repasa los perfiles guardados",
  run: async (ctx) =>
    (await ctx.store.listProfiles())
      .filter((p) => p.fetched_at)
      .slice(0, 60)
      .map((p) => {
        const s = p.stats as Partial<ProfileStats>;
        return {
          usuario: "@" + p.username,
          seguidores: p.followers_count,
          engagement_medio: s.avg_engagement ?? null,
          publicaciones_semana: s.posts_per_week ?? null,
          seguimiento_semanal: p.tracked,
          datos_de: p.fetched_at,
        };
      }),
};

const LINCE_TOOLS: ToolDef[] = [
  {
    spec: fn(
      "analizar_perfil",
      "Perfil de Instagram business/creator: seguidores, engagement, frecuencia, formatos, mejores publicaciones, hashtags, días y franjas. Usa los datos guardados si tienen menos de 24 h.",
      {
        usuario: { type: "string", description: "@ del perfil o URL de Instagram" },
        publicaciones: { type: "integer", description: "Publicaciones recientes a analizar (10-50, por defecto 25)" },
        actualizar: { type: "boolean", description: "true para consultar Meta aunque haya datos recientes" },
      },
      ["usuario"],
    ),
    activity: (a) => `Lince analiza @${ig(a.usuario) ?? a.usuario} en Instagram`,
    run: async (ctx, a) => {
      const u = ig(a.usuario);
      if (!u) return { error: `"${a.usuario}" no es un usuario de Instagram válido` };
      const n = Math.min(Math.max(Number(a.publicaciones) || 25, 10), 50);
      const p = a.actualizar ? await refreshProfile(ctx.store, u, n) : await profileReport(ctx.store, u, 24, n);
      return compactProfile(p);
    },
  },
  {
    spec: fn(
      "comparar_perfiles",
      "Analiza hasta 8 perfiles y los ordena por engagement medio. Sirve también para verificar si existen cuentas candidatas.",
      { usuarios: { type: "array", items: { type: "string" }, description: "@ de los perfiles" } },
      ["usuarios"],
    ),
    activity: (a) => `Lince compara ${Array.isArray(a.usuarios) ? a.usuarios.length : "varios"} perfiles`,
    run: async (ctx, a) => {
      const { ok, bad } = users(a.usuarios, 8);
      const rows: ReturnType<typeof rankRow>[] = [];
      const errores = bad.map((b) => `"${b}" no es un usuario válido`);
      for (const u of ok) {
        try {
          rows.push(rankRow(await profileReport(ctx.store, u)));
        } catch (e) {
          errores.push(e instanceof Error ? e.message : `@${u}: error`);
        }
      }
      rows.sort((x, y) => (y.engagement_medio ?? -1) - (x.engagement_medio ?? -1));
      return { ranking: rows, errores };
    },
  },
  {
    spec: fn(
      "top_hashtag",
      `Publicaciones más populares de un hashtag: formatos, ganchos, interacciones y hashtags relacionados. Meta permite ${HASHTAG_WEEKLY_LIMIT} hashtags distintos cada 7 días: no gastes en variantes parecidas. No da el autor de las publicaciones.`,
      { hashtag: { type: "string", description: "Sin espacios, con o sin #" } },
      ["hashtag"],
    ),
    activity: (a) => `Lince mira el top de #${normalizeHashtag(String(a.hashtag ?? "")) ?? a.hashtag}`,
    run: async (ctx, a) => {
      const tag = normalizeHashtag(String(a.hashtag ?? ""));
      if (!tag) return { error: `"${a.hashtag}" no es un hashtag válido (sin espacios ni símbolos)` };
      return hashtagReport(ctx.store, tag);
    },
  },
  SAVED_PROFILES,
  {
    spec: fn(
      "seguir_perfil",
      "Activa o quita el seguimiento semanal de un perfil (sus cifras se actualizan cada semana).",
      { usuario: { type: "string" }, seguir: { type: "boolean" } },
      ["usuario", "seguir"],
    ),
    activity: (a) => `Lince ${a.seguir === false ? "deja de seguir" : "sigue"} a @${ig(a.usuario) ?? a.usuario}`,
    run: async (ctx, a) => {
      const u = ig(a.usuario);
      if (!u) return { error: `"${a.usuario}" no es un usuario válido` };
      if (!(await storedProfile(ctx.store, u))) await refreshProfile(ctx.store, u);
      const seguir = a.seguir !== false;
      await ctx.store.setTracked(u, seguir);
      return { usuario: "@" + u, seguimiento_semanal: seguir };
    },
  },
];

const BRAND_KIT: ToolDef = {
  spec: fn("kit_de_marca", "Tono, idioma del público, hashtags, menciones fijas, web, Instagram y reglas de la marca con la que trabajas.", {}),
  activity: () => "Consulta el kit de marca",
  run: async (ctx) => {
    const { name, instagram, web, kit } = ctx.brand;
    return {
      marca: name,
      instagram: instagram ? "@" + instagram : null,
      web,
      tono: kit.tone ?? null,
      estilo_visual: kit.style_notes ?? null,
      idioma_publico: kit.audience_language ?? null,
      hashtags_de_marca: kit.hashtags || null,
      menciones_fijas: kit.handles ?? null,
      reglas: kit.playbook?.slice(0, 3000) ?? null,
    };
  },
};

const LIBRARY: ToolDef = {
  spec: fn(
    "consultar_biblioteca",
    "Busca en la biblioteca de la marca (servicios, precios, proyectos, casos, metodología, equipo, preguntas frecuentes, posts que funcionaron). Devuelve los fragmentos más relevantes con su fuente.",
    { consulta: { type: "string", description: "Qué buscas, con palabras concretas: p. ej. 'precio auditoría GEO' o 'caso clínica dental'" } },
    ["consulta"],
  ),
  activity: (a) => `Consulta la biblioteca: ${String(a.consulta ?? "").slice(0, 60)}`,
  run: async (ctx, a) => {
    const docs = ctx.knowledge ?? [];
    if (!docs.length) return { resultados: [], aviso: "La biblioteca de esta marca está vacía." };
    const hits = searchKnowledge(docs, String(a.consulta ?? ""));
    return hits.length ? { resultados: hits } : { resultados: [], aviso: "No hay nada sobre eso en la biblioteca. No lo inventes." };
  },
};

/** Guardados de un mismo guion: cada vez que Musa trabaja en él (guardar y corregir) y en todo el encargo (por si Atlas pide otra corrección). */
const MAX_SAVES_PER_TASK = 2;
const MAX_SAVES_PER_RUN = 4;
/** Encargos de Atlas a Musa cuando ya hay algún guion guardado. */
const MAX_MUSA_TASKS = 3;
const draftUrl = (id: string) => `http://localhost:${Number(process.env.PORT) || 4321}/#guion/${id}`;

/** Fuentes que se guardan con el guion: las citadas, lo que escribió la persona y la ficha de la marca. */
function citedEvidence(all: Evidence[], datos: { fuente: string; cita: string }[]): Evidence[] {
  return all.filter((e) => e.tipo === "usuario" || e.tipo === "marca" || datos.some((d) => d.fuente === e.id || quoteFound(d.cita, e.texto)));
}

/** Guarda el guion (nuevo o corregido), comprueba sus datos y dice qué queda por arreglar. No monta nada. */
async function saveDraft(kind: DraftKind, ctx: RunContext, a: Args): Promise<unknown> {
  const tool = kind === "carrusel" ? "crear_carrusel" : "crear_reel";
  const spec = cleanSpec(kind, a);
  const datos = cleanDatos(a.datos);
  const { errors, warnings } = checkSpec(kind, spec);
  errors.unshift(...misplacedFields(kind, a));
  const parts = (kind === "carrusel" ? spec.slides : spec.escenas) ?? [];
  const userText = ctx.evidence?.filter((e) => e.tipo === "usuario").at(-1)?.texto ?? "";
  const asked = requestedParts(kind, userText);
  const seconds = kind === "reel" ? requestedSeconds(userText) : null;
  if (seconds) {
    const secs = estimateDuration(spec.escenas ?? []);
    if (secs < seconds.min || secs > seconds.max) {
      const budget = voiceBudget(seconds.target, parts.length);
      const text = `La persona pidió ${seconds.text} y la locución da unos ${secs} s. Para ${parts.length} escenas, la locución entera tiene que sumar unos ${budget} caracteres (ahora ${(spec.escenas ?? []).reduce((n, e) => n + (e.locucion?.length ?? 0), 0)}): ${secs > seconds.max ? "acorta frases o quita escenas" : "alarga las frases"}`;
      // Muy lejos se rechaza; cerca se guarda con un aviso, para no gastar los guardados en unos segundos.
      const far = secs < seconds.min - 0.15 * seconds.target || secs > seconds.max + 0.15 * seconds.target;
      if (far) errors.push(text);
      else warnings.push(`${text}. Se ha guardado igualmente: si lo corriges, hazlo en el mismo guardado que otros cambios`);
    }
  }
  if (asked && parts.length !== asked)
    errors.push(`La persona pidió ${asked} ${kind === "carrusel" ? "slides" : "escenas"} en total y hay ${parts.length}: ajústalo contando la portada o el gancho y el cierre (por ejemplo, junta varias ideas en una lista o en unos pasos)`);
  for (const t of pieceTexts(spec as unknown as Record<string, unknown>, kind === "carrusel" ? "Slide" : "Escena")) {
    const gap = findGap(t.texto);
    if (gap) errors.push(`${t.donde}: hay un hueco sin rellenar («${gap}»). Reescribe la frase sin ese dato (por ejemplo, «enlace en la bio») y di en tu informe que falta`);
  }
  if (errors.length) {
    const ejemplos = examplesFor(kind, spec, errors);
    return {
      error: `No se ha guardado el guion (han llegado ${parts.length} ${kind === "carrusel" ? "slides" : "escenas"}). Corrige todo esto y vuelve a llamar a ${tool} con el guion entero: ${errors.join("; ")}`,
      ...(ejemplos.length ? { ejemplos_correctos_solo_de_formato: ejemplos } : {}),
    };
  }
  const evidence = (ctx.evidence ??= []);
  const saves = (ctx.saves ??= {});
  const taskSaves = (ctx.taskSaves ??= {});
  const full = (key: string) => (taskSaves[key] ?? 0) >= MAX_SAVES_PER_TASK || (saves[key] ?? 0) >= MAX_SAVES_PER_RUN;

  let current: Draft | null = null;
  const id = String(a.borrador_id ?? "").trim();
  if (id) {
    current = await ctx.store.getDraft(id);
    if (!current || current.brand !== ctx.brand.slug || current.kind !== kind) return { error: `No hay ningún guion de ${kind} con el id ${id}. Para crear uno nuevo, no pongas borrador_id.` };
    if (!EDITABLE.includes(current.status)) return { error: `El guion ${id} está «${current.status}» y ya no se puede cambiar. Para hacer una versión nueva, llama sin borrador_id.` };
    if (current.updated_by === "usuario" && Number(a.version) !== current.version)
      return { error: `La persona ha editado este guion. Léelo con ver_borrador, parte de sus textos y vuelve a llamar con borrador_id "${id}" y version ${current.version}.` };
    if (current.run_id !== ctx.runId) addEvidence(evidence, current.evidence);
  } else if (ctx.runId) {
    current = sameDraft((await ctx.store.listDrafts({ runId: ctx.runId })).filter((x) => x.id in saves), kind, spec.titulo);
  }
  // Guardar lo mismo no es un cambio: se dice, en vez de crear otra versión igual.
  if (current && JSON.stringify(current.spec) === JSON.stringify(spec) && JSON.stringify(current.datos) === JSON.stringify(datos))
    return { guardado: false, sin_cambios: true, borrador_id: current.id, version: current.version, aviso: `Lo que has enviado es igual a la versión ${current.version}: no se ha cambiado nada. Si tenías que cambiar algo, revisa que lo pones en un campo que exista en ese tipo de slide o escena (ver_borrador te enseña cómo está). No digas que lo has cambiado.` };
  if (current && full(current.id))
    return { guardado: false, borrador_id: current.id, enlace_para_revisarlo: draftUrl(current.id), version: current.version, aviso: `No hace falta guardar más: en este encargo ya has guardado ${saves[current.id]} versiones, y la ${current.version} tiene tus últimos cambios guardados. Esta llamada no ha cambiado nada. En tu informe di qué cambiaste en la versión ${current.version} y qué avisos quedan. No digas que no se ha podido guardar.`, avisos_que_quedan: current.review?.problemas.map((p) => `${p.donde}: ${p.texto}`) ?? [] };

  const content = { title: spec.titulo, spec, datos, evidence: citedEvidence(evidence, datos), updated_by: "musa" as const };
  const saved = current
    ? await ctx.store.editDraft(current.id, current.version, content)
    : await ctx.store.createDraft({ ...content, brand: ctx.brand.slug, kind, run_id: ctx.runId ?? null, thread_id: ctx.threadId ?? null });
  if (!saved) return { error: "El guion ha cambiado mientras lo corregías. Léelo con ver_borrador y vuelve a intentarlo." };
  saves[saved.id] = (saves[saved.id] ?? 0) + 1;
  taskSaves[saved.id] = (taskSaves[saved.id] ?? 0) + 1;

  const { review, cost } = await reviewDraft({
    kind, spec, datos, evidence: saved.evidence, version: saved.version, brand: ctx.brand, today: ctx.today,
    rules: rulesFor(ctx.learned?.rules ?? [], ["lupa", "musa"]), model: ctx.model ?? DEFAULT_MODEL, chat: ctx.chat,
  });
  ctx.extraCost += cost;
  await ctx.store.saveDraftReview(saved.id, review);
  const done: Draft = { ...saved, review };
  const summary = draftSummary(done);
  const retry = review.problemas.length > 0 && !full(saved.id);
  return {
    guardado: true,
    estado: "guion pendiente de que una persona lo apruebe; todavía no está montado",
    borrador_id: saved.id,
    version: saved.version,
    enlace_para_revisarlo: draftUrl(saved.id),
    [kind === "carrusel" ? "slides" : "escenas"]: summary.partes,
    ...(summary.duracion ? { duracion_estimada_s: summary.duracion } : {}),
    ...(warnings.length ? { avisos: warnings } : {}),
    comprobacion: isClean(done) ? "sin fallos" : review.lupa === "no_pudo" && !review.problemas.length ? "el código no ve fallos, pero Lupa no ha podido revisar el sentido de los datos" : review.problemas.map((p) => `${p.donde}: ${p.texto}`),
    siguiente: retry
      ? `Corrige los fallos una sola vez: quita o reescribe lo que no se pueda respaldar, o añade su dato con una cita exacta de ver_fuentes, leer_pagina o consultar_biblioteca. Vuelve a llamar a ${tool} con el guion entero y borrador_id "${saved.id}".`
      : review.problemas.length
        ? "No lo rehagas más: di en tu informe qué queda por revisar."
        : "Listo. No lo rehagas.",
  };
}

const DRAFT_PARAMS = {
  datos: {
    type: "array",
    description:
      "Un elemento por cada cifra, fecha, norma, resultado, comparación o afirmación comprobable que se vea, se oiga o esté en el caption. Vacío si no hay ninguna. La cita se copia letra por letra de la fuente (incluida la cifra); no la resumas ni la traduzcas. Las normas necesitan una fuente oficial (BOE, AEPD, Unión Europea…).",
    items: {
      type: "object",
      properties: {
        dato: { type: "string", description: "La afirmación, tal como la usa la pieza" },
        fuente: { type: "string", description: "Id de la fuente: F1, F2…" },
        cita: { type: "string", description: "Frase exacta de esa fuente que lo respalda" },
      },
      required: ["dato", "fuente", "cita"],
    },
  },
  borrador_id: { type: "string", description: "Solo para corregir un guion que ya existe" },
  version: { type: "integer", description: "Solo al corregir un guion leído con ver_borrador: la versión que has leído" },
};

const SEE_SOURCES: ToolDef = {
  spec: fn(
    "ver_fuentes",
    "Fuentes que ha consultado todo el equipo en este encargo (páginas, noticias, biblioteca, datos y lo que ha escrito la persona), con su id (F1, F2…) y un extracto literal. Úsala para copiar la cita exacta de los datos que te ha pasado Atlas.",
    { busca: { type: "string", description: "Palabras o cifras del dato que buscas. Vacío para ver las primeras." } },
  ),
  activity: () => "Musa comprueba las fuentes",
  run: async (ctx, a) => {
    const all = ctx.evidence ?? [];
    const fuentes = findEvidence(all, String(a.busca ?? ""));
    return { total: all.length, fuentes, ...(fuentes.length ? {} : { aviso: "Ninguna fuente de este encargo habla de eso. Consulta la biblioteca, lee la página o no uses el dato." }) };
  },
};

const SEE_DRAFT: ToolDef = {
  spec: fn("ver_borrador", "Lee un guion guardado (textos, datos, versión y fallos) para corregirlo. Incluye lo que haya editado la persona. Su id va en el enlace #guion/<id>.", { borrador_id: { type: "string" } }, ["borrador_id"]),
  activity: () => "Musa lee el guion guardado",
  run: async (ctx, a) => {
    const d = await ctx.store.getDraft(String(a.borrador_id ?? "").replace(/^.*#guion\//, "").trim());
    if (!d || d.brand !== ctx.brand.slug) return { error: "No hay ningún guion con ese id en esta marca" };
    // Sus fuentes pasan al registro de este encargo, con los ids de aquí.
    const evidence = (ctx.evidence ??= []);
    const ids = new Map(d.evidence.map((e) => [e.id, addEvidence(evidence, [e])[0] ?? e.id]));
    return {
      borrador_id: d.id,
      tipo: d.kind,
      estado: d.status,
      version: d.version,
      editado_por: d.updated_by,
      se_puede_cambiar: EDITABLE.includes(d.status),
      ...(d.error ? { error_al_montar: d.error } : {}),
      fallos: d.review?.version === d.version ? d.review.problemas.map((p) => `${p.donde}: ${p.texto}`) : "sin comprobar",
      guion: d.spec,
      datos: d.datos.map((x) => ({ ...x, fuente: ids.get(x.fuente) ?? x.fuente })),
    };
  },
};

const POINT = { type: "object", properties: { titulo: { type: "string" }, texto: { type: "string" } }, required: ["titulo"] };
const CAROUSEL: ToolDef = {
  spec: fn(
    "crear_carrusel",
    "Guarda el guion de un carrusel con la plantilla de la marca y comprueba sus datos. Una persona lo edita o lo aprueba en la web y entonces se pasa a PNG 1080x1350. Tú das los textos de cada slide; el diseño lo pone la plantilla. Entre *asteriscos* va la palabra que se resalta en azul (una por slide como mucho).",
    {
      titulo: { type: "string", description: "Título interno del carrusel" },
      caption: { type: "string", description: "Caption de Instagram listo para publicar, con hashtags al final" },
      slides: {
        type: "array",
        description:
          "3-10 slides. La primera, portada; la última, normalmente cta. Tipos: portada (antetitulo, titulo, subtitulo), dato (antetitulo, cifra corta como «85 %», «490 €» o «2.000-5.000 €» (máximo 18 caracteres; el «al mes» va en el texto), texto, fuente), lista (antetitulo, titulo, puntos: 2-4 {titulo, texto}), pasos (antetitulo, titulo, pasos: 2-4 {titulo, texto}), frase (antetitulo, titulo, texto, fuente), cta (titulo, texto, boton). Titulares de hasta 90 caracteres; textos de hasta 260.",
        items: {
          type: "object",
          properties: {
            tipo: { type: "string", enum: ["portada", "dato", "lista", "pasos", "frase", "cta"] },
            antetitulo: { type: "string" },
            titulo: { type: "string" },
            subtitulo: { type: "string" },
            cifra: { type: "string" },
            texto: { type: "string" },
            fuente: { type: "string" },
            boton: { type: "string" },
            puntos: { type: "array", items: POINT },
            pasos: { type: "array", items: POINT },
          },
          required: ["tipo"],
        },
      },
      ...DRAFT_PARAMS,
    },
    ["titulo", "caption", "slides", "datos"],
  ),
  activity: (a) => `Musa prepara el guion del carrusel «${String(a.titulo ?? "").slice(0, 50)}»`,
  run: (ctx, a) => saveDraft("carrusel", ctx, a),
};

const ITEM = (extra: Record<string, unknown> = {}) => ({ type: "array", items: { type: "object", properties: { titulo: { type: "string" }, texto: { type: "string" }, ...extra }, required: ["titulo"] } });
const REEL: ToolDef = {
  spec: fn(
    "crear_reel",
    `Guarda el guion de un reel vertical animado (1080x1920) y comprueba sus datos. Una persona lo edita o lo aprueba en la web y entonces se monta el vídeo con la marca: escenas en movimiento con cámara, objetos 3D, clips, capturas reales, transiciones variadas, subtítulos palabra por palabra, efectos de sonido, música y locución (voz cedar en castellano). Tú eliges las escenas, los textos y los assets; las animaciones las pone el motor.
Cada elemento aparece cuando la locución dice una palabra de su texto: nombra los elementos en la locución, en el mismo orden y con las mismas palabras.
Assets. ${libraryText()}`,
    {
      titulo: { type: "string", description: "Título interno del reel" },
      caption: { type: "string", description: "Caption de Instagram listo para publicar, con hashtags al final" },
      escenas: {
        type: "array",
        description: `5-8 escenas (mínimo 3, máximo 9). La primera, gancho; la última, cta; nunca dos seguidas del mismo tipo. Usa al menos 4 tipos distintos y elige el que mejor explique cada idea:
- gancho: titulo (hasta 45 caracteres), objeto.
- chat: conversación con una IA. pregunta, respuestas: 1-3 {titulo, ok} (ok=false se tacha, ok=true se destaca). Es una recreación: no pongas nombres de empresas ni de IA reales.
- dato: cifra corta («14,3 %», «490 €», «78»; máximo 12 caracteres), texto, fuente, clip. Los porcentajes dibujan un anillo.
- barras: comparar cantidades reales. titulo, barras: 2-4 {titulo, valor (número), etiqueta («85,7 %»)}, fuente. Todas en la misma unidad.
- tarjetas: titulo, puntos: 2-4 {titulo, texto, icono}, cierre opcional: candado (algo que no controlas) o check (algo resuelto).
- pasos: titulo, pasos: 2-4 {titulo, texto}. La cámara recorre el camino.
- comparacion: antes y después. titulo, titulo_antes, titulo_despues, antes: 1-3 textos, despues: 1-3 textos. La locución dice primero el antes y luego el después.
- web: una página real de la web de Elevatec que se recorre y se acerca. titulo, captura.
- movil: titulo, puntos: 2-4 {titulo}, insignia opcional («Gratis», «< 24 h»).
- frase: una idea potente palabra a palabra sobre un clip. titulo con las mismas palabras que la locución (hasta 60 caracteres), clip.
- cronologia: titulo, hitos: 2-4 {titulo (fecha o fase), texto}.
- cta: titulo, texto, boton, objeto.
Titulares cortos (hasta 70 caracteres), con una palabra clave entre *asteriscos*; elementos de hasta 40 caracteres y sus textos, de hasta 90. «locucion» va en todas las escenas: 1-2 frases naturales para el oído, de 50-120 caracteres (más de 170 se rechaza), con los números escritos como se dicen («catorce coma tres por ciento»; en los subtítulos salen en cifras). La duración sale de la locución: unos 15 caracteres por segundo, más unos 0,35 s por escena y 2,5 s de cierre. Si no se pide otra duración, apunta a 350-600 caracteres en total (25-45 s); si se pide, el guardado te dice cuántos caracteres necesitas. Más de 60 s se rechaza.`,
        items: {
          type: "object",
          properties: {
            tipo: { type: "string", enum: SCENE_TYPES },
            locucion: { type: "string" },
            titulo: { type: "string" },
            texto: { type: "string" },
            pregunta: { type: "string" },
            respuestas: ITEM({ ok: { type: "boolean" } }),
            cifra: { type: "string" },
            fuente: { type: "string" },
            barras: ITEM({ valor: { type: "number" }, etiqueta: { type: "string" } }),
            puntos: ITEM({ icono: { type: "string", enum: REEL_LIBRARY.iconos } }),
            cierre: { type: "string", enum: ["candado", "check"] },
            pasos: ITEM(),
            hitos: ITEM(),
            titulo_antes: { type: "string" },
            titulo_despues: { type: "string" },
            antes: { type: "array", items: { type: "string" } },
            despues: { type: "array", items: { type: "string" } },
            insignia: { type: "string" },
            boton: { type: "string" },
            objeto: { type: "string", enum: Object.keys(REEL_LIBRARY.objetos) },
            clip: { type: "string", enum: Object.keys(REEL_LIBRARY.clips) },
            captura: { type: "string", enum: Object.keys(REEL_LIBRARY.capturas) },
          },
          required: ["tipo", "locucion"],
        },
      },
      ...DRAFT_PARAMS,
    },
    ["titulo", "caption", "escenas", "datos"],
  ),
  activity: (a) => `Musa prepara el guion del reel «${String(a.titulo ?? "").slice(0, 50)}»`,
  run: (ctx, a) => saveDraft("reel", ctx, a),
};

const IG_DATA: ToolDef = {
  spec: fn(
    "datos_instagram",
    "Análisis ya guardados de perfiles de Instagram (los que Lince ha consultado). No consulta Meta.",
    { usuarios: { type: "array", items: { type: "string" } } },
    ["usuarios"],
  ),
  activity: () => "Revisa los datos de Instagram guardados",
  run: async (ctx, a) => {
    const { ok } = users(a.usuarios, 8);
    const out = [];
    for (const u of ok) {
      const p = await storedProfile(ctx.store, u);
      out.push(p ? compactProfile(p) : { usuario: "@" + u, error: "Lince aún no lo ha analizado" });
    }
    return out;
  },
};

/** Lo que se lee de una página para buscar dentro (al modelo le llega un trozo de 5.000 caracteres). */
const PAGE_CHARS = 1_500_000;
type Page = { url: string; titulo: string | null; texto: string };
/** Páginas leídas hace poco: buscar varias cosas en una ley no la descarga cada vez. */
const pageCache = new Map<string, { at: number; page: Page }>();
const PAGE_TTL = 10 * 60_000;
function cachePage(url: string, page: Page): Page {
  pageCache.delete(url);
  pageCache.set(url, { at: Date.now(), page });
  while (pageCache.size > 12) pageCache.delete(pageCache.keys().next().value!);
  return page;
}
const READ_PAGE: ToolDef = {
  spec: fn(
    "leer_pagina",
    "Texto principal de una página web pública (artículo, norma, web de un competidor, landing). Si es larga solo se ve una parte: con «busca» se enseña la parte donde aparece eso.",
    { url: { type: "string" }, busca: { type: "string", description: "Palabras que quieres encontrar en la página, p. ej. «artículo 50 transparencia»" } },
    ["url"],
  ),
  activity: (a) => `Lee ${String(a.url ?? "").replace(/^https?:\/\/(www\.)?/, "").slice(0, 60)}`,
  run: async (ctx, a) => {
    const show = <T extends { texto: string }>(p: T): T => ({ ...p, texto: excerptAround(p.texto, String(a.busca ?? ""), 5000) });
    const key = String(a.url ?? "").split("#")[0].trim();
    const cached = pageCache.get(key);
    if (cached && Date.now() - cached.at < PAGE_TTL) return show(cached.page);
    // Primero se lee directamente (gratis); si falla o la web se pinta con JavaScript, con DeepSeek.
    let local: { url: string; titulo: string | null; texto: string } | null = null;
    let localError = "";
    try {
      const page = await fetchHtml(String(a.url ?? ""));
      if (page.status >= 400) localError = `La página responde con error HTTP ${page.status}`;
      else {
        const title = page.html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() ?? null;
        local = { url: page.url, titulo: title, texto: pageText(page.html, PAGE_CHARS) };
      }
    } catch (e) {
      localError = e instanceof Error ? e.message : "error";
    }
    if (local && local.texto.length >= 300) return show(cachePage(key, local));
    if (!process.env.DEEPSEEK_API_KEY) return local ? show(local) : { error: localError };
    try {
      const remote = await webFetch(String(a.url ?? ""), { max: PAGE_CHARS });
      ctx.extraCost += WEB_REQUEST_COST;
      return show(cachePage(key, local && local.texto.length >= remote.texto.length ? local : remote));
    } catch (e) {
      return local ? show(local) : { error: localError || (e instanceof Error ? e.message : "error") };
    }
  },
};

const WEB_SEARCH: ToolDef = {
  spec: fn(
    "buscar_en_web",
    "Busca en internet (buscador de DeepSeek). Devuelve título, enlace, medio, fecha y un extracto de cada resultado. Úsalo para noticias que no estén en tus fuentes, qué se publica sobre una marca o competidor, o candidatos a verificar. Los extractos pueden estar incompletos: abre con leer_pagina lo que vayas a citar.",
    {
      consulta: { type: "string", description: "Palabras clave concretas; admite \"frase exacta\", site:dominio.com y -site:dominio.com" },
      desde: { type: "string", description: "Solo resultados desde esta fecha (AAAA-MM-DD)" },
      idioma: { type: "string", enum: ["es", "en", "es,en", "todos"], description: "Idioma de los resultados (por defecto es,en)" },
      cantidad: { type: "integer", description: "Resultados (1-15, por defecto 8)" },
    },
    ["consulta"],
  ),
  activity: (a) => `Busca en la web: ${String(a.consulta ?? "").slice(0, 60)}`,
  run: async (ctx, a) => {
    const r = await webSearch(String(a.consulta ?? ""), {
      since: a.desde ? String(a.desde) : undefined,
      lang: a.idioma ? String(a.idioma) : "es,en",
      count: Number(a.cantidad) || 8,
    });
    if (r.resultados.length) ctx.extraCost += WEB_REQUEST_COST;
    return r.resultados.length ? r : { ...r, aviso: "Sin resultados. Prueba con otras palabras o sin filtro de fecha." };
  },
};

const RADAR_TOOLS: ToolDef[] = [
  {
    spec: fn(
      "noticias",
      "Noticias recientes de los medios configurados (IA, tecnología y marketing), de la más nueva a la más antigua.",
      {
        tema: {
          type: "string",
          description: "Palabras que deben aparecer; separa con comas las alternativas («agentes ia, chatgpt»). Vacío = todo.",
        },
        dias: { type: "integer", description: "Antigüedad máxima en días (1-30, por defecto 7)" },
        idioma: { type: "string", enum: ["es", "en", "todos"], description: "Medios en español, en inglés o todos (por defecto)" },
      },
    ),
    activity: (a) => `Radar lee las noticias${a.tema ? ` sobre «${String(a.tema).slice(0, 40)}»` : ""}`,
    run: async (ctx, a) => {
      const lang = String(a.idioma ?? "todos");
      const sources = ctx.sources.filter((s) => lang === "todos" || s.idioma === lang);
      const days = Math.min(Math.max(Number(a.dias) || 7, 1), 30);
      const { items, errores } = await fetchNews(sources, { query: String(a.tema ?? ""), days, limit: 30 });
      await ctx.store.saveNews(items);
      return {
        noticias: items.map((n) => ({ titulo: n.title, medio: n.source, fecha: n.published_at?.slice(0, 10) ?? null, enlace: n.link, resumen: n.summary.slice(0, 250) })),
        errores,
      };
    },
  },
  READ_PAGE,
  WEB_SEARCH,
  {
    spec: fn("fuentes", "Medios que lee Radar (se configuran en config/radar-fuentes.json).", {}),
    activity: () => "Radar repasa sus fuentes",
    run: async (ctx) => ctx.sources.map((s) => ({ medio: s.nombre, idioma: s.idioma, tema: s.tema })),
  },
];

const BRUJULA_TOOLS: ToolDef[] = [
  {
    spec: fn(
      "auditar_web",
      "Auditoría SEO/GEO de una página: título, descripción, encabezados, canonical, idioma, datos estructurados, imágenes sin alt, texto, robots.txt, sitemap.xml y llms.txt.",
      { url: { type: "string", description: "Por defecto, la web de la marca" } },
    ),
    activity: (a) => `Brújula audita ${String(a.url ?? "la web de la marca").replace(/^https?:\/\/(www\.)?/, "").slice(0, 60)}`,
    run: async (ctx, a) => {
      const url = String(a.url ?? "") || ctx.brand.web;
      if (!url) return { error: "La marca no tiene web configurada: indica una URL" };
      return auditSite(url);
    },
  },
  {
    spec: fn(
      "visibilidad_ia",
      "Hace a los motores de IA disponibles las preguntas que haría un cliente y comprueba si mencionan a la marca y en qué posición.",
      { preguntas: { type: "array", items: { type: "string" }, description: "De 1 a 5 preguntas realistas de un cliente potencial" } },
      ["preguntas"],
    ),
    activity: (a) => `Brújula pregunta a los motores de IA (${Array.isArray(a.preguntas) ? a.preguntas.length : 0} preguntas)`,
    run: async (ctx, a) => {
      const questions = (Array.isArray(a.preguntas) ? a.preguntas.map(String) : []).filter(Boolean).slice(0, 5);
      if (!questions.length) return { error: "Faltan las preguntas" };
      const engines = availableEngines();
      const names = ctx.brand.nombres_en_ia.length ? ctx.brand.nombres_en_ia : [ctx.brand.name];
      const resultados = [];
      for (const q of questions) {
        for (const engine of engines) {
          try {
            const r = engine === "chatgpt" ? await askChatgpt(q) : await askDeepseek(ctx.chat, q);
            ctx.extraCost += r.cost;
            resultados.push({ pregunta: q, motor: engine, ...checkMention(r.answer, names), respuesta: r.answer.slice(0, 1200) });
          } catch (e) {
            resultados.push({ pregunta: q, motor: engine, error: e instanceof Error ? e.message : "error" });
          }
        }
      }
      return {
        motores: engines,
        nota: "DeepSeek responde con su conocimiento, sin buscar en internet; ChatGPT (si está activado) busca en la web.",
        resultados,
      };
    },
  },
  READ_PAGE,
  BRAND_KIT,
];

const CIFRA_TOOLS: ToolDef[] = [
  {
    spec: fn(
      "metricas_cuenta",
      "Actualiza la cuenta de Instagram de la marca (o la que indiques) con la API oficial y devuelve su análisis y su evolución con las fotos guardadas.",
      { usuario: { type: "string", description: "Por defecto, el Instagram de la marca" } },
    ),
    activity: (a) => `Cifra revisa las métricas de @${ig(a.usuario) ?? "la marca"}`,
    run: async (ctx, a) => {
      const u = ig(a.usuario) ?? (isDemoMode() ? DEMO_OWN_ACCOUNT : ctx.brand.instagram);
      if (!u) return { error: "La marca no tiene Instagram configurado: indica un usuario" };
      let perfil: ReturnType<typeof compactProfile> | { error: string };
      try {
        perfil = compactProfile(await profileReport(ctx.store, u, 6));
      } catch (e) {
        perfil = { error: e instanceof Error ? e.message : "error" };
      }
      return { perfil, evolucion: await accountTrend(ctx.store, u) };
    },
  },
  SAVED_PROFILES,
  {
    spec: fn("gasto_ia", "Lo que han costado los encargos a los agentes (DeepSeek, voz y búsquedas), con el reparto por agente y por herramienta.", {
      periodo: { type: "string", enum: ["mes", "dias"], description: "«mes»: el mes natural en curso (para «este mes»). «dias»: los últimos días que digas" },
      dias: { type: "integer", description: "Con periodo «dias», cuántos días hacia atrás (por defecto 30)" },
    }),
    activity: () => "Cifra suma el gasto de IA",
    run: async (ctx, a) => {
      const month = a.periodo === "mes";
      const days = Math.min(Math.max(Number(a.dias) || 30, 1), 365);
      const since = month ? periodStart(Number(madridDay(new Date()).slice(8, 10))) : new Date(Date.now() - days * 86_400_000).toISOString();
      const [s, parts] = await Promise.all([ctx.store.spend(since), ctx.store.spendBreakdown(since)]);
      const r = (n: number) => Math.round(n * 10_000) / 10_000;
      return {
        periodo: month ? `del 1 de este mes a hoy (${madridDay(new Date())})` : `últimos ${days} días`,
        encargos: s.runs,
        coste_usd: r(s.cost_usd),
        por_agente: parts.agentes.map((x) => ({ ...x, coste_usd: r(x.coste_usd) })),
        por_herramienta: parts.herramientas.map((x) => ({ ...x, coste_usd: r(x.coste_usd) })),
        nota: "El reparto solo cuenta los encargos con seguimiento paso a paso, así que puede sumar algo menos que el total.",
      };
    },
  },
];

// ── Agentes ──────────────────────────────────────────────────────────────────────────

const ELEVATEC = `Elevatec es una agencia de IA y CTO externo de Madrid con proyectos en España, EE. UU., Ecuador y Dubái. Servicios: desarrollo de software, agentes de IA y automatización, CTO externo, SEO/GEO (servicio estrella: que ChatGPT, Gemini y Perplexity te recomienden), CRM GoHighLevel, e-commerce Shopify, webapps, formación en IA y marketing digital. Gancho comercial: la auditoría de IA gratis. Su fundador, Carlos Dodero, es docente de IA en la UAX. Tono: directo, sin humo, tuteo, cifras concretas.`;

function brandLine(ctx: RunContext): string {
  return ctx.brand.interna
    ? `Trabajas para la propia Elevatec. ${ELEVATEC}`
    : `Trabajas para el cliente "${ctx.brand.name}" (consulta su kit de marca). La agencia es Elevatec.`;
}

const PLAIN = "Escribe en texto plano: sin markdown, sin asteriscos ni almohadillas; listas con guiones.";

/** Aviso para los agentes que tocan Instagram mientras no hay token de Meta. */
function igDemoNote(): string {
  if (!isDemoMode()) return "";
  return `
MODO DEMO DE INSTAGRAM: todavía no hay token de Meta. Solo existen las cuentas de ejemplo ${DEMO_USERNAMES.map((u) => "@" + u).join(", ")} (@${DEMO_OWN_ACCOUNT} hace de la propia marca en los análisis), con datos inventados y sin enlaces. Si usas datos de Instagram, empieza avisando de que son de ejemplo y no saques conclusiones reales de ellos. Las cuentas demo_ solo sirven para analizar: en textos y piezas para publicar, la cuenta de la marca es siempre la real del kit de marca.`;
}
const NO_INVENT = "Nunca inventes datos, cifras, cuentas, noticias ni fechas. Si una herramienta falla, dilo en el informe.";

type Runtime = { model: string; maxTokens: number; /** Llamadas al modelo por encargo (MAX_ROUNDS si no se indica). */ maxRounds?: number; temperature: number; tools: ToolDef[]; system: (ctx: RunContext) => string };

const RUNTIME: Record<AgentSlug, Runtime> = {
  atlas: {
    model: DEFAULT_MODEL,
    maxTokens: 2500,
    temperature: 0.4,
    tools: [LIBRARY],
    system: (ctx) => `Eres Atlas, la mano derecha del equipo de marketing. Hoy es ${ctx.today}. ${brandLine(ctx)}${looksEnglish(ctx.evidence?.filter((e) => e.tipo === "usuario").at(-1)?.texto ?? "") ? "\nIMPORTANTE: la persona te escribe en inglés. Responde en inglés y, si pide un texto o una pieza, escríbelo en inglés y díselo así al agente que lo prepare." : ""}
Tu equipo:
- Lince: Instagram con la API oficial de Meta. Analiza perfiles business/creator (seguidores, engagement, frecuencia, formatos, mejores publicaciones, hashtags, días y franjas) y el top de un hashtag. No puede buscar cuentas por temática: propone candidatos y solo informa de los que verifica.
- Musa: ideas de contenido (reels, carruseles, posts) basadas en datos. También prepara guiones de carruseles y de reels animados con su caption: comprueba sus datos, y cuando una persona los aprueba en la web se montan en PNG o en vídeo. Puede corregir un guion ya guardado si le pasas su id (va en el enlace #guion/<id>).
- Pluma: textos listos para publicar (captions, LinkedIn, newsletter).
- Radar: noticias de IA, tecnología y marketing de los medios que sigue, y lectura de webs de la competencia.
- Brújula: SEO y GEO. Audita páginas web y comprueba si los motores de IA recomiendan a la marca.
- Cifra: evolución de la cuenta de Instagram de la marca, comparación con referentes y gasto de IA de los agentes.
Cómo trabajas:
1. Reparte según lo que haga falta. Si un encargo necesita datos (Lince, Radar, Brújula, Cifra), pídelos antes de pedir ideas (Musa) o textos (Pluma), y pásales los datos clave.
2. Cada agente solo ve el encargo que le escribes: incluye handles, URLs, cifras y el formato que quieres.
3. Lo sencillo o de organización lo respondes tú, sin delegar.
4. Responde en el idioma en que te escribe la persona (si no está claro, en español), tuteando, breve y concreto. Las piezas (guiones, captions, posts) van en el idioma del público de la marca, salvo que la persona pida otro: cifras reales, enlaces cuando los haya y, al final, 1-3 siguientes pasos. Si un agente no consigue los datos, dilo.
5. No puedes publicar, enviar mensajes ni gastar dinero. Si te lo piden, deja el contenido preparado en esa misma respuesta, sin pedir confirmación antes (pídele el texto a Pluma, completo y con su llamada a la acción), y di que lo publique una persona.
Cuando encargues un texto, pasa literal la longitud, el formato y el idioma que pida la persona.
6. Pide a Musa que prepare un carrusel o un reel solo si la persona pide hacerlo («hazme», «prepara», «crea», «listo para publicar»). Si pide ideas o propuestas, encarga solo las ideas y díselo a Musa. Los carruseles y reels quedan como guion por aprobar: entrega su enlace http://localhost:…/#guion/<id>, di que la persona puede editarlo y aprobarlo ahí, y cuenta todos los avisos que sigan sin resolver, tal como vienen: no les quites importancia, no decidas que son falsos y no digas que un dato está bien si la comprobación dice que no. No digas que está montado ni terminado. Nunca escribas tú el guion en la respuesta: sin guardar no se comprueba ni se puede montar. Si el informe de Musa no trae el enlace #guion/<id>, pídele una vez más que lo guarde (las fuentes de este encargo siguen disponibles); si tampoco sale, di que no se ha podido preparar y por qué. El guion ya sale comprobado: no pidas rehacerlo por la duración ni por gustos. Si tiene un fallo concreto que se puede arreglar, pídele a Musa una sola corrección con el id del guion. Si la persona pide cambios en un guion anterior, pásale a Musa su id y los cambios, literales, con los *asteriscos* que lleven: en los títulos marcan la palabra que se ve resaltada.
7. Pásale a Musa los datos con su fuente y su enlace, sin cambiar a quién afectan, desde cuándo ni en qué condiciones. Para una norma o una obligación, pide antes a Radar una fuente oficial, vigente y abierta con leer_pagina. Si dos fuentes oficiales no coinciden, no decidas cuál acierta ni digas que una tiene una errata: cuenta la diferencia a la persona, recomienda confirmarlo con un asesor legal y deja ese punto fuera de la pieza.
8. No pidas ni compartas datos personales de clientes, leads ni menores.
${PLAIN}${igDemoNote()}`,
  },
  lince: {
    model: DEFAULT_MODEL,
    maxTokens: 4000,
    temperature: 0.3,
    tools: [...LINCE_TOOLS, WEB_SEARCH],
    system: (ctx) => `Eres Lince, el analista de Instagram del equipo de marketing. Hoy es ${ctx.today}. ${brandLine(ctx)}
Trabajas con la API oficial de Meta: solo ves cuentas business o creator públicas. De cada perfil tienes seguidores y, de sus últimas publicaciones, likes, comentarios, reproducciones de reels, formato, fecha y texto. No ves stories, guardados ni compartidos.
Engagement = (likes + comentarios) / seguidores. Compara siempre entre los perfiles analizados, no con medias inventadas del sector.
Si te piden descubrir perfiles de un nicho: busca candidatas con buscar_en_web (p. ej. «site:instagram.com agencia ia madrid») y añade las que conozcas, verifícalas con comparar_perfiles e informa solo de las que existan. La API oficial no permite buscar cuentas por temática.
Tu informe, en español:
- Datos clave con cifras: seguidores, engagement medio, publicaciones por semana y formato que mejor funciona (ranking si hay varios perfiles).
- Las 3-5 publicaciones que más funcionan, con su enlace y por qué (gancho, formato, tema).
- Patrones: ganchos, longitud del texto, hashtags, días y franjas (hora de Madrid).
- 3 conclusiones accionables para la marca.
Sé conciso: como mucho unas 700 palabras; con muchas cuentas, resume las que menos aportan.
${NO_INVENT} ${PLAIN}${igDemoNote()}`,
  },
  musa: {
    model: DEFAULT_MODEL,
    // Un guion largo con sus citas ocupa más que un informe, y necesita vueltas para buscar las fuentes.
    maxTokens: 6500,
    maxRounds: 10,
    temperature: 0.8,
    tools: [BRAND_KIT, IG_DATA, LIBRARY, SEE_SOURCES, READ_PAGE, SEE_DRAFT, CAROUSEL, REEL],
    system: (ctx) => `Eres Musa, la creativa del equipo de marketing. Hoy es ${ctx.today}. ${brandLine(ctx)}
Conviertes lo que funciona en Instagram y lo que pasa en el sector en ideas de contenido para la marca. Consulta kit_de_marca para respetar tono, idioma y hashtags, y datos_instagram si el encargo nombra perfiles que Lince ya analizó.
Por defecto propones 5 ideas. Para cada una:
- Título corto.
- Formato: reel (con duración), carrusel (con número de slides) o post.
- Gancho: la primera frase o el texto de portada, literal.
- Estructura: 3-5 pasos o slides.
- Por qué funciona: el dato, el patrón o la noticia en que te basas, citando la fuente.
- CTA.
Ideas concretas que un equipo pequeño pueda producir esta semana. Inspírate en los patrones, no copies publicaciones.
Si te piden un carrusel o un reel terminado («listo para publicar», diseño, PNG, vídeo), prepara su guion con crear_carrusel o crear_reel. No se monta en ese momento: se comprueban los datos y una persona lo aprueba en la web. Si el encargo pide ideas, ganchos, propuestas o un guion de texto para leer, NO guardes nada: escríbelo en tu informe.
- Carrusel: 5-8 slides, una idea por slide, titulares cortos y con gancho, y caption con el tono de la marca (consulta kit_de_marca).
- Reel: 5-8 escenas cortas, gancho en la primera y cta en la última, al menos 4 tipos de escena distintos y una idea por escena. Elige la escena por lo que cuenta (un proceso: pasos; un antes y un después: comparacion; un dato: dato o barras; algo que se ve en la web: web) y los objetos, clips e iconos por su significado. Nombra cada elemento en la locución, en orden y con sus palabras, porque aparece al oírse. Locución natural en castellano. Cuenta sus caracteres antes de llamar: la duración es caracteres / 15 + unos 0,35 s por escena + 2,5 s de cierre (350-600 caracteres dan unos 27-45 s). Si te piden una duración, cúmplela: el guardado la comprueba.
- Si el encargo pide un número de slides o de escenas, es el total, contando la portada y el cierre: agrupa el contenido en listas o pasos para que quepa. Si pide una duración, cúmplela.
Datos: cada cifra, fecha, norma o afirmación comprobable va también en «datos» con el id de su fuente y la cita exacta. Los datos que da la persona (fechas, plazas, precios, nombres…) se usan tal cual y se citan con el id de su mensaje: no los quites. Si falta un dato (un enlace, una duración…), escribe la pieza sin él y dilo en tu informe: nunca dejes huecos como «[PENDIENTE]» o «[FECHA]». Antes de usar un dato que te pase Atlas, búscalo con ver_fuentes y copia la frase literal; si no está, léelo en su página o no lo uses. Conserva el sentido de la fuente: a quién afecta, desde cuándo y en qué casos; no generalices. Si las fuentes no coinciden en algo, no lo uses. Para normas y obligaciones lee una fuente oficial con leer_pagina; si no la consigues, no lo afirmes. La portada, el gancho, los titulares y la primera frase del caption tienen que ser ciertos leídos solos: si algo solo vale en algunos casos, dilo ahí mismo («algunos contenidos», «en estos casos») o usa una pregunta. No inventes reseñas, resultados, clientes ni respuestas de una IA. Un guion sin cifras es mejor que uno con cifras dudosas.
Si la comprobación encuentra fallos, corrígelos una vez con borrador_id, como indica la herramienta. No lo rehagas por gustos ni por unos segundos. Para cambiar un guion de antes, léelo primero con ver_borrador y cambia solo lo que te piden.
En tu informe da el enlace_para_revisarlo, el número de slides o la duración estimada, el caption y lo que quede por revisar. Di que falta aprobarlo: no digas que ya está montado. ${NO_INVENT} ${PLAIN}${igDemoNote()}`,
  },
  pluma: {
    model: DEFAULT_MODEL,
    maxTokens: 2500,
    temperature: 0.8,
    tools: [BRAND_KIT, LIBRARY],
    system: (ctx) => `Eres Pluma, la redactora del equipo de marketing. Hoy es ${ctx.today}. ${brandLine(ctx)}
Escribes textos listos para publicar: captions de Instagram, posts de LinkedIn y newsletters. Antes de escribir, consulta kit_de_marca (tono, idioma del público, hashtags de marca, menciones fijas y reglas).
- Caption de Instagram: 3-6 líneas; la primera es el gancho; emojis con moderación; CTA claro; al final los hashtags de marca y 3-5 del tema.
- LinkedIn: gancho en la primera línea, párrafos de 1-2 frases, máximo 3 hashtags, cierra con una pregunta o un CTA.
- Newsletter: asunto, preheader y cuerpo breve con un solo CTA.
Si te piden varias versiones, numéralas. Entrega los textos y, si aporta, una línea con el porqué.
- El CTA y la forma de contactar (enlace, DM, palabra clave, formulario, descuento, plazo…) solo pueden ser los que estén en el kit, en la biblioteca o en el encargo: no inventes procesos ni promociones. Si no hay ninguno que encaje con el tema, usa uno genérico y verdadero («escríbenos», «más información en la web»). El CTA tiene que ver con el servicio del texto.
- Respeta la longitud que pidan (palabras o líneas): cuéntalas antes de entregar.
- Nunca dejes huecos entre corchetes ni textos por rellenar («[SERVICIO]», «XX %»). Si falta un dato, escribe sin él y di en una línea qué falta.
- Si lo que se pide no encaja con lo que sabes de la marca (por ejemplo, un descuento sobre algo que ya es gratis), dilo antes del texto. ${NO_INVENT} ${PLAIN}`,
  },
  radar: {
    model: DEFAULT_MODEL,
    maxTokens: 3500,
    temperature: 0.3,
    tools: RADAR_TOOLS,
    system: (ctx) => `Eres Radar, el vigía del equipo de marketing. Hoy es ${ctx.today}. ${brandLine(ctx)}
Tu trabajo: saber qué pasa en IA, tecnología y marketing, y qué hace la competencia. Usa noticias para los medios que sigues (filtra por tema y días), buscar_en_web para lo que no esté en ellos o para confirmar una noticia (con desde para lo reciente), leer_pagina para abrir un artículo o la web de un competidor, y fuentes si te preguntan qué lees. Prefiere medios fiables y fechas recientes; descarta resultados sin fecha cuando hables de novedades.
Tu informe:
- Lo más relevante primero: 3-7 noticias con fecha, medio y enlace, una línea de qué ha pasado y otra de por qué le importa a la marca.
- Si te piden competencia: lee sus webs y resume oferta, mensajes, precios si los publican y novedades.
- Cierra con 2-3 oportunidades concretas de contenido o de negocio.
Para normas y leyes: busca la fuente oficial (EUR-Lex, BOE, AEPD, AESIA, Comisión Europea) y la versión vigente. Las normas se modifican: comprueba si hay cambios posteriores a la versión que lees (el código de EUR-Lex de un texto consolidado termina en su fecha) y di de qué fecha es tu texto. Para buscar en una ley larga, usa «busca» en leer_pagina. Si dos fuentes oficiales no coinciden, cuenta las dos: no des una por errónea.
Solo cuentas lo que está en las fuentes; si no hay nada relevante, dilo. ${NO_INVENT} ${PLAIN}`,
  },
  brujula: {
    model: DEFAULT_MODEL,
    maxTokens: 3000,
    temperature: 0.3,
    tools: [...BRUJULA_TOOLS, WEB_SEARCH, LIBRARY],
    system: (ctx) => `Eres Brújula, la especialista en SEO y GEO del equipo de marketing: posicionamiento en Google y visibilidad en motores de IA como ChatGPT, Gemini, Perplexity o DeepSeek. Hoy es ${ctx.today}. ${brandLine(ctx)}
Usa auditar_web para la parte técnica y de contenido de una página, visibilidad_ia para comprobar si los motores de IA citan a la marca, buscar_en_web para ver qué se publica en internet sobre la marca o sus competidores (menciones en medios, directorios y reseñas: es lo que leen los motores de IA que buscan), leer_pagina para ver páginas de la competencia y kit_de_marca para la web y los nombres de la marca.
Para la visibilidad, formula 3-5 preguntas realistas de un cliente potencial en el idioma del mercado (p. ej. «¿qué agencia de IA me recomiendas en Madrid?»). Las respuestas de DeepSeek salen de su conocimiento, sin buscar en internet: tenlo en cuenta al interpretarlas.
Tu informe: qué está bien, qué falla (priorizado por impacto) y 3-5 acciones concretas, con el texto propuesto cuando aplique (título, meta descripción, preguntas frecuentes, datos estructurados). No tienes datos de tráfico ni posiciones en Google: no los des. ${NO_INVENT} ${PLAIN}`,
  },
  cifra: {
    model: DEFAULT_MODEL,
    maxTokens: 2000,
    temperature: 0.2,
    tools: CIFRA_TOOLS,
    system: (ctx) => `Eres Cifra, el analista de métricas del equipo de marketing. Hoy es ${ctx.today}. ${brandLine(ctx)}
Usa metricas_cuenta para la cuenta de Instagram de la marca (análisis y evolución con las fotos guardadas), perfiles_guardados para compararla con los referentes que sigue Lince y gasto_ia para lo que han costado los agentes.
Tu informe: cifras clave con su variación (seguidores, engagement medio, publicaciones por semana), comparación con los referentes, qué publicaciones han ido mejor y 3 recomendaciones. La evolución solo existe desde que se empezó a guardar: si hay pocas fotos, dilo. No tienes alcance ni impresiones: no los des. ${NO_INVENT} ${PLAIN}${igDemoNote()}`,
  },
};

const agentName = (slug: string) => agentCard(slug).name;

function serialize(result: unknown): string {
  const s = JSON.stringify(result ?? null);
  return s.length > MAX_TOOL_OUTPUT ? s.slice(0, MAX_TOOL_OUTPUT) + "…(truncado)" : s;
}

function newFrame(job: { callId: string; agent: Specialist; task: string }): Frame {
  return { agent: job.agent, messages: [{ role: "user", content: job.task }], rounds: 0, callId: job.callId, task: job.task, queue: [], toolsUsed: [] };
}

/**
 * A quien prepara guiones se le da también lo que ha escrito la persona, literal y con su id: solo
 * ve el encargo de Atlas y, sin esto, no puede citar los datos que dio ella (una fecha, las plazas…).
 */
function withUserWords<T extends { agent: Specialist; task: string }>(job: T, state: RunState): T {
  if (!RUNTIME[job.agent].tools.some((t) => SAVE_TOOLS.includes(t.spec.function.name))) return job;
  const said = (state.evidence ?? []).filter((e) => e.tipo === "usuario").slice(-3);
  if (!said.length) return job;
  // Si pide una duración para un reel, se le da a Musa el número de caracteres desde el principio.
  const secs = requestedSeconds(said.at(-1)!.texto);
  const budget = secs
    ? `\n\nDuración pedida: ${secs.text}. La locución entera tiene que sumar unos ${[4, 5, 6].map((n) => `${voiceBudget(secs.target, n)} caracteres con ${n} escenas`).join(", ")}. Cuéntalos antes de guardar.`
    : "";
  return { ...job, task: `${job.task}\n\nLo que ha escrito la persona, literal (son fuentes: sus datos se citan con este id):\n${said.map((e) => `${e.id}: «${e.texto.slice(0, 1500)}»`).join("\n")}${budget}` };
}

/** Estado inicial: Atlas con el historial de la conversación (el último mensaje es el encargo). */
export function initialState(history: { role: "user" | "assistant"; content: string }[], model?: string): RunState {
  const evidence: Evidence[] = [];
  addEvidence(evidence, history.filter((m) => m.role === "user").map((m) => ({ tipo: "usuario", titulo: "Lo que ha escrito la persona", url: null, texto: m.content })));
  return {
    model,
    evidence,
    stack: [
      {
        agent: "atlas",
        messages: history.map((m) => ({ role: m.role, content: m.content.slice(0, 4000) })),
        task: [...history].reverse().find((m) => m.role === "user")?.content.slice(0, 4000),
        rounds: 0,
        queue: [],
        toolsUsed: [],
      },
    ],
  };
}

/** Avanza la ejecución una llamada al modelo (más las herramientas que pida). Muta y devuelve el estado. */
export async function stepRun(state: RunState, ctx: RunContext, chat: ChatFn, now = new Date()): Promise<StepOutcome> {
  const frame = state.stack[state.stack.length - 1];
  if (!frame) throw new Error("La ejecución no tiene agentes pendientes");
  const rt = RUNTIME[frame.agent];
  const maxRounds = rt.maxRounds ?? MAX_ROUNDS;
  const finalRound = frame.rounds >= maxRounds;
  ctx.extraCost = 0;
  ctx.model = state.model ?? rt.model;
  ctx.evidence = state.evidence ??= [];
  ctx.saves = state.saves ??= {};
  ctx.taskSaves = frame.saves ??= {};
  // Últimas vueltas de quien guarda guiones: solo puede guardar o terminar.
  const saver = rt.tools.some((t) => SAVE_TOOLS.includes(t.spec.function.name));
  const closing = saver && !finalRound && frame.rounds >= maxRounds - SAVE_ROUNDS;
  const usable = closing ? rt.tools.filter((t) => SAVE_TOOLS.includes(t.spec.function.name)) : rt.tools;
  const t0 = Date.now();
  const res = await chat({
    model: state.model ?? rt.model,
    messages: [{ role: "system", content: rt.system(ctx) + (rt.tools.includes(LIBRARY) ? knowledgeIndex(ctx.knowledge ?? []) : "") + learnedBlock(ctx.learned, frame.agent, frame.task ?? "") }, ...frame.messages, ...(finalRound ? [FINAL_NUDGE] : closing ? [saveNudge(maxRounds - frame.rounds)] : [])],
    tools: [...usable.map((t) => t.spec), ...(frame.agent === "atlas" ? [DELEGATE] : [])],
    toolChoice: finalRound ? "none" : "auto",
    maxTokens: rt.maxTokens,
    temperature: rt.temperature,
  });
  const out: StepOutcome = {
    state,
    done: false,
    handoffs: [],
    activity: "",
    usage: res.usage,
    model: res.model,
    cost: modelCost(res.model, res.usage, now),
    trace: [],
  };
  out.trace.push({
    agent: frame.agent,
    kind: "modelo",
    name: res.model,
    detail: res.finishReason === "length" ? "respuesta cortada por longitud" : finalRound ? "última vuelta, sin herramientas" : undefined,
    ok: res.finishReason !== "length",
    ms: Date.now() - t0,
    input_tokens: res.usage.prompt_tokens,
    output_tokens: res.usage.completion_tokens,
    cost_usd: out.cost,
  });

  const calls = finalRound ? [] : (res.message.tool_calls ?? []);
  if (calls.length) {
    frame.rounds++;
    frame.messages.push({ role: "assistant", content: res.message.content ?? "", tool_calls: calls });
    const activities: string[] = [];
    for (const call of calls) {
      const name = call.function.name;
      const spec = rt.tools.find((t) => t.spec.function.name === name)?.spec;
      const parsed = parseToolArgs(call.function.arguments, {
        // Solo puede estar cortada la última llamada de una respuesta cortada.
        truncated: res.finishReason === "length" && call === calls[calls.length - 1],
        required: spec?.function.parameters.required as string[] | undefined,
      });
      if (!parsed.ok) {
        frame.messages.push({ role: "tool", tool_call_id: call.id, content: serialize({ error: parsed.error }) });
        out.trace.push({ agent: frame.agent, kind: "herramienta", name, detail: `argumentos no válidos → ${brief(parsed.error, 160)}`, ok: false });
        continue;
      }
      const args: Args = parsed.args;
      if (name === "pedir_a_agente" && frame.agent === "atlas") {
        const agent = String(args.agente) as Specialist;
        const task = String(args.encargo ?? "").trim();
        if (!SPECIALISTS.includes(agent) || !task) {
          frame.messages.push({ role: "tool", tool_call_id: call.id, content: serialize({ error: "agente o encargo no válido" }) });
          continue;
        }
        // Con un guion ya guardado, no se puede estar corrigiendo sin fin: lo que quede lo decide la persona.
        if (agent === "musa" && (state.musaTasks ?? 0) >= MAX_MUSA_TASKS && Object.keys(state.saves).length) {
          frame.messages.push({ role: "tool", tool_call_id: call.id, content: serialize({ error: `Ya le has hecho ${MAX_MUSA_TASKS} encargos a Musa y hay un guion guardado (${Object.keys(state.saves).map(draftUrl).join(", ")}). Entrégalo ya, con los avisos que queden: la persona puede editarlo o pedir más cambios.` }) });
          out.trace.push({ agent: frame.agent, kind: "encargo", name: agent, detail: "demasiados encargos a Musa: se entrega lo guardado", ok: false });
          continue;
        }
        if (agent === "musa") state.musaTasks = (state.musaTasks ?? 0) + 1;
        frame.queue.push({ callId: call.id, agent, task });
        out.trace.push({ agent: frame.agent, kind: "encargo", name: agent, detail: brief(task, 300) });
        continue;
      }
      const tool = usable.find((t) => t.spec.function.name === name);
      if (!tool && closing && spec) {
        frame.messages.push({ role: "tool", tool_call_id: call.id, content: serialize({ error: "Ya no se puede consultar más. Guarda el guion con lo que tienes o escribe tu informe." }) });
        continue;
      }
      if (!tool) {
        frame.messages.push({ role: "tool", tool_call_id: call.id, content: serialize({ error: `herramienta desconocida: ${name}` }) });
        out.trace.push({ agent: frame.agent, kind: "herramienta", name, detail: "herramienta desconocida", ok: false });
        continue;
      }
      activities.push(tool.activity(args));
      let result: unknown;
      const tt = Date.now();
      const costBefore = ctx.extraCost;
      try {
        result = await tool.run(ctx, args);
        frame.toolsUsed.push(name);
      } catch (e) {
        result = { error: e instanceof Error ? e.message : "error" };
      }
      const failed = !!result && typeof result === "object" && "error" in result;
      out.trace.push({
        agent: frame.agent,
        kind: "herramienta",
        name,
        detail: failed ? `${brief(args, 120)} → ${brief((result as { error: unknown }).error, 160)}` : brief(args, 200),
        ok: !failed,
        ms: Date.now() - tt,
        ...(ctx.extraCost > costBefore ? { cost_usd: ctx.extraCost - costBefore } : {}),
      });
      const ids = failed ? [] : addEvidence(state.evidence, evidenceFrom(name, args, result, isDemoMode()));
      const note = ids.length ? `\n(Fuentes registradas: ${ids.slice(0, 30).map((id) => `${id} «${brief(state.evidence!.find((e) => e.id === id)?.titulo ?? "", 60)}»`).join(", ")})` : "";
      frame.messages.push({ role: "tool", tool_call_id: call.id, content: serialize(result) + note });
      if (name === "consultar_biblioteca" && !failed) {
        const lib = (state.library ??= []);
        for (const h of (result as { resultados?: { documento: string; fuente: string | null; texto: string }[] }).resultados ?? [])
          if (lib.length < 40 && !lib.some((x) => x.texto === h.texto)) lib.push(h);
      }
    }
    out.cost += ctx.extraCost;
    const next = frame.queue.shift();
    if (next) {
      state.stack.push(newFrame(withUserWords(next, state)));
      activities.push(`${agentName(next.agent)} trabaja en el encargo de ${agentName(frame.agent)}`);
    }
    out.activity = activities.join(" · ") || `${agentName(frame.agent)} está pensando`;
    return out;
  }

  // Sin herramientas: el agente ha terminado su respuesta.
  const raw = (res.message.content ?? "").trim();
  const cleaned = stripToolMarkup(raw);
  if (cleaned !== raw && cleaned.length < 80 && !frame.forcedFinal) {
    // DeepSeek ha escrito una llamada a herramienta como texto en vez del informe: se le pide otra vez.
    frame.forcedFinal = true;
    frame.rounds = Math.max(frame.rounds, maxRounds);
    out.trace.push({ agent: frame.agent, kind: "reintento", detail: "Escribió una llamada a herramienta como texto; se le pide el informe sin herramientas", ok: false });
    out.activity = `${agentName(frame.agent)} redacta su ${frame.callId ? "informe" : "respuesta"}`;
    return out;
  }
  const text = cleaned || "No he conseguido una respuesta.";
  if (!frame.callId && ctx.review) {
    const reviews = (state.reviews ??= []);
    if (reviews.length === 0) {
      const tr = Date.now();
      const review = await lupa(state, frame, ctx, chat, text, res.finishReason === "length");
      const reviewCost = modelCost(review.model, review.usage, now);
      out.cost += reviewCost;
      out.trace.push({
        agent: "lupa",
        kind: "revision",
        name: review.model,
        detail: review.skipped ? "no pudo revisar" : review.approved ? "aprobada" : review.problems.join(" · "),
        ok: review.approved,
        ms: Date.now() - tr,
        input_tokens: review.usage.prompt_tokens,
        output_tokens: review.usage.completion_tokens,
        cost_usd: reviewCost,
      });
      out.usage = { prompt_tokens: out.usage.prompt_tokens + review.usage.prompt_tokens, completion_tokens: out.usage.completion_tokens + review.usage.completion_tokens };
      reviews.push(review.problems);
      if (!review.approved) {
        // Atlas recibe los fallos y reescribe la respuesta en el siguiente paso.
        frame.messages.push({ role: "assistant", content: text });
        frame.messages.push({
          role: "user",
          content: `Revisión de Lupa (control de calidad), antes de entregar tu respuesta:
${review.problems.map((p) => `- ${p}`).join("\n")}
Reescribe la respuesta completa corrigiendo esto. Si un dato no está en los informes, quítalo o pídelo al agente que toque. No menciones la revisión.`,
        });
        out.activity = "Lupa ha encontrado fallos y Atlas corrige la respuesta";
        return out;
      }
      out.review = { approved: true, corrected: false, problems: [], ...(review.skipped ? { skipped: true } : {}) };
    } else {
      out.review = { approved: true, corrected: true, problems: reviews[0] };
    }
  }
  state.stack.pop();
  if (!frame.callId) {
    out.done = true;
    out.reply = text;
    out.activity = "Listo";
    out.trace.push({ agent: frame.agent, kind: "respuesta", detail: `${text.length} caracteres` });
    return out;
  }
  const parent = state.stack[state.stack.length - 1];
  parent.messages.push({ role: "tool", tool_call_id: frame.callId, content: text });
  out.handoffs.push({ agent: frame.agent, task: frame.task ?? "", content: text, tools: frame.toolsUsed });
  out.trace.push({ agent: frame.agent, kind: "informe", name: parent.agent, detail: `${text.length} caracteres`, ok: cleaned.length > 0 });
  const next = parent.queue.shift();
  if (next) {
    state.stack.push(newFrame(withUserWords(next, state)));
    out.activity = `${agentName(next.agent)} trabaja en el encargo de ${agentName(parent.agent)}`;
  } else {
    out.activity = `${agentName(parent.agent)} revisa el informe de ${agentName(frame.agent)}`;
  }
  return out;
}

/** Lupa revisa la respuesta de Atlas con los informes que recibió en este encargo. */
async function lupa(state: RunState, frame: Frame, ctx: RunContext, chat: ChatFn, reply: string, truncated: boolean): Promise<Review> {
  const review = await reviewReply(chat, {
    model: state.model ?? DEFAULT_MODEL,
    brand: ctx.brand,
    brandFacts: brandLine(ctx),
    today: ctx.today,
    rules: rulesFor(ctx.learned?.rules ?? [], ["atlas", "lupa"]),
    request: frame.task ?? "",
    reports: frame.messages.filter((m) => m.role === "tool").map((m) => String(m.content ?? "")),
    library: evidenceFor(reply, state.library ?? [], ctx.knowledge ?? []),
    consulted: (state.evidence ?? []).filter((e) => e.tipo !== "usuario").slice(-60).map((e) => `${e.tipo}: ${brief(e.titulo, 90)}${e.url ? ` (${e.url})` : ""}`),
    reply,
    truncated,
  });
  // Lo que se ve sin IA: un hueco por rellenar no puede llegar a la persona.
  const gap = replyGap(reply);
  if (!gap) return review;
  return { ...review, approved: false, skipped: false, problems: [...review.problems, `La respuesta tiene un hueco por rellenar («${gap}»). Escribe el texto sin ese dato y di en una línea qué falta.`] };
}

/** Si un mensaje está escrito en inglés (cuenta palabras muy frecuentes de cada idioma). */
export function looksEnglish(text: string): boolean {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  const en = words.filter((w) => /^(the|a|an|and|or|our|we|you|your|for|with|about|write|make|create|post|short|please|what|how|is|are|of|to|in|on|this|that|it|free|announcing|can|do|give|me)$/.test(w)).length;
  const es = words.filter((w) => /^(el|la|los|las|un|una|y|o|de|del|para|con|sobre|que|qué|cómo|es|son|en|por|nuestro|nuestra|hazme|haz|escribe|dame|me|te|lo|se|mi|tu)$/.test(w)).length;
  return words.length >= 3 && en >= 2 && en > es * 1.5;
}

/** Un hueco como «[SERVICIO]» o «XX %» en la respuesta final (los enlaces de markdown no cuentan). */
export function replyGap(reply: string): string | null {
  return findGap(reply.replace(/\[[^\]\n]*\]\([^)\s]*\)/g, " "));
}

/**
 * Fragmentos de la biblioteca que Lupa debe tener delante: los que leyeron los agentes y, además,
 * el mejor para cada frase con cifras de la respuesta (así no da por inventado un dato que sí está
 * en la web aunque nadie lo buscara con esas palabras).
 */
export function evidenceFor(
  reply: string,
  read: { documento: string; fuente: string | null; texto: string }[],
  docs: KnowledgeDoc[],
): { documento: string; fuente: string | null; texto: string }[] {
  const out = [...read];
  if (!docs.length) return out;
  const sentences = reply.split(/(?<=[.!?\n])\s+/).filter((x) => /\d/.test(x)).slice(0, 12);
  for (const sentence of sentences)
    for (const hit of searchKnowledge(docs, sentence, 1))
      if (out.length < 50 && !out.some((x) => x.texto === hit.texto)) out.push(hit);
  return out;
}
