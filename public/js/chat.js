// ── Estado general ──
async function loadEstado() {
  state.estado = await api("/api/estado");
  const e = state.estado;
  const status = $("#chips");
  const level = !e.claves.deepseek ? "bad" : !e.claves.meta ? "warn" : "";
  status.className = "status " + level;
  status.replaceChildren(h("i"), !e.claves.deepseek ? "Falta la clave de DeepSeek" : !e.claves.meta ? "Instagram en modo demo" : "Todo conectado");
  status.title = [
    e.claves.deepseek ? "DeepSeek conectado" : "Falta la clave de DeepSeek",
    e.claves.meta ? "Instagram conectado (API de Meta)" : "Instagram en modo demo: falta el token de Meta",
    "Modelos: " + (e.modelos.map((m) => m.label).join(", ") || "ninguno"),
    "Motores GEO: " + e.motores_geo.join(", "),
  ].join("\n");
  $("#spend").replaceChildren(`Gasto de IA en ${new Date().toLocaleDateString("es-ES", { month: "long" })}: `, h("b", {}, e.gasto_mes.cost_usd.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 3 }) + " $"), ` · ${e.gasto_mes.runs} encargos`);
  const engine = (x) => ({ deepseek: "DeepSeek", chatgpt: "ChatGPT", openai: "ChatGPT", gemini: "Gemini", perplexity: "Perplexity" })[x] || x;
  $("#engines").textContent = "Visibilidad en IA: " + e.motores_geo.map(engine).join(", ");
  $("#engines").title = "Motores de IA que consulta Brújula para ver si os recomiendan";
  $("#roster").replaceChildren(
    ...e.agentes.map((a) => h("div", { class: "member", "data-agent": a.slug, onmouseenter: (ev) => memberTip(ev.currentTarget, a), onmouseleave: hideTip }, avatar(a.slug), h("span", {}, a.name))),
  );
  const note = $("#demoNote");
  note.classList.toggle("hidden", !e.instagram_demo);
  note.textContent = e.instagram_demo
    ? "Estas cuentas son de ejemplo y sus datos, inventados: sirven para ver cómo funciona, no para sacar conclusiones. Cuando se configure el acceso de Meta, se borrarán y se usarán datos reales."
    : "";
  const msel = $("#model");
  const saved = (() => { try { return localStorage.getItem("modelo"); } catch { return null; } })();
  msel.replaceChildren(...e.modelos.map((m) => h("option", { value: m.id, title: m.note }, m.label)));
  if (saved && e.modelos.some((m) => m.id === saved)) msel.value = saved;
  msel.disabled = !e.modelos.length;
  const sel = $("#brand");
  sel.replaceChildren(...e.marcas.map((b) => h("option", { value: b.slug }, b.name)));
  if (!state.brand) state.brand = (e.marcas.find((b) => b.interna) || e.marcas[0] || {}).slug || "";
  sel.value = state.brand;
  $("#team").replaceChildren(
    ...e.agentes.map((a) =>
      h("div", { class: "card" }, h("h3", {}, avatar(a.slug), h("span", {}, a.name, h("span", { class: "role" }, a.role))), h("p", {}, a.description)),
    ),
  );
}

// ── Conversaciones ──
async function loadThreads() {
  state.threads = await api("/api/threads");
  $("#threads").replaceChildren(
    ...state.threads.map((t) =>
      h(
        "div",
        { class: "thread" + (t.id === state.threadId ? " on" : ""), onmouseenter: (ev) => threadTip(ev.currentTarget, t), onmouseleave: hideTip },
        h("button", { type: "button", class: "t", "aria-current": t.id === state.threadId ? "true" : null, onclick: () => { hideTip(); showView("chat", { push: false }); closeMenu(); openThread(t.id).catch(fail); } }, t.title.startsWith("⏱") ? "⏱ " : null, threadName(t.title), h("small", {}, t.updated_at ? ago(t.updated_at) : "")),
        h("button", { type: "button", class: "x", title: "Borrar conversación", "aria-label": `Borrar la conversación ${threadName(t.title)}`, onclick: (ev) => { ev.stopPropagation(); removeThread(t.id); } }, "✕"),
      ),
    ),
  );
}

