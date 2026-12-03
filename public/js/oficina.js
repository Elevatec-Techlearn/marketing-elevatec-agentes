// ── La oficina: flujo animado de órdenes, consultas, informes y respuestas (pestaña Equipo) ──
const Office = (() => {
  const NS = "http://www.w3.org/2000/svg";
  const W = 1000, H = 650;
  const COLORS = { order: "#4DA3FF", consult: "#2DD4BF", reply: "#FFC24B" };
  // Posiciones: tú arriba, Atlas en el centro, los especialistas alrededor y los recursos en el borde.
  const POS = {
    you: [500, 54], lupa: [668, 158], atlas: [500, 268],
    lince: [150, 300], musa: [270, 430], pluma: [420, 492], radar: [580, 492], brujula: [730, 430], cifra: [850, 300],
    instagram: [70, 500], piezas: [118, 136], biblioteca: [500, 612], web: [930, 500], motores: [882, 136],
  };
  const SOURCES = {
    web: { label: "Web", icon: "search" },
    instagram: { label: "Instagram", icon: "insta" },
    biblioteca: { label: "Biblioteca", icon: "layers" },
    motores: { label: "Motores IA", icon: "spark" },
    piezas: { label: "Piezas", icon: "image" },
  };
  const SPECIALISTS = ["lince", "musa", "pluma", "radar", "brujula", "cifra"];
  // Qué recursos usa cada agente (líneas fijas de la oficina).
  const USES = {
    atlas: ["biblioteca"], lince: ["instagram", "web"], musa: ["biblioteca", "piezas", "instagram"], pluma: ["biblioteca"],
    radar: ["web"], brujula: ["web", "motores", "biblioteca"], cifra: ["instagram", "biblioteca"],
  };
  const TOOL_SOURCE = {
    buscar_en_web: "web", leer_pagina: "web", noticias: "web", fuentes: "web", auditar_web: "web",
    consultar_biblioteca: "biblioteca", kit_de_marca: "biblioteca", gasto_ia: "biblioteca",
    visibilidad_ia: "motores", crear_carrusel: "piezas", crear_reel: "piezas", ver_borrador: "piezas", montar_pieza: "piezas", comprobar_guion: "piezas",
  };
  const sourceFor = (agent, tool) => TOOL_SOURCE[tool] || (agent === "lince" || agent === "cifra" || /perfil|instagram|hashtag|cuenta/.test(tool || "") ? "instagram" : "biblioteca");

  let root = null, svgEl = null, links = {}, nodes = {}, timers = [], ambient = null, poll = null;
  let watched = null, seen = 0, queue = [], playing = false, statusEl = null, lastRun = null;
  // Lo que se está haciendo ahora mismo (aunque el paso aún no haya terminado) y el último paso guardado.
  let current = null, lastEvent = null, sustainer = null, beat = 0;

  function el(tag, attrs = {}, ...kids) {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
    for (const k of kids) if (k != null) n.append(k);
    return n;
  }
  /** Curva suave entre dos puntos (se arquea hacia fuera del centro). */
  function curve(a, b, bend = 0.18) {
    const [x1, y1] = POS[a], [x2, y2] = POS[b];
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    const dx = x2 - x1, dy = y2 - y1;
    const cx = mx - dy * bend, cy = my + dx * bend;
    return `M${x1},${y1} Q${cx},${cy} ${x2},${y2}`;
  }
  function addLink(a, b, bend, cls) {
    const id = `${a}-${b}`;
    const d = curve(a, b, bend);
    const base = el("path", { d, class: "olink " + (cls || "") });
    // Corriente suave que nunca para (más lenta en las líneas a los recursos).
    const amb = el("path", { d, class: "oamb " + (cls || ""), style: `animation-duration:${cls === "src" ? 5.5 : cls === "main" ? 3.2 : 4}s;animation-delay:-${(Math.random() * 4).toFixed(2)}s` });
    const flow = el("path", { d, class: "oflow" });
    svgEl.querySelector(".links").append(base, amb, flow);
    links[id] = { d, base, flow };
  }
  /** Busca la línea entre dos puntos en cualquier sentido. */
  function link(a, b) {
    if (links[`${a}-${b}`]) return { ...links[`${a}-${b}`], reverse: false };
    if (links[`${b}-${a}`]) return { ...links[`${b}-${a}`], reverse: true };
    return null;
  }

  function build() {
    svgEl = el("svg", { viewBox: `0 0 ${W} ${H}`, class: "office-svg", role: "img", "aria-label": "Oficina del equipo: flujo de órdenes, consultas, informes y respuestas" },
      el("defs", {},
        el("filter", { id: "oglow", x: "-80%", y: "-80%", width: "260%", height: "260%" },
          el("feGaussianBlur", { stdDeviation: "4", result: "b" }),
          el("feMerge", {}, el("feMergeNode", { in: "b" }), el("feMergeNode", { in: "SourceGraphic" }))),
        el("radialGradient", { id: "ocore" }, el("stop", { offset: "0", "stop-color": "#4DA3FF", "stop-opacity": ".55" }), el("stop", { offset: "1", "stop-color": "#4DA3FF", "stop-opacity": "0" })),
        el("pattern", { id: "ogrid", width: "40", height: "40", patternUnits: "userSpaceOnUse" }, el("path", { d: "M40 0H0V40", fill: "none", stroke: "rgba(120,170,255,.06)", "stroke-width": "1" })),
        el("linearGradient", { id: "osweepg", x1: "0", y1: "0", x2: "1", y2: "0" }, el("stop", { offset: "0", "stop-color": "#4DA3FF", "stop-opacity": "0" }), el("stop", { offset: "1", "stop-color": "#4DA3FF", "stop-opacity": ".18" })),
      ),
      el("rect", { width: W, height: H, fill: "url(#ogrid)" }),
      el("circle", { cx: POS.atlas[0], cy: POS.atlas[1], r: "170", fill: "url(#ocore)", class: "ocorehalo" }),
      el("g", { class: "osweep" },
        el("path", { d: `M${POS.atlas[0]},${POS.atlas[1]} L${POS.atlas[0] + 300},${POS.atlas[1]} A300,300 0 0,0 ${POS.atlas[0] + 300 * Math.cos(-0.55)},${POS.atlas[1] + 300 * Math.sin(-0.55)} Z`, fill: "url(#osweepg)" }),
        el("path", { d: `M${POS.atlas[0]},${POS.atlas[1]} L${POS.atlas[0] + 300},${POS.atlas[1]}`, stroke: "rgba(120,200,255,.55)", "stroke-width": "1.5" })),
      ...[[150, 0.42, 16, "#7FD8FF"], [235, 0.4, 26, "#4DA3FF"], [330, 0.44, 40, "#2DD4BF"]].map(([rx, k, dur, col], i) => {
        const [cx, cy] = POS.atlas;
        const ry = rx * k;
        const path = `M${cx - rx},${cy} a${rx},${ry} 0 1,0 ${2 * rx},0 a${rx},${ry} 0 1,0 ${-2 * rx},0`;
        const sat = (delay, r) => el("circle", { r, fill: col, filter: "url(#oglow)", class: "osat" }, el("animateMotion", { dur: dur + "s", repeatCount: "indefinite", path, begin: `-${delay}s` }));
        return el("g", { class: "oorbit", transform: `rotate(${[-14, 9, -4][i]} ${cx} ${cy})` },
          el("path", { d: path, class: "oorbitpath", style: `animation-duration:${dur * 2}s` }),
          sat(0, 3.2), sat(dur / 2, 2.2));
      }),
      el("circle", { cx: POS.atlas[0], cy: POS.atlas[1] - 8, r: "62", class: "ocore1" }),
      el("circle", { cx: POS.atlas[0], cy: POS.atlas[1] - 8, r: "62", class: "ocore2" }),
      el("g", { class: "orbit-ring" }, el("ellipse", { cx: POS.atlas[0], cy: POS.atlas[1] + 40, rx: "390", ry: "215", class: "oring" })),
      el("g", { class: "links" }),
      el("g", { class: "parts" }),
      el("g", { class: "nodes" }),
    );
    // Líneas: tú → Atlas (órdenes), Atlas → Lupa → tú (respuesta), Atlas ↔ especialistas, especialistas ↔ recursos.
    addLink("you", "atlas", -0.32, "main");
    addLink("atlas", "lupa", -0.16, "main");
    addLink("lupa", "you", -0.16, "main");
    for (const s of SPECIALISTS) addLink("atlas", s, 0.08, "team");
    for (const [agent, srcs] of Object.entries(USES)) for (const src of srcs) if (!link(agent, src)) addLink(agent, src, 0.14, "src");

    const g = svgEl.querySelector(".nodes");
    // Recursos
    for (const [k, s] of Object.entries(SOURCES)) {
      const [x, y] = POS[k];
      const ic = el("foreignObject", { x: x - 11, y: y - 21, width: 22, height: 22 });
      ic.append(icon(s.icon));
      const n = el("g", { class: "osrc", "data-id": k },
        el("rect", { x: x - 52, y: y - 30, width: 104, height: 52, rx: 14 }),
        ic,
        el("text", { x, y: y + 14, "text-anchor": "middle", class: "olabel" }, s.label));
      g.append(n);
      nodes[k] = { g: n };
    }
    // Tú
    const [ux, uy] = POS.you;
    nodes.you = { g: el("g", { class: "onode you", "data-id": "you" }, el("circle", { cx: ux, cy: uy, r: 26, class: "obody" }), el("text", { x: ux, y: uy + 5, "text-anchor": "middle", class: "oinit" }, "Tú"), el("text", { x: ux + 40, y: uy + 5, class: "olabel left" }, "Tú, desde el chat")) };
    g.append(nodes.you.g);
    // Agentes (Atlas más grande, Lupa en la salida)
    for (const slug of ["atlas", "lupa", ...SPECIALISTS]) {
      const a = agentOf(slug);
      const [x, y] = POS[slug];
      // Muñeco de cuerpo entero sobre una plataforma luminosa; el punto (x, y) queda a la altura del pecho.
      const scale = slug === "atlas" ? 1.6 : slug === "lupa" ? 1.1 : 1.3;
      const h = 100 * scale, w = h * 0.625;
      const top = y - h * 0.6;
      const feet = top + h * 0.92;
      const fig = document.importNode(new DOMParser().parseFromString(miiFigure(slug), "image/svg+xml").documentElement, true);
      for (const [k, v] of Object.entries({ x: x - w / 2, y: top, width: w, height: h })) fig.setAttribute(k, v);
      const status = el("text", { x, y: feet + 36, "text-anchor": "middle", class: "ostatus" }, "");
      const beamId = `obeam-${slug}`;
      svgEl.querySelector("defs").append(el("linearGradient", { id: beamId, x1: "0", y1: "1", x2: "0", y2: "0" },
        el("stop", { offset: "0", "stop-color": a.color, "stop-opacity": ".55" }), el("stop", { offset: "1", "stop-color": a.color, "stop-opacity": "0" })));
      const bub = el("g", { class: "obubble", transform: `translate(${x + w * 0.42},${top + 4})` },
        el("g", { class: "obubble-in" },
          el("path", { d: "M-17,-30 h34 a8,8 0 0 1 8,8 v16 a8,8 0 0 1 -8,8 h-22 l-8,8 l1,-8 h-5 a8,8 0 0 1 -8,-8 v-16 a8,8 0 0 1 8,-8 z", class: "obubble-bg" }),
          el("text", { x: 0, y: -8, "text-anchor": "middle", class: "obubble-t" }, "💭")));
      const n = el("g", { class: "onode" + (slug === "atlas" ? " boss" : ""), "data-id": slug, style: `--c:${a.color}` },
        el("rect", { x: x - 30 * scale, y: top - 24, width: 60 * scale, height: feet - top + 24, fill: `url(#${beamId})`, class: "obeam" }),
        el("ellipse", { cx: x, cy: feet, rx: 34 * scale, ry: 9 * scale, class: "opad" }),
        el("ellipse", { cx: x, cy: feet, rx: 42 * scale, ry: 12 * scale, class: "oring2" }),
        el("ellipse", { cx: x, cy: feet, rx: 50 * scale, ry: 14.5 * scale, class: "oring3" }),
        el("g", { class: "ozoom", style: `transform-origin:${x}px ${feet}px` },
          el("g", { class: "ofloat", style: `animation-delay:-${(SPECIALISTS.indexOf(slug) + 2) * 0.55}s` }, fig),
          bub),
        el("rect", { x: x - w / 2 - 12, y: top - 14, width: w + 24, height: feet - top + 44, class: "ohit" }),
        el("text", { x, y: feet + 22, "text-anchor": "middle", class: "oname" }, slug === "atlas" ? "Atlas · jefe" : a.name),
        status);
      n.addEventListener("mouseenter", () => hoverIn(slug));
      n.addEventListener("mouseleave", () => hoverOut(slug));
      n.addEventListener("click", () => askAgent(slug));
      g.append(n);
      nodes[slug] = { g: n, status, bubble: bub, feet, x, scale };
    }
  }

  /** Lanza una partícula (con estela) por una línea; tarda ~1 s. */
  function particle(a, b, color, opts = {}) {
    const l = link(a, b);
    if (!l || !svgEl) return;
    const dur = opts.dur || 1.1;
    const parts = svgEl.querySelector(".parts");
    const n = opts.faint ? 1 : 8;
    for (let i = 0; i < n; i++) {
      // Cabeza blanca brillante y estela del color del flujo; las consultas llevan un paquete cuadrado.
      const packet = !opts.faint && i === 1 && color === COLORS.consult;
      const c = packet
        ? el("rect", { x: -4, y: -4, width: 8, height: 8, rx: 2, fill: color, filter: "url(#oglow)", transform: "rotate(45)" })
        : el("circle", { r: opts.faint ? 2.2 : i === 0 ? 4.6 : Math.max(0.8, 4 - i * 0.42), fill: !opts.faint && i === 0 ? "#fff" : color, opacity: opts.faint ? 0.45 : 1 - i * 0.11, filter: opts.faint ? null : "url(#oglow)" });
      const m = el("animateMotion", { dur: dur + "s", begin: "indefinite", fill: "freeze", path: l.d, keyPoints: l.reverse ? "1;0" : "0;1", keyTimes: "0;1", calcMode: "linear" });
      c.append(m);
      parts.append(c);
      timers.push(setTimeout(() => { try { m.beginElement(); } catch {} }, i * 38));
      timers.push(setTimeout(() => c.remove(), (dur + 0.3) * 1000 + i * 38));
    }
    if (!opts.faint) {
      l.flow.style.stroke = color;
      l.flow.classList.add("hot");
      timers.push(setTimeout(() => l.flow.classList.remove("hot"), dur * 1000 + 400));
    }
  }
  function setBusy(slug, text) {
    // Solo lleva texto quien trabaja ahora; al terminar se limpia todo.
    for (const [k, n] of Object.entries(nodes)) {
      if (n.status === undefined && k !== "you") continue;
      n.g.classList.toggle("busy", k === slug);
      if (n.status && k !== slug) n.status.textContent = "";
    }
    if (slug && nodes[slug]?.status) nodes[slug].status.textContent = text ? (text.length > 34 ? text.slice(0, 34) + "…" : text) : "";
    for (const [k, n] of Object.entries(nodes)) if (n.bubble && k !== slug && !n.idleBubble) bubble(k, null);
    if (slug && nodes[slug]?.bubble) bubble(slug, emojiFor(text || ""));
  }
  function emojiFor(t) {
    if (/web|busca|lee |noticia|fuente|audita/i.test(t)) return "🔎";
    if (/biblioteca|kit/i.test(t)) return "📚";
    if (/instagram|perfil|hashtag|cuenta/i.test(t)) return "📸";
    if (/motor|IA de|visibilidad/i.test(t)) return "🤖";
    if (/reel|carrusel|diseña|produce|pieza/i.test(t)) return "🎬";
    if (/informe|revisa/i.test(t)) return "📝";
    if (/encargo/i.test(t)) return "📨";
    if (/gasto|métrica|evolución/i.test(t)) return "📊";
    return "💭";
  }
  /** Bocadillo encima de la cabeza (emoji); null lo quita. */
  function bubble(slug, emoji, ms) {
    const n = nodes[slug];
    if (!n?.bubble) return;
    n.bubble.classList.toggle("on", !!emoji);
    if (emoji) n.bubble.querySelector("text").textContent = emoji;
    if (ms) {
      n.idleBubble = true;
      timers.push(setTimeout(() => { n.idleBubble = false; if (!n.g.classList.contains("busy")) bubble(slug, null); }, ms));
    }
  }
  /** Gesto de un muñeco (señalar, saltar, saludar) durante un momento. */
  function gesture(id, cls, ms, delay = 0) {
    const n = nodes[id]?.g;
    if (!n) return;
    timers.push(setTimeout(() => {
      n.classList.remove(cls);
      void n.getBBox();
      n.classList.add(cls);
      timers.push(setTimeout(() => n.classList.remove(cls), ms));
    }, delay));
  }
  /** Onda expansiva desde un punto (agente o recurso). */
  function ripple(id, color = "#7FD8FF") {
    const pos = POS[id];
    if (!pos || !svgEl) return;
    for (let i = 0; i < 2; i++) {
      const c = el("circle", { cx: pos[0], cy: pos[1], r: 14, class: "oripple", stroke: color, style: `animation-delay:${i * 0.18}s` });
      svgEl.querySelector(".parts").append(c);
      timers.push(setTimeout(() => c.remove(), 1400));
    }
  }
  function pulse(id) {
    ripple(id);
    const n = nodes[id]?.g;
    if (!n) return;
    n.classList.remove("ping");
    void n.getBBox();
    n.classList.add("ping");
  }

  /** Anima un evento real del encargo. */
  function animate(ev) {
    const who = ev.agent;
    if (ev.kind === "encargo") {
      particle("atlas", ev.name, COLORS.order);
      gesture("atlas", "point", 1300);
      gesture(ev.name, "jump", 750, 950);
      setBusy(ev.name, "recibe el encargo");
      pulse(ev.name);
    } else if (ev.kind === "herramienta") {
      const src = sourceFor(who, ev.name);
      const color = ev.ok === false ? "#FF6B6B" : COLORS.consult;
      const d = describeEvent(ev);
      setBusy(who, d ? d.text.replace(agentOf(who).name + " ", "") : ev.name);
      if (src === "piezas") particle(who, src, COLORS.reply);
      else {
        // Ida a la fuente y vuelta con lo encontrado.
        particle(who, src, color, { dur: 0.8 });
        timers.push(setTimeout(() => { pulse(src); particle(src, who, color, { dur: 0.8 }); }, 650));
      }
    } else if (ev.kind === "informe") {
      particle(who, "atlas", agentOf(who).color);
      gesture(who, "wave", 1200);
      setBusy("atlas", `revisa el informe de ${agentOf(who).name}`);
      timers.push(setTimeout(() => pulse("atlas"), 1000));
    } else if (ev.kind === "revision") {
      particle("atlas", "lupa", COLORS.reply);
      setBusy("lupa", ev.ok === false ? "pide correcciones" : "revisa la respuesta");
      timers.push(setTimeout(() => pulse("lupa"), 1000));
    } else if (ev.kind === "respuesta") {
      particle("lupa", "you", COLORS.reply, { dur: 1.2 });
      gesture("lupa", "wave", 1200);
      gesture("atlas", "jump", 750, 300);
      setBusy(null);
      timers.push(setTimeout(() => pulse("you"), 1200));
    } else if (ev.kind === "modelo" && who === "atlas" && !seenAtlasStart) {
      seenAtlasStart = true;
      particle("you", "atlas", COLORS.order);
      setBusy("atlas", "lee tu encargo");
    }
  }
  let seenAtlasStart = false;

  /** Cola: los eventos se animan de uno en uno, con un respiro entre ellos. */
  function enqueue(events) {
    queue.push(...events);
    if (!playing) next();
  }
  function next() {
    const ev = queue.shift();
    if (!ev) { playing = false; return; }
    playing = true;
    animate(ev);
    const gap = ev.kind === "herramienta" ? 700 : ev.kind === "modelo" ? 120 : 1100;
    timers.push(setTimeout(next, queue.length > 12 ? 250 : gap));
  }

  function setStatus(text, live) {
    if (!statusEl) return;
    statusEl.className = "ostate" + (live ? " live" : "");
    statusEl.replaceChildren(h("i"), h("span", {}, text));
    statusEl.title = text;
  }

  /** Flujo de ambiente cuando nadie trabaja. */
  function startAmbient() {
    stopAmbient();
    const all = Object.keys(links);
    ambient = setInterval(() => {
      if (playing) return;
      const [a, b] = all[Math.floor(Math.random() * all.length)].split("-");
      const color = a === "atlas" || b === "atlas" ? COLORS.order : COLORS.consult;
      particle(Math.random() < 0.5 ? a : b, Math.random() < 0.5 ? b : a, color, { faint: true, dur: 1.8 });
    }, 650);
  }
  function stopAmbient() { if (ambient) clearInterval(ambient); ambient = null; }

  /**
   * Flujo continuo mientras hay un encargo en marcha: cada segundo se envía energía por la línea de
   * lo que se está haciendo ahora («Radar trabaja en el encargo de Atlas», «Busca en la web…»),
   * aunque ese paso todavía no haya terminado y no tenga eventos guardados.
   */
  function sustain() {
    if (!current || playing) return;
    beat++;
    const act = current.activity;
    const named = agentsIn(act);
    const spec = named.find((x) => x !== "atlas" && x !== "lupa");
    let m;
    if (/lee tu encargo/i.test(act) || (!named.length && !lastEvent)) {
      particle("you", "atlas", COLORS.order, { dur: 1 });
      setBusy("atlas", "lee tu encargo");
    } else if ((m = act.match(/revisa el informe de (\S+)/i))) {
      const from = named.find((x) => x !== "atlas") || lastEvent?.agent;
      if (from && from !== "atlas") particle(from, "atlas", agentOf(from).color, { dur: 1 });
      setBusy("atlas", `revisa el informe de ${m[1]}`);
    } else if (/lupa/i.test(act)) {
      particle("atlas", "lupa", COLORS.reply, { dur: 1 });
      setBusy("lupa", "revisa la respuesta");
    } else if (spec && /trabaja en el encargo|redacta|diseña|produce|prepara el guion/i.test(act)) {
      // El especialista está pensando con el encargo de Atlas.
      if (/diseña|produce|prepara el guion/i.test(act)) particle(spec, "piezas", COLORS.reply, { dur: 1.1 });
      else particle("atlas", spec, COLORS.order, { dur: 1 });
      setBusy(spec, /trabaja en el encargo/i.test(act) ? "trabajando…" : act.replace(agentOf(spec).name + " ", ""));
    } else if (lastEvent && lastEvent.kind === "herramienta") {
      // Sigue consultando: ida y vuelta entre el agente y su fuente.
      const who = lastEvent.agent;
      const src = sourceFor(who, lastEvent.name);
      if (beat % 2) particle(who, src, COLORS.consult, { dur: 0.9 });
      else particle(src, who, COLORS.consult, { dur: 0.9 });
      const d = describeEvent(lastEvent);
      setBusy(who, d ? d.text.replace(agentOf(who).name + " ", "") : "consultando…");
    } else if (spec) {
      particle("atlas", spec, COLORS.order, { dur: 1 });
      setBusy(spec, "trabajando…");
    } else {
      particle("you", "atlas", COLORS.order, { dur: 1, faint: true });
      setBusy("atlas", "pensando…");
    }
  }

  /** Busca un encargo en marcha (del chat o de una tarea automática) y lo sigue. */
  async function tick() {
    try {
      const data = await api("/api/seguimiento?dias=2");
      const running = data.encargos.find((e) => e.status === "running");
      lastRun = data.encargos.find((e) => e.status === "done") || null;
      if (running) {
        const { eventos } = await api(`/api/runs/${running.id}/eventos`);
        if (watched !== running.id) {
          // Al llegar a un encargo ya empezado no se repite todo: solo los últimos pasos.
          watched = running.id;
          seen = Math.max(0, eventos.length - 3);
          seenAtlasStart = seen > 0;
          queue = [];
          setBusy(null);
        }
        setStatus(`Trabajando: ${running.title}`, true);
        current = { activity: running.activity || "" };
        lastEvent = [...eventos].reverse().find((e) => e.kind !== "modelo") || lastEvent;
        if (eventos.length > seen) { enqueue(eventos.slice(seen)); seen = eventos.length; }
      } else {
        current = null;
        lastEvent = null;
        if (watched) {
          // Termina lo que quedaba del encargo que seguíamos.
          const { eventos } = await api(`/api/runs/${watched}/eventos`).catch(() => ({ eventos: [] }));
          if (eventos.length > seen) enqueue(eventos.slice(seen));
          watched = null;
        }
        if (!playing) { setBusy(null); setStatus("En reposo · el equipo espera tu próximo encargo", false); }
      }
    } catch {
      // sin conexión: se reintenta en el siguiente ciclo
    }
  }

  /** Reproduce como animación el último encargo terminado. */
  async function replay() {
    if (!lastRun) return toast("Todavía no hay encargos que reproducir");
    const { eventos } = await api(`/api/runs/${lastRun.id}/eventos`);
    if (!eventos.length) return toast("Ese encargo es anterior al seguimiento: no tiene pasos guardados");
    queue = [];
    seenAtlasStart = false;
    setStatus(`Repetición: ${lastRun.title}`, true);
    enqueue(eventos);
  }

  // Al pasar el ratón: crece, saluda y enseña su ficha; al hacer clic, se le pide algo.
  let statsCache = null, cardEl = null;
  async function agentStats() {
    if (statsCache && Date.now() - statsCache.at < 60_000) return statsCache.data;
    const data = await api("/api/seguimiento?dias=30").catch(() => null);
    statsCache = { at: Date.now(), data };
    return data;
  }
  function hoverIn(slug) {
    const n = nodes[slug];
    if (!n) return;
    n.g.classList.add("hover");
    gesture(slug, "wave", 1200);
    if (!n.g.classList.contains("busy")) bubble(slug, "👋", 1600);
    showCard(slug);
  }
  function hoverOut(slug) {
    nodes[slug]?.g.classList.remove("hover");
    cardEl?.classList.remove("show");
  }
  async function showCard(slug) {
    const a = agentOf(slug);
    const n = nodes[slug];
    if (!cardEl) { cardEl = h("div", { class: "ocard" }); root.append(cardEl); }
    const busy = n.g.classList.contains("busy");
    const statusTxt = busy ? (n.status?.textContent || "trabajando…") : "En reposo";
    const statsLine = h("div", { class: "ocard-stats" }, "Calculando su actividad…");
    cardEl.style.setProperty("--c", a.color);
    cardEl.replaceChildren(
      h("div", { class: "ocard-top" }, avatar(slug), h("div", {}, h("b", {}, a.name), h("span", {}, a.role))),
      h("p", {}, a.description),
      h("div", { class: "ocard-state" + (busy ? " busy" : "") }, h("i"), busy ? `Ahora: ${statusTxt}` : statusTxt),
      statsLine,
      h("div", { class: "ocard-cta" }, slug === "atlas" ? "Clic para escribirle →" : "Clic para pedirle algo →"),
    );
    // A la derecha del muñeco (o a la izquierda si no cabe)
    const r = n.g.getBoundingClientRect(), box = root.getBoundingClientRect();
    const right = r.right - box.left + 14;
    const left = right + 270 > box.width ? r.left - box.left - 284 : right;
    cardEl.style.left = Math.max(8, left) + "px";
    cardEl.style.top = Math.max(8, Math.min(box.height - 220, r.top - box.top + 10)) + "px";
    cardEl.classList.remove("show");
    void cardEl.offsetWidth;
    cardEl.classList.add("show");
    const data = await agentStats();
    const st = data?.resumen?.per_agent?.find((x) => x.agent === slug);
    statsLine.textContent = st ? `Últimos 30 días: ${st.calls} llamadas · ${usd(st.cost_usd)}` : "Sin actividad en los últimos 30 días";
  }

  /** Chispas que suben desde la plataforma de quien trabaja. */
  function sparkle(slug) {
    const n = nodes[slug];
    if (!n || !svgEl) return;
    const x = n.x + (Math.random() - 0.5) * 50 * n.scale;
    const c = el("circle", { cx: x, cy: n.feet, r: 1.4 + Math.random() * 1.6, fill: agentOf(slug).color, filter: "url(#oglow)", class: "ospark" },
      el("animate", { attributeName: "cy", from: n.feet, to: n.feet - 70 - Math.random() * 50, dur: "1.6s", fill: "freeze" }),
      el("animate", { attributeName: "opacity", from: "1", to: "0", dur: "1.6s", fill: "freeze" }));
    svgEl.querySelector(".parts").append(c);
    timers.push(setTimeout(() => c.remove(), 1700));
  }
  let lifeTimer = null, sparkTimer = null;
  function startLife() {
    stopLife();
    sparkTimer = setInterval(() => {
      for (const n of svgEl?.querySelectorAll(".onode.busy") || []) sparkle(n.dataset.id);
    }, 260);
    // En reposo, de vez en cuando alguien saluda, salta o piensa en voz alta.
    lifeTimer = setInterval(() => {
      const idle = ["atlas", "lupa", ...SPECIALISTS].filter((k) => !nodes[k]?.g.classList.contains("busy"));
      if (!idle.length) return;
      const who = idle[Math.floor(Math.random() * idle.length)];
      const r = Math.random();
      if (r < 0.3) gesture(who, "wave", 1200);
      else if (r < 0.5) gesture(who, "jump", 750);
      else bubble(who, ["☕", "💡", "💭", "✨", "🚀", "📈", "🎧", "👀"][Math.floor(Math.random() * 8)], 2200);
    }, 2400);
  }
  function stopLife() {
    if (lifeTimer) clearInterval(lifeTimer);
    if (sparkTimer) clearInterval(sparkTimer);
    lifeTimer = sparkTimer = null;
  }

  /** Campo de estrellas detrás de la escena (canvas): titilan, se desplazan y cruza alguna fugaz. */
  let starRaf = null;
  function startStars(stage) {
    let cv = stage.querySelector("canvas.ostars");
    if (!cv) { cv = document.createElement("canvas"); cv.className = "ostars"; stage.prepend(cv); }
    const ctx = cv.getContext("2d");
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let stars = [], shoot = null, wpx = 0, hpx = 0, last = 0;
    const size = () => {
      const r = cv.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      wpx = Math.max(1, r.width); hpx = Math.max(1, r.height);
      cv.width = wpx * dpr; cv.height = hpx * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      stars = Array.from({ length: Math.round((wpx * hpx) / 2600) }, () => ({ x: Math.random() * wpx, y: Math.random() * hpx, z: Math.random(), t: Math.random() * 6.28 }));
    };
    size();
    const draw = (now) => {
      // Unos 30 fotogramas por segundo bastan y gastan la mitad.
      if (!reduce && last && now - last < 30) { starRaf = requestAnimationFrame(draw); return; }
      const dt = Math.min(50, now - (last || now));
      last = now;
      ctx.clearRect(0, 0, wpx, hpx);
      for (const st of stars) {
        st.x -= (0.004 + st.z * 0.018) * dt;
        if (st.x < -2) { st.x = wpx + 2; st.y = Math.random() * hpx; }
        st.t += 0.002 * dt;
        const a = 0.25 + 0.55 * st.z * (0.6 + 0.4 * Math.sin(st.t * (1 + st.z * 2)));
        ctx.fillStyle = `rgba(${st.z > 0.8 ? "180,220,255" : "220,235,255"},${a})`;
        ctx.beginPath();
        ctx.arc(st.x, st.y, 0.4 + st.z * 1.3, 0, 6.283);
        ctx.fill();
      }
      if (!shoot && Math.random() < dt / 7000) shoot = { x: Math.random() * wpx * 0.6 + wpx * 0.4, y: Math.random() * hpx * 0.35, life: 0 };
      if (shoot) {
        shoot.life += dt;
        const k = shoot.life / 900;
        const x = shoot.x - k * 340, y = shoot.y + k * 150;
        const g = ctx.createLinearGradient(x, y, x + 90, y - 40);
        g.addColorStop(0, `rgba(255,255,255,${0.9 * (1 - k)})`);
        g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.strokeStyle = g;
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 90, y - 40); ctx.stroke();
        if (k >= 1) shoot = null;
      }
      if (!reduce) starRaf = requestAnimationFrame(draw);
    };
    if (starRaf) cancelAnimationFrame(starRaf);
    starRaf = requestAnimationFrame(draw);
    if (!cv.dataset.ro) { cv.dataset.ro = "1"; new ResizeObserver(size).observe(cv); }
  }
  function stopStars() { if (starRaf) cancelAnimationFrame(starRaf); starRaf = null; }

  /** La escena se inclina un poco siguiendo el ratón, como una maqueta. */
  function enableTilt(stage) {
    if (stage.dataset.tilt) return;
    stage.dataset.tilt = "1";
    stage.addEventListener("mousemove", (e) => {
      const r = stage.getBoundingClientRect();
      const dx = (e.clientX - r.left) / r.width - 0.5, dy = (e.clientY - r.top) / r.height - 0.5;
      // Desplazamiento en plano (una rotación 3D obliga al navegador a pintar la escena borrosa).
      svgEl.style.transform = `translate(${(-dx * 12).toFixed(1)}px, ${(-dy * 8).toFixed(1)}px)`;
    });
    stage.addEventListener("mouseleave", () => { svgEl.style.transform = ""; });
  }

  function mount(container) {
    if (!root) {
      root = h("div", { class: "office" },
        h("div", { class: "ohead" },
          h("div", {}, h("b", {}, "La oficina"), h("span", { class: "sub" }, "Atlas dirige; las líneas se encienden con cada orden, consulta, informe y respuesta.")),
          (statusEl = h("span", { class: "ostate" }, h("i"), "Conectando…")),
          h("button", { class: "btn light", type: "button", onclick: () => replay().catch((e) => toast(e.message, true)) }, icon("pulse"), "Reproducir el último encargo"),
        ),
        h("div", { class: "ostage" }),
        h("div", { class: "olegend" },
          h("span", {}, h("i", { style: `background:${COLORS.order}` }), "Órdenes"),
          h("span", {}, h("i", { style: `background:${COLORS.consult}` }), "Consultas"),
          h("span", {}, h("i", { class: "multi" }), "Informes"),
          h("span", {}, h("i", { style: `background:${COLORS.reply}` }), "Respuesta y piezas"),
        ),
      );
    }
    if (!root.isConnected) container.replaceChildren(root);
    if (!svgEl) { build(); root.querySelector(".ostage").append(svgEl); }
    startStars(root.querySelector(".ostage"));
    enableTilt(root.querySelector(".ostage"));
    startLife();
    startAmbient();
    tick();
    if (poll) clearInterval(poll);
    poll = setInterval(tick, 1500);
    if (sustainer) clearInterval(sustainer);
    sustainer = setInterval(sustain, 1000);
  }
  function stop() {
    stopAmbient();
    stopLife();
    stopStars();
    if (poll) clearInterval(poll);
    poll = null;
    if (sustainer) clearInterval(sustainer);
    sustainer = null;
    current = null;
    timers.forEach(clearTimeout);
    timers = [];
    queue = [];
    playing = false;
    svgEl?.querySelector(".parts")?.replaceChildren();
  }
  /** Al cambiar los datos del equipo (colores), se reconstruye. */
  function reset() { if (svgEl) { svgEl.remove(); svgEl = null; links = {}; nodes = {}; } }
  return { mount, stop, reset, replay };
})();
