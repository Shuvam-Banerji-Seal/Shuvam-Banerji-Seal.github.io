/**
 * ph-page.js: behaviour of pages/tools/ph-calculator.html.
 */
import {
  pKwAt, solveH, solveSolution, bufferSystem, bufferCapacity, fractions, distribution, titrationSystem,
  titrationCurve, equivalenceVolumes, indicatorsFor, SUBSTANCES, BUFFERS, INDICATORS, COMMON,
} from "./acidbase.js";
import { $, $$, esc, sci, debounce, readParams, writeParams, copyText, refreshIcons } from "./ui.js";

const MINUS = "−";
const SUBN = "₀₁₂₃₄₅₆₇₈₉";
const sub = (n) => String(n).replace(/\d/g, (d) => SUBN[d]);
const fmtPH = (x) => (Math.abs(x) < 0.0005 ? "0.000" : x.toFixed(3)).replace("-", MINUS);
const signed = (x) => (x < 0 ? MINUS : "+") + Math.abs(x).toFixed(3);

let pKw = 14;
let activePane = "convert";
let convertMode = "ph";
let bufferMode = "find";
let lastResult = null; // for copy

// ---- Temperature -------------------------------------------------------------------

const tempEl = $("#temp");

function readTemp() {
  const t = tempEl.value === "" ? 25 : +tempEl.value;
  return Number.isFinite(t) && t >= 0 && t <= 100 ? t : null;
}

function updateTemp() {
  const t = readTemp();
  if (t === null) {
    $("#kw-info").textContent = "Enter a temperature between 0 and 100 °C.";
    tempEl.setAttribute("aria-invalid", "true");
    return false;
  }
  tempEl.removeAttribute("aria-invalid");
  pKw = pKwAt(t);
  $("#kw-info").innerHTML = `pK<sub>w</sub> = ${pKw.toFixed(2)}, so a neutral solution has pH ${(pKw / 2).toFixed(2)}. Acid and base constants are taken at 25 °C.`;
  return true;
}

// ---- Tabs ----------------------------------------------------------------------------

const PANES = ["convert", "acid", "buffer", "titration"];

function setPane(name, focus = false) {
  activePane = name;
  for (const p of PANES) {
    const tab = $(`#tab-${p}`);
    const on = p === name;
    tab.setAttribute("aria-selected", String(on));
    tab.tabIndex = on ? 0 : -1;
    $(`#pane-${p}`).hidden = !on;
    if (on && focus) tab.focus();
  }
}

$$("#ph-tabs .ct-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    setPane(tab.dataset.pane);
    runActive(false);
  });
  tab.addEventListener("keydown", (e) => {
    const i = PANES.indexOf(tab.dataset.pane);
    let n = null;
    if (e.key === "ArrowRight") n = (i + 1) % PANES.length;
    else if (e.key === "ArrowLeft") n = (i + PANES.length - 1) % PANES.length;
    else if (e.key === "Home") n = 0;
    else if (e.key === "End") n = PANES.length - 1;
    if (n !== null) {
      e.preventDefault();
      setPane(PANES[n], true);
      runActive(false);
    }
  });
});

// ---- Results card ----------------------------------------------------------------------

const card = $("#results-card");

/**
 * Show a result. Required: pH. Optional: title, explanation (html), extra (fn(host)), copy (lines).
 */
function showResult({ pH, title = "", explanation = "", extra = null, copy = [] }) {
  const h = Math.pow(10, -pH);
  const pOH = pKw - pH;
  const oh = Math.pow(10, -pOH);
  $("#result-title").innerHTML = title;
  $("#result-ph").textContent = fmtPH(pH);
  $("#result-poh").textContent = fmtPH(pOH);
  $("#result-h").innerHTML = sci(h, 3).html + " M";
  $("#result-oh").innerHTML = sci(oh, 3).html + " M";

  const typeEl = $("#solution-type");
  const mid = pKw / 2;
  let type;
  if (Math.abs(pH - mid) < 0.05) {
    type = "neutral";
    typeEl.textContent = `Neutral solution (pH ≈ ${mid.toFixed(2)})`;
  } else if (pH < mid) {
    type = "acidic";
    typeEl.textContent = `Acidic solution (pH below ${mid.toFixed(2)})`;
  } else {
    type = "basic";
    typeEl.textContent = `Basic solution (pH above ${mid.toFixed(2)})`;
  }
  typeEl.className = `solution-type ${type}`;

  $("#scale-indicator").style.left = `${Math.max(0, Math.min(14, pH)) / 14 * 100}%`;
  $("#scale-note").textContent = pH < 0 || pH > 14 ? "This pH is beyond the 0 to 14 scale shown. In concentrated solutions, activities differ noticeably from concentrations." : "";
  $("#result-explanation").innerHTML = explanation;

  const host = $("#result-extra");
  host.innerHTML = "";
  if (extra) {
    host.hidden = false;
    extra(host);
  } else host.hidden = true;

  lastResult = {
    text: [
      "pH calculator",
      title.replace(/<[^>]*>/g, ""),
      `pH: ${fmtPH(pH)}`,
      `pOH: ${fmtPH(pOH)}`,
      `[H+]: ${sci(h, 3).text} M`,
      `[OH-]: ${sci(oh, 3).text} M`,
      `Temperature: ${readTemp() ?? 25} °C (pKw ${pKw.toFixed(2)})`,
      ...copy,
    ]
      .filter(Boolean)
      .join("\n"),
  };
  card.style.display = "block";
}

function hideResult() {
  card.style.display = "none";
  lastResult = null;
}

$("#copy-btn").addEventListener("click", () => lastResult && copyText(lastResult.text, "Copied the results"));
$("#link-btn").addEventListener("click", () => {
  const url = new URL(location.href);
  url.search = stateParams().toString();
  copyText(url.toString(), "Copied the link");
});

function setStatus(id, msg) {
  const s = $(id);
  s.textContent = msg || "";
  if (msg) s.dataset.kind = "error";
  else s.removeAttribute("data-kind");
}

// ---- Convert ----------------------------------------------------------------------------

const MODES = {
  ph: { label: "Enter pH", placeholder: "7.0", prefix: "pH", suffix: "", hint: "pH is below 7 for acids and above 7 for bases at 25 °C." },
  poh: { label: "Enter pOH", placeholder: "7.0", prefix: "pOH", suffix: "", hint: "pOH is low for strong bases." },
  h: { label: "Enter [H⁺] in mol/L", placeholder: "1e-7", prefix: "[H⁺]", suffix: "M", hint: "Decimal (0.001) or scientific notation (1e-3)." },
  oh: { label: "Enter [OH⁻] in mol/L", placeholder: "1e-7", prefix: "[OH⁻]", suffix: "M", hint: "Decimal (0.001) or scientific notation (1e-3)." },
};
const inputEl = $("#input-value");

