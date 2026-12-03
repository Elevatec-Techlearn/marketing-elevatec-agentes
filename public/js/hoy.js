// ── Hoy: lo que te espera, lo que está en marcha y lo que viene ──
const whenNext = (iso) => {
  const key = dayKey(iso);
  const hour = new Date(iso).toLocaleTimeString("es-ES", { timeZone: TZM, hour: "2-digit", minute: "2-digit" });
  if (key === dayKey(new Date().toISOString())) return `Hoy a las ${hour}`;
  if (key === dayKey(new Date(Date.now() + 86_400_000).toISOString())) return `Mañana a las ${hour}`;
  return new Date(iso).toLocaleDateString("es-ES", { timeZone: TZM, weekday: "long", day: "numeric", month: "long" }) + ` a las ${hour}`;
};
const QUICK = [
  ["Carrusel", "layers", "Hazme un carrusel listo para publicar sobre "],
  ["Reel", "image", "Hazme un reel listo para publicar sobre "],
  ["Ideas de la semana", "spark", "Novedades de IA de esta semana que nos sirvan para contenido, con 3 ideas de reels"],
  ["Post de LinkedIn", "chat", "Escribe un post de LinkedIn sobre "],
];
/** Lleva un encargo a medio escribir al chat, en una conversación nueva. */
function draftAsk(text) {
  if (state.polling) return toast("Espera a que Atlas termine el encargo en curso");
  newChat();
  $("#draft").value = text;
  autoGrow();
  $("#draft").focus();
  $("#draft").setSelectionRange(text.length, text.length);
}

async function loadToday() {
  const brand = state.brand;
  const [t] = await Promise.all([api(`/api/hoy/${brand}`), loadDrafts()]);
  if (brand !== state.brand) return;
  const box = $("#today");
  const hour = Number(new Date().toLocaleString("en-GB", { timeZone: TZM, hour: "2-digit", hour12: false }));
  const hello = hour < 6 || hour >= 21 ? "Buenas noches" : hour < 14 ? "Buenos días" : "Buenas tardes";
  const waiting = t.guiones.filter((d) => d.estado !== "montando");
  const building = t.guiones.filter((d) => d.estado === "montando");
  const working = t.en_marcha.length + building.length;
  const summary = [
    waiting.length ? (waiting.length === 1 ? "Hay 1 guion esperando tu visto bueno." : `Hay ${waiting.length} guiones esperando tu visto bueno.`) : "No hay nada pendiente de aprobar.",
    working ? (working === 1 ? "El equipo tiene 1 trabajo en marcha." : `El equipo tiene ${working} trabajos en marcha.`) : "",
  ].filter(Boolean).join(" ");
  // Si no ha cambiado nada, no se vuelve a pintar (no parpadea ni se pierde el foco).
  const key = JSON.stringify([brand, hello, t]);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  const block = (title, ic, list, empty, cls = "", total = list.length, more = null) =>
    h("section", { class: "tblock " + cls }, h("h3", {}, icon(ic), title, total ? h("span", { class: "count" }, String(total)) : null, more), list.length ? h("div", { class: "tlist" }, ...list) : h("p", { class: "sub" }, empty));
  const seeAll = (n) => h("button", { type: "button", class: "linkbtn tmore", onclick: () => { state.pieceTab = "lista"; showView("pieces"); } }, n > 6 ? `Ver las ${n}` : "Ver en Piezas");
  const row = (title, sub, onclick, extra) => h("button", { type: "button", class: "trow", onclick }, extra, h("span", {}, h("b", {}, title), h("small", {}, sub)));
  const figure = h("div", { class: "tfig " + (working ? "busy" : "wave"), "aria-hidden": "true" });
  figure.innerHTML = miiFigure("atlas"); // SVG fijo de esta página
  const ask = h("form", { class: "task-ask", onsubmit: (e) => {
    e.preventDefault();
    const input = e.target.querySelector("input");
    if (!input.value.trim() || state.polling) return state.polling ? toast("Espera a que Atlas termine el encargo en curso") : input.focus();
    draftAsk(input.value.trim());
    send();
  } }, h("input", { type: "text", maxlength: 4000, placeholder: "¿Qué necesitas? Escríbelo y Atlas se pone con ello", "aria-label": "Encargo para Atlas" }), h("button", { type: "submit", class: "sendbtn", "aria-label": "Enviar a Atlas" }, icon("send")));
  const stat = (n, label) => h("div", { class: "tstat" }, h("b", {}, n), h("span", {}, label));
  const s = t.semana;
  box.replaceChildren(
    h("div", { class: "thero" },
      figure,
      h("div", { class: "thello" }, h("h2", {}, `${hello}, `, h("span", {}, "equipo")), h("p", {}, summary), ask,
        h("div", { class: "quick" }, ...QUICK.map(([label, ic, text]) => h("button", { type: "button", class: "chipbtn", onclick: () => draftAsk(text) }, icon(ic), label))))),
    ...t.avisos.map((a) => h("button", { type: "button", class: "talert " + a.tipo, onclick: () => showView(a.vista) }, h("span", {}, a.texto), icon("chevron"))),
    h("div", { class: "tgrid" },
      h("div", { class: "tcol" },
        block("Espera tu visto bueno", "spark", waiting.map(draftCard), "Cuando Musa prepare un guion, aparecerá aquí para que lo revises.", "wide"),
        block("Listas para publicar", "image", t.listas.map((p) =>
          h("button", { type: "button", class: "tpiece" + (p.tipo === "reel" ? " isreel" : ""), title: p.titulo, onclick: (ev) => showPiece(p, { from: ev.currentTarget.querySelector("img") }) },
            h("img", { src: thumbUrl(p, p.imagenes[0]), alt: "", loading: "lazy" }), h("span", {}, p.titulo))), "Aquí verás las piezas montadas que todavía no has publicado.", "pieces", t.listas_total ?? t.listas.length, t.listas.length ? seeAll(t.listas_total ?? t.listas.length) : null)),
      h("div", { class: "tcol" },
        block("En marcha", "pulse", [
          ...t.en_marcha.map((r) => row(threadName(r.titulo), r.actividad || "Trabajando…", () => { showView("chat", { push: false }); openThread(r.conversacion).catch(fail); }, avatar(agentsIn(r.actividad)[0] || "atlas", "sm"))),
          ...building.map((d) => row(d.titulo, d.tipo === "reel" ? "Montando el vídeo…" : "Montando las slides…", () => openDraft(d.id).catch(fail), avatar("musa", "sm"))),
        ], "El equipo está libre."),
        block("Próximas tareas", "calendar", t.tareas.map((x) => row(x.nombre, whenNext(x.proxima), () => showView("team"), h("span", { class: "tdot" }, icon("calendar")))), "No hay tareas automáticas activas."),
        h("section", { class: "tblock" }, h("h3", {}, icon("trend"), "Últimos 7 días"),
          h("div", { class: "tstats" }, stat(num(s.encargos), s.encargos === 1 ? "encargo" : "encargos"), stat(num(s.montadas), "piezas montadas"), stat(num(s.publicadas), "publicadas"), stat(s.coste_usd.toLocaleString("es-ES", { maximumFractionDigits: 2 }) + " $", "gasto de IA")),
          t.copia ? h("p", { class: "sub" }, `Última copia de seguridad: ${ago(t.copia)}`) : null)),
    ),
  );
}
// Mientras se ve «Hoy», se actualiza sola.
setInterval(() => { if (state.view === "hoy" && !document.hidden && !$("#today").contains(document.activeElement)) loadToday().catch(() => {}); }, 15000);
