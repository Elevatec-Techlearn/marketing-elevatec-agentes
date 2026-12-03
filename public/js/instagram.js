// ── Instagram: qué funciona, en qué cuentas y cuándo ──
const FORMATS = [["reel", "Reels"], ["carrusel", "Carruseles"], ["imagen", "Imágenes"], ["vídeo", "Vídeos"]];
const FORMAT_ONE = { reel: "Reel", carrusel: "Carrusel", imagen: "Imagen", "vídeo": "Vídeo" };
const WEEK = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];
const BANDS = ["0-7 h", "7-12 h", "12-16 h", "16-20 h", "20-24 h"];
const compact = (n) => (n == null ? "—" : n < 10000 ? num(n) : new Intl.NumberFormat("es-ES", { notation: "compact", maximumFractionDigits: 1 }).format(n));
/** Con menos de 2 publicaciones de un formato no se puede comparar. */
const solid = (f) => f.posts >= 2 && f.avg_engagement != null;
const bestFormat = (p) => [...(p.stats?.formats || [])].filter(solid).sort((a, b) => b.avg_engagement - a.avg_engagement)[0];
const profileName = (p) => (p.name || "@" + p.username).replace(/\s*\(demo\)$/i, "");
const IG_SORT = {
  er: ["Más interacción", (p) => p.stats?.avg_engagement],
  seguidores: ["Más seguidores", (p) => p.followers_count],
  ritmo: ["Publican más", (p) => p.stats?.posts_per_week],
  cambio: ["Crecen más", (p) => (p.cambio && p.followers_count ? p.cambio.seguidores / (p.followers_count - p.cambio.seguidores || 1) : null)],
};
state.igSort = "er";

