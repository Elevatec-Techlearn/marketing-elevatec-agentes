/* Motor de los reels: pinta las escenas de window.REEL (ver src/motion.ts) y las anima con GSAP.
   Los textos vienen del modelo: siempre pasan por esc() o rich(). Nada usa el reloj ni el azar,
   para que cada fotograma salga igual siempre. Los tiempos son absolutos (segundos del reel). */
(() => {
  const R = window.REEL;
  const esc = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const glue = (t) => String(t ?? "").replace(/\*([^*]+)\*([^\s*]+)/g, "*$1$2*").replace(/([¿¡«(]+)\*([^*]+)\*/g, "*$1$2*");
  const rich = (t) => esc(glue(t)).replace(/\*([^*]+)\*/g, '<span class="acc">$1</span>');
  const plain = (t) => String(t ?? "").replace(/\*/g, "");

  const ICONS = {
    estrella: '<path fill="currentColor" d="M12 2.4l2.9 6.2 6.7.8-5 4.7 1.3 6.7L12 17.5l-5.9 3.3 1.3-6.7-5-4.7 6.7-.8z"/>',
    prensa: '<path d="M4 4h13v16H6a2 2 0 0 1-2-2zM17 9h3v9a2 2 0 0 1-2 2M8 8h5M8 12h5M8 16h3"/>',
    web: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
    chat: '<path d="M4 5h16v11H11l-5 4v-4H4zM8 9h8M8 12h5"/>',
    lupa: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    reloj: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
    euro: '<path d="M18 6.5A7 7 0 1 0 18 17.5M3 10.5h10M3 13.5h10"/>',
    grafico: '<path d="M4 20V4M4 20h16M8 16v-4M12 16V8M16 16v-6M20 16V6"/>',
    usuario: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-5 4-7 8-7s8 2 8 7"/>',
    equipo: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-4.5 3-6 6.5-6s6.5 1.5 6.5 6M16 5a3.5 3.5 0 0 1 0 6.5M18 14.5c2.500.8 3.500 2.500 3.500 5.500"/>',
    candado: '<rect x="4" y="11" width="16" height="10" rx="2.5" fill="currentColor"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    escudo: '<path d="M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6zM8.500 12l2.500 2.500 4.500-5"/>',
    bombilla: '<path d="M9 17c0-3-3-4-3-8a6 6 0 0 1 12 0c0 4-3 5-3 8zM9.500 20.500h5"/>',
    rayo: '<path fill="currentColor" d="M13 2L5 13h6l-1 9 9-12h-6z"/>',
    engranaje: '<circle cx="12" cy="12" r="3.500"/><circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
    enlace: '<path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/>',
    documento: '<path d="M6 3h8l5 5v13H6zM14 3v5h5M9 13h6M9 17h6"/>',
    calendario: '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>',
    pin: '<path d="M12 21c-4-5-7-8-7-12a7 7 0 0 1 14 0c0 4-3 7-7 12z"/><circle cx="12" cy="9" r="2.500"/>',
    telefono: '<rect x="7" y="2.500" width="10" height="19" rx="2.500"/><path d="M11 18.500h2"/>',
    correo: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.500 7l8.500 6 8.500-6"/>',
    carrito: '<path d="M3 4h2.500l2.500 11h9.500l2-8H7"/><circle cx="9.500" cy="19" r="1.500"/><circle cx="16.500" cy="19" r="1.500"/>',
    codigo: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5M13.500 4.500l-3 15"/>',
    ia: '<path fill="currentColor" d="M11 3l2 6.500 6.500 2-6.500 2-2 6.500-2-6.500-6.500-2 6.500-2zM19 2l.9 2.600 2.600.9-2.600.9L19 9l-.9-2.600-2.600-.9 2.600-.9z"/>',
  };
  const icon = (name, n, sw = 2) => `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] ?? ICONS.ia}</svg>`;
  const mark = (ok, n) => `<span class="${ok ? "ok" : "ko"}" style="width:${n}px;height:${n}px">${icon(ok ? "check" : "x", n * 0.6, 3.2)}</span>`;

  const add = (parent, cls, html = "", css = {}) => {
    const e = document.createElement("div");
    e.className = cls;
    e.innerHTML = html;
    Object.assign(e.style, css);
    parent.append(e);
    return e;
  };
  const px = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "number" ? v + "px" : v]));
  /** Reduce la letra hasta que el texto quepa en su caja. */
  function fit(e, size, w, h, min = 24) {
    let s = size;
    e.style.fontSize = s + "px";
    while (s > min && (e.scrollWidth > w + 1 || e.scrollHeight > h + 1)) e.style.fontSize = --s + "px";
    return s;
  }

  function build() {
    const tl = gsap.timeline({ paused: true });
    const from = (e, a, b, at) => tl.fromTo(e, a, { immediateRender: true, ...b }, at);

    /** Titular con una entrada distinta según la escena. Devuelve dónde acaba. */
    function head(cam, text, s, { top = 296, size = 88, h = 180, center = false, still = false } = {}) {
      if (!text) return top;
      const e = add(cam, "head" + (center ? " center" : ""), rich(text), px({ top }));
      fit(e, size, 840, h);
      const words = [];
      const split = (node) => {
        for (const n of [...node.childNodes]) {
          if (n.nodeType === 1) split(n);
          else if (n.nodeType === 3) {
            const f = document.createDocumentFragment();
            for (const part of n.textContent.split(/(\s+)/)) {
              if (!part.trim()) f.append(part);
              else {
                const w = document.createElement("span");
                w.className = "w";
                w.textContent = part;
                words.push(w);
                f.append(w);
              }
            }
            n.replaceWith(f);
          }
        }
      };
      split(e);
      const bottom = top + e.offsetHeight;
      if (still) return bottom;
      const at = s.start + 0.22;
      const st = Math.min(0.07, 0.5 / words.length);
      if (s.i % 4 === 0) from(words, { opacity: 0, filter: "blur(14px)" }, { opacity: 1, filter: "blur(0px)", duration: 0.35, stagger: st, ease: "power2.out" }, at);
      else if (s.i % 4 === 1) from(words, { opacity: 0, rotationX: -80, transformPerspective: 900, transformOrigin: "50% 100%" }, { opacity: 1, rotationX: 0, duration: 0.5, stagger: st, ease: "expo.out" }, at);
      else if (s.i % 4 === 2) from(words, { opacity: 0, scale: 1.6 }, { opacity: 1, scale: 1, duration: 0.4, stagger: st, ease: "expo.out" }, at);
      else from(e, { clipPath: "inset(-10% 100% -10% 0%)" }, { clipPath: "inset(-10% -5% -10% 0%)", duration: 0.6, ease: "power3.inOut" }, at);
      return bottom;
    }
    const source = (cam, s) => {
      if (!s.fuente) return;
      const e = add(cam, "src", esc("Fuente: " + plain(s.fuente).replace(/^fuentes?\s*:\s*/i, "")));
      fit(e, 26, 880, 40, 18);
      from(e, { opacity: 0 }, { opacity: 1, duration: 0.3 }, s.start + 0.6);
    };
    const object = (cam, src, x, y, n) => add(cam, "obj", `<span class="disc"></span><img src="${esc(src)}" alt="">`, px({ left: x - n / 2, top: y - n / 2, width: n, height: n }));

    // ── Las 12 escenas. Cada una devuelve el punto por el que sale la transición ──
    const SCENES = {
      gancho(cam, s) {
        // El primer fotograma es la portada: titular y objeto ya están en pantalla.
        const end = head(cam, s.titulo, s, { size: 132, h: 400, still: s.i === 0 });
        const n = Math.min(540, (1110 - end - 20) / 1.18);
        const y = end + 20 + (1110 - end - 20) / 2;
        const ring = add(cam, "abs", `<svg width="900" height="900" viewBox="-450 -450 900 900" fill="none" stroke="var(--orb)" stroke-width="4"><ellipse rx="430" ry="150" opacity=".5"/><circle cx="430" r="18" fill="var(--orb)" stroke="none"/></svg>`, px({ left: 90, top: y - 450 }));
        const o = object(cam, s.objeto, 540, y, n);
        from(ring, { rotation: -16 }, { rotation: 22, duration: s.end - s.start + 0.5, ease: "none" }, s.start);
        from(o, { scale: 0.9, rotationY: -32, transformPerspective: 1200 }, { scale: 1, rotationY: 0, duration: 1, ease: "expo.out" }, s.start);
        // Empujón al objeto cuando la voz llega a la palabra del titular.
        tl.to(o, { scale: 1.16, rotation: 5, duration: 0.3, ease: "back.out(2)" }, Math.max(s.cues[0], s.start + 1.25));
        const acc = [...cam.querySelectorAll(".head .acc .w")];
        if (acc.length) tl.fromTo(acc, { y: 0 }, { y: -16, duration: 0.14, stagger: 0.05, yoyo: true, repeat: 1, ease: "power2.out", immediateRender: false }, s.cues[0]);
        return [540, y];
      },

      chat(cam, s) {
        const list = s.respuestas;
        const win = add(cam, "card", `<div class="chatbar"><span class="tile" style="width:50px;height:50px;border-radius:15px;background:#0a5bd6;color:#fff">${icon("ia", 30)}</span>Asistente de IA</div>`, px({ left: 120, top: 300, width: 840, height: 780 }));
        const q = add(win, "q", [...plain(s.pregunta)].map((c) => `<span>${esc(c)}</span>`).join(""));
        fit(q, 44, 690, 170, 30);
        const top = 122 + q.offsetHeight + 34;
        const gap = 20;
        const h = Math.min(190, (780 - top - 34 - gap * (list.length - 1)) / list.length);
        const full = top + h * list.length + gap * (list.length - 1) + 34;
        const wy = 300 + (780 - full) / 2;
        win.style.height = full + "px";
        win.style.top = wy + "px";
        from(win, { y: 260, rotationX: 24, opacity: 0, transformPerspective: 1500 }, { y: 0, rotationX: 0, opacity: 1, duration: 0.6, ease: "expo.out" }, s.start + 0.1);
        from(q, { scale: 0.5, transformOrigin: "100% 100%", opacity: 0 }, { scale: 1, opacity: 1, duration: 0.35, ease: "back.out(1.5)" }, s.start + 0.45);
        const chars = [...q.children];
        from(chars, { opacity: 0 }, { opacity: 1, duration: 0.01, stagger: Math.min(0.025, 0.8 / chars.length) }, s.start + 0.55);
        const dots = add(win, "dots", "<i></i><i></i><i></i>", px({ top }));
        from(dots, { opacity: 0 }, { opacity: 1, duration: 0.1 }, s.start + 0.8);
        tl.to(dots, { opacity: 0, duration: 0.1 }, Math.max(s.cues[0] - 0.05, s.start + 0.95));
        list.forEach((a, k) => {
          const at = Math.max(s.cues[k], s.start + 1 + k * 0.2);
          const y = top + k * (h + gap);
          const e = add(win, "ans", `${mark(a.ok, 64)}<span class="t" style="flex:1"></span>${a.ok ? "" : '<span class="strike"></span>'}`, px({ top: y, height: h }));
          const t = e.querySelector(".t");
          t.innerHTML = rich(a.titulo);
          fit(t, 52, t.clientWidth, h - 24);
          from(e, k % 2 ? { x: 700, rotation: 8, opacity: 0 } : { x: -700, rotation: -8, opacity: 0 }, { x: 0, rotation: 0, opacity: 1, duration: 0.5, ease: "expo.out" }, at);
          from(e.firstChild, { scale: 0 }, { scale: 1, duration: 0.3, ease: "back.out(2.2)" }, at + 0.3);
          if (a.ok) tl.to(e, { borderColor: "#1e90ff", backgroundColor: "#e8f2ff", duration: 0.2 }, at + 0.35);
          else {
            from(e.querySelector(".strike"), { scaleX: 0, transformOrigin: "0 50%" }, { scaleX: 1, duration: 0.18, ease: "power3.in" }, at + 0.42);
            tl.to(e, { opacity: 0.55, rotation: -1.5, duration: 0.25 }, at + 0.62);
          }
        });
        return [540, wy + top + (list.length - 1) * (h + gap) + h / 2];
      },

      dato(cam, s) {
        const value = parseFloat(String(s.cifra).replace(/\./g, "").replace(",", "."));
        const ringed = /^\s*\d+([.,]\d+)?\s*%\s*$/.test(s.cifra) && value > 0 && value < 100;
        const cy = 606;
        const at = Math.max(s.start + 0.35, s.cues[0] - 0.35);
        if (ringed) {
          const ring = add(cam, "abs", `<svg width="660" height="660" viewBox="-330 -330 660 660" fill="none" stroke-width="46"><circle r="280" stroke="var(--track)"/><circle class="arc" r="280" stroke="#1e90ff" pathLength="1000" stroke-dasharray="${value * 10} 1000" stroke-dashoffset="${value * 10}" transform="rotate(-90)"/></svg>`, px({ left: 210, top: cy - 330 }));
          from(ring, { scale: 0.4, rotation: -140, opacity: 0 }, { scale: 1, rotation: 0, opacity: 1, duration: 0.8, ease: "expo.out" }, s.start + 0.15);
          tl.to(ring.querySelector(".arc"), { strokeDashoffset: 0, duration: 0.9, ease: "power3.inOut" }, at);
        } else {
          const rays = Array.from({ length: 24 }, (_, k) => `<path d="M0 -${k % 2 ? 300 : 280}V-${k % 2 ? 345 : 385}" transform="rotate(${k * 15})"/>`).join("");
          const burst = add(cam, "abs", `<svg width="800" height="800" viewBox="-400 -400 800 800" stroke="#1e90ff" stroke-width="8" stroke-linecap="round">${rays}</svg>`, px({ left: 140, top: cy - 400 }));
          from(burst, { scale: 0.3, opacity: 0, rotation: -25 }, { scale: 1, opacity: 1, rotation: 0, duration: 0.5, ease: "expo.out" }, at + 0.65);
        }
        // (data-layout-ignore: los números ocultos de cada columna no cuentan como texto tapado.)
        // Cuentakilómetros: cada cifra es una columna de números que rueda hasta la suya.
        const num = add(cam, "num", [...String(s.cifra).trim()].map((c) => (/\d/.test(c) ? `<span class="col"><span>${Array.from({ length: 20 }, (_, k) => `<i>${k % 10}</i>`).join("")}</span></span>` : c === " " ? '<span style="width:.18em"></span>' : `<span${c === "%" ? ' style="font-size:.62em"' : ""}>${esc(c)}</span>`)).join(""));
        num.setAttribute("data-layout-ignore", "");
        if (/^\d\d/.test(String(s.cifra).trim())) num.querySelector(".col i").textContent = "\u00a0";
        let size = ringed ? 170 : 280;
        const max = ringed ? 440 : 860;
        const lay = () => {
          num.style.fontSize = size + "px";
          num.style.height = size * 1.15 + "px";
          num.style.lineHeight = size * 1.15 + "px";
          num.style.top = cy - (size * 1.15) / 2 + "px";
          num.querySelectorAll(".col").forEach((c) => Object.assign(c.style, px({ width: size * 0.64, height: size * 1.15 })));
          return [...num.children].reduce((w, c) => w + c.getBoundingClientRect().width, 0);
        };
        while (lay() > max && size > 60) size -= 4;
        const digits = [...String(s.cifra)].filter((c) => /\d/.test(c)).map(Number);
        [...num.querySelectorAll(".col > span")].forEach((c, k) => from(c, { y: 0 }, { y: -(digits[k] + 10) * size * 1.15, duration: 0.85 + k * 0.04, ease: "power3.inOut" }, at));
        from(num, { scale: 0.4, opacity: 0, filter: "blur(16px)" }, { scale: 1, opacity: 1, filter: "blur(0px)", duration: 0.45, ease: "expo.out" }, s.start + 0.25);
        // Acercamiento breve justo al caer la cifra: el único zoom de la escena.
        const w = add(cam, "sub", rich(s.texto), px({ top: 946 }));
        w.style.textAlign = "center";
        w.style.color = "var(--fg)";
        fit(w, 46, 840, 100);
        from(w, { opacity: 0, y: 50 }, { opacity: 1, y: 0, duration: 0.45, ease: "power4.out" }, at + 0.95);
        tl.to(cam, { scale: 1.07, x: 540 * -0.07, y: cy * -0.07, duration: 0.35, ease: "back.out(1.6)" }, at + 0.85);
        source(cam.parentNode, s);
        return [540, cy];
      },

      barras(cam, s) {
        head(cam, s.titulo, s);
        const top = 520;
        const step = (1070 - top) / s.barras.length;
        const max = Math.max(...s.barras.map((b) => b.valor));
        s.barras.forEach((b, k) => {
          const e = add(cam, "barrow" + (b.valor === max ? " top" : ""), `<div class="lab"><span>${rich(b.titulo)}</span><b>${esc(b.etiqueta)}</b></div><div class="tr" style="height:${Math.min(130, step - 106)}px"><div class="fi" style="width:${Math.max(3, (b.valor / max) * 100)}%"></div></div>`, px({ top: top + k * step }));
          fit(e.querySelector(".lab span"), 40, 560, 52, 26);
          const at = Math.max(s.cues[k], s.start + 0.4);
          from(e, { opacity: 0.0, x: -80 }, { opacity: 1, x: 0, duration: 0.35, ease: "power4.out" }, at - 0.1);
          from(e.querySelector(".fi"), { scaleX: 0, transformOrigin: "0 50%" }, { scaleX: 1, duration: 0.8, ease: "expo.out" }, at);
          from(e.querySelector("b"), { scale: 0, transformOrigin: "100% 50%" }, { scale: 1, duration: 0.35, ease: "back.out(2)" }, at + 0.35);
        });
        source(cam, s);
        return [540, top + s.barras.findIndex((b) => b.valor === max) * step + 90];
      },

      tarjetas(cam, s) {
        const list = s.puntos;
        head(cam, s.titulo, s);
        const gaps = list.map((_, k) => (k + 1 < list.length ? s.cues[k + 1] : s.end) - s.cues[k]);
        if (Math.min(...gaps.slice(0, -1), 9) < 0.8 || gaps.at(-1) < 1.5) {
          // Frase rápida: las tarjetas entran en columna.
          const h = Math.min(190, (1080 - 490 - 20 * (list.length - 1)) / list.length);
          const top = 490 + (590 - h * list.length - 20 * (list.length - 1)) / 2;
          list.forEach((p, k) => {
            const e = add(cam, "card rowcard", `<span class="tile" style="width:${h * 0.64}px;height:${h * 0.64}px">${icon(p.icono, h * 0.38)}</span><div style="flex:1;min-width:0"></div>`, px({ top: top + k * (h + 20), height: h }));
            const box = e.lastChild;
            box.innerHTML = `<div class="t">${rich(p.titulo)}</div>${p.texto ? `<div class="p" style="font-size:.66em;margin-top:6px">${rich(p.texto)}</div>` : ""}`;
            fit(box, 46, box.clientWidth, h - 20);
            const at = Math.max(s.cues[k], s.start + 0.35);
            from(e, k % 2 ? { x: 1150, rotation: 9 } : { x: -1150, rotation: -9 }, { x: 0, rotation: 0, duration: 0.55, ease: "expo.out" }, at - 0.05);
            from(e.firstChild, { scale: 0, rotation: -90 }, { scale: 1, rotation: 0, duration: 0.4, ease: "back.out(2)" }, at + 0.15);
          });
          return [540, top + (list.length - 1) * (h + 20) + h / 2];
        }
        // Cada tarjeta es protagonista en su palabra; al final se juntan todas.
        const n = list.length;
        const spots = { 2: [[330, 780, -4], [750, 780, 4]], 3: [[330, 660, -6], [750, 670, 5], [540, 930, -2]], 4: [[330, 650, -5], [750, 660, 4], [330, 930, 4], [750, 940, -4]] }[n];
        const gather = Math.min(s.end - 0.75, s.cues[n - 1] + Math.max(0.75, gaps[n - 1] * 0.55));
        const ins = [
          { scale: 0.15, rotation: -18, filter: "blur(14px)" },
          { x: 1150, rotation: 8, filter: "blur(18px)" },
          { y: 1250, rotationX: -55, filter: "blur(0px)" },
          { x: -1150, rotation: -8, filter: "blur(18px)" },
        ];
        const outs = [{ x: -1150 }, { y: -1350 }, { x: 1150 }, { scale: 0.2, opacity: 0 }];
        list.forEach((p, k) => {
          const e = add(cam, "card hero", `<span class="tile" style="width:150px;height:150px">${icon(p.icono, 92)}</span><div style="min-width:0"></div>`);
          const box = e.lastChild;
          box.innerHTML = `<div class="t">${rich(p.titulo)}</div>${p.texto ? `<div class="p" style="font-size:.6em;margin-top:14px">${rich(p.texto)}</div>` : ""}`;
          fit(box, 68, 560, 220);
          const at = Math.max(s.cues[k], s.start + 0.35) - 0.05;
          from(e, { x: 0, y: 0, rotation: 0, rotationX: 0, scale: 1, transformPerspective: 1400, ...ins[k] }, { x: 0, y: 0, scale: 1, rotation: k % 2 ? 2 : -2, rotationX: 0, filter: "blur(0px)", duration: 0.55, ease: "expo.out" }, at);
          from(e, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.04 }, at);
          from(e.firstChild, { scale: 0, rotation: -120 }, { scale: 1, rotation: 0, duration: 0.45, ease: "back.out(1.9)" }, at + 0.2);
          if (k < n - 1) {
            const leave = Math.max(s.cues[k + 1], s.start + 0.35) - 0.2;
            tl.to(e, { ...outs[k], duration: 0.3, ease: "power3.in" }, leave);
          }
          const [x, y, rot] = spots[k];
          tl.to(e, { x: x - 540, y: y - 790, scale: n === 2 ? 0.6 : 0.56, rotation: rot, opacity: 1, duration: 0.45, ease: "power3.out" }, gather);
          if (s.cierre === "candado" || s.cierre === "check") {
            const st = add(cam, "stamp", icon(s.cierre, 54, 2.6), px({ left: x + 96, top: y - 150 }));
            from(st, { scale: 2.6, rotation: 30 }, { scale: 1, rotation: 0, duration: 0.2, ease: "power4.out" }, gather + 0.35 + k * 0.1);
            from(st, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.03 }, gather + 0.35 + k * 0.1);
          }
        });
        return s.cierre ? [spots[n - 1][0] + 148, spots[n - 1][1] - 98] : spots[n - 1].slice(0, 2);
      },

      pasos(cam, s) {
        head(cam, s.titulo, s);
        const box = add(cam, "abs", "", px({ left: 0, top: 480, width: 1080, height: 620 }));
        box.style.overflow = "hidden";
        box.style.maskImage = "linear-gradient(transparent, #000 6%, #000 94%, transparent)";
        const world = add(box, "abs", "", px({ left: 0, top: 0, width: 1080 }));
        const step = 470;
        const n = s.pasos.length;
        const line = add(world, "abs", `<svg width="12" height="${step * n}" viewBox="0 0 12 ${step * n}"><path d="M6 0V${step * (n - 1)}" stroke="var(--track)" stroke-width="10"/><path class="go" d="M6 0V${step * (n - 1) || 1}" stroke="#1e90ff" stroke-width="10" pathLength="1000" stroke-dasharray="1000" stroke-dashoffset="1000"/></svg>`, px({ left: 174, top: 310 }));
        s.pasos.forEach((p, k) => {
          const at = Math.max(s.cues[k], s.start + 0.4);
          const dot = add(world, "tile t", String(k + 1), px({ position: "absolute", left: 120, top: k * step + 250, width: 120, height: 120, fontSize: 64, borderRadius: 60 }));
          const c = add(world, "card", "", px({ left: 280, top: k * step + 120, width: 680, height: 380, padding: 44, borderRadius: 40 }));
          c.style.display = "flex";
          c.style.alignItems = "center";
          const t = add(c, "", `<div class="t">${rich(p.titulo)}</div>${p.texto ? `<div class="p" style="font-size:.62em;margin-top:16px">${rich(p.texto)}</div>` : ""}`);
          fit(t, 66, 590, 290);
          from(c, { x: 820, rotation: 6 }, { x: 0, rotation: 0, duration: 0.6, ease: "expo.out" }, at);
          from(dot, { scale: 0, backgroundColor: "#1e90ff", color: "#ffffff" }, { scale: 1, backgroundColor: "#1e90ff", color: "#ffffff", duration: 0.4, ease: "back.out(2)" }, at + 0.05);
          if (k) {
            // La cámara baja al paso siguiente siguiendo la línea.
            tl.to(world, { y: -k * step, duration: 0.6, ease: "power2.inOut" }, at - 0.25);
            tl.to(line.querySelector(".go"), { strokeDashoffset: 1000 - (1000 * k) / (n - 1), duration: 0.6, ease: "power2.inOut" }, at - 0.25);
          }
        });
        return [620, 790];
      },

      comparacion(cam, s) {
        head(cam, s.titulo, s);
        const make = (cls, title, items, ok, cues) => {
          const e = add(cam, "card panel " + cls, `<div class="t ph">${rich(title)}</div>`);
          fit(e.firstChild, 54, 740, 64);
          const h = (590 - 88 - 64 - 26 * items.length) / items.length;
          items.forEach((it, k) => {
            const r = add(e, "it", `${mark(ok, Math.min(64, h))}<span></span>`, px({ height: h }));
            const t = r.lastChild;
            t.innerHTML = rich(it);
            fit(t, 54, 660, h);
            from(r, { x: ok ? 120 : -120, opacity: 0 }, { x: 0, opacity: 1, duration: 0.4, ease: "power4.out" }, cues[k]);
            from(r.firstChild, { scale: 0 }, { scale: 1, duration: 0.35, ease: "back.out(2.2)" }, cues[k] + 0.12);
          });
          return e;
        };
        const a = s.antes.length;
        const before = make("", s.titulo_antes || "Antes", s.antes, false, s.cues.slice(0, a).map((t) => Math.max(t, s.start + 0.5)));
        from(before, { y: 700, rotation: -5 }, { y: 0, rotation: 0, duration: 0.6, ease: "expo.out" }, s.start + 0.2);
        const turn = Math.max(s.cues[a] - 0.45, s.start + 1);
        const after = make("after", s.titulo_despues || "Después", s.despues, true, s.cues.slice(a).map((t) => Math.max(t, turn + 0.45)));
        // Cortinilla: el «después» se descubre arrastrando la línea.
        const handle = add(cam, "handle", "", px({ left: 0 }));
        from(after, { clipPath: "inset(0% 0% 0% 100%)" }, { clipPath: "inset(0% 0% 0% 0%)", duration: 0.7, ease: "power2.inOut" }, turn);
        from(handle, { x: 960 }, { x: 120, duration: 0.7, ease: "power2.inOut" }, turn);
        from(handle, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.05 }, turn);
        tl.to(handle, { autoAlpha: 0, duration: 0.15 }, turn + 0.7);
        tl.set(before, { autoAlpha: 0 }, turn + 0.72);
        return [540, 790];
      },

      web(cam, s) {
        head(cam, s.titulo, s, { h: 150 });
        const b = add(cam, "card browser", `<div class="urlbar"><i></i><i></i><i></i><span>${esc(s.url)}</span></div><div class="view"><img src="${esc(s.captura)}" alt=""></div>`);
        const img = b.querySelector("img");
        const W = 856;
        const H = W * s.alto;
        const [fx, fy] = [s.foco[0] * W, s.foco[1] * H];
        const scroll = Math.max(522 - H, Math.min(0, 261 - fy));
        from(b, { y: 900, rotationX: 45, rotationZ: -5, transformPerspective: 1600 }, { y: 0, rotationX: 0, rotationZ: 0, duration: 0.8, ease: "expo.out" }, s.start + 0.15);
        const at = Math.max(s.start + 1.6, Math.min(s.cues[0], s.end - 1.4));
        // Baja por la página real y se acerca a lo que nombra la voz.
        tl.to(img, { y: scroll, duration: at - s.start - 0.9, ease: "power2.inOut" }, s.start + 0.85);
        const z = 1.22;
        const zx = Math.min(0, Math.max(W - W * z, W / 2 - fx * z));
        tl.to(img, { scale: z, x: zx, y: Math.min(0, Math.max(522 - H * z, 261 - fy * z)), duration: 0.5, ease: "power2.inOut" }, at);
        const cur = add(b, "abs", `<svg width="86" height="86" viewBox="0 0 24 24" fill="#fff" stroke="#0a0a0c" stroke-width="1.5" stroke-linejoin="round"><path d="M5 2l14 11-6.4.8L16 21l-3 1.3-3.2-7L5 19z"/></svg>`, px({ left: Math.min(740, fx * z + zx), top: 350 }));
        cur.style.zIndex = 3;
        from(cur, { x: 500, y: 400 }, { x: 0, y: 0, duration: 0.6, ease: "power3.out" }, at + 0.15);
        tl.to(cur, { scale: 0.78, transformOrigin: "20% 10%", duration: 0.08, yoyo: true, repeat: 1 }, at + 0.85);
        return [540, 780];
      },

      movil(cam, s) {
        head(cam, s.titulo, s, { h: 130, size: 78, center: true });
        const stage = add(cam, "stage3d", `<div class="phone"><div class="screen"><div class="app"><span class="tile">${icon("ia", 34)}</span><b>${esc(R.brand.name)}</b></div>${s.puntos.map((p, k) => `<div class="it">${mark(true, 58)}<span><span class="lb">${rich(p.titulo)}</span><i class="sk" style="width:${[88, 64, 78, 56][k]}%"></i></span></div>`).join("")}<div class="scan"></div></div></div>`);
        const phone = stage.firstChild;
        const last = s.cues.at(-1);
        stage.querySelectorAll(".it").forEach((r, k) => {
          const at = Math.max(s.cues[k], s.start + 0.8);
          fit(r.querySelector(".lb"), 38, 320, 92, 26);
          from(r.querySelector(".sk"), { scaleX: 0, transformOrigin: "0 50%" }, { scaleX: 1, duration: 0.5, ease: "power3.out" }, at + 0.2);
          from(r, { opacity: 0.12 }, { opacity: 1, duration: 0.3, ease: "power4.out" }, at);
          from(r.firstChild, { scale: 0 }, { scale: 1, duration: 0.35, ease: "back.out(2.2)" }, at + 0.12);
        });
        from(phone, { y: 1200, rotationY: -60, rotationX: 22 }, { y: 0, rotationY: -18, rotationX: 6, duration: 0.85, ease: "expo.out" }, s.start + 0.15);
        tl.to(phone, { rotationY: 16, rotationX: 2, duration: 0.9, ease: "power2.inOut" }, Math.max(s.start + 1.1, (s.cues[0] + last) / 2));
        const scan = stage.querySelector(".scan");
        from(scan, { y: -140 }, { y: 640, duration: 0.9, ease: "sine.inOut" }, s.start + 0.8);
        if (s.insignia) {
          const e = add(cam, "badge", rich(s.insignia), px({ left: 60, top: 560 }));
          fit(e, 50, 250, 110);
          while (e.offsetWidth > 262) e.style.fontSize = parseFloat(e.style.fontSize) - 1 + "px";
          const at = Math.min(s.end - 0.7, last + 0.5);
          from(e, { scale: 0, rotation: -45 }, { scale: 1, rotation: -8, duration: 0.45, ease: "back.out(1.8)" }, at);
        }
        return [540, 780];
      },

      frase(cam, s) {
        const e = add(cam, "head", rich(s.titulo), px({ top: 300 }));
        fit(e, 128, 840, 740, 50);
        e.style.top = 300 + (760 - e.offsetHeight) / 2 + "px";
        const words = [];
        const wrap = (node) => {
          for (const n of [...node.childNodes]) {
            if (n.nodeType === 1) wrap(n);
            else {
              const f = document.createDocumentFragment();
              for (const part of n.textContent.split(/(\s+)/)) {
                if (!part.trim()) f.append(part);
                else {
                  const w = document.createElement("span");
                  w.className = "w";
                  w.textContent = part;
                  words.push(w);
                  f.append(w);
                }
              }
              n.replaceWith(f);
            }
          }
        };
        wrap(e);
        // Cada palabra entra cuando la voz la dice; la destacada llega más grande.
        words.forEach((w, k) => {
          const key = w.closest(".acc");
          const at = Math.max(s.start + 0.25, s.cues[k] ?? s.start + 0.3 + k * 0.15);
          from(w, { opacity: 0, scale: key ? 2.4 : 1.25, filter: "blur(12px)" }, { opacity: 1, scale: 1, filter: "blur(0px)", duration: key ? 0.4 : 0.25, ease: "expo.out" }, at);
        });
        source(cam, s);
        return [540, 680];
      },

      cronologia(cam, s) {
        head(cam, s.titulo, s);
        const n = s.hitos.length;
        const step = 780;
        const world = add(cam, "abs", "", px({ left: 0, top: 0, width: step * n + 400, height: 1100 }));
        const line = add(world, "abs", `<svg width="${step * n + 400}" height="12"><path d="M0 6H${step * n + 400}" stroke="var(--track)" stroke-width="10"/><path class="go" d="M0 6H${540 + step * (n - 1)}" stroke="#1e90ff" stroke-width="10" pathLength="1000" stroke-dasharray="1000" stroke-dashoffset="1000"/></svg>`, px({ left: 0, top: 560 }));
        const go = line.querySelector(".go");
        const full = 540 + step * (n - 1);
        let prev = null;
        s.hitos.forEach((m, k) => {
          const x = 540 + k * step;
          const at = Math.max(s.cues[k], s.start + 0.45);
          const dot = add(world, "ok", icon("calendario", 46), px({ position: "absolute", left: x - 44, top: 522, width: 88, height: 88 }));
          const c = add(world, "card", "", px({ left: x - 330, top: 660, width: 660, height: 400, padding: 44 }));
          c.style.display = "flex";
          c.style.alignItems = "center";
          const t = add(c, "", `<div class="t" style="color:#0a5bd6">${rich(m.titulo)}</div>${m.texto ? `<div class="p" style="font-size:.58em;margin-top:18px;color:#0a0a0c;font-weight:600">${rich(m.texto)}</div>` : ""}`);
          fit(t, 80, 568, 310);
          // La tarjeta anterior se desvanece: si no, asoma por el borde con el texto cortado.
          if (prev) tl.to(prev, { autoAlpha: 0, duration: 0.3, ease: "power2.in" }, at - 0.2);
          prev = c;
          tl.to(world, { x: -k * step, duration: 0.6, ease: "power2.inOut" }, at - 0.3);
          tl.to(go, { strokeDashoffset: 1000 - (1000 * x) / full, duration: 0.6, ease: "power2.inOut" }, at - 0.3);
          from(dot, { scale: 0, rotation: -120 }, { scale: 1, rotation: 0, duration: 0.45, ease: "back.out(2)" }, at + 0.05);
          from(c, { y: 500, rotation: k % 2 ? 6 : -6, opacity: 0 }, { y: 0, rotation: 0, opacity: 1, duration: 0.55, ease: "expo.out" }, at);
        });
        return [540, 566];
      },

      cta(cam, s) {
        let y = head(cam, s.titulo, s, { size: 100, h: 230, center: true });
        if (s.texto) {
          const t = add(cam, "sub", rich(s.texto), px({ top: y + 18 }));
          t.style.textAlign = "center";
          fit(t, 40, 840, 106);
          from(t, { opacity: 0, filter: "blur(8px)" }, { opacity: 1, filter: "blur(0px)", duration: 0.4 }, s.start + 0.8);
          y += 18 + t.offsetHeight;
        }
        const n = Math.min(430, (940 - y - 16) / 1.16);
        const o = object(cam, s.objeto, 540, y + 16 + (940 - y - 16) / 2, n);
        from(o, { y: 900, rotationY: 180, scale: 0.5, transformPerspective: 1200 }, { y: 0, rotationY: 0, scale: 1, duration: 0.9, ease: "expo.out" }, s.start + 0.3);
        const b = add(cam, "btn", "", px({ top: 972 }));
        const label = add(b, "", esc(plain(s.boton)));
        label.style.whiteSpace = "nowrap";
        fit(label, 50, 600, 80);
        const at = Math.min(s.click - 0.75, Math.max(s.start + 0.9, s.cues[0]));
        from(b, { scaleX: 0.14, opacity: 0 }, { scaleX: 1, opacity: 1, duration: 0.45, ease: "expo.out" }, at);
        from(label, { opacity: 0 }, { opacity: 1, duration: 0.2 }, at + 0.25);
        const hand = add(cam, "abs", `<svg width="96" height="96" viewBox="0 0 24 24" fill="#fff" stroke="#0a0a0c" stroke-width="1.5" stroke-linejoin="round"><path d="M5 2l14 11-6.4.8L16 21l-3 1.3-3.2-7L5 19z"/></svg>`, px({ left: 850, top: 1036 }));
        from(hand, { x: 400, y: 500 }, { x: 0, y: 0, duration: 0.6, ease: "power3.out" }, s.click - 0.65);
        tl.to(hand, { scale: 0.78, transformOrigin: "20% 10%", duration: 0.08, yoyo: true, repeat: 1 }, s.click);
        tl.to(b, { scale: 0.94, duration: 0.08, yoyo: true, repeat: 1 }, s.click);
        tl.to(o, { rotation: 8, scale: 1.12, duration: 0.35, ease: "back.out(2.2)" }, s.click + 0.08);
        const sign = add(cam, "sign", `<div class="a">${esc(R.brand.name)}<span class="acc">.</span></div><div class="h">${esc(R.brand.handle)}</div>`);
        from(sign, { y: 80, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.5, ease: "expo.out" }, s.sign);
        return [540, 1026];
      },
    };

    // ── Escenas y transiciones ──
    const els = R.scenes.map((s, i) => {
      s.i = i;
      const el = document.getElementById("s" + i);
      const bg = el.querySelector(".bg");
      if (!s.clip) {
        bg.insertAdjacentHTML("beforeend", `<div class="glow"></div><div class="grid"></div><svg class="orbits" style="top:${i % 2 ? 120 : 720}px" width="1400" height="1400" viewBox="-700 -700 1400 1400" fill="none" stroke="var(--orb)" stroke-width="3"><ellipse rx="640" ry="300" opacity=".38" transform="rotate(-24)"/><ellipse rx="500" ry="230" opacity=".26" transform="rotate(32)"/><circle cx="585" cy="-260" r="16" fill="var(--orb)" stroke="none"/></svg>`);
        from(bg.querySelector(".orbits"), { rotation: -12, transformOrigin: "50% 50%" }, { rotation: 24, duration: s.end - s.start + 0.6, ease: "none" }, s.start);
      }
      el.style.zIndex = String(i + 1);
      const cam = el.querySelector(".cam");
      return { el, cam, focus: SCENES[s.tipo](cam, s) };
    });
    els[0].el.style.visibility = "visible";

    const panels = [...document.querySelectorAll("#curtain i")];
    ["#0a5bd6", "#1e90ff", "#0a0a0c", "#1e90ff", "#0a5bd6"].forEach((c, k) => (panels[k].style.background = c));
    const D = R.transition;
    for (let i = 1; i < els.length; i++) {
      const s = R.scenes[i];
      const at = s.start;
      const a = els[i - 1];
      const b = els[i];
      const [x, y] = a.focus;
      tl.set(b.el, { autoAlpha: 1 }, s.trans === "cortina" ? at + D * 0.55 : at);
      const o = { immediateRender: false };
      if (s.trans === "iris") {
        tl.fromTo(b.el, { clipPath: `circle(0px at ${x}px ${y}px)` }, { clipPath: `circle(2100px at ${x}px ${y}px)`, duration: D, ease: "power2.in", ...o }, at);
      } else if (s.trans === "zoom") {
        tl.to(a.el, { scale: 5, transformOrigin: `${x}px ${y}px`, filter: "blur(10px)", duration: D, ease: "power3.in" }, at);
        tl.fromTo(b.el, { opacity: 0, scale: 1.3 }, { opacity: 1, scale: 1, duration: D * 0.55, ease: "power3.out", ...o }, at + D * 0.45);
        tl.set(b.el, { opacity: 0 }, at);
      } else if (s.trans === "barrido") {
        tl.to(a.el, { x: -1080, duration: D * 0.8, ease: "power3.inOut" }, at).to(a.cam, { filter: "blur(16px)", duration: D * 0.4, ease: "power2.in" }, at);
        tl.fromTo(b.el, { x: 1080 }, { x: 0, duration: D * 0.8, ease: "power3.inOut", ...o }, at).fromTo(b.cam, { filter: "blur(16px)" }, { filter: "blur(0px)", duration: D * 0.4, ease: "power2.out", ...o }, at + D * 0.4);
      } else if (s.trans === "empuje") {
        tl.to(a.el, { y: -1920, duration: D, ease: "power3.inOut" }, at);
        tl.fromTo(b.el, { y: 1920 }, { y: 0, duration: D, ease: "power3.inOut", ...o }, at);
      } else {
        tl.set(panels, { visibility: "visible", yPercent: 101 }, at);
        tl.fromTo(panels, { yPercent: 101 }, { yPercent: 0, duration: D * 0.4, stagger: 0.025, ease: "power3.in", ...o }, at);
        tl.to(panels, { yPercent: -101, duration: D * 0.5, stagger: 0.025, ease: "power3.out" }, at + D * 0.62);
        tl.set(panels, { visibility: "hidden" }, at + D * 1.4);
      }
      tl.set(a.el, { autoAlpha: 0 }, at + D + 0.02);
    }

    // ── Subtítulos: la palabra que suena, en azul ──
    R.caps.forEach((words, g) => {
      const e = add(document.getElementById("caps"), "cap", `<span>${words.map((w) => `<i>${esc(w.text)}</i>`).join(" ")}</span>`);
      fit(e.firstChild, 52, 900, 110, 34);
      let size = parseFloat(e.firstChild.style.fontSize);
      while (e.firstChild.offsetWidth > 900 && size > 30) e.firstChild.style.fontSize = --size + "px";
      const on = words[0].start;
      tl.set(e, { autoAlpha: 1 }, on);
      tl.fromTo(e, { scale: 0.88 }, { scale: 1, duration: 0.14, ease: "power3.out", immediateRender: false }, on);
      tl.set(e, { autoAlpha: 0 }, words.at(-1).end);
      [...e.querySelectorAll("i")].forEach((w, k) => {
        tl.set(w, { color: "#5cb3ff" }, words[k].start);
        if (k < words.length - 1) tl.set(w, { color: "#ffffff" }, Math.max(words[k].start + 0.02, words[k + 1].start));
      });
    });

    tl.set({}, {}, R.total);
    window.__timelines = window.__timelines || {};
    window.__timelines.main = tl;
    tl.seek(0);
  }

  // Se espera a la tipografía para medir los textos; la línea de tiempo se registra al final.
  Promise.all(["400", "600", "800"].map((w) => document.fonts.load(`${w} 40px Inter`, "Añ1"))).then(build);
})();
