// ── Piezas ──
const pieceUrl = (p, file) => `/piezas/${p.marca}/${p.id}/${file}`;
/** Imagen pequeña para las listas (la grande solo al abrir la pieza). */
const thumbUrl = (p, file) => (/\.png$/.test(file) ? `/piezas/${p.marca}/${p.id}/mini/${file}` : pieceUrl(p, file));
const mmss = (secs) => `${Math.floor(secs / 60)}:${String(Math.round(secs % 60)).padStart(2, "0")}`;
const brandHandle = () => {
  const b = (state.estado?.marcas || []).find((x) => x.slug === state.brand);
  return b?.instagram ? b.instagram : (b?.name || "marca").toLowerCase();
};
const brandInitial = () => ((state.estado?.marcas || []).find((x) => x.slug === state.brand)?.name || "E").slice(0, 1);
const copyCaption = (p) => navigator.clipboard.writeText(p.caption).then(() => toast("Caption copiado"), () => toast("No se pudo copiar", true));

/** Caption con hashtags, menciones y enlaces resaltados (texto escapado, sin HTML). */
function captionNodes(text) {
  const frag = document.createDocumentFragment();
  String(text).split(/(#[\p{L}\p{N}_]+|@[\w.]+|https?:\/\/\S+)/u).forEach((part, i) => {
    if (i % 2 === 0) frag.append(part);
    else if (part.startsWith("http")) frag.append(h("a", { href: part, target: "_blank", rel: "noreferrer" }, part.replace(/^https?:\/\/(www\.)?/, "")));
    else frag.append(h("span", { class: part.startsWith("#") ? "ctag" : "cmention" }, part));
  });
  return frag;
}
/** El caption pegado a su pieza, como debajo de una publicación de Instagram. */
const zipUrl = (p) => `/api/piezas/${p.marca}/${p.id}/zip`;
function captionBlock(p, clamp) {
  const body = h("div", { class: "post-cap" + (clamp ? " clamp" : "") }, h("b", {}, brandHandle()), " ", captionNodes(p.caption));
  const more = clamp ? h("button", { type: "button", class: "linkbtn", onclick: (ev) => { const open = body.classList.toggle("clamp"); ev.currentTarget.textContent = open ? "ver más" : "ver menos"; } }, "ver más") : null;
  const all = clamp && p.tipo !== "reel" ? h("a", { class: "chipbtn", href: zipUrl(p), download: `${p.id}.zip`, title: "Descargar todas las slides y el caption en un ZIP" }, icon("download"), "Descargar") : null;
  return [body, h("div", { class: "post-actions" }, more, h("span", { style: "flex:1" }), all, h("button", { type: "button", class: "chipbtn", onclick: () => copyCaption(p) }, icon("copy"), "Copiar caption"))];
}

