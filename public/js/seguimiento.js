// ── Seguimiento: cómo trabaja el equipo, qué cuesta y el recorrido de cada encargo ──
const usd = (n, digits = 3) => (n == null ? "—" : n.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: digits }) + " $");
/** «Menos de 1 ms», «850 ms», «4,2 s», «47 s» o «2 min 5 s». */
const secs = (ms) => {
  if (ms == null) return "—";
  if (ms === 0) return "0 s";
  if (ms < 1) return "Menos de 1 ms";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 10_000) return `${(ms / 1000).toLocaleString("es-ES", { maximumFractionDigits: 1 })} s`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ""}`;
  return `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
};
const STATUS = { done: ["ok", "check", "Terminado"], failed: ["bad", "alert", "No terminó"], running: ["run", "pulse", "En curso"] };
const TOOL_NAME = {
  crear_reel: "Guion de reel", crear_carrusel: "Guion de carrusel", auditar_web: "Auditoría web", consultar_biblioteca: "Biblioteca", leer_pagina: "Lectura de páginas",
  kit_de_marca: "Kit de marca", buscar_en_web: "Búsqueda en la web", noticias: "Noticias", ver_fuentes: "Consulta de fuentes", analizar_perfil: "Análisis de perfiles",
  fuentes: "Lista de medios", ver_borrador: "Lectura de guiones", visibilidad_ia: "Visibilidad en la IA", gasto_ia: "Gasto de IA", comprobar_guion: "Comprobación de guiones",
  perfiles_guardados: "Perfiles guardados", top_hashtag: "Hashtags", metricas_cuenta: "Métricas de la cuenta", montar_pieza: "Montaje de piezas",
  rehacer_parte: "Rehacer una parte", proponer_regla: "Propuesta de reglas", datos_instagram: "Datos de Instagram",
};
const toolName = (k) => TOOL_NAME[k] || (k ? k.charAt(0).toUpperCase() + k.slice(1).replace(/_/g, " ") : "Herramienta");
Object.assign(state, { traceDays: 30, traceMeasure: "encargos", agentMeasure: "cost_usd", allTools: false, runFilter: "todos", runSearch: "", runLimit: 12, trace: null });
/** Lo que se pidió en ese encargo. Las tareas automáticas conservan su nombre. */
function runTitle(e) {
  const text = String(e.request || "").split("\n\nGuion abierto:")[0].replace(/\s+/g, " ").replace(/^Cambia el guion https?:\/\/\S+?#guion\/[\w-]+:?\s*/i, "").trim();
  if (!text || e.title.startsWith("⏱")) return threadName(e.title);
  const name = threadName(text, true);
  return name.length > 150 ? `${name.slice(0, 149).trimEnd()}…` : name;
}
const runTime = (e) => (e.completed_at ? Date.parse(e.completed_at) - Date.parse(e.created_at) : null);

let traceSeq = 0;
async function loadTrace() {
  const mine = ++traceSeq;
  const box = $("#trace");
  // Mientras llegan los datos nuevos, los de antes se quedan, atenuados.
  box.classList.add("stale");
  try {
    const data = await api("/api/seguimiento?dias=" + state.traceDays);
    if (mine !== traceSeq) return;
    state.trace = data;
    drawTrace();
  } finally {
    if (mine === traceSeq) box.classList.remove("stale");
  }
}
// Con algún encargo en marcha, se actualiza sola.
setInterval(() => {
  if (state.view === "trace" && !document.hidden && state.trace?.panel.en_curso && !document.querySelector("dialog[open]") && !$("#trace").contains(document.activeElement)) loadTrace().catch(() => {});
}, 10000);

function drawTrace() {
  const { resumen: r, panel: p, dias } = state.trace;
  const finished = p.terminados + r.failed;
  const rate = finished ? p.terminados / finished : 0;
  const reviewed = p.revision.a_la_primera + p.revision.corregidas;
  const period = h("div", { class: "seg small glass", role: "group", "aria-label": "Periodo" }, ...[7, 30, 90].map((d) =>
    h("button", { type: "button", "data-days": d, class: d === dias ? "on" : "", "aria-pressed": String(d === dias), onclick: async () => {
      state.traceDays = d;
      state.runLimit = 12;
      await loadTrace().catch(fail);
      $(`#trace [data-days="${d}"]`)?.focus();
    } }, `${d} días`)));
  const text = !r.runs
    ? "No hay encargos en este periodo."
    : `${!finished ? "Aún no ha terminado ningún encargo" : p.terminados === finished ? (finished === 1 ? "El único encargo terminó bien" : `Los ${finished} encargos terminaron bien`) : `${p.terminados} de ${finished} encargos terminaron bien`}${p.en_curso ? ` y hay ${p.en_curso} en marcha` : ""}. ${p.mediana_ms == null ? "" : `Uno normal tarda ${secs(p.mediana_ms)} y cuesta ${usd(r.cost_usd / r.runs)}.`}`;
  const hero = pageHero("cifra", p.en_curso ? "busy" : "wave", "Así trabaja el equipo", text, period);
  if (!r.runs) return $("#trace").replaceChildren(hero, h("div", { class: "pempty" }, icon("pulse"), h("b", {}, "Nada que enseñar todavía"), h("span", {}, "Haz un encargo o elige un periodo más largo.")));
  $("#trace").replaceChildren(
    hero,
    h("div", { class: "kpis" },
      finished ? kpi(ring(rate), "Terminan bien", `${r.failed ? Math.min(99, Math.round(rate * 100)) : 100} %`, r.failed ? (r.failed === 1 ? "1 no terminó" : `${r.failed} no terminaron`) : "Ninguno ha fallado") : null,
      kpi("clock", "Tiempo normal", secs(p.mediana_ms), p.p90_ms == null ? null : `9 de cada 10, en ${secs(p.p90_ms)} o menos`),
      kpi("coin", "Gasto total", usd(r.cost_usd, 2), `${usd(r.cost_usd / r.runs)} por encargo`),
      kpi("search", "Lupa corrigió", reviewed ? `${p.revision.corregidas} de ${reviewed}` : "—", "respuestas revisadas antes de dártelas"),
      r.rated_up + r.rated_down ? kpi("spark", "Tus valoraciones", `${r.rated_up} 👍 · ${r.rated_down} 👎`, "de respuestas") : null),
    h("div", { class: "cgrid" }, dayCard(p), reviewCard(p.revision)),
    h("div", { class: "cgrid even" }, agentCard(r), toolCard(r)),
    h("section", { class: "chart" }, runsHead(), h("div", { id: "runList" })),
  );
  drawRuns();
}

/** Cambia una medida y vuelve a pintar sin perder el foco. */
function remeasure(key, card) {
  return (value) => {
    state[key] = value;
    drawTrace();
    $(`#trace .${card} .seg .on`)?.focus();
  };
}

function dayCard(p) {
  const M = {
    encargos: ["Encargos", (d) => [{ value: d.encargos - d.fallidos, cls: "c1" }, { value: d.fallidos, cls: "cbad" }], (n) => num(n), (d) => (d.fallidos ? `${d.encargos} (${d.fallidos} sin terminar)` : num(d.encargos))],
    gasto: ["Gasto", (d) => [{ value: d.coste_usd, cls: "c1" }], (n) => usd(n, 2), (d) => usd(d.coste_usd)],
    tiempo: ["Tiempo normal", (d) => [{ value: d.mediana_ms || 0, cls: "c1" }], (n) => secs(n), (d) => secs(d.mediana_ms)],
  };
  const [, parts, format, text] = M[state.traceMeasure];
  const when = (dia, opts) => new Date(`${dia}T12:00:00`).toLocaleDateString("es-ES", opts);
  const short = { day: "numeric", month: "short" };
  const days = p.por_dia;
  return chartCard("Día a día", days.length < state.trace.dias ? `Desde el ${when(days[0].dia, short)}` : `Últimos ${days.length} días`, [
    columns(days.map((d) => ({ label: when(d.dia, short), tip: when(d.dia, { weekday: "long", ...short }), parts: parts(d), text: text(d), ...(state.traceMeasure === "encargos" ? { cap: num(d.encargos) } : {}) })), { format, integer: state.traceMeasure === "encargos" }),
    state.traceMeasure === "encargos" && days.some((d) => d.fallidos) ? h("ul", { class: "legend" }, h("li", {}, h("i", { class: "c1" }), "Terminados o en curso"), h("li", {}, h("i", { class: "cbad" }), "⚠ No terminaron")) : null,
    dataTable(["Día", "Encargos", "No terminaron", "Gasto", "Tiempo normal"], [...days].reverse().map((d) => [when(d.dia, short), num(d.encargos), num(d.fallidos), usd(d.coste_usd), secs(d.mediana_ms)])),
  ].filter(Boolean), { cls: "ch-day", controls: measurePicker("Qué se mide por día", Object.entries(M).map(([k, v]) => [k, v[0]]), state.traceMeasure, remeasure("traceMeasure", "ch-day")) });
}

function reviewCard(v) {
  const total = v.a_la_primera + v.corregidas + v.sin_revisar;
  const latest = state.trace.encargos.filter((e) => e.review?.corrected && e.review.problems?.length).slice(0, 2);
  return chartCard("La revisión de Lupa", "Lupa revisa las respuestas de Atlas antes de dártelas. Si ve algo mal, Atlas las corrige.",
    total
      ? [h("div", { class: "lupa" }, avatar("lupa"), h("p", {}, v.corregidas ? `Lupa pidió cambios en ${v.corregidas} de ${v.a_la_primera + v.corregidas} respuestas revisadas. Abre un encargo para ver qué encontró.` : "Lupa no ha tenido que corregir ninguna respuesta.")),
         splitBar([{ name: "Bien a la primera", value: v.a_la_primera, cls: "c1" }, { name: "Corregidas", value: v.corregidas, cls: "c2" }, { name: "Sin revisar", value: v.sin_revisar, cls: "c0" }]),
         latest.length ? h("div", { class: "found" }, h("h4", {}, "Lo último que encontró"), ...latest.map((e) =>
           h("button", { type: "button", class: "trow", onclick: () => showRun(e.id).catch(fail) }, h("span", { class: "tstate warn" }, icon("search")), h("span", {}, h("span", { class: "found-text" }, e.review.problems[0]), h("small", {}, fullWhen(e.created_at)))))) : null].filter(Boolean)
      : h("p", { class: "sub" }, "Todavía no hay respuestas terminadas."));
}

function agentCard(r) {
  const M = { cost_usd: ["Gasto", usd], ms: ["Tiempo", secs], calls: ["Intervenciones", num] };
  const key = state.agentMeasure;
  const format = M[key][1];
  const rows = [...r.per_agent].sort((a, b) => b[key] - a[key]);
  const tools = r.per_tool.reduce((n, t) => n + t.cost_usd, 0);
  return chartCard("Quién hace qué", key === "cost_usd" ? "Lo que gasta cada agente al pensar, sin contar sus herramientas" : key === "ms" ? "Tiempo que pasa pensando cada agente" : "Veces que ha intervenido cada agente", [
    rows.length
      ? barList(rows.map((a) => ({ lead: avatar(a.agent, "sm"), name: agentOf(a.agent).name, value: a[key], text: format(a[key]), note: agentOf(a.agent).role })))
      : h("p", { class: "sub" }, "Se registra a partir de los encargos nuevos."),
    key === "cost_usd" && tools > 0 ? h("p", { class: "sub" }, `Aparte, las herramientas (voz, búsquedas, comprobaciones…) suman ${usd(tools)}. Los encargos anteriores al seguimiento solo cuentan en el gasto total.`) : null,
  ].filter(Boolean), { cls: "ch-agent", controls: measurePicker("Qué se mide por agente", Object.entries(M).map(([k, v]) => [k, v[0]]), key, remeasure("agentMeasure", "ch-agent")) });
}

function toolCard(r) {
  const rows = [...r.per_tool].sort((a, b) => b.errors - a.errors || b.calls - a.calls);
  const shown = state.allTools ? rows : rows.slice(0, 7);
  return chartCard("Fiabilidad de las herramientas", "Usos que salieron bien. Un fallo es un intento que hubo que repetir o cambiar: no significa que el encargo fallara.", [
    rows.length
      ? h("ul", { class: "toollist" }, ...shown.map((t) => {
          const ok = t.calls - t.errors;
          return h("li", {},
            h("span", { class: "tstate " + (t.errors ? "warn" : "ok"), "aria-hidden": "true" }, icon(t.errors ? "alert" : "check")),
            h("div", { class: "bar-main" },
              h("div", { class: "bar-top" }, h("span", {}, toolName(t.name)), h("b", {}, t.errors ? `${ok} de ${t.calls} bien` : t.calls === 1 ? "1 uso, sin fallos" : `${t.calls} usos, sin fallos`)),
              h("div", { class: "bar-track" }, ok ? h("i", { style: `width:${(ok / t.calls) * 100}%` }) : null),
              h("small", {}, `${secs(t.ms / Math.max(t.calls, 1))} de media${t.cost_usd ? ` · ${usd(t.cost_usd)} en total` : ""}`)));
        }))
      : h("p", { class: "sub" }, "Todavía no se ha usado ninguna."),
    rows.length > 7 ? h("button", { type: "button", class: "linkbtn toolmore", "aria-expanded": String(state.allTools), onclick: () => { state.allTools = !state.allTools; drawTrace(); $("#trace .toolmore").focus(); } }, state.allTools ? "Ver menos" : `Ver las ${rows.length} herramientas`) : null,
  ].filter(Boolean));
}

// Lista de encargos
const RUN_FILTERS = {
  todos: ["Todos", () => true],
  corregidos: ["Corregidos por Lupa", (e) => e.review?.corrected],
  avisos: ["Con fallos de herramientas", (e) => e.tool_errors > 0],
  fallidos: ["No terminaron", (e) => e.status === "failed"],
};
function runsHead() {
  const search = h("input", { type: "search", placeholder: "Buscar un encargo", "aria-label": "Buscar un encargo", oninput: (e) => { state.runSearch = e.target.value; state.runLimit = 12; drawRuns(); } });
  search.value = state.runSearch;
  const filter = h("select", { "aria-label": "Qué encargos se ven", onchange: (e) => { state.runFilter = e.target.value; state.runLimit = 12; drawRuns(); } }, ...Object.entries(RUN_FILTERS).map(([k, [text]]) => h("option", { value: k }, text)));
  filter.value = state.runFilter;
  const { total, encargos } = state.trace;
  return h("header", {}, h("div", {}, h("h3", {}, "Encargos"), h("p", {}, total > encargos.length ? `Los ${encargos.length} más recientes, de ${total}. Pulsa uno para ver su recorrido.` : "Pulsa uno para ver su recorrido paso a paso.")), h("div", { class: "pfilters" }, search, filter));
}
function drawRuns() {
  const words = fold(state.runSearch).split(/\s+/).filter(Boolean);
  const found = state.trace.encargos.filter((e) => RUN_FILTERS[state.runFilter][1](e) && words.every((w) => fold(`${e.title} ${runTitle(e)} ${e.agents.map((a) => agentOf(a).name).join(" ")}`).includes(w)));
  const shown = found.slice(0, state.runLimit);
  const longest = Math.max(1, ...found.map((e) => runTime(e) || 0));
  $("#runList").replaceChildren(
    ...[
      shown.length ? h("ul", { class: "runs" }, ...shown.map((e) => h("li", {}, runRow(e, longest)))) : h("div", { class: "pempty" }, icon("search"), h("b", {}, "No hay encargos así"), h("span", {}, "Prueba con otras palabras u otro filtro.")),
      found.length > shown.length ? h("button", { type: "button", class: "btn light", onclick: () => {
        const n = state.runLimit;
        state.runLimit += 20;
        drawRuns();
        document.querySelectorAll("#runList .run")[n]?.focus();
      } }, `Ver más (quedan ${found.length - shown.length})`) : null,
    ].filter(Boolean));
}
function runChips(e) {
  return [
    e.review?.corrected ? h("span", { class: "dchip warn" }, "Lupa la corrigió") : e.review && !e.review.skipped ? h("span", { class: "dchip ok" }, "Bien a la primera") : null,
    e.tool_errors ? h("span", { class: "dchip" }, e.tool_errors === 1 ? "1 fallo de herramienta" : `${e.tool_errors} fallos de herramientas`) : null,
    e.rating === "up" ? h("span", { class: "dchip ok" }, "👍 Te gustó") : e.rating === "down" ? h("span", { class: "dchip warn" }, "👎 Mejorable") : null,
  ].filter(Boolean);
}
function runRow(e, longest) {
  const [cls, ic, label] = STATUS[e.status] || STATUS.running;
  const time = runTime(e);
  return h("button", { type: "button", class: "run", onclick: () => showRun(e.id).catch(fail) },
    h("span", { class: "rstate " + cls, role: "img", "aria-label": label, title: label }, icon(ic)),
    h("span", { class: "rmain" }, h("b", {}, e.title.startsWith("⏱") ? "⏱ " : null, runTitle(e)), h("small", {}, `${fullWhen(e.created_at)} · ${e.steps} pasos`), h("span", { class: "row" }, ...runChips(e))),
    h("span", { class: "faces" }, ...e.agents.map((a) => avatar(a, "xs"))),
    h("span", { class: "rtime" }, h("b", {}, e.status === "running" ? "En curso" : secs(time)), h("span", { class: "bar-track" }, time ? h("i", { style: `width:${Math.max(2, (time / longest) * 100)}%` }) : null)),
    h("b", { class: "rcost" }, usd(e.cost_usd)));
}

// Ficha de un encargo
/** Un paso contado en una frase. */
function stepLine(ev) {
  const arg = eventArg(ev);
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  if (ev.kind === "herramienta") return { ic: ev.ok === false ? "alert" : "check", text: cap(TOOL_LABEL[ev.name] || toolName(ev.name).toLowerCase()) + (arg ? `: ${arg}` : ""), more: ev.ok === false || !arg ? ev.detail : "" };
  if (ev.kind === "encargo") return { ic: "send", text: `Le pide ayuda a ${agentOf(ev.name).name}`, more: ev.detail };
  if (ev.kind === "informe") return { ic: "layers", text: `Entrega su informe a ${agentOf(ev.name).name}` };
  if (ev.kind === "revision") return ev.ok === false ? { ic: "alert", text: "Pide correcciones", more: ev.detail } : { ic: "check", text: "Da el visto bueno" };
  if (ev.kind === "reintento") return { ic: "refresh", text: "Lo vuelve a intentar", more: ev.detail };
  if (ev.kind === "respuesta") return { ic: "chat", text: "Te responde" };
  if (ev.kind === "error") return { ic: "alert", text: "Se produjo un error", more: ev.detail };
  return null;
}
/** Quién trabaja en cada momento: una fila por agente. */
function ganttCard(events) {
  let at = 0;
  const blocks = events.flatMap((ev) => {
    if (!(ev.ms > 0)) return [];
    const b = { ev, start: at, ms: ev.ms };
    at += ev.ms;
    return [b];
  });
  if (!blocks.length) return null;
  const agents = [...new Set(blocks.map((b) => b.ev.agent))];
  const thinks = (ev) => ev.kind === "modelo" || ev.kind === "revision";
  const sum = (a, f) => blocks.filter((b) => b.ev.agent === a && f(b.ev)).reduce((n, b) => n + b.ms, 0);
  // Una revisión que pide cambios no es un fallo: solo se marcan los de las herramientas.
  const failed = (ev) => ev.kind === "herramienta" && ev.ok === false;
  const what = (ev) => (ev.kind === "modelo" ? "piensa" : ev.kind === "revision" ? "revisa" : toolName(ev.name).toLowerCase() + (failed(ev) ? " (falló)" : ""));
  return chartCard("Quién trabaja en cada momento", `${secs(at)} de trabajo, por orden. No cuenta las esperas, y lo que se hizo a la vez sale seguido.`, [
    h("div", { class: "gantt" }, ...agents.map((a) => h("div", { class: "lane" },
      h("span", { class: "lane-who" }, avatar(a, "xs"), agentOf(a).name),
      h("div", { class: "lane-track" }, ...blocks.filter((b) => b.ev.agent === a).map((b) =>
        withTip(h("i", { class: failed(b.ev) ? "cbad" : thinks(b.ev) ? "c1" : "c2", style: `left:${(b.start / at) * 100}%;width:${(b.ms / at) * 100}%` }), secs(b.ms), `${agentOf(a).name} ${what(b.ev)}`, false))))),
      h("div", { class: "lane-x", "aria-hidden": "true" }, h("span", {}, "0 s"), h("span", {}, secs(at)))),
    h("ul", { class: "legend" }, h("li", {}, h("i", { class: "c1" }), "Piensa o revisa"), h("li", {}, h("i", { class: "c2" }), "Usa una herramienta"), blocks.some((b) => failed(b.ev)) ? h("li", {}, h("i", { class: "cbad" }), "⚠ La herramienta falló") : null),
    dataTable(["Agente", "Pensando o revisando", "Con herramientas"], agents.map((a) => [agentOf(a).name, secs(sum(a, thinks)), secs(sum(a, (ev) => !thinks(ev)))])),
  ]);
}
function stepsList(events) {
  const turns = [];
  for (const ev of events) {
    if (turns.at(-1)?.agent !== ev.agent) turns.push({ agent: ev.agent, list: [] });
    turns.at(-1).list.push(ev);
  }
  return h("ol", { class: "turns" }, ...turns.map((t) => {
    const ms = t.list.reduce((n, x) => n + (x.ms || 0), 0), cost = t.list.reduce((n, x) => n + (x.cost_usd || 0), 0);
    const lines = t.list.map((ev) => [ev, stepLine(ev)]).filter(([, l]) => l);
    return h("li", {}, avatar(t.agent, "sm"), h("div", {},
      h("div", { class: "turn-top" }, h("b", {}, agentOf(t.agent).name), h("small", {}, [ms ? secs(ms) : "", cost ? usd(cost, 4) : ""].filter(Boolean).join(" · "))),
      lines.length
        ? h("ul", {}, ...lines.map(([ev, l]) => {
            const bad = l.ic === "alert" ? " bad" : "";
            const head = [icon(l.ic), h("span", {}, l.text)];
            return h("li", {}, l.more && l.more !== "{}" ? h("details", { class: "tstep" + bad }, h("summary", {}, ...head), h("div", { class: "dquote" }, l.more)) : h("div", { class: "tstep" + bad }, ...head));
          }))
        : h("div", { class: "tstep" }, icon("spark"), h("span", {}, "Piensa"))));
  }));
}

async function showRun(id) {
  const { encargo: e, eventos } = await api(`/api/runs/${id}/eventos`);
  const row = state.trace?.encargos.find((x) => x.id === id);
  const [cls, , label] = STATUS[e.status] || STATUS.running;
  // El paso 999 guarda lo que se hizo después de responder (guardar, montar, rehacer…).
  const during = eventos.filter((x) => x.step !== 999), after = eventos.filter((x) => x.step === 999);
  const problems = row?.review?.problems || [];
  openSheet(row ? runTitle(row) : threadName(e.title),
    h("div", { class: "dstate" }, h("span", { class: "dchip " + (cls === "run" ? "" : cls) }, label), ...(row ? runChips(row) : [])),
    h("p", { class: "sub" }, [fullWhen(e.created_at), e.model].filter(Boolean).join(" · ")),
    e.error ? h("p", { class: "err" }, e.error) : null,
    h("div", { class: "kpis" },
      kpi("clock", "Ha tardado", e.status === "running" ? "En curso" : secs(runTime(e))),
      kpi("coin", "Ha costado", usd(e.cost_usd), after.length ? "Incluye lo hecho después" : null),
      kpi("team", "Han participado", String(new Set(during.map((x) => x.agent)).size || "—"), `${e.steps} pasos`)),
    h("div", { class: "dacts" }, h("button", { type: "button", class: "btn", onclick: () => { closeSheet(); showView("chat", { push: false }); openThread(e.thread_id).catch(fail); } }, icon("chat"), "Abrir la conversación")),
    during.length ? ganttCard(during) : null,
    problems.length ? chartCard("Lo que encontró Lupa", row.review.corrected ? "Atlas lo corrigió antes de responderte" : "", h("ul", { class: "dlist" }, ...problems.map((x) => h("li", {}, x)))) : null,
    during.length ? chartCard("Paso a paso", "Pulsa los que tienen una flecha para ver el detalle", stepsList(during)) : h("p", { class: "sub" }, "Este encargo es anterior al seguimiento: solo se guardaron los totales."),
    after.length ? chartCard("Después de responder", "Comprobaciones, cambios y montajes del guion", stepsList(after)) : null,
  );
}
