/**
 * Muestra de las 12 escenas (a y b) y con textos al límite (c y d), sin voz ni coste, para revisar el diseño tras tocar assets/reel:
 *   node scripts/muestra-escenas.ts <carpeta>
 * Deja cuatro composiciones en la carpeta, las revisa y monta los vídeos (con --revisar, solo las revisa).
 */
import { join, resolve } from "node:path";
import { brandBySlug } from "../src/config.ts";
import { checkScenes, hyperframes, planReel, settledTimes, writeComposition, type ReelScene, type ReelSpec } from "../src/motion.ts";
import { localStudio } from "../src/reels.ts";
import { alignWords } from "../src/words.ts";

const out = resolve(process.argv[2] ?? "muestra");
const A: ReelScene[] = [
  { tipo: "gancho", titulo: "¿Tu web está lista para la *IA*?", objeto: "cerebro", locucion: "¿Tu web está lista para la IA? Vamos a verlo." },
  { tipo: "chat", pregunta: "¿Qué clínica dental me recomiendas en Valencia?", respuestas: [{ titulo: "Lo que dices tú de ti", ok: false }, { titulo: "Lo que dicen tus clientes", ok: true }], locucion: "Cuando alguien pregunta, no pesa tanto lo que dices tú. Pesa lo que cuentan tus clientes." },
  { tipo: "dato", cifra: "14,3 %", texto: "de las fuentes que consulta la IA son tuyas", fuente: "Cosmo5 vía Marketing Directo, 26/11/2026", locucion: "Solo el catorce coma tres por ciento de las fuentes es tuyo." },
  { tipo: "barras", titulo: "De dónde saca la IA lo que dice de *ti*", barras: [{ titulo: "Fuentes de terceros", valor: 85.7, etiqueta: "85,7 %" }, { titulo: "Tu comunicación", valor: 14.3, etiqueta: "14,3 %" }], fuente: "Cosmo5 vía Marketing Directo, 26/11/2026", locucion: "Los terceros suman el ochenta y cinco coma siete por ciento. Tu comunicación, el resto." },
  { tipo: "tarjetas", titulo: "Lo que *sí* cuenta", puntos: [{ titulo: "Reseñas reales", texto: "Pedidas a clientes de verdad.", icono: "estrella" }, { titulo: "Prensa", texto: "Medios que te nombran con enlace.", icono: "prensa" }, { titulo: "Datos coherentes", texto: "Mismo nombre y teléfono en todas partes.", icono: "check" }], cierre: "check", locucion: "Cuentan las reseñas reales de tus clientes. También la prensa que te nombra con enlace. Y los datos coherentes en todas partes, siempre." },
  { tipo: "pasos", titulo: "Haz la prueba en *3 pasos*", pasos: [{ titulo: "Pregunta como un cliente", texto: "Sin escribir el nombre de tu marca." }, { titulo: "Apunta quién sale", texto: "Los tres primeros nombres." }, { titulo: "Repite en unas semanas", texto: "Con las mismas preguntas." }], locucion: "Primero, pregunta como un cliente. Después, apunta quién sale. Y por último, repite la prueba en unas semanas." },
  { tipo: "cta", titulo: "¿Te recomienda *ChatGPT*?", texto: "Informe en menos de 24 horas, sin coste.", boton: "Pide tu auditoría gratis", locucion: "Pide tu auditoría gratis. Tienes el informe en menos de veinticuatro horas." },
];
const B: ReelScene[] = [
  { tipo: "gancho", titulo: "Deja de copiar datos *a mano*", objeto: "rueda", locucion: "Deja de copiar datos a mano cada semana." },
  { tipo: "comparacion", titulo: "Un mismo proceso, dos formas", titulo_antes: "A mano", titulo_despues: "Automatizado", antes: ["Copiar y pegar entre hojas", "Revisar errores al final"], despues: ["Los datos se mueven solos", "Los avisos llegan al momento"], locucion: "Antes, copiar y pegar entre hojas y revisar errores al final. Después, los datos se mueven solos y los avisos llegan al momento." },
  { tipo: "web", titulo: "Mira *proyectos* reales", captura: "proyectos", locucion: "En nuestra web puedes ver proyectos reales, contados con su problema y su solución." },
  { tipo: "frase", titulo: "Primero *claridad*. Después tecnología.", clip: "piezas", locucion: "Primero claridad. Después tecnología." },
  { tipo: "cronologia", titulo: "Nuestro *método*", hitos: [{ titulo: "Diagnóstico", texto: "Entendemos tu problema" }, { titulo: "Propuesta", texto: "Con alcance claro" }, { titulo: "Desarrollo", texto: "Por entregas" }], locucion: "Empezamos con un diagnóstico. Luego va la propuesta con su alcance. Y después el desarrollo, por entregas." },
  { tipo: "movil", titulo: "Todo en tu móvil", puntos: [{ titulo: "Avisos al momento" }, { titulo: "Informes claros" }, { titulo: "Soporte cercano" }], insignia: "Sin líos", locucion: "Recibes avisos al momento, informes claros y un soporte cercano." },
  { tipo: "tarjetas", titulo: "Rápido y *variado*", puntos: [{ titulo: "Web", icono: "web" }, { titulo: "CRM", icono: "equipo" }, { titulo: "Datos", icono: "grafico" }, { titulo: "IA", icono: "ia" }], locucion: "Web, CRM, datos e IA, todo conectado." },
  { tipo: "cta", titulo: "Hablemos de tu *proyecto*", boton: "Agenda una reunión", objeto: "proceso", locucion: "Agenda una reunión y lo vemos juntos." },
];