const saved = (key, ok, other) => { try { const v = localStorage.getItem(key); return ok.includes(v) ? v : other; } catch { return other; } };
const remember = (key, v) => { try { localStorage.setItem(key, v); } catch {} };
state.pieceTab = "guion";
state.pieceType = saved("piezasTipo", ["todo", "carrusel", "reel"], "todo");
state.pieceOrder = saved("piezasOrden", ["asc", "desc"], "desc");
state.pieceSearch = "";
async function loadPieces() {
  const brand = state.brand;
  const [list, discarded] = await Promise.all([api(`/api/piezas/${brand}`), api(`/api/borradores/${brand}?estado=descartado`), loadDrafts()]);
  if (brand !== state.brand) return;
  state.pieces = list;
  state.discarded = discarded;
  renderPieces();
}
const TZM = "Europe/Madrid";
const dayKey = (iso) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: TZM });
const fullWhen = (iso) => new Date(iso).toLocaleString("es-ES", { timeZone: TZM, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
/** «Hoy · viernes, 28 de noviembre», «Ayer · …» o «jueves, 20 de noviembre de 2026». */
function dayLabel(key) {
  const today = dayKey(new Date().toISOString());
  const yest = dayKey(new Date(Date.now() - 86_400_000).toISOString());
  const d = new Date(key + "T12:00:00");
  const long = d.toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long", year: key.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric" });
  return key === today ? `Hoy · ${long}` : key === yest ? `Ayer · ${long}` : long.charAt(0).toUpperCase() + long.slice(1);
}
const PTABS = [["guion", "Por aprobar", "spark"], ["lista", "Listas", "image"], ["publicada", "Publicadas", "check"], ["archivada", "Archivo", "archive"]];
const PEMPTY = {
  lista: ["No hay piezas listas", "Aquí aparecen las piezas ya montadas que todavía no has publicado."],
  publicada: ["Todavía no hay piezas publicadas", "Cuando publiques una, ábrela y pulsa «Ya la he publicado». Así sabrás qué ha salido y cuándo."],
  archivada: ["El archivo está vacío", "Aquí van las piezas archivadas y los guiones descartados. No se borra nada y puedes recuperarlos cuando quieras."],
};
/** Cambia el estado de varias piezas y vuelve a cargar la lista. */
async function setPieceState(list, body, message) {
  try {
    for (const p of list) await api(`/api/piezas/${p.marca}/${p.id}/estado`, { method: "PUT", body: JSON.stringify(body) });
    toast(message);
  } catch (e) {
    fail(e);
  }
  await loadPieces().catch(fail);
}
function renderPieces() {
  // La barra se queda puesta para no perder el foco al escribir en el buscador.
  const root = $("#pieces");
  if (!root.firstChild) root.append(pieceBar(), h("div", { id: "pieceList" }));
  const list = state.pieces || [];
  // Se cuentan como en la lista: una por grupo de versiones (y en el Archivo, también los guiones descartados).
  const count = (k) => (k === "guion" ? (state.drafts || []).length : new Set(list.filter((p) => p.estado === k).map((p) => p.grupo)).size + (k === "archivada" ? (state.discarded || []).length : 0));
  root.querySelectorAll(".seg [data-tab]").forEach((b) => {
    const on = b.dataset.tab === state.pieceTab;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
    b.querySelector(".count").textContent = String(count(b.dataset.tab));
  });
  root.querySelector(".pfilters").classList.toggle("hidden", state.pieceTab === "guion" && !count("guion"));
  root.querySelector(".order").classList.toggle("hidden", state.pieceTab === "guion");
  drawPieceList();
}
function pieceBar() {
  const search = h("input", { type: "search", placeholder: "Buscar por título o caption", "aria-label": "Buscar piezas", oninput: (e) => { state.pieceSearch = e.target.value; drawPieceList(); } });
  const type = h("select", { "aria-label": "Tipo de pieza", onchange: (e) => { state.pieceType = e.target.value; remember("piezasTipo", e.target.value); drawPieceList(); } },
    h("option", { value: "todo" }, "Carruseles y reels"), h("option", { value: "carrusel" }, "Solo carruseles"), h("option", { value: "reel" }, "Solo reels"));
  type.value = state.pieceType;
  const order = h("select", { class: "order", "aria-label": "Orden de las piezas", onchange: (e) => { state.pieceOrder = e.target.value; remember("piezasOrden", e.target.value); drawPieceList(); } },
    h("option", { value: "desc" }, "Más recientes primero"), h("option", { value: "asc" }, "Más antiguas primero"));
  order.value = state.pieceOrder;
  return h("div", { class: "pbar" },
    h("div", { class: "seg", role: "group", "aria-label": "Estado de las piezas" }, ...PTABS.map(([k, label, ic]) =>
      h("button", { type: "button", "data-tab": k, onclick: () => { state.pieceTab = k; closePiece(); navPush({ view: "pieces" }); renderPieces(); } }, icon(ic), label, h("span", { class: "count" }, "0")))),
    h("div", { class: "pfilters" }, search, type, order));
}
const closePiece = () => { const box = $("#pieceDetail"); box.querySelector("video")?.pause(); box.classList.add("hidden"); };
function drawPieceList() {
  const box = $("#pieceList");
  if (!box) return;
  const tab = state.pieceTab;
  const words = fold(state.pieceSearch).split(/\s+/).filter(Boolean);
  const match = (x) => (state.pieceType === "todo" || (x.tipo === "reel") === (state.pieceType === "reel")) && words.every((w) => fold(`${x.titulo} ${x.caption || ""}`).includes(w));
  const none = (title, text) => h("div", { class: "pempty" }, icon("search"), h("b", {}, title), h("span", {}, text));
  if (tab === "guion") {
    const all = state.drafts || [];
    const found = all.filter(match);
    box.replaceChildren(found.length
      ? h("div", { class: "dgrid" }, ...found.map(draftCard))
      : all.length ? none("No hay resultados", "Prueba con otras palabras o quita los filtros.") : none("No hay guiones por aprobar", "Cuando pidas un carrusel o un reel, su guion aparecerá aquí para que lo revises antes de montarlo."));
    return;
  }
  const inTab = (state.pieces || []).filter((p) => p.estado === tab);
  const date = (p) => (tab === "publicada" && p.publicada ? `${p.publicada}T12:00:00` : p.creada);
  // Una tarjeta por grupo de versiones: se enseña la más reciente y las demás, al desplegar.
  const groups = new Map();
  for (const p of [...inTab].sort((a, b) => b.creada.localeCompare(a.creada))) groups.set(p.grupo, [...(groups.get(p.grupo) || []), p]);
  const items = [...groups.values()].filter((g) => g.some(match)).sort((a, b) => (state.pieceOrder === "asc" ? 1 : -1) * date(a[0]).localeCompare(date(b[0])));
  const days = [];
  for (const g of items) {
    const k = dayKey(date(g[0]));
    if (days.at(-1)?.key !== k) days.push({ key: k, items: [] });
    days.at(-1).items.push(g);
  }
  const discarded = tab === "archivada" ? (state.discarded || []).filter(match) : [];
  const drafts = discarded.length
    ? h("section", { class: "pday" },
        h("h3", { class: "pday-head" }, icon("spark"), "Guiones descartados", h("span", { class: "count" }, String(discarded.length))),
        h("p", { class: "sub" }, "Ábrelos para leerlos o pulsa «Recuperar el guion»: volverán a Por aprobar."),
        h("div", { class: "dgrid" }, ...discarded.map(draftCard)))
    : null;
  box.replaceChildren(items.length || drafts
    ? h("div", { class: "pdays" }, drafts, ...days.map((d) =>
        h("section", { class: "pday" },
          h("h3", { class: "pday-head" }, icon("calendar"), dayLabel(d.key), h("span", { class: "count" }, d.items.length === 1 ? "1 pieza" : `${d.items.length} piezas`)),
          h("div", { class: "pgrid" }, ...d.items.map(pieceCard)))))
    : inTab.length || (tab === "archivada" && (state.discarded || []).length) ? none("No hay resultados", "Prueba con otras palabras o quita los filtros.") : none(...PEMPTY[tab]));
}
function pieceCard([p, ...older]) {
  const reel = p.tipo === "reel";
  const media = h("button", { type: "button", class: "post-media" + (reel ? "" : " stack"), "aria-label": `Abrir «${p.titulo}»`, onclick: (ev) => showPiece(p, { from: ev.currentTarget.querySelector("img") }) },
    h("img", { src: thumbUrl(p, p.imagenes[0]), alt: "", loading: "lazy" }),
    ...(reel
      ? [h("span", { class: "play" }, "▶"), h("span", { class: "chip-reel" }, "Reel"), p.duracion ? h("span", { class: "dur" }, mmss(p.duracion)) : null, h("span", { class: "reel-title" }, p.titulo)]
      : [h("span", { class: "count" }, icon("layers"), `1/${p.slides}`)]));
  const versions = older.length
    ? h("details", { class: "pversions" },
        h("summary", {}, icon("layers"), older.length === 1 ? "1 versión anterior" : `${older.length} versiones anteriores`),
        ...older.map((o) => h("button", { type: "button", class: "trow", onclick: (ev) => showPiece(o, { from: ev.currentTarget.querySelector("img") }) }, h("img", { src: thumbUrl(o, o.imagenes[0]), alt: "", loading: "lazy" }), h("span", {}, h("b", {}, o.titulo), h("small", {}, fullWhen(o.creada))))),
        p.estado === "lista" ? h("button", { type: "button", class: "chipbtn", onclick: async () => {
          if (await ask({ title: older.length === 1 ? "¿Archivar la versión anterior?" : `¿Archivar las ${older.length} versiones anteriores?`, text: "Pasarán al Archivo. No se borra nada y puedes recuperarlas cuando quieras.", ok: "Archivar" })) setPieceState(older, { estado: "archivada" }, older.length === 1 ? "Versión archivada" : "Versiones archivadas");
        } }, icon("archive"), older.length === 1 ? "Archivarla" : "Archivarlas") : null)
    : null;
  return h("article", { class: "post appear" + (reel ? " reelpost" : "") },
    reel ? null : h("header", { class: "post-head" }, h("span", { class: "brandav" }, brandInitial()), h("div", {}, h("b", {}, brandHandle()), h("span", {}, `Carrusel · ${p.slides} slides`))),
    media,
    reel ? null : h("div", { class: "post-title" }, p.titulo),
    h("div", { class: "post-when" }, icon("calendar"), p.publicada ? `Publicada el ${day(`${p.publicada}T12:00:00`)}` : fullWhen(p.creada)),
    ...captionBlock(p, true),
    versions);
}

