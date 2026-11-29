// ── Estudio: el chat a un lado y el guion al otro ──
const PART_LABEL = {
  portada: "Portada", lista: "Lista", gancho: "Gancho", chat: "Chat con IA", dato: "Dato", barras: "Barras", tarjetas: "Tarjetas", pasos: "Pasos",
  comparacion: "Antes y después", web: "Nuestra web", movil: "Móvil", frase: "Frase", cronologia: "Cronología", cta: "Cierre",
};
const FIELD_LABEL = {
  antetitulo: "Antetítulo", titulo: "Título", subtitulo: "Subtítulo", texto: "Texto", cifra: "Cifra", fuente: "Fuente (se ve en la pieza)", boton: "Botón", puntos: "Puntos", pasos: "Pasos",
  objeto: "Objeto 3D", clip: "Clip de fondo", captura: "Captura de la web", icono: "Icono", cierre: "Sello final", pregunta: "Pregunta", respuestas: "Respuestas", ok: "Se destaca (si no, se tacha)",
  barras: "Barras", valor: "Valor (tamaño de la barra)", etiqueta: "Etiqueta que se ve", titulo_antes: "Título del «antes»", titulo_despues: "Título del «después»",
  antes: "Antes (uno por línea)", despues: "Después (uno por línea)", insignia: "Insignia", hitos: "Fases o fechas", locucion: "Lo que dice la voz",
};
const DATO_STATE = { respaldado: ["ok", "Respaldado"], no_respaldado: ["bad", "Sin respaldo"], dudoso: ["warn", "Sin confirmar"], sin_revisar: ["warn", "Sin revisar"] };
/** El guion abierto: `spec` es la copia que se edita. */
const DraftUI = { d: null, spec: null, dirty: false, busy: "", part: 0, tab: "guion", proposal: null, versions: null, version: null };
const draftDirty = () => !!DraftUI.d && DraftUI.dirty;
const studioOpen = (id) => state.view === "studio" && !!DraftUI.d && (!id || DraftUI.d.id === id);
const fail = (e) => toast(e.message, true);
/** true si se puede abrir otro guion (no hay cambios o la persona acepta perderlos). */
async function leaveDraft() {
  if (draftDirty() && !(await ask({ title: "Hay cambios sin guardar", text: `Si sigues, se pierden los cambios de «${DraftUI.d.titulo}».`, ok: "Perder los cambios", danger: true }))) return false;
  DraftUI.dirty = false;
  return true;
}
window.addEventListener("beforeunload", (e) => { if (draftDirty()) e.preventDefault(); });

async function loadDrafts() {
  const brand = state.brand;
  const list = await api(`/api/borradores/${brand}`);
  if (brand !== state.brand) return;
  state.drafts = list;
  const btn = document.querySelector('nav button[data-view="pieces"]');
  const n = list.filter((d) => d.estado !== "montando").length;
  btn?.querySelector(".navcount")?.remove();
  if (n) btn?.append(h("span", { class: "navcount", title: `${n} por aprobar`, "aria-label": `${n} por aprobar` }, String(n)));
  for (const d of list) if (d.estado === "montando") watchDraft(d.id);
}

function draftChips(d) {
  const chips = [];
  if (d.estado === "montando") chips.push(h("span", { class: "dchip" }, "Montando…"));
  else if (d.estado === "montado") chips.push(h("span", { class: "dchip ok" }, "Montado"));
  else if (d.estado === "descartado") chips.push(h("span", { class: "dchip" }, "Descartado"));
  else {
    if (d.estado === "error") chips.push(h("span", { class: "dchip bad" }, "No se pudo montar"));
    if (d.problemas) chips.push(h("span", { class: "dchip warn" }, d.problemas === 1 ? "1 aviso" : `${d.problemas} avisos`));
    if (!d.comprobado) chips.push(h("span", { class: "dchip warn" }, "Sin comprobar del todo"));
    else if (!d.problemas) chips.push(h("span", { class: "dchip ok" }, d.datos ? "Datos comprobados" : "Sin datos que comprobar"));
  }
  return chips;
}
const draftSize = (d) => (d.tipo === "reel" ? `Reel · ${d.partes} escenas · unos ${d.duracion} s` : `Carrusel · ${d.partes} slides`);
const draftCard = (d) =>
  h("button", { type: "button", class: "dcard appear", onclick: (ev) => openDraft(d.id, { from: ev.currentTarget }).catch(fail) },
    h("span", { class: "sub" }, draftSize(d)), h("b", {}, d.titulo), h("span", { class: "row" }, ...draftChips(d)), h("span", { class: "sub" }, `Actualizado el ${fullWhen(d.actualizado)}`));

/** Avisa cuando termina el montaje, aunque se esté en otra parte de la página. */
const watching = new Set();
async function watchDraft(id) {
  if (watching.has(id)) return;
  watching.add(id);
  try {
    for (let fails = 0; ; ) {
      await new Promise((r) => setTimeout(r, 2500));
      let d;
      try { d = await api(`/api/borrador/${id}`); fails = 0; } catch (e) { if (++fails > 20) return; continue; }
      if (d.estado === "montando") continue;
      const open = studioOpen(id);
      await loadPieces().catch(() => {});
      if (state.view === "hoy") loadToday().catch(() => {});
      if (d.estado === "montado") {
        toast(`«${d.titulo}» ya está montado`);
        const p = open && (state.pieces || []).find((x) => x.id === d.pieza);
        if (DraftUI.d?.id === id) DraftUI.d = null;
        if (p) showPiece(p, { replace: true, depth: Nav.depth });
      } else if (d.estado === "error") {
        toast(`No se pudo montar «${d.titulo}»`, true);
        if (open) showDraft(d);
      }
      return;
    }
  } finally {
    watching.delete(id);
  }
}

