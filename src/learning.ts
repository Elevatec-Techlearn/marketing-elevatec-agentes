import type { Brand } from "./config.ts";
import type { ChatFn, DsUsage } from "./deepseek.ts";
import type { Example, Rule } from "./store.ts";

/**
 * Lo que los agentes aprenden del equipo y el control de calidad de Lupa.
 * - Reglas: correcciones del usuario (👎 + nota). Se añaden siempre al prompt del agente.
 * - Ejemplos: respuestas aprobadas (👍). Se añaden las más parecidas al encargo (few-shot).
 * - Lupa: revisa la respuesta final de Atlas antes de entregarla y, si falla, se la devuelve.
 */

export type Learned = { rules: Rule[]; examples: Example[] };

/** Las reglas de "todos" valen para cualquier agente. */
export const ALL_AGENTS = "todos";

const MAX_EXAMPLES = 2;
const EXAMPLE_CHARS = 2500;
const STOP = new Set(
  "para como sobre esta este estos estas desde hasta entre cada todo todos todas pero porque cuando donde quien quiero dame hazme haz puedes necesito tambien también solo más menos muy una unos unas los las del que con por sin sus mis tus".split(" "),
);

export function words(text: string): Set<string> {
  const norm = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return new Set(norm.split(/[^a-z0-9@#]+/).filter((w) => w.length > 3 && !STOP.has(w)));
}

/** Ejemplos del agente que comparten más palabras con el encargo (al menos una). */
export function pickExamples(examples: Example[], agent: string, task: string, n = MAX_EXAMPLES): Example[] {
  const want = words(task);
  return examples
    .filter((e) => e.agent === agent)
    .map((e) => {
      const have = words(e.task);
      let score = 0;
      for (const w of want) if (have.has(w)) score++;
      return { e, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.e.created_at.localeCompare(a.e.created_at))
    .slice(0, n)
    .map((x) => x.e);
}

export function rulesFor(rules: Rule[], agents: string[]): Rule[] {
  return rules.filter((r) => r.agent === ALL_AGENTS || agents.includes(r.agent));
}

/** Bloque que se añade al prompt de sistema del agente. Vacío si no ha aprendido nada. */
export function learnedBlock(learned: Learned | undefined, agent: string, task: string): string {
  if (!learned) return "";
  const parts: string[] = [];
  const rules = rulesFor(learned.rules, [agent]);
  if (rules.length) parts.push(`REGLAS QUE TE HA DADO EL EQUIPO (cúmplelas siempre, mandan sobre lo anterior):\n${rules.map((r) => `- ${r.rule}`).join("\n")}`);
  const ex = pickExamples(learned.examples, agent, task);
  if (ex.length)
    parts.push(
      `RESPUESTAS QUE EL EQUIPO HA APROBADO EN ENCARGOS PARECIDOS (imita su nivel, estructura y estilo; los datos eran de ese momento, no los reutilices):\n${ex
        .map((e, i) => `--- Ejemplo ${i + 1}. Encargo: ${e.task.slice(0, 400)}\n${e.content.slice(0, EXAMPLE_CHARS)}`)
        .join("\n")}`,
    );
  return parts.length ? `\n\n${parts.join("\n\n")}` : "";
}

export type Review = {
  approved: boolean;
  problems: string[];
  usage: DsUsage;
  model: string;
  /** Lupa no ha podido revisar (error del modelo o respuesta ilegible): se entrega tal cual. */
  skipped?: boolean;
};

const REPORTS_CHARS = 24_000;

function lupaPrompt(brand: Brand, rules: Rule[], today: string, brandFacts = ""): string {
  const kit = brand.kit;
  const brandRules = [kit.tone && `Tono: ${kit.tone}`, kit.style_notes && `Estilo: ${kit.style_notes}`, kit.audience_language && `Idioma del público: ${kit.audience_language}`]
    .filter(Boolean)
    .join("\n");
  // Lo que es cierto de la marca: usarlo en la respuesta no es inventar.
  const facts = [brandFacts, brand.web && `Web: ${brand.web}`, brand.instagram && `Instagram: @${brand.instagram}`, kit.handles && `Cuentas: ${kit.handles}`, kit.playbook]
    .filter(Boolean)
    .join("\n");
  return `Eres Lupa, el control de calidad del equipo de marketing. Hoy es ${today}. Revisas la respuesta que Atlas va a entregar a la persona del equipo de ${brand.name}.
Comprueba solo esto:
1. Datos inventados: cada cifra, cuenta (@), enlace, fecha o noticia de la respuesta tiene que estar en los informes de los agentes, en la petición, en la ficha de la marca o en los fragmentos de la biblioteca. Los informes de los agentes SON la fuente: salen de herramientas reales (auditorías de páginas, Instagram, noticias, búsquedas). Un dato que está en un informe no es inventado aunque no esté en la biblioteca ni en la ficha, y no puedes rechazar un informe porque no puedas verificarlo tú; la lista de HERRAMIENTAS USADAS dice qué se consultó de verdad. Si Atlas no pidió informes, no puede dar otros datos concretos como si fueran reales. Lo que da la persona en su PETICIÓN (un precio, un descuento, una fecha, unas plazas) es un dato suyo: usarlo no es inventar. Lo que está en la FICHA DE LA MARCA tampoco.
2. Que responde a lo que se pidió y está completa (no se corta a media frase ni deja apartados prometidos sin hacer).
3. Que respeta las reglas de la marca y las del equipo de abajo.
4. Que no dice haber publicado, enviado o gastado nada: los agentes no pueden hacerlo.
Los enlaces http://localhost:…/#guion/… abren los guiones por aprobar, y los http://localhost:…/#pieza/…, las piezas ya montadas, en la web interna del equipo: son la forma correcta de entregarlos, no los señales. Los carruseles y reels nuevos quedan como guion hasta que una persona los aprueba: es lo correcto, pero Atlas no puede decir que ya están montados. El guion y su caption se leen en ese enlace, y sus datos ya se han comprobado aparte. Tú no ves sus textos: no digas qué contienen o les falta, no pidas que Atlas los pegue ni que se rehaga el guion, tampoco por su duración o su número de slides, que ya comprueba el sistema al guardar. En cambio, sí es un fallo que pidan un carrusel o un reel terminado y la respuesta lo escriba en el chat en lugar de dar el enlace #guion, salvo que explique por qué no se ha podido guardar.
No señales gustos de estilo ni mejoras opcionales: solo fallos reales y concretos. Si todo está bien, apruébala.
${facts ? `FICHA DE LA MARCA (datos ciertos, se pueden usar):\n${facts}\n` : ""}${brandRules ? `REGLAS DE LA MARCA:\n${brandRules}\n` : ""}${rules.length ? `REGLAS DEL EQUIPO:\n${rules.map((r) => `- ${r.rule}`).join("\n")}\n` : ""}
Los informes van en orden: si un agente repitió un encargo (por ejemplo, tras un error), vale el último.
Contesta SOLO con JSON, sin texto alrededor: {"aprobada": true|false, "problemas": ["fallo concreto y cómo corregirlo", ...]}`;
}

/** Lupa revisa la respuesta. Nunca lanza: si no puede revisar, aprueba con `skipped`. */
export async function reviewReply(
  chat: ChatFn,
  input: {
    model: string;
    brand: Brand;
    today: string;
    rules: Rule[];
    request: string;
    /** Lo que es cierto de la marca y saben todos los agentes (servicios, fundador…). */
    brandFacts?: string;
    reports: string[];
    reply: string;
    truncated: boolean;
    /** Lo que se ha consultado de verdad en este encargo (herramienta o página). */
    consulted?: string[];
    /** Fragmentos de la biblioteca de la marca que leyeron los agentes: también son fuente válida. */
    library?: { documento: string; fuente: string | null; texto: string }[];
  },
): Promise<Review> {
  const zero = { prompt_tokens: 0, completion_tokens: 0 };
  // Si no caben todos, se conservan enteros los más recientes: si un agente repitió un encargo, vale el último.
  const parts: string[] = [];
  let budget = REPORTS_CHARS;
  for (let i = input.reports.length - 1; i >= 0 && budget > 0; i--) {
    const r = input.reports[i];
    const part = `--- Informe ${i + 1} de ${input.reports.length}\n${r.length > budget ? r.slice(0, budget) + "…(recortado)" : r}`;
    budget -= part.length;
    parts.unshift(part);
  }
  if (parts.length < input.reports.length) parts.unshift(`(${input.reports.length - parts.length} informes anteriores omitidos por longitud)`);
  const reports = parts.join("\n");
  const library = (input.library ?? [])
    .map((h) => `--- ${h.documento} (${h.fuente ?? "documento propio"})\n${h.texto}`)
    .join("\n")
    .slice(0, 12_000);
  const content = `PETICIÓN:\n${input.request.slice(0, 4000)}\n\nINFORMES DE LOS AGENTES:\n${reports || "(ninguno: Atlas respondió sin pedir informes)"}\n\n${library ? `FRAGMENTOS DE LA BIBLIOTECA DE LA MARCA QUE CONSULTARON (datos ciertos, cuentan como fuente):\n${library}\n\n` : ""}${input.consulted?.length ? `HERRAMIENTAS USADAS Y FUENTES CONSULTADAS DE VERDAD EN ESTE ENCARGO:\n${input.consulted.map((c) => `- ${c}`).join("\n").slice(0, 4000)}\n\n` : ""}RESPUESTA DE ATLAS:\n${input.reply}`;
  let res: Awaited<ReturnType<ChatFn>> | null = null;
  try {
    res = await chat({
      model: input.model,
      messages: [
        { role: "system", content: lupaPrompt(input.brand, input.rules, input.today, input.brandFacts) },
        { role: "user", content },
      ],
      // Con 700 la respuesta se cortaba cuando había varios fallos y la revisión se perdía.
      maxTokens: 1800,
      temperature: 0,
    });
    const raw = res.message.content ?? "";
    const json = raw.match(/\{[\s\S]*\}/)?.[0];
    const parsed = json ? (JSON.parse(json) as { aprobada?: unknown; problemas?: unknown }) : null;
    if (!parsed || typeof parsed.aprobada !== "boolean") return { approved: true, problems: [], usage: res.usage, model: res.model, skipped: true };
    const problems = Array.isArray(parsed.problemas) ? parsed.problemas.map(String).filter((p) => p.trim()).slice(0, 6) : [];
    if (input.truncated) problems.unshift("La respuesta se cortó por longitud: hazla más corta y termina todas las frases.");
    return { approved: parsed.aprobada && !input.truncated, problems: parsed.aprobada && !input.truncated ? [] : problems, usage: res.usage, model: res.model };
  } catch {
    return {
      approved: !input.truncated,
      problems: input.truncated ? ["La respuesta se cortó por longitud: hazla más corta y termina todas las frases."] : [],
      // Si la llamada se hizo pero su respuesta no se entiende, se ha pagado igual.
      usage: res?.usage ?? zero,
      model: res?.model ?? input.model,
      skipped: true,
    };
  }
}

/**
 * Propone una regla a partir de por qué se ha descartado una pieza. No guarda nada: la persona la
 * lee, la cambia si quiere y decide. Devuelve null si el motivo no da para una regla general.
 */
export async function proposeRule(
  chat: ChatFn,
  input: { model: string; reason: string; note: string; piece: string; kind: string; rules: Rule[] },
): Promise<{ proposal: { agent: string; rule: string } | null; usage: DsUsage; model: string }> {
  const res = await chat({
    model: input.model,
    messages: [
      {
        role: "system",
        content: `Ayudas a un equipo de marketing a convertir una corrección en una regla para sus agentes de IA.
Agentes: musa (carruseles y reels), pluma (textos), lupa (comprueba datos y calidad), atlas (coordina y responde) y todos.
La regla tiene que servir para piezas futuras, ser concreta y comprobable, y tener una sola frase de menos de 200 caracteres, en imperativo («Usa…», «No pongas…»). Basada solo en lo que ha dicho la persona: no añadas otras exigencias.
Si el motivo solo vale para esa pieza (el tema ya no interesa, está repetida, era una prueba…), no da información suficiente o ya hay una regla igual, no propongas ninguna.
Contesta SOLO con JSON: {"agente":"musa","regla":"…"} o {"agente":null,"regla":null}`,
      },
      { role: "user", content: `REGLAS QUE YA HAY:\n${input.rules.map((r) => `- (${r.agent}) ${r.rule}`).join("\n") || "(ninguna)"}\n\nPIEZA DESCARTADA (${input.kind}): ${input.piece.slice(0, 200)}\nMOTIVO: ${input.reason.slice(0, 200)}\nEXPLICACIÓN DE LA PERSONA: ${input.note.slice(0, 600) || "(ninguna)"}` },
    ],
    maxTokens: 300,
    temperature: 0,
  });
  let proposal: { agent: string; rule: string } | null = null;
  try {
    const out = JSON.parse((res.message.content ?? "").match(/\{[\s\S]*\}/)?.[0] ?? "") as { agente?: unknown; regla?: unknown };
    const rule = typeof out.regla === "string" ? out.regla.trim() : "";
    if (rule && rule.length <= 300 && ["musa", "pluma", "lupa", "atlas", ALL_AGENTS].includes(String(out.agente))) proposal = { agent: String(out.agente), rule };
  } catch {
    // Sin propuesta.
  }
  return { proposal, usage: res.usage, model: res.model };
}