/** Acciones de una pieza: publicada, archivo, otra versión y su guion. */
function pieceActions(p) {
  const after = async (body, message) => {
    await setPieceState([p], body, message);
    const fresh = (state.pieces || []).find((x) => x.id === p.id);
    if (fresh && history.state?.piece?.id === p.id) showPiece(fresh, { replace: true, depth: Nav.depth });
  };
  const publish = async () => {
    const date = h("input", { type: "date", "aria-label": "Fecha de publicación", max: dayKey(new Date().toISOString()) });
    date.value = p.publicada || dayKey(new Date().toISOString());
    const link = h("input", { type: "url", pattern: "https://.+", title: "Tiene que empezar por https://", placeholder: "https://www.instagram.com/p/…", "aria-label": "Enlace de la publicación" });
    link.value = p.enlace || "";
    if (!(await ask({ title: p.estado === "publicada" ? "Datos de la publicación" : "¿Ya la has publicado?", text: "Esto solo lo apunta aquí: no publica nada en tus redes.", body: [h("label", { class: "dfield" }, "Fecha", date), h("label", { class: "dfield" }, "Enlace (opcional)", link)], ok: "Guardar" }))) return;
    after({ estado: "publicada", fecha: date.value || null, enlace: link.value.trim() || null }, "Apuntada como publicada");
  };
  const another = async () => {
    if (!(await ask({ title: "¿Hacer otra versión?", text: "Se abrirá un guion nuevo con los mismos textos para que lo cambies. Esta pieza se queda como está.", ok: "Crear la versión" }))) return;
    try {
      const r = await api(`/api/piezas/${p.marca}/${p.id}/version`, { method: "POST", body: "{}" });
      await openDraft(r.id);
    } catch (e) { fail(e); }
  };
  const chip = (ic, text, onclick) => h("button", { type: "button", class: "chipbtn", onclick }, icon(ic), text);
  return h("div", { class: "dacts pacts" },
    p.estado === "archivada" ? null : chip("check", p.estado === "publicada" ? "Cambiar fecha o enlace" : "Ya la he publicado", publish),
    chip("layers", "Hacer otra versión", another),
    p.borrador ? chip("spark", "Ver su guion", () => openDraft(p.borrador).catch(fail)) : null,
    p.estado === "lista" ? chip("archive", "Archivar", () => after({ estado: "archivada" }, "Archivada. La tienes en el Archivo.")) : chip("back", "Devolver a Listas", () => after({ estado: "lista" }, "Devuelta a Listas")));
}

