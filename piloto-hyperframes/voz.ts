// Genera las cuatro frases del piloto con la misma voz cedar que usan los reels actuales.
import { openaiSpeaker, runTool } from "../src/reels.ts";
const frases = [
  "La IA no te cree a ti. Cree a tus reseñas.",
  "Solo el catorce coma tres por ciento de las fuentes que consultan los modelos es tuya.",
  "El resto es de terceros: reseñas, prensa y webs que no controlas.",
  "Pide tu auditoría de IA gratis. Informe en menos de veinticuatro horas.",
];
const speak = openaiSpeaker(runTool);
for (const [i, f] of frases.entries()) {
  const out = `reel/voz/${i + 1}.wav`;
  await speak(f, out);
  console.log(out, (await runTool("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out])).trim());
}
