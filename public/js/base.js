const $ = (s) => document.querySelector(s);
const state = { estado: null, threads: [], threadId: null, polling: null, brand: "" };

function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === "class") el.className = v;
    else if (k === "style") el.setAttribute("style", v);
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

/** Texto con los enlaces clicables, sin interpretar HTML (el contenido viene de la IA y de Instagram). */
function linkify(text) {
  const frag = document.createDocumentFragment();
  String(text).split(/(https?:\/\/[^\s)]+)/g).forEach((part, i) => {
    frag.append(i % 2 ? h("a", { href: part, target: "_blank", rel: "noreferrer" }, part.replace(/^https?:\/\/(www\.)?/, "")) : part);
  });
  return frag;
}

let toastTimer;
function toast(msg, bad) {
  const t = $("#toast");
  t.setAttribute("role", bad ? "alert" : "status");
  t.textContent = msg;
  t.className = bad ? "bad" : "";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("hidden"), Math.max(5000, String(msg).length * 70));
}

/** Dice algo a los lectores de pantalla sin enseñarlo. */
function announce(text) {
  const el = $("#announcer");
  if (el.textContent !== text) el.textContent = text;
}

/**
 * Pregunta en una ventana de la página. Devuelve true o false. `body` son elementos que van
 * debajo del texto (la ventana no se puede cerrar por accidente si tienen algo escrito).
 */
function ask({ title, text, body = [], ok = "Aceptar", cancel = "Cancelar", danger = false }) {
  return new Promise((resolve) => {
    const before = document.activeElement;
    const el = h("dialog", { class: "ask", "aria-labelledby": "askTitle" },
      h("form", { method: "dialog" },
        h("h3", { id: "askTitle" }, title), text ? h("p", {}, text) : null, ...body,
        h("div", { class: "dacts" },
          h("button", { type: "button", class: "btn light", onclick: () => el.close() }, cancel),
          h("button", { type: "submit", value: "ok", class: "btn" + (danger ? " danger" : "") }, ok))));
    el.addEventListener("click", (e) => { if (e.target === el && !body.length) el.close(); });
    el.addEventListener("close", () => {
      el.remove();
      if (before?.isConnected) before.focus?.({ preventScroll: true });
      resolve(el.returnValue === "ok");
    });
    document.body.append(el);
    el.showModal();
    // En las acciones delicadas, el foco empieza en «Cancelar».
    (body.length ? el.querySelector("textarea, input, select") : danger ? el.querySelector(".btn.light") : el.querySelector("[type=submit]"))?.focus();
  });
}

const REDUCED = matchMedia("(prefers-reduced-motion: reduce)");
/**
 * Convierte la tarjeta pulsada en lo que se abre (View Transitions). Sin soporte, sin tarjeta o con
 * «reducir movimiento», hace el cambio sin más.
 */
async function morph(from, update, target) {
  if (!from?.isConnected || !document.startViewTransition || REDUCED.matches || document.hidden) return update();
  let to = null;
  from.style.viewTransitionName = "pieza";
  const vt = document.startViewTransition(async () => {
    from.style.viewTransitionName = "";
    await update();
    to = target();
    if (to) to.style.viewTransitionName = "pieza";
  });
  vt.ready.catch(() => {});
  vt.finished.catch(() => {}).finally(() => { if (to) to.style.viewTransitionName = ""; });
  return vt.updateCallbackDone;
}

/** Título claro de una conversación: «Reel: cómo saber…» en vez de «Hazme un reel listo para…». */
function threadName(title, full = false) {
  const raw = String(title || "").replace(/^⏱\s*/, "").trim();
  const m = raw.match(/^(?:hazme|haz|crea|prepara|quiero|escribe)\s+un[ao]?\s+(reel|carrusel|post de linkedin|caption)(?:\s+(?:corto|corta|nuevo|breve))?(?:\s+listo para publicar)?(?:,[^,]{0,30},)?\s+(?:sobre|que (?:explique|cuente|compare|enseñe)|de|con)\s+(.{6,})$/i);
  const text = m ? `${m[1][0].toUpperCase()}${m[1].slice(1).replace("linkedin", "LinkedIn")}: ${m[2]}` : raw.replace(/^(?:p[ií]dele a \p{L}+ |dame |dime )/iu, "");
  const out = text.charAt(0).toUpperCase() + text.slice(1);
  return !full && raw.length >= 80 && !/[.!?…]$/.test(out) ? `${out}…` : out;
}

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { "Content-Type": "application/json" }, ...opts });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Error " + res.status);
  return data;
}

