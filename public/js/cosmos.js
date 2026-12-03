// ── Cosmos: sistema solar 3D detrás del chat (Atlas es el sol; los agentes, los planetas) ──
const Cosmos = (() => {
  let cv = null, ctx = null, raf = null, host = null, w = 0, hpx = 0, dpr = 1, last = 0, t = 0;
  let stars = [], belt = [], wind = [], shoot = null, faces = {}, mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  // Interacción: planeta bajo el ratón, cámara lenta, crecimiento suave y explosiones al hacer clic.
  let hovered = null, timeScale = 1, grow = {}, hits = [], bursts = [], full = false;
  const PLANETS = [
    { slug: "lince", r: 0.30, speed: 0.33, size: 11, phase: 0.2 },
    { slug: "musa", r: 0.40, speed: 0.26, size: 13, phase: 2.1, moon: true },
    { slug: "pluma", r: 0.50, speed: 0.21, size: 11.5, phase: 4.0 },
    { slug: "radar", r: 0.62, speed: 0.17, size: 13, phase: 1.1 },
    { slug: "brujula", r: 0.74, speed: 0.14, size: 12, phase: 3.3, moon: true },
    { slug: "cifra", r: 0.86, speed: 0.115, size: 11, phase: 5.2 },
    { slug: "lupa", r: 0.98, speed: 0.095, size: 10, phase: 0.9 },
  ];
  const dark = () => getComputedStyle(document.documentElement).colorScheme === "dark";
  const rgba = (hex, a) => {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  };

  /** Las caras de los muñecos, como imágenes para dibujarlas dentro de cada planeta. */
  function loadFaces() {
    for (const p of PLANETS) {
      if (faces[p.slug] || !MII[p.slug]) continue;
      const img = new Image();
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(miiSvg(p.slug).replace("<svg ", '<svg width="96" height="96" '));
      faces[p.slug] = img;
    }
  }
  function size() {
    const r = host.getBoundingClientRect();
    dpr = Math.min(2, window.devicePixelRatio || 1);
    w = Math.max(1, r.width); hpx = Math.max(1, r.height);
    cv.width = w * dpr; cv.height = hpx * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    stars = Array.from({ length: Math.round((w * hpx) / 3200) }, () => ({ x: Math.random() * w, y: Math.random() * hpx, z: Math.random(), t: Math.random() * 6.28 }));
    belt = Array.from({ length: 160 }, () => ({ a: Math.random() * 6.283, r: 0.55 + Math.random() * 0.05, s: 0.12 + Math.random() * 0.05, z: Math.random() }));
  }
  /** Centro del sistema: encima del título de bienvenida, o en el centro del panel si hay conversación. */
  function center() {
    const slot = host.querySelector(".hero .orbspace");
    const hr = host.getBoundingClientRect();
    if (slot) {
      const r = slot.getBoundingClientRect();
      // El radio se ajusta al hueco: las órbitas, inclinadas, ocupan en alto ~1 radio.
      if (r.height) return { x: r.left - hr.left + r.width / 2, y: r.top - hr.top + r.height / 2, R: Math.min(w * 0.42, r.height * 0.78, 440), full: true };
    }
    return { x: w * 0.5, y: hpx * 0.48, R: Math.min(w, hpx) * 0.55, full: false };
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (document.hidden || !host.offsetParent) { last = now; return; }
    // Unos 30 fotogramas por segundo bastan y gastan la mitad.
    if (last && now - last < 30) return;
    const dt = REDUCED.matches ? 0 : Math.min(50, now - (last || now));
    last = now;
    const isDark = dark();
    const c = center();
    full = c.full;
    if (!full) hovered = null;
    host.classList.toggle("cosmos-full", c.full);
    host.classList.toggle("cosmos-hover", !!hovered);
    timeScale += ((hovered ? 0.15 : 1) - timeScale) * 0.06;
    t += (dt / 1000) * timeScale;
    for (const k of ["atlas", ...PLANETS.map((p) => p.slug)]) grow[k] = (grow[k] || 0) + ((hovered === k ? 1 : 0) - (grow[k] || 0)) * 0.12;
    const nextHits = [];
    mouse.x += (mouse.tx - mouse.x) * 0.05;
    mouse.y += (mouse.ty - mouse.y) * 0.05;
    const cx = c.x + mouse.x * 18, cy = c.y + mouse.y * 12;
    const R = c.R;
    const tilt = 1.18 + Math.sin(t * 0.07) * 0.05 + mouse.y * 0.06; // inclinación del plano de las órbitas
    const spin = t * 0.02 + mouse.x * 0.12; // giro lento del sistema entero
    ctx.clearRect(0, 0, w, hpx);

    // Estrellas que titilan
    for (const st of stars) {
      st.t += dt * 0.0016;
      st.x -= (0.002 + st.z * 0.01) * dt;
      if (st.x < -2) { st.x = w + 2; st.y = Math.random() * hpx; }
      const a = (isDark ? 0.25 : 0.12) + (isDark ? 0.55 : 0.25) * st.z * (0.55 + 0.45 * Math.sin(st.t * (1 + st.z * 2)));
      ctx.fillStyle = isDark ? `rgba(220,235,255,${a})` : `rgba(10,60,140,${a})`;
      ctx.beginPath(); ctx.arc(st.x + mouse.x * st.z * 8, st.y + mouse.y * st.z * 6, 0.3 + st.z * 1.2, 0, 6.283); ctx.fill();
    }
    // Estrella fugaz de vez en cuando
    if (!shoot && Math.random() < dt / 9000) shoot = { x: w * (0.5 + Math.random() * 0.5), y: hpx * Math.random() * 0.4, life: 0 };
    if (shoot) {
      shoot.life += dt;
      const k = shoot.life / 1000, x = shoot.x - k * 420, y = shoot.y + k * 170;
      const g = ctx.createLinearGradient(x, y, x + 110, y - 45);
      g.addColorStop(0, isDark ? `rgba(255,255,255,${0.9 * (1 - k)})` : `rgba(10,91,214,${0.6 * (1 - k)})`);
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.strokeStyle = g; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 110, y - 45); ctx.stroke();
      if (k >= 1) shoot = null;
    }

    // Punto de una órbita (radio rr, ángulo a) proyectado con perspectiva; z > 0 es delante del sol.
    const proj = (rr, a) => {
      const x3 = Math.cos(a + spin) * rr, y3 = Math.sin(a + spin) * rr;
      const y = y3 * Math.cos(tilt), z = y3 * Math.sin(tilt);
      const s = 1 + (z / R) * 0.35;
      return { x: cx + x3 * s, y: cy + y * s, z, s };
    };

    // Viento solar: partículas que salen del sol en espiral y recorren el panel
    const windRate = c.full ? 2.2 : 0.9;
    for (let i = 0; i < windRate * dt / 16; i++)
      wind.push({ a: Math.random() * 6.283, r: 20, v: 0.05 + Math.random() * 0.09, curl: (Math.random() < 0.5 ? -1 : 1) * (0.0008 + Math.random() * 0.0012), life: 0, hue: Math.random() });
    wind = wind.filter((p) => p.life < 1);
    for (const p of wind) {
      p.r += p.v * dt * (1 + p.r / 400);
      p.a += p.curl * dt;
      p.life = p.r / Math.max(w, hpx);
      const x = cx + Math.cos(p.a) * p.r * 1.35, y = cy + Math.sin(p.a) * p.r * 0.8;
      const fade = Math.sin(Math.min(1, p.life) * Math.PI);
      ctx.fillStyle = p.hue < 0.7 ? (isDark ? `rgba(110,190,255,${0.55 * fade})` : `rgba(30,120,230,${0.35 * fade})`) : isDark ? `rgba(45,212,191,${0.5 * fade})` : `rgba(15,150,140,${0.3 * fade})`;
      ctx.beginPath(); ctx.arc(x, y, 0.6 + fade * 1.6, 0, 6.283); ctx.fill();
    }

    // Órbitas (más brillantes por delante)
    const orbitLine = (rr, alpha, color, boost = 0) => {
      for (let k = 0; k < 96; k++) {
        const p1 = proj(rr, (k / 96) * 6.283), p2 = proj(rr, ((k + 1) / 96) * 6.283);
        const front = (p1.z / rr + 1) / 2;
        const al = Math.min(1, alpha * (0.25 + 0.75 * front) + boost * 0.7);
        ctx.strokeStyle = boost > 0.02 ? rgba(color, al) : isDark ? `rgba(120,190,255,${al})` : `rgba(10,91,214,${al * 0.8})`;
        ctx.lineWidth = 0.6 + front * 0.8 + boost * 1.6;
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
      }
    };
    // Planetas: posición actual
    const planets = PLANETS.map((pl) => {
      const a = pl.phase + t * pl.speed;
      return { ...pl, a, p: proj(pl.r * R, a), color: agentOf(pl.slug).color };
    });
    const labels = [];
    // Lo de detrás primero
    const drawPlanet = (pl) => {
      const { p } = pl;
      const gr = grow[pl.slug] || 0;
      const rad = pl.size * p.s * (c.full ? 1.15 : 0.9) * (1 + gr * 1.1);
      // Con un planeta señalado, los demás se apagan un poco.
      ctx.globalAlpha = hovered && hovered !== pl.slug && hovered !== "atlas" ? 0.38 : 1;
      nextHits.push({ slug: pl.slug, x: p.x, y: p.y, r: rad, z: p.z });
      // estela por la órbita
      for (let k = 1; k <= 14; k++) {
        const q = proj(pl.r * R, pl.a - k * 0.035);
        ctx.fillStyle = rgba(pl.color, (0.32 - k * 0.022) * (isDark ? 1 : 0.8));
        ctx.beginPath(); ctx.arc(q.x, q.y, Math.max(0.6, rad * (0.55 - k * 0.032)), 0, 6.283); ctx.fill();
      }
      // halo
      const g = ctx.createRadialGradient(p.x, p.y, rad * 0.4, p.x, p.y, rad * 2.6);
      g.addColorStop(0, rgba(pl.color, isDark ? 0.55 : 0.35)); g.addColorStop(1, rgba(pl.color, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, rad * 2.6, 0, 6.283); ctx.fill();
      // cuerpo con la cara del muñeco
      ctx.save();
      ctx.beginPath(); ctx.arc(p.x, p.y, rad, 0, 6.283); ctx.closePath();
      ctx.fillStyle = rgba(pl.color, 1); ctx.fill();
      ctx.clip();
      const img = faces[pl.slug];
      if (img?.complete && img.naturalWidth) ctx.drawImage(img, p.x - rad, p.y - rad, rad * 2, rad * 2);
      // sombra del lado opuesto al sol (le da volumen)
      const sh = ctx.createLinearGradient(p.x - (p.x - cx) * 0.02 - rad, p.y, p.x + rad, p.y);
      const toRight = p.x > cx;
      sh.addColorStop(toRight ? 0 : 1, "rgba(0,0,0,0)"); sh.addColorStop(toRight ? 1 : 0, "rgba(0,0,0,0.38)");
      ctx.fillStyle = sh; ctx.fillRect(p.x - rad, p.y - rad, rad * 2, rad * 2);
      ctx.restore();
      ctx.strokeStyle = rgba(pl.color, 0.9); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(p.x, p.y, rad, 0, 6.283); ctx.stroke();
      // luna
      if (pl.moon) {
        const ma = t * 1.6 + pl.phase;
        const mx = p.x + Math.cos(ma) * rad * 2.1, my = p.y + Math.sin(ma) * rad * 0.9;
        ctx.fillStyle = isDark ? "rgba(220,230,250,.85)" : "rgba(90,110,140,.7)";
        ctx.beginPath(); ctx.arc(mx, my, Math.max(1.4, rad * 0.22), 0, 6.283); ctx.fill();
      }
      ctx.globalAlpha = 1;
      // nombre cuando pasa por delante
      if (p.z > 0 && c.full && hovered !== pl.slug) labels.push({ name: agentOf(pl.slug).name, x: p.x, y: p.y + rad + 16, z: p.z, size: Math.round(11 + p.s * 2), alpha: Math.min(1, p.z / (pl.r * R) * 1.6) });
    };

    for (const pl of PLANETS) orbitLine(pl.r * R, c.full ? 0.32 : 0.18, agentOf(pl.slug).color, grow[pl.slug] || 0);
    // Cinturón de asteroides
    for (const b of belt) {
      b.a += b.s * dt / 1000 * 0.6;
      const p = proj(b.r * R + (b.z - 0.5) * 14, b.a);
      ctx.fillStyle = isDark ? `rgba(170,200,240,${0.25 + b.z * 0.35})` : `rgba(60,90,140,${0.18 + b.z * 0.25})`;
      ctx.fillRect(p.x, p.y, 1.1 + b.z, 1.1 + b.z);
    }
    planets.filter((pl) => pl.p.z <= 0).sort((a, b) => a.p.z - b.p.z).forEach(drawPlanet);

    // Sol: Atlas
    const pulse = 1 + Math.sin(t * 1.6) * 0.06;
    const sunR = (c.full ? 30 : 24) * pulse * (1 + (grow.atlas || 0) * 0.35);
    nextHits.push({ slug: "atlas", x: cx, y: cy, r: sunR * 1.15, z: 0 });
    const halo = ctx.createRadialGradient(cx, cy, sunR * 0.3, cx, cy, sunR * 6);
    halo.addColorStop(0, isDark ? "rgba(77,163,255,.55)" : "rgba(30,144,255,.35)");
    halo.addColorStop(0.35, isDark ? "rgba(30,110,255,.18)" : "rgba(30,144,255,.10)");
    halo.addColorStop(1, "rgba(30,110,255,0)");
    ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(cx, cy, sunR * 6, 0, 6.283); ctx.fill();
    // corona de rayos que gira
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(t * 0.25);
    for (let k = 0; k < 18; k++) {
      ctx.rotate(6.283 / 18);
      const len = sunR * (1.7 + 0.35 * Math.sin(t * 2 + k));
      const gr = ctx.createLinearGradient(0, 0, len, 0);
      gr.addColorStop(0, isDark ? "rgba(127,216,255,.5)" : "rgba(30,144,255,.4)"); gr.addColorStop(1, "rgba(127,216,255,0)");
      ctx.strokeStyle = gr; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(sunR * 0.9, 0); ctx.lineTo(len, 0); ctx.stroke();
    }
    ctx.restore();
    const core = ctx.createRadialGradient(cx - sunR * 0.3, cy - sunR * 0.3, sunR * 0.1, cx, cy, sunR);
    core.addColorStop(0, "#E6F4FF"); core.addColorStop(0.35, "#4DA3FF"); core.addColorStop(1, "#0A5BD6");
    ctx.fillStyle = core; ctx.beginPath(); ctx.arc(cx, cy, sunR, 0, 6.283); ctx.fill();
    // Atlas en el centro del sol
    const atlasImg = faces.atlas;
    if (atlasImg?.complete && atlasImg.naturalWidth && c.full) {
      ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, sunR * 0.78, 0, 6.283); ctx.clip();
      ctx.globalAlpha = 0.92; ctx.drawImage(atlasImg, cx - sunR * 0.78, cy - sunR * 0.78, sunR * 1.56, sunR * 1.56);
      ctx.restore();
    }
    planets.filter((pl) => pl.p.z > 0).sort((a, b) => a.p.z - b.p.z).forEach(drawPlanet);
    hits = nextHits;
    // Nombres: primero los de delante; el que pisaría a otro no se escribe.
    const placed = [];
    for (const l of labels.sort((a, b) => b.z - a.z)) {
      ctx.font = `600 ${l.size}px Fredoka, Nunito, sans-serif`;
      const w = ctx.measureText(l.name).width + 6;
      const box = { x1: l.x - w / 2, x2: l.x + w / 2, y1: l.y - l.size, y2: l.y + 3 };
      if (placed.some((b) => box.x1 < b.x2 && box.x2 > b.x1 && box.y1 < b.y2 && box.y2 > b.y1)) continue;
      placed.push(box);
      ctx.textAlign = "center";
      ctx.fillStyle = isDark ? `rgba(230,240,255,${l.alpha})` : `rgba(11,16,32,${l.alpha * 0.85})`;
      ctx.fillText(l.name, l.x, l.y);
    }

    // Explosiones al hacer clic
    bursts = bursts.filter((b) => b.life < 1);
    for (const b of bursts) {
      b.life += dt / 900;
      b.x += b.vx * dt; b.y += b.vy * dt; b.vx *= 0.985; b.vy *= 0.985;
      ctx.fillStyle = rgba(b.color, (1 - b.life) * 0.9);
      ctx.beginPath(); ctx.arc(b.x, b.y, 1 + (1 - b.life) * 2.6, 0, 6.283); ctx.fill();
    }
    // Etiqueta del planeta señalado
    const hh = hovered && hits.find((x) => x.slug === hovered);
    if (hh) {
      const a = agentOf(hovered);
      const title = hovered === "atlas" ? "Atlas · tu mano derecha" : `${a.name} · ${a.role}`;
      const sub = hovered === "atlas" ? "Clic para escribirle" : "Clic para pedirle algo";
      ctx.font = "600 15px Fredoka, Nunito, sans-serif";
      const tw = Math.max(ctx.measureText(title).width, 120) + 28;
      let bx = hh.x + hh.r + 16, by = hh.y - 30;
      if (bx + tw > w - 8) bx = hh.x - hh.r - 16 - tw;
      ctx.fillStyle = isDark ? "rgba(10,18,34,.92)" : "rgba(255,255,255,.95)";
      ctx.strokeStyle = rgba(a.color, 0.9); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(bx, by, tw, 54, 14); ctx.fill(); ctx.stroke();
      ctx.fillStyle = isDark ? "#fff" : "#0B1020"; ctx.textAlign = "left";
      ctx.fillText(title, bx + 14, by + 23);
      ctx.font = "600 12px Nunito, sans-serif";
      ctx.fillStyle = rgba(a.color, 1);
      ctx.fillText(sub + " →", bx + 14, by + 42);
    }
  }
  function burst(x, y, color) {
    for (let i = 0; i < 46; i++) {
      const ang = Math.random() * 6.283, sp = 0.08 + Math.random() * 0.28;
      bursts.push({ x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: Math.random() * 0.2, color });
    }
  }

  function start(panel) {
    if (host === panel && raf) return;
    host = panel;
    if (!faces.atlas && MII.atlas) {
      const img = new Image();
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(miiSvg("atlas").replace("<svg ", '<svg width="120" height="120" '));
      faces.atlas = img;
    }
    loadFaces();
    cv = panel.querySelector("canvas.cosmos");
    if (!cv) { cv = document.createElement("canvas"); cv.className = "cosmos"; cv.setAttribute("aria-hidden", "true"); panel.prepend(cv); }
    ctx = cv.getContext("2d");
    size();
    new ResizeObserver(size).observe(panel);
    panel.addEventListener("pointermove", (e) => {
      const r = panel.getBoundingClientRect();
      mouse.tx = (e.clientX - r.left) / r.width - 0.5;
      mouse.ty = (e.clientY - r.top) / r.height - 0.5;
      // Qué planeta hay bajo el ratón (solo en la bienvenida y fuera de botones y textos).
      if (!full || e.target.closest("button, a, textarea, select, input, form, .panel-head, .starters, .msg, details, .bubble")) { hovered = null; return; }
      const x = e.clientX - r.left, y = e.clientY - r.top;
      let best = null;
      for (const hh of hits) {
        const d = Math.hypot(hh.x - x, hh.y - y);
        if (d < hh.r + 10 && (!best || hh.z > best.z)) best = hh;
      }
      hovered = best ? best.slug : null;
    });
    panel.addEventListener("pointerleave", () => { mouse.tx = 0; mouse.ty = 0; hovered = null; });
    panel.addEventListener("click", (e) => {
      if (!hovered || e.target.closest("button, a, textarea, select, input, form")) return;
      const hh = hits.find((x) => x.slug === hovered);
      if (hh) burst(hh.x, hh.y, agentOf(hovered).color);
      const who = hovered;
      setTimeout(() => askAgent(who), 260);
    });
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { frame(performance.now()); cancelAnimationFrame(raf); raf = null; return; }
    raf = requestAnimationFrame(frame);
  }
  return { start, hits: () => hits };
})();

/** Lleva al chat con el encargo empezado para ese agente. */
function askAgent(slug) {
  const a = agentOf(slug);
  const text = slug === "atlas" ? "" : slug === "lupa" ? "Pide a Lupa que revise " : `Pide a ${a.name} que `;
  showView("chat");
  const d = $("#draft");
  d.value = text;
  autoGrow();
  d.focus();
  d.setSelectionRange(text.length, text.length);
  toast(slug === "atlas" ? "Escríbele a Atlas" : `Escribe el encargo para ${a.name}; Atlas se lo pasa`);
}