function profilePic(p, big) {
  const el = h("span", { class: "igpic" + (big ? " big" : "") }, h("span", {}, initials(profileName(p)).toUpperCase()));
  if (/^https:\/\//.test(p.profile_picture_url || "")) el.firstChild.append(h("img", { src: p.profile_picture_url, alt: "", loading: "lazy", referrerpolicy: "no-referrer", onerror: (e) => e.target.remove() }));
  return el;
}
const profileTags = (p) => [p.propia ? h("span", { class: "dchip own" }, "Tu cuenta") : null, p.demo ? h("span", { class: "dchip" }, "De ejemplo") : null];
/** «+240 desde el 27 oct», o null si aún no hay un dato de hace 30 días. */
function growth(p) {
  if (!p.cambio) return null;
  const n = p.cambio.seguidores;
  const since = new Date(`${p.cambio.desde}T12:00:00`).toLocaleDateString("es-ES", { day: "numeric", month: "short" });
  return h("span", { class: "delta " + (n > 0 ? "up" : n < 0 ? "down" : "") }, `${n > 0 ? "▲ +" : n < 0 ? "▼ " : ""}${num(n)}`, h("small", {}, ` desde el ${since}`));
}

async function loadProfiles() {
  const list = await api("/api/profiles");
  state.profiles = list;
  drawProfiles();
}

/** Lo más repetido en una lista de listas: [valor, veces]. Null si no hay nada o hay empate. */
function mostCommon(lists) {
  const count = new Map();
  for (const l of lists) for (const x of new Set(l)) count.set(x, (count.get(x) || 0) + 1);
  const [first, second] = [...count].sort((a, b) => b[1] - a[1]);
  // Con empate no hay un ganador claro.
  return first && first[1] !== second?.[1] ? first : null;
}

function drawProfiles() {
  const all = state.profiles || [];
  const ready = all.filter((p) => p.stats?.posts_analyzed && p.stats.avg_engagement != null);
  const key = IG_SORT[state.igSort][1];
  const sorted = [...all].sort((a, b) => (key(b) ?? -Infinity) - (key(a) ?? -Infinity));
  const box = $("#profiles");
  const wins = mostCommon(ready.map((p) => (bestFormat(p) ? [bestFormat(p).format] : [])));
  const compared = ready.filter(bestFormat).length;
  const top = [...ready].sort((a, b) => b.stats.avg_engagement - a.stats.avg_engagement)[0];
  const busy = [...ready].filter((p) => p.stats.posts_per_week != null).sort((a, b) => b.stats.posts_per_week - a.stats.posts_per_week)[0];
  const dayWin = mostCommon(ready.map((p) => p.stats.best_weekdays || []));
  const label = (f) => FORMATS.find((x) => x[0] === f)?.[1] || f;
  const of = (n, total) => (total === 1 ? "en la única cuenta comparable" : `en ${n} de ${total} cuentas`);
  $("#igSummary").textContent = !all.length
    ? "Añade una cuenta y Lince te dirá qué formatos, días y temas le funcionan mejor."
    : top
      ? `${wins ? `${wins[0] === "imagen" ? "Las" : "Los"} ${label(wins[0]).toLowerCase()} son el formato con más interacción ${of(wins[1], compared)}. ` : ""}La cuenta que más interacción consigue es ${profileName(top)}, con un ${pct(top.stats.avg_engagement)}.`
      : "Todavía no hay publicaciones suficientes para comparar.";
  if (!all.length) return box.replaceChildren(h("div", { class: "pempty" }, icon("insta"), h("b", {}, "Todavía no hay cuentas"), h("span", {}, "Escribe una arriba o pídele a Atlas que analice un perfil: aparecerá aquí.")));

  const sort = h("select", { "aria-label": "Ordenar las cuentas", onchange: (e) => { state.igSort = e.target.value; drawProfiles(); $("#profiles .ighead select").focus(); } }, ...Object.entries(IG_SORT).map(([k, [text]]) => h("option", { value: k }, text)));
  sort.value = state.igSort;
  box.replaceChildren(
    ...[
      ready.length ? h("div", { class: "kpis" },
        wins ? kpi("layers", "Formato que más gana", label(wins[0]), `Es el mejor ${of(wins[1], compared)}`) : null,
        top ? kpi("trend", "Más interacción", pct(top.stats.avg_engagement), profileName(top)) : null,
        busy ? kpi("calendar", "La que más publica", `${num(busy.stats.posts_per_week)} por semana`, profileName(busy)) : null,
        dayWin ? kpi("spark", "Día que más se repite", dayWin[0].charAt(0).toUpperCase() + dayWin[0].slice(1), `Entre los mejores ${of(dayWin[1], ready.length)}`) : null) : null,
      ready.length > 1 ? h("div", { class: "cgrid even" }, scatterCard(ready), formatCard(sorted.filter((p) => ready.includes(p)))) : null,
      h("div", { class: "ighead" }, h("h3", {}, "Cuentas", h("span", { class: "count" }, String(all.length))), sort),
      h("div", { class: "iggrid" }, ...sorted.map(profileCardEl)),
    ].filter(Boolean),
  );
}

/** Cuentas según su tamaño y su interacción. Cada punto abre su ficha. */
function scatterCard(list) {
  const pts = list.filter((p) => p.followers_count > 0);
  if (pts.length < 2) return null;
  const logs = pts.map((p) => Math.log10(p.followers_count));
  const min = Math.min(...logs) - 0.18, max = Math.max(...logs) + 0.18;
  const top = niceMax(Math.max(...pts.map((p) => p.stats.avg_engagement)) * 1.08);
  const X = (n) => ((Math.log10(n) - min) / (max - min)) * 100;
  let ticks = [];
  for (let e = Math.floor(min); e <= Math.ceil(max); e++) for (const k of [1, 2, 5]) ticks.push(k * 10 ** e);
  ticks = ticks.filter((n) => X(n) >= 2 && X(n) <= 98);
  if (ticks.length > 6) ticks = ticks.filter((n) => /^1/.test(String(n)));
  const named = pts.length <= 6 ? new Set(pts) : new Set([pts.find((p) => p.propia), [...pts].sort((a, b) => b.stats.avg_engagement - a.stats.avg_engagement)[0], [...pts].sort((a, b) => b.followers_count - a.followers_count)[0]]);
  const plot = h("div", { class: "sc-plot" }, ...pts.map((p) =>
    withTip(
      h("button", { type: "button", class: "sc-dot" + (p.propia ? " own" : ""), "aria-label": `${profileName(p)}: ${num(p.followers_count)} seguidores y ${pct(p.stats.avg_engagement)} de interacción. Abrir su ficha`, style: `left:${X(p.followers_count)}%;bottom:${(p.stats.avg_engagement / top) * 100}%`, onclick: () => showProfile(p) }, h("i"), named.has(p) ? h("span", {}, profileName(p)) : null),
      `${pct(p.stats.avg_engagement)} · ${num(p.followers_count)} seguidores`, profileName(p))));
  labelPlacer.observe(plot);
  return chartCard("Tamaño e interacción", "Más a la derecha, más seguidores. Más arriba, más «me gusta» y comentarios por seguidor.", [
    h("div", { class: "scatter" },
      h("div", { class: "sc-y", "aria-hidden": "true" }, ...[1, 0.5, 0].map((k) => h("span", {}, pct(top * k)))),
      plot,
      h("div", { class: "sc-x", "aria-hidden": "true" }, ...ticks.map((n) => h("span", { style: `left:${X(n)}%` }, n >= 1000 ? `${num(n / 1000)} mil` : num(n))))),
    h("ul", { class: "legend" }, pts.some((p) => p.propia) ? h("li", {}, h("i", { class: "c1" }), "Tu cuenta") : null, h("li", {}, h("i", { class: "c0" }), "Otras cuentas")),
    dataTable(["Cuenta", "Seguidores", "Interacción"], pts.map((p) => [profileName(p), num(p.followers_count), pct(p.stats.avg_engagement)])),
  ]);
}

/** Qué formato funciona mejor en cada cuenta. */
function formatCard(list) {
  const used = FORMATS.filter(([k]) => list.some((p) => p.stats.formats?.some((f) => f.format === k)));
  return chartCard("Qué formato le funciona a cada una", "Interacción media por formato. Más azul, mejor dentro de esa cuenta; con ★, el mejor.",
    h("div", { class: "cscroll", tabindex: "0", role: "region", "aria-label": "Interacción por formato y cuenta" }, h("table", { class: "heat" },
      h("thead", {}, h("tr", {}, h("td", {}), ...used.map(([, text]) => h("th", { scope: "col" }, text)))),
      h("tbody", {}, ...list.map((p) => {
        const best = bestFormat(p);
        return h("tr", {}, h("th", { scope: "row" }, profileName(p)), ...used.map(([k]) => {
          const f = p.stats.formats?.find((x) => x.format === k);
          if (!f || f.avg_engagement == null) return h("td", { class: "none" }, "—");
          if (!solid(f)) return withTip(h("td", { class: "none" }, pct(f.avg_engagement)), pct(f.avg_engagement), "Solo 1 publicación: no se compara", false);
          return withTip(h("td", { style: heat(f.avg_engagement / best.avg_engagement) }, f === best ? "★ " : null, pct(f.avg_engagement)), pct(f.avg_engagement), `${profileName(p)} · ${f.posts} publicaciones`, false);
        }));
      })))));
}

function profileCardEl(p) {
  const s = p.stats || {};
  const formats = (s.formats || []).filter((f) => f.avg_engagement != null);
  const track = h("input", { type: "checkbox", role: "switch", onchange: async (ev) => {
    const on = ev.target.checked;
    try { await api(`/api/profiles/${p.username}/track`, { method: "POST", body: JSON.stringify({ tracked: on }) }); p.tracked = on; toast(on ? `@${p.username} se actualizará cada semana` : `@${p.username} ya no se actualiza solo`); }
    catch (e) { fail(e); ev.target.checked = !on; }
  } });
  track.checked = p.tracked;
  const refresh = h("button", { type: "button", class: "chipbtn", "aria-label": `Actualizar @${p.username} ahora`, onclick: async (ev) => {
    const b = ev.currentTarget;
    b.disabled = true;
    b.classList.add("turning");
    try { await api(`/api/profiles/${p.username}/refresh`, { method: "POST" }); toast(`@${p.username} actualizado`); await loadProfiles(); }
    catch (e) { fail(e); b.disabled = false; b.classList.remove("turning"); }
  } }, icon("refresh"));
  return h("article", { class: "igcard appear" + (p.propia ? " own" : "") },
    h("header", {}, profilePic(p), h("div", {}, h("b", {}, profileName(p)), h("small", {}, "@" + p.username)), h("span", { class: "igtags" }, ...profileTags(p))),
    p.last_error ? h("p", { class: "err" }, p.last_error) : null,
    h("div", { class: "ignums" },
      h("div", { class: "lead" }, h("b", {}, pct(s.avg_engagement)), h("span", {}, "interacción media")),
      h("div", {}, h("b", {}, compact(p.followers_count)), h("span", {}, "seguidores")),
      h("div", {}, h("b", {}, s.posts_per_week == null ? "—" : num(s.posts_per_week)), h("span", {}, "por semana"))),
    p.historico.length > 1 ? h("div", { class: "igtrend" }, lineChart(p.historico.map((x) => ({ date: x.fecha, value: x.seguidores })), { label: "Seguidores" }), growth(p)) : null,
    formats.length ? barList(formats.map((f) => ({ name: FORMATS.find((x) => x[0] === f.format)?.[1] || f.format, value: f.avg_engagement, text: pct(f.avg_engagement), muted: f !== bestFormat(p) }))) : h("p", { class: "sub" }, "Sin publicaciones que analizar todavía."),
    h("footer", {},
      h("button", { type: "button", class: "btn", onclick: () => showProfile(p) }, "Ver análisis"),
      h("label", { class: "switch", title: "Actualizar sola cada semana" }, track, h("i"), "Seguir"),
      refresh),
    h("small", { class: "sub" }, p.fetched_at ? `Actualizado ${ago(p.fetched_at)}` : "Sin actualizar"));
}

/** Interacción por día y franja: solo se colorea con 2 publicaciones o más. */
function slotCard(p) {
  const grid = p.horario || [];
  if (!grid.length) return null;
  const known = grid.filter((c) => c.posts >= 2).map((c) => c.engagement);
  const low = Math.min(...known), high = Math.max(...known);
  const rows = BANDS.map((_, i) => i).filter((i) => grid.some((c) => c.franja === i));
  return chartCard("Cuándo le funciona mejor", "Interacción media según el día y la hora de Madrid: más azul, mejor. En gris, huecos con una sola publicación: aún no dicen nada.",
    h("div", { class: "cscroll", tabindex: "0", role: "region", "aria-label": "Interacción por día y hora" }, h("table", { class: "heat slots" },
      h("thead", {}, h("tr", {}, h("td", {}), ...WEEK.map((d) => h("th", { scope: "col", "aria-label": d }, d.slice(0, 3))))),
      h("tbody", {}, ...rows.map((i) => h("tr", {}, h("th", { scope: "row" }, BANDS[i]), ...WEEK.map((d) => {
        const c = grid.find((x) => x.dia === d && x.franja === i);
        if (!c) return h("td", { class: "none" }, "");
        const text = pct(c.engagement);
        return withTip(h("td", c.posts < 2 ? { class: "none" } : { style: heat(high > low ? (c.engagement - low) / (high - low) : 0.5) }, text), text, `${d}, ${BANDS[i]} · ${c.posts === 1 ? "1 publicación" : `${c.posts} publicaciones`}`, false);
      })))))));
}

function showProfile(p) {
  const s = p.stats || {};
  const best = bestFormat(p);
  const posts = s.top_posts || [];
  const topEr = Math.max(0, ...posts.map((t) => t.engagement || 0));
  const askAbout = (text) => () => { closeSheet(); draftAsk(text); };
  const last = s.days_since_last_post;
  openSheet(profileName(p),
    h("div", { class: "igtop" }, profilePic(p, true), h("div", {},
      h("a", { href: `https://www.instagram.com/${p.username}/`, target: "_blank", rel: "noreferrer", class: p.demo ? "hidden" : "" }, "@" + p.username + " ↗"), p.demo ? h("span", {}, "@" + p.username) : null,
      h("span", { class: "igtags" }, ...profileTags(p)), p.biography ? h("p", {}, p.biography) : null)),
    p.demo ? h("p", { class: "demo" }, "Es una cuenta de ejemplo con datos inventados. Sirve para ver cómo funciona, no para sacar conclusiones.") : null,
    p.last_error ? h("p", { class: "err" }, p.last_error) : null,
    h("div", { class: "kpis" },
      kpi("trend", "Interacción media", pct(s.avg_engagement), `La publicación típica: ${pct(s.median_engagement)}`),
      kpi("team", "Seguidores", num(p.followers_count), growth(p)),
      kpi("calendar", "Publica", s.posts_per_week == null ? "—" : `${num(s.posts_per_week)} por semana`, last == null ? null : last === 0 ? "La última, hoy" : last === 1 ? "La última, ayer" : `La última, hace ${num(last)} días`),
      best ? kpi("layers", "Su mejor formato", FORMATS.find((x) => x[0] === best.format)[1], `${pct(best.avg_engagement)} de media`) : null),
    h("div", { class: "dacts" },
      h("button", { type: "button", class: "btn", onclick: askAbout(`Analiza @${p.username} y dime qué podemos aprender de sus mejores publicaciones, con 3 ideas para nosotros`) }, icon("spark"), "Pedir ideas con esto"),
      p.propia ? null : h("button", { type: "button", class: "btn light", onclick: askAbout(`Compara @${p.username} con nuestra cuenta de Instagram y dime en qué nos gana y qué haríamos distinto`) }, "Comparar con la nuestra")),
    chartCard("Seguidores", "Cómo ha cambiado con el tiempo. El eje no empieza en cero, para que se vea el cambio.", lineChart(p.historico.map((x) => ({ date: x.fecha, value: x.seguidores })), { full: true, label: "Seguidores" })),
    h("div", { class: "cgrid even" },
      (s.formats || []).length ? chartCard("Por formato", `En sus últimas ${num(s.posts_analyzed)} publicaciones`, barList(s.formats.map((f) => ({ name: FORMATS.find((x) => x[0] === f.format)?.[1] || f.format, value: f.avg_engagement || 0, text: pct(f.avg_engagement), note: [f.posts === 1 ? "1 publicación" : `${f.posts} publicaciones`, f.avg_views ? `${compact(f.avg_views)} visualizaciones de media` : ""].filter(Boolean).join(" · "), muted: f !== best })))) : null,
      (s.top_hashtags || []).length ? chartCard("Hashtags de sus mejores publicaciones", "", h("div", { class: "igtaglist" }, ...s.top_hashtags.map((t) => h("span", { class: "dchip" }, "#" + t)))) : null),
    slotCard(p),
    posts.length ? chartCard("Sus mejores publicaciones", "Ordenadas por interacción",
      h("ol", { class: "igposts" }, ...posts.map((t, i) => h("li", {}, h("span", { class: "num" }, String(i + 1)),
        h("div", {}, h("b", {}, t.hook || "Sin texto"),
          h("div", { class: "bar-track" }, topEr && t.engagement ? h("i", { style: `width:${(t.engagement / topEr) * 100}%` }) : null),
          h("small", {}, [`${pct(t.engagement)} de interacción`, FORMAT_ONE[t.format] || t.format, t.likes == null ? "" : `${num(t.likes)} me gusta`, t.comments == null ? "" : `${num(t.comments)} comentarios`, t.views ? `${compact(t.views)} visualizaciones` : "", t.posted_at ? day(t.posted_at) : ""].filter(Boolean).join(" · "))),
        /^https:\/\//.test(t.permalink || "") ? h("a", { class: "chipbtn", href: t.permalink, target: "_blank", rel: "noreferrer", "aria-label": `Abrir en Instagram: ${t.hook || "publicación"}` }, "Abrir ↗") : null)))) : null,
  );
}