function setConvertMode(m, clear = true) {
  convertMode = m;
  $$("#convert-modes button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === m)));
  const c = MODES[m];
  $("#input-label").textContent = c.label;
  inputEl.placeholder = c.placeholder;
  $("#input-prefix").innerHTML = c.prefix;
  $("#input-suffix").textContent = c.suffix;
  $("#input-suffix").style.display = c.suffix ? "" : "none";
  setHint(c.hint);
  if (clear) {
    inputEl.value = "";
    hideResult();
  }
}

function setHint(text, error = false) {
  const hint = $("#input-hint");
  hint.textContent = text;
  hint.style.color = error ? "var(--oxygen-text)" : "";
  if (error) inputEl.setAttribute("aria-invalid", "true");
  else inputEl.removeAttribute("aria-invalid");
}

function calculate() {
  if (!updateTemp()) return hideResult();
  const raw = inputEl.value.trim();
  const x = parseFloat(raw);
  if (!raw || Number.isNaN(x)) {
    setHint(MODES[convertMode].hint);
    return hideResult();
  }
  let pH;
  if (convertMode === "ph") pH = x;
  else if (convertMode === "poh") pH = pKw - x;
  else if (convertMode === "h" || convertMode === "oh") {
    if (x <= 0) {
      setHint("A concentration must be greater than zero.", true);
      return hideResult();
    }
    pH = convertMode === "h" ? -Math.log10(x) : pKw + Math.log10(x);
  }
  if (!(pH > -6 && pH < pKw + 6)) {
    setHint(`That is outside what aqueous solutions can reach (pH from ${MINUS}5 to ${(pKw + 5).toFixed(0)}).`, true);
    return hideResult();
  }
  setHint(MODES[convertMode].hint);
  const lowBase = pH > pKw / 2;
  showResult({
    pH,
    title: `Converted from ${MODES[convertMode].prefix} = ${esc(raw)}`,
    explanation: `<strong>Check:</strong> pH + pOH = ${fmtPH(pH)} + ${fmtPH(pKw - pH)} = ${pKw.toFixed(2)}. ${
      lowBase
        ? `[OH⁻] is ${(Math.pow(10, pH - pKw) / 1e-7 >= 1 ? sci(Math.pow(10, pH - pKw) / 1e-7, 1).html + " times" : "")} the neutral value of ${sci(Math.pow(10, -pKw / 2), 2).html} M.`
        : `[H⁺] is ${sci(Math.pow(10, -pH) / Math.pow(10, -pKw / 2), 1).html} times the neutral value of ${sci(Math.pow(10, -pKw / 2), 2).html} M.`
    }`,
  });
}

function clearAll() {
  inputEl.value = "";
  setHint(MODES[convertMode].hint);
  hideResult();
  writeParams({});
}

$$("#convert-modes button").forEach((b) => b.addEventListener("click", () => setConvertMode(b.dataset.mode)));
$("#calc-btn").addEventListener("click", () => {
  calculate();
  commitState();
});
$("#clear-btn").addEventListener("click", clearAll);
inputEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    calculate();
    commitState();
  }
});

// ---- Acid or base: shared substance selector ------------------------------------------------

const KIND_LABEL = {
  "strong-acid": "Strong acid",
  "strong-base": "Strong base",
  "weak-acid": "Weak or polyprotic acid",
  "weak-base": "Weak base",
  salt: "Salt of a weak acid or base",
};

function makeSubstanceControls(host, prefix, kinds, defaults) {
  host.innerHTML = `
    <div class="ct-field">
      <label class="ct-label" for="${prefix}-kind">Type</label>
      <select class="ct-select" id="${prefix}-kind">${kinds.map((k) => `<option value="${k}">${KIND_LABEL[k]}</option>`).join("")}</select>
    </div>
    <div class="ct-field">
      <label class="ct-label" for="${prefix}-name">Substance</label>
      <select class="ct-select" id="${prefix}-name"></select>
    </div>
    <div class="ct-field wide" id="${prefix}-custom" hidden>
      <div class="ph-custom">
        <div class="ct-field">
          <label class="ct-label" for="${prefix}-const" id="${prefix}-const-label">pKa values</label>
          <input class="ct-input ct-input--mono" id="${prefix}-const" type="text" inputmode="decimal" autocomplete="off" placeholder="4.76 or 2.15, 7.20, 12.35" />
        </div>
        <div class="ct-field" id="${prefix}-const-type-wrap">
          <label class="ct-label" for="${prefix}-const-type">Given as</label>
          <select class="ct-select" id="${prefix}-const-type"><option value="pK">pK</option><option value="K">K</option></select>
        </div>
      </div>
      <p class="ct-hint" id="${prefix}-const-hint">Separate several values with commas, smallest first.</p>
    </div>`;
  const kindSel = $(`#${prefix}-kind`);
  const nameSel = $(`#${prefix}-name`);
  const custom = $(`#${prefix}-custom`);

  function fillNames() {
    const kind = kindSel.value;
    const opts = SUBSTANCES.filter((s) => s.kind === kind || (kind === "weak-acid" && s.id === "H2SO4" && false));
    nameSel.innerHTML = opts.map((s) => `<option value="${s.id}">${s.label}</option>`).join("");
    if (kind !== "salt") nameSel.insertAdjacentHTML("beforeend", `<option value="custom">Custom...</option>`);
    onName();
  }
  function onName() {
    const kind = kindSel.value;
    const isCustom = nameSel.value === "custom";
    custom.hidden = !isCustom;
    if (!isCustom) return;
    const label = $(`#${prefix}-const-label`);
    const hint = $(`#${prefix}-const-hint`);
    const typeWrap = $(`#${prefix}-const-type-wrap`);
    const typeSel = $(`#${prefix}-const-type`);
    if (kind === "strong-acid" || kind === "strong-base") {
      label.textContent = kind === "strong-acid" ? "Protons released per formula unit" : "Hydroxide ions released per formula unit";
      $(`#${prefix}-const`).placeholder = "1";
      typeWrap.hidden = true;
      hint.textContent = "A whole number from 1 to 3.";
    } else if (kind === "weak-acid") {
      label.textContent = "Acid constants";
      $(`#${prefix}-const`).placeholder = "4.76 or 2.15, 7.20, 12.35";
      typeWrap.hidden = false;
      typeSel.innerHTML = `<option value="pK">pKa</option><option value="K">Ka</option>`;
      hint.textContent = "One value per proton, smallest pKa first. Separate with commas.";
    } else {
      label.textContent = "Base constant";
      $(`#${prefix}-const`).placeholder = "4.75";
      typeWrap.hidden = false;
      typeSel.innerHTML = `<option value="pK">pKb</option><option value="K">Kb</option>`;
      hint.textContent = "For the base reacting with water: B + H₂O ⇌ BH⁺ + OH⁻.";
    }
  }
  kindSel.addEventListener("change", fillNames);
  nameSel.addEventListener("change", onName);
  if (defaults?.kind) kindSel.value = defaults.kind;
  fillNames();
  if (defaults?.name) nameSel.value = defaults.name;
  onName();

  return {
    kindSel,
    nameSel,
    set(kind, name) {
      if (kind && kinds.includes(kind)) kindSel.value = kind;
      fillNames();
      if (name) nameSel.value = name;
      onName();
    },
    /** A spec without concentration; throws Error with a readable message. */
    spec() {
      const kind = kindSel.value;
      if (nameSel.value !== "custom") {
        const s = SUBSTANCES.find((x) => x.id === nameSel.value);
        return { ...s };
      }
      const raw = $(`#${prefix}-const`).value.trim();
      if (!raw) throw new Error("Enter the constants for the custom substance.");
      const nums = raw.split(/[,;\s]+/).filter(Boolean).map(Number);
      if (nums.some((n) => !Number.isFinite(n))) throw new Error("The constants must be numbers.");
      if (kind === "strong-acid" || kind === "strong-base") {
        const n = nums[0];
        if (!Number.isInteger(n) || n < 1 || n > 3) throw new Error("Enter a whole number from 1 to 3.");
        return kind === "strong-acid" ? { kind, protons: n, label: "Custom strong acid" } : { kind, hydroxides: n, label: "Custom strong base" };
      }
      const asK = $(`#${prefix}-const-type`).value === "K";
      let pKs = nums.map((n) => {
        if (asK) {
          if (n <= 0) throw new Error("A K value must be greater than zero.");
          return -Math.log10(n);
        }
        return n;
      });
      if (kind === "weak-acid") {
        for (let i = 1; i < pKs.length; i++) if (pKs[i] < pKs[i - 1]) throw new Error("List the pKa values from smallest to largest.");
        return { kind, pKas: pKs, z0: 0, label: "Custom acid" };
      }
      if (pKs.length !== 1) throw new Error("Enter one value for a base.");
      return { kind, pKas: [pKw - pKs[0]], z0: 1, label: "Custom base" };
    },
  };
}