const STARTERS = [
  { agent: "lince", title: "Compara nuestras cuentas", text: "Compara las cuentas de Instagram que tenemos (o las de ejemplo) y dime qué formato funciona mejor" },
  { agent: "musa", title: "Ideas de quien ya triunfa", text: "Busca 5 perfiles de agencias de IA en español que funcionen bien en Instagram y dame ideas para nosotros" },
  { agent: "radar", title: "Novedades de la semana", text: "Novedades de IA de esta semana que nos sirvan para contenido, con 3 ideas de reels" },
  { agent: "brujula", title: "¿Nos recomienda la IA?", text: "Audita elevatectechlearn.com y mira si ChatGPT o DeepSeek nos recomiendan" },
  { agent: "cifra", title: "Cómo vamos este mes", text: "Cómo va nuestra cuenta de Instagram y cuánto llevamos gastado en IA este mes" },
  { agent: "pluma", title: "Un post para LinkedIn", text: "Escribe un post de LinkedIn sobre nuestro servicio de CTO externo con un caso real de la biblioteca" },
];

const STARTER_ICONS = ["insta", "search", "spark", "trend", "pulse"];
const wordCount = (t) => String(t).trim().split(/\s+/).length;

/** Agentes que nombra el texto de actividad («Radar trabaja en el encargo de Atlas»…). */
function agentsIn(text) {
  const t = String(text || "").toLowerCase();
  return (state.estado?.agentes || []).filter((a) => t.includes(a.name.toLowerCase())).map((a) => a.slug);
}
/** Enciende en la barra lateral los agentes que están trabajando. */
function markBusy(slugs) {
  document.querySelectorAll("#roster .member").forEach((el) => {
    const on = slugs.includes(el.dataset.agent);
    el.classList.toggle("busy", on);
    el.querySelector(".av").classList.toggle("busy", on);
  });
}

