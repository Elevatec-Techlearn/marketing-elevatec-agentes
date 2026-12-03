import { createHash, timingSafeEqual } from "node:crypto";
import { networkInterfaces } from "node:os";

/** Comprobaciones de las peticiones que llegan al servidor local. */

/**
 * Solo la propia página puede usar el servidor. Con el nombre (Host) se evita que una web lo lea
 * apuntando su dominio a este PC (DNS rebinding); con el origen, que otra web o servicio local
 * cambie datos. `hosts` son los nombres válidos («localhost:4321»…). Devuelve el motivo del
 * rechazo, o null.
 */
export function blockedRequest(h: { host?: string; origin?: string; method: string; contentType?: string; hasBody: boolean }, port: number, hosts: Set<string> = localHosts(port)): string | null {
  if (!hosts.has(String(h.host ?? "").toLowerCase())) return "Dirección no permitida";
  if (h.method === "GET" || h.method === "HEAD") return null;
  // El origen tiene que ser la misma dirección por la que se ha entrado.
  if (h.origin && h.origin.toLowerCase() !== `http://${String(h.host).toLowerCase()}`) return "Origen no permitido";
  // Un formulario de otra web no puede mandar JSON sin permiso del navegador.
  if (h.hasBody && !/^application\/json\b/i.test(h.contentType ?? "")) return "Las peticiones tienen que ser JSON";
  return null;
}

export const localHosts = (port: number) => new Set([`localhost:${port}`, `127.0.0.1:${port}`]);

// ── Modo red local: el móvil u otro aparato de la misma red entra con un código ──

/** Las IPv4 de este PC en sus redes (wifi, cable, Tailscale…), sin la de dentro del propio PC. */
export function networkAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((a) => a && a.family === "IPv4" && !a.internal)
    .map((a) => a!.address);
}

export const isLoopback = (addr: string | undefined) => !!addr && /^(127\.|::1$|::ffff:127\.)/.test(addr);

/** Lo que se guarda en la cookie: no el código, sino su huella. */
export const accessToken = (code: string) => createHash("sha256").update(`elevatec-agentes:${code}`).digest("hex");

/** Si la cookie `acceso` corresponde al código (comparación de tiempo constante). */
export function hasAccess(cookieHeader: string | undefined, code: string): boolean {
  const got = /(?:^|;\s*)acceso=([a-f0-9]{64})(?:;|$)/.exec(cookieHeader ?? "")?.[1];
  if (!got || !code) return false;
  const want = Buffer.from(accessToken(code));
  return timingSafeEqual(Buffer.from(got), want);
}

/** Intentos fallidos por dirección: con 8 seguidos, 10 minutos sin poder probar. */
export class Attempts {
  private fails = new Map<string, { n: number; until: number }>();
  private max: number;
  private lockMs: number;
  constructor(max = 8, lockMs = 10 * 60_000) {
    this.max = max;
    this.lockMs = lockMs;
  }
  locked(ip: string, now = Date.now()): boolean {
    const f = this.fails.get(ip);
    return !!f && f.n >= this.max && now < f.until;
  }
  fail(ip: string, now = Date.now()) {
    const f = this.fails.get(ip);
    const n = f && now < f.until ? f.n + 1 : 1;
    this.fails.set(ip, { n, until: now + this.lockMs });
  }
  ok(ip: string) {
    this.fails.delete(ip);
  }
}

/** Página para escribir el código (sin datos de la app). */
export const ACCESS_PAGE = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Agentes · Elevatec</title>
<style>
body{margin:0;min-height:100dvh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:#050913;color:#E7ECF6}
form{width:min(340px,calc(100vw - 32px));display:flex;flex-direction:column;gap:12px;padding:24px;border-radius:20px;background:#0B1324;border:1px solid #1A2540}
h1{margin:0;font-size:20px} p{margin:0;color:#8C97AD;font-size:14px}
input{font:inherit;font-size:22px;letter-spacing:.2em;text-align:center;padding:12px;border-radius:12px;border:1px solid #1A2540;background:#050913;color:inherit}
button{font:inherit;font-weight:700;padding:12px;border:0;border-radius:12px;background:linear-gradient(135deg,#2F74E0,#4DA3FF);color:#fff}
#e{color:#FF7A7A;min-height:1.5em}
</style></head><body>
<form id="f"><h1>Agentes · Elevatec</h1><p>Escribe el código de acceso que te han dado.</p>
<input id="c" inputmode="text" autocomplete="one-time-code" autocapitalize="characters" aria-label="Código de acceso" required autofocus>
<button>Entrar</button><div id="e" role="alert"></div></form>
<script>
document.getElementById("f").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const r = await fetch("/acceso", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ codigo: document.getElementById("c").value.trim() }) });
  if (r.ok) location.reload(); else document.getElementById("e").textContent = (await r.json().catch(() => ({}))).error || "No se ha podido entrar";
});
</script></body></html>`;