function plainLabel(s) {
  return String(s.label || s.id).replace(/<[^>]*>/g, "");
}

// ---- Acid or base ---------------------------------------------------------------------------

const acidCtl = makeSubstanceControls($("#acid-subst"), "acid", ["strong-acid", "strong-base", "weak-acid", "weak-base", "salt"], { kind: "weak-acid", name: "acetic" });

function speciesLabels(spec) {
  const n = spec.pKas.length;
  const out = [];
  for (let k = 0; k <= n; k++) {
    const charge = (spec.kind === "weak-base" || spec.kind === "salt" ? (spec.z0 ?? 0) : 0) - k;
    const c = charge === 0 ? "" : `<sup>${Math.abs(charge) === 1 ? "" : Math.abs(charge)}${charge > 0 ? "+" : MINUS}</sup>`;
    let name;
    if (spec.kind === "weak-base" && n === 1) name = k === 0 ? "BH" : "B";
    else {
      const protons = n - k;
      name = protons === 0 ? "A" : protons === 1 ? "HA" : `H<sub>${protons}</sub>A`;
    }
    out.push(name + c);
  }
  return out;
}

const textOf = (html) => html.replace(/<sup>(.*?)<\/sup>/g, "$1").replace(/<sub>(.*?)<\/sub>/g, (_, d) => sub(d)).replace(/<[^>]*>/g, "");

function calcAcid() {
  if (!updateTemp()) return hideResult();
  setStatus("#acid-status", "");
  let spec;
  try {
    spec = acidCtl.spec();
  } catch (e) {
    setStatus("#acid-status", e.message);
    return hideResult();
  }
  const C = +$("#acid-conc").value * +$("#acid-conc-unit").value;
  if ($("#acid-conc").value === "" || !(C >= 0) || !Number.isFinite(C)) {
    setStatus("#acid-status", "Enter a concentration of zero or more.");
    return hideResult();
  }
  if (C > 20) {
    setStatus("#acid-status", "A concentration above 20 mol/L is not possible for a solution.");
    return hideResult();
  }
  const r = solveSolution({ ...spec, C }, pKw);
  const name = plainLabel(spec);
  const cText = `${sci(C, 3).html} M`;
  let explanation = "";
  const notes = [];
  if (C > 1) notes.push("Above about 1 M, activity effects make the ideal-solution result approximate.");
  if (spec.kind === "strong-acid") {
    explanation = `<strong>Strong acid:</strong> treated as fully dissociated, giving ${spec.protons || 1} × ${cText} of H⁺. Water autoionisation is included, which matters below about 10⁻⁶ M.`;
  } else if (spec.kind === "strong-base") {
    explanation = `<strong>Strong base:</strong> treated as fully dissociated, giving ${spec.hydroxides || 1} × ${cText} of OH⁻.`;
  } else {
    const pKas = spec.pKas;
    const kPart = pKas.map((p, i) => `pK<sub>${pKas.length > 1 ? i + 1 : "a"}</sub> = ${(+p.toFixed(2)).toString().replace("-", MINUS)}`).join(", ");
    const parts = [`<strong>${spec.kind === "weak-base" ? "Weak base (conjugate acid" : spec.kind === "salt" ? "Salt (acid constants" : "Weak acid"}${spec.kind === "weak-acid" ? "" : ""}</strong>${spec.kind === "weak-acid" ? "" : ")"}: ${kPart}.`];
    if (pKas.length === 1 && spec.kind !== "salt") {
      const Ka = Math.pow(10, -pKas[0]);
      if (spec.kind === "weak-acid") {
        const approx = -Math.log10(Math.sqrt(Ka * C));
        parts.push(`The shortcut [H⁺] ≈ √(K<sub>a</sub>C) gives pH ${approx.toFixed(3)}, which differs from the exact value by ${Math.abs(approx - r.pH).toFixed(3)}.`);
      } else {
        const Kb = Math.pow(10, -(pKw - pKas[0]));
        const approx = pKw + Math.log10(Math.sqrt(Kb * C));
        parts.push(`The shortcut [OH⁻] ≈ √(K<sub>b</sub>C) gives pH ${approx.toFixed(3)}, which differs from the exact value by ${Math.abs(approx - r.pH).toFixed(3)}.`);
      }
    }
    parts.push("The exact value comes from the full charge balance, including water.");
    explanation = parts.join(" ");
  }
  if (notes.length) explanation += " " + notes.join(" ");

  let extra = null;
  const copy = [`Solution: ${name}, ${textOf(cText)}`];
  if (spec.pKas) {
    const labels = speciesLabels(spec);
    const dist = distribution(spec.pKas, spec.kind === "weak-acid" ? 0 : spec.z0 ?? 0, r.pH);
    copy.push("Species at this pH: " + dist.map((d, i) => `${textOf(labels[i])} ${(d.alpha * 100).toFixed(2)}%`).join(", "));
    extra = (host) => distributionBlock(host, { pKas: spec.pKas, labels, pH: r.pH, mainSpecies: dist, title: "Species present" });
  }
  showResult({ pH: r.pH, title: `${esc(name)}, ${cText}`, explanation, extra, copy });
}