function renderMessages(messages, activity, events) {
  const box = $("#msgs");
  const key = `${state.threadId}:${messages.length}:${messages.at(-1)?.id ?? ""}`;
  // Mismos mensajes que ya están en pantalla: solo se actualiza la caja de actividad (sin parpadeo).
  if (key === state.renderKey && box.children.length) {
    updateLive(activity, events);
    return;
  }
  const isNewThread = !state.renderKey || state.renderKey.split(":")[0] !== String(state.threadId);
  state.renderKey = key;
  if (isNewThread) state.seen = new Set();
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 160;
  const nodes = [];
  if (!messages.length && !activity) {
    const brand = (state.estado?.marcas || []).find((b) => b.slug === state.brand);
    nodes.push(
      h("div", { class: "hero appear" },
        h("div", { class: "orbspace", "aria-hidden": "true" }),
        h("h2", {}, "¿Qué hacemos hoy por ", h("span", {}, brand ? brand.name : "la marca"), "?"),
        h("p", {}, "Atlas reparte el trabajo: Lince analiza Instagram, Musa propone ideas y diseña carruseles, Pluma escribe, Radar vigila las novedades, Brújula el SEO y la visibilidad en IA, y Cifra las métricas."),
        h("div", { class: "starters" },
          STARTERS.map((s, i) => {
            const a = agentOf(s.agent);
            return h("button", { type: "button", class: "starter", style: `--c:${a.color};--i:${i}`, onclick: () => { $("#draft").value = s.text; autoGrow(); $("#draft").focus(); } },
              h("span", { class: "st-top" }, avatar(s.agent, "sm"), h("span", { class: "st-who" }, h("b", {}, a.name), h("small", {}, a.role))),
              h("span", { class: "st-title" }, s.title),
              h("span", { class: "st-text" }, s.text),
              h("span", { class: "st-go" }, "Pedírselo →"),
            );
          }),
        ),
      ),
    );
  }
  for (const m of messages) {
    const fresh = !isNewThread && !state.seen.has(m.id) ? " appear" : "";
    state.seen.add(m.id);
    if (m.role === "handoff") {
      const a = agentOf(m.agent);
      nodes.push(
        h("details", { class: "handoff" + fresh },
          h("summary", {}, avatar(m.agent, "xs"), h("b", {}, "Informe de " + a.name), h("span", { class: "task" }, m.meta?.task || ""), h("span", { class: "badge" }, wordCount(m.content) + " palabras"), h("span", { class: "chev" }, icon("chevron"))),
          h("div", { class: "body" }, m.meta?.task ? h("div", { class: "sub", style: "margin-bottom:8px" }, "Encargo de Atlas: " + m.meta.task) : null, linkify(m.content), feedbackBar(m)),
        ),
      );
    } else if (m.role === "user") {
      nodes.push(h("div", { class: "bubble user" + fresh }, linkify(m.content)));
    } else {
      const a = agentOf(m.agent || "atlas");
      const isError = !!m.meta?.error;
      nodes.push(
        h("div", { class: "msg" + fresh },
          avatar(m.agent || "atlas"),
          h("div", { class: "bodywrap" },
            h("div", { class: "meta" }, h("b", {}, a.name), reviewBadge(m)),
            h("div", { class: "bubble " + (isError ? "error" : "atlas") }, linkify(m.content)),
            draftLinks(m),
            isError ? null : feedbackBar(m, true),
          ),
        ),
      );
    }
  }
  state.liveEl = null;
  box.replaceChildren(...nodes);
  updateLive(activity, events);
  // Sugerencias para seguir: las de la última respuesta, si es lo último de la conversación.
  const last = messages.at(-1);
  setSuggestions(!activity && last?.role === "assistant" && !last.meta?.error ? last.meta?.suggestions || [] : []);
  // La bienvenida empieza arriba (se ve el sistema solar); una conversación, abajo del todo.
  if (!messages.length && !activity) box.scrollTop = 0;
  else if (nearBottom || activity || isNewThread) box.scrollTop = box.scrollHeight;
}

/** Nombre corto de lo que hace cada herramienta, para el desglose en vivo. */
const TOOL_LABEL = {
  buscar_en_web: "busca en la web", leer_pagina: "lee", consultar_biblioteca: "consulta la biblioteca", noticias: "repasa las noticias",
  fuentes: "repasa sus fuentes", auditar_web: "audita", visibilidad_ia: "pregunta a los motores de IA", kit_de_marca: "revisa el kit de marca",
  datos_instagram: "mira los datos de Instagram", crear_carrusel: "prepara el guion del carrusel", crear_reel: "prepara el guion del reel",
  ver_fuentes: "comprueba las fuentes", ver_borrador: "lee el guion", montar_pieza: "monta la pieza", comprobar_guion: "comprueba el guion",
  perfiles_guardados: "repasa los perfiles", gasto_ia: "calcula el gasto de IA",
  analizar_perfil: "analiza el perfil", top_hashtag: "mira el hashtag", metricas_cuenta: "mira las métricas de la cuenta", rehacer_parte: "propone otra versión", proponer_regla: "propone una regla",
};
/** Qué busca, lee o prepara una herramienta. Los filtros, como «días», no aportan nada. */
function eventArg(ev) {
  try {
    const o = JSON.parse((ev.detail || "").split(" → ")[0]);
    const v = o.consulta ?? o.url ?? o.tema ?? o.titulo ?? o.usuario ?? o.usuarios ?? o.hashtag ?? o.preguntas ?? o.busca;
    return Array.isArray(v) ? v.join(", ") : v == null ? "" : String(v);
  } catch {
    return "";
  }
}
/** Una línea del desglose a partir de un evento del encargo, o null si no aporta. */
function describeEvent(ev) {
  const who = agentOf(ev.agent).name;
  const arg = eventArg(ev);
  const short = (t, n = 70) => (t.length > n ? t.slice(0, n) + "…" : t);
  if (ev.kind === "herramienta") return { agent: ev.agent, bad: ev.ok === false, text: `${who} ${TOOL_LABEL[ev.name] || ev.name}${arg ? ": " + short(arg.replace(/^https?:\/\/(www\.)?/, "")) : ""}${ev.ok === false ? " (falló)" : ""}` };
  if (ev.kind === "encargo") return { agent: ev.agent, text: `${who} encarga a ${agentOf(ev.name).name}: ${short(ev.detail || "", 60)}` };
  if (ev.kind === "informe") return { agent: ev.agent, text: `${who} entrega su informe a ${agentOf(ev.name).name}` };
  if (ev.kind === "revision") return { agent: "lupa", bad: ev.ok === false, text: ev.ok === false ? "Lupa pide correcciones a Atlas" : "Lupa revisa la respuesta" };
  if (ev.kind === "reintento") return { agent: ev.agent, text: `${who} rehace su informe` };
  return null;
}

