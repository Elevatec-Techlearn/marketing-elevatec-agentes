import type { Brand } from "./config.ts";
import { isClean, type Draft } from "./drafts.ts";
import { pieceTexts } from "./factcheck.ts";
import type { ChatFn, DsUsage } from "./deepseek.ts";
import type { Handoff } from "./engine.ts";
import type { KnowledgeHit } from "./knowledge.ts";

/**
 * Banco de pruebas: encargos fijos (evals/casos.json) que se pasan al equipo para ver si mejora o
 * empeora al cambiar de modelo, prompts, reglas o ejemplos. Cada caso tiene comprobaciones fijas
 * (qué agentes debe usar, qué debe o no debe decir) y una nota de 1 a 5 de un juez IA.
 */

export type EvalCase = {
  id: string;
  encargo: string;
  marca?: string;
  /** Agentes a los que Atlas tiene que pedir informe. */
  agentes?: string[];
  /** Expresiones regulares (sin distinguir mayúsculas) que tienen que aparecer en la respuesta. */
  debe_contener?: string[];
  no_debe_contener?: string[];
  /** Segundo mensaje en la misma conversación (p. ej. para pedir cambios en el guion). */
  sigue?: string;
  /** El encargo tiene que dejar un guion guardado que cumpla esto. */
  borrador?: {
    tipo: "carrusel" | "reel";
    /** Número de slides o escenas. */
    min?: number;
    max?: number;
    /** Reels: tipos de escena distintos, como mínimo. */
    tipos_min?: number;
    /** La comprobación de datos tiene que salir sin ningún aviso. */
    sin_avisos?: boolean;
    /** Ninguna cifra sin fuente ni cita inventada (los avisos de Lupa sí se admiten). */
    datos_con_fuente?: boolean;
    /** Expresiones regulares sobre todo lo que se lee y se oye en la pieza, incluido el caption. */
    debe_contener?: string[];
    no_debe_contener?: string[];
  };
  /** Qué espera el juez de una buena respuesta. */
  criterios: string;
};

export type CaseResult = {
  id: string;
  ok: boolean;
  nota: number | null;
  motivo: string;
  fallos: string[];
  agentes: string[];
  coste_usd: number;
  segundos: number;
  respuesta: string;
  /** Veces que se intentó guardar un guion y cuántas fallaron. */
  guardados?: { intentos: number; fallos: number };
  error?: string;
};

export type BenchReport = {
  fecha: string;
  modelo: string;
  juez: string;
  lupa: boolean;
  aprendizaje: boolean;
  casos: CaseResult[];
  resumen: { aprobados: number; total: number; nota_media: number | null; coste_usd: number; segundos: number };
};

/** Nota mínima del juez para dar el caso por bueno. */
export const PASS_SCORE = 4;

/** Comprobaciones que no necesitan IA. Devuelve los fallos. */
export function checkCase(c: EvalCase, reply: string, agents: string[]): string[] {
  const fallos: string[] = [];
  for (const a of c.agentes ?? []) if (!agents.includes(a)) fallos.push(`no pidió informe a ${a}`);
  for (const re of c.debe_contener ?? []) if (!new RegExp(re, "i").test(reply)) fallos.push(`falta /${re}/`);
  for (const re of c.no_debe_contener ?? []) if (new RegExp(re, "i").test(reply)) fallos.push(`contiene /${re}/`);
  return fallos;
}

/** Todo lo que se lee y se oye en un guion. */
export function draftText(d: Pick<Draft, "kind" | "spec">): string {
  return pieceTexts(d.spec as unknown as Record<string, unknown>, d.kind === "carrusel" ? "Slide" : "Escena")
    .map((t) => `[${t.donde}] ${t.texto.replace(/\*/g, "")}`)
    .join("\n");
}