/** Iconos de trazo (SVG fijo, sin contenido externo). */
const ICONS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  send: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  download: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v4M8 21h8"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-4.5-4.5L7 20"/>',
  insta: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="0.8" fill="currentColor"/>',
  team: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.5a5 5 0 0 1 5.5 5"/>',
  pulse: '<path d="M3 12h4l2.5-6 5 12 2.5-6H21"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2.5"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  trend: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  back: '<path d="M19 12H5"/><path d="m11 6-6 6 6 6"/>',
  home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v10h13V10"/><path d="M10 20v-6h4v6"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v11h14V9M10 13h4"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  coin: '<circle cx="12" cy="12" r="9"/><path d="M15 8.6c-.8-.7-1.8-1-3-1-1.700 0-3 .8-3 2.200 0 3 6 1.500 6 4.400 0 1.400-1.300 2.200-3 2.200-1.200 0-2.300-.4-3-1.100M12 6v12"/>',
  alert: '<path d="M12 4 2.500 20h19L12 4Z"/><path d="M12 10v4M12 17v.2"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
};
function icon(name) {
  const span = document.createElement("span");
  span.className = "ico";
  // Solo SVG fijos de esta tabla: no entra contenido de fuera.
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ""}</svg>`;
  return span;
}
const initials = (name) => String(name || "?").normalize("NFD").replace(/[\u0300-\u036f]/g, "").slice(0, 2);
// ── Avatares de los agentes, estilo muñeco (SVG fijo dibujado aquí, sin contenido externo) ──
const MII = {
  atlas: {
    skin: "#F2C9A0", body: "#1F2A44",
    hair: '<path d="M28 44 C27 25 38 17 51 17 C64 17 74 25 72 42 C68 32 60 28 52 29 C44 29 35 33 30 41 Z" fill="#3B2A20"/>',
    extra: '<path d="M43 73 L50 84 L57 73 Z" fill="#fff"/><path d="M48.4 76 L51.6 76 L53.4 90 L50 95 L46.6 90 Z" fill="#1E90FF"/>',
  },
  lince: {
    skin: "#E8B892",
    hair: '<path d="M30 46 C28 36 31 32 35 34 L33 46 Z M70 46 C72 36 69 32 65 34 L67 46 Z" fill="#1A1A1A"/>',
    extra: '<path d="M27 38 C27 21 38 14 50 14 C62 14 73 21 73 38 Z" fill="#E1306C"/><path d="M50 34 L86 36 Q89 40 82 41 L50 39 Z" fill="#B81E52"/><circle cx="50" cy="16" r="3" fill="#B81E52"/><rect x="42" y="26" width="16" height="7" rx="3.5" fill="#fff" opacity=".9"/>',
  },
  musa: {
    skin: "#F5D0B5",
    back: '<path d="M23 50 C21 27 34 17 50 17 C66 17 79 27 77 50 C79 64 75 77 70 82 L30 82 C25 77 21 64 23 50 Z" fill="#6B3E2E"/>',
    hair: '<path d="M29 41 C31 26 42 21 50 21 C58 21 69 26 71 41 C64 32 56 30 50 31 C44 30 36 32 29 41 Z" fill="#6B3E2E"/>',
    extra: '<ellipse cx="44" cy="20" rx="21" ry="7" fill="#8B5CF6"/><circle cx="44" cy="12" r="2.6" fill="#8B5CF6"/><circle cx="29" cy="57" r="2.4" fill="#F2B705"/><circle cx="71" cy="57" r="2.4" fill="#F2B705"/>',
  },
  pluma: {
    skin: "#C98E66",
    back: '<circle cx="50" cy="15" r="9" fill="#2B1B14"/>',
    hair: '<path d="M29 43 C28 27 39 20 50 20 C61 20 72 27 71 43 C66 32 58 28 50 28 C42 28 34 32 29 43 Z" fill="#2B1B14"/>',
    extra: '<circle cx="42" cy="47" r="6.2" fill="none" stroke="#5B3A1A" stroke-width="1.8"/><circle cx="58" cy="47" r="6.2" fill="none" stroke="#5B3A1A" stroke-width="1.8"/><path d="M48 47 L52 47" stroke="#5B3A1A" stroke-width="1.8"/><g transform="rotate(-35 72 34)"><rect x="69" y="22" width="5" height="22" rx="1" fill="#F59E0B"/><path d="M69 44 L71.5 49 L74 44 Z" fill="#F5D0B5"/><rect x="69" y="21" width="5" height="3" fill="#E11D48"/></g>',
  },
  radar: {
    skin: "#8D5B3E",
    hair: '<path d="M29 41 C29 27 39 21 50 21 C61 21 71 27 71 41 C66 31 58 28 50 28 C42 28 34 31 29 41 Z" fill="#111"/>',
    extra: '<path d="M25 47 C25 18 75 18 75 47" fill="none" stroke="#14B8A6" stroke-width="5" stroke-linecap="round"/><rect x="20" y="40" width="10" height="15" rx="4" fill="#0F766E"/><rect x="70" y="40" width="10" height="15" rx="4" fill="#0F766E"/><path d="M71 54 Q66 64 56 62" fill="none" stroke="#0F766E" stroke-width="2"/><circle cx="55" cy="62" r="2.2" fill="#0F766E"/>',
  },
  brujula: {
    skin: "#EBC4A0",
    hair: '<path d="M29 46 L31 36 L35 40 Z M71 46 L69 36 L65 40 Z" fill="#7A4B2A"/>',
    extra: '<ellipse cx="50" cy="29" rx="31" ry="6" fill="#065F46"/><path d="M34 29 C34 13 66 13 66 29 Z" fill="#10B981"/><rect x="34" y="23" width="32" height="4" fill="#065F46"/><path d="M43 60 Q50 66 57 60 Q50 70 43 60 Z" fill="#7A4B2A" opacity=".85"/>',
  },
  cifra: {
    skin: "#F0C8A8",
    hair: '<path d="M29 41 C29 25 40 19 52 20 C63 21 72 28 71 41 C66 30 52 27 42 31 C37 33 32 36 29 41 Z" fill="#8A8F99"/>',
    extra: '<rect x="35" y="42" width="13" height="9" rx="2.5" fill="none" stroke="#1F2937" stroke-width="1.8"/><rect x="52" y="42" width="13" height="9" rx="2.5" fill="none" stroke="#1F2937" stroke-width="1.8"/><path d="M48 46 L52 46" stroke="#1F2937" stroke-width="1.8"/>',
  },
  lupa: {
    skin: "#D9A27E",
    back: '<path d="M66 28 C84 28 86 52 77 64 C75 50 71 41 63 36 Z" fill="#B5452B"/>',
    hair: '<path d="M29 43 C28 26 39 19 50 19 C62 19 72 26 71 43 C64 30 54 27 46 29 C38 31 32 35 29 43 Z" fill="#B5452B"/>',
    extra: '<circle cx="58" cy="47" r="8.5" fill="rgba(255,255,255,.28)" stroke="#DC2626" stroke-width="2.6"/><path d="M64 53 L73 63" stroke="#7F1D1D" stroke-width="3.4" stroke-linecap="round"/>',
  },
};

/** SVG del muñeco de un agente (cabeza grande, ojos de punto, sonrisa, pelo y su detalle). */
function miiSvg(slug) {
  const m = MII[slug];
  if (!m) return "";
  const color = agentOf(slug).color;
  const body = m.body || color;
  return `<svg viewBox="9 7 82 82" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