/** Caja de actividad: se crea una vez y se actualiza en su sitio. */
function updateLive(activity, events) {
  const box = $("#msgs");
  if (!activity) {
    if (state.liveEl) state.liveEl.remove();
    state.liveEl = null;
    state.liveAgents = [];
    markBusy([]);
    return;
  }
  const busy = agentsIn(activity);
  // Si la actividad no nombra a nadie («Busca en la web: …»), trabaja quien hizo el último paso.
  const lastAgent = (events || []).filter((e) => e.kind !== "encargo").at(-1)?.agent;
  if (busy.length) state.liveAgents = busy;
  else if (lastAgent && lastAgent !== "atlas") state.liveAgents = [lastAgent];
  const chain = ["atlas", ...(state.liveAgents || []).filter((x) => x !== "atlas")];
  markBusy(chain);
  // A los lectores de pantalla se les dice quién trabaja, no cada paso.
  const who = `${agentOf(chain.at(-1)).name} está trabajando en tu encargo`;
  if (state.announced !== who) { state.announced = who; announce(who); }
  if (!state.liveEl) {
    state.liveEl = h("div", { class: "livebox appear" },
      h("div", { class: "live" }, h("span", { class: "chain" }), h("span", { class: "text" }), h("span", { class: "dots" }, h("i"), h("i"), h("i"))),
      h("div", { class: "steps-live" }),
    );
    box.append(state.liveEl);
    box.scrollTop = box.scrollHeight;
  }
  const chainEl = state.liveEl.querySelector(".chain");
  const chainKey = chain.join(">");
  if (chainEl.dataset.key !== chainKey) {
    chainEl.dataset.key = chainKey;
    chainEl.replaceChildren(...chain.flatMap((x, i) => (i ? [icon("chevron"), avatar(x, "xs")] : [avatar(x, "xs")])));
  }
  // La pastilla dice quién trabaja; el detalle de qué hace va en el desglose de debajo.
  const worker = agentOf(chain.at(-1)).name;
  const label = busy.length ? activity : `${worker} está trabajando`;
  const textEl = state.liveEl.querySelector(".text");
  if (textEl.textContent !== label) textEl.textContent = label;
  // Las 3 últimas cosas que han hecho los agentes; solo entran las nuevas.
  const lines = (events || []).map(describeEvent).filter(Boolean).slice(-3);
  const stepsEl = state.liveEl.querySelector(".steps-live");
  const now = lines.map((l) => l.text).join("\n");
  if (stepsEl.dataset.key !== now) {
    const before = new Set((stepsEl.dataset.key || "").split("\n"));
    stepsEl.dataset.key = now;
    stepsEl.replaceChildren(
      ...lines.map((l, i) =>
        h("div", { class: "step-line" + (before.has(l.text) ? "" : " appear") + (l.bad ? " bad" : "") + (i < lines.length - 1 ? " old" : "") },
          h("span", { class: "dotc", style: `background:${agentOf(l.agent).color}` }), h("span", {}, l.text)),
      ),
    );
  }
}