// ---- Distribution chart ----------------------------------------------------------------------

const SERIES = [
  { color: "var(--nitrogen)", dash: "" },
  { color: "var(--oxygen)", dash: "" },
  { color: "var(--ink)", dash: "7 4" },
  { color: "var(--graphite)", dash: "2 4" },
];

function distributionBlock(host, { pKas, labels, pH, title }) {
  const dist = distribution(pKas, 0, pH);
  const wrap = document.createElement("div");
  wrap.innerHTML = `<h3 class="ct-h2">${title}</h3>
    <div class="ct-table-wrap"><table class="ct-table"><thead><tr><th scope="col">Species</th><th scope="col" class="num">Fraction</th></tr></thead>
    <tbody>${dist.map((d, i) => `<tr><th scope="row"><span class="ct-formula">${labels[i]}</span></th><td class="num">${(d.alpha * 100).toFixed(2)}%</td></tr>`).join("")}</tbody></table></div>`;
  host.appendChild(wrap);
  const chartWrap = document.createElement("div");
  chartWrap.innerHTML = `<h3 class="ct-h2">Fraction of each species against pH</h3><div class="ph-chart" id="dist-chart"></div>
    <ul class="ph-legend">${labels.map((l, i) => `<li><i style="border-top-color: ${SERIES[i % 4].color}; border-top-style: ${SERIES[i % 4].dash ? "dashed" : "solid"}"></i><span class="ct-formula">${l}</span></li>`).join("")}</ul>`;
  host.appendChild(chartWrap);
  const draw = () =>
    plot($("#dist-chart", chartWrap), {
      xmin: 0, xmax: 14, ymin: 0, ymax: 1,
      xticks: [0, 2, 4, 6, 8, 10, 12, 14], yticks: [0, 0.25, 0.5, 0.75, 1],
      xlabel: "pH", ylabel: "Fraction",
      yfmt: (v) => `${Math.round(v * 100)}%`,
      series: labels.map((l, k) => ({
        name: textOf(l),
        ...SERIES[k % 4],
        pts: Array.from({ length: 281 }, (_, i) => {
          const x = i * 0.05;
          return [x, fractions(Math.pow(10, -x), pKas)[k]];
        }),
      })),
      marks: [{ x: pH, label: `pH ${pH.toFixed(2)}` }],
      readout: (x) => {
        const f = fractions(Math.pow(10, -x), pKas);
        return `pH ${x.toFixed(2)}<br>` + f.map((a, i) => `${textOf(labels[i])}: ${(a * 100).toFixed(1)}%`).join("<br>");
      },
    });
  draw();
  observe(chartWrap.querySelector(".ph-chart"), draw);
}

const observers = new WeakMap();
function observe(el, fn) {
  if (typeof ResizeObserver === "undefined") return;
  let last = el.clientWidth;
  const ro = new ResizeObserver(() => {
    if (Math.abs(el.clientWidth - last) > 1) {
      last = el.clientWidth;
      fn();
    }
  });
  ro.observe(el);
  observers.set(el, ro);
}

/** Generic line chart in SVG at the container's pixel width. */
function plot(container, o) {
  const W = Math.max(260, container.clientWidth || 600);
  const H = W < 480 ? 260 : 320;
  const m = { l: 46, r: 14, t: 14, b: 42 };
  const iw = W - m.l - m.r;
  const ih = H - m.t - m.b;
  const X = (x) => m.l + ((x - o.xmin) / (o.xmax - o.xmin)) * iw;
  const Y = (y) => m.t + (1 - (y - o.ymin) / (o.ymax - o.ymin)) * ih;
  const yfmt = o.yfmt || ((v) => String(v));
  let s = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(o.aria || o.ylabel + " against " + o.xlabel)}">`;
  for (const t of o.yticks) s += `<line class="grid" x1="${m.l}" x2="${W - m.r}" y1="${Y(t)}" y2="${Y(t)}"/><text x="${m.l - 8}" y="${Y(t) + 4}" text-anchor="end">${yfmt(t)}</text>`;
  for (const t of o.xticks) s += `<text x="${X(t)}" y="${H - m.b + 18}" text-anchor="middle">${o.xfmt ? o.xfmt(t) : t}</text>`;
  s += `<line class="axis" x1="${m.l}" x2="${W - m.r}" y1="${Y(o.ymin)}" y2="${Y(o.ymin)}"/><line class="axis" x1="${m.l}" x2="${m.l}" y1="${m.t}" y2="${Y(o.ymin)}"/>`;
  s += `<text x="${m.l + iw / 2}" y="${H - 6}" text-anchor="middle">${esc(o.xlabel)}</text>`;
  s += `<text transform="translate(12 ${m.t + ih / 2}) rotate(-90)" text-anchor="middle">${esc(o.ylabel)}</text>`;
  for (const v of o.vlines || []) {
    s += `<line class="eqline" x1="${X(v.x)}" x2="${X(v.x)}" y1="${m.t}" y2="${Y(o.ymin)}"/>`;
    if (v.label) s += `<text x="${X(v.x) + 4}" y="${m.t + 10}">${esc(v.label)}</text>`;
  }
  for (const k of o.marks || []) {
    s += `<line class="guide" x1="${X(k.x)}" x2="${X(k.x)}" y1="${m.t}" y2="${Y(o.ymin)}"/>`;
    s += `<text class="lbl" x="${Math.min(X(k.x) + 4, W - m.r - 50)}" y="${m.t + 10}">${esc(k.label)}</text>`;
  }
  for (const ser of o.series) {
    const d = ser.pts.map((p, i) => `${i ? "L" : "M"}${X(p[0]).toFixed(1)} ${Y(Math.max(o.ymin, Math.min(o.ymax, p[1]))).toFixed(1)}`).join("");
    s += `<path class="ser" d="${d}" stroke="${ser.color}" ${ser.dash ? `stroke-dasharray="${ser.dash}"` : ""}/>`;
  }
  for (const p of o.points || []) {
    s += `<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="${p.r || 4.5}" fill="${p.fill || "var(--surface)"}" stroke="${p.stroke || "var(--ink)"}" stroke-width="2"><title>${esc(p.label || "")}</title></circle>`;
  }
  s += `<g id="cross" visibility="hidden"><line class="guide" y1="${m.t}" y2="${Y(o.ymin)}"/><circle r="4" fill="var(--ink)" stroke="var(--surface)" stroke-width="2"/></g>`;
  s += `<rect x="${m.l}" y="${m.t}" width="${iw}" height="${ih}" fill="transparent" id="hit"/></svg><div class="ph-tip" hidden></div>`;
  container.innerHTML = s;
  const svg = container.querySelector("svg");
  const tip = container.querySelector(".ph-tip");
  const cross = svg.querySelector("#cross");
  const hit = svg.querySelector("#hit");
  const line = cross.querySelector("line");
  const dot = cross.querySelector("circle");
  const at = (clientX) => {
    const r = svg.getBoundingClientRect();
    const px = ((clientX - r.left) / r.width) * W;
    return Math.max(o.xmin, Math.min(o.xmax, o.xmin + ((px - m.l) / iw) * (o.xmax - o.xmin)));
  };
  const move = (e) => {
    const x = at(e.clientX);
    const info = o.readout(x);
    const px = X(x);
    line.setAttribute("x1", px);
    line.setAttribute("x2", px);
    cross.setAttribute("visibility", "visible");
    if (o.yAt) {
      dot.setAttribute("cx", px);
      dot.setAttribute("cy", Y(o.yAt(x)));
      dot.style.display = "";
    } else dot.style.display = "none";
    tip.innerHTML = info;
    tip.hidden = false;
    const left = px > W / 2 ? px - tip.offsetWidth - 10 : px + 10;
    tip.style.left = `${Math.max(0, left)}px`;
    tip.style.top = `${m.t + 8}px`;
  };
  hit.addEventListener("pointermove", move);
  hit.addEventListener("pointerdown", (e) => {
    move(e);
    if (o.onPick) o.onPick(at(e.clientX));
  });
  hit.addEventListener("pointerleave", () => {
    cross.setAttribute("visibility", "hidden");
    tip.hidden = true;
  });
  return { X, Y };
}

