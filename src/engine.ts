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
import { modelCost } from "./models.ts";
import { createCarousel, type CarouselSpec } from "./pieces.ts";
import { LIBRARY as REEL_LIBRARY, libraryText, SCENE_TYPES } from "./motion.ts";
import { createReel, type ReelSpec } from "./reels.ts";
import { WEB_REQUEST_COST, webFetch, webSearch } from "./websearch.ts";
import { fetchNews, type Source } from "./radar.ts";
import type { Store } from "./store.ts";
import { auditSite, fetchHtml, pageText } from "./web.ts";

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
export const MAX_STEPS = 50;

/** En la última vuelta: sin herramientas, a escribir. */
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

const POINT = { type: "object", properties: { titulo: { type: "string" }, texto: { type: "string" } }, required: ["titulo"] };
const CAROUSEL: ToolDef = {
  spec: fn(
    "crear_carrusel",
    "Diseña el carrusel con la plantilla de la marca y lo guarda en PNG 1080x1350, listo para publicar, con su caption. Tú solo das los textos de cada slide; el diseño lo pone la plantilla. Entre *asteriscos* va la palabra que se resalta en azul (una por slide como mucho).",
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
    },
    ["titulo", "caption", "slides"],
  ),
  activity: (a) => `Musa diseña el carrusel «${String(a.titulo ?? "").slice(0, 50)}»`,
  run: async (ctx, a) => {
    try {
      const info = await createCarousel(a as unknown as CarouselSpec, ctx.brand);
      const port = Number(process.env.PORT) || 4321;
      return {
        creado: true,
        slides: info.slides,
        ...(info.avisos ? { avisos: info.avisos } : {}),
        carpeta: `piezas/${info.marca}/${info.id}`,
        enlace_para_verla: `http://localhost:${port}/#pieza/${info.marca}/${info.id}`,
        nota: "El enlace abre la pieza en la web local de los agentes (pestaña Piezas), donde se descargan los PNG y se copia el caption.",
      };
    } catch (e) {
      return { error: `No se pudo crear el carrusel: ${e instanceof Error ? e.message : e}. Corrígelo y vuelve a llamar a crear_carrusel.` };
    }
  },
};

const ITEM = (extra: Record<string, unknown> = {}) => ({ type: "array", items: { type: "object", properties: { titulo: { type: "string" }, texto: { type: "string" }, ...extra }, required: ["titulo"] } });
const REEL: ToolDef = {
  spec: fn(
    "crear_reel",
    `Produce un reel vertical animado (1080x1920, MP4) con la marca: escenas en movimiento con cámara, objetos 3D, clips, capturas reales, transiciones variadas, subtítulos palabra por palabra, efectos de sonido, música y locución (voz cedar en castellano). Tú eliges las escenas, los textos y los assets; las animaciones las pone el motor. Tarda 1-3 minutos.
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
Titulares cortos (hasta 70 caracteres), con una palabra clave entre *asteriscos*; elementos de hasta 40 caracteres y sus textos, de hasta 90. «locucion» va en todas las escenas: 1-2 frases naturales para el oído, de 50-120 caracteres (más de 170 se rechaza), con los números escritos como se dicen («catorce coma tres por ciento»; en los subtítulos salen en cifras). La duración sale de la locución: unos 15 caracteres por segundo más 0,5 s por escena. Apunta a 350-600 caracteres en total (25-45 s); más de 60 s se rechaza.`,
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
    },
    ["titulo", "caption", "escenas"],
  ),
  activity: (a) => `Musa produce el reel «${String(a.titulo ?? "").slice(0, 50)}»`,
  run: async (ctx, a) => {
    try {
      const { info, costUsd } = await createReel(a as unknown as ReelSpec, ctx.brand);
      ctx.extraCost += costUsd;
      const port = Number(process.env.PORT) || 4321;
      return {
        creado: true,
        escenas: info.slides,
        duracion_s: info.duracion,
        con_voz: info.voz,
        ...(info.avisos ? { avisos: info.avisos } : {}),
        carpeta: `piezas/${info.marca}/${info.id}`,
        enlace_para_verla: `http://localhost:${port}/#pieza/${info.marca}/${info.id}`,
      };
    } catch (e) {
      return { error: `No se pudo crear el reel: ${e instanceof Error ? e.message : e}. Corrígelo y vuelve a llamar a crear_reel.` };
    }
  },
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

