/**
 * thermo-calc.js: the four calculators on pages/thermodynamics.html.
 * Pure client-side maths; plots are SVG drawn at the width of their box and
 * coloured through CSS tokens, so every palette and both modes work.
 * Text and results change at once; only the plot travels to its new state.
 */
import { draw as trace, enter, moving, roll, shake, tween } from "./motion-kit.js";

// ---- constants (CODATA 2018) ----
const R_J = 8.314462618; // J mol-1 K-1
const R_BAR = 0.0831446262; // L bar mol-1 K-1
const C2 = 1.438776877; // cm K, hc/k: epsilon/kT = C2 * (epsilon in cm-1) / T
const CM1_KJ = 0.0119626566; // kJ mol-1 per cm-1

const $ = (id) => document.getElementById(id);
const MINUS = "−";

// ---- formatting ----
/** A number the user typed, or NaN when the box is empty or not a number. */
function val(el) {
  const s = el.value.trim();
  return s === "" ? NaN : Number(s);
}
/** Significant figures, with real minus signs and powers of ten for extremes. */
function fmt(x, digits = 4) {
  if (!Number.isFinite(x)) return "n/a";
  if (x === 0) return "0";
  const a = Math.abs(x);
  let out;
  if (a >= 1e6 || a < 1e-3) {
    const [m, e] = a.toExponential(digits - 1).split("e");
    out = `${m} × 10<sup>${String(Number(e)).replace("-", MINUS)}</sup>`;
  } else {
    out = a.toLocaleString("en", { maximumSignificantDigits: digits, useGrouping: a >= 1e4 });
  }
  return (x < 0 ? MINUS : "") + out;
}
const SUPERSCRIPT = { 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹", [MINUS]: "⁻" };
/** fmt() output as plain text, for textContent and aria-label: powers of ten become superscript characters. */
function plain(html) {
  return html.replace(/<sup>(.*?)<\/sup>/g, (_, e) => [...e].map((c) => SUPERSCRIPT[c] ?? c).join("")).replace(/<[^>]+>/g, "");
}
const tick = (v) => {
  const s = String(Number(v.toPrecision(6)));
  return s.replace("-", MINUS);
};

/**
 * Fill a results list. Rows stay in place between updates. With `turn` (a new
 * example or gas, not a slider) the changed characters of each value turn over.
 */
const shownRows = new WeakMap();
function rows(dl, list, turn = false) {
  const keys = list.map(([k]) => k);
  const before = shownRows.get(dl) || [];
  if (keys.join() !== before.join()) {
    dl.innerHTML = list.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("");
    shownRows.set(dl, keys);
    if (before.length) enter([...dl.children].filter((_, i) => !before.includes(keys[i])), { y: 6, duration: 260 });
    return;
  }
  list.forEach(([, v], i) => {
    const dd = dl.children[i].lastElementChild;
    if (turn && !/[<&]/.test(v)) roll(dd, v);
    else if (dd.innerHTML !== v) dd.innerHTML = v;
  });
}

// ---- SVG plotting ----
function niceStep(span, n) {
  const raw = span / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const f = raw / mag;
  return (f >= 5 ? 10 : f >= 2 ? 5 : f >= 1 ? 2 : 1) * mag;
}
function ticksOf(lo, hi, n) {
  const step = niceStep(hi - lo, n);
  const out = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

/**
 * Draw into `host`. spec: { xlim, ylim, xlabel, ylabel, label (aria),
 *   lines: [{ pts, cls }], areas: [{ x0, x1, y0, y1, cls }], polys: [{ pts, cls }],
 *   bars: [{ x, y, w, cls }],
 *   dots: [{ x, y, cls }], texts: [{ x, y, text, anchor, dy, cls }],
 *   xticks, yticks (optional explicit [{v, label}]) }
 */
function draw(host, spec) {
  const w = Math.max(260, Math.floor(host.clientWidth || 560));
  const h = Math.round(Math.max(240, Math.min(380, w * 0.6)));
  const m = { l: 58, r: 14, t: 12, b: 46 };
  const [x0, x1] = spec.xlim;
  const [y0, y1] = spec.ylim;
  const sx = (x) => m.l + ((x - x0) / (x1 - x0)) * (w - m.l - m.r);
  const sy = (y) => h - m.b - ((y - y0) / (y1 - y0)) * (h - m.t - m.b);
  const id = host.id;
  const xt = spec.xticks || ticksOf(x0, x1, Math.max(3, Math.round(w / 110))).map((v) => ({ v, label: tick(v) }));
  const yt = spec.yticks || ticksOf(y0, y1, 5).map((v) => ({ v, label: tick(v) }));
  const P = [];
  P.push(`<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${spec.label}">`);
  P.push(`<clipPath id="${id}-clip"><rect x="${m.l}" y="${m.t}" width="${w - m.l - m.r}" height="${h - m.t - m.b}"/></clipPath>`);
  for (const t of yt) P.push(`<line class="grid" x1="${m.l}" x2="${w - m.r}" y1="${sy(t.v)}" y2="${sy(t.v)}"/><text x="${m.l - 8}" y="${sy(t.v) + 4}" text-anchor="end">${t.label}</text>`);
  for (const t of xt) P.push(`<line class="grid" y1="${m.t}" y2="${h - m.b}" x1="${sx(t.v)}" x2="${sx(t.v)}"/><text x="${sx(t.v)}" y="${h - m.b + 17}" text-anchor="middle">${t.label}</text>`);
  P.push(`<line class="axis" x1="${m.l}" x2="${w - m.r}" y1="${h - m.b}" y2="${h - m.b}"/><line class="axis" x1="${m.l}" x2="${m.l}" y1="${m.t}" y2="${h - m.b}"/>`);
  P.push(`<text x="${(m.l + w - m.r) / 2}" y="${h - 6}" text-anchor="middle">${spec.xlabel}</text>`);
  P.push(`<text transform="translate(14 ${(m.t + h - m.b) / 2}) rotate(-90)" text-anchor="middle">${spec.ylabel}</text>`);
  P.push(`<g clip-path="url(#${id}-clip)">`);
  for (const a of spec.areas || []) P.push(`<rect class="${a.cls}" x="${sx(a.x0)}" y="${sy(a.y1)}" width="${sx(a.x1) - sx(a.x0)}" height="${sy(a.y0) - sy(a.y1)}"/>`);
  for (const p of spec.polys || []) P.push(`<polygon class="${p.cls}" points="${p.pts.map(([x, y]) => `${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join(" ")}"/>`);
  for (const b of spec.bars || []) {
    const top = sy(b.y);
    P.push(`<rect class="bar${b.cls ? ` ${b.cls}` : ""}" x="${sx(b.x) - b.w / 2}" y="${top}" width="${b.w}" height="${Math.max(0, sy(y0) - top)}"/>`);
  }
  for (const l of spec.lines || []) {
    let d = "";
    let pen = false;
    for (const [x, y] of l.pts) {
      if (!Number.isFinite(y)) {
        pen = false;
        continue;
      }
      d += `${pen ? "L" : "M"}${sx(x).toFixed(1)} ${sy(y).toFixed(1)}`;
      pen = true;
    }
    P.push(`<path class="${l.cls}" d="${d}"/>`);
  }
  P.push("</g>");
  for (const d of spec.dots || []) if (d.y >= y0 && d.y <= y1 && d.x >= x0 && d.x <= x1) P.push(`<circle class="${d.cls}" cx="${sx(d.x)}" cy="${sy(d.y)}" r="5"/>`);
  for (const t of spec.texts || []) P.push(`<text class="${t.cls || ""}" x="${sx(t.x)}" y="${sy(t.y) + (t.dy || 0)}" text-anchor="${t.anchor || "middle"}">${t.text}</text>`);
  P.push("</svg>");
  host.innerHTML = P.join("");
}

/** Redraw a plot when its box changes width. */
function responsive(host, redraw) {
  let last = host.clientWidth;
  if ("ResizeObserver" in window) {
    new ResizeObserver(() => {
      if (host.clientWidth !== last) {
        last = host.clientWidth;
        redraw();
      }
    }).observe(host);
  }
}

/**
 * A plot of a few numbers that travels to its new state. paint(numbers) draws
 * them. go() follows a slider directly, since that already moves in small
 * steps; any other change glides there from what is on screen.
 */
function plotter(host, paint) {
  let at = null;
  let goal = null;
  let stop = () => {};
  const show = (p) => paint((at = p));
  responsive(host, () => {
    stop();
    if (goal) show(goal);
  });
  return {
    go(to, glide = true) {
      stop();
      host.classList.remove("stale");
      const from = at;
      goal = to;
      if (!glide || !from) return show(to);
      const n = Math.max(from.length, to.length);
      stop = tween(0, 1, (k) => show(k === 1 ? to : Array.from({ length: n }, (_, i) => (from[i] || 0) + ((to[i] || 0) - (from[i] || 0)) * k)), { duration: 420 });
    },
    /** Grow from another state, for the first time the plot is seen. */
    from(p) {
      if (!goal || !moving()) return;
      stop();
      at = p;
      this.go(goal);
    },
  };
}

/** Run `fn` once, when the plot first comes into view. */
function firstSeen(host, fn) {
  if (!("IntersectionObserver" in window)) return;
  const io = new IntersectionObserver(
    ([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      fn();
    },
    { rootMargin: "0px 0px -20% 0px" },
  );
  io.observe(host);
}

/**
 * Say what is wrong and mark the inputs at fault. The last plot stays, faded,
 * so the page does not jump while a number is being retyped.
 */
function problem(summary, results, host, inputs, msg) {
  summary.innerHTML = `<span class="problem">${msg}</span>`;
  results.querySelectorAll("dd").forEach((dd) => (dd.textContent = "-"));
  host.classList.add("stale");
  inputs.forEach((el) => el.setAttribute("aria-invalid", "true"));
}
const clearInvalid = (form) => form.querySelectorAll("[aria-invalid]").forEach((el) => el.removeAttribute("aria-invalid"));
document.querySelectorAll("form.fields").forEach((f) =>
  f.addEventListener("change", (e) => {
    if (e.target.getAttribute("aria-invalid") === "true") shake(e.target);
  }),
);

// ================================================================
// 1. van der Waals
// ================================================================
const GASES = [
  // a in L2 bar mol-2, b in L mol-1 (standard tables)
  ["Carbon dioxide, CO₂", 3.658, 0.04286],
  ["Nitrogen, N₂", 1.37, 0.0387],
  ["Oxygen, O₂", 1.382, 0.03186],
  ["Methane, CH₄", 2.283, 0.04278],
  ["Argon", 1.355, 0.03201],
  ["Hydrogen, H₂", 0.2476, 0.02661],
  ["Helium", 0.0346, 0.0238],
  ["Water, H₂O", 5.537, 0.03049],
];

/**
 * Maxwell construction: the pressure at which the van der Waals liquid and gas
 * coexist, where the two areas between the isotherm and a flat line are equal.
 * Worked in reduced units (p = P/Pc, v = V/Vc, tr = T/Tc), so it needs no
 * scaling per gas. Null at and above the critical temperature.
 */
function coexistence(t, a, b) {
  const tr = t / ((8 * a) / (27 * R_BAR * b));
  if (!(tr < 0.9999)) return null;
  const p = (v) => (8 * tr) / (3 * v - 1) - 3 / (v * v);
  const solve = (f, lo, hi) => {
    // f changes sign once between lo and hi
    const up = f(lo) < 0;
    for (let i = 0; i < 90; i++) {
      const mid = Math.sqrt(lo * hi);
      if (f(mid) < 0 === up) lo = mid;
      else hi = mid;
    }
    return Math.sqrt(lo * hi);
  };
  // Turning points of the isotherm: 4 tr v^3 = (3v - 1)^2.
  const slope = (v) => 4 * tr * v ** 3 - (3 * v - 1) ** 2;
  const v1 = solve(slope, 1 / 3 + 1e-12, 1);
  const v2 = solve(slope, 1, 9 / (4 * tr));
  const ends = (ps) => [solve((v) => p(v) - ps, 1 / 3 + 1e-12, v1), solve((v) => p(v) - ps, v2, (8 * tr) / ps)];
  const excess = (ps) => {
    const [vl, vg] = ends(ps);
    return ((8 * tr) / 3) * Math.log((3 * vg - 1) / (3 * vl - 1)) + 3 / vg - 3 / vl - ps * (vg - vl);
  };
  const top = p(v2);
  const ps = solve(excess, Math.max(p(v1), top * 1e-60) * (1 + 1e-12), top * (1 - 1e-12));
  const [vl, vg] = ends(ps);
  const vc = 3 * b, pc = a / (27 * b * b);
  return [ps, vl, vg].every(Number.isFinite) && vg > vl ? { p: ps * pc, vl: vl * vc, vg: vg * vc } : null;
}

(function vdw() {
  const form = $("vdw-form");
  const gas = $("vdw-gas"), A = $("vdw-a"), B = $("vdw-b"), T = $("vdw-t"), TR = $("vdw-t-range"), V = $("vdw-v");
  const summary = $("vdw-summary"), results = $("vdw-results"), host = $("vdw-plot"), legend = $("vdw-legend");
  gas.innerHTML = GASES.map((g, i) => `<option value="${i}">${g[0]}</option>`).join("") + '<option value="custom">Custom constants</option>';
  const setGas = () => {
    const g = GASES[Number(gas.value)];
    if (g) {
      A.value = g[1];
      B.value = g[2];
    }
  };
  setGas();

  const pressure = (t, v, a, b) => (R_BAR * t) / (v - b) - a / (v * v);
  const N = 520;
  let view = null; // axes for the state being shown

  const plot = plotter(host, ([a, b, t, v]) => {
    const { xmax, ylim, label } = view;
    const xmin = b * 1.03;
    const curve = (f) =>
      Array.from({ length: N + 1 }, (_, i) => {
        const x = xmin + ((xmax - xmin) * i) / N;
        return [x, f(x)];
      });
    const tc = (8 * a) / (27 * R_BAR * b);
    const co = coexistence(t, a, b);
    const loop = co
      ? Array.from({ length: 121 }, (_, i) => {
          const x = co.vl + ((Math.min(co.vg, xmax) - co.vl) * i) / 120;
          return [x, pressure(t, x, a, b)];
        }).concat([[Math.min(co.vg, xmax), co.p], [co.vl, co.p]])
      : null;
    draw(host, {
      xlim: [0, xmax],
      ylim,
      xlabel: "Molar volume (L/mol)",
      ylabel: "Pressure (bar)",
      label,
      polys: loop ? [{ pts: loop, cls: "loop" }] : [],
      lines: [
        { pts: curve((x) => pressure(tc, x, a, b)), cls: "l3" },
        { pts: curve((x) => (R_BAR * t) / x), cls: "l2" },
        { pts: curve((x) => pressure(t, x, a, b)), cls: "l1" },
        ...(co ? [{ pts: [[co.vl, co.p], [co.vg, co.p]], cls: "tie" }] : []),
      ],
      dots: [
        { x: v, y: (R_BAR * t) / v, cls: "dot2" },
        { x: v, y: pressure(t, v, a, b), cls: "dot" },
      ],
    });
  });

  function render(glide = true, turn = false) {
    clearInvalid(form);
    const a = val(A), b = val(B), t = val(T), v = val(V);
    const bad = [[A, a >= 0], [B, b > 0], [T, t > 0], [V, Number.isFinite(v)]].filter(([, good]) => !good).map(([el]) => el);
    if (bad.length) return problem(summary, results, host, bad, "Enter positive numbers for a, b, the temperature and the molar volume.");
    if (v <= b) return problem(summary, results, host, [V], `The molar volume must be larger than b (${fmt(b, 3)} L/mol).`);

    const pId = (R_BAR * t) / v;
    const pVw = pressure(t, v, a, b);
    const tc = (8 * a) / (27 * R_BAR * b), pc = a / (27 * b * b), vc = 3 * b, tB = a / (R_BAR * b);
    const z = (pVw * v) / (R_BAR * t);
    const gap = ((pVw - pId) / pId) * 100;
    const co = coexistence(t, a, b);
    const split = co && v > co.vl && v < co.vg; // the state asked for is two phases
    summary.textContent = plain(
      split
        ? `At ${fmt(t, 4)} K and ${fmt(v, 4)} L/mol the model gas has partly condensed: liquid and gas share one pressure, ${fmt(co.p, 4)} bar, with ${fmt((100 * (co.vg - v)) / (co.vg - co.vl), 3)}% of it liquid. The curve itself gives ${fmt(pVw, 4)} bar there, which is not physical.`
        : `At ${fmt(t, 4)} K and ${fmt(v, 4)} L/mol the van der Waals pressure is ${fmt(pVw, 4)} bar, ${Math.abs(gap) < 0.05 ? "the same as" : `${fmt(Math.abs(gap), 3)}% ${gap < 0 ? "below" : "above"}`} the ideal gas value of ${fmt(pId, 4)} bar.`,
    );
    const above = `none above <i>T</i><sub>c</sub>`;
    rows(results, [
      ["Pressure, ideal gas", `${fmt(pId, 4)} bar`],
      ["Pressure, van der Waals", `${fmt(pVw, 4)} bar`],
      ["Compression factor <i>Z</i> = <i>PV</i><sub>m</sub>/<i>RT</i>", fmt(z, 4)],
      ["Condensation pressure at this temperature", co ? `${fmt(co.p, 4)} bar` : above],
      ["Molar volume of the liquid, then of the gas", co ? `${fmt(co.vl, 4)} and ${fmt(co.vg, 4)} L/mol` : above],
      ["Critical temperature <i>T</i><sub>c</sub>", `${fmt(tc, 4)} K${t < tc ? " (gas is below it)" : ""}`],
      ["Critical pressure <i>P</i><sub>c</sub>", `${fmt(pc, 4)} bar`],
      ["Critical molar volume <i>V</i><sub>c</sub>", `${fmt(vc, 4)} L/mol`],
      ["Boyle temperature <i>a</i>/(<i>Rb</i>)", `${fmt(tB, 4)} K`],
    ], turn);
    legend.hidden = false;
    legend.lastElementChild.hidden = !co;

    // The lowest point of the loop is at the inner turning point of the curve.
    const xmax = Math.max(8 * vc, v * 1.15);
    let dip = 0;
    if (t < tc) for (let i = 0; i <= N; i++) dip = Math.min(dip, pressure(t, b * 1.03 + ((xmax - b * 1.03) * i) / N, a, b));
    const high = 1.15 * Math.max(pVw, pId);
    const ymax = pc > 0 ? Math.max(2.2 * pc, Math.min(high, 12 * pc)) : 2 * high; // a = 0 has no critical point
    view = {
      xmax,
      ylim: [Math.max(dip, -0.6 * pc), ymax],
      label: plain(`Pressure against molar volume at ${fmt(t, 4)} kelvin for the van der Waals gas and the ideal gas, with the critical isotherm. The marked points are at ${fmt(v, 4)} litres per mole.${co ? ` A flat line at ${fmt(co.p, 4)} bar joins the liquid and the gas.` : ""}`),
    };
    plot.go([a, b, t, v], glide);
  }
  render(false);
  firstSeen(host, () => trace(host.querySelectorAll(".l1, .tie"), { stagger: 500, duration: 800 }));
  gas.addEventListener("change", () => {
    setGas();
    render(true, true);
  });
  [A, B].forEach((el) => el.addEventListener("input", () => {
    gas.value = "custom";
    render();
  }));
  T.addEventListener("input", () => {
    if (Number.isFinite(val(T))) TR.value = Math.min(800, Math.max(50, val(T)));
    render();
  });
  TR.addEventListener("input", () => {
    T.value = TR.value;
    render(false);
  });
  V.addEventListener("input", () => render());
})();

// ================================================================
// 2. Carnot
// ================================================================
(function carnot() {
  const form = $("carnot-form");
  const TH = $("c-th"), TC = $("c-tc"), QH = $("c-qh"), WR = $("c-wr"), THR = $("c-th-range"), TCR = $("c-tc-range");
  const summary = $("carnot-summary"), results = $("carnot-results"), host = $("carnot-plot"), legend = $("carnot-legend");
  let view = null;

  // The numbers drawn: both temperatures, the entropy the ideal cycle moves and
  // the extra entropy a real engine makes. Everything else is an area.
  const plot = plotter(host, ([th, tc, ds, made]) => {
    const s0 = 0.25 * ds;
    const s1 = s0 + ds;
    const small = (t) => `T<tspan dy="4" font-size="10">${t}</tspan>`;
    draw(host, {
      ...view,
      xlabel: "Entropy (J/K)",
      ylabel: "Temperature (K)",
      areas: [
        { x0: s0, x1: s1, y0: 0, y1: tc, cls: "area2" },
        { x0: s0, x1: s1, y0: tc, y1: th, cls: "area1" },
        ...(made > 0 ? [{ x0: s1, x1: s1 + made, y0: 0, y1: tc, cls: "area3" }] : []),
      ],
      // The cycle in the order the engine runs it: hot isotherm, expansion, cold isotherm, compression.
      lines: [{ pts: [[s0, th], [s1, th], [s1, tc], [s0, tc], [s0, th]], cls: "cycle" }],
      texts: [
        { x: s0 + ds / 2, y: (th + tc) / 2, text: "W", dy: 4, cls: "in" },
        { x: s0 + ds / 2, y: tc / 2, text: "Q<tspan dy=\"4\" font-size=\"10\">c</tspan>", dy: 4, cls: "in" },
        { x: s0 - 0.02 * ds, y: th, text: small("h"), anchor: "end", dy: 4 },
        { x: s0 - 0.02 * ds, y: tc, text: small("c"), anchor: "end", dy: 4 },
        ...(made > 0.12 * ds ? [{ x: s1 + made / 2, y: tc / 2, text: "lost", dy: 4, cls: "in" }] : []),
      ],
    });
  });

  function render(glide = true) {
    clearInvalid(form);
    const th = val(TH), tc = val(TC), qh = val(QH);
    const bad = [[TH, th > 0], [TC, tc > 0], [QH, qh > 0]].filter(([, good]) => !good).map(([el]) => el);
    if (bad.length) return problem(summary, results, host, bad, "Enter positive temperatures and a positive heat.");
    if (th <= tc) return problem(summary, results, host, [TH, TC], "The hot reservoir must be hotter than the cold one.");
    const real = WR.value.trim() === "" ? null : val(WR);
    if (real !== null && !(real >= 0)) return problem(summary, results, host, [WR], "The measured work should be zero or more, or left empty.");
    const eta = 1 - tc / th;
    const w = eta * qh, qc = qh - w;
    const ds = (qh * 1000) / th; // J/K
    const out = [
      ["Efficiency <i>&eta;</i> = 1 &minus; <i>T</i><sub>c</sub>/<i>T</i><sub>h</sub>", `${fmt(eta * 100, 4)}%`],
      ["Work <i>W</i>", `${fmt(w, 4)} kJ`],
      ["Heat rejected <i>Q</i><sub>c</sub>", `${fmt(qc, 4)} kJ`],
      ["Entropy moved &Delta;<i>S</i> = <i>Q</i><sub>h</sub>/<i>T</i><sub>h</sub>", `${fmt(ds, 4)} J/K`],
      ["Refrigerator <i>COP</i> = <i>T</i><sub>c</sub>/(<i>T</i><sub>h</sub> &minus; <i>T</i><sub>c</sub>)", fmt(tc / (th - tc), 4)],
      ["Heat pump <i>COP</i> = <i>T</i><sub>h</sub>/(<i>T</i><sub>h</sub> &minus; <i>T</i><sub>c</sub>)", fmt(th / (th - tc), 4)],
    ];
    let text = `A Carnot engine between ${fmt(th, 4)} K and ${fmt(tc, 4)} K turns ${fmt(eta * 100, 4)}% of the heat into work: ${fmt(w, 4)} kJ from ${fmt(qh, 4)} kJ.`;
    let made = 0; // entropy a real engine generates, J/K
    let impossible = "";
    if (real !== null) {
      if (real > w * (1 + 1e-9)) {
        impossible = `No engine can give ${fmt(real, 4)} kJ here: the second law allows at most ${fmt(w, 4)} kJ. Check the work, the heat and that the temperatures are in kelvin.`;
        WR.setAttribute("aria-invalid", "true");
      } else {
        made = Math.max(0, ((qh - real) * 1000) / tc - ds);
        text += ` The real engine gives ${fmt(real, 4)} kJ, which is ${fmt((100 * real) / w, 3)}% of that limit.`;
        out.push(
          ["Real engine: efficiency", `${fmt((100 * real) / qh, 4)}%`],
          ["Real engine: work lost, <i>T</i><sub>c</sub><i>S</i><sub>made</sub>", `${fmt(w - real, 4)} kJ`],
          ["Real engine: entropy made, <i>S</i><sub>made</sub>", `${fmt(made, 4)} J/K`],
        );
      }
    }
    summary.textContent = plain(text);
    if (impossible) {
      const p = document.createElement("span");
      p.className = "problem";
      p.textContent = plain(` ${impossible}`);
      summary.append(p);
    }
    rows(results, out);
    legend.hidden = false;
    legend.lastElementChild.hidden = !(made > 0);
    view = {
      xlim: [0, Math.max(1.5 * ds, 1.25 * ds + made * 1.08)],
      ylim: [0, th * 1.12],
      label: plain(`Temperature against entropy for a Carnot cycle between ${fmt(th, 4)} and ${fmt(tc, 4)} kelvin. The rectangle above the cold temperature is the work, ${fmt(w, 4)} kilojoules, and the area below it is the heat rejected, ${fmt(qc, 4)} kilojoules.${made > 0 ? ` A further ${fmt(w - real, 4)} kilojoules is work the real engine loses.` : ""}`),
    };
    plot.go([th, tc, ds, made], glide);
  }
  render(false);
  firstSeen(host, () => trace(host.querySelectorAll(".cycle"), { duration: 1000 }));
  [QH, WR].forEach((el) => el.addEventListener("input", () => render()));
  [[TH, THR], [TC, TCR]].forEach(([box, slider]) => {
    box.addEventListener("input", () => {
      if (Number.isFinite(val(box))) slider.value = val(box); // the browser clamps it to the slider's range
      render();
    });
    slider.addEventListener("input", () => {
      box.value = slider.value;
      render(false);
    });
  });
})();

// ================================================================
// 3. Gibbs energy and K
// ================================================================
(function gibbs() {
  const form = $("gibbs-form");
  const H = $("g-h"), S = $("g-s"), T = $("g-t"), TR = $("g-t-range"), preset = $("g-preset");
  const summary = $("gibbs-summary"), results = $("gibbs-results"), host = $("gibbs-plot"), legend = $("gibbs-legend");
  // kJ/mol, J/(mol K), suggested temperature
  const PRESETS = { nh3: [-92.2, -198.7, 298.15], melt: [6.01, 22.0, 263], vap: [40.65, 109.0, 363] };
  const t0 = 100, t1 = 1000;
  let view = null;

  const plot = plotter(host, ([h, s, t]) => {
    const at = (x) => h - (x * s) / 1000;
    const cross = s !== 0 ? (h * 1000) / s : NaN;
    const [lo, hi] = view.ylim;
    const inside = cross > t0 && cross < t1;
    const left = { x: t0 + 15, anchor: "start" };
    const right = { x: t1 - 15, anchor: "end" };
    draw(host, {
      ...view,
      xlim: [t0, t1],
      xlabel: "Temperature (K)",
      ylabel: "ΔG (kJ/mol)",
      // Below zero the products are favoured.
      areas: lo < 0 ? [{ x0: t0, x1: t1, y0: lo, y1: Math.min(0, hi), cls: "below" }] : [],
      lines: [
        { pts: [[t0, 0], [t1, 0]], cls: "l3" },
        { pts: [[t0, at(t0)], [t1, at(t1)]], cls: "l1" },
      ],
      dots: [
        ...(inside ? [{ x: cross, y: 0, cls: "dot2" }] : []),
        { x: t, y: at(t), cls: "dot" },
      ],
      texts: [
        // Each label sits in the corner the line does not run through.
        ...(lo < 0 ? [{ ...(s < 0 ? right : left), y: lo, text: "products favoured", dy: -10 }] : []),
        ...(hi > 0 ? [{ ...(s < 0 ? left : right), y: hi, text: "reactants favoured", dy: 18 }] : []),
      ],
    });
  });

  function render(glide = true, turn = false) {
    clearInvalid(form);
    const h = val(H), s = val(S), t = val(T);
    const bad = [[H, Number.isFinite(h)], [S, Number.isFinite(s)], [T, t > 0 && Number.isFinite(t)]].filter(([, good]) => !good).map(([el]) => el);
    if (bad.length) return problem(summary, results, host, bad, "Enter numbers for ΔH, ΔS and a positive temperature.");
    const g = h - (t * s) / 1000; // kJ/mol
    const lnK = (-g * 1000) / (R_J * t);
    const K = Math.exp(lnK);
    const tStar = s !== 0 && h / (s / 1000) > 0 ? h / (s / 1000) : null;
    const verdict = g < -0.05 ? "favours products (spontaneous as written)" : g > 0.05 ? "favours reactants (not spontaneous as written)" : "is at equilibrium";
    summary.textContent = plain(`At ${fmt(t, 5)} K, ΔG = ${fmt(g, 4)} kJ/mol, so the change ${verdict}.${tStar ? ` It turns around at ${fmt(tStar, 4)} K.` : " It does so at every temperature."}`);
    rows(results, [
      ["&Delta;<i>G</i> = &Delta;<i>H</i> &minus; <i>T</i>&Delta;<i>S</i>", `${fmt(g, 4)} kJ/mol`],
      ["Equilibrium constant <i>K</i>", Math.abs(lnK) > 700 ? `e<sup>${fmt(lnK, 4)}</sup>` : fmt(K, 4)],
      ["ln <i>K</i>", fmt(lnK, 4)],
      ["Crossover temperature &Delta;<i>H</i>/&Delta;<i>S</i>", tStar ? `${fmt(tStar, 4)} K` : "none for these signs"],
    ], turn);
    legend.hidden = false;
    const ys = [h - (t0 * s) / 1000, h - (t1 * s) / 1000, g, 0];
    const lo = Math.min(...ys), hi = Math.max(...ys), pad = (hi - lo || 1) * 0.08;
    view = {
      ylim: [lo - pad, hi + pad],
      label: plain(`Gibbs energy change against temperature from ${t0} to ${t1} kelvin. At ${fmt(t, 5)} kelvin it is ${fmt(g, 4)} kilojoules per mole${tStar ? `, and it crosses zero at ${fmt(tStar, 4)} kelvin` : ""}.`),
    };
    plot.go([h, s, t], glide);
  }
  render(false);
  firstSeen(host, () => trace(host.querySelectorAll(".l1")));
  [H, S].forEach((el) => el.addEventListener("input", () => {
    preset.value = "";
    render();
  }));
  T.addEventListener("input", () => {
    if (Number.isFinite(val(T))) TR.value = Math.min(1000, Math.max(100, val(T)));
    render();
  });
  TR.addEventListener("input", () => {
    T.value = TR.value;
    render(false);
  });
  preset.addEventListener("change", () => {
    const p = PRESETS[preset.value];
    if (!p) return;
    [H.value, S.value, T.value] = p;
    TR.value = Math.round(p[2]);
    render(true, true);
  });
  // The first preset matches the defaults in the markup.
  preset.value = "nh3";
})();

// ================================================================
// 4. Boltzmann populations
// ================================================================
(function boltzmann() {
  const form = $("boltz-form");
  const preset = $("b-preset"), T = $("b-t"), TR = $("b-t-range"), L = $("b-levels"), LOG = $("b-log");
  const summary = $("boltz-summary"), results = $("boltz-results"), host = $("boltz-plot"), short = $("boltz-short");
  const MAX_LEVELS = 150;
  // An example ladder goes on for ever, so it is listed up to 16 kT. The levels
  // left out then hold about one molecule in ten million.
  const ladder = (energy, g, t) => {
    const out = [];
    for (let i = 0; i < MAX_LEVELS && (i < 6 || C2 * energy(i - 1) < 16 * t); i++) out.push(`${energy(i).toFixed(3).replace(/\.?0+$/, "")} ${g(i)}`);
    return out.join("\n");
  };
  const PRESETS = {
    rot: { t: 300, levels: (t) => ladder((J) => 1.9313 * J * (J + 1), (J) => 2 * J + 1, t) },
    vib: { t: 1500, levels: (t) => ladder((v) => 2143 * v, () => 1, t) },
    two: { t: 300, levels: () => "0 1\n200 3" },
  };
  let view = null;

  function parse() {
    const out = [];
    const src = L.value.split("\n");
    for (let i = 0; i < src.length; i++) {
      const line = src[i].trim();
      if (!line || line.startsWith("#")) continue;
      const parts = line.split(/[\s,;]+/);
      const e = Number(parts[0]);
      const g = parts.length > 1 ? Number(parts[1]) : 1;
      if (parts.length > 2 || !Number.isFinite(e) || !Number.isFinite(g) || g <= 0 || e < 0) return { error: `Line ${i + 1} should be an energy of zero or more, then a positive degeneracy.` };
      out.push({ e, g });
    }
    if (!out.length) return { error: "Add at least one level." };
    if (out.length > MAX_LEVELS) return { error: `Use at most ${MAX_LEVELS} levels.` };
    return { levels: out };
  }

  const floor = -9;
  const plot = plotter(host, (pop) => {
    const { log, n, top, ...axes } = view;
    const innerW = Math.max(260, host.clientWidth || 560) - 58 - 14;
    const y = (x) => (log ? Math.max(floor, Math.log10(Math.max(x, 1e-300))) : x);
    draw(host, {
      ...axes,
      xlabel: "Level energy (cm⁻¹)",
      ylabel: "Fraction of molecules",
      bars: pop.slice(0, n).map((x, i) => ({ x: i, y: y(x), w: Math.max(2, Math.min(34, (innerW / n) * 0.7)), cls: i === top ? "top" : "" })),
    });
  });

  function render(glide = true, turn = false) {
    clearInvalid(form);
    short.hidden = true;
    const t = val(T);
    if (!Number.isFinite(t) || t <= 0) return problem(summary, results, host, [T], "Enter a positive temperature.");
    if (PRESETS[preset.value]) L.value = PRESETS[preset.value].levels(t);
    const p = parse();
    if (p.error) return problem(summary, results, host, [L], p.error);
    const e0 = Math.min(...p.levels.map((l) => l.e));
    const lv = p.levels.map((l) => ({ ...l, e: l.e - e0 })).sort((a, b) => a.e - b.e);
    const w = lv.map((l) => l.g * Math.exp((-C2 * l.e) / t));
    const q = w.reduce((s, x) => s + x, 0);
    const pop = w.map((x) => x / q);
    const eMean = lv.reduce((s, l, i) => s + pop[i] * l.e, 0); // cm-1
    const eSpread = lv.reduce((s, l, i) => s + pop[i] * (l.e - eMean) ** 2, 0); // cm-2
    const u = eMean * CM1_KJ; // kJ/mol
    const sOverR = Math.log(q) + (C2 * eMean) / t;
    const cv = R_J * eSpread * (C2 / t) ** 2;
    const top = pop.indexOf(Math.max(...pop));
    const n = lv.length;
    summary.textContent = plain(`At ${fmt(t, 5)} K the partition function is ${fmt(q, 4)}. The most populated level is at ${fmt(lv[top].e, 4)} cm⁻¹, holding ${fmt(pop[top] * 100, 3)}% of the molecules.`);
    rows(results, [
      ["Partition function <i>q</i>", fmt(q, 5)],
      ["Mean energy &#10216;<i>&epsilon;</i>&#10217;", `${fmt(eMean, 4)} cm<sup>−1</sup> (${fmt(u, 4)} kJ/mol)`],
      ["Entropy <i>S</i> = <i>R</i>(ln <i>q</i> + &#10216;<i>&epsilon;</i>&#10217;/<i>kT</i>)", `${fmt(sOverR * R_J, 4)} J mol<sup>−1</sup> K<sup>−1</sup>`],
      ["Heat capacity <i>C<sub>V</sub></i> = <i>R</i>(&#10216;<i>&epsilon;</i><sup>2</sup>&#10217; &minus; &#10216;<i>&epsilon;</i>&#10217;<sup>2</sup>)/(<i>kT</i>)<sup>2</sup>", `${fmt(cv, 4)} J mol<sup>−1</sup> K<sup>−1</sup>`],
      ["Helmholtz energy <i>A</i> = &minus;<i>RT</i> ln <i>q</i>", `${fmt((-R_J * t * Math.log(q)) / 1000, 4)} kJ/mol`],
    ], turn);
    // A list that stops while its last level is still well filled gives a q that is too small.
    const last = pop[n - 1] / pop[top];
    if (n >= 5 && last > 0.01) {
      short.textContent = plain(`The list may be too short for this temperature: its highest level is still ${fmt(last * 100, 2)}% as full as the fullest one. If the molecule has more levels above it, add them. Without them q, the energy and the entropy come out too low.`);
      short.hidden = false;
    }

    const log = LOG.checked;
    // A long ladder ends in bars too short to see: leave them off the linear axis.
    let drawn = n;
    if (!log && n > 30) while (drawn > 10 && pop[drawn - 1] < pop[top] * 1e-3) drawn--;
    const innerW = Math.max(260, host.clientWidth || 560) - 58 - 14;
    const stride = Math.ceil(drawn / Math.max(3, Math.floor(innerW / 64)));
    view = {
      log,
      n: drawn,
      top,
      xlim: [-0.6, drawn - 0.4],
      ylim: log ? [floor, 0] : [0, Math.max(...pop) * 1.1],
      label: plain(`Bar chart of the fraction of molecules in each of ${n} levels at ${fmt(t, 5)} kelvin. The most populated level is at ${fmt(lv[top].e, 4)} wavenumbers.`),
      xticks: lv.map((l, i) => ({ v: i, label: tick(l.e >= 100 ? Math.round(l.e) : Number(l.e.toPrecision(3))) })).filter((_, i) => i < drawn && i % stride === 0),
      yticks: log
        ? Array.from({ length: -floor + 1 }, (_, i) => ({ v: floor + i, label: i === -floor ? "1" : `10<tspan dy="-5" font-size="9">${String(floor + i).replace("-", MINUS)}</tspan>` }))
        : undefined,
    };
    plot.go(pop, glide);
  }

  function setPreset() {
    if (PRESETS[preset.value]) T.value = TR.value = PRESETS[preset.value].t;
    render(true, true);
  }
  preset.value = "rot";
  setPreset();
  firstSeen(host, () => plot.from([0]));
  preset.addEventListener("change", setPreset);
  L.addEventListener("input", () => {
    preset.value = "";
    render();
  });
  LOG.addEventListener("change", () => render());
  T.addEventListener("input", () => {
    if (Number.isFinite(val(T))) TR.value = Math.min(3000, Math.max(20, val(T)));
    render();
  });
  TR.addEventListener("input", () => {
    T.value = TR.value;
    render(false);
  });
})();