// ---- Buffer ---------------------------------------------------------------------------------

const pairSel = $("#buf-pair");
pairSel.innerHTML = BUFFERS.map((b) => `<option value="${b.id}">${b.label}</option>`).join("");
pairSel.value = "acetate";

function currentPair() {
  return BUFFERS.find((b) => b.id === pairSel.value);
}

function updatePairLabels() {
  const p = currentPair();
  $("#buf-acid-label").textContent = `${p.acid} (acid form)`;
  $("#buf-base-label").textContent = `${p.base} (base form)`;
}

function setBufferMode(m) {
  bufferMode = m;
  $$("#buffer-modes button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.bmode === m)));
  $("#buf-find").hidden = m !== "find";
  $("#buf-design").hidden = m !== "design";
}

function formulaOf(name) {
  return esc(name).replace(/₂/g, "<sub>2</sub>").replace(/₃/g, "<sub>3</sub>").replace(/₄/g, "<sub>4</sub>");
}

function calcBuffer() {
  if (!updateTemp()) return hideResult();
  setStatus("#buf-status", "");
  const pair = currentPair();
  const pKa = pair.pKas[pair.k];
  const range = `${(pKa - 1).toFixed(2)} to ${(pKa + 1).toFixed(2)}`;
  if (bufferMode === "find") {
    const Ca = +$("#buf-acid").value;
    const Cb = +$("#buf-base").value;
    const V = +$("#buf-vol").value;
    const add = +$("#buf-add").value || 0;
    if ($("#buf-acid").value === "" || $("#buf-base").value === "" || !(Ca >= 0) || !(Cb >= 0) || Ca + Cb === 0) {
      setStatus("#buf-status", "Enter concentrations of the acid and base forms; at least one must be above zero.");
      return hideResult();
    }
    if (!(V > 0)) {
      setStatus("#buf-status", "Enter a volume above zero.");
      return hideResult();
    }
    if (add < 0) {
      setStatus("#buf-status", "The amount added cannot be negative.");
      return hideResult();
    }
    const sys0 = bufferSystem(pair, Ca, Cb);
    const r0 = solveH(sys0, pKw);
    const beta = bufferCapacity(sys0, r0.pH, pKw);
    const rows = [];
    if (Ca > 0 && Cb > 0) rows.push(["Henderson-Hasselbalch estimate", `pH ${(pKa + Math.log10(Cb / Ca)).toFixed(3)}`], ["Base to acid ratio", (Cb / Ca).toPrecision(4)]);
    rows.push(["Exact pH of the buffer", `pH ${fmtPH(r0.pH)}`], ["Buffer capacity β", `${beta.toPrecision(3)} mol L⁻¹ per pH unit`], ["Effective range (pK<sub>a</sub> ± 1)", `pH ${range}`]);
    let pH = r0.pH;
    const copy = [`Buffer: ${textOf(pair.label)}, ${Ca} M acid form, ${Cb} M base form`];
    if (add > 0) {
      const dc = add / 1000 / (V / 1000);
      const sys1 = { ...sys0, species: sys0.species, cations: sys0.cations + (($("#buf-add-kind").value === "base") ? dc : 0), anions: sys0.anions + (($("#buf-add-kind").value === "acid") ? dc : 0) };
      const r1 = solveH(sys1, pKw);
      pH = r1.pH;
      rows.push([`pH after adding ${add} mmol of strong ${$("#buf-add-kind").value}`, `pH ${fmtPH(r1.pH)}`], ["Change in pH", signed(r1.pH - r0.pH)]);
      copy.push(`After adding ${add} mmol strong ${$("#buf-add-kind").value} to ${V} mL: pH ${fmtPH(r1.pH)} (change ${signed(r1.pH - r0.pH)})`);
    }
    const warn = Math.abs(pH - pKa) > 1 ? " The pH is more than one unit from the pK<sub>a</sub>, so the mixture buffers poorly." : "";
    showResult({
      pH,
      title: `${esc(pair.label)}: ${formulaOf(pair.acid)} ${Ca} M, ${formulaOf(pair.base)} ${Cb} M${add > 0 ? `, then ${add} mmol strong ${$("#buf-add-kind").value} in ${V} mL` : ""}`,
      explanation: `The pH comes from the full charge balance, so it stays right at low concentrations where Henderson-Hasselbalch drifts.${warn}`,
      extra: (host) => {
        const t = document.createElement("div");
        t.innerHTML = `<h3 class="ct-h2">Buffer details</h3><div class="ct-table-wrap"><table class="ct-table"><tbody>${rows.map((r) => `<tr><th scope="row">${r[0]}</th><td class="num">${r[1]}</td></tr>`).join("")}</tbody></table></div>`;
        host.appendChild(t);
        const labels = bufferLabels(pair);
        const d = document.createElement("div");
        host.appendChild(d);
        distributionBlock(d, { pKas: pair.pKas, labels, pH: r0.pH, title: "Species in the buffer" });
      },
      copy,
    });
    return;
  }
  // Design
  const target = +$("#buf-target").value;
  const Ct = +$("#buf-total").value;
  const V = +$("#buf-dvol").value;
  if ($("#buf-target").value === "" || !Number.isFinite(target)) {
    setStatus("#buf-status", "Enter a target pH.");
    return hideResult();
  }
  if (!(Ct > 0) || !(V > 0)) {
    setStatus("#buf-status", "Enter a total concentration and a volume above zero.");
    return hideResult();
  }
  const pHat = (f) => solveH(bufferSystem(pair, Ct * (1 - f), Ct * f), pKw).pH;
  let lo = 1e-6;
  let hi = 1 - 1e-6;
  const pLo = pHat(lo);
  const pHi = pHat(hi);
  if (target < pLo || target > pHi) {
    setStatus("#buf-status", `This pair at ${Ct} M only reaches pH ${pLo.toFixed(2)} to ${pHi.toFixed(2)}. Choose a pair with a pKₐ nearer ${target}.`);
    return hideResult();
  }
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (pHat(mid) < target) lo = mid;
    else hi = mid;
  }
  const f = (lo + hi) / 2;
  const Ca = Ct * (1 - f);
  const Cb = Ct * f;
  const sys = bufferSystem(pair, Ca, Cb);
  const beta = bufferCapacity(sys, target, pKw);
  const nA = (Ca * V).toPrecision(4);
  const nB = (Cb * V).toPrecision(4);
  const off = Math.abs(target - pKa) > 1;
  showResult({
    pH: target,
    title: `Design: ${esc(pair.label)}, ${Ct} M total, ${V} mL, target pH ${target}`,
    explanation: `Mix <strong>${nA} mmol</strong> of ${formulaOf(pair.acid)} with <strong>${nB} mmol</strong> of ${formulaOf(pair.base)} and make up to ${V} mL. That is ${(+Ca.toPrecision(4))} M and ${(+Cb.toPrecision(4))} M, a base to acid ratio of ${(Cb / Ca).toPrecision(4)}.${off ? ` The target is more than one unit from the pK<sub>a</sub> (${pKa}); the buffer works, but with little capacity against acid or base on one side.` : ""} Buffer capacity β = ${beta.toPrecision(3)} mol L⁻¹ per pH unit.`,
    extra: (host) => {
      const d = document.createElement("div");
      host.appendChild(d);
      distributionBlock(d, { pKas: pair.pKas, labels: bufferLabels(pair), pH: target, title: "Species in the buffer" });
    },
    copy: [`Mix ${nA} mmol ${textOf(pair.acid)} with ${nB} mmol ${textOf(pair.base)} in ${V} mL (${(+Ca.toPrecision(4))} M and ${(+Cb.toPrecision(4))} M)`],
  });
}

