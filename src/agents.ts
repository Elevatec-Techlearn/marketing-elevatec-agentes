/**
 * Equipo de agentes de marketing. Atlas es la mano derecha: recibe los encargos, los reparte
 * entre los especialistas y responde. Cada agente se identifica por su nombre.
 * Aquí solo está la ficha (también la usa la web local); prompts y herramientas, en engine.ts.
 */

export const SPECIALISTS = ["lince", "musa", "pluma", "radar", "brujula", "cifra"] as const;
export type Specialist = (typeof SPECIALISTS)[number];
export type AgentSlug = "atlas" | Specialist;

/** Lupa no recibe encargos: revisa la respuesta final de Atlas antes de entregarla. */
export type CardSlug = AgentSlug | "lupa";

export type AgentCard = { slug: CardSlug; name: string; role: string; description: string; color: string };

export const AGENT_ROSTER: AgentCard[] = [
  {
    slug: "atlas",
    name: "Atlas",
    role: "Mano derecha",
    description: "Recibe tus encargos, los reparte entre el equipo y te devuelve una respuesta clara.",
    color: "#0A5BD6",
  },
  {
    slug: "lince",
    name: "Lince",
    role: "Instagram",
    description: "Analiza perfiles business y creator, sus publicaciones, formatos y hashtags con la API oficial de Meta.",
    color: "#E1306C",
  },
  {
    slug: "musa",
    name: "Musa",
    role: "Ideas de contenido",
    description: "Convierte lo que funciona en Instagram y las noticias del sector en ideas de reels, carruseles y posts.",
    color: "#8B5CF6",
  },
  {
    slug: "pluma",
    name: "Pluma",
    role: "Copy",
    description: "Escribe captions, posts de LinkedIn y newsletters con el tono de la marca.",
    color: "#F59E0B",
  },
  {
    slug: "radar",
    name: "Radar",
    role: "Competencia y novedades IA",
    description: "Lee los medios de IA, tecnología y marketing, y las webs de la competencia, y resume lo que importa.",
    color: "#14B8A6",
  },
  {
    slug: "brujula",
    name: "Brújula",
    role: "SEO/GEO",
    description: "Audita páginas web y comprueba si los motores de IA recomiendan a la marca.",
    color: "#10B981",
  },
  {
    slug: "cifra",
    name: "Cifra",
    role: "Métricas",
    description: "Sigue la evolución de la cuenta de Instagram de la marca, la compara con la competencia y controla el gasto de IA.",
    color: "#64748B",
  },
  {
    slug: "lupa",
    name: "Lupa",
    role: "Control de calidad",
    description: "Revisa cada respuesta antes de entregártela: datos que salgan de los informes, reglas de la marca y nada cortado. Si falla, se la devuelve a Atlas.",
    color: "#DC2626",
  },
];

/** Quién puede tener reglas aprendidas: cualquier agente, Lupa o todos a la vez. */
export const RULE_TARGETS: string[] = ["todos", "atlas", ...SPECIALISTS, "lupa"];

export function agentCard(slug: string): AgentCard {
  return AGENT_ROSTER.find((a) => a.slug === slug) ?? { slug: "atlas", name: slug, role: "", description: "", color: "#64748B" };
}