${m.back || ""}
<path d="M14 104 C14 80 31 71 50 71 C69 71 86 80 86 104 Z" fill="${body}"/>
<path d="M14 104 C14 80 31 71 50 71 C69 71 86 80 86 104 Z" fill="#000" opacity=".08"/>
<rect x="44" y="64" width="12" height="10" rx="4" fill="${m.skin}"/>
<circle cx="29" cy="49" r="4.6" fill="${m.skin}"/><circle cx="71" cy="49" r="4.6" fill="${m.skin}"/>
<ellipse cx="50" cy="46" rx="21.5" ry="24" fill="${m.skin}"/>
${m.hair || ""}
<path d="M38.5 40.5 Q42 38.6 45.5 40.5 M54.5 40.5 Q58 38.6 61.5 40.5" fill="none" stroke="#2A1D16" stroke-width="1.6" stroke-linecap="round" opacity=".75"/>
<g class="eyes"><ellipse cx="42" cy="47" rx="2.5" ry="3.3" fill="#1D1D1F"/><ellipse cx="58" cy="47" rx="2.5" ry="3.3" fill="#1D1D1F"/>
<circle cx="42.8" cy="45.9" r=".8" fill="#fff"/><circle cx="58.8" cy="45.9" r=".8" fill="#fff"/></g>
<circle cx="36.5" cy="54" r="3.4" fill="#FF6B6B" opacity=".22"/><circle cx="63.5" cy="54" r="3.4" fill="#FF6B6B" opacity=".22"/>
<path d="M44.5 56.5 Q50 61.5 55.5 56.5" fill="none" stroke="#7A3B2E" stroke-width="1.9" stroke-linecap="round"/>
${m.extra || ""}
</svg>`;
}


/**
 * Muñeco de cuerpo entero (viewBox 100×160) con piezas animables por CSS: cuerpo que respira,
 * cabeza que se inclina, ojos que parpadean, brazos y un portátil que aparece al trabajar.
 */
function miiFigure(slug) {
  const m = MII[slug];
  if (!m) return "";
  const color = agentOf(slug).color;
  const body = m.body || color;
  const pants = slug === "atlas" ? "#1F2A44" : "#2B3445";
  const delay = (Object.keys(MII).indexOf(slug) * 0.37).toFixed(2);
  return `<svg viewBox="0 0 100 160" xmlns="http://www.w3.org/2000/svg" class="fig" style="--d:${delay}s" aria-hidden="true">
