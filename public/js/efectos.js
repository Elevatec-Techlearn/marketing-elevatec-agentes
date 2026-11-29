// ── Toques animados: letras, bocadillos de cómic y tarjetas que se inclinan ──
/** Texto partido en letras para animarlas (cada una con su índice). */
function letters(text) {
  return [...String(text)].map((c, i) => h("span", { class: "ch", style: `--i:${i}` }, c === " " ? "\u00a0" : c));
}
/** Etiqueta cuyas letras hacen una ola al pasar el ratón. */
function waveText(text) {
  return h("span", { class: "wavetext", "aria-label": text }, ...letters(text));
}
/** Pone un texto que cae letra a letra (títulos de pestaña). */
function dropText(el, text) {
  el.setAttribute("aria-label", text);
  el.replaceChildren(h("span", { class: "droptext" }, ...letters(text)));
}
const ago = (iso) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return "ahora mismo";
  if (m < 60) return `hace ${m} min`;
  const hh = Math.round(m / 60);
  if (hh < 24) return `hace ${hh} h`;
  const d = Math.round(hh / 24);
  return d === 1 ? "ayer" : `hace ${d} días`;
};
let tipTimer = null;
function tipEl() {
  let t = $("#tip");
  if (!t) { t = h("div", { id: "tip", class: "tip", role: "tooltip" }); document.body.append(t); }
  return t;
}
/** Coloca el bocadillo a la derecha de la barra lateral, a la altura del elemento. */
function placeTip(target, content) {
  if (matchMedia("(max-width: 900px)").matches || matchMedia("(hover: none)").matches) return null;
  const t = tipEl();
  clearInterval(tipTimer);
  t.replaceChildren(...content);
  const r = target.getBoundingClientRect();
  const side = document.querySelector(".sidebar").getBoundingClientRect();
  t.style.left = side.right + 14 + "px";
  t.style.top = r.top + r.height / 2 + "px";
  t.classList.remove("show");
  void t.offsetWidth;
  t.classList.add("show");
  return t;
}
/** Bocadillo de una conversación: Atlas «dice» el título, que se escribe solo. */
function threadTip(target, th) {
  const auto = th.title.startsWith("⏱");
  const typed = h("span", { class: "typed" });
  const t = placeTip(target, [
    h("div", { class: "tip-row" },
      avatar("atlas", "sm"),
      h("div", { class: "tip-body" },
        h("div", { class: "tip-text" }, typed, h("i", { class: "caret" })),
        h("div", { class: "tip-meta" }, auto ? "⏱ Tarea automática · " : "", th.updated_at ? ago(th.updated_at) : ""),
      ),
    ),
  ]);
  if (!t) return;
  const text = th.title.replace(/^⏱\s*/, "");
  let i = 0;
  tipTimer = setInterval(() => {
    i += Math.max(1, Math.ceil(text.length / 40));
    typed.textContent = text.slice(0, i);
    if (i >= text.length) clearInterval(tipTimer);
  }, 18);
}
/** Bocadillo de un muñeco del equipo: se presenta. */
function memberTip(target, a) {
  placeTip(target, [
    h("div", { class: "tip-row" },
      avatar(a.slug, "sm"),
      h("div", { class: "tip-body" },
        h("div", { class: "tip-text" }, h("b", {}, `¡Hola! Soy ${a.name}.`), " ", a.role),
        h("div", { class: "tip-meta" }, a.description),
      ),
    ),
  ]);
}
function hideTip() {
  clearInterval(tipTimer);
  $("#tip")?.classList.remove("show");
}
/** Tarjetas que se inclinan hacia el ratón con un reflejo de luz encima. */
const TILT = ".card, .post, .tile, .starters button, .pcard";
document.addEventListener("pointermove", (e) => {
  const el = e.target.closest?.(TILT);
  if (!el || e.pointerType !== "mouse") return;
  const r = el.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
  el.style.setProperty("--rx", `${((0.5 - y) * 7).toFixed(2)}deg`);
  el.style.setProperty("--ry", `${((x - 0.5) * 9).toFixed(2)}deg`);
  el.style.setProperty("--mx", `${(x * 100).toFixed(1)}%`);
  el.style.setProperty("--my", `${(y * 100).toFixed(1)}%`);
});
document.addEventListener("pointerout", (e) => {
  const el = e.target.closest?.(TILT);
  if (el && !el.contains(e.relatedTarget)) { el.style.removeProperty("--rx"); el.style.removeProperty("--ry"); }
});
