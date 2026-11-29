import type { SlotCell } from "./instagram-analysis.ts";
import type { IgProfile, RunSummary, Snapshot } from "./store.ts";

/** Cálculos para los gráficos de Instagram y Seguimiento. No usan IA: solo los datos guardados. */

const MADRID_DAY = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Madrid" });
export const madridDay = (iso: string | Date) => MADRID_DAY.format(new Date(iso));
const DAY = 86_400_000;

/** Valor por debajo del cual queda la parte `q` de la lista (0,5 = mediana). Null si está vacía. */
export function quantile(values: number[], q: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const low = Math.floor(pos);
  return s[low] + (s[Math.min(low + 1, s.length - 1)] - s[low]) * (pos - low);
}

/** Principio del periodo: los últimos `days` días de Madrid, incluido hoy. */
export function periodStart(days: number, now = new Date()): string {
  const first = madridDay(new Date(Date.parse(`${madridDay(now)}T12:00:00Z`) - (days - 1) * DAY));
  // La medianoche de Madrid es a las 22:00 o las 23:00 UTC del día anterior, según la época.
  for (const hour of [22, 23]) {
    const at = new Date(Date.parse(`${first}T00:00:00Z`) - (24 - hour) * 3_600_000);
    if (madridDay(at) === first) return at.toISOString();
  }
  return `${first}T00:00:00.000Z`;
}

export type DayStat = { dia: string; encargos: number; fallidos: number; coste_usd: number; mediana_ms: number | null };

/** Resumen de los encargos del periodo (`runs` ya viene filtrado por fechas). */
export function runBoard(runs: RunSummary[], days: number, now = new Date()) {
  const duration = (r: RunSummary) => (r.status === "done" && r.completed_at ? Date.parse(r.completed_at) - Date.parse(r.created_at) : null);
  const times = (list: RunSummary[]) => list.map(duration).filter((x): x is number => x != null && x >= 0);
  const byDay = new Map<string, RunSummary[]>();
  for (const r of runs) byDay.set(madridDay(r.created_at), [...(byDay.get(madridDay(r.created_at)) ?? []), r]);
  const noon = Date.parse(`${madridDay(now)}T12:00:00Z`);
  let por_dia: DayStat[] = Array.from({ length: days }, (_, i) => {
    const dia = madridDay(new Date(noon - (days - 1 - i) * DAY));
    const list = byDay.get(dia) ?? [];
    return { dia, encargos: list.length, fallidos: list.filter((r) => r.status === "failed").length, coste_usd: list.reduce((n, r) => n + r.cost_usd, 0), mediana_ms: quantile(times(list), 0.5) };
  });
  // Los días anteriores al primer encargo no dicen nada: se quitan, dejando al menos una semana.
  const first = por_dia.findIndex((d) => d.encargos);
  por_dia = por_dia.slice(Math.max(0, Math.min(first < 0 ? days : first, days - 7)));
  const done = runs.filter((r) => r.status === "done");
  return {
    por_dia,
    terminados: done.length,
    en_curso: runs.filter((r) => r.status === "running").length,
    mediana_ms: quantile(times(runs), 0.5),
    p90_ms: quantile(times(runs), 0.9),
    revision: {
      a_la_primera: done.filter((r) => r.review && !r.review.corrected && !r.review.skipped).length,
      corregidas: done.filter((r) => r.review?.corrected).length,
      sin_revisar: done.filter((r) => !r.review || (r.review.skipped && !r.review.corrected)).length,
    },
  };
}

/** Un perfil con lo que necesitan sus gráficos. `snaps` viene del más reciente al más antiguo. */
export function profileCard(p: IgProfile, snaps: Snapshot[], horario: SlotCell[], opts: { own: boolean; demo: boolean }) {
  const historico = [...snaps].reverse().flatMap((s) => (s.followers_count == null ? [] : [{ fecha: s.taken_on, seguidores: s.followers_count }]));
  const last = historico.at(-1);
  const limit = last ? new Date(Date.parse(last.fecha) - 30 * DAY).toISOString().slice(0, 10) : "";
  const base = historico.filter((x) => x.fecha <= limit).at(-1);
  return {
    ...p,
    historico,
    // Sin un dato de hace 30 días o más no se puede decir cuánto ha cambiado.
    cambio: last && base ? { desde: base.fecha, seguidores: last.seguidores - base.seguidores } : null,
    horario,
    propia: opts.own,
    demo: opts.demo,
  };
}