/** Abre un guion en el Estudio, con la conversación en la que se creó. */
async function openDraft(id, opts = {}) {
  const same = DraftUI.d?.id === id && draftDirty();
  if (!same && !(await leaveDraft())) return;
  const d = same ? DraftUI.d : await api(`/api/borrador/${id}`);
  if (d.marca !== state.brand && (state.estado?.marcas || []).some((b) => b.slug === d.marca)) { state.brand = d.marca; $("#brand").value = d.marca; }
  await morph(opts.from, () => {
    showView("studio", { push: false });
    if (NARROW.matches) setStudioChat(false);
    if (!same) showDraft(d, { part: 0, tab: "guion" });
  }, () => $("#studio .stage"));
  if (opts.replace) navReplace({ view: "studio", draft: id }, opts.depth ?? Nav.depth);
  else navPush({ view: "studio", draft: id });
  if (d.estado === "montando") watchDraft(d.id);
  // Con un encargo en marcha se deja la conversación que hay.
  if (!state.polling && state.threadId !== (d.conversacion || null)) {
    if (!d.conversacion || !(await openThread(d.conversacion, { push: false }).then(() => true, () => false))) freshThread();
  }
}
/** Si Musa cambia el guion abierto, se actualiza (o se avisa, si hay cambios a medias). */
async function refreshOpenDraft() {
  const open = DraftUI.d;
  if (!open || DraftUI.busy) return;
  const fresh = await api(`/api/borrador/${open.id}`);
  if (DraftUI.d !== open || DraftUI.busy || (fresh.version === open.version && fresh.estado === open.estado)) return;
  if (DraftUI.dirty || DraftUI.proposal) return toast("Musa ha guardado otra versión de este guion. Copia tus cambios y vuelve a abrirlo antes de guardar.", true);
  showDraft(fresh);
  toast(`Guion actualizado: ahora es la versión ${fresh.version}. Puedes compararla en «Versiones».`);
}

function autoHeight(t) {
  t.style.height = "auto";
  t.style.height = Math.min(t.scrollHeight + 2, 420) + "px";
}

/** Campo del editor. Los valores se escriben en `obj`; `touch` avisa de que hay cambios. */
function draftField(obj, f, touch, redraw, locked) {
  const label = FIELD_LABEL[f.campo] || f.campo;
  if (f.tipo === "lista") {
    const list = Array.isArray(obj[f.campo]) ? obj[f.campo] : (obj[f.campo] = []);
    return h("div", { class: "dform", role: "group", "aria-label": label },
      h("span", { class: "dfield" }, label),
      ...list.map((it, i) =>
        h("div", { class: "ditem" },
          ...f.campos.map((x) => draftField(it, x, touch, redraw, locked)),
          locked || list.length <= 1 ? null : h("div", {}, h("button", { type: "button", class: "dmini", onclick: () => { list.splice(i, 1); touch(); redraw(); } }, `Quitar ${i + 1}`)),
        )),
      locked || list.length >= 4 ? null : h("div", {}, h("button", { type: "button", class: "dmini", onclick: () => { list.push({ titulo: "", ...(f.campos.some((x) => x.tipo === "si_no") ? { ok: true } : {}) }); touch(); redraw(); } }, "+ Añadir")),
    );
  }
  let input;
  if (f.tipo === "si_no") {
    input = h("input", { type: "checkbox", disabled: locked, onchange: (e) => { obj[f.campo] = e.target.checked; touch(); } });
    input.checked = obj[f.campo] === true;
    return h("label", { class: "dfield check" }, input, label);
  }
  if (f.tipo === "opcion") {
    input = h("select", { disabled: locked, onchange: (e) => { obj[f.campo] = e.target.value; touch(); } }, h("option", { value: "" }, "Automático o ninguno"), ...f.opciones.map((o) => h("option", { value: o }, o)));
    input.value = obj[f.campo] ?? "";
  } else if (f.tipo === "largo" || f.tipo === "textos") {
    const isList = f.tipo === "textos";
    input = h("textarea", { rows: isList ? 3 : 2, disabled: locked, oninput: (e) => { obj[f.campo] = isList ? e.target.value.split("\n").map((x) => x.trim()).filter(Boolean) : e.target.value; autoHeight(e.target); touch(); } });
    input.value = isList ? (obj[f.campo] || []).join("\n") : obj[f.campo] ?? "";
    requestAnimationFrame(() => autoHeight(input));
  } else {
    input = h("input", { type: f.tipo === "numero" ? "number" : "text", step: "any", disabled: locked, oninput: (e) => { obj[f.campo] = f.tipo === "numero" && e.target.value !== "" ? Number(e.target.value) : e.target.value; touch(); } });
    input.value = obj[f.campo] ?? "";
  }
  return h("label", { class: "dfield" + (f.campo === "locucion" ? " voice" : "") }, label, input);
}

