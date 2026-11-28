import type { ChatFn, DsUsage } from "./deepseek.ts";

/**
 * Sugerencias de respuesta: al terminar un encargo se proponen 2-3 frases cortas que el usuario
 * podría escribir a continuación («Sí, pide a Pluma la versión de LinkedIn»). La web enseña la
 * primera en la caja de escritura y la rellena con Tab. Si falla, no hay sugerencias y ya está.
 */

const MAX = 3;
const MAX_CHARS = 80;

const SYSTEM = `Lees la última respuesta de Atlas, el coordinador de un equipo de agentes de marketing, y propones las respuestas más probables que la persona le escribiría a continuación.
- Entre 1 y 3 respuestas, de la más útil a la menos.
- Escritas por la persona, en español, tuteando a Atlas, cortas (máximo ${MAX_CHARS} caracteres) y concretas: aceptar el siguiente paso que propone Atlas («Sí, pide a Pluma la versión de LinkedIn»), elegir entre las opciones que ofrece o pedir el siguiente paso lógico.
- Si Atlas pregunta algo que solo la persona sabe (un dato, una cuenta, un precio), no lo inventes: propone solo respuestas que no necesiten ese dato.
- Nada de saludos ni de agradecimientos sueltos.
Contesta SOLO con JSON: {"sugerencias": ["...", "..."]}`;

export async function suggestReplies(
  chat: ChatFn,
  input: { model: string; request: string; reply: string },
): Promise<{ replies: string[]; usage: DsUsage; model: string }> {
  const res = await chat({
    model: input.model,
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: `ENCARGO DE LA PERSONA:\n${input.request.slice(0, 1500)}\n\nRESPUESTA DE ATLAS:\n${input.reply.slice(-6000)}` },
    ],
    maxTokens: 250,
    temperature: 0.3,
  });
  return { replies: parseSuggestions(res.message.content ?? ""), usage: res.usage, model: res.model };
}

/** Saca las sugerencias del JSON del modelo, limpias, sin repetir y como mucho 3. */
export function parseSuggestions(raw: string): string[] {
  const json = raw.match(/\{[\s\S]*\}/)?.[0];
  let list: unknown;
  try {
    list = json ? (JSON.parse(json) as { sugerencias?: unknown }).sugerencias : null;
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const x of list) {
    if (typeof x !== "string") continue;
    const s = x.replace(/\s+/g, " ").trim().replace(/^["«]|["»]$/g, "");
    if (!s || s.length > MAX_CHARS * 1.5 || out.some((o) => o.toLowerCase() === s.toLowerCase())) continue;
    out.push(s);
    if (out.length === MAX) break;
  }
  return out;
}