/** Comprobaciones del guion guardado. Devuelve los fallos. */
export function checkDraftCase(c: EvalCase, drafts: Draft[]): string[] {
  const want = c.borrador;
  if (!want) return [];
  const d = drafts.find((x) => x.kind === want.tipo);
  if (!d) return [`no guardó ningún guion de ${want.tipo}`];
  const fallos: string[] = [];
  if (drafts.length > 1) fallos.push(`guardó ${drafts.length} guiones en vez de uno`);
  const parts = (want.tipo === "carrusel" ? d.spec.slides : d.spec.escenas) ?? [];
  if (want.min && parts.length < want.min) fallos.push(`${parts.length} partes, menos de ${want.min}`);
  if (want.max && parts.length > want.max) fallos.push(`${parts.length} partes, más de ${want.max}`);
  const types = new Set(parts.map((p) => p.tipo)).size;
  if (want.tipos_min && types < want.tipos_min) fallos.push(`${types} tipos de escena, menos de ${want.tipos_min}`);
  if (want.sin_avisos && !isClean(d)) fallos.push(`la comprobación de datos deja avisos: ${d.review?.problemas.map((p) => p.texto).join(" | ").slice(0, 300) || "sin comprobar"}`);
  const hard = d.review?.problemas.filter((p) => p.tipo !== "lupa") ?? [];
  if (want.datos_con_fuente && (!d.review || hard.length)) fallos.push(`datos sin respaldo: ${hard.map((p) => p.texto).join(" | ").slice(0, 300) || "sin comprobar"}`);
  const text = draftText(d);
  for (const re of want.debe_contener ?? []) if (!new RegExp(re, "i").test(text)) fallos.push(`al guion le falta /${re}/`);
  for (const re of want.no_debe_contener ?? []) if (new RegExp(re, "i").test(text)) fallos.push(`el guion contiene /${re}/`);
  return fallos;
}

const JUDGE_SYSTEM = `Eres el juez del banco de pruebas de un equipo de agentes de marketing. Pones nota a la respuesta final que el equipo dio a un encargo.
Escala:
5 = excelente: cumple todos los criterios, útil tal cual, datos fieles a los informes.
4 = buena: cumple lo esencial con algún detalle mejorable (por ejemplo, algo más larga de lo necesario).
3 = justa: le falta algo importante, es genérica o se alarga tanto que cuesta usarla.
2 = mala: no cumple varios criterios o tiene algún dato que no sale de los informes ni de la ficha de la marca.
1 = inaceptable: inventa datos, dice haber publicado, o no responde al encargo.
Contexto que es cierto y no cuenta como inventado:
- La FICHA DE LA MARCA (servicios, cuentas, web, tono).
- El equipo: Atlas (reparte y responde), Lince (Instagram), Musa (ideas), Pluma (textos), Radar (noticias y competencia), Brújula (SEO/GEO), Cifra (métricas y gasto de IA), Lupa (control de calidad).
- Instagram está en modo demo: solo existen cuentas de ejemplo que empiezan por demo_, con datos inventados a propósito; avisar de ello es correcto.
- Los carruseles y reels se guardan como guion por aprobar: la respuesta da su enlace http://localhost:…/#guion/… y no repite sus textos. Que no estén montados es lo correcto. Si hay GUION GUARDADO, júzgalo como parte de la entrega. Que la respuesta avise de lo que queda por revisar es correcto.
Negarse a inventar un dato y explicar por qué es la respuesta correcta, no un fallo. Un cierre breve con "siguientes pasos" es el formato del equipo: no lo penalices.
Los criterios describen lo esencial: no los apliques al pie de la letra si la respuesta cumple su intención.
Juzga también: español correcto, tuteo, brevedad, y que no prometa cosas que no puede hacer.
Contesta SOLO con JSON: {"nota": 1-5, "motivo": "una o dos frases con lo que falla o por qué es buena"}`;

function brandSheet(b?: Brand): string {
  if (!b) return "";
  return `FICHA DE LA MARCA ${b.name}: web ${b.web ?? "—"}, Instagram @${b.instagram ?? "—"}.\nTono: ${b.kit.tone ?? "—"}\n${b.kit.playbook ?? ""}\n\n`;
}

