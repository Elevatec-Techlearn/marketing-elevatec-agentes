// ── Eventos ──
const VIEWS = {
  hoy: { label: "Hoy", icon: "home", title: "Hoy", sub: "Lo que te espera, lo que está en marcha y lo que viene." },
  chat: { label: "Chat", icon: "chat", title: "Atlas y equipo", sub: "Pide lo que necesites: Atlas reparte el trabajo entre el equipo." },
  pieces: { label: "Piezas", icon: "image", title: "Piezas", sub: "De guion por aprobar a pieza publicada, todo ordenado." },
  studio: { label: "Estudio", icon: "spark", title: "Estudio", sub: "Edita el guion y míralo al momento. Solo se monta cuando lo apruebas.", hidden: true },
  instagram: { label: "Instagram", icon: "insta", title: "Instagram", sub: "Qué les funciona a las cuentas que analiza Lince, y cuándo." },
  team: { label: "Equipo", icon: "team", title: "Equipo", sub: "Quién hace qué, tareas automáticas, lo aprendido y la biblioteca." },
  trace: { label: "Seguimiento", icon: "pulse", title: "Seguimiento", sub: "Cómo trabaja el equipo, cuánto cuesta y el recorrido de cada encargo." },
};
function showView(view, opts = {}) {
  if (opts.push !== false) navPush({ view });
  if (state.view === "studio" && view !== "studio" && draftDirty()) toast("El guion tiene cambios sin guardar. Los tendrás al volver a abrirlo, mientras no cierres esta página.");
  state.view = view;
  closeSheet();
  ChartTip.hide();
  // El Estudio no está en el menú: cuenta como Piezas.
  document.querySelectorAll("nav button").forEach((x) => {
    const on = x.dataset.view === (view === "studio" ? "pieces" : view);
    x.classList.toggle("on", on);
    if (on) x.setAttribute("aria-current", "page"); else x.removeAttribute("aria-current");
  });
  // El mismo chat se usa en su pestaña y en el Estudio.
  const home = $(view === "studio" ? "#studioChat" : "#view-chat");
  const chat = document.querySelector(".panel");
  if ((view === "studio" || view === "chat") && chat.parentNode !== home) {
    home.append(chat);
    requestAnimationFrame(() => { $("#msgs").scrollTop = state.threadId ? $("#msgs").scrollHeight : 0; });
  }
  $("#ctx").classList.toggle("hidden", view !== "studio");
  if (view !== "pieces") $("#pieceDetail video")?.pause();
  if (view === "hoy") loadToday().catch(fail);
  for (const v of Object.keys(VIEWS)) $("#view-" + v).classList.toggle("hidden", v !== view);
  dropText($("#vtitle"), VIEWS[view].title);
  $("#vsub").textContent = VIEWS[view].sub;
  if (view === "pieces") loadPieces().catch((e) => toast(e.message, true));
  if (view === "trace") loadTrace().catch((e) => toast(e.message, true));
  if (view === "instagram") loadProfiles().catch((e) => toast(e.message, true));
  if (view === "team") Promise.all([loadTasks(), loadLearning(), loadLibrary(), loadBackups()]).catch((e) => toast(e.message, true));
  if (view === "team") Office.mount($("#office"));
  else Office.stop();
}