// ── Comparar textos ──
/** Pasos para ir de `a` a `b`: [" ", x] igual, ["-", x] quitado, ["+", x] añadido. */
function diffList(a, b) {
  const n = a.length, m = b.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { out.push([" ", a[i]]); i++; j++; }
    else if (j >= m || (i < n && L[i + 1][j] >= L[i][j + 1])) out.push(["-", a[i++]]);
    else out.push(["+", b[j++]]);
  }
  return out;
}
const diffText = (a, b) =>
  h("span", {}, ...diffList(a.split(/(\s+)/), b.split(/(\s+)/)).map(([op, t]) => (op === " " ? t : h(op === "+" ? "ins" : "del", {}, t))));
const showValue = (v) => (Array.isArray(v) ? v.map((x) => (x && typeof x === "object" ? Object.entries(x).map(([k, y]) => (y === true ? "✓" : y === false ? "✗" : k === "icono" ? `(${y})` : y)).join(" · ") : x)).join("\n") : v == null ? "" : String(v));
/** Cambios entre dos slides o escenas (o null si son iguales). Cualquiera puede faltar. */
function partDiff(a, b) {
  const rows = [];
  if (a && b && a.tipo !== b.tipo) rows.push(h("div", {}, h("small", {}, "Tipo"), diffText(PART_LABEL[a.tipo] || a.tipo, PART_LABEL[b.tipo] || b.tipo)));
  for (const k of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) {
    if (k === "tipo") continue;
    const x = showValue(a?.[k]), y = showValue(b?.[k]);
    if (x !== y) rows.push(h("div", {}, h("small", {}, FIELD_LABEL[k] || k), diffText(x, y)));
  }
  return rows.length ? rows : null;
}
/** Cambios entre dos guiones, emparejando las partes que no han cambiado. */
function specDiff(from, to, reel) {
  const key = reel ? "escenas" : "slides";
  const unit = reel ? "Escena" : "Slide";
  const out = [];
  for (const [k, label] of [["titulo", "Título interno"], ["caption", "Caption"]]) if ((from[k] || "") !== (to[k] || "")) out.push(h("section", {}, h("b", {}, label), h("div", {}, diffText(from[k] || "", to[k] || ""))));
  const ops = diffList((from[key] || []).map((x) => JSON.stringify(x)), (to[key] || []).map((x) => JSON.stringify(x)));
  let n = 0;
  for (let i = 0; i < ops.length; ) {
    if (ops[i][0] === " ") { n++; i++; continue; }
    const del = [], add = [];
    for (; i < ops.length && ops[i][0] !== " "; i++) (ops[i][0] === "-" ? del : add).push(JSON.parse(ops[i][1]));
    for (let k = 0; k < Math.max(del.length, add.length); k++) {
      if (add[k]) n++;
      const what = !add[k] ? `${unit} quitada` : del[k] ? `${unit} ${n}` : `${unit} ${n} (nueva)`;
      const rows = partDiff(del[k], add[k]);
      if (rows) out.push(h("section", {}, h("b", {}, what), ...rows));
    }
  }
  return out;
}

// ── Vista previa ──
const frameScale = new ResizeObserver((list) => { for (const e of list) e.target.style.setProperty("--s", e.contentRect.width / 1080); });
/** Los clips de fondo se bajan una vez y se pasan al marco, que no puede cargar nada por su cuenta. */
const clipCache = new Map();
const clipBlob = (name) => {
  if (!clipCache.has(name)) clipCache.set(name, fetch(`/clips/${name}.mp4`).then((r) => (r.ok ? r.blob() : Promise.reject(new Error("clip")))).catch((e) => { clipCache.delete(name); throw e; }));
  return clipCache.get(name);
};
const frameWaits = new WeakMap();
window.addEventListener("message", (e) => { if (e.source && e.data?.reel) frameWaits.get(e.source)?.(e.data); });
/**
 * Pone un HTML en un marco aislado (no puede tocar esta página ni la API). El anterior se quita
 * cuando el nuevo ya está listo, para que no parpadee. `onMessage` recibe lo que manda el marco.
 */
function setFrame(box, html, title, onMessage, onSwap) {
  if (box.html === html) return;
  box.html = html;
  const frame = h("iframe", { sandbox: "allow-scripts", tabindex: "-1", title, class: "loading" });
  const swap = () => {
    if (box.html !== html) return frame.remove();
    frame.classList.remove("loading");
    box.querySelectorAll("iframe").forEach((f) => { if (f !== frame) f.remove(); });
    onSwap?.(frame);
  };
  frame.srcdoc = html;
  box.append(frame);
  if (onMessage) frameWaits.set(frame.contentWindow, (msg) => onMessage(msg, frame, swap));
  else frame.addEventListener("load", swap, { once: true });
}

