// ── Aprendizaje (pestaña Equipo) ──
async function loadLearning() {
  const data = await api("/api/learning");
  const name = (slug) => (slug === "todos" ? "Todos" : agentOf(slug).name);
  const sel = $("#ruleAgent");
  if (!sel.options.length) sel.replaceChildren(...data.targets.map((t) => h("option", { value: t }, name(t))));
  const del = (kind, id) => async () => {
    if (!(await ask({ title: kind === "rules" ? "¿Borrar esta regla?" : "¿Borrar este ejemplo?", text: "No se puede deshacer.", ok: "Borrar", danger: true }))) return;
    await api(`/api/${kind}/${id}`, { method: "DELETE" }).catch((e) => toast(e.message, true));
    loadLearning();
  };
  $("#rules").replaceChildren(
    ...(data.rules.length
      ? data.rules.map((r) => h("tr", {}, h("td", {}, name(r.agent)), h("td", {}, r.rule), h("td", {}, h("button", { class: "x", title: "Borrar", onclick: del("rules", r.id) }, "✕"))))
      : [h("tr", {}, h("td", { colspan: "3", class: "sub" }, "Aún no hay reglas."))]),
  );
  $("#examples").replaceChildren(
    ...(data.examples.length
      ? data.examples.map((e) =>
          h("tr", {},
            h("td", {}, name(e.agent)),
            h("td", {}, h("details", {}, h("summary", {}, e.task || "(sin encargo)"), h("div", {}, e.content))),
            h("td", {}, h("button", { class: "x", title: "Borrar", onclick: del("examples", e.id) }, "✕")),
          ),
        )
      : [h("tr", {}, h("td", { colspan: "3", class: "sub" }, "Aún no hay ejemplos. Dale 👍 a una respuesta o a un informe que te guste."))]),
  );
}