/** Sugerencias para seguir: en la caja de escritura (Tab las rellena) y como botones encima. */
function setSuggestions(list) {
  state.suggestions = list;
  const draft = $("#draft");
  draft.placeholder = list.length && !matchMedia("(hover: none)").matches ? `${list[0]}   ·   Tab para usarla` : "Pídele algo a Atlas…";
  $("#sugs").replaceChildren(
    ...list.map((sug) =>
      h("button", { type: "button", class: "sug appear", title: "Usar esta respuesta", onclick: () => { draft.value = sug; autoGrow(); draft.focus(); } }, icon("spark"), sug),
    ),
  );
  $("#sugs").classList.toggle("hidden", !list.length);
}

/** Sello de la revisión de Lupa junto al nombre. */
function reviewBadge(m) {
  const r = m.meta?.review;
  if (!r) return null;
  if (r.corrected) return h("span", { class: "badge fix", title: (r.problems || []).join("\n") }, icon("check"), "Lupa la corrigió");
  if (r.skipped) return h("span", { class: "badge" }, "Lupa no pudo revisarla");
  return h("span", { class: "badge ok" }, icon("check"), "Revisada por Lupa");
}

/** 👍/👎 de una respuesta o un informe, y la nota de la revisión de Lupa. */
function feedbackBar(m, actions = false) {
  const a = agentOf(m.agent);
  const meta = m.meta || {};
  const parts = [];
  if (actions) {
    parts.push(
      h("button", { type: "button", title: "Copiar la respuesta", onclick: () => navigator.clipboard.writeText(m.content).then(() => toast("Copiado"), () => toast("No se pudo copiar", true)) }, icon("copy"), "Copiar"),
      h("button", { type: "button", title: "Pedir a Musa un carrusel con esta respuesta", onclick: () => { $("#draft").value = "Convierte tu última respuesta en un carrusel listo para publicar"; autoGrow(); $("#draft").focus(); } }, icon("layers"), "Hacer carrusel"),
    );
  }
  if (meta.rating === "up") parts.push("👍 Guardado como ejemplo para " + a.name);
  else if (meta.rating === "down") parts.push("👎 " + (meta.note ? `Regla nueva para ${a.name}: ${meta.note}` : "Marcada como mejorable"));
  else
    parts.push(
      h("button", { type: "button", "aria-label": "Está bien", title: `Está bien: guárdala como ejemplo para que ${a.name} la imite`, onclick: (ev) => rate(m, "up", ev.currentTarget.parentNode) }, "👍"),
      h("button", { type: "button", "aria-label": "Mejorable", title: `Mejorable: dile a ${a.name} qué cambiar`, onclick: (ev) => rate(m, "down", ev.currentTarget.parentNode) }, "👎"),
    );
  const r = meta.review;
  if (r?.corrected) parts.push(h("span", { class: "rev", title: (r.problems || []).join("\n") }, "Corregido: " + (r.problems || []).join(" · ")));
  return h("div", { class: "fb" }, ...parts);
}

async function rate(m, rating, bar) {
  let note = "";
  if (rating === "down") {
    const a = agentOf(m.agent);
    const box = h("textarea", { rows: 3, maxlength: 500, "aria-label": "Qué debería hacer distinto", placeholder: "Por ejemplo: no uses frases de anuncio" });
    if (!(await ask({ title: `¿Qué debería hacer distinto ${a.name}?`, text: "Lo que escribas se guarda como regla. Si lo dejas vacío, la respuesta solo se marca como mejorable.", body: [box], ok: "Guardar" }))) return;
    note = box.value.trim();
  }
  try {
    await api(`/api/messages/${m.id}/rating`, { method: "POST", body: JSON.stringify({ rating, note }) });
    m.meta = { ...(m.meta || {}), rating, ...(note ? { note } : {}) };
    bar.replaceWith(feedbackBar(m));
    toast(rating === "up" ? `Guardado: ${agentOf(m.agent).name} lo usará de ejemplo` : note ? "Regla guardada" : "Marcada como mejorable");
  } catch (e) {
    toast(e.message, true);
  }
}