const DISCARD = [
  ["Datos dudosos o incorrectos", true], ["No es nuestro tono", true], ["No engancha o es aburrida", true], ["El diseño no me convence", true],
  ["El tema no interesa ahora", false], ["Está repetida o era una prueba", false],
];
/** Pregunta por qué se descarta. Devuelve {motivo, general, nota} o null si se cancela. */
async function askDiscard(title) {
  let picked = null;
  const note = h("textarea", { rows: 3, maxlength: 600, placeholder: "¿Qué habría que hacer distinto? (opcional)", "aria-label": "Qué habría que hacer distinto" });
  const list = h("div", { class: "reasons", role: "radiogroup", "aria-label": "Motivo" },
    ...DISCARD.map((r) => h("label", {}, h("input", { type: "radio", name: "motivo", onchange: () => { picked = r; } }), h("span", {}, r[0]))));
  const ok = await ask({
    title: `¿Descartar «${title}»?`,
    text: "Desaparecerá de la lista, pero podrás recuperarlo desde su enlace. Si dices por qué, te propondré una regla para que no vuelva a pasar. Tú decides si se guarda.",
    body: [list, note], ok: "Descartar", danger: true,
  });
  if (!ok) return null;
  return { motivo: picked?.[0] || (note.value.trim() ? "Otro motivo" : ""), general: picked ? picked[1] : true, nota: note.value.trim() };
}
/** Propone una regla a partir del descarte y solo la guarda si la persona quiere. */
async function offerRule(draftId, why) {
  if (!why.motivo || (!why.general && !why.nota)) return;
  const { propuesta } = await api("/api/reglas/proponer", { method: "POST", body: JSON.stringify({ guion: draftId, motivo: why.motivo, nota: why.nota }) });
  if (!propuesta) return toast("Ese motivo no da para una regla general, así que no se ha guardado ninguna.");
  const text = h("textarea", { rows: 3, maxlength: 500, "aria-label": "Regla" });
  text.value = propuesta.regla;
  const who = h("select", { "aria-label": "A quién se aplica" }, ...["musa", "pluma", "lupa", "atlas", "todos"].map((a) => h("option", { value: a }, a === "todos" ? "Todo el equipo" : agentOf(a).name)));
  who.value = propuesta.agente;
  const ok = await ask({ title: "¿Guardar esta regla?", text: "Se cumplirá en los próximos encargos. Puedes cambiarla ahora y borrarla cuando quieras en Equipo.", body: [h("label", { class: "dfield" }, "Para", who), text], ok: "Guardar la regla", cancel: "No guardar" });
  if (!ok || !text.value.trim()) return;
  await api("/api/rules", { method: "POST", body: JSON.stringify({ agent: who.value, rule: text.value.trim() }) });
  toast("Regla guardada");
}