/** Abre una pieza. `from` es la imagen pulsada, que se convierte en la pieza abierta. */
function showPiece(p, opts = {}) {
  if (opts.from) return morph(opts.from, () => showPiece(p, { ...opts, from: null, instant: true }), () => $("#pieceDetail .pd-media > :first-child"));
  if (state.view !== "pieces") showView("pieces", { push: false });
  const box = $("#pieceDetail");
  const reel = p.tipo === "reel";
  const entry = { view: "pieces", piece: { marca: p.marca, id: p.id } };
  if (opts.replace) navReplace(entry, opts.depth ?? Nav.depth + 1);
  else navPush(entry);
  if (p.estado && p.estado !== state.pieceTab) { state.pieceTab = p.estado; renderPieces(); }
  box.classList.remove("hidden");
  const leave = () => {
    box.querySelector("video")?.pause();
    if (history.state?.piece && Nav.depth > 0) history.back();
    else { box.classList.add("hidden"); navReplace({ view: "pieces" }); }
  };
  box.onkeydown = (e) => { if (e.key === "Escape" && !e.defaultPrevented) leave(); };
  const close = h("button", { class: "btn light", type: "button", onclick: leave }, "Cerrar");
  const back = h("button", { class: "backbtn", type: "button", title: "Volver a la lista", "aria-label": "Volver a la lista", onclick: leave }, icon("back"));
  const side = h("aside", { class: "pd-side" },
    h("div", { class: "pd-cap" },
      h("header", { class: "post-head" }, h("span", { class: "brandav" }, brandInitial()), h("div", {}, h("b", {}, brandHandle()), h("span", {}, reel ? `Reel · ${mmss(p.duracion || 0)}${p.voz ? " · voz cedar" : ""}` : `Carrusel · ${p.slides} slides`))),
      ...captionBlock(p, false),
    ),
    pieceActions(p),
    p.estado === "publicada" ? h("div", { class: "pd-meta sub" }, p.publicada ? `Publicada el ${day(`${p.publicada}T12:00:00`)}. ` : "Publicada. ", p.enlace ? h("a", { href: p.enlace, target: "_blank", rel: "noreferrer" }, "Ver la publicación") : null) : null,
    h("div", { class: "pd-meta sub" }, `Creado el ${new Date(p.creada).toLocaleString("es-ES", { dateStyle: "long", timeStyle: "short" })} · carpeta piezas/${p.marca}/${p.id}`),
  );
  let media;
  if (reel) {
    media = h("div", { class: "pd-media" },
      h("video", { src: pieceUrl(p, p.video), poster: pieceUrl(p, p.imagenes[0]), controls: true, playsinline: true, preload: "metadata", class: "pd-video" }),
      h("div", { class: "scenes" }, ...p.imagenes.map((img, i) => h("img", { src: thumbUrl(p, img), alt: `Escena ${i + 1}`, title: `Escena ${i + 1}` }))),
    );
    side.prepend(h("a", { class: "btn", href: pieceUrl(p, p.video), download: `${p.id}.mp4` }, icon("send"), "Descargar el vídeo"));
  } else {
    side.prepend(h("a", { class: "btn", href: zipUrl(p), download: `${p.id}.zip` }, icon("download"), "Descargar carrusel y caption"));
    // Visor de slides: flechas, puntos y descarga de la que se ve.
    let i = 0;
    const img = h("img", { alt: "" });
    const dots = h("div", { class: "dots" }, ...p.imagenes.map((_, k) => h("button", { type: "button", "aria-label": `Slide ${k + 1}`, onclick: () => go(k) })));
    const dl = h("a", { class: "chipbtn", download: "" }, "Descargar esta slide");
    const counter = h("span", { class: "count" });
    function go(k) {
      i = (k + p.imagenes.length) % p.imagenes.length;
      img.src = pieceUrl(p, p.imagenes[i]);
      img.alt = `Slide ${i + 1}`;
      counter.textContent = `${i + 1}/${p.slides}`;
      dl.href = pieceUrl(p, p.imagenes[i]);
      dl.setAttribute("download", `${p.id}_${p.imagenes[i]}`);
      [...dots.children].forEach((d, k) => d.classList.toggle("on", k === i));
    }
    media = h("div", { class: "pd-media" },
      h("div", { class: "viewer" }, img, counter,
        h("button", { type: "button", class: "nav prev", "aria-label": "Anterior", onclick: () => go(i - 1) }, "‹"),
        h("button", { type: "button", class: "nav next", "aria-label": "Siguiente", onclick: () => go(i + 1) }, "›"),
      ),
      h("div", { class: "viewer-foot" }, dots, dl),
    );
    go(0);
    box.onkeydown = (e) => { if (e.key === "ArrowLeft") go(i - 1); if (e.key === "ArrowRight") go(i + 1); if (e.key === "Escape") leave(); };
  }
  box.replaceChildren(
    h("div", { class: "head" }, back, h("b", {}, p.titulo), h("span", { style: "flex:1" }), close),
    h("div", { class: "pd-grid" + (reel ? " isreel" : "") }, media, side),
  );
  box.scrollIntoView({ behavior: opts.instant || REDUCED.matches ? "instant" : "smooth", block: "start" });
  box.tabIndex = -1;
  box.focus({ preventScroll: true });
}
/** Los enlaces que da Musa (#pieza/marca/id) abren la pieza. */
async function openPieceFromHash(depth) {
  const m = location.hash.match(/^#pieza\/([a-z0-9-]+)\/([\w-]+)$/);
  if (!m) return;
  if (m[1] !== state.brand && (state.estado?.marcas || []).some((b) => b.slug === m[1])) { state.brand = m[1]; $("#brand").value = m[1]; }
  showView("pieces", { push: false });
  await loadPieces();
  const p = (state.pieces || []).find((x) => x.id === m[2]);
  if (p) showPiece(p, { replace: true, depth });
  else { toast("No encuentro esa pieza", true); navReplace({ view: "pieces" }, depth); }
}

/**
 * Lleva la página a lo que dice la dirección (#chat, #pieces, #chat/<id>, #pieza/<marca>/<id>…).
 * Se usa al arrancar (depth 0) y cuando alguien escribe o pulsa una dirección nueva.
 */
async function routeFromHash(depth) {
  const hash = location.hash;
  if (/^#pieza\//.test(hash)) return openPieceFromHash(depth);
  const draftM = hash.match(/^#guion\/([\w-]+)$/);
  if (draftM) {
    try { return await openDraft(draftM[1], { replace: true, depth }); }
    catch (e) { toast(e.message, true); showView("pieces", { push: false }); return navReplace({ view: "pieces" }, depth); }
  }
  const chatM = hash.match(/^#chat\/([\w-]+)$/);
  const viewM = hash.match(/^#(\w+)$/);
  const view = chatM ? "chat" : viewM && Object.hasOwn(VIEWS, viewM[1]) && !VIEWS[viewM[1]].hidden ? viewM[1] : "hoy";
  Nav.restoring = true;
  try {
    showView(view);
    if (chatM) await openThread(chatM[1]).catch(() => toast("No encuentro esa conversación", true));
  } finally {
    Nav.restoring = false;
  }
  navReplace({ view, ...(chatM && state.threadId === chatM[1] ? { thread: chatM[1] } : {}) }, depth);
}
// Solo los enlaces nuevos (un #pieza/... pulsado en el chat); al ir atrás o adelante ya actúa popstate.
window.addEventListener("hashchange", () => { if (!history.state) routeFromHash(Nav.depth + 1).catch((e) => toast(e.message, true)); });
