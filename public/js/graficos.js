// ── Gráficos de la página: HTML y SVG propios, sin librerías. Los textos van siempre como texto. ──

/** Bocadillo con el valor exacto al pasar el ratón o al llegar con el teclado. */
const ChartTip = {
  el: null,
  show(target, value, label) {
    this.el ??= h("div", { class: "ctip", "aria-hidden": "true" });
    // Dentro de una ventana abierta, para que no quede detrás.
    const home = target.closest("dialog") || document.body;
    if (this.el.parentNode !== home) home.append(this.el);
    this.el.replaceChildren(h("b", {}, value), h("span", {}, label));
    this.el.classList.add("show");
    const r = target.getBoundingClientRect();
    const w = this.el.offsetWidth, hpx = this.el.offsetHeight;
    const above = r.top - hpx - 8;
    this.el.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
    this.el.style.top = `${above > 8 ? above : r.bottom + 8}px`;
  },
  hide() { this.el?.classList.remove("show"); },
};
document.addEventListener("scroll", () => ChartTip.hide(), true);
/** Añade el bocadillo a una marca del gráfico. `focus`: también con el teclado. */
function withTip(el, value, label, focus = true) {
  el.addEventListener("pointerenter", () => ChartTip.show(el, value, label));
  el.addEventListener("pointerleave", () => ChartTip.hide());
  if (focus) {
    if (el.tagName !== "BUTTON") { el.tabIndex = 0; el.setAttribute("role", "img"); el.setAttribute("aria-label", `${label}: ${value}`); }
    el.addEventListener("focus", () => ChartTip.show(el, value, label));
    el.addEventListener("blur", () => ChartTip.hide());
  }
  return el;
}

/** Tarjeta de un gráfico, con título, explicación y los controles que cambian lo que se ve. */
const chartCard = (title, sub, body, { cls = "", controls = null } = {}) =>
  h("section", { class: "chart " + cls }, h("header", {}, h("div", {}, h("h3", {}, title), sub ? h("p", {}, sub) : null), controls), ...[body].flat());

/** Botones para elegir qué se mide. */
const measurePicker = (label, options, value, onpick) =>
  h("div", { class: "seg small", role: "group", "aria-label": label }, ...options.map(([k, text]) =>
    h("button", { type: "button", class: k === value ? "on" : "", "aria-pressed": String(k === value), onclick: () => onpick(k) }, text)));

/** Los mismos datos en una tabla, para quien no pueda o no quiera usar el gráfico. */
const dataTable = (heads, rows) =>
  h("details", { class: "cdata" }, h("summary", {}, "Ver los datos en una tabla"),
    h("div", { class: "cscroll", tabindex: "0", role: "region", "aria-label": "Tabla de datos" }, h("table", {}, h("thead", {}, h("tr", {}, ...heads.map((x) => h("th", { scope: "col" }, x)))), h("tbody", {}, ...rows.map((r) => h("tr", {}, ...r.map((x) => h("td", {}, x))))))));

/** Barras horizontales: [{lead, name, value, text, note, on}]. `lead` es un icono o avatar. */
function barList(items, { max } = {}) {
  const top = max ?? Math.max(0, ...items.map((x) => x.value || 0));
  return h("ul", { class: "bars" }, ...items.map((x) =>
    h("li", { class: x.muted ? "muted" : "" }, x.lead || null,
      h("div", { class: "bar-main" },
        h("div", { class: "bar-top" }, h("span", {}, x.name), h("b", {}, x.text)),
        h("div", { class: "bar-track" }, x.value > 0 && top > 0 ? h("i", { style: `width:${Math.max(0.6, (x.value / top) * 100)}%` }) : null),
        x.note ? h("small", {}, x.note) : null))));
}

/** Número redondo igual o mayor que `v`, para el eje. */
function niceMax(v) {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 1.2, 1.6, 2, 3, 4, 5, 6, 8, 10].map((n) => n * p).find((n) => n >= v * 0.999);
}

