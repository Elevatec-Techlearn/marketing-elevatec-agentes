/**
 * Cliente mínimo de DeepSeek (Chat Completions, formato OpenAI) para los agentes de marketing.
 * Lee DEEPSEEK_API_KEY de las variables de entorno.
 * Sin modo "thinking": con herramientas es más rápido y barato, y cada paso cabe en una petición.
 *
 * DeepSeek procesa los datos en China: no se le pasan datos personales de clientes ni de leads.
 */

export const DEEPSEEK_BASE = "https://api.deepseek.com";
export const DEFAULT_MODEL = "deepseek-flash";

export type DsToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};

export type DsMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: DsToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export type DsTool = {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

export type DsUsage = {
  prompt_tokens: number;
  completion_tokens: number;
  prompt_cache_hit_tokens?: number;
  prompt_cache_miss_tokens?: number;
};

export type DsResult = {
  message: Extract<DsMessage, { role: "assistant" }>;
  usage: DsUsage;
  model: string;
  finishReason: string | null;
};

export type ChatFn = (req: {
  model: string;
  messages: DsMessage[];
  tools?: DsTool[];
  toolChoice?: "auto" | "none";
  maxTokens?: number;
  temperature?: number;
}) => Promise<DsResult>;

/** USD por millón de tokens en horario punta (api-docs.deepseek.com, noviembre 2026). */
const PRICES: Record<string, { hit: number; miss: number; out: number }> = {
  "deepseek-flash": { hit: 0.006, miss: 0.3, out: 1.2 },
  "deepseek-v4-pro": { hit: 0.044, miss: 1.32, out: 3.96 },
};

/** Punta: 01–04 y 06–10 UTC de lunes a viernes. El resto del tiempo cuesta la mitad. */
export function isPeak(at: Date): boolean {
  const day = at.getUTCDay();
  if (day === 0 || day === 6) return false;
  const h = at.getUTCHours();
  return (h >= 1 && h < 4) || (h >= 6 && h < 10);
}

/** Coste estimado de una llamada (USD). Modelos desconocidos se cuentan como deepseek-flash. */
export function deepseekCost(model: string, usage: DsUsage, at = new Date()): number {
  const p = PRICES[model] ?? PRICES[DEFAULT_MODEL];
  const hit = usage.prompt_cache_hit_tokens ?? 0;
  const miss = usage.prompt_cache_miss_tokens ?? Math.max(0, usage.prompt_tokens - hit);
  const full = (hit * p.hit + miss * p.miss + usage.completion_tokens * p.out) / 1_000_000;
  return isPeak(at) ? full : full / 2;
}

function apiKey(): string {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) throw new Error("DEEPSEEK_API_KEY no está configurada en el servidor");
  return key;
}

function friendlyError(status: number, message: string): string {
  if (status === 401) return "La API key de DeepSeek no es válida";
  if (status === 402) return "La cuenta de DeepSeek no tiene saldo";
  if (status === 429) return "Límite de DeepSeek alcanzado, inténtalo en unos segundos";
  if (status >= 500) return "DeepSeek no responde ahora mismo, inténtalo de nuevo";
  return message || `DeepSeek ${status}`;
}

export const deepseekChat: ChatFn = async (req) => {
  const res = await fetch(`${DEEPSEEK_BASE}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey()}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: req.model,
      messages: req.messages,
      ...(req.tools?.length ? { tools: req.tools, tool_choice: req.toolChoice ?? "auto" } : {}),
      max_tokens: req.maxTokens ?? 1500,
      temperature: req.temperature ?? 0.7,
      thinking: { type: "disabled" },
    }),
    // Por debajo del corte del proxy: un paso nunca debe colgar la petición.
    signal: AbortSignal.timeout(55_000),
  });
  const json = (await res.json().catch(() => ({}))) as {
    model?: string;
    choices?: { message?: DsResult["message"]; finish_reason?: string | null }[];
    usage?: DsUsage;
    error?: { message?: string };
  };
  if (!res.ok) throw new Error(friendlyError(res.status, json.error?.message ?? ""));
  const choice = json.choices?.[0];
  if (!choice?.message) throw new Error("DeepSeek devolvió una respuesta vacía");
  return {
    message: { role: "assistant", content: choice.message.content ?? null, tool_calls: choice.message.tool_calls },
    usage: json.usage ?? { prompt_tokens: 0, completion_tokens: 0 },
    model: json.model ?? req.model,
    finishReason: choice.finish_reason ?? null,
  };
};