// ── Historial: la flecha «atrás» (y la del navegador) vuelve a la vista, conversación o pieza anterior ──
const Nav = { restoring: false, depth: 0 };
const navUrl = (e) => (e.draft ? `#guion/${e.draft}` : e.piece ? `#pieza/${e.piece.marca}/${e.piece.id}` : e.thread ? `#chat/${e.thread}` : `#${e.view}`);
const navKey = (e) => JSON.stringify({ view: e?.view, thread: e?.thread || null, piece: e?.piece?.id || null, draft: e?.draft || null });
function newChat() {
  if (state.polling) return toast("Espera a que Atlas termine el encargo en curso");
  showView("chat", { push: false });
  closeMenu();
  navPush({ view: "chat", nueva: Date.now() });
  freshThread();
}
function updateBack() {
  const b = $("#backBtn");
  if (b) b.disabled = !(Nav.depth > 0);
}
function navPush(entry) {
  if (Nav.restoring) return;
  if (history.state && navKey(history.state) === navKey(entry)) return;
  Nav.depth = (history.state?.depth ?? Nav.depth) + 1;
  history.pushState({ ...entry, depth: Nav.depth }, "", navUrl(entry));
  updateBack();
}
function navReplace(entry, depth) {
  if (Nav.restoring) return;
  Nav.depth = depth ?? history.state?.depth ?? Nav.depth;
  history.replaceState({ ...entry, depth: Nav.depth }, "", navUrl(entry));
  updateBack();
}
function goBack() {
  if (Nav.depth > 0) history.back();
}
/** Vuelve a dejar la página como estaba en esa entrada del historial. */
async function applyNav(st) {
  Nav.restoring = true;
  Nav.depth = st?.depth ?? 0;
  try {
    const view = st?.view && VIEWS[st.view] ? st.view : "hoy";
    if (view === "studio") return await openDraft(st.draft);
    showView(view);
    if (view === "chat") {
      if (st?.thread && st.thread !== state.threadId) await openThread(st.thread);
      else if (!st?.thread && state.threadId && !state.polling) freshThread();
    }
    if (view === "pieces") {
      const box = $("#pieceDetail");
      if (st?.piece) {
        await loadPieces();
        const p = (state.pieces || []).find((x) => x.id === st.piece.id);
        if (p) showPiece(p);
      } else { box.querySelector("video")?.pause(); box.classList.add("hidden"); }
    }
  } finally {
    Nav.restoring = false;
    updateBack();
  }
}
window.addEventListener("popstate", (e) => {
  applyNav(e.state).catch((err) => toast(err.message, true));
});
document.querySelectorAll("nav button").forEach((b) => {
  const v = VIEWS[b.dataset.view];
  b.replaceChildren(icon(v.icon), waveText(v.label));
  b.addEventListener("click", () => showView(b.dataset.view));
});
const closeMenu = () => $("#shell").classList.remove("menu");
$("#menuBtn").append(icon("menu"));
$("#backBtn").append(icon("back"));
$("#backBtn").addEventListener("click", goBack);
$("#menuBtn").addEventListener("click", () => $("#shell").classList.toggle("menu"));
$("#scrim").addEventListener("click", closeMenu);
$("#newThread").append(icon("plus"), waveText("Nueva conversación"));
$("#micBtn").append(icon("mic"));
$("#sendBtn").append(icon("send"));
/** La caja de escritura crece con el texto. */
function autoGrow() {
  const t = $("#draft");
  t.style.height = "auto";
  t.style.height = Math.min(t.scrollHeight, 220) + "px";
}
$("#draft").addEventListener("input", autoGrow);
$("#ruleForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const rule = $("#ruleText").value.trim();
  if (!rule) return;
  try {
    await api("/api/rules", { method: "POST", body: JSON.stringify({ agent: $("#ruleAgent").value, rule }) });
    $("#ruleText").value = "";
    toast("Regla guardada");
    loadLearning();
  } catch (e) {
    toast(e.message, true);
  }
});
$("#libForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  try {
    await api(`/api/knowledge/${state.brand}`, { method: "POST", body: JSON.stringify({ title: $("#libDocTitle").value, text: $("#libDocText").value, file: libEditing || undefined }) });
    toast(libEditing ? "Documento actualizado" : "Documento guardado en la biblioteca");
    resetDocForm();
    loadLibrary();
  } catch (e) {
    toast(e.message, true);
  }
});
$("#libCancel").addEventListener("click", resetDocForm);
$("#taskFreq").addEventListener("change", syncTaskFreq);
$("#taskCancel").addEventListener("click", resetTaskForm);
$("#taskForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const f = $("#taskFreq").value;
  const payload = {
    name: $("#taskName").value,
    prompt: $("#taskPrompt").value,
    brand: $("#taskBrand").value,
    frequency: f,
    weekday: f === "semanal" ? Number($("#taskWeekday").value) : null,
    monthday: f === "mensual" ? Number($("#taskMonthday").value) : null,
    time: $("#taskTime").value,
  };
  try {
    await api(taskEditing ? `/api/tareas/${taskEditing}` : "/api/tareas", { method: taskEditing ? "PUT" : "POST", body: JSON.stringify(payload) });
    toast(taskEditing ? "Tarea actualizada" : "Tarea creada");
    resetTaskForm();
    loadTasks();
  } catch (e) {
    toast(e.message, true);
  }
});
$("#libImport").addEventListener("click", async (ev) => {
  const btn = ev.currentTarget;
  btn.disabled = true;
  btn.textContent = "Importando… (1-2 min)";
  try {
    const r = await api(`/api/knowledge/${state.brand}/importar`, { method: "POST" });
    toast(`${r.pages} páginas importadas` + (r.errors.length ? ` (${r.errors.length} no se pudieron leer)` : ""));
    loadLibrary();
  } catch (e) {
    toast(e.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = "Reimportar la web";
  }
});
// Cabecera de Instagram, con el formulario para añadir cuentas.
$("#igHero").append(pageHero("lince", "point", "Qué funciona en Instagram", h("span", { id: "igSummary" }, "Lince compara cuentas y te dice qué les funciona."),
  h("form", { class: "task-ask", id: "addProfile" }, h("input", { type: "text", id: "handle", placeholder: "@cuenta o enlace de Instagram", "aria-label": "Cuenta de Instagram", autocomplete: "off", spellcheck: "false" }), h("button", { type: "submit", class: "btn", id: "addBtn" }, icon("search"), "Analizar")),
  h("label", { class: "switch onblue" }, h("input", { type: "checkbox", role: "switch", id: "follow" }), h("i"), "Seguir esta cuenta cada semana")));
$("#follow").checked = true;
$("#newThread").addEventListener("click", newChat);
$("#searchBtn").append(icon("search"), h("span", {}, "Buscar"), h("kbd", {}, "Ctrl K"));
$("#searchBtn").addEventListener("click", openPalette);
$("#ctx").addEventListener("click", () => {
  const off = $("#ctx").classList.toggle("off");
  $("#ctx").setAttribute("aria-pressed", String(!off));
});
$("#brand").addEventListener("change", (e) => { state.brand = e.target.value; state.pieces = null; closePiece(); loadDrafts().catch(() => {}); if (!$("#view-pieces").classList.contains("hidden")) loadPieces().catch((err) => toast(err.message, true)); state.renderKey = null; if (!state.threadId) renderMessages([], null); });
$("#theme").value = document.documentElement.dataset.theme || "auto";
$("#theme").addEventListener("change", (e) => {
  const t = e.target.value;
  if (t === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
  try { localStorage.setItem("tema", t); } catch {}
});
$("#sendForm").addEventListener("submit", (e) => { e.preventDefault(); stopMic(); send(); });
$("#model").addEventListener("change", (e) => { try { localStorage.setItem("modelo", e.target.value); } catch {} });

// Dictado por voz con el reconocimiento del navegador (Chrome y Edge), en español de España.
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
function stopMic() { if (rec) rec.stop(); }
// Avisos del micrófono, generados con Web Audio: suben al escuchar, bajan al parar y grave si falla.
let micAudio = null;
const MIC_NOTES = { start: [660, 990], stop: [880, 587], error: [220, 185] };
function micSound(kind) {
  try {
    const at = micAudio.currentTime + 0.01;
    MIC_NOTES[kind].forEach((freq, i) => {
      const t = at + i * 0.11;
      const osc = micAudio.createOscillator();
      const gain = micAudio.createGain();
      osc.type = kind === "error" ? "triangle" : "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.22, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      osc.connect(gain).connect(micAudio.destination);
      osc.start(t);
      osc.stop(t + 0.2);
    });
  } catch {
    // Sin sonido en este navegador: el dictado funciona igual.
  }
}
if (!Recognition) {
  $("#micBtn").disabled = true;
  $("#micBtn").setAttribute("aria-label", "Dictado no disponible en este navegador");
  $("#micBtn").title = "Este navegador no permite dictar: usa Chrome o Edge";
}
$("#micBtn").addEventListener("click", () => {
  if (rec) return stopMic();
  // El audio se activa con el clic (los navegadores no dejan sonar nada antes).
  try { micAudio ??= new AudioContext(); micAudio.resume(); } catch {}
  let heard = false, failed = false;
  rec = new Recognition();
  // Suena cuando ya está escuchando de verdad, no al pulsar.
  rec.onaudiostart = () => { if (!heard) { heard = true; micSound("start"); } };
  rec.lang = "es-ES";
  rec.continuous = true;
  rec.interimResults = true;
  const base = $("#draft").value.trim();
  let finalText = "";
  rec.onresult = (ev) => {
    let interim = "";
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const t = ev.results[i][0].transcript;
      if (ev.results[i].isFinal) finalText += t; else interim += t;
    }
    $("#draft").value = [base, (finalText + interim).trim()].filter(Boolean).join(" ");
  };
  rec.onerror = (ev) => {
    if (ev.error !== "no-speech" && ev.error !== "aborted") { failed = true; micSound("error"); }
    if (ev.error === "not-allowed") toast("Permite el micrófono en el navegador para dictar", true);
    else if (ev.error !== "no-speech" && ev.error !== "aborted") toast("Error del micrófono: " + ev.error, true);
  };
  rec.onend = () => { if (heard && !failed) micSound("stop"); rec = null; $("#micBtn").classList.remove("on"); $("#micBtn").title = "Dictar el encargo"; $("#draft").focus(); };
  rec.start();
  $("#micBtn").classList.add("on");
  $("#micBtn").title = "Escuchando… pulsa para parar";
});
$("#draft").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); return; }
  // Tab: con la caja vacía pone la primera sugerencia; si ya hay una, pasa a la siguiente.
  const sugs = state.suggestions || [];
  if (e.key === "Tab" && !e.shiftKey && sugs.length) {
    const v = e.target.value.trim();
    const i = sugs.indexOf(v);
    if (!v || i >= 0) {
      e.preventDefault();
      e.target.value = sugs[(i + 1) % sugs.length];
      autoGrow();
    }
  }
});
$("#addProfile").addEventListener("submit", async (e) => {
  e.preventDefault();
  const username = $("#handle").value.trim();
  if (!username) return;
  $("#addBtn").disabled = true;
  $("#addBtn").replaceChildren(icon("search"), "Analizando…");
  try {
    await api("/api/profiles", { method: "POST", body: JSON.stringify({ username, track: $("#follow").checked }) });
    $("#handle").value = "";
    toast("Cuenta analizada");
    await loadProfiles();
  } catch (err) {
    toast(err.message, true);
  } finally {
    $("#addBtn").disabled = false;
    $("#addBtn").replaceChildren(icon("search"), "Analizar");
  }
});

loadEstado()
  .then(async () => {
    renderMessages([], null);
    Cosmos.start(document.querySelector("#view-chat .panel"));
    loadDrafts().catch(() => {});
    await routeFromHash(0);
    return loadThreads();
  })
  .catch((e) => toast(e.message, true));