// Textos largos: la letra se reduce, pero nada puede cortarse, taparse ni montarse.
const T = "Un titular bastante largo con su palabra *importante* para probar ya";
const I = "Elemento con un título bastante largo";
const X = "Un texto de apoyo largo que ocupa varias líneas y que también tiene que caber entero aquí";
const F = "Informe de ejemplo con un nombre largo de fuente, 26/11/2026";
const L = "Esta es una locución de longitud normal para probar la escena con sus elementos dentro.";
const C: ReelScene[] = [
  { tipo: "gancho", titulo: T, objeto: "opiniones", locucion: L },
  { tipo: "chat", pregunta: "¿Qué empresa de mi ciudad me recomiendas para hacer una reforma completa del local?", respuestas: [{ titulo: "Una respuesta larga que hay que tachar entera", ok: false }, { titulo: "Otra respuesta larga que también se tacha aquí", ok: false }, { titulo: "La respuesta buena, que también es bastante larga", ok: true }], locucion: L },
  { tipo: "dato", cifra: "2.000-5.000 €", texto: X, fuente: F, locucion: L },
  { tipo: "barras", titulo: T, barras: [1, 2, 3, 4].map((n) => ({ titulo: I, valor: n * 20, etiqueta: `${n * 2000} euros` })), fuente: F, locucion: L },
  { tipo: "tarjetas", titulo: T, puntos: [{ titulo: I, texto: X, icono: "codigo" }, { titulo: I, texto: X, icono: "equipo" }, { titulo: I, texto: X, icono: "engranaje" }, { titulo: I, texto: X, icono: "bombilla" }], cierre: "candado", locucion: L + " Y otra frase más para que dé tiempo." },
  { tipo: "pasos", titulo: T, pasos: [1, 2, 3, 4].map(() => ({ titulo: I, texto: X })), locucion: L },
  { tipo: "cta", titulo: T, texto: X, boton: "elevatectechlearn.com/auditoria-ia-gratis", locucion: L },
];
const D: ReelScene[] = [
  { tipo: "gancho", titulo: "IA", objeto: "medalla", locucion: "Una idea corta." },
  { tipo: "comparacion", titulo: T, titulo_antes: I, titulo_despues: I, antes: [I, I, I], despues: [I, I, I], locucion: L },
  { tipo: "web", titulo: T, captura: "auditoria-ia", locucion: L },
  { tipo: "frase", titulo: "Una *frase potente* pero larga que ocupa muchas líneas en la pantalla", fuente: F, locucion: L },
  { tipo: "cronologia", titulo: T, hitos: [1, 2, 3, 4].map(() => ({ titulo: I, texto: X })), locucion: L },
  { tipo: "movil", titulo: T, puntos: [1, 2, 3, 4].map(() => ({ titulo: I })), insignia: "En menos de 24 h", locucion: L },
  { tipo: "tarjetas", titulo: T, puntos: [{ titulo: I, texto: X }, { titulo: I, texto: X }, { titulo: I, texto: X }, { titulo: I, texto: X }], locucion: "Muy rápido todo." },
  { tipo: "dato", cifra: "99,9 %", texto: X, fuente: F, locucion: L },
  { tipo: "cta", titulo: "Hablamos", boton: "Escríbenos", locucion: "Escríbenos." },
];

for (const [name, escenas] of [["a", A], ["b", B], ["c", C], ["d", D]] as const) {
  const { errors, warnings } = checkScenes(escenas);
  if (errors.length || warnings.length) console.log(name, errors, warnings);
  const spec: ReelSpec = { titulo: `Muestra ${name}`, caption: "-", escenas };
  const plan = planReel(escenas, escenas.map((s) => {
    const dur = Math.round((s.locucion.length / 15) * 100) / 100;
    return { dur, words: alignWords(s.locucion, [], dur).words };
  }));
  const dir = join(out, name);
  writeComposition(dir, spec, plan, brandBySlug("elevatec"));
  console.log(name, plan.total, "s", plan.scenes.map((s) => `${s.start}:${s.tema}/${s.trans}`).join("  "));
  console.log("revisión:", await localStudio.check(dir, settledTimes(plan)));
  if (process.argv.includes("--revisar")) continue;
  const t = Date.now();
  const r = await hyperframes(["render", dir, "-o", join(out, `${name}.mp4`), "-q", "draft"], 300_000);
  console.log("código", r.code, Math.round((Date.now() - t) / 1000), "s");
  if (r.code) console.log(r.out.slice(-2500));
}