/** Columnas por día: [{label, tip, parts: [{value, cls}], text}]. */
function columns(items, { format, integer = false }) {
  const total = (x) => x.parts.reduce((n, p) => n + (p.value || 0), 0);
  let top = niceMax(Math.max(0, ...items.map(total)));
  if (integer) top = Math.max(2, Math.ceil(top / 2) * 2);
  const best = items.reduce((a, b) => (total(b) > total(a) ? b : a), items[0]);
  const every = Math.ceil(items.length / 8);
  return h("div", { class: "cols" },
    h("div", { class: "cols-axis", "aria-hidden": "true" }, ...[1, 0.5, 0].map((k) => h("span", {}, format(top * k)))),
    h("div", { class: "cols-plot" },
      h("div", { class: "cols-bars" }, ...items.map((x) => {
        const value = total(x);
        return withTip(
          h("div", { class: "col" }, h("div", { class: "col-fill", style: `height:${(value / top) * 100}%` },
            (items.length <= 10 || x === best) && value ? h("em", {}, x.cap ?? x.text) : null,
            ...x.parts.filter((p) => p.value > 0).map((p) => h("i", { class: p.cls || "", style: `flex:${p.value}` })))),
          x.text, x.tip);
      })),
      h("div", { class: "cols-x", "aria-hidden": "true" }, ...items.map((x, i) => h("span", {}, (items.length - 1 - i) % every === 0 ? x.label : "")))));
}

/** Línea de evolución: [{date, value}]. Con `full`, lleva ejes y bocadillo en cada punto. */
function lineChart(points, { full = false, format = num, label = "" } = {}) {
  if (points.length < 2) return h("p", { class: "sub" }, "Todavía no hay histórico: se guarda un dato cada día que se actualiza la cuenta.");
  const xs = points.map((p) => Date.parse(p.date)), ys = points.map((p) => p.value);
  const lo = Math.min(...ys), hi = Math.max(...ys);
  // Si no cambia, se dibuja plana por el centro.
  const pad = (hi - lo) * 0.12 || Math.max(1, Math.abs(hi) * 0.02);
  const min = lo - pad, max = hi + pad;
  const X = (i) => ((xs[i] - xs[0]) / (xs.at(-1) - xs[0] || 1)) * 100;
  const Y = (i) => 100 - ((ys[i] - min) / (max - min)) * 100;
  const line = points.map((_, i) => `${i ? "L" : "M"}${X(i).toFixed(2)} ${Y(i).toFixed(2)}`).join("");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  for (const [d, cls] of [[`${line}L100 100L0 100Z`, "area"], [line, "line"]]) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    path.setAttribute("class", cls);
    svg.append(path);
  }
  const end = h("i", { class: "dot-end", style: `left:100%;top:${Y(points.length - 1)}%` });
  const short = (d) => new Date(`${d}T12:00:00`).toLocaleDateString("es-ES", { day: "numeric", month: "short" });
  const text = `${label}: de ${format(ys[0])} el ${short(points[0].date)} a ${format(ys.at(-1))} el ${short(points.at(-1).date)}`;
  if (!full) return h("div", { class: "spark", role: "img", "aria-label": text }, svg, end);
  const cursor = h("i", { class: "cross hidden" }), dot = h("i", { class: "dot-end hidden" });
  const plot = h("div", { class: "lplot", role: "img", "aria-label": text, onpointermove: (e) => {
    const r = plot.getBoundingClientRect();
    const at = ((e.clientX - r.left) / r.width) * 100;
    const i = points.reduce((best, _, k) => (Math.abs(X(k) - at) < Math.abs(X(best) - at) ? k : best), 0);
    cursor.style.left = dot.style.left = `${X(i)}%`;
    dot.style.top = `${Y(i)}%`;
    cursor.classList.remove("hidden");
    dot.classList.remove("hidden");
    ChartTip.show(dot, format(ys[i]), short(points[i].date));
  }, onpointerleave: () => { cursor.classList.add("hidden"); dot.classList.add("hidden"); ChartTip.hide(); } }, svg, cursor, end, dot);
  return [
    h("div", { class: "lchart" }, h("div", { class: "lnums", "aria-hidden": "true" }, h("span", {}, format(hi)), h("span", {}, format(lo))), plot,
      h("div", { class: "ldates", "aria-hidden": "true" }, h("span", {}, short(points[0].date)), h("span", {}, short(points.at(-1).date)))),
    dataTable(["Fecha", label], points.map((p) => [short(p.date), format(p.value)])),
  ];
}