function bufferLabels(pair) {
  const n = pair.pKas.length;
  const labels = [];
  for (let k = 0; k <= n; k++) {
    const charge = pair.z0 - k;
    const c = charge === 0 ? "" : `<sup>${Math.abs(charge) === 1 ? "" : Math.abs(charge)}${charge > 0 ? "+" : MINUS}</sup>`;
    const protons = n - k;
    labels.push((protons === 0 ? "A" : protons === 1 ? "HA" : `H<sub>${protons}</sub>A`) + c);
  }
  return labels;
}

pairSel.addEventListener("change", updatePairLabels);
$$("#buffer-modes button").forEach((b) => b.addEventListener("click", () => setBufferMode(b.dataset.bmode)));
$("#buf-calc").addEventListener("click", () => {
  calcBuffer();
  commitState();
});

// ---- Titration ------------------------------------------------------------------------------

const titCtl = makeSubstanceControls($("#tit-subst"), "tit", ["strong-acid", "weak-acid", "strong-base", "weak-base"], { kind: "weak-acid", name: "acetic" });
let titState = null;

function updateTitrantLabel() {
  const base = ["strong-acid", "weak-acid"].includes(titCtl.kindSel.value);
  $("#tit-titrant-label").textContent = `Titrant concentration (${base ? "strong base, such as NaOH" : "strong acid, such as HCl"})`;
}
titCtl.kindSel.addEventListener("change", updateTitrantLabel);
updateTitrantLabel();

function calcTitration() {
  if (!updateTemp()) return hideResult();
  setStatus("#tit-status", "");
  let spec;
  try {
    spec = titCtl.spec();
  } catch (e) {
    setStatus("#tit-status", e.message);
    return hideResult();
  }
  const C = +$("#tit-conc").value;
  const Va = +$("#tit-vol").value / 1000;
  const Ct = +$("#tit-titrant").value;
  if (!(C > 0) || !(Va > 0) || !(Ct > 0)) {
    setStatus("#tit-status", "Enter an analyte concentration, an analyte volume and a titrant concentration, all above zero.");
    return hideResult();
  }
  const analyte = { ...spec, C, V: Va };
  const titrant = { C: Ct };
  const veq = equivalenceVolumes(analyte, titrant);
  const curve = titrationCurve(analyte, titrant, pKw);
  const weak = !!spec.pKas;
  const pts = curve.points;
  const pHs = pts.map((p) => p.pH);
  const ymin = Math.min(0, Math.floor(Math.min(...pHs)));
  const ymax = Math.max(Math.ceil(pKw), Math.ceil(Math.max(...pHs)));
  const acidAnalyte = spec.kind === "strong-acid" || spec.kind === "weak-acid";
  const at = (v) => titrationSystem(analyte, titrant, v, pKw).pH;
  const lastEq = veq[veq.length - 1];
  const keyRows = [{ name: "Start", v: 0, pH: at(0) }];
  if (weak) {
    veq.forEach((ve, i) => {
      const prev = i ? veq[i - 1] : 0;
      const half = (prev + ve) / 2;
      keyRows.push({ name: spec.pKas.length > 1 ? `Half of step ${i + 1}` : "Half-equivalence", v: half, pH: at(half), half: true });
    });
  }
  veq.forEach((ve, i) => keyRows.push({ name: veq.length > 1 ? `Equivalence ${i + 1}` : "Equivalence", v: ve, pH: at(ve), eq: true }));
  keyRows.push({ name: "10% past the last equivalence", v: lastEq * 1.1, pH: at(lastEq * 1.1) });
  const jumpLo = at(lastEq * 0.999);
  const jumpHi = at(lastEq * 1.001);
  const [a, b] = jumpLo < jumpHi ? [jumpLo, jumpHi] : [jumpHi, jumpLo];
  const good = indicatorsFor(a, b);
  const vmax = curve.vmax;
  titState = { analyte, titrant, curve, veq, ymin, ymax, keyRows, good, a, b, vmax, name: plainLabel(spec) };
  drawIndicatorRanges(good);

  const selectV = (v) => {
    const pH = at(v);
    titState.v = v;
    renderTitrationResult(pH, v, acidAnalyte);
  };
  renderTitrationResult(at(0), 0, acidAnalyte, true);
  void selectV;
}

