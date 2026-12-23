/**
 * Motion effects, loaded only when motion is on (see sound-motion.js).
 *
 *   calm:  sections rise into view, a reading-progress line on articles.
 *   vivid: all of calm, plus a molecular field behind the home hero that
 *          follows the pointer and answers the ambient music, reaction
 *          bursts where you click, and page titles that resolve out of
 *          element symbols.
 *
 * Colours come from the theme tokens and are flat. Every loop stops when its
 * canvas is off screen or the tab is hidden, and stop() undoes everything.
 */

const cleanups = [];
const on = (target, type, fn, opts) => {
  target.addEventListener(type, fn, opts);
  cleanups.push(() => target.removeEventListener(type, fn, opts));
};
const css = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
const palette = () => ({
  ink: css("--ink", "#1b2420"),
  graphite: css("--graphite", "#55615b"),
  rule: css("--rule-strong", "#b9c2bc"),
  n: css("--nitrogen", "#1f7a5c"),
  o: css("--oxygen", "#c4472b"),
  s: css("--sulfur", "#c9a227"),
});

// ---------------------------------------------------------------------------
// Reveal on scroll
// ---------------------------------------------------------------------------
const REVEAL =
  ".h-sec-head, .pubs > li, .h-two > section, .proj-groups > section, .tool-groups > section, .posts > li, .post-list > li, .rank, .m3d-window, " +
  ".entry, li.tool, .hub-group > .hub-group-title, .panel, .post, [data-reveal]";
function reveal() {
  const els = [...document.querySelectorAll(REVEAL)].filter((el) => !el.closest("#site-nav, #sn-sheet, dialog"));
  if (!els.length || !("IntersectionObserver" in window)) return;
  const root = document.documentElement;
  root.classList.add("fx-reveal-ready");
  let batch = 0;
  let batchTimer = 0;
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        // Items that arrive together come in one after another.
        e.target.style.setProperty("--fx-delay", `${Math.min(batch, 8) * 55}ms`);
        e.target.classList.add("fx-in");
        batch++;
      }
      clearTimeout(batchTimer);
      batchTimer = setTimeout(() => (batch = 0), 120);
    },
    { rootMargin: "0px 0px -8% 0px", threshold: 0.06 },
  );
  for (const el of els) {
    // Hidden now means a script will show it as a result: that must not wait for a scroll.
    if (!el.getClientRects().length) continue;
    // Very tall blocks would sit invisible for too long; leave them alone.
    if (el.getBoundingClientRect().height > innerHeight * 1.6) continue;
    el.classList.add("fx-reveal");
    io.observe(el);
  }
  cleanups.push(() => {
    io.disconnect();
    root.classList.remove("fx-reveal-ready");
    els.forEach((el) => el.classList.remove("fx-reveal", "fx-in"));
  });
}

// ---------------------------------------------------------------------------
// Reading progress on articles
// ---------------------------------------------------------------------------
function progress() {
  if (!document.body.classList.contains("article-page")) return;
  const bar = document.createElement("div");
  bar.className = "fx-progress";
  bar.setAttribute("aria-hidden", "true");
  document.body.append(bar);
  let ticking = false;
  const update = () => {
    ticking = false;
    const max = document.documentElement.scrollHeight - innerHeight;
    bar.style.transform = `scaleX(${max > 0 ? Math.min(1, scrollY / max) : 0})`;
  };
  on(
    window,
    "scroll",
    () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(update);
      }
    },
    { passive: true },
  );
  update();
  cleanups.push(() => bar.remove());
}

// ---------------------------------------------------------------------------
// Title decode: letters settle out of element symbols, left to right
// ---------------------------------------------------------------------------
const SYMBOLS = "HHeLiBeBCNOFNeNaMgAlSiPSClArKCaFeCuZnBrAgSnIAuHgPbU".match(/[A-Z][a-z]?/g);
function decode() {
  try {
    const arrived = sessionStorage.getItem("sbs.arrive");
    sessionStorage.removeItem("sbs.arrive");
    if (arrived) return; // the heading has just moved here from the last page
  } catch (_) {}
  const h1 = document.querySelector("main h1, h1");
  if (!h1 || h1.children.length || !h1.textContent.trim() || h1.textContent.length > 80) return;
  const final = h1.textContent;
  const chars = [...final];
  h1.setAttribute("aria-label", final);
  const start = performance.now();
  const dur = 650 + chars.length * 18;
  let raf = 0;
  const frame = (t) => {
    const p = Math.min(1, (t - start) / dur);
    const settled = Math.floor(p * chars.length);
    let out = "";
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i];
      if (i < settled || c === " ") out += c;
      else out += SYMBOLS[(i * 7 + Math.floor(t / 70)) % SYMBOLS.length][0];
    }
    h1.textContent = out;
    if (p < 1) raf = requestAnimationFrame(frame);
    else {
      h1.textContent = final;
      h1.removeAttribute("aria-label");
    }
  };
  raf = requestAnimationFrame(frame);
  cleanups.push(() => {
    cancelAnimationFrame(raf);
    h1.textContent = final;
    h1.removeAttribute("aria-label");
  });
}

