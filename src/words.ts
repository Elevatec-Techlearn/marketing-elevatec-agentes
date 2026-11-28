/**
 * Sincronización de los reels: convierte los números hablados en cifras para los subtítulos,
 * reparte los tiempos medidos en la voz entre las palabras del guion y decide en qué palabra
 * aparece cada elemento de la escena.
 */

/** Palabra de subtítulo con su tiempo dentro de la frase (s). */
export type Word = { text: string; start: number; end: number };
export type Heard = { word: string; start: number; end: number };

const norm = (t: string) =>
  t
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]/gu, "");

const UNITS: Record<string, number> = { cero: 0, un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9 };
const TEENS: Record<string, number> = {
  diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
  veinte: 20, veintiun: 21, veintiuno: 21, veintiuna: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25,
  veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29,
};
const TENS: Record<string, number> = { treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90 };
const HUNDREDS: Record<string, number> = {
  cien: 100, ciento: 100, doscientos: 200, doscientas: 200, trescientos: 300, trescientas: 300, cuatrocientos: 400, cuatrocientas: 400,
  quinientos: 500, quinientas: 500, seiscientos: 600, seiscientas: 600, setecientos: 700, setecientas: 700, ochocientos: 800,
  ochocientas: 800, novecientos: 900, novecientas: 900,
};

/** Número menor de 1.000 que empieza en la posición `i`: [valor, palabras que ocupa], o null. */
function below1000(w: string[], i: number): [number, number] | null {
  let k = i;
  let value = 0;
  if (w[k] in HUNDREDS) value += HUNDREDS[w[k++]];
  if (w[k] in TEENS) value += TEENS[w[k++]];
  else if (w[k] in TENS) {
    value += TENS[w[k++]];
    if (w[k] === "y" && UNITS[w[k + 1]] > 0) {
      value += UNITS[w[k + 1]];
      k += 2;
    }
  } else if (w[k] in UNITS && (k === i || UNITS[w[k]] > 0)) value += UNITS[w[k++]];
  return k > i ? [value, k - i] : null;
}

/** Número entero hablado (hasta 999.999) en la posición `i`. */
function spoken(w: string[], i: number): [number, number] | null {
  const head = w[i] === "mil" ? ([1, 0] as [number, number]) : below1000(w, i);
  if (!head) return null;
  if (w[i + head[1]] !== "mil") return head;
  const tail = below1000(w, i + head[1] + 1);
  return [head[0] * 1000 + (tail?.[0] ?? 0), head[1] + 1 + (tail?.[1] ?? 0)];
}

const thousands = (n: number) => (n >= 10000 ? String(n).replace(/\B(?=(\d{3})+$)/g, ".") : String(n));

/**
 * Parte la frase en palabras de subtítulo. Los números hablados mayores de 10, con decimales o en
 * tanto por ciento pasan a cifras; `span` dice cuántas palabras del guion ocupa cada una.
 */
export function captionTokens(text: string): { text: string; span: number }[] {
  const raw = text.trim().split(/\s+/).filter(Boolean);
  const w = raw.map(norm);
  // Un signo al final de una palabra corta el número: «uno: veinte» no es un solo número.
  const closed = (from: number, count: number) => raw.slice(from, from + count - 1).some((t) => /[.,;:!?…»)]$/.test(t));
  const out: { text: string; span: number }[] = [];
  for (let i = 0; i < raw.length; ) {
    const n = spoken(w, i);
    if (n) {
      let span = n[1];
      let label = thousands(n[0]);
      let convert = n[0] > 10 && !(span === 1 && ["mil", "ciento"].includes(w[i]));
      const dec = w[i + span] === "coma" ? below1000(w, i + span + 1) : null;
      if (dec) {
        // «coma cero cinco» se lee cifra a cifra.
        const zero = w[i + span + 1] === "cero" ? below1000(w, i + span + 2) : null;
        label += zero ? `,0${zero[0]}` : `,${dec[0]}`;
        span += 1 + dec[1] + (zero ? zero[1] : 0);
        convert = true;
      }
      if (w[i + span] === "por" && ["ciento", "cien"].includes(w[i + span + 1])) {
        label += " %";
        span += 2;
        convert = true;
      }
      if (convert && !closed(i, span)) {
        const pre = raw[i].match(/^[^\p{L}\p{N}]+/u)?.[0] ?? "";
        const post = raw[i + span - 1].match(/[^\p{L}\p{N}]+$/u)?.[0] ?? "";
        out.push({ text: pre + label + post, span });
        i += span;
        continue;
      }
    }
    out.push({ text: raw[i], span: 1 });
    i++;
  }
  return out;
}

