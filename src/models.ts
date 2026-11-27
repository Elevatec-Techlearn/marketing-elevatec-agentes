import { DEFAULT_MODEL, deepseekChat, deepseekCost, type ChatFn, type DsResult, type DsUsage } from "./deepseek.ts";

/**
 * Modelos que puede usar el equipo de agentes. DeepSeek es el de siempre; OpenAI aparece si hay
 * OPENAI_API_KEY. Los dos usan el mismo formato de mensajes y herramientas (Chat Completions).
 * OpenAI procesa los datos en EE. UU. y DeepSeek en China: ninguno recibe datos personales de clientes.
 */

export type ModelInfo = { id: string; label: string; provider: "deepseek" | "openai"; note: string };

export const MODELS: ModelInfo[] = [
  { id: "deepseek-flash", label: "DeepSeek Flash", provider: "deepseek", note: "Rápido y muy barato (por defecto)" },
  { id: "deepseek-v4-pro", label: "DeepSeek V4 Pro", provider: "deepseek", note: "Más capaz, unas 4 veces más caro" },
  { id: "gpt-5.4-mini", label: "OpenAI GPT-5.4 mini", provider: "openai", note: "Rápido, precio medio" },
  { id: "gpt-5.5", label: "OpenAI GPT-5.5", provider: "openai", note: "El más capaz y el más caro" },
];

/** Modelos con clave configurada, en el orden de MODELS. */
export function availableModels(): ModelInfo[] {
  return MODELS.filter((m) => (m.provider === "deepseek" ? !!process.env.DEEPSEEK_API_KEY : !!process.env.OPENAI_API_KEY));
}

export function modelInfo(id: string | null | undefined): ModelInfo {
  return MODELS.find((m) => m.id === id) ?? MODELS.find((m) => m.id === DEFAULT_MODEL)!;
}

/** USD por millón de tokens (los mismos precios que usa el panel). */
const OPENAI_PRICES: Record<string, { in: number; out: number }> = {
  "gpt-5.5": { in: 2.5, out: 10 },
  "gpt-5.4-mini": { in: 0.4, out: 1.6 },
};

export function modelCost(model: string, usage: DsUsage, at = new Date()): number {
  const p = Object.entries(OPENAI_PRICES).find(([id]) => model.startsWith(id))?.[1];
  if (!p) return deepseekCost(model, usage, at);
  return (usage.prompt_tokens * p.in + usage.completion_tokens * p.out) / 1_000_000;
}

function openaiError(status: number, message: string): string {
  if (status === 401) return "La API key de OpenAI no es válida";
  if (status === 429) return "Límite de OpenAI alcanzado, inténtalo en unos segundos";
  if (status >= 500) return "OpenAI no responde ahora mismo, inténtalo de nuevo";
  return message || `OpenAI ${status}`;
}

const openaiChat: ChatFn = async (req) => {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error("OPENAI_API_KEY no está configurada en el servidor");
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: req.model,
      messages: req.messages,
      ...(req.tools?.length ? { tools: req.tools, tool_choice: req.toolChoice ?? "auto" } : {}),
      // Con herramientas, Chat Completions exige no razonar (reasoning_effort "none").
      max_completion_tokens: req.maxTokens ?? 1500,
      reasoning_effort: "none",
    }),
    signal: AbortSignal.timeout(90_000),
  });
  const json = (await res.json().catch(() => ({}))) as {
    model?: string;
    choices?: { message?: DsResult["message"]; finish_reason?: string | null }[];
    usage?: DsUsage;
    error?: { message?: string };
  };
  if (!res.ok) throw new Error(openaiError(res.status, json.error?.message ?? ""));
  const choice = json.choices?.[0];
  if (!choice?.message) throw new Error("OpenAI devolvió una respuesta vacía");
  return {
    message: { role: "assistant", content: choice.message.content ?? null, tool_calls: choice.message.tool_calls },
    usage: json.usage ?? { prompt_tokens: 0, completion_tokens: 0 },
    model: json.model ?? req.model,
    finishReason: choice.finish_reason ?? null,
  };
};

/** Envía la petición al proveedor del modelo. */
export const modelChat: ChatFn = (req) => (modelInfo(req.model).provider === "openai" ? openaiChat(req) : deepseekChat(req));