// ---------------------------------------------------------------------------
// Molecular field behind the home hero
// ---------------------------------------------------------------------------
function field(host) {
  const canvas = document.createElement("canvas");
  canvas.className = "fx-field";
  canvas.setAttribute("aria-hidden", "true");
  host.classList.add("fx-field-host");
  host.prepend(canvas);
  const g = canvas.getContext("2d");
  let col = palette();
  let W = 0;
  let H = 0;
  let dpr = 1;
  let atoms = [];
  const rings = [];
  const pointer = { x: -1e4, y: -1e4, on: false };
  let visible = true;
  let raf = 0;
  let last = performance.now();
  let energy = () => 0;
  import("./ambience.js").then((m) => (energy = m.energy)).catch(() => {});

  const KINDS = ["c", "c", "c", "c", "n", "n", "o", "s"];
  const colourOf = (k) => (k === "n" ? col.n : k === "o" ? col.o : k === "s" ? col.s : col.graphite);
  function resize() {
    const r = host.getBoundingClientRect();
    dpr = Math.min(2, devicePixelRatio || 1);
    W = r.width;
    H = r.height;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    const want = Math.min(110, Math.round((W * H) / 12000));
    while (atoms.length < want) {
      const k = KINDS[Math.floor(Math.random() * KINDS.length)];
      atoms.push({ x: Math.random() * W, y: Math.random() * H, vx: (Math.random() - 0.5) * 18, vy: (Math.random() - 0.5) * 18, r: k === "c" ? 2.2 : 2.8, k, pulse: 0 });
    }
    atoms.length = want;
  }
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  resize();

  function burst(x, y, strength = 1) {
    rings.push({ x, y, r: 4, life: 1, colour: [col.n, col.o, col.s][Math.floor(Math.random() * 3)] });
    for (const a of atoms) {
      const dx = a.x - x;
      const dy = a.y - y;
      const d = Math.hypot(dx, dy) || 1;
      if (d < 220) {
        const f = (1 - d / 220) * 260 * strength;
        a.vx += (dx / d) * f;
        a.vy += (dy / d) * f;
        a.pulse = 1;
      }
    }
  }

  function step(t) {
    raf = 0;
    if (!visible || document.hidden) return;
    const dt = Math.min(0.05, (t - last) / 1000);
    last = t;
    const e = energy();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    // bonds
    const link = 96 + e * 60;
    g.lineWidth = 1;
    for (let i = 0; i < atoms.length; i++) {
      const a = atoms[i];
      for (let j = i + 1; j < atoms.length; j++) {
        const b = atoms[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > link * link) continue;
        g.globalAlpha = (1 - Math.sqrt(d2) / link) * 0.45;
        g.strokeStyle = col.rule;
        g.beginPath();
        g.moveTo(a.x, a.y);
        g.lineTo(b.x, b.y);
        g.stroke();
      }
      if (pointer.on) {
        const dx = a.x - pointer.x;
        const dy = a.y - pointer.y;
        const d = Math.hypot(dx, dy);
        if (d < 150) {
          g.globalAlpha = (1 - d / 150) * 0.8;
          g.strokeStyle = col.n;
          g.beginPath();
          g.moveTo(a.x, a.y);
          g.lineTo(pointer.x, pointer.y);
          g.stroke();
          // a gentle pull toward the pointer
          a.vx -= (dx / (d || 1)) * 22 * dt;
          a.vy -= (dy / (d || 1)) * 22 * dt;
        }
      }
    }
    // atoms
    for (const a of atoms) {
      a.x += a.vx * dt;
      a.y += a.vy * dt;
      a.vx *= 1 - 1.2 * dt;
      a.vy *= 1 - 1.2 * dt;
      // keep a slow drift going
      if (Math.abs(a.vx) + Math.abs(a.vy) < 8) {
        a.vx += (Math.random() - 0.5) * 30 * dt;
        a.vy += (Math.random() - 0.5) * 30 * dt;
      }
      if (a.x < -10) a.x = W + 10;
      if (a.x > W + 10) a.x = -10;
      if (a.y < -10) a.y = H + 10;
      if (a.y > H + 10) a.y = -10;
      a.pulse = Math.max(0, a.pulse - dt * 1.4);
      g.globalAlpha = 0.55 + a.pulse * 0.45;
      g.fillStyle = colourOf(a.k);
      g.beginPath();
      g.arc(a.x, a.y, a.r * (1 + a.pulse * 1.6 + e * 0.8), 0, Math.PI * 2);
      g.fill();
    }
    // rings
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i];
      r.r += 260 * dt;
      r.life -= dt * 1.3;
      if (r.life <= 0) {
        rings.splice(i, 1);
        continue;
      }
      g.globalAlpha = r.life * 0.6;
      g.strokeStyle = r.colour;
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      g.stroke();
    }
    g.globalAlpha = 1;
    raf = requestAnimationFrame(step);
  }
  const wake = () => {
    if (!raf && visible && !document.hidden) {
      last = performance.now();
      raf = requestAnimationFrame(step);
    }
  };
  const io = new IntersectionObserver(([en]) => {
    visible = en.isIntersecting;
    wake();
  });
  io.observe(host);

  const local = (e) => {
    const r = host.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  on(host, "pointermove", (e) => {
    Object.assign(pointer, local(e), { on: true });
  });
  on(host, "pointerleave", () => (pointer.on = false));
  on(host, "pointerdown", (e) => {
    if (e.target.closest("a, button, input, textarea, select, [contenteditable], .term")) return;
    const p = local(e);
    burst(p.x, p.y, 1);
  });
  on(document, "visibilitychange", wake);
  on(document, "themechange", () => (col = palette()));
  // The ambient music lights up atoms as notes ring.
  on(document, "ambience:note", (e) => {
    const n = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) atoms[Math.floor(Math.random() * atoms.length)].pulse = 1;
    if ((e.detail?.freq || 0) > 500) {
      const a = atoms[Math.floor(Math.random() * atoms.length)];
      rings.push({ x: a.x, y: a.y, r: 2, life: 0.7, colour: col.n });
    }
    wake();
  });
  wake();
  cleanups.push(() => {
    cancelAnimationFrame(raf);
    io.disconnect();
    ro.disconnect();
    canvas.remove();
    host.classList.remove("fx-field-host");
  });
}

