import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Source } from "./radar.ts";

/** Marcas (config/marcas.json) y fuentes de Radar (config/radar-fuentes.json). */

export type BrandKit = {
  tone?: string;
  style_notes?: string;
  audience_language?: string;
  hashtags?: string;
  handles?: string;
  playbook?: string;
};

export type Brand = {
  slug: string;
  name: string;
  interna: boolean;
  /** Usuario de Instagram de la marca, sin @. */
  instagram: string | null;
  web: string | null;
  /** Cómo puede aparecer la marca en una respuesta de un motor de IA. */
  nombres_en_ia: string[];
  kit: BrandKit;
};

export const ROOT = fileURLToPath(new URL("..", import.meta.url));

function readJson<T>(rel: string): T {
  return JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8")) as T;
}

export function loadBrands(): Brand[] {
  return readJson<Brand[]>("config/marcas.json");
}

export function brandBySlug(slug: string | null | undefined): Brand {
  const brands = loadBrands();
  const b = brands.find((x) => x.slug === slug) ?? brands.find((x) => x.interna) ?? brands[0];
  if (!b) throw new Error("No hay ninguna marca en config/marcas.json");
  return b;
}

export function loadSources(): Source[] {
  return readJson<Source[]>("config/radar-fuentes.json");
}