// ── Abrir, seguir y enviar encargos ──
function setBusy(busy) {
  $("#sendBtn").disabled = busy;
  $("#brand").disabled = busy || !!state.threadId;
}

/** Deja el chat listo para una conversación nueva. */
function freshThread() {
  state.threadId = null;
  state.renderKey = null;
  renderMessages([], null);
  setBusy(false);
  loadThreads();
}

async function openThread(id, opts = {}) {
  if (state.polling) return toast("Espera a que Atlas termine el encargo en curso");
  if (opts.push !== false) navPush({ view: "chat", thread: id });
  state.threadId = id;
  let data;
  try {
    data = await api("/api/threads/" + id);
  } catch (e) {
    if (state.threadId === id) { freshThread(); if (state.view === "chat") navReplace({ view: "chat" }); }
    throw e;
  }
  if (state.threadId !== id) return;
  state.brand = data.thread.brand;
  $("#brand").value = state.brand;
  renderMessages(data.messages, null);
  setBusy(false);
  loadThreads();
  if (data.runningRunId) follow(id, data.runningRunId);
}

async function removeThread(id) {
  if (!(await ask({ title: "¿Borrar esta conversación?", text: "No se puede deshacer. Los guiones y las piezas que salieron de ella se quedan.", ok: "Borrar", danger: true }))) return;
  await api("/api/threads/" + id, { method: "DELETE" });
  if (id === state.threadId) { state.threadId = null; renderMessages([], null); setBusy(false); }
  loadThreads();
}

async function follow(threadId, runId) {
  state.polling = runId;
  setBusy(true);
  let activity = "Atlas lee tu encargo";
  try {
    for (;;) {
      const [run, data, trace] = await Promise.all([api("/api/runs/" + runId), api("/api/threads/" + threadId), api(`/api/runs/${runId}/eventos`).catch(() => ({ eventos: [] }))]);
      activity = run.status === "running" ? run.activity || "Trabajando…" : null;
      if (state.threadId === threadId) renderMessages(data.messages, activity, trace.eventos);
      if (run.status !== "running") {
        if (run.status === "failed" && run.error) toast(run.error, true);
        announce(run.status === "failed" ? "El encargo no ha terminado" : "Atlas ha respondido");
        break;
      }
      await new Promise((r) => setTimeout(r, 1200));
    }
  } catch (e) {
    toast(e.message, true);
  } finally {
    state.polling = null;
    state.announced = "";
    loadDrafts().catch(() => {});
    refreshOpenDraft().catch(() => {});
    setBusy(false);
    loadThreads();
    loadEstado();
  }
}

async function send() {
  let text = $("#draft").value.trim();
  if (!text || state.polling) return;
  // En el Estudio, el encargo lleva el guion abierto, salvo que la persona lo quite.
  const about = state.view === "studio" && DraftUI.d && !$("#ctx").classList.contains("off") ? DraftUI.d : null;
  if (about && (DraftUI.dirty || DraftUI.proposal)) return toast("Antes de pedir cambios, guarda los tuyos o decide qué hacer con la propuesta.", true);
  const typed = text;
  if (about) text += `\n\nGuion abierto: ${location.origin}/#guion/${about.id}`;
  $("#draft").value = "";
  autoGrow();
  setSuggestions([]);
  try {
    const r = await api("/api/turn", { method: "POST", body: JSON.stringify({ threadId: state.threadId, brand: state.brand, text, model: $("#model").value || null }) });
    state.threadId = r.threadId;
    if (state.view === "chat") navReplace({ view: "chat", thread: r.threadId });
    follow(r.threadId, r.runId);
  } catch (e) {
    $("#draft").value = typed;
    autoGrow();
    toast(e.message, true);
  }
}
