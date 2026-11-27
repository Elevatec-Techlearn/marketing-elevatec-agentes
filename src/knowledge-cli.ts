import { parseArgs } from "node:util";
import { brandBySlug } from "./config.ts";
import { importWebsite, loadKnowledge, searchKnowledge } from "./knowledge.ts";

/**
 * Biblioteca de conocimiento desde la terminal:
 *   npm run biblioteca -- importar                 (relee la web de la marca y sustituye los web-*.md)
 *   npm run biblioteca -- listar
 *   npm run biblioteca -- buscar "precio auditoría"
 *   --marca <slug> para otra marca (por defecto, la interna).
 */

const { values, positionals } = parseArgs({ allowPositionals: true, options: { marca: { type: "string" } } });
const brand = brandBySlug(values.marca);
const [cmd, ...rest] = positionals;

if (cmd === "importar") {
  console.log(`Importando ${brand.web} …`);
  const r = await importWebsite(brand);
  console.log(`${r.pages} páginas importadas en conocimiento/${brand.slug}/`);
  for (const e of r.errors) console.log("  no se pudo leer " + e);
} else if (cmd === "listar") {
  for (const d of loadKnowledge(brand.slug)) console.log(`${d.file.padEnd(40)} ${String(d.text.length).padStart(6)} car.  ${d.title}`);
} else if (cmd === "buscar" && rest.length) {
  for (const h of searchKnowledge(loadKnowledge(brand.slug), rest.join(" "))) console.log(`── ${h.documento} (${h.fuente ?? "sin fuente"})\n${h.texto}\n`);
} else {
  console.error('Uso: npm run biblioteca -- importar | listar | buscar "texto"  [--marca slug]');
  process.exit(1);
}
