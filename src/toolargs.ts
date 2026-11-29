/**
 * Argumentos de las herramientas: el modelo los manda como texto JSON y a veces llega mal escrito.
 * Se arreglan los fallos que no cambian el contenido; si no se puede, el error explica qué corregir.
 * Una llamada cortada a medias nunca se completa: faltaría parte del contenido.
 */

export type ParsedArgs = { ok: true; args: Record<string, unknown>; repaired: boolean } | { ok: false; error: string };

/** Quita comas finales y escapa saltos de línea dentro de los textos, sin tocar nada más. */
function repair(raw: string): string {
  const src = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let out = "";
  let inString = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inString) {
      if (c === "\\") out += c + (src[++i] ?? "");
      else if (c === "\n") out += "\\n";
      else if (c === "\r") out += "";
      else if (c === "\t") out += "\\t";
      else {
        out += c;
        if (c === '"') inString = false;
      }
      continue;
    }
    if (c === '"') inString = true;
    if (c === "," && /^\s*[}\]]/.test(src.slice(i + 1, i + 200))) continue;
    out += c;
  }
  return out;
}

function parseObject(text: string): Record<string, unknown> {
  let v: unknown = JSON.parse(text);
  // A veces llega el objeto dentro de un texto.
  if (typeof v === "string") v = JSON.parse(v);
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("tiene que ser un objeto {…}");
  return v as Record<string, unknown>;
}

export function parseToolArgs(raw: string | null | undefined, opts: { truncated?: boolean; required?: string[] } = {}): ParsedArgs {
  const text = (raw ?? "").trim() || "{}";
  let first = "";
  try {
    return { ok: true, args: parseObject(text), repaired: false };
  } catch (e) {
    first = e instanceof Error ? e.message : "JSON no válido";
  }
  if (!opts.truncated) {
    try {
      return { ok: true, args: parseObject(repair(text)), repaired: true };
    } catch {
      // Se explica abajo.
    }
  }
  if (opts.truncated)
    return { ok: false, error: "La llamada se cortó por longitud y no se ha guardado nada. Repítela entera con textos más cortos o menos elementos." };
  const pos = Number(first.match(/position (\d+)/)?.[1]);
  const near = Number.isFinite(pos) ? ` Falla cerca de: ${JSON.stringify(text.slice(Math.max(0, pos - 40), pos + 40))}.` : "";
  const fields = opts.required?.length ? ` Campos obligatorios: ${opts.required.join(", ")}.` : "";
  return {
    ok: false,
    error: `Los argumentos no son JSON válido (${first.slice(0, 120)}).${near} Repite la llamada con un solo objeto JSON: comillas dobles en nombres y textos, \\" para las comillas de dentro, \\n para los saltos de línea y sin comas finales.${fields}`,
  };
}
