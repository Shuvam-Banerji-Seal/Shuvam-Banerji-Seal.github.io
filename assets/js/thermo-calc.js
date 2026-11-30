/**
 * thermo-calc.js: the four calculators on pages/thermodynamics.html.
 * Pure client-side maths; plots are SVG drawn at the width of their box and
 * coloured through CSS tokens, so every palette and both modes work.
 */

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

function rows(dl, list) {
  dl.innerHTML = list.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("");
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
 *   lines: [{ pts, cls }], areas: [{ x0, x1, y0, y1, cls }], bars: [{ x, y, w }],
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
  for (const b of spec.bars || []) {
    const top = sy(b.y);
    P.push(`<rect class="bar" x="${sx(b.x) - b.w / 2}" y="${top}" width="${b.w}" height="${Math.max(0, sy(y0) - top)}"/>`);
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
function responsive(host, render) {
  render();
  let last = host.clientWidth;
  if ("ResizeObserver" in window) {
    new ResizeObserver(() => {
      if (host.clientWidth !== last) {
        last = host.clientWidth;
        render();
      }
    }).observe(host);
  }
}

function problem(summary, results, host, legend, msg) {
  summary.innerHTML = `<span class="problem">${msg}</span>`;
  results.innerHTML = "";
  host.innerHTML = "";
  if (legend) legend.hidden = true;
}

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

(function vdw() {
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

  function render() {
    const a = val(A), b = val(B), t = val(T), v = val(V);
    if (![a, b, t, v].every(Number.isFinite) || a < 0 || b <= 0 || t <= 0) return problem(summary, results, host, legend, "Enter positive numbers for a, b and the temperature.");
    if (v <= b) return problem(summary, results, host, legend, `The molar volume must be larger than b (${fmt(b, 3)} L/mol).`);

    const pId = (R_BAR * t) / v;
    const pVw = pressure(t, v, a, b);
    const tc = (8 * a) / (27 * R_BAR * b), pc = a / (27 * b * b), vc = 3 * b, tB = a / (R_BAR * b);
    const z = (pVw * v) / (R_BAR * t);
    const gap = ((pVw - pId) / pId) * 100;
    summary.textContent = plain(`At ${fmt(t, 4)} K and ${fmt(v, 4)} L/mol the van der Waals pressure is ${fmt(pVw, 4)} bar, ${Math.abs(gap) < 0.05 ? "the same as" : `${fmt(Math.abs(gap), 3)}% ${gap < 0 ? "below" : "above"}`} the ideal gas value of ${fmt(pId, 4)} bar.`);
    rows(results, [
      ["Pressure, ideal gas", `${fmt(pId, 4)} bar`],
      ["Pressure, van der Waals", `${fmt(pVw, 4)} bar`],
      ["Compression factor <i>Z</i> = <i>PV</i><sub>m</sub>/<i>RT</i>", fmt(z, 4)],
      ["Critical temperature <i>T</i><sub>c</sub>", `${fmt(tc, 4)} K${t < tc ? " (gas is below it)" : ""}`],
      ["Critical pressure <i>P</i><sub>c</sub>", `${fmt(pc, 4)} bar`],
      ["Critical molar volume <i>V</i><sub>c</sub>", `${fmt(vc, 4)} L/mol`],
      ["Boyle temperature <i>a</i>/(<i>Rb</i>)", `${fmt(tB, 4)} K`],
    ]);
    legend.hidden = false;

    const xmax = Math.max(8 * vc, v * 1.15);
    const xmin = b * 1.03;
    const N = 520;
    const curve = (tt, f) =>
      Array.from({ length: N + 1 }, (_, i) => {
        const x = xmin + ((xmax - xmin) * i) / N;
        return [x, f(tt, x)];
      });
    const vdwPts = curve(t, (tt, x) => pressure(tt, x, a, b));
    const dip = vdwPts.reduce((m, pt) => Math.min(m, pt[1]), 0);
    const ymax = Math.max(2.2 * pc, Math.min(1.15 * Math.max(pVw, pId), 12 * pc));
    draw(host, {
      xlim: [0, xmax],
      ylim: [Math.max(dip, -0.6 * pc), ymax],
      xlabel: "Molar volume (L/mol)",
      ylabel: "Pressure (bar)",
      label: plain(`Pressure against molar volume at ${fmt(t, 4)} kelvin for the van der Waals gas and the ideal gas, with the critical isotherm. The marked points are at ${fmt(v, 4)} litres per mole.`),
      lines: [
        { pts: curve(tc, (tt, x) => pressure(tt, x, a, b)), cls: "l3" },
        { pts: curve(t, (tt, x) => (R_BAR * tt) / x), cls: "l2" },
        { pts: vdwPts, cls: "l1" },
      ],
      dots: [
        { x: v, y: pId, cls: "dot2" },
        { x: v, y: pVw, cls: "dot" },
      ],
    });
  }
  responsive(host, render);
  gas.addEventListener("change", () => {
    setGas();
    render();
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
    render();
  });
  V.addEventListener("input", render);
})();

// ================================================================
// 2. Carnot
// ================================================================
(function carnot() {
  const TH = $("c-th"), TC = $("c-tc"), QH = $("c-qh");
  const summary = $("carnot-summary"), results = $("carnot-results"), host = $("carnot-plot"), legend = $("carnot-legend");

  function render() {
    const th = val(TH), tc = val(TC), qh = val(QH);
    if (![th, tc, qh].every(Number.isFinite) || tc <= 0 || qh < 0) return problem(summary, results, host, legend, "Enter positive temperatures and a non-negative heat.");
    if (th <= tc) return problem(summary, results, host, legend, "The hot reservoir must be hotter than the cold one.");
    const eta = 1 - tc / th;
    const w = eta * qh, qc = qh - w;
    const ds = (qh * 1000) / th; // J/K
    summary.textContent = plain(`A Carnot engine between ${fmt(th, 4)} K and ${fmt(tc, 4)} K turns ${fmt(eta * 100, 4)}% of the heat into work: ${fmt(w, 4)} kJ from ${fmt(qh, 4)} kJ.`);
    rows(results, [
      ["Efficiency <i>&eta;</i> = 1 &minus; <i>T</i><sub>c</sub>/<i>T</i><sub>h</sub>", `${fmt(eta * 100, 4)}%`],
      ["Work <i>W</i>", `${fmt(w, 4)} kJ`],
      ["Heat rejected <i>Q</i><sub>c</sub>", `${fmt(qc, 4)} kJ`],
      ["Entropy moved &Delta;<i>S</i> = <i>Q</i><sub>h</sub>/<i>T</i><sub>h</sub>", `${fmt(ds, 4)} J/K`],
      ["Refrigerator <i>COP</i> = <i>T</i><sub>c</sub>/(<i>T</i><sub>h</sub> &minus; <i>T</i><sub>c</sub>)", fmt(tc / (th - tc), 4)],
      ["Heat pump <i>COP</i> = <i>T</i><sub>h</sub>/(<i>T</i><sub>h</sub> &minus; <i>T</i><sub>c</sub>)", fmt(th / (th - tc), 4)],
    ]);
    legend.hidden = false;
    const s0 = 0.25 * ds;
    draw(host, {
      xlim: [0, 1.5 * ds],
      ylim: [0, th * 1.12],
      xlabel: "Entropy (J/K)",
      ylabel: "Temperature (K)",
      label: plain(`Temperature against entropy for a Carnot cycle between ${fmt(th, 4)} and ${fmt(tc, 4)} kelvin. The rectangle above the cold temperature is the work, ${fmt(w, 4)} kilojoules, and the area below it is the heat rejected, ${fmt(qc, 4)} kilojoules.`),
      areas: [
        { x0: s0, x1: s0 + ds, y0: 0, y1: tc, cls: "area2" },
        { x0: s0, x1: s0 + ds, y0: tc, y1: th, cls: "area1" },
      ],
      texts: [
        { x: s0 + ds / 2, y: (th + tc) / 2, text: "W", dy: 4, cls: "in" },
        { x: s0 + ds / 2, y: tc / 2, text: "Q<tspan dy=\"4\" font-size=\"10\">c</tspan>", dy: 4, cls: "in" },
        { x: s0 + ds + 6, y: th, text: `T<tspan dy="4" font-size="10">h</tspan>`, anchor: "start", dy: 4 },
        { x: s0 + ds + 6, y: tc, text: `T<tspan dy="4" font-size="10">c</tspan>`, anchor: "start", dy: 4 },
      ],
    });
  }
  responsive(host, render);
  [TH, TC, QH].forEach((el) => el.addEventListener("input", render));
})();

// ================================================================
// 3. Gibbs energy and K
// ================================================================
(function gibbs() {
  const H = $("g-h"), S = $("g-s"), T = $("g-t"), TR = $("g-t-range"), preset = $("g-preset");
  const summary = $("gibbs-summary"), results = $("gibbs-results"), host = $("gibbs-plot"), legend = $("gibbs-legend");
  // kJ/mol, J/(mol K), suggested temperature
  const PRESETS = { nh3: [-92.2, -198.7, 298.15], melt: [6.01, 22.0, 263], vap: [40.65, 109.0, 363] };

  function render() {
    const h = val(H), s = val(S), t = val(T);
    if (![h, s, t].every(Number.isFinite) || t <= 0) return problem(summary, results, host, legend, "Enter numbers for ΔH, ΔS and a positive temperature.");
    const g = h - (t * s) / 1000; // kJ/mol
    const lnK = (-g * 1000) / (R_J * t);
    const K = Math.exp(lnK);
    const tStar = s !== 0 && h / (s / 1000) > 0 ? h / (s / 1000) : null;
    const verdict = g < -0.05 ? "favours products (spontaneous as written)" : g > 0.05 ? "favours reactants (not spontaneous as written)" : "is at equilibrium";
    summary.textContent = plain(`At ${fmt(t, 5)} K, ΔG = ${fmt(g, 4)} kJ/mol, so the change ${verdict}.`);
    rows(results, [
      ["&Delta;<i>G</i> = &Delta;<i>H</i> &minus; <i>T</i>&Delta;<i>S</i>", `${fmt(g, 4)} kJ/mol`],
      ["Equilibrium constant <i>K</i>", Math.abs(lnK) > 700 ? `e<sup>${fmt(lnK, 4)}</sup>` : fmt(K, 4)],
      ["ln <i>K</i>", fmt(lnK, 4)],
      ["Crossover temperature &Delta;<i>H</i>/&Delta;<i>S</i>", tStar ? `${fmt(tStar, 4)} K` : "none for these signs"],
    ]);
    legend.hidden = false;
    const t0 = 100, t1 = 1000;
    const ys = [h - (t0 * s) / 1000, h - (t1 * s) / 1000, g, 0];
    const lo = Math.min(...ys), hi = Math.max(...ys), pad = (hi - lo || 1) * 0.08;
    draw(host, {
      xlim: [t0, t1],
      ylim: [lo - pad, hi + pad],
      xlabel: "Temperature (K)",
      ylabel: "ΔG (kJ/mol)",
      label: plain(`Gibbs energy change against temperature from ${t0} to ${t1} kelvin. At ${fmt(t, 5)} kelvin it is ${fmt(g, 4)} kilojoules per mole${tStar ? `, and it crosses zero at ${fmt(tStar, 4)} kelvin` : ""}.`),
      lines: [
        { pts: [[t0, 0], [t1, 0]], cls: "l3" },
        { pts: [[t0, h - (t0 * s) / 1000], [t1, h - (t1 * s) / 1000]], cls: "l1" },
      ],
      dots: [{ x: t, y: g, cls: "dot" }],
    });
  }
  responsive(host, render);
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
    render();
  });
  preset.addEventListener("change", () => {
    const p = PRESETS[preset.value];
    if (!p) return;
    [H.value, S.value, T.value] = p;
    TR.value = Math.round(p[2]);
    render();
  });
  // The first preset matches the defaults in the markup.
  preset.value = "nh3";
})();

