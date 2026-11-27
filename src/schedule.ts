/**
 * Tareas automáticas: encargos a Atlas que se repiten (cada día, cada semana o cada mes, a una
 * hora de Madrid). El servidor mira cada minuto si toca alguna; si el PC estaba apagado a esa hora,
 * se ejecuta una vez al volver a arrancar.
 */

export type Frequency = "diaria" | "semanal" | "mensual";

export type Task = {
  id: string;
  name: string;
  prompt: string;
  brand: string;
  frequency: Frequency;
  /** 1 = lunes … 7 = domingo (semanal). */
  weekday: number | null;
  /** 1-28 (mensual). */
  monthday: number | null;
  /** "HH:MM", hora de Madrid. */
  time: string;
  enabled: boolean;
  last_run_at: string | null;
  last_thread_id: string | null;
  created_at: string;
};

export type TaskInput = Pick<Task, "name" | "prompt" | "brand" | "frequency" | "weekday" | "monthday" | "time"> & { enabled?: boolean };

export const TZ = "Europe/Madrid";
export const WEEKDAYS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];

export function validateTask(t: TaskInput): string[] {
  const errs: string[] = [];
  if (!t.name?.trim() || t.name.length > 80) errs.push("El nombre tiene que tener entre 1 y 80 caracteres");
  if (!t.prompt?.trim() || t.prompt.length > 3000) errs.push("El encargo tiene que tener entre 1 y 3.000 caracteres");
  if (!["diaria", "semanal", "mensual"].includes(t.frequency)) errs.push("La frecuencia tiene que ser diaria, semanal o mensual");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t.time ?? "")) errs.push("La hora tiene que ir en formato HH:MM");
  if (t.frequency === "semanal" && !(Number.isInteger(t.weekday) && t.weekday! >= 1 && t.weekday! <= 7)) errs.push("Elige el día de la semana");
  if (t.frequency === "mensual" && !(Number.isInteger(t.monthday) && t.monthday! >= 1 && t.monthday! <= 28)) errs.push("Elige un día del mes entre el 1 y el 28");
  return errs;
}

/** Fecha y hora de Madrid de un instante. */
export function madridParts(d: Date): { y: number; m: number; day: number; hh: number; mm: number; weekday: number } {
  const f = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  const wd = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday) + 1;
  return { y: +p.year, m: +p.month, day: +p.day, hh: +p.hour, mm: +p.minute, weekday: wd };
}

/** Instante UTC de una fecha y hora de Madrid (tiene en cuenta el horario de verano). */
export function madridToDate(y: number, m: number, day: number, hh: number, mm: number): Date {
  const guess = Date.UTC(y, m - 1, day, hh, mm);
  // Diferencia entre la hora de Madrid y UTC en ese momento (1 o 2 horas).
  const p = madridParts(new Date(guess));
  const asUtc = Date.UTC(p.y, p.m - 1, p.day, p.hh, p.mm);
  const offset = asUtc - guess;
  return new Date(guess - offset);
}

function matches(t: Pick<Task, "frequency" | "weekday" | "monthday">, day: { day: number; weekday: number }): boolean {
  if (t.frequency === "diaria") return true;
  if (t.frequency === "semanal") return day.weekday === t.weekday;
  return day.day === t.monthday;
}

/** La última vez que tocaba la tarea, a esta hora o antes. Null si no tocó en los últimos 32 días. */
export function lastOccurrence(t: Pick<Task, "frequency" | "weekday" | "monthday" | "time">, now: Date): Date | null {
  const [hh, mm] = t.time.split(":").map(Number);
  const today = madridParts(now);
  for (let back = 0; back <= 32; back++) {
    // Mediodía de Madrid de ese día, para no tropezar con el cambio de hora.
    const noon = madridToDate(today.y, today.m, today.day, 12, 0);
    const d = madridParts(new Date(noon.getTime() - back * 86_400_000));
    if (!matches(t, d)) continue;
    const at = madridToDate(d.y, d.m, d.day, hh, mm);
    if (at.getTime() <= now.getTime()) return at;
  }
  return null;
}

/** La próxima vez que toca, para enseñarla en la web. */
export function nextOccurrence(t: Pick<Task, "frequency" | "weekday" | "monthday" | "time">, now: Date): Date | null {
  const [hh, mm] = t.time.split(":").map(Number);
  const today = madridParts(now);
  for (let ahead = 0; ahead <= 32; ahead++) {
    const noon = madridToDate(today.y, today.m, today.day, 12, 0);
    const d = madridParts(new Date(noon.getTime() + ahead * 86_400_000));
    if (!matches(t, d)) continue;
    const at = madridToDate(d.y, d.m, d.day, hh, mm);
    if (at.getTime() > now.getTime()) return at;
  }
  return null;
}

/** ¿Toca ejecutarla ya? Sí, si su última cita es posterior a la última ejecución (o a su creación). */
export function isDue(t: Task, now: Date): boolean {
  if (!t.enabled) return false;
  const last = lastOccurrence(t, now);
  if (!last) return false;
  const since = Date.parse(t.last_run_at ?? t.created_at);
  return last.getTime() > since;
}

export function describeSchedule(t: Pick<Task, "frequency" | "weekday" | "monthday" | "time">): string {
  if (t.frequency === "diaria") return `Cada día a las ${t.time}`;
  if (t.frequency === "semanal") return `Cada ${WEEKDAYS[(t.weekday ?? 1) - 1]} a las ${t.time}`;
  return `El día ${t.monthday} de cada mes a las ${t.time}`;
}

/** Tareas con las que empieza el equipo (se crean una sola vez, en una base nueva). */
export const DEFAULT_TASKS: TaskInput[] = [
  {
    name: "Resumen semanal de novedades",
    prompt:
      "Resumen semanal para empezar la semana: pide a Radar las 5 novedades de IA, tecnología y marketing más importantes de los últimos 7 días para nuestra marca (con fecha, medio y enlace, y por qué nos importan) y después pide a Musa 3 ideas de contenido para esta semana basadas en ellas. Entrégalo breve: primero las novedades, luego las ideas.",
    brand: "",
    frequency: "semanal",
    weekday: 1,
    monthday: null,
    time: "08:00",
  },
  {
    name: "Informe mensual de la cuenta",
    prompt:
      "Informe mensual: pide a Cifra la evolución de nuestra cuenta de Instagram en el último mes frente al mes anterior, cómo vamos frente a los referentes que seguimos y el gasto de IA de los agentes del mes. Cierra con 3 recomendaciones concretas para el mes que empieza.",
    brand: "",
    frequency: "mensual",
    weekday: null,
    monthday: 1,
    time: "09:00",
  },
];