function showDraft(d, opts = {}) {
  const box = $("#studio");
  Object.assign(DraftUI, { d, spec: structuredClone(d.spec), dirty: false, busy: "", proposal: null, versions: null, version: null });
  if (opts.part !== undefined) DraftUI.part = opts.part;
  if (opts.tab) DraftUI.tab = opts.tab;
  const spec = DraftUI.spec;
  const reel = d.tipo === "reel";
  const key = reel ? "escenas" : "slides";
  const unit = reel ? "escena" : "slide";
  const parts = spec[key];
  const locked = !["pendiente", "error"].includes(d.estado);
  const rev = d.revision && d.revision.version === d.version ? d.revision : null;
  const current = () => DraftUI.d === d;
  DraftUI.part = Math.max(0, Math.min(DraftUI.part, parts.length - 1));

  // Cabecera
  const saveBtn = h("button", { type: "button", class: "btn light", onclick: () => save() }, "Guardar y comprobar");
  const okBtn = h("button", { type: "button", class: "btn", onclick: () => approve() }, icon("send"), "Aprobar y montar");
  const status = h("div", { class: "sub", role: "status" });
  const chatBtn = h("button", { type: "button", class: "btn light", onclick: () => setStudioChat(!$("#view-studio").classList.contains("withchat")) }, icon("chat"), "Chat");
  chatBtn.id = "studioChatBtn";
  function refresh() {
    saveBtn.disabled = !DraftUI.dirty || !!DraftUI.busy || !!DraftUI.proposal;
    okBtn.disabled = DraftUI.dirty || !!DraftUI.busy || !!DraftUI.proposal;
    okBtn.title = DraftUI.dirty ? "Guarda antes los cambios" : DraftUI.proposal ? "Decide antes qué hacer con la propuesta" : "";
    const secs = reel ? Math.round(parts.reduce((n, e) => n + (e.locucion || "").length, 0) / 15 + 0.5 * parts.length) : 0;
    const text = DraftUI.busy || [DraftUI.dirty ? "Hay cambios sin guardar." : "", reel ? `Duración aproximada: ${secs} s.` : ""].filter(Boolean).join(" ");
    if (status.textContent !== text) status.textContent = text;
    status.classList.toggle("working", !!DraftUI.busy);
    if (DraftUI.busy) side.querySelectorAll("input, textarea, select, button").forEach((x) => (x.disabled = true));
  }
  const touch = () => { DraftUI.dirty = true; refresh(); preview(350); };

  // Escenario: lo que se ve es el guion editado, la propuesta de Musa o una versión anterior.
  function shown() {
    if (DraftUI.tab === "versiones" && DraftUI.version) return { spec: DraftUI.version.spec, tag: `Versión ${DraftUI.version.version}` };
    const p = DraftUI.proposal;
    if (p?.ver) return { spec: { ...spec, [key]: parts.map((x, i) => (i === p.index ? p.part : x)) }, tag: "Propuesta" };
    return { spec, tag: "" };
  }
  const stage = h("div", { class: "stage" + (reel ? " isreel" : "") });
  frameScale.observe(stage);
  const tag = h("span", { class: "stage-tag hidden" });
  const note = h("div", { class: "stage-note hidden", role: "status" });
  const strip = h("div", { class: "strip" + (reel ? " isreel" : ""), role: "group", "aria-label": reel ? "Escenas" : "Slides" });
  stage.append(tag, note);
  let seq = 0, timer = null, data = null, player = null;
  const play = { t: 0, total: 1, on: false };
  const playBtn = h("button", { type: "button", class: "playbtn", onclick: () => tell(play.on ? "pause" : "play") });
  const seek = h("input", { type: "range", min: 0, max: 1, step: 0.05, value: 0, "aria-label": "Momento del reel", oninput: (e) => tell("pause", Number(e.target.value)) });
  const clock = h("span", { class: "sub" });
  const tell = (what, t) => player?.contentWindow?.postMessage({ reel: what, t }, "*");
  function drawPlayer() {
    playBtn.textContent = play.on ? "❚❚" : "▶";
    playBtn.setAttribute("aria-label", play.on ? "Pausar" : "Reproducir la animación");
    seek.max = play.total;
    seek.value = play.t;
    seek.setAttribute("aria-valuetext", `${Math.round(play.t)} de ${Math.round(play.total)} segundos`);
    clock.textContent = `${mmss(Math.floor(play.t))} / ${mmss(Math.round(play.total))}`;
    const now = data?.escenas ? data.escenas.findIndex((s) => play.t < s.fin) : -1;
    [...strip.children].forEach((b, i) => b.classList.toggle("playing", play.on && i === now));
  }
  const rest = () => data?.escenas?.[DraftUI.part]?.reposo ?? 0;
  /** Pide la vista previa de lo que se ve ahora (sin guardar nada). */
  function preview(wait = 0) {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const mine = ++seq;
      const s = shown();
      try {
        const r = await api(`/api/borrador/${d.id}/previa`, { method: "POST", body: JSON.stringify({ spec: s.spec }) });
        if (mine !== seq || !current()) return;
        const first = !data;
        data = r;
        note.classList.add("hidden");
        tag.textContent = s.tag;
        tag.classList.toggle("hidden", !s.tag);
        drawStage(first);
      } catch (e) {
        if (mine !== seq || !current()) return;
        note.textContent = `Todavía no se puede ver: ${e.message}`;
        note.classList.remove("hidden");
      }
    }, wait);
  }
  function drawStage() {
    if (!data) return;
    const n = DraftUI.part;
    if (!reel) {
      const i = Math.min(n, data.html.length - 1);
      setFrame(stage, data.html[i], `Vista previa de la slide ${i + 1}`);
      [...strip.querySelectorAll(".thumb")].forEach((t, k) => { if (data.html[k]) setFrame(t, data.html[k], `Slide ${k + 1}`); });
      return;
    }
    const fresh = data;
    setFrame(stage, data.html, "Vista previa animada del reel", (msg, frame, swap) => {
      if (msg.reel === "error") { note.textContent = "La vista previa ha fallado. Guarda el guion y vuelve a abrirlo."; note.classList.remove("hidden"); return; }
      if (msg.reel === "ready") {
        frame.contentWindow.postMessage({ reel: "pause", t: rest() }, "*");
        for (const c of fresh.clips) clipBlob(c).then((blob) => frame.contentWindow?.postMessage({ reel: "clip", clip: c, blob }, "*"), () => {});
        return setTimeout(swap, 60);
      }
      if (frame !== player) return;
      const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
      Object.assign(play, { t: num(msg.t), on: msg.playing === true });
      drawPlayer();
    }, (frame) => { player = frame; Object.assign(play, { t: rest(), total: fresh.total, on: false }); drawPlayer(); });
    if (player && stage.html === fresh.html) tell("pause", rest());
  }
  function drawStrip() {
    const list = shown().spec[key];
    strip.replaceChildren(...list.map((p, i) =>
      h("button", { type: "button", class: "stripitem", "aria-current": i === DraftUI.part ? "true" : null, "aria-label": `${unit === "slide" ? "Slide" : "Escena"} ${i + 1}: ${PART_LABEL[p.tipo] || p.tipo}`, onclick: () => pick(i) },
        reel ? null : (() => { const t = h("span", { class: "thumb" }); frameScale.observe(t); return t; })(),
        h("span", {}, h("b", {}, String(i + 1)), reel ? PART_LABEL[p.tipo] || p.tipo : null))));
  }
  function pick(i) {
    DraftUI.part = i;
    drawStrip();
    drawStage();
    if (DraftUI.tab === "guion") drawSide();
    strip.children[i]?.focus({ preventScroll: true });
  }

  /** Hace una petición con todo bloqueado. Si falla, deja la pantalla como estaba. */
  async function act(text, job) {
    if (DraftUI.busy) return;
    DraftUI.busy = text;
    refresh();
    try {
      await job();
    } catch (e) {
      toast(e.message, true);
    }
    if (current()) { DraftUI.busy = ""; drawSide(); }
  }
  const put = (action, body, method = "POST") => api(`/api/borrador/${d.id}${action ? "/" + action : ""}`, { method, body: JSON.stringify({ version: d.version, ...body }) });
  const reload = async (fresh) => { if (current()) showDraft(fresh); await loadDrafts(); renderPieces(); };
  const saved = (fresh) => toast(fresh.problemas ? "Guardado, con avisos por revisar" : fresh.comprobado ? "Guardado y comprobado" : "Guardado; falta comprobarlo del todo");
  const save = () => act("Guardando y comprobando los datos…", async () => {
    const fresh = await put("", { spec }, "PUT");
    saved(fresh);
    await reload(fresh);
  });
  const recheck = () => act("Comprobando los datos…", async () => reload(await put("comprobar", {})));
  const approve = async () => {
    const pending = !rev || rev.lupa !== "hecho" || rev.problemas.length > 0;
    const left = !rev?.problemas.length ? "Los datos no se han podido comprobar del todo" : rev.problemas.length === 1 ? "Queda 1 aviso por resolver" : `Quedan ${rev.problemas.length} avisos por resolver`;
    const ok = await ask(pending
      ? { title: "Hay avisos pendientes", text: `${left}. Si lo montas, confirmas que lo has revisado tú.`, ok: "Montarlo igualmente", danger: true }
      : { title: `¿Montar «${d.titulo}»?`, text: reel ? "Tardará entre uno y tres minutos." : "Tardará unos segundos.", ok: "Montar" });
    if (!ok || !current() || DraftUI.dirty) return;
    act("Empezando a montar…", async () => {
      await put("aprobar", { confirmar: pending });
      await reload(await api(`/api/borrador/${d.id}`));
      watchDraft(d.id);
    });
  };
  const discard = async () => {
    const why = await askDiscard(d.titulo);
    if (!why || !current()) return;
    act("Descartando…", async () => {
      await put("descartar", {});
      await reload(await api(`/api/borrador/${d.id}`));
      toast("Guion descartado");
      // La regla se ofrece aparte: si falla, el descarte ya está hecho.
      offerRule(d.id, why).catch(fail);
    });
  };
  const restore = () => act("Recuperando…", async () => { await put("restaurar", {}); await reload(await api(`/api/borrador/${d.id}`)); });

  // Rehacer una parte
  async function redo(instruction) {
    const index = DraftUI.part;
    await act(`Musa está preparando otra versión de la ${unit} ${index + 1}…`, async () => {
      const r = await put("rehacer", { spec, indice: index, instruccion: instruction });
      if (!current()) return;
      DraftUI.proposal = { index, part: r.parte, ver: true, instruction };
      DraftUI.part = index;
      drawStrip();
      preview();
      announce("Musa ha preparado una propuesta");
    });
  }
  function closeProposal(use) {
    const p = DraftUI.proposal;
    DraftUI.proposal = null;
    if (use) { parts[p.index] = p.part; touch(); }
    drawStrip();
    drawSide();
    preview();
  }
  function proposalPanel() {
    const p = DraftUI.proposal;
    const view = (on, text) => h("button", { type: "button", class: p.ver === on ? "on" : "", "aria-pressed": String(p.ver === on), onclick: () => { p.ver = on; drawStrip(); drawSide(); preview(); } }, text);
    return [
      h("h4", {}, avatar("musa", "xs"), `Propuesta para la ${unit} ${p.index + 1}`),
      h("div", { class: "seg small" }, view(false, "Ahora"), view(true, "Propuesta")),
      h("div", { class: "dacts" },
        h("button", { type: "button", class: "btn", onclick: () => closeProposal(true) }, icon("check"), "Usar la propuesta"),
        h("button", { type: "button", class: "btn light", onclick: () => redo(p.instruction) }, "Otra distinta"),
        h("button", { type: "button", class: "btn light", onclick: () => closeProposal(false) }, "Dejarla como está")),
      h("div", { class: "sub" }, "Todavía no se ha guardado nada. Si la usas, los datos se comprueban al guardar."),
      h("div", { class: "diff" }, ...(partDiff(parts[p.index], p.part) || ["No hay diferencias."])),
    ];
  }
  function guionPanel() {
    if (DraftUI.proposal) return proposalPanel();
    const i = DraftUI.part;
    const p = parts[i];
    const changed = () => { touch(); drawStrip(); drawSide(); preview(); };
    const move = (to) => { parts.splice(to, 0, parts.splice(i, 1)[0]); DraftUI.part = to; changed(); };
    const ctl = (text, title, off, fn) => h("button", { type: "button", class: "dmini", title, "aria-label": `${title} la ${unit} ${i + 1}`, disabled: off, onclick: fn }, text);
    const fields = [...(d.campos[p.tipo] || []), ...(reel ? [{ campo: "locucion", tipo: "largo" }] : [])];
    const wish = h("input", { type: "text", maxlength: 600, placeholder: "¿Qué cambiarías? Vacío: otra versión distinta", "aria-label": `Qué cambiarías de la ${unit}` });
    const general = h("details", { class: "dgeneral" }, h("summary", {}, "Caption y título interno"));
    const title = draftField(spec, { campo: "titulo", tipo: "texto" }, touch, () => {}, locked);
    title.firstChild.textContent = "Título interno (no se ve en la pieza)";
    const caption = draftField(spec, { campo: "caption", tipo: "largo" }, touch, () => {}, locked);
    caption.firstChild.textContent = "Caption";
    general.append(h("div", { class: "dform" }, title, caption));
    general.open = !!DraftUI.general;
    general.addEventListener("toggle", () => { DraftUI.general = general.open; general.querySelectorAll("textarea").forEach(autoHeight); });
    return [
      h("header", { class: "parthead" }, h("span", { class: "num" }, String(i + 1)), h("b", {}, PART_LABEL[p.tipo] || p.tipo), h("span", { style: "flex:1" }),
        ...(locked ? [] : [
          ctl("↑", "Subir", i === 0, () => move(i - 1)),
          ctl("↓", "Bajar", i === parts.length - 1, () => move(i + 1)),
          ctl("✕", "Quitar", parts.length <= 3, async () => {
            if (!(await ask({ title: `¿Quitar la ${unit} ${i + 1}?`, text: "Hasta que guardes, puedes recuperarla volviendo a abrir el guion.", ok: "Quitar", danger: true })) || !current()) return;
            parts.splice(i, 1);
            DraftUI.part = Math.min(i, parts.length - 1);
            changed();
          }),
        ])),
      h("div", { class: "dform" }, ...fields.map((f) => draftField(p, f, touch, drawSide, locked))),
      locked ? null : h("form", { class: "redo", onsubmit: (e) => { e.preventDefault(); redo(wish.value.trim()); } },
        h("span", { class: "dfield" }, avatar("musa", "xs"), `Rehacer solo esta ${unit}`),
        h("div", {}, wish, h("button", { type: "submit", class: "btn light" }, icon("spark"), "Proponer"))),
      general,
    ];
  }

  // Datos y avisos
  function datosPanel() {
    const link = (x) => (/^https?:\/\//.test(x.url || "") ? h("a", { href: x.url, target: "_blank", rel: "noreferrer" }, x.titulo || x.url) : x.titulo || "Fuente no encontrada");
    const facts = rev ? rev.datos : d.datos_origen.map((x) => ({ ...x, estado: "sin_revisar" }));
    return [
      h("div", { class: "dstate" }, ...draftChips(d)),
      DraftUI.dirty ? h("div", { class: "sub" }, "Esta comprobación es de la última versión guardada. No incluye los cambios sin guardar.") : null,
      rev?.lupa === "no_pudo" ? h("div", { class: "sub" }, "Lupa no ha podido revisar el sentido de los datos. Lo que ves viene solo de las comprobaciones automáticas.") : null,
      rev?.problemas.length ? h("ul", { class: "dlist" }, ...rev.problemas.map((p) => h("li", {}, h("small", {}, p.donde), p.texto))) : null,
      !locked && (!rev || rev.lupa !== "hecho") ? h("button", { type: "button", class: "btn light", onclick: () => (DraftUI.dirty ? save() : recheck()) }, DraftUI.dirty ? "Guardar y comprobar" : "Comprobar de nuevo") : null,
      h("h4", {}, `Datos y fuentes (${facts.length})`),
      facts.length
        ? h("ul", { class: "dlist" }, ...facts.map((x) => {
            const [cls, text] = DATO_STATE[x.estado] || DATO_STATE.sin_revisar;
            return h("li", {}, h("details", {}, h("summary", {}, h("span", { class: "dchip " + cls }, text), " ", x.dato), h("div", { class: "dquote" }, `«${x.cita}»`), h("div", {}, link(x)), x.motivo ? h("small", {}, x.motivo) : null));
          }))
        : h("div", { class: "sub" }, "No tiene datos con fuente."),
      h("div", { class: "sub" }, "La comprobación reduce errores, pero no los evita todos: lee la pieza antes de aprobarla."),
    ];
  }

  // Versiones
  async function loadVersions() {
    DraftUI.versions = "cargando";
    try {
      const list = await api(`/api/borrador/${d.id}/versiones`);
      if (current()) DraftUI.versions = list;
    } catch (e) {
      toast(e.message, true);
      if (current()) DraftUI.versions = [];
    }
    if (current() && DraftUI.tab === "versiones") drawSide();
  }
  function versionesPanel() {
    if (!DraftUI.versions) loadVersions();
    if (!Array.isArray(DraftUI.versions)) return [h("div", { class: "sub" }, "Cargando las versiones…")];
    const sel = DraftUI.version;
    const items = DraftUI.versions.map((v) =>
      h("button", { type: "button", class: "vitem", "aria-pressed": String(sel?.version === v.version), onclick: () => {
        DraftUI.version = sel?.version === v.version || v.version === d.version ? null : v;
        DraftUI.part = Math.min(DraftUI.part, shown().spec[key].length - 1);
        drawStrip(); drawSide(); preview();
      } },
        avatar(v.editado_por === "usuario" ? "tú" : v.editado_por, "xs"),
        h("span", {}, h("b", {}, `Versión ${v.version}${v.version === d.version ? " (actual)" : ""}`), h("small", {}, `${v.editado_por === "usuario" ? "Tú" : agentOf(v.editado_por).name} · ${fullWhen(v.fecha)}`)),
        v.avisos ? h("span", { class: "dchip warn" }, v.avisos === 1 ? "1 aviso" : `${v.avisos} avisos`) : null));
    const diff = sel ? specDiff(sel.spec, spec, reel) : [];
    return [
      h("div", { class: "vlist" }, ...items),
      !sel
        ? h("div", { class: "sub" }, DraftUI.versions.length > 1 ? "Elige una versión anterior para verla a la izquierda y compararla con la actual." : "Cuando el guion cambie, aquí podrás comparar las versiones y volver a una anterior.")
        : h("div", { class: "diffbox" },
            h("h4", {}, `De la versión ${sel.version} a ${DraftUI.dirty ? "lo que estás editando" : "la actual"}`),
            h("div", { class: "diff" }, ...(diff.length ? diff : ["Los textos son iguales."])),
            locked ? null : h("button", { type: "button", class: "btn light", onclick: async () => {
              if (!(await ask({ title: `¿Volver a la versión ${sel.version}?`, text: `Se guardará como una versión nueva y la ${d.version} seguirá en la lista.${DraftUI.dirty ? " Los cambios sin guardar se perderán." : ""}`, ok: "Volver a esta versión" })) || !current()) return;
              act("Recuperando la versión y comprobando los datos…", async () => {
                const fresh = await put("", { spec: sel.spec, datos: sel.datos }, "PUT");
                saved(fresh);
                await reload(fresh);
              });
            } }, "Volver a esta versión")),
    ];
  }

  const TABS = [["guion", "Guion"], ["datos", "Datos y avisos"], ["versiones", "Versiones"]];
  const tabs = h("div", { class: "stabs", role: "tablist" }, ...TABS.map(([k, label]) => h("button", { type: "button", role: "tab", id: `stab-${k}`, "aria-controls": "spanel", onclick: () => openTab(k), onkeydown: (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    const next = TABS[(TABS.findIndex((x) => x[0] === k) + step + TABS.length) % TABS.length][0];
    openTab(next);
    $(`#stab-${next}`).focus();
  } }, label, k === "datos" && rev?.problemas.length ? h("span", { class: "navcount" }, String(rev.problemas.length)) : null)));
  const panel = h("div", { class: "spanel", id: "spanel", role: "tabpanel" });
  const side = h("div", { class: "sside" }, tabs, panel);
  function openTab(k) {
    const was = shown().spec;
    DraftUI.tab = k;
    DraftUI.part = Math.min(DraftUI.part, shown().spec[key].length - 1);
    drawSide();
    if (shown().spec !== was) { drawStrip(); preview(); }
  }
  function drawSide() {
    for (const [k] of TABS) {
      const on = k === DraftUI.tab;
      const b = tabs.querySelector(`#stab-${k}`);
      b.setAttribute("aria-selected", String(on));
      b.tabIndex = on ? 0 : -1;
      b.disabled = false;
    }
    panel.setAttribute("aria-labelledby", `stab-${DraftUI.tab}`);
    panel.replaceChildren(...{ guion: guionPanel, datos: datosPanel, versiones: versionesPanel }[DraftUI.tab]().filter(Boolean));
    refresh();
  }

  const banner =
    d.estado === "montando" ? h("div", { class: "dbuild sbanner" }, reel ? "Montando el vídeo: voz, animaciones y revisión. Tarda entre uno y tres minutos y puedes seguir con otra cosa." : "Montando las slides…")
    : d.estado === "montado" ? h("div", { class: "sbanner" }, "Este guion ya está montado y no se puede cambiar.", d.pieza ? h("a", { class: "btn", href: `#pieza/${d.marca}/${d.pieza}` }, "Ver la pieza") : null)
    : d.estado === "descartado" ? h("div", { class: "sbanner" }, "Este guion está descartado.", h("button", { type: "button", class: "btn", onclick: restore }, "Recuperar el guion"))
    : d.estado === "error" ? h("div", { class: "sbanner bad" }, d.error || "No se pudo montar.")
    : null;
  box.replaceChildren(
    ...[
      h("div", { class: "shead" },
        h("div", { class: "stitle" }, h("b", {}, d.titulo), h("div", { class: "sub" }, `${draftSize(d)} · versión ${d.version}`)),
        status,
        h("div", { class: "dacts" }, chatBtn, ...(locked ? [] : [h("button", { type: "button", class: "btn light", onclick: discard }, "Descartar"), saveBtn, okBtn]))),
      banner,
      h("div", { class: "sgrid" },
        h("div", { class: "sleft" },
          stage,
          reel ? h("div", { class: "player" }, playBtn, seek, clock) : null,
          reel ? h("div", { class: "sub" }, "Sin voz: los tiempos son aproximados y cambian un poco al montar el vídeo.") : null,
          strip),
        side),
    ].filter(Boolean),
  );
  setStudioChat($("#view-studio").classList.contains("withchat"));
  drawPlayer();
  drawStrip();
  drawSide();
  preview();
}

const NARROW = matchMedia("(max-width: 1099px)");
NARROW.addEventListener("change", () => setStudioChat(!NARROW.matches));
/** Enseña u oculta el chat del Estudio (en el móvil, en lugar del guion). */
function setStudioChat(on) {
  $("#view-studio").classList.toggle("withchat", on);
  $("#studioChatBtn")?.replaceChildren(icon(on ? "layers" : "chat"), !on ? "Ver el chat" : NARROW.matches ? "Ver el guion" : "Ocultar el chat");
}

/** Botones de los guiones que se han preparado en una respuesta de Atlas. */
function draftLinks(m) {
  const list = Array.isArray(m.meta?.drafts) ? m.meta.drafts : [];
  if (!list.length) return null;
  return h("div", { class: "draftlinks" }, ...list.map((d) =>
    h("button", { type: "button", class: "draftlink", onclick: (ev) => openDraft(d.id, { from: ev.currentTarget }).catch(fail) }, icon(d.tipo === "reel" ? "image" : "layers"), h("span", {}, "Abrir el guion en el Estudio", h("small", {}, d.titulo)))));
}