// ── Tareas automáticas (pestaña Equipo) ──
let taskEditing = null;
const when = (iso) => (iso ? new Date(iso).toLocaleString("es-ES", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");
function syncTaskFreq() {
  const f = $("#taskFreq").value;
  $("#taskWeekday").classList.toggle("hidden", f !== "semanal");
  $("#taskMonthdayLabel").classList.toggle("hidden", f !== "mensual");
}
async function loadTasks() {
  const tasks = await api("/api/tareas");
  const bsel = $("#taskBrand");
  if (!bsel.options.length)
    bsel.replaceChildren(h("option", { value: "" }, "Marca por defecto"), ...(state.estado?.marcas || []).map((b) => h("option", { value: b.slug }, b.name)));
  $("#tasks").replaceChildren(
    ...(tasks.length
      ? tasks.map((t) =>
          h("tr", {},
            h("td", {}, h("b", {}, t.name), h("span", { class: "sub" }, t.prompt.length > 110 ? t.prompt.slice(0, 110) + "…" : t.prompt)),
            h("td", {}, t.horario, t.enabled ? null : h("span", { class: "tag" }, "pausada")),
            h("td", {}, t.enabled ? when(t.proxima) : "—"),
            h("td", {}, t.last_thread_id ? h("a", { href: "#", onclick: (ev) => { ev.preventDefault(); document.querySelector('nav button[data-view="chat"]').click(); openThread(t.last_thread_id); } }, "Ver resultado") : "—"),
            h("td", {}, h("div", { class: "tacts" },
              h("button", { class: "btn light", type: "button", title: "Ejecutar ahora", "aria-label": `Ejecutar ahora «${t.name}»`, onclick: () => runTaskNow(t) }, "▶"),
              h("button", { class: "btn light", type: "button", "aria-label": `${t.enabled ? "Pausar" : "Activar"} «${t.name}»`, onclick: () => toggleTask(t) }, t.enabled ? "Pausar" : "Activar"),
              h("button", { class: "btn light", type: "button", "aria-label": `Editar «${t.name}»`, onclick: () => editTask(t) }, "Editar"),
              h("button", { class: "x", type: "button", title: "Borrar", "aria-label": `Borrar la tarea «${t.name}»`, onclick: () => removeTask(t) }, "✕"),
            )),
          ),
        )
      : [h("tr", {}, h("td", { colspan: "5", class: "sub" }, "No hay tareas automáticas."))]),
  );
}
function editTask(t) {
  taskEditing = t.id;
  $("#taskName").value = t.name;
  $("#taskPrompt").value = t.prompt;
  $("#taskFreq").value = t.frequency;
  $("#taskWeekday").value = String(t.weekday || 1);
  $("#taskMonthday").value = String(t.monthday || 1);
  $("#taskTime").value = t.time;
  $("#taskBrand").value = t.brand || "";
  syncTaskFreq();
  $("#taskSave").textContent = "Guardar cambios";
  $("#taskCancel").classList.remove("hidden");
  $("#taskName").focus();
}
function resetTaskForm() {
  taskEditing = null;
  $("#taskForm").reset();
  syncTaskFreq();
  $("#taskSave").textContent = "Crear tarea";
  $("#taskCancel").classList.add("hidden");
}
async function toggleTask(t) {
  await api(`/api/tareas/${t.id}`, { method: "PUT", body: JSON.stringify({ enabled: !t.enabled }) }).catch((e) => toast(e.message, true));
  loadTasks();
}
async function runTaskNow(t) {
  if (!(await ask({ title: `¿Ejecutar ahora «${t.name}»?`, text: "Atlas empezará en una conversación nueva.", ok: "Ejecutar" }))) return;
  try {
    const r = await api(`/api/tareas/${t.id}/ejecutar`, { method: "POST" });
    toast("Tarea lanzada: la tienes en Atlas y equipo");
    document.querySelector('nav button[data-view="chat"]').click();
    state.threadId = r.threadId;
    loadThreads();
    follow(r.threadId, r.runId);
  } catch (e) {
    toast(e.message, true);
  }
}
async function removeTask(t) {
  if (!(await ask({ title: `¿Borrar la tarea «${t.name}»?`, text: "Las conversaciones que ya creó se quedan. No se puede deshacer.", ok: "Borrar", danger: true }))) return;
  await api(`/api/tareas/${t.id}`, { method: "DELETE" }).catch((e) => toast(e.message, true));
  if (taskEditing === t.id) resetTaskForm();
  loadTasks();
}

// ── Biblioteca de la marca (pestaña Equipo) ──
let libEditing = null;
async function loadLibrary() {
  const brand = state.brand;
  const b = (state.estado?.marcas || []).find((x) => x.slug === brand);
  $("#libTitle").textContent = "Biblioteca de " + (b ? b.name : brand);
  const docs = await api(`/api/knowledge/${brand}`);
  if (brand !== state.brand) return;
  state.libDocs = docs;
  const own = docs.filter((d) => !d.imported);
  $("#libStats").textContent = `${docs.length - own.length} páginas de la web · ${own.length} documentos propios`;
  const row = (d) =>
    h("tr", {},
      h("td", {},
        d.imported ? h("a", { href: d.source, target: "_blank", rel: "noreferrer" }, d.title) : h("a", { href: "#", onclick: (ev) => { ev.preventDefault(); editDoc(d.file); } }, d.title),
        h("span", { class: "tag" }, d.imported ? "web" : "propio"),
      ),
      h("td", { class: "n" }, num(d.chars) + " car."),
      h("td", {}, d.imported ? null : h("button", { class: "x", title: "Borrar", onclick: () => removeDoc(d) }, "✕")),
    );
  state.libRow = row;
  drawLibrary();
}
/** La tabla de la biblioteca: los documentos propios a la vista; las páginas de la web, plegadas salvo al buscar. */
function drawLibrary() {
  const docs = state.libDocs || [];
  const row = state.libRow;
  const words = fold($("#libSearch").value).split(/\s+/).filter(Boolean);
  const hit = (d) => words.every((w) => fold(`${d.title} ${d.source || ""} ${d.file}`).includes(w));
  const own = docs.filter((d) => !d.imported && hit(d)), web = docs.filter((d) => d.imported && hit(d));
  const empty = (text) => [h("tr", {}, h("td", { colspan: "3", class: "sub" }, text))];
  if (!docs.length) return $("#library").replaceChildren(...empty("La biblioteca está vacía. Pulsa «Reimportar la web» o añade un documento."));
  if (!own.length && !web.length) return $("#library").replaceChildren(...empty("Ningún documento coincide con la búsqueda."));
  const open = words.length > 0 || state.libWebOpen;
  const toggle = web.length && !words.length
    ? h("tr", {}, h("td", { colspan: "3" }, h("button", { type: "button", class: "linkbtn libweb", "aria-expanded": String(!!state.libWebOpen), onclick: () => { state.libWebOpen = !state.libWebOpen; drawLibrary(); $("#library .libweb").focus(); } }, `${state.libWebOpen ? "Ocultar" : "Ver"} las ${web.length} páginas importadas de la web`)))
    : null;
  $("#library").replaceChildren(...own.map(row), ...[toggle].filter(Boolean), ...(open ? web.map(row) : []));
}
async function editDoc(file) {
  const d = await api(`/api/knowledge/${state.brand}/${file}`);
  libEditing = file;
  $("#libDocTitle").value = d.title;
  $("#libDocText").value = d.text;
  $("#libSave").textContent = "Guardar cambios";
  $("#libCancel").classList.remove("hidden");
  $("#libDocTitle").focus();
}
function resetDocForm() {
  libEditing = null;
  $("#libDocTitle").value = "";
  $("#libDocText").value = "";
  $("#libSave").textContent = "Guardar documento";
  $("#libCancel").classList.add("hidden");
}
async function removeDoc(d) {
  if (!(await ask({ title: `¿Borrar «${d.title}» de la biblioteca?`, text: "No se puede deshacer.", ok: "Borrar", danger: true }))) return;
  await api(`/api/knowledge/${state.brand}/${d.file}`, { method: "DELETE" }).catch((e) => toast(e.message, true));
  if (libEditing === d.file) resetDocForm();
  loadLibrary();
}

// ── Copias de seguridad (pestaña Equipo) ──
async function loadBackups() {
  const info = await api("/api/copias");
  const box = $("#backups");
  const btn = h("button", { type: "button", class: "btn light", onclick: async () => {
    btn.disabled = true;
    btn.textContent = "Copiando…";
    try { await api("/api/copias", { method: "POST" }); toast("Copia hecha y comprobada"); } catch (e) { toast(e.message, true); }
    await loadBackups().catch((e) => toast(e.message, true));
  } }, "Hacer una copia ahora");
  box.replaceChildren(...[
    h("p", { class: "sub" }, "Una copia automática al día de las conversaciones, los guiones, las piezas, la biblioteca y la configuración. Las claves no se copian."),
    info.error ? h("div", { class: "demo" }, `La última copia falló (${fullWhen(info.error.fecha)}): ${info.error.mensaje}`) : null,
    h("div", { class: "dstate" },
      info.ultima ? h("span", { class: "dchip ok" }, `Última copia buena: ${fullWhen(info.ultima.fecha)}`) : h("span", { class: "dchip warn" }, "Todavía no hay ninguna copia"),
      info.bases ? h("span", { class: "dchip" }, info.bases === 1 ? "1 copia guardada" : `${info.bases} copias guardadas`) : null),
    h("p", { class: "sub", style: "overflow-wrap:anywhere" }, `Carpeta: ${info.carpeta}`),
    btn,
  ].filter(Boolean));
}
