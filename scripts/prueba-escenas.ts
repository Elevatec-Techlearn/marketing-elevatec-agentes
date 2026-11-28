/**
 * Prueba de resistencia de las escenas: monta composiciones con textos de longitudes variadas y
 * voces simuladas (siempre las mismas para cada semilla) y las pasa por la revisión. Sin coste.
 *   node scripts/prueba-escenas.ts <carpeta> [cuántas] [primera semilla]
 */
import { rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { checkScenes, LIBRARY, planReel, SCENE_TYPES, settledTimes, writeComposition, type ReelScene, type SceneType } from "../src/motion.ts";
import { localStudio } from "../src/reels.ts";
import { alignWords } from "../src/words.ts";

const out = resolve(process.argv[2] ?? "prueba");
const count = Number(process.argv[3] ?? 8);
const first = Number(process.argv[4] ?? 1);
const WORDS =
  "tu equipo copia datos entre hojas y facturas cada semana mientras los clientes esperan respuesta por WhatsApp automatización integración presupuesto diagnóstico auditoría visibilidad ChatGPT proyectos resultados seguimiento comercial reseñas prensa web CRM clara rápida sin líos".split(" ");

for (let seed = first; seed < first + count; seed++) {
  let x = seed * 2654435761;
  const rnd = () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const pick = <T>(list: readonly T[]) => list[int(0, list.length - 1)];
  /** Texto de hasta `max` caracteres, a veces casi lleno y a veces muy corto. */
  const text = (max: number, hl = false) => {
    const target = rnd() < 0.4 ? max : int(6, max);
    const w: string[] = [pick(WORDS)];
    for (let n = 0; n < 30; n++) {
      const next = pick(WORDS);
      if ([...w, next].join(" ").length <= target) w.push(next);
    }
    w[0] = w[0][0].toUpperCase() + w[0].slice(1);
    if (hl && rnd() < 0.8) {
      const k = int(0, w.length - 1);
      w[k] = `*${w[k]}*`;
      if (k === w.length - 1 && rnd() < 0.5) w[k] += "?";
    }
    return w.join(" ");
  };
  const items = (min: number, max: number) => Array.from({ length: int(min, max) }, () => ({ titulo: text(40), ...(rnd() < 0.6 ? { texto: text(90) } : {}) }));
  const source = () => (rnd() < 0.6 ? { fuente: text(70) } : {});
  const make: Record<SceneType, () => Record<string, unknown>> = {
    gancho: () => ({ titulo: text(70, true), objeto: pick(Object.keys(LIBRARY.objetos)) }),
    chat: () => ({ pregunta: text(90), respuestas: Array.from({ length: int(1, 3) }, () => ({ titulo: text(50), ok: rnd() < 0.5 })) }),
    dato: () => ({ cifra: pick(["14,3 %", "85 %", "3.000 €", "78", "−12 h", "2.000-5.000", "3×", "100 %", "+340 %", "0"]), texto: text(90), ...source() }),
    barras: () => ({ titulo: text(70, true), barras: Array.from({ length: int(2, 4) }, () => ({ titulo: text(40), valor: int(1, 900), etiqueta: pick(["85,7 %", "1.200 euros", "3", "24 h"]) })), ...source() }),
    tarjetas: () => ({ titulo: text(70, true), puntos: items(2, 4).map((p) => ({ ...p, icono: pick(LIBRARY.iconos) })), ...(rnd() < 0.6 ? { cierre: pick(["candado", "check"]) } : {}) }),
    pasos: () => ({ titulo: text(70, true), pasos: items(2, 4) }),
    comparacion: () => ({ titulo: text(70, true), antes: Array.from({ length: int(1, 3) }, () => text(40)), despues: Array.from({ length: int(1, 3) }, () => text(40)), ...(rnd() < 0.5 ? { titulo_antes: text(40), titulo_despues: text(40) } : {}) }),
    web: () => ({ titulo: text(70, true), captura: pick(Object.keys(LIBRARY.capturas)) }),
    movil: () => ({ titulo: text(70, true), puntos: items(2, 4), ...(rnd() < 0.6 ? { insignia: text(16) } : {}) }),
    frase: () => ({ titulo: text(70, true), ...source() }),
    cronologia: () => ({ titulo: text(70, true), hitos: items(2, 4) }),
    cta: () => ({ titulo: text(70, true), boton: text(30), objeto: pick(Object.keys(LIBRARY.objetos)), ...(rnd() < 0.6 ? { texto: text(90) } : {}) }),
  };
  const middle = SCENE_TYPES.slice(1, -1).map((t) => [rnd(), t] as const).sort((a, b) => a[0] - b[0]).map(([, t]) => t).slice(0, 5);
  const escenas = (["gancho", ...middle, "cta"] as SceneType[]).map((tipo) => {
    const s = { tipo, ...make[tipo]() } as Record<string, unknown>;
    // La voz nombra a veces los elementos de la escena y a veces no.
    const named = Object.values(s).flat().map((v) => (typeof v === "string" ? v : (v as { titulo?: string })?.titulo ?? "")).join(" ").replace(/\*/g, "");
    return { ...s, locucion: (rnd() < 0.6 ? named : text(140)).slice(0, int(30, 168)).trim() + "." } as unknown as ReelScene;
  });
  const { errors } = checkScenes(escenas);
  if (errors.length) throw new Error(`Semilla ${seed}: ${errors.join("; ")}`);
  const plan = planReel(escenas, escenas.map((s) => {
    const dur = s.locucion.length / int(13, 17);
    return { dur, words: alignWords(s.locucion, [], dur).words };
  }));
  const dir = join(out, `s${seed}`);
  rmSync(dir, { recursive: true, force: true });
  writeComposition(dir, { titulo: `Prueba ${seed}`, caption: "-", escenas }, plan, { name: "Elevatec", instagram: "elevatectechlearn" });
  const problems = await localStudio.check(dir, settledTimes(plan));
  console.log(`semilla ${seed} (${plan.total} s) ${escenas.map((s) => s.tipo).join(" ")}: ${problems.length ? "FALLOS" : "bien"}`);
  for (const p of problems) console.log("   ", p);
}