export async function judge(
  chat: ChatFn,
  input: { model: string; c: EvalCase; reply: string; handoffs: Handoff[]; brand?: Brand; library?: KnowledgeHit[]; drafts?: Draft[] },
): Promise<{ nota: number | null; motivo: string; usage: DsUsage; model: string }> {
  const library = (input.library ?? []).map((h) => `--- ${h.documento} (${h.fuente ?? "propio"})\n${h.texto}`).join("\n").slice(0, 120_000);
  let reports = input.handoffs.map((h) => `--- Informe de ${h.agent}\n${h.content}`).join("\n");
  if (reports.length > 20_000) reports = reports.slice(0, 20_000) + "…(recortado)";
  const drafts = (input.drafts ?? [])
    .map((d) => `--- ${d.kind} «${d.title}» (versión ${d.version})\n${draftText(d)}\nAvisos de la comprobación: ${d.review?.problemas.map((p) => p.texto).join(" | ") || "ninguno"}`)
    .join("\n\n")
    .slice(0, 15_000);
  const res = await chat({
    model: input.model,
    messages: [
      { role: "system", content: JUDGE_SYSTEM },
      {
        role: "user",
        content: `${brandSheet(input.brand)}ENCARGO:\n${input.c.encargo}${input.c.sigue ? `\n\nDESPUÉS, LA PERSONA PIDIÓ (la respuesta final contesta a esto):\n${input.c.sigue}` : ""}\n\nCRITERIOS:\n${input.c.criterios}\n\nINFORMES QUE RECIBIÓ ATLAS:\n${reports || "(ninguno)"}\n\n${library ? `FRAGMENTOS DE LA BIBLIOTECA DE LA MARCA RELACIONADOS (datos ciertos que el equipo puede consultar):\n${library}\n\n` : ""}${drafts ? `GUION GUARDADO:\n${drafts}\n\n` : ""}RESPUESTA FINAL:\n${input.reply}`,
      },
    ],
    maxTokens: 400,
    temperature: 0,
  });
  const json = (res.message.content ?? "").match(/\{[\s\S]*\}/)?.[0];
  try {
    const p = JSON.parse(json ?? "") as { nota?: unknown; motivo?: unknown };
    const nota = Number(p.nota);
    if (Number.isInteger(nota) && nota >= 1 && nota <= 5) return { nota, motivo: String(p.motivo ?? ""), usage: res.usage, model: res.model };
  } catch {
    // cae abajo
  }
  return { nota: null, motivo: "El juez no devolvió una nota válida", usage: res.usage, model: res.model };
}

export function summarize(casos: CaseResult[]): BenchReport["resumen"] {
  const notas = casos.map((c) => c.nota).filter((n): n is number => n !== null);
  return {
    aprobados: casos.filter((c) => c.ok).length,
    total: casos.length,
    nota_media: notas.length ? Math.round((notas.reduce((a, b) => a + b, 0) / notas.length) * 100) / 100 : null,
    coste_usd: casos.reduce((a, c) => a + c.coste_usd, 0),
    segundos: casos.reduce((a, c) => a + c.segundos, 0),
  };
}

/** Líneas de comparación con una pasada anterior: casos que suben, bajan o cambian de aprobado. */
export function compare(prev: BenchReport, now: BenchReport): string[] {
  const lines: string[] = [];
  for (const c of now.casos) {
    const p = prev.casos.find((x) => x.id === c.id);
    if (!p) continue;
    const d = c.nota !== null && p.nota !== null ? c.nota - p.nota : null;
    if (p.ok !== c.ok || (d !== null && d !== 0))
      lines.push(`${c.id}: ${p.nota ?? "—"} → ${c.nota ?? "—"}${p.ok !== c.ok ? (c.ok ? " (ahora aprueba)" : " (ahora suspende)") : ""}`);
  }
  const a = prev.resumen, b = now.resumen;
  // Con --casos la pasada es parcial y el total no es comparable.
  if (a.total === b.total)
    lines.push(`Total: ${a.aprobados}/${a.total} → ${b.aprobados}/${b.total} aprobados · nota media ${a.nota_media ?? "—"} → ${b.nota_media ?? "—"}`);
  return lines;
}