/** Dos palabras se parecen lo bastante como para ser la misma («cree» y «crea»). */
function similar(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  if (/\d/.test(a + b)) return false;
  const n = Math.min(a.length, b.length);
  const stem = Math.max(3, n - 2);
  return n >= 4 && Math.abs(a.length - b.length) <= 4 && a.slice(0, stem) === b.slice(0, stem);
}

/**
 * Reparte los tiempos de las palabras oídas entre las del guion. Las que coinciden sirven de ancla
 * y las demás se reparten entre anclas según su longitud. `match` (0–1) dice cuánto del guion se ha
 * reconocido: si es bajo, la voz no ha dicho lo que debía.
 */
export function alignWords(text: string, heard: Heard[], dur: number): { words: Word[]; match: number } {
  const tokens = captionTokens(text);
  const a = tokens.map((t) => norm(t.text));
  // El reconocedor separa a veces «14», «,3» y «%»: se juntan antes de comparar.
  const b: Heard[] = [];
  for (const h of heard) {
    const word = h.word.trim();
    const prev = b.at(-1);
    if (prev && /^[,.]\d/.test(word) && /\d$/.test(prev.word)) b[b.length - 1] = { word: prev.word + word, start: prev.start, end: h.end };
    else if (prev && word.startsWith("%")) b[b.length - 1] = { ...prev, end: h.end };
    else if (norm(word)) b.push({ word, start: h.start, end: h.end });
  }
  const bn = b.map((h) => norm(h.word));
  const n = a.length;
  const m = bn.length;
  const lcs = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) lcs[i][j] = Math.max(lcs[i + 1][j], lcs[i][j + 1], similar(a[i], bn[j]) ? 1 + lcs[i + 1][j + 1] : 0);

  const words: (Word | null)[] = new Array(n).fill(null);
  let hits = 0;
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (similar(a[i], bn[j]) && lcs[i][j] === 1 + lcs[i + 1][j + 1]) {
      words[i] = { text: tokens[i].text, start: b[j].start, end: b[j].end };
      hits++;
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) i++;
    else j++;
  }
  // Un número pesa según las palabras que se dicen, no según las cifras que se ven.
  const weight = (t: { text: string; span: number }) => (t.span > 1 ? t.span * 5 : t.text.length + 1);
  for (let i = 0; i < n; ) {
    if (words[i]) {
      i++;
      continue;
    }
    let k = i;
    while (k < n && !words[k]) k++;
    const from = i ? words[i - 1]!.end : 0;
    const to = Math.max(from, k < n ? words[k]!.start : dur);
    const total = tokens.slice(i, k).reduce((s, t) => s + weight(t), 0);
    let at = from;
    for (; i < k; i++) {
      const len = ((to - from) * weight(tokens[i])) / total;
      words[i] = { text: tokens[i].text, start: at, end: at + len };
      at += len;
    }
  }
  const r = (x: number) => Math.round(Math.min(dur, Math.max(0, x)) * 100) / 100;
  return { words: (words as Word[]).map((x) => ({ text: x.text, start: r(x.start), end: r(x.end) })), match: n ? hits / n : 1 };
}

