/** Comprobaciones de las peticiones que llegan al servidor local. */

/**
 * Solo la propia página puede usar el servidor. Con el nombre (Host) se evita que una web lo lea
 * apuntando su dominio a este PC (DNS rebinding); con el origen, que otra web o servicio local
 * cambie datos. Devuelve el motivo del rechazo, o null.
 */
export function blockedRequest(h: { host?: string; origin?: string; method: string; contentType?: string; hasBody: boolean }, port: number): string | null {
  const local = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
  if (!local.has(String(h.host ?? "").toLowerCase())) return "Dirección no permitida";
  if (h.method === "GET" || h.method === "HEAD") return null;
  if (h.origin && !local.has(h.origin.toLowerCase().replace(/^http:\/\//, ""))) return "Origen no permitido";
  // Un formulario de otra web no puede mandar JSON sin permiso del navegador.
  if (h.hasBody && !/^application\/json\b/i.test(h.contentType ?? "")) return "Las peticiones tienen que ser JSON";
  return null;
}