// ---------------------------------------------------------------------------
// Reaction bursts where you click, anywhere outside the hero field
// ---------------------------------------------------------------------------
function bursts() {
  let canvas = null;
  let g = null;
  let parts = [];
  let raf = 0;
  let last = 0;
  let col = palette();
  on(document, "themechange", () => (col = palette()));
  function ensure() {
    if (canvas) return;
    canvas = document.createElement("canvas");
    canvas.className = "fx-burst";
    canvas.setAttribute("aria-hidden", "true");
    document.body.append(canvas);
    g = canvas.getContext("2d");
  }
  function size() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(innerWidth * dpr);
    canvas.height = Math.round(innerHeight * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function frame(t) {
    const dt = Math.min(0.05, (t - last) / 1000);
    last = t;
    g.clearRect(0, 0, innerWidth, innerHeight);
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life -= dt * (p.ring ? 2 : 1.7);
      if (p.life <= 0) {
        parts.splice(i, 1);
        continue;
      }
      g.globalAlpha = Math.max(0, p.life);
      if (p.ring) {
        p.r += 240 * dt;
        g.strokeStyle = p.c;
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        g.stroke();
      } else {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 1 - 3 * dt;
        p.vy *= 1 - 3 * dt;
        p.vy += 40 * dt;
        g.fillStyle = p.c;
        g.beginPath();
        g.arc(p.x, p.y, p.r * p.life + 0.5, 0, Math.PI * 2);
        g.fill();
      }
    }
    g.globalAlpha = 1;
    if (parts.length) raf = requestAnimationFrame(frame);
    else {
      raf = 0;
      canvas.remove();
      canvas = null;
    }
  }
  on(document, "pointerdown", (e) => {
    if (e.button !== 0 || e.pointerType === "pen") return;
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (t.closest("input, textarea, select, canvas, [contenteditable], [data-no-fx], .fx-field-host, dialog, video, audio")) return;
    ensure();
    size();
    const cols = [col.n, col.o, col.s, col.graphite];
    parts.push({ ring: true, x: e.clientX, y: e.clientY, r: 3, life: 1, c: col.n });
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + Math.random() * 0.4;
      const v = 120 + Math.random() * 160;
      parts.push({ x: e.clientX, y: e.clientY, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: 2 + Math.random() * 2.2, life: 1, c: cols[i % cols.length] });
    }
    if (!raf) {
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
  });
  cleanups.push(() => {
    cancelAnimationFrame(raf);
    canvas?.remove();
  });
}

// ---------------------------------------------------------------------------
// The navbar mark turns a little with each note of the ambient music
// ---------------------------------------------------------------------------
function markBeat() {
  const mark = document.querySelector("#site-nav .sn-mark");
  if (!mark) return;
  let turn = 0;
  on(document, "ambience:note", () => {
    turn += 60;
    mark.style.transform = `rotate(${turn}deg)`;
  });
  cleanups.push(() => (mark.style.transform = ""));
}

let running = "";
export function start(level) {
  if (running === level) return;
  stop();
  running = level;
  document.documentElement.dataset.fx = level;
  reveal();
  progress();
  if (level !== "vivid") return;
  decode();
  const hero = document.querySelector(".h-hero, [data-fx-field]");
  if (hero) field(hero);
  bursts();
  markBeat();
}

export function stop() {
  while (cleanups.length) {
    try {
      cleanups.pop()();
    } catch (_) {
      /* keep undoing the rest */
    }
  }
  running = "";
  delete document.documentElement.dataset.fx;
}
