import { execFileSync } from "node:child_process";

/**
 * En Windows, una variable guardada con `setx` no llega a las terminales que se abren desde un
 * programa que ya estaba en marcha (VS Code, la app de Claude…). Si falta alguna de estas, se lee
 * de las variables de usuario del registro. Nunca se muestra su valor.
 */
const NAMES = ["DEEPSEEK_API_KEY", "META_IG_ACCESS_TOKEN", "META_IG_USER_ID", "META_GRAPH_VERSION", "OPENAI_API_KEY", "BRUJULA_OPENAI"];

export function loadUserEnv(names = NAMES): void {
  if (process.platform !== "win32") return;
  for (const name of names) {
    if (process.env[name]) continue;
    try {
      const out = execFileSync("reg", ["query", "HKCU\\Environment", "/v", name], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true,
      });
      const value = out.match(new RegExp(`${name}\\s+REG_(?:EXPAND_)?SZ\\s+(.*)`))?.[1]?.trim();
      if (value) process.env[name] = value;
    } catch {
      // No existe: se queda sin definir.
    }
  }
}