const READ_PAGE: ToolDef = {
  spec: fn("leer_pagina", "Texto principal de una página web pública (artículo, web de un competidor, landing).", { url: { type: "string" } }, ["url"]),
  activity: (a) => `Lee ${String(a.url ?? "").replace(/^https?:\/\/(www\.)?/, "").slice(0, 60)}`,
  run: async (ctx, a) => {
    // Primero se lee directamente (gratis); si falla o la web se pinta con JavaScript, con DeepSeek.
    let local: { url: string; titulo: string | null; texto: string } | null = null;
    let localError = "";
    try {
      const page = await fetchHtml(String(a.url ?? ""));
      if (page.status >= 400) localError = `La página responde con error HTTP ${page.status}`;
      else {
        const title = page.html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() ?? null;
        local = { url: page.url, titulo: title, texto: pageText(page.html, 5000) };
      }
    } catch (e) {
      localError = e instanceof Error ? e.message : "error";
    }
    if (local && local.texto.length >= 300) return local;
    if (!process.env.DEEPSEEK_API_KEY) return local ?? { error: localError };
    try {
      const remote = await webFetch(String(a.url ?? ""), { max: 5000 });
      ctx.extraCost += WEB_REQUEST_COST;
      return remote.texto.length > (local?.texto.length ?? 0) ? remote : (local ?? remote);
    } catch (e) {
      return local ?? { error: localError || (e instanceof Error ? e.message : "error") };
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
    spec: fn("gasto_ia", "Lo que han costado los encargos a los agentes (DeepSeek y, si se usa, ChatGPT).", {
      dias: { type: "integer", description: "Días hacia atrás (por defecto 30)" },
    }),
    activity: () => "Cifra suma el gasto de IA",
    run: async (ctx, a) => {
      const days = Math.min(Math.max(Number(a.dias) || 30, 1), 365);
      const s = await ctx.store.spend(new Date(Date.now() - days * 86_400_000).toISOString());
      return { dias: days, encargos: s.runs, coste_usd: Math.round(s.cost_usd * 10_000) / 10_000, tokens_entrada: s.input_tokens, tokens_salida: s.output_tokens };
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

type Runtime = { model: string; maxTokens: number; temperature: number; tools: ToolDef[]; system: (ctx: RunContext) => string };

const RUNTIME: Record<AgentSlug, Runtime> = {
  atlas: {
    model: DEFAULT_MODEL,
    maxTokens: 2500,
    temperature: 0.4,
    tools: [LIBRARY],
    system: (ctx) => `Eres Atlas, la mano derecha del equipo de marketing. Hoy es ${ctx.today}. ${brandLine(ctx)}
Tu equipo:
- Lince: Instagram con la API oficial de Meta. Analiza perfiles business/creator (seguidores, engagement, frecuencia, formatos, mejores publicaciones, hashtags, días y franjas) y el top de un hashtag. No puede buscar cuentas por temática: propone candidatos y solo informa de los que verifica.
- Musa: ideas de contenido (reels, carruseles, posts) basadas en datos. También crea carruseles terminados en PNG y reels animados terminados en vídeo (escenas en movimiento, voz, subtítulos, música y efectos) con su caption.
- Pluma: textos listos para publicar (captions, LinkedIn, newsletter).
- Radar: noticias de IA, tecnología y marketing de los medios que sigue, y lectura de webs de la competencia.
- Brújula: SEO y GEO. Audita páginas web y comprueba si los motores de IA recomiendan a la marca.
- Cifra: evolución de la cuenta de Instagram de la marca, comparación con referentes y gasto de IA de los agentes.
Cómo trabajas:
1. Reparte según lo que haga falta. Si un encargo necesita datos (Lince, Radar, Brújula, Cifra), pídelos antes de pedir ideas (Musa) o textos (Pluma), y pásales los datos clave.
2. Cada agente solo ve el encargo que le escribes: incluye handles, URLs, cifras y el formato que quieres.
3. Lo sencillo o de organización lo respondes tú, sin delegar.
4. Responde en español, tuteando, breve y concreto: cifras reales, enlaces cuando los haya y, al final, 1-3 siguientes pasos. Si un agente no consigue los datos, dilo.
5. No puedes publicar, enviar mensajes ni gastar dinero. Si te lo piden, deja el contenido preparado y di que lo publique una persona.
6. Si una pieza que ha creado Musa tiene fallos (un dato, una fuente, el caption), pídele que la rehaga corregida antes de responder; no entregues una lista de correcciones pendientes. Un reel de entre 20 y 60 s no se rehace solo por la duración: cada versión tarda 1-3 minutos. El enlace http://localhost:…/#pieza/… es la forma de entregarla: inclúyelo.
6. No pidas ni compartas datos personales de clientes, leads ni menores.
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
    maxTokens: 3500,
    temperature: 0.9,
    tools: [BRAND_KIT, IG_DATA, LIBRARY, CAROUSEL, REEL],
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
Si te piden un carrusel terminado (diseño, PNG, «listo para publicar»), créalo con crear_carrusel: 5-8 slides, una idea por slide, titulares cortos y con gancho, datos solo de informes o de la biblioteca con su fuente, y caption con el tono de la marca (consulta kit_de_marca). Si la herramienta devuelve errores, corrígelos y vuelve a llamarla. En tu informe da el enlace_para_verla que devuelve, el número de slides y el caption.
Si te piden un reel terminado (vídeo), prodúcelo con crear_reel: 5-8 escenas cortas, gancho en la primera y cta en la última, al menos 4 tipos de escena distintos y una idea por escena. Elige la escena por lo que cuenta (un proceso: pasos; un antes y un después: comparacion; un dato: dato o barras; algo que se ve en la web: web) y los objetos, clips e iconos por su significado. Nombra cada elemento en la locución, en orden y con sus palabras, porque aparece al oírse. Locución natural en castellano y datos solo de informes o de la biblioteca, con su fuente. No inventes reseñas, resultados ni respuestas de una IA. Cuenta los caracteres de la locución antes de llamar: 350-600 en total da un reel de 25-45 s. Llámala una sola vez: no lo rehagas para ajustar unos segundos; solo si la herramienta da error o si te piden cambios. Da en tu informe el enlace_para_verla, la duración y el caption. Si solo piden la idea o el guion, no lo produzcas. ${NO_INVENT} ${PLAIN}${igDemoNote()}`,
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
Si te piden varias versiones, numéralas. Entrega los textos y, si aporta, una línea con el porqué. ${NO_INVENT} ${PLAIN}`,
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

/** Estado inicial: Atlas con el historial de la conversación (el último mensaje es el encargo). */
export function initialState(history: { role: "user" | "assistant"; content: string }[], model?: string): RunState {
  return {
    model,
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
  const finalRound = frame.rounds >= MAX_ROUNDS;
  ctx.extraCost = 0;
  const t0 = Date.now();
  const res = await chat({
    model: state.model ?? rt.model,
    messages: [{ role: "system", content: rt.system(ctx) + (rt.tools.includes(LIBRARY) ? knowledgeIndex(ctx.knowledge ?? []) : "") + learnedBlock(ctx.learned, frame.agent, frame.task ?? "") }, ...frame.messages, ...(finalRound ? [FINAL_NUDGE] : [])],
    tools: [...rt.tools.map((t) => t.spec), ...(frame.agent === "atlas" ? [DELEGATE] : [])],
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
      let args: Args;
      try {
        args = JSON.parse(call.function.arguments || "{}") as Args;
      } catch {
        frame.messages.push({ role: "tool", tool_call_id: call.id, content: serialize({ error: "argumentos no válidos" }) });
        out.trace.push({ agent: frame.agent, kind: "herramienta", name, detail: "argumentos no válidos", ok: false });
        continue;
      }
      if (name === "pedir_a_agente" && frame.agent === "atlas") {
        const agent = String(args.agente) as Specialist;
        const task = String(args.encargo ?? "").trim();
        if (!SPECIALISTS.includes(agent) || !task) {
          frame.messages.push({ role: "tool", tool_call_id: call.id, content: serialize({ error: "agente o encargo no válido" }) });
          continue;
        }
        frame.queue.push({ callId: call.id, agent, task });
        out.trace.push({ agent: frame.agent, kind: "encargo", name: agent, detail: brief(task, 300) });
        continue;
      }
      const tool = rt.tools.find((t) => t.spec.function.name === name);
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
      frame.messages.push({ role: "tool", tool_call_id: call.id, content: serialize(result) });
      if (name === "consultar_biblioteca" && !failed) {
        const lib = (state.library ??= []);
        for (const h of (result as { resultados?: { documento: string; fuente: string | null; texto: string }[] }).resultados ?? [])
          if (lib.length < 40 && !lib.some((x) => x.texto === h.texto)) lib.push(h);
      }
    }
    out.cost += ctx.extraCost;
    const next = frame.queue.shift();
    if (next) {
      state.stack.push(newFrame(next));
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
    frame.rounds = Math.max(frame.rounds, MAX_ROUNDS);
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
    state.stack.push(newFrame(next));
    out.activity = `${agentName(next.agent)} trabaja en el encargo de ${agentName(parent.agent)}`;
  } else {
    out.activity = `${agentName(parent.agent)} revisa el informe de ${agentName(frame.agent)}`;
  }
  return out;
}

/** Lupa revisa la respuesta de Atlas con los informes que recibió en este encargo. */
function lupa(state: RunState, frame: Frame, ctx: RunContext, chat: ChatFn, reply: string, truncated: boolean): Promise<Review> {
  return reviewReply(chat, {
    model: state.model ?? DEFAULT_MODEL,
    brand: ctx.brand,
    today: ctx.today,
    rules: rulesFor(ctx.learned?.rules ?? [], ["atlas", "lupa"]),
    request: frame.task ?? "",
    reports: frame.messages.filter((m) => m.role === "tool").map((m) => String(m.content ?? "")),
    library: evidenceFor(reply, state.library ?? [], ctx.knowledge ?? []),
    reply,
    truncated,
  });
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
