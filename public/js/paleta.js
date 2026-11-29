// ── Ctrl+K: buscar conversaciones, guiones y piezas, o ir a cualquier sitio ──
const fold = (t) => String(t).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const Palette = { items: [], on: 0, el: null };

function paletteItems() {
  const go = (v) => () => showView(v);
  return [
    ...Object.entries(VIEWS).filter(([, v]) => !v.hidden).map(([k, v]) => ({ group: "Ir a", icon: v.icon, title: v.label, extra: v.title, run: go(k) })),
    { group: "Acciones", icon: "plus", title: "Nueva conversación", run: newChat },
    ...QUICK.map(([label, ic, text]) => ({ group: "Acciones", icon: ic, title: `Pedir: ${label}`, extra: text, run: () => draftAsk(text) })),
    ...[["light", "claro"], ["dark", "oscuro"], ["auto", "automático"]].map(([v, label]) => ({ group: "Acciones", icon: "spark", title: `Tema ${label}`, run: () => { $("#theme").value = v; $("#theme").dispatchEvent(new Event("change")); } })),
    ...(state.drafts || []).map((d) => ({ group: "Guiones", icon: "layers", title: d.titulo, sub: draftSize(d), run: () => openDraft(d.id).catch(fail) })),
    ...(state.pieces || []).map((p) => ({ group: "Piezas", icon: p.tipo === "reel" ? "image" : "layers", title: p.titulo, sub: `${p.tipo === "reel" ? "Reel" : "Carrusel"} · ${fullWhen(p.creada)}${p.estado === "lista" ? "" : ` · ${p.estado}`}`, extra: p.caption, run: () => showPiece(p) })),
    ...state.threads.map((t) => ({ group: "Conversaciones", icon: "chat", title: threadName(t.title), sub: ago(t.updated_at), extra: t.title, run: () => { showView("chat", { push: false }); openThread(t.id).catch(fail); } })),
  ];
}

function openPalette() {
  if (Palette.el) return;
  if (document.querySelector("dialog[open]")) return;
  const input = h("input", { type: "text", role: "combobox", "aria-expanded": "true", "aria-controls": "palList", "aria-autocomplete": "list", "aria-label": "Buscar", placeholder: "Busca una conversación, un guion, una pieza o una acción…", autocomplete: "off", spellcheck: "false" });
  const list = h("div", { id: "palList", role: "listbox", "aria-label": "Resultados" });
  const el = (Palette.el = h("dialog", { class: "palette", "aria-label": "Buscar" }, h("div", { class: "pal-top" }, icon("search"), input, h("kbd", {}, "Esc")), list));
  let all = paletteItems();
  const mark = (i) => {
    const opts = [...list.querySelectorAll("[role=option]")];
    Palette.on = Math.max(0, Math.min(i, opts.length - 1));
    opts.forEach((o, k) => o.setAttribute("aria-selected", String(k === Palette.on)));
    const o = opts[Palette.on];
    if (o) { input.setAttribute("aria-activedescendant", o.id); o.scrollIntoView({ block: "nearest" }); } else input.removeAttribute("aria-activedescendant");
  };
  const draw = () => {
    const words = fold(input.value).split(/\s+/).filter(Boolean);
    const score = (x) => {
      const title = fold(x.title);
      const text = `${title} ${fold(x.group)} ${fold(x.sub || "")} ${fold(x.extra || "")}`;
      if (!words.every((w) => text.includes(w))) return 0;
      return 1 + words.filter((w) => title.includes(w)).length * 2 + (words[0] && title.startsWith(words[0]) ? 3 : 0);
    };
    const found = words.length ? all.map((x) => [score(x), x]).filter(([n]) => n).sort((a, b) => b[0] - a[0]).slice(0, 30).map(([, x]) => x) : [...all.filter((x) => ["Ir a", "Acciones", "Guiones"].includes(x.group)), ...all.filter((x) => x.group === "Conversaciones").slice(0, 5)];
    const groups = [...new Set(found.map((x) => x.group))];
    Palette.items = groups.flatMap((g) => found.filter((x) => x.group === g));
    let n = 0;
    list.replaceChildren(
      ...(found.length
        ? groups.map((g) => h("div", { role: "group", "aria-label": g }, h("div", { class: "pal-group", "aria-hidden": "true" }, g),
            ...found.filter((x) => x.group === g).map((x) => {
              const i = n++;
              return h("div", { role: "option", id: `pal-${i}`, class: "pal-item", onclick: () => choose(i), onpointermove: () => { if (Palette.on !== i) mark(i); } }, icon(x.icon), h("span", {}, x.title), x.sub ? h("small", {}, x.sub) : null);
            })))
        : [h("div", { class: "pempty" }, h("b", {}, "No hay resultados"))]),
    );
    mark(0);
  };
  const choose = (i) => { const item = Palette.items[i]; el.close(); closeMenu(); item?.run(); };
  input.addEventListener("input", draw);
  el.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); mark((Palette.on + 1) % Math.max(1, Palette.items.length)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); mark((Palette.on - 1 + Palette.items.length) % Math.max(1, Palette.items.length)); }
    else if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); choose(Palette.on); }
  });
  el.addEventListener("click", (e) => { if (e.target === el) el.close(); });
  el.addEventListener("close", () => { el.remove(); Palette.el = null; });
  document.body.append(el);
  el.showModal();
  draw();
  input.focus();
  // Las piezas se cargan al abrirlo si todavía no se han visto.
  if (!state.pieces) loadPieces().then(() => { if (Palette.el === el) { all = paletteItems(); draw(); } }, () => {});
}
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
    e.preventDefault();
    if (Palette.el) Palette.el.close(); else openPalette();
  }
});