function renderTitrationResult(pH, v, acidAnalyte, rebuild = true) {
  const t = titState;
  const mL = (x) => (x * 1000).toFixed(2);
  const name = t.name;
  const copy = [
    `Titration of ${t.analyte.V * 1000} mL of ${t.analyte.C} M ${name} with ${t.titrant.C} M ${acidAnalyte ? "strong base" : "strong acid"}`,
    `Equivalence at ${t.veq.map((x) => mL(x) + " mL").join(", ")}`,
    ...t.keyRows.map((r) => `${r.name}: ${mL(r.v)} mL, pH ${fmtPH(r.pH)}`),
    `Suitable indicators: ${t.good.map((i) => i.name).join(", ") || "none in range"}`,
  ];
  showResult({
    pH,
    title: `${esc(name)}, ${t.analyte.C} M, ${t.analyte.V * 1000} mL, titrated with ${t.titrant.C} M ${acidAnalyte ? "strong base" : "strong acid"}. Values below are at <strong id="tit-at">${mL(v)} mL</strong> of titrant.`,
    explanation: `Drag the slider or click the curve to read the pH at any volume. Each point is solved from the full charge balance. The steep part of the curve at the last equivalence point spans pH ${t.a.toFixed(2)} to ${t.b.toFixed(2)} (from 0.1% before to 0.1% after).`,
    extra: rebuild ? (host) => titrationBlock(host, acidAnalyte) : null,
    copy,
  });
  if (!rebuild) return;
}

function titrationBlock(host, acidAnalyte) {
  const t = titState;
  const wrap = document.createElement("div");
  wrap.innerHTML = `<h3 class="ct-h2">Titration curve</h3>
    <div class="ph-chart" id="tit-chart"></div>
    <ul class="ph-legend"><li><i style="border-top-color: var(--nitrogen)"></i>pH</li><li><i style="border-top-color: var(--oxygen); border-top-style: dashed"></i>Equivalence point</li>${t.analyte.pKas ? '<li>Hollow circle: half-equivalence</li>' : ""}</ul>
    <div class="ct-field" style="margin-top: 0.75rem">
      <label class="ct-label" for="tit-slider">Volume of titrant added</label>
      <input class="ph-slider" type="range" id="tit-slider" min="0" max="${t.vmax * 1000}" step="${(t.vmax * 1000) / 800}" value="0" />
    </div>
    <h3 class="ct-h2" style="margin-top: 1.5rem">Key points</h3>
    <div class="ct-table-wrap"><table class="ct-table"><thead><tr><th scope="col">Point</th><th scope="col" class="num">Titrant (mL)</th><th scope="col" class="num">pH</th></tr></thead>
    <tbody>${t.keyRows.map((r) => `<tr><th scope="row">${r.name}</th><td class="num">${(r.v * 1000).toFixed(2)}</td><td class="num">${fmtPH(r.pH)}</td></tr>`).join("")}</tbody></table></div>
    <h3 class="ct-h2" style="margin-top: 1.5rem">Indicators for the last equivalence point</h3>
    <p class="ct-sub" style="margin: 0">${
      t.good.length
        ? t.good.map((i) => `${esc(i.name)} (pH ${i.lo} to ${i.hi}, ${i.from} to ${i.to})`).join("; ") + "."
        : `No common indicator changes inside pH ${t.a.toFixed(2)} to ${t.b.toFixed(2)}. Use a pH meter.`
    }</p>`;
  host.appendChild(wrap);
  const chart = $("#tit-chart", wrap);
  const slider = $("#tit-slider", wrap);
  const at = (v) => titrationSystem(t.analyte, t.titrant, v, pKw).pH;
  const mLtick = (x) => (x * 1000 === Math.round(x * 1000) ? String(Math.round(x * 1000)) : (x * 1000).toFixed(1));
  let marker = 0;
  const draw = () => {
    const vmaxmL = t.vmax * 1000;
    const step = niceStep(vmaxmL / 6);
    const xticks = [];
    for (let x = 0; x <= vmaxmL + 1e-9; x += step) xticks.push(x);
    const geo = plot(chart, {
      xmin: 0, xmax: vmaxmL, ymin: t.ymin, ymax: t.ymax,
      xticks, yticks: range(t.ymin, t.ymax, t.ymax - t.ymin > 12 ? 2 : 1),
      xlabel: "Titrant added (mL)", ylabel: "pH",
      series: [{ name: "pH", color: "var(--nitrogen)", dash: "", pts: t.curve.points.map((p) => [p.V * 1000, p.pH]) }],
      vlines: t.veq.map((v) => ({ x: v * 1000, label: "" })),
      points: [
        ...t.keyRows.filter((r) => r.half).map((r) => ({ x: r.v * 1000, y: r.pH, label: `${r.name}: ${(r.v * 1000).toFixed(2)} mL, pH ${fmtPH(r.pH)}` })),
        ...t.keyRows.filter((r) => r.eq).map((r) => ({ x: r.v * 1000, y: r.pH, fill: "var(--oxygen)", stroke: "var(--surface)", r: 5, label: `${r.name}: ${(r.v * 1000).toFixed(2)} mL, pH ${fmtPH(r.pH)}` })),
      ],
      marks: [{ x: marker, label: `${marker.toFixed(2)} mL` }],
      yAt: (x) => at(x / 1000),
      readout: (x) => `${x.toFixed(2)} mL<br>pH ${fmtPH(at(x / 1000))}`,
      onPick: (x) => set(x),
      aria: `Titration curve of ${t.name}: pH against titrant volume`,
    });
    void geo;
    void mLtick;
  };
  const set = (mL) => {
    marker = Math.max(0, Math.min(t.vmax * 1000, mL));
    slider.value = marker;
    const pH = at(marker / 1000);
    $("#result-ph").textContent = fmtPH(pH);
    $("#result-poh").textContent = fmtPH(pKw - pH);
    $("#result-h").innerHTML = sci(Math.pow(10, -pH), 3).html + " M";
    $("#result-oh").innerHTML = sci(Math.pow(10, -(pKw - pH)), 3).html + " M";
    $("#scale-indicator").style.left = `${Math.max(0, Math.min(14, pH)) / 14 * 100}%`;
    const el = $("#tit-at");
    if (el) el.textContent = `${marker.toFixed(2)} mL`;
    const typeEl = $("#solution-type");
    const mid = pKw / 2;
    const type = Math.abs(pH - mid) < 0.05 ? "neutral" : pH < mid ? "acidic" : "basic";
    typeEl.className = `solution-type ${type}`;
    typeEl.textContent = type === "neutral" ? `Neutral solution (pH ≈ ${mid.toFixed(2)})` : type === "acidic" ? `Acidic solution (pH below ${mid.toFixed(2)})` : `Basic solution (pH above ${mid.toFixed(2)})`;
    draw();
  };
  slider.addEventListener("input", () => set(+slider.value));
  draw();
  observe(chart, draw);
}