/** Coloca cada etiqueta junto a su punto sin pisar otras. Si no cabe, se queda en el bocadillo. */
function placeLabels(plot) {
  const area = plot.getBoundingClientRect();
  if (!area.width) return;
  const dots = [...plot.querySelectorAll(".sc-dot")];
  const taken = dots.map((d) => [d, d.querySelector("i").getBoundingClientRect()]);
  const hits = (a, b) => a.left < b.right + 2 && a.right > b.left - 2 && a.top < b.bottom && a.bottom > b.top;
  for (const d of [...dots].sort((a, b) => b.classList.contains("own") - a.classList.contains("own"))) {
    const text = d.querySelector("span");
    if (!text) continue;
    const fits = ["right", "left", "top", "bottom"].some((side) => {
      text.className = side;
      const r = text.getBoundingClientRect();
      return r.left >= area.left && r.right <= area.right && r.top >= area.top - 8 && r.bottom <= area.bottom && !taken.some(([owner, box]) => owner !== d && hits(r, box));
    });
    if (fits) taken.push([null, text.getBoundingClientRect()]);
    else text.className = "gone";
  }
}
const labelPlacer = new ResizeObserver((list) => { for (const e of list) placeLabels(e.target); });

/** Fondo de una celda: más azul cuanto mayor es `k` (de 0 a 1). El texto se lee siempre. */
const heat = (k) => `background:color-mix(in srgb, var(--c1) ${Math.round(6 + Math.max(0, Math.min(1, k)) * 44)}%, var(--card))`;

/** Barra partida: [{name, value, cls}]. */
function splitBar(parts) {
  const total = parts.reduce((n, p) => n + p.value, 0);
  const share = (v) => `${Math.round((v / total) * 100)} %`;
  return h("div", { class: "split" },
    h("div", { class: "split-bar" }, ...parts.filter((p) => p.value > 0).map((p) => withTip(h("span", { class: p.cls, style: `flex:${p.value}` }, p.value / total > 0.14 ? share(p.value) : null), `${p.value} (${share(p.value)})`, p.name))),
    h("ul", { class: "legend" }, ...parts.map((p) => h("li", {}, h("i", { class: p.cls }), p.name, h("b", {}, String(p.value))))));
}

/** Anillo con un porcentaje (de 0 a 1). */
function ring(value) {
  const el = h("span", { class: "ring", "aria-hidden": "true" });
  el.innerHTML = '<svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="15.5"/><circle class="fill" cx="18" cy="18" r="15.5" pathLength="100"/></svg>'; // SVG fijo
  el.querySelector(".fill").style.strokeDasharray = `${Math.max(0, Math.min(1, value)) * 100} 100`;
  return el;
}

/** Tarjeta con una cifra: icono (o anillo), valor, qué es y una nota. */
const kpi = (lead, label, value, note) => h("div", { class: "kpi" }, typeof lead === "string" ? h("span", { class: "kpi-ic" }, icon(lead)) : lead, h("div", {}, h("span", {}, label), h("b", {}, value), note ? h("small", {}, note) : null));

/** Cabecera de una sección: un agente, el titular, el resumen y lo que haga falta debajo. */
function pageHero(slug, gesture, title, text, ...extra) {
  const figure = h("div", { class: "tfig " + gesture, "aria-hidden": "true" });
  figure.innerHTML = miiFigure(slug); // SVG fijo de esta página
  return h("div", { class: "thero" }, figure, h("div", { class: "thello" }, h("h2", {}, title), h("p", {}, text), ...extra));
}

/** Ficha que entra por la derecha. Se cierra con Esc, al pulsar fuera o al cambiar de sección. */
function openSheet(title, ...nodes) {
  closeSheet();
  const before = document.activeElement;
  const close = h("button", { type: "button", class: "backbtn", "aria-label": "Cerrar", onclick: () => el.close() }, "✕");
  const el = h("dialog", { class: "sheet", "aria-labelledby": "sheetTitle" }, h("div", { class: "sheet-in" }, h("div", { class: "sheet-head" }, h("h2", { id: "sheetTitle", tabindex: "-1" }, title), close), ...nodes.filter(Boolean)));
  el.addEventListener("click", (e) => { if (e.target === el) el.close(); });
  el.addEventListener("close", () => {
    ChartTip.hide();
    el.remove();
    if (before?.isConnected) before.focus({ preventScroll: true });
    // Si se cierra con la X o Esc, se quita también su paso del historial.
    if (Nav.sheetPopped) Nav.sheetPopped = false;
    else if (history.state?.sheet) { Nav.sheetBack = true; history.back(); }
  });
  document.body.append(el);
  el.showModal();
  // La ficha es un paso del historial: «atrás» la cierra sin salir de la sección.
  if (!Nav.restoring) history.pushState({ ...history.state, sheet: true }, "", location.href);
  $("#sheetTitle").focus();
  return el;
}
function closeSheet() { document.querySelector("dialog.sheet[open]")?.close(); }
