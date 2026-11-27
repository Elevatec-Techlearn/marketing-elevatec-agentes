import type { Brand } from "./config.ts";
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
  input: { model: string; c: EvalCase; reply: string; handoffs: Handoff[]; brand?: Brand; library?: KnowledgeHit[] },
): Promise<{ nota: number | null; motivo: string; usage: DsUsage; model: string }> {
  const library = (input.library ?? []).map((h) => `--- ${h.documento} (${h.fuente ?? "propio"})\n${h.texto}`).join("\n").slice(0, 20_000);
  let reports = input.handoffs.map((h) => `--- Informe de ${h.agent}\n${h.content}`).join("\n");
  if (reports.length > 20_000) reports = reports.slice(0, 20_000) + "…(recortado)";
  const res = await chat({
    model: input.model,
    messages: [
      { role: "system", content: JUDGE_SYSTEM },
      {
        role: "user",
        content: `${brandSheet(input.brand)}ENCARGO:\n${input.c.encargo}\n\nCRITERIOS:\n${input.c.criterios}\n\nINFORMES QUE RECIBIÓ ATLAS:\n${reports || "(ninguno)"}\n\n${library ? `FRAGMENTOS DE LA BIBLIOTECA DE LA MARCA RELACIONADOS (datos ciertos que el equipo puede consultar):\n${library}\n\n` : ""}RESPUESTA FINAL:\n${input.reply}`,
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