function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
}
function range(a, b, step) {
  const out = [];
  for (let x = Math.ceil(a / step) * step; x <= b + 1e-9; x += step) out.push(x);
  return out;
}

$("#tit-calc").addEventListener("click", () => {
  calcTitration();
  commitState();
});

// ---- Reference tables ---------------------------------------------------------------------------

function renderSubstances() {
  const tb = $("#substances-table tbody");
  tb.innerHTML = COMMON.map(
    ([n, p], i) => `<tr><th scope="row" style="font-weight: 500">${esc(n)}</th><td class="num">${p.toFixed(1)}</td><td class="num"><button type="button" class="ct-btn ct-btn--small ph-use" data-i="${i}" aria-label="Convert pH ${p} (${esc(n)})">Convert</button></td></tr>`,
  ).join("");
  $$(".ph-use", tb).forEach((b) => b.addEventListener("click", () => setpH(COMMON[+b.dataset.i][1])));
}

function drawIndicatorRanges(good = []) {
  const hit = new Set(good.map((g) => g.name));
  $("#indicator-table tbody").innerHTML = INDICATORS.map(
    (i) => `<tr><th scope="row" style="font-weight: 500">${esc(i.name)}</th><td class="num">${i.lo} to ${i.hi}</td><td>${i.from}, ${i.to}</td><td><div class="ph-ind-bar" aria-hidden="true"><span class="${hit.has(i.name) ? "hit" : ""}" style="left: ${(i.lo / 14) * 100}%; width: ${((i.hi - i.lo) / 14) * 100}%"></span></div></td></tr>`,
  ).join("");
}

function setpH(p) {
  setPane("convert");
  setConvertMode("ph", false);
  inputEl.value = p;
  calculate();
  card.scrollIntoView({ block: "nearest" });
}

// ---- Running, state and URL --------------------------------------------------------------------

const FIELDS = {
  convert: ["input-value"],
  acid: ["acid-kind", "acid-name", "acid-const", "acid-const-type", "acid-conc", "acid-conc-unit"],
  buffer: ["buf-pair", "buf-acid", "buf-base", "buf-vol", "buf-add", "buf-add-kind", "buf-target", "buf-total", "buf-dvol"],
  titration: ["tit-kind", "tit-name", "tit-const", "tit-const-type", "tit-conc", "tit-vol", "tit-titrant"],
};

function stateParams() {
  const q = new URLSearchParams();
  q.set("tab", activePane);
  if (readTemp() !== 25 && readTemp() !== null) q.set("temp", String(readTemp()));
  if (activePane === "convert") q.set("mode", convertMode);
  if (activePane === "buffer") q.set("task", bufferMode);
  for (const id of FIELDS[activePane]) {
    const el = $("#" + id);
    if (el && el.value !== "" && !el.closest("[hidden]")) q.set(id, el.value);
    else if (el && el.value !== "" && (id.endsWith("-kind") || id.endsWith("-name"))) q.set(id, el.value);
  }
  return q;
}

function commitState() {
  writeParams(Object.fromEntries(stateParams()));
}

function runActive(commit) {
  if (activePane === "convert") calculate();
  else if (activePane === "acid") calcAcid();
  else if (activePane === "buffer") calcBuffer();
  else calcTitration();
  if (commit) commitState();
}

const live = debounce(() => runActive(false), 350);
for (const pane of PANES) {
  const host = $(`#pane-${pane}`);
  host.addEventListener("input", (e) => {
    if (e.target.id === "input-value" || pane !== "convert") live();
  });
  host.addEventListener("change", (e) => {
    if (pane !== "convert" && !e.target.matches("input[type=range]")) live();
  });
}
tempEl.addEventListener("input", () => {
  updateTemp();
  live();
});
for (const id of ["acid-kind", "acid-name", "tit-kind", "tit-name"]) $("#" + id).addEventListener("change", () => live());
for (const pane of ["acid", "titration"]) {
  $(`#pane-${pane}`).addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.matches("input")) {
      runActive(true);
    }
  });
}
$("#acid-calc").addEventListener("click", () => {
  calcAcid();
  commitState();
});
for (const id of ["buf-acid", "buf-base", "buf-vol", "buf-add", "buf-target", "buf-total", "buf-dvol"]) {
  $("#" + id).addEventListener("keydown", (e) => {
    if (e.key === "Enter") runActive(true);
  });
}

function restoreFromUrl() {
  const p = readParams();
  if (!Object.keys(p).length) return false;
  if (p.temp) tempEl.value = p.temp;
  const tab = PANES.includes(p.tab) ? p.tab : "convert";
  setPane(tab);
  if (p.mode && MODES[p.mode]) setConvertMode(p.mode, false);
  if (p.task === "design" || p.task === "find") setBufferMode(p.task);
  // Selectors first, so their dependent lists exist before values are set.
  if (p["acid-kind"]) acidCtl.set(p["acid-kind"], p["acid-name"]);
  if (p["tit-kind"]) titCtl.set(p["tit-kind"], p["tit-name"]);
  for (const id of FIELDS[tab]) {
    if (p[id] != null) {
      const el = $("#" + id);
      if (el) el.value = p[id];
    }
  }
  updatePairLabels();
  updateTitrantLabel();
  return Object.keys(p).some((k) => k !== "tab" && k !== "temp");
}

// Backwards-compatible globals
window.calculate = calculate;
window.setpH = setpH;
window.clearAll = clearAll;
window.copyResults = () => lastResult && copyText(lastResult.text, "Copied the results");

// ---- Start ------------------------------------------------------------------------------------

updateTemp();
setConvertMode("ph");
setBufferMode("find");
updatePairLabels();
renderSubstances();
drawIndicatorRanges();
if (restoreFromUrl()) runActive(false);
refreshIcons();