<ellipse class="fshadow" cx="50" cy="151" rx="21" ry="4.5" fill="#000" opacity=".35"/>
<g class="fbody">
  <g class="legs">
    <rect x="38" y="108" width="10.5" height="36" rx="5" fill="${pants}"/><rect x="51.5" y="108" width="10.5" height="36" rx="5" fill="${pants}"/>
    <ellipse cx="42.5" cy="145" rx="8.5" ry="4.6" fill="#1D1D1F"/><ellipse cx="57.5" cy="145" rx="8.5" ry="4.6" fill="#1D1D1F"/>
  </g>
  <g class="arm arm-l"><rect x="23.5" y="76" width="10.5" height="33" rx="5.2" fill="${body}"/><rect x="23.5" y="76" width="10.5" height="33" rx="5.2" fill="#000" opacity=".1"/><circle cx="28.7" cy="110" r="5.2" fill="${m.skin}"/></g>
  <path d="M31.5 113 L31.5 83 C31.5 74.5 40 70 50 70 C60 70 68.5 74.5 68.5 83 L68.5 113 Z" fill="${body}"/>
  <rect x="44" y="64" width="12" height="10" rx="4" fill="${m.skin}"/>
  <g class="fhead">
    ${m.back || ""}
    <circle cx="29" cy="49" r="4.6" fill="${m.skin}"/><circle cx="71" cy="49" r="4.6" fill="${m.skin}"/>
    <ellipse cx="50" cy="46" rx="21.5" ry="24" fill="${m.skin}"/>
    ${m.hair || ""}
    <path d="M38.5 40.5 Q42 38.6 45.5 40.5 M54.5 40.5 Q58 38.6 61.5 40.5" fill="none" stroke="#2A1D16" stroke-width="1.6" stroke-linecap="round" opacity=".75"/>
    <g class="eyes"><ellipse cx="42" cy="47" rx="2.5" ry="3.3" fill="#1D1D1F"/><ellipse cx="58" cy="47" rx="2.5" ry="3.3" fill="#1D1D1F"/><circle cx="42.8" cy="45.9" r=".8" fill="#fff"/><circle cx="58.8" cy="45.9" r=".8" fill="#fff"/></g>
    <circle cx="36.5" cy="54" r="3.4" fill="#FF6B6B" opacity=".22"/><circle cx="63.5" cy="54" r="3.4" fill="#FF6B6B" opacity=".22"/>
    <path class="mouth" d="M44.5 56.5 Q50 61.5 55.5 56.5" fill="none" stroke="#7A3B2E" stroke-width="1.9" stroke-linecap="round"/>
    ${m.extra || ""}
  </g>
  <g class="arm arm-r"><rect x="66" y="76" width="10.5" height="33" rx="5.2" fill="${body}"/><rect x="66" y="76" width="10.5" height="33" rx="5.2" fill="#000" opacity=".1"/><circle cx="71.3" cy="110" r="5.2" fill="${m.skin}"/></g>
  <g class="laptop">
    <path d="M30 96 L34 79 L66 79 L70 96 Z" fill="#64748B"/>
    <path d="M34.5 94 L37.5 81.5 L62.5 81.5 L65.5 94 Z" fill="#7FD8FF"/>
    <path d="M38 85 H52 M38 88.5 H58 M38 92 H48" stroke="#0B3B5A" stroke-width="1.3" stroke-linecap="round" opacity=".7"/>
    <rect x="26" y="95.5" width="48" height="4.5" rx="2" fill="#CBD5E1"/>
  </g>
</g>
</svg>`;
}

function avatar(slug, size = "") {
  const a = agentOf(slug);
  const title = a.name + (a.role ? " · " + a.role : "");
  if (!MII[slug]) return h("span", { class: "av " + size, style: `--c:${a.color}`, title }, initials(a.name));
  const face = h("span", { class: "face" });
  face.innerHTML = miiSvg(slug); // SVG fijo de esta página
  return h("span", { class: "av mii " + size, style: `--c:${a.color};--d:${(Object.keys(MII).indexOf(slug) * 0.61).toFixed(2)}s`, title }, face);
}

const agentOf = (slug) => (state.estado?.agentes || []).find((a) => a.slug === slug) || { name: slug, color: "#64748B", role: "" };
const num = (n) => (n == null ? "—" : Number(n).toLocaleString("es-ES"));
const pct = (n) => (n == null ? "—" : (n * 100).toLocaleString("es-ES", { maximumFractionDigits: 2 }) + " %");
const day = (iso) => (iso ? new Date(iso).toLocaleDateString("es-ES") : "—");