// ================================================================
// 4. Boltzmann populations
// ================================================================
(function boltzmann() {
  const preset = $("b-preset"), T = $("b-t"), TR = $("b-t-range"), L = $("b-levels"), LOG = $("b-log");
  const summary = $("boltz-summary"), results = $("boltz-results"), host = $("boltz-plot");
  const MAX_LEVELS = 40;
  const lines = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join("\n");
  const PRESETS = {
    rot: () => lines(30, (J) => `${(1.9313 * J * (J + 1)).toFixed(3)} ${2 * J + 1}`),
    vib: () => lines(6, (v) => `${2143 * v} 1`),
    two: () => "0 1\n200 3",
  };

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

  function render() {
    const t = val(T);
    if (!Number.isFinite(t) || t <= 0) return problem(summary, results, host, null, "Enter a positive temperature.");
    const p = parse();
    if (p.error) return problem(summary, results, host, null, p.error);
    const e0 = Math.min(...p.levels.map((l) => l.e));
    const lv = p.levels.map((l) => ({ ...l, e: l.e - e0 })).sort((a, b) => a.e - b.e);
    const w = lv.map((l) => l.g * Math.exp((-C2 * l.e) / t));
    const q = w.reduce((s, x) => s + x, 0);
    const pop = w.map((x) => x / q);
    const eMean = lv.reduce((s, l, i) => s + pop[i] * l.e, 0); // cm-1
    const u = eMean * CM1_KJ; // kJ/mol
    const sOverR = Math.log(q) + (C2 * eMean) / t;
    const top = pop.indexOf(Math.max(...pop));
    summary.textContent = plain(`At ${fmt(t, 5)} K the partition function is ${fmt(q, 4)}. The most populated level is at ${fmt(lv[top].e, 4)} cm⁻¹, holding ${fmt(pop[top] * 100, 3)}% of the molecules.`);
    rows(results, [
      ["Partition function <i>q</i>", fmt(q, 5)],
      ["Mean energy &#10216;<i>&epsilon;</i>&#10217;", `${fmt(eMean, 4)} cm<sup>&minus;1</sup> (${fmt(u, 4)} kJ/mol)`],
      ["Entropy <i>S</i> = <i>R</i>(ln <i>q</i> + &#10216;<i>&epsilon;</i>&#10217;/<i>kT</i>)", `${fmt(sOverR * R_J, 4)} J mol<sup>&minus;1</sup> K<sup>&minus;1</sup>`],
      ["Helmholtz energy <i>A</i> = &minus;<i>RT</i> ln <i>q</i>", `${fmt((-R_J * t * Math.log(q)) / 1000, 4)} kJ/mol`],
    ]);

    const n = lv.length;
    const log = LOG.checked;
    const floor = -9;
    const ymap = (y) => (log ? Math.max(floor, Math.log10(Math.max(y, 1e-300))) : y);
    const yTicks = log
      ? Array.from({ length: -floor + 1 }, (_, i) => ({ v: floor + i, label: i === -floor ? "1" : `10<tspan dy="-5" font-size="9">${String(floor + i).replace("-", MINUS)}</tspan>` }))
      : null;
    const innerW = Math.max(260, host.clientWidth || 560) - 58 - 14;
    const barW = Math.max(3, Math.min(34, (innerW / n) * 0.7));
    const xticks = (() => {
      const stride = Math.ceil(n / Math.max(3, Math.floor(innerW / 64)));
      return lv.map((l, i) => ({ v: i, label: tick(l.e) })).filter((_, i) => i % stride === 0);
    })();
    draw(host, {
      xlim: [-0.6, n - 0.4],
      ylim: log ? [floor, 0] : [0, Math.max(...pop) * 1.1],
      xlabel: "Level energy (cm⁻¹)",
      ylabel: "Fraction of molecules",
      label: plain(`Bar chart of the fraction of molecules in each of ${n} levels at ${fmt(t, 5)} kelvin. The most populated level is at ${fmt(lv[top].e, 4)} wavenumbers.`),
      xticks,
      yticks: yTicks || undefined,
      bars: pop.map((y, i) => ({ x: i, y: ymap(y), w: barW })),
    });
  }

  function setPreset() {
    if (PRESETS[preset.value]) L.value = PRESETS[preset.value]();
    if (preset.value === "vib") {
      T.value = 1500;
      TR.value = 1500;
    } else if (preset.value === "rot") {
      T.value = 300;
      TR.value = 300;
    } else if (preset.value === "two") {
      T.value = 300;
      TR.value = 300;
    }
    render();
  }
  responsive(host, render);
  preset.addEventListener("change", setPreset);
  L.addEventListener("input", () => {
    preset.value = "";
    render();
  });
  LOG.addEventListener("change", render);
  T.addEventListener("input", () => {
    if (Number.isFinite(val(T))) TR.value = Math.min(3000, Math.max(20, val(T)));
    render();
  });
  TR.addEventListener("input", () => {
    T.value = TR.value;
    render();
  });
  preset.value = "rot";
  setPreset();
})();