/** Grupos de subtítulo: como mucho 5 palabras y 24 caracteres, cortando en los signos. */
export function captionGroups(words: Word[]): Word[][] {
  const groups: Word[][] = [];
  let cur: Word[] = [];
  const size = (g: Word[]) => g.reduce((s, x) => s + x.text.length + 1, -1);
  const flush = () => {
    if (cur.length) groups.push(cur);
    cur = [];
  };
  for (const w of words) {
    if (cur.length && (cur.length >= 5 || size([...cur, w]) > 24)) flush();
    cur.push(w);
    if (/[.:!?…]$/.test(w.text) || (/[,;]$/.test(w.text) && cur.length > 1)) flush();
  }
  flush();
  // Una palabra suelta se une al grupo anterior si cabe y no empieza frase nueva.
  for (let i = groups.length - 1; i > 0; i--) {
    const prev = groups[i - 1];
    if (groups[i].length === 1 && !/[.:!?…]$/.test(prev.at(-1)!.text) && size([...prev, ...groups[i]]) <= 26) groups.splice(i - 1, 2, [...prev, ...groups[i]]);
  }
  return groups;
}

const STOP = new Set([
  "para", "como", "pero", "esta", "este", "esto", "todo", "toda", "todos", "todas", "cada", "sobre", "desde", "hasta", "entre",
  "porque", "cuando", "donde", "tiene", "tienes", "hacer", "puede", "puedes",
]);

/**
 * Momento en que aparece cada elemento: cuando la voz dice una palabra de su texto (en orden).
 * Los que no se nombran se reparten entre los demás. Siempre quedan en orden, con al menos `gap`
 * segundos entre ellos (menos si no caben), el primero como tarde en `first` y el último en
 * `limit`: es mejor que algo entre un poco antes de oírse que una pantalla vacía o sin tiempo de leer.
 */
export function cueTimes(labels: string[], words: Word[], dur: number, opts: { gap?: number; first?: number; limit?: number } = {}): number[] {
  const n = labels.length;
  if (!n) return [];
  const cues: (number | null)[] = new Array(n).fill(null);
  let from = 0;
  labels.forEach((label, i) => {
    const parts = label.split(/\s+/).map(norm).filter(Boolean);
    const keys = parts.filter((k) => !STOP.has(k) && (/\d/.test(k) || k.length >= 4 || parts.length === 1));
    for (let k = from; k < words.length; k++) {
      const w = norm(words[k].text);
      if (!STOP.has(w) && keys.some((key) => similar(key, w))) {
        cues[i] = words[k].start;
        from = k + 1;
        return;
      }
    }
  });
  const last = Math.max(0.2, dur * 0.85);
  for (let i = 0; i < n; ) {
    if (cues[i] != null) {
      i++;
      continue;
    }
    let k = i;
    while (k < n && cues[k] == null) k++;
    const a = i ? cues[i - 1]! : null;
    const b = k < n ? cues[k]! : null;
    const count = k - i;
    for (let j = 0; j < count; j++) {
      if (a == null && b == null) cues[i + j] = Math.min(0.3, dur * 0.1) + (last * j) / n;
      else if (a == null) cues[i + j] = (b! * (j + 0.5)) / (count + 0.5);
      else cues[i + j] = a + ((Math.max(a, b ?? last) - a) * (j + 1)) / (count + (b == null ? 0.5 : 1));
    }
    i = k;
  }
  const limit = Math.max(0.1 * n, opts.limit ?? dur - 0.25);
  const step = Math.min(opts.gap ?? 0.45, limit / n);
  const out = cues as number[];
  out[0] = Math.min(out[0], opts.first ?? Infinity);
  for (let i = 1; i < n; i++) out[i] = Math.max(out[i], out[i - 1] + step);
  // Si el último se va del final, se empujan hacia atrás los que haga falta.
  let max = limit;
  for (let i = n - 1; i >= 0; i--) {
    out[i] = Math.max(0, Math.min(out[i], max));
    max = out[i] - step;
  }
  return out.map((x) => Math.round(x * 100) / 100);
}
