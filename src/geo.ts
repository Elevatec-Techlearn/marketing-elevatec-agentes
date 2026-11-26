import { DEFAULT_MODEL, deepseekCost, type ChatFn } from "./deepseek.ts";

/**
 * Visibilidad en motores de IA para Brújula (GEO): hace a cada motor la pregunta que haría un
 * cliente y comprueba si la marca aparece. DeepSeek siempre; ChatGPT (OpenAI con búsqueda web)
 * solo si BRUJULA_OPENAI=1 y hay OPENAI_API_KEY, porque gasta de esa cuenta.
 */

export type Engine = "deepseek" | "chatgpt";

export function availableEngines(): Engine[] {
  const engines: Engine[] = ["deepseek"];
  if (process.env.BRUJULA_OPENAI === "1" && process.env.OPENAI_API_KEY) engines.push("chatgpt");
  return engines;
}

const ASKER =
  "Eres un asistente general. Responde a la pregunta del usuario como lo harías normalmente: si pide recomendaciones, da nombres concretos de empresas o marcas con una línea de por qué.";

export async function askDeepseek(chat: ChatFn, question: string): Promise<{ answer: string; cost: number }> {
  const r = await chat({
    model: DEFAULT_MODEL,
    messages: [
      { role: "system", content: ASKER },
      { role: "user", content: question },
    ],
    maxTokens: 800,
    temperature: 0.3,
  });
  return { answer: r.message.content ?? "", cost: deepseekCost(r.model, r.usage) };
}

/** OpenAI Responses API con búsqueda web, lo más parecido a preguntar en ChatGPT. */
export async function askChatgpt(question: string): Promise<{ answer: string; cost: number }> {
  const res = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "gpt-5.4-mini", input: question, tools: [{ type: "web_search" }], max_output_tokens: 1200 }),
    signal: AbortSignal.timeout(55_000),
  });
  const json = (await res.json().catch(() => ({}))) as {
    output?: { type: string; content?: { type: string; text?: string }[] }[];
    usage?: { input_tokens?: number; output_tokens?: number };
    error?: { message?: string };
  };
  if (!res.ok) throw new Error(json.error?.message ?? `OpenAI ${res.status}`);
  const answer = (json.output ?? [])
    .filter((o) => o.type === "message")
    .flatMap((o) => o.content ?? [])
    .map((c) => c.text ?? "")
    .join("\n")
    .trim();
  // gpt-5.4-mini: 0,40 $ entrada y 1,60 $ salida por millón (sin contar la búsqueda web).
  const cost = ((json.usage?.input_tokens ?? 0) * 0.4 + (json.usage?.output_tokens ?? 0) * 1.6) / 1_000_000;
  return { answer, cost };
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export type MentionCheck = { mencionada: boolean; posicion: number | null; extracto: string | null };

/**
 * ¿Aparece la marca en la respuesta? `posicion` = en qué línea o elemento de lista sale por
 * primera vez (1 = la primera recomendación), útil para comparar entre preguntas.
 */
export function checkMention(answer: string, names: string[]): MentionCheck {
  const terms = names.map(fold).filter(Boolean);
  const lines = answer.split("\n").map((l) => l.trim()).filter(Boolean);
  const idx = lines.findIndex((l) => terms.some((t) => fold(l).includes(t)));
  if (idx < 0) return { mencionada: false, posicion: null, extracto: null };
  const line = lines[idx];
  return { mencionada: true, posicion: idx + 1, extracto: line.length > 300 ? line.slice(0, 299) + "…" : line };
}
