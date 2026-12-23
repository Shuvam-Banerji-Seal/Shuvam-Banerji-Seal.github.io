/**
 * periodic-table-page.js: behaviour of pages/tools/periodic-table.html.
 */
import { ELEMENTS, CATEGORIES, LAYOUT, bySymbol, findElement, stateAt, valencePairs, configText, sup } from "./elements.js";
import { $, $$, esc, debounce, readParams, writeParams, copyText, toast, refreshIcons } from "./ui.js";
import { draw as trace, enter, flip, moving, tween } from "../motion-kit.js";

const MINUS = "−";
const CAT = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));
const BLOCK_HUE = { s: 25, p: 215, d: 98, f: 330 };
const STATE_HUE = { solid: 250, liquid: 150, gas: 40 };
const STATE_LABEL = { solid: "Solid", liquid: "Liquid", gas: "Gas" };
const MAX_COMPARE = 4;
const T_MAX = 5000;

const num = (v, d = 2) => String(+v.toFixed(d)).replace("-", MINUS);

// Numeric properties: how to read, show and scale them.
const PROPS = {
  en: { label: "Electronegativity (Pauling)", unit: "", get: (e) => e.en, tile: (v) => v.toFixed(2), show: (v) => v.toFixed(2) },
  mass: { label: "Atomic mass", unit: "u", get: (e) => e.mass, tile: (v) => (v >= 100 ? v.toFixed(1) : v.toFixed(2)), show: (v) => String(+v.toPrecision(6)) },
  density: {
    label: "Density", unit: "g/cm³", log: true, get: (e) => (e.density > 0 ? e.density : null),
    tile: (v) => (v < 0.01 ? v.toExponential(1).replace("e-", "e−") : v >= 100 ? v.toFixed(0) : String(+v.toPrecision(3))),
    show: (v) => String(+v.toPrecision(4)),
  },
  mp: { label: "Melting point", unit: "°C", get: (e) => e.mp, tile: (v) => String(Math.round(v)).replace("-", MINUS), show: (v) => num(v, 2) },
  bp: { label: "Boiling point", unit: "°C", get: (e) => e.bp, tile: (v) => String(Math.round(v)).replace("-", MINUS), show: (v) => num(v, 2) },
  ie: { label: "First ionisation energy", unit: "eV", get: (e) => e.ie, tile: (v) => v.toFixed(2), show: (v) => v.toFixed(3) },
  radius: { label: "Atomic radius", unit: "pm", get: (e) => e.radius, tile: (v) => String(v), show: (v) => String(v) },
  year: {
    label: "Year of discovery", unit: "", get: (e) => e.year, lo: 1700, hi: 2010,
    tile: (v) => (v < 0 ? "ancient" : String(v)), show: (v) => (v < 0 ? "antiquity" : String(v)),
  },
};

const S = {
  by: "category", q: "", cat: "", state: "", T: 298, view: "table", sel: null, cmp: [], sort: { key: "z", dir: 1 },
};

const el = {
  table: $("#periodic-table"),
  search: $("#pt-search"),
  by: $("#color-by"),
  cat: $("#category-filter"),
  state: $("#state-filter"),
  stateLabel: $("#state-label"),
  count: $("#pt-count"),
  legend: $("#pt-legend"),
  list: $("#element-list-view"),
  tableView: $("#table-view"),
  listView: $("#list-view"),
  trend: $("#trend-card"),
};

const tiles = new Map(); // z -> button
const grid = []; // [row][col] -> z
const pos = new Map(); // z -> [row, col]

// ---- Build the table -------------------------------------------------------------------------

function build() {
  const frag = document.createDocumentFragment();
  const axis = (text, r, c, cls = "pt-axis") => {
    const d = document.createElement("div");
    d.className = cls;
    d.textContent = text;
    d.style.gridRow = r;
    d.style.gridColumn = c;
    d.setAttribute("aria-hidden", "true");
    frag.appendChild(d);
  };
  for (let g = 1; g <= 18; g++) axis(g, 1, g + 1);
  for (let p = 1; p <= 7; p++) axis(p, p + 1, 1);
  LAYOUT.forEach((row, ri) => {
    grid[ri] = [];
    row.forEach((z, ci) => {
      grid[ri][ci] = z > 0 ? z : 0;
      if (z === -1 || z === -2) axis(z === -1 ? "57–71" : "89–103", ri + 2, ci + 2, "pt-pointer");
      if (z <= 0) return;
      const e = ELEMENTS[z - 1];
      const b = document.createElement("button");
      b.type = "button";
      b.className = "element";
      b.dataset.z = z;
      b.style.gridRow = ri + 2;
      b.style.gridColumn = ci + 2;
      b.style.setProperty("--c", ci); // for the recolouring, which sweeps along the periods
      b.tabIndex = -1;
      b.setAttribute("aria-pressed", "false");
      b.innerHTML = `<span class="n">${z}</span><span class="s">${e.symbol}</span><span class="v"></span>`;
      pos.set(z, [ri, ci]);
      tiles.set(z, b);
      frag.appendChild(b);
    });
  });
  const readout = document.createElement("div");
  readout.className = "pt-readout";
  readout.id = "pt-readout";
  readout.innerHTML = `<div class="pt-readout-main" aria-hidden="true"></div><button type="button" class="ct-btn ct-btn--small" id="pt-open" hidden>Full details</button>`;
  frag.appendChild(readout);
  el.table.appendChild(frag);
}

// ---- Values and colours ----------------------------------------------------------------------

function propRange(key) {
  const P = PROPS[key];
  const vals = ELEMENTS.map((e) => P.get(e)).filter((v) => v != null);
  const lo = P.lo ?? Math.min(...vals);
  const hi = P.hi ?? Math.max(...vals);
  return { lo, hi };
}

function rampT(key, v) {
  const P = PROPS[key];
  const { lo, hi } = propRange(key);
  if (P.log) return (Math.log10(v) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo));
  return Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
}

function stateOf(e) {
  return stateAt(e, S.T);
}

/** The state filter works at the chosen temperature while the table is coloured by state, else at 25 °C. */
const filterT = () => (S.by === "state" ? S.T : 298.15);

function matchesSearch(e, q) {
  if (/^\d+$/.test(q)) return String(e.z) === q;
  if (e.symbol.toLowerCase().startsWith(q) || e.name.toLowerCase().startsWith(q)) return true;
  if (q.length < 2) return false;
  // Inside a name, or from the start of a word in the category ("gas", "transition").
  return `${e.name} ${e.aliases}`.toLowerCase().includes(q) || (" " + CAT[e.category].label.toLowerCase().replace("-", " ")).includes(" " + q.replace("-", " "));
}

function matches(e) {
  if (S.q && !matchesSearch(e, S.q.toLowerCase())) return false;
  if (S.cat && e.category !== S.cat) return false;
  if (S.state && stateAt(e, filterT()) !== S.state) return false;
  return true;
}

/** The element a search most likely means: an exact symbol, name or number, then the start of a name. */
function bestMatch() {
  if (!S.q) return null;
  const q = S.q.toLowerCase();
  const exact = findElement(q);
  if (exact && matches(exact)) return exact;
  const list = ELEMENTS.filter(matches);
  return list.find((e) => e.name.toLowerCase().startsWith(q)) || list[0] || null;
}

function tileValue(e) {
  if (S.by === "category" || S.by === "block") return e.mass >= 100 ? e.mass.toFixed(1) : e.mass.toFixed(2);
  if (S.by === "state") return STATE_LABEL[stateOf(e)]?.toLowerCase() || "";
  const P = PROPS[S.by];
  const v = P.get(e);
  return v == null ? "–" : P.tile(v);
}

function paint() {
  let shown = 0;
  const states = { solid: 0, liquid: 0, gas: 0, unknown: 0 };
  for (const e of ELEMENTS) {
    const b = tiles.get(e.z);
    const ok = matches(e);
    if (ok) shown++;
    states[stateOf(e) || "unknown"]++;
    b.classList.toggle("dim", !ok);
    b.classList.toggle("cmp", S.cmp.includes(e.z));
    b.setAttribute("aria-pressed", String(S.sel === e.z));
    b.querySelector(".v").textContent = tileValue(e);
    b.classList.remove("ramp", "nodata");
    b.style.removeProperty("--t");
    b.style.removeProperty("--h");
    b.removeAttribute("data-cat");
    if (S.by === "category") {
      b.dataset.cat = e.category;
      if (CAT[e.category].hue !== null) b.style.setProperty("--h", CAT[e.category].hue);
    } else if (S.by === "block") {
      b.dataset.cat = e.block;
      b.style.setProperty("--h", BLOCK_HUE[e.block]);
    } else if (S.by === "state") {
      const st = stateOf(e);
      if (st) {
        b.dataset.cat = st;
        b.style.setProperty("--h", STATE_HUE[st]);
      } else b.classList.add("nodata");
    } else {
      const v = PROPS[S.by].get(e);
      b.classList.add("ramp");
      if (v == null) b.classList.add("nodata");
      else b.style.setProperty("--t", rampT(S.by, v).toFixed(3));
    }
    b.setAttribute("aria-label", labelFor(e));
  }
  const text = [];
  if (S.by === "state") text.push(`At ${S.T} K: ${states.solid} solid, ${states.liquid} liquid, ${states.gas} gas, ${states.unknown} not known.`);
  if (S.q || S.cat || S.state) text.push(`${shown} of 118 elements match.${shown === 0 ? " Try a different search or clear a filter." : ""}`);
  if (note) text.push(note);
  el.count.textContent = text.join(" ");
  el.stateLabel.textContent = S.by === "state" ? `State at ${S.T} K` : "State at 25 °C";
}

let note = ""; // what the last step in temperature did

let recolourTimer = 0;
/** Repaint in new colours, column by column, so the eye follows the trend across each period. */
function recolour() {
  el.table.classList.add("recolour");
  clearTimeout(recolourTimer);
  recolourTimer = setTimeout(() => el.table.classList.remove("recolour"), 900);
}

function labelFor(e) {
  const bits = [`${e.name}, atomic number ${e.z}, ${CAT[e.category].label.toLowerCase()}`];
  if (S.by === "state") bits.push(stateOf(e) ? `${STATE_LABEL[stateOf(e)]} at ${S.T} kelvin` : "state unknown");
  else if (PROPS[S.by]) {
    const v = PROPS[S.by].get(e);
    bits.push(v == null ? `${PROPS[S.by].label} not available` : `${PROPS[S.by].label} ${PROPS[S.by].show(v)} ${PROPS[S.by].unit}`);
  } else bits.push(`mass ${e.mass}`);
  return bits.join(", ");
}

// ---- Legend ----------------------------------------------------------------------------------

function renderLegend() {
  const by = S.by;
  if (by === "category") {
    el.legend.innerHTML = `<div class="pt-legend-cats" role="group" aria-label="Filter by category">${CATEGORIES.filter((c) => c.id !== "unknown")
      .concat(CATEGORIES.filter((c) => c.id === "unknown"))
      .map(
        (c) =>
          `<button type="button" data-cat="${c.id}" aria-pressed="${S.cat === c.id}"><span class="pt-sw ${c.hue === null ? "unknown" : ""}" style="--h: ${c.hue ?? 0}"></span>${c.label}</button>`,
      )
      .join("")}</div>`;
    $$("button[data-cat]", el.legend).forEach((b) =>
      b.addEventListener("click", () => {
        S.cat = S.cat === b.dataset.cat ? "" : b.dataset.cat;
        el.cat.value = S.cat;
        sync();
      }),
    );
  } else if (by === "block") {
    el.legend.innerHTML = `<div class="pt-legend-cats pt-legend-key">${Object.entries(BLOCK_HUE)
      .map(([k, h]) => `<span class="ct-tag" style="display:inline-flex;gap:.5rem;align-items:center"><span class="pt-sw" style="--h:${h}"></span>${k} block</span>`)
      .join("")}</div>`;
  } else if (by === "state") {
    el.legend.innerHTML = `<div class="pt-legend-cats pt-legend-key">${Object.entries(STATE_HUE)
      .map(([k, h]) => `<span class="ct-tag" style="display:inline-flex;gap:.5rem;align-items:center"><span class="pt-sw" style="--h:${h}"></span>${STATE_LABEL[k]}</span>`)
      .join("")}<span class="ct-tag" style="display:inline-flex;gap:.5rem;align-items:center"><span class="pt-sw unknown"></span>Not known</span></div>
      <div class="pt-temp"><label for="temp-range" class="ct-label" style="margin:0">Temperature</label>
      <input type="range" id="temp-range" min="0" max="${T_MAX}" step="1" value="${S.T}" />
      <span class="pt-temp-num"><input type="number" class="ct-input" id="temp-num" min="0" max="${T_MAX}" step="1" inputmode="numeric" aria-label="Temperature in kelvin" /> K</span>
      <output id="temp-out" for="temp-range temp-num"></output>
      <span class="ct-actions"><button type="button" class="ct-btn ct-btn--small" id="temp-down">Cool to the last change</button><button type="button" class="ct-btn ct-btn--small" id="temp-up">Heat to the next change</button></span></div>`;
    const range = $("#temp-range");
    const box = $("#temp-num");
    let stop = () => {};
    const show = () => {
      $("#temp-out").textContent = `${num(S.T - 273.15, 0)} °C`;
      range.value = S.T;
      if (document.activeElement !== box) box.value = S.T;
      $("#temp-up").disabled = !nextChange(1);
      $("#temp-down").disabled = !nextChange(-1);
    };
    const setT = (T, text = "") => {
      const before = ELEMENTS.map(stateOf);
      S.T = Math.round(Math.max(0, Math.min(T_MAX, T)));
      note = text;
      paint();
      show();
      // The tiles that melted, boiled or froze pop in their new colour.
      const changed = ELEMENTS.filter((e, i) => stateOf(e) !== before[i] && matches(e)).map((e) => tiles.get(e.z));
      enter(changed, { y: 0, scale: 0.8, stagger: 0, duration: 340 });
      refreshReadout();
      renderListIfShown();
      writeState();
    };
    show();
    range.addEventListener("input", () => {
      stop();
      setT(+range.value);
    });
    box.addEventListener("input", () => {
      const bad = box.value === "" || box.validity.badInput || +box.value < 0 || +box.value > T_MAX;
      box.removeAttribute("aria-invalid");
      if (bad) box.setAttribute("aria-invalid", "true");
      else {
        stop();
        setT(+box.value);
      }
    });
    box.addEventListener("blur", () => {
      box.value = S.T;
      box.removeAttribute("aria-invalid");
    });
    for (const [id, dir] of [["#temp-up", 1], ["#temp-down", -1]]) {
      $(id).addEventListener("click", () => {
        const c = nextChange(dir);
        if (!c) return;
        stop();
        const from = S.T;
        stop = tween(from, c.T, (T) => setT(T, T === c.T ? c.text : ""), { duration: 450 });
      });
    }
  } else {
    const P = PROPS[by];
    const { lo, hi } = propRange(by);
    const f = (v) => P.show(v) + (P.unit ? " " + P.unit : "");
    el.legend.innerHTML = `<div class="pt-ramp"><span><b>${P.label}</b></span><span>${by === "year" ? "before " : ""}${f(lo)}</span><span class="pt-ramp-bar" role="img" aria-label="Colour scale from low to high"></span><span>${f(hi)}</span>${P.log ? "<span>(log scale)</span>" : ""}<span class="ct-tag">Outlined: no data</span></div>`;
  }
}

// ---- Temperature ------------------------------------------------------------------------------

// Every melting, boiling and sublimation point up to the end of the slider, coldest first.
const CHANGES = ELEMENTS.flatMap((e) => {
  const out = [];
  const add = (c, verbs) => c != null && c + 273.15 <= T_MAX && out.push({ e, K: c + 273.15, verbs });
  if (e.symbol === "He") add(e.bp, ["boils", "condenses"]);
  else if (e.bp != null && e.mp != null && e.bp < e.mp) add(e.bp, ["sublimes", "turns solid"]);
  else {
    add(e.mp, ["melts", "freezes"]);
    if (e.mp != null) add(e.bp, ["boils", "condenses"]);
  }
  return out;
}).sort((a, b) => a.K - b.K);

/** The next change of state above (dir 1) or below (dir -1) the chosen temperature. */
function nextChange(dir) {
  // The slider works in whole kelvins: a change at 301.6 K shows from 302 K.
  const at = (c) => Math.ceil(c.K);
  const first = dir > 0 ? CHANGES.find((c) => at(c) > S.T) : CHANGES.findLast((c) => at(c) <= S.T);
  if (!first) return null;
  const same = CHANGES.filter((c) => at(c) === at(first));
  const verb = (c) => c.verbs[dir > 0 ? 0 : 1];
  return { T: dir > 0 ? at(first) : at(first) - 1, text: same.map((c) => `${c.e.name} ${verb(c)} at ${+c.K.toFixed(1)} K.`).join(" ") };
}

// ---- Readout ----------------------------------------------------------------------------------

let hover = null;
let found = null; // the best match while the reader is searching, until an element is chosen

function refreshReadout() {
  const box = $("#pt-readout .pt-readout-main");
  if (!box) return;
  const z = hover ?? found ?? S.sel;
  $("#pt-open").hidden = !(found ?? S.sel);
  if (!z) {
    box.innerHTML = `<div class="pt-readout-txt"><strong>Hover over an element</strong><p>Or move with the arrow keys. Click to select it.</p></div>`;
    return;
  }
  const e = ELEMENTS[z - 1];
  const P = PROPS[S.by];
  let val = "";
  if (S.by === "state") val = `At ${S.T} K: ${stateOf(e) ? STATE_LABEL[stateOf(e)].toLowerCase() : "not known"}`;
  else if (P) {
    const v = P.get(e);
    val = `${P.label}: ${v == null ? "not available" : P.show(v) + (P.unit ? " " + P.unit : "")}`;
  } else if (S.by === "block") val = `${e.block}-block`;
  box.innerHTML = `<div class="pt-readout-sym" ${e.category === "unknown" ? 'data-cat="unknown"' : `data-cat="${e.category}" style="--h:${CAT[e.category].hue ?? 0}"`}><b>${e.symbol}</b><span>${e.z}</span></div>
    <div class="pt-readout-txt"><strong>${e.name}</strong><p>${CAT[e.category].label}, atomic mass ${e.mass}</p>${val ? `<p class="val">${val}</p>` : ""}<p class="ct-mono">${esc(e.config)}</p></div>`;
}

// ---- Selection and details ---------------------------------------------------------------------

function stateText(e, K = 298.15) {
  const st = stateAt(e, K);
  return st ? STATE_LABEL[st] : "Not known";
}

function positionText(e) {
  const bits = [];
  if (e.group) bits.push(`group ${e.group}`);
  bits.push(`period ${e.period}`, `${e.block}-block`);
  return bits.join(", ");
}

function kelvin(c) {
  return `${(c + 273.15).toFixed(c + 273.15 < 100 ? 1 : 0)} K`;
}

function fillDetails(e) {
  const set = (id, html) => ($("#" + id).innerHTML = html);
  const sym = $("#detail-symbol");
  sym.textContent = e.symbol;
  if (e.category === "unknown") {
    sym.dataset.cat = "unknown";
    sym.style.removeProperty("--h");
  } else {
    sym.dataset.cat = e.category;
    sym.style.setProperty("--h", CAT[e.category].hue ?? 0);
  }
  set("detail-name", esc(e.name));
  set("detail-number", `Atomic number ${e.z}`);
  set("detail-summary", esc(e.summary));
  set("detail-mass", `${e.mass} u${e.radioactive && !e.isotopes.length ? ` <span class="ct-muted ct-small">(mass number of the longest-lived isotope)</span>` : ""}`);
  set("detail-category", esc(CAT[e.category].label));
  set("detail-position", positionText(e));
  const st = stateText(e);
  set("detail-state", st === "Not known" ? '<span class="ct-muted">Not known</span>' : st);
  set("detail-en", e.en == null ? '<span class="ct-muted">Not assigned</span>' : e.en.toFixed(2));
  set("detail-ie", e.ie == null ? '<span class="ct-muted">Not measured</span>' : `${e.ie} eV <span class="ct-muted ct-small">(${(e.ie * 96.485).toFixed(0)} kJ/mol)</span>`);
  set("detail-radius", e.radius == null ? '<span class="ct-muted">Not available</span>' : `${e.radius} pm`);
  set("detail-ox", e.ox ? esc(e.ox) : '<span class="ct-muted">Not established</span>');
  set("detail-mp", e.mp == null ? '<span class="ct-muted">Not known</span>' : `${num(e.mp)} °C <span class="ct-muted ct-small">(${kelvin(e.mp)}${e.symbol === "He" ? ", under pressure" : ""})</span>`);
  set("detail-bp", e.bp == null ? '<span class="ct-muted">Not known</span>' : `${num(e.bp)} °C <span class="ct-muted ct-small">(${kelvin(e.bp)})</span>`);
  set(
    "detail-density",
    e.density > 0 ? `${String(+e.density.toPrecision(4))} g/cm³${stateAt(e, 273.15) === "gas" ? ' <span class="ct-muted ct-small">(gas, 0 °C)</span>' : ""}` : '<span class="ct-muted">Not known</span>',
  );
  set("detail-discovery", e.year < 0 ? "Known since antiquity" : String(e.year));

  // Electron configuration
  set("detail-config", `${esc(configText(e))}${e.predicted ? ' <span class="ct-muted ct-small" style="font-family: var(--font-body)">(predicted)</span>' : ""}`);
  set("detail-config-full", e.z > 2 ? `Full: ${esc(configText(e, { core: false }))}` : "");
  const orbs = valencePairs(e)
    .map(([name, count]) => {
      const l = "spdf".indexOf(name[1]);
      const boxes = 2 * l + 1;
      const cells = Array.from({ length: boxes }, (_, i) => {
        const up = i < count ? 1 : 0;
        const down = count - boxes - i > 0 ? 1 : 0;
        // Hund's rule: one electron in every box first, then the pairs.
        return `<span class="pt-orb" aria-hidden="true">${up ? `<i data-n="${i}">↑</i>` : ""}${down ? `<i data-n="${boxes + i}">↓</i>` : ""}</span>`;
      }).join("");
      return `<div class="pt-orb-group"><div class="pt-orb-boxes" role="img" aria-label="${name}, ${count} electron${count > 1 ? "s" : ""}">${cells}</div><span>${name}${sup(count)}</span></div>`;
    })
    .join("");
  set("detail-orbitals", orbs);
  const shellNames = "KLMNOPQ";
  set("detail-shells", e.shells.map((n, i) => `<span class="pt-shell">${n}<small>${shellNames[i]}</small></span>`).join(""));

  // Isotopes
  const iso = $("#detail-isotopes");
  if (e.isotopes.length) {
    const max = Math.max(...e.isotopes.map((i) => i.abundance));
    iso.innerHTML = `<div class="ct-table-wrap"><table class="ct-table"><thead><tr><th scope="col">Isotope</th><th scope="col" class="num">Abundance</th><th scope="col"><span class="ct-sr">Bar</span></th></tr></thead><tbody>${e.isotopes
      .map(
        (i) =>
          `<tr><th scope="row" style="font-weight: 600">${sup(i.a)}${e.symbol}${i.radioactive ? ' <span class="ct-muted ct-small">radioactive</span>' : ""}</th><td class="num">${i.abundance >= 0.01 ? +i.abundance.toPrecision(4) : i.abundance}%</td><td><div class="pt-iso-bar" aria-hidden="true"><span style="width: ${Math.max(1, (i.abundance / max) * 100)}%"></span></div></td></tr>`,
      )
      .join("")}</tbody></table></div><p class="ct-hint">Natural abundance, atom percent.</p>`;
  } else if (e.longestLived) {
    const [a, t] = e.longestLived;
    iso.innerHTML = `<p style="margin: 0">No stable isotopes and none that occur in useful amounts in nature.</p><p class="ct-hint">Longest-lived known isotope: <strong>${sup(a)}${e.symbol}</strong>${t ? `, half-life about ${t}` : ""}.</p>`;
  } else iso.textContent = "No data.";

  $("#detail-mw").href = `mol-weight.html?f=${encodeURIComponent(e.symbol)}`;
  const cmpBtn = $("#detail-compare");
  const inCmp = S.cmp.includes(e.z);
  cmpBtn.textContent = inCmp ? "Remove from comparison" : "Add to comparison";
  cmpBtn.setAttribute("aria-pressed", String(inCmp));
  $("#detail-prev").disabled = e.z === 1;
  $("#detail-next").disabled = e.z === 118;
}

/** Electrons fill the orbitals in order, and the isotope bars grow to their share. */
function playDetails() {
  const groups = $$("#detail-orbitals .pt-orb-group");
  const order = groups.flatMap((g) => $$("i", g).sort((a, b) => a.dataset.n - b.dataset.n));
  enter(order, { y: -8, stagger: 28, max: 40, duration: 220 });
  $$("#detail-isotopes .pt-iso-bar span").forEach((bar) => {
    const w = parseFloat(bar.style.width);
    tween(0, w, (v) => (bar.style.width = `${v}%`), { duration: 520 });
  });
}

const smooth = () => (moving() ? "smooth" : "auto");
function openDetails() {
  $("#element-details").scrollIntoView({ behavior: smooth(), block: "start" });
  $("#detail-name").focus({ preventScroll: true });
}

function select(z, { focus = false, scroll = false } = {}) {
  const changed = S.sel !== z;
  S.sel = z;
  found = null;
  const e = ELEMENTS[z - 1];
  fillDetails(e);
  $("#element-details").hidden = false;
  if (changed) playDetails();
  // Roving tabindex follows the selection.
  tiles.forEach((b) => (b.tabIndex = -1));
  tiles.get(z).tabIndex = 0;
  if (focus) tiles.get(z).focus({ preventScroll: true });
  paint();
  // The tile's symbol travels to the readout above the table.
  const tile = tiles.get(z);
  let after = false;
  if (changed && S.view === "table") {
    flip(() => [after ? $("#pt-readout .pt-readout-sym") : tile].filter(Boolean), () => {
      refreshReadout();
      after = true;
    }, { key: () => z, duration: 420 });
  } else refreshReadout();
  renderTrend();
  renderListIfShown();
  writeState();
  if (scroll && window.matchMedia("(max-width: 900px)").matches) $("#element-details").scrollIntoView({ behavior: smooth(), block: "start" });
}

// ---- Compare ----------------------------------------------------------------------------------

function toggleCompare(z) {
  const i = S.cmp.indexOf(z);
  if (i >= 0) S.cmp.splice(i, 1);
  else if (S.cmp.length >= MAX_COMPARE) {
    toast(`Compare up to ${MAX_COMPARE} elements. Remove one first.`, "error");
    return;
  } else {
    S.cmp.push(z);
    toast(`${ELEMENTS[z - 1].name} added to the comparison, at the end of the page (${S.cmp.length} of ${MAX_COMPARE}).`);
  }
  paint();
  if (S.sel) fillDetails(ELEMENTS[S.sel - 1]);
  renderCompare();
  writeState();
}

const CMP_ROWS = [
  ["Atomic number", (e) => e.z, null],
  ["Category", (e) => CAT[e.category].label, null],
  ["Position", (e) => positionText(e), null],
  ["Atomic mass (u)", (e) => e.mass, "mass"],
  ["Electronegativity", (e) => e.en, "en"],
  ["First ionisation energy (eV)", (e) => e.ie, "ie"],
  ["Atomic radius (pm)", (e) => e.radius, "radius"],
  ["Density (g/cm³)", (e) => (e.density > 0 ? e.density : null), "density"],
  ["Melting point (°C)", (e) => e.mp, "mp"],
  ["Boiling point (°C)", (e) => e.bp, "bp"],
  ["State at 25 °C", (e) => (stateAt(e, 298.15) ? STATE_LABEL[stateAt(e, 298.15)] : null), null],
  ["Common oxidation states", (e) => e.ox, null],
  ["Electron configuration", (e) => e.config, null],
  ["Discovered", (e) => (e.year < 0 ? "antiquity" : e.year), null],
];

function renderCompare() {
  const card = $("#comparison-card");
  if (!S.cmp.length) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  const els = S.cmp.map((z) => ELEMENTS[z - 1]);
  $("#cmp-chips").innerHTML = els
    .map((e) => `<button type="button" data-z="${e.z}" aria-label="Remove ${esc(e.name)} from the comparison">${e.symbol} ${esc(e.name)} <span aria-hidden="true">×</span></button>`)
    .join("");
  $$("#cmp-chips button").forEach((b) => b.addEventListener("click", () => toggleCompare(+b.dataset.z)));
  const rows = CMP_ROWS.map(([label, get, numeric]) => {
    const vals = els.map(get);
    let hiIdx = -1;
    if (numeric && els.length > 1) {
      const nums = vals.map((v) => (typeof v === "number" ? v : -Infinity));
      const m = Math.max(...nums);
      if (m > -Infinity && nums.filter((x) => x === m).length === 1) hiIdx = nums.indexOf(m);
    }
    return `<tr><th scope="row">${label}</th>${vals
      .map((v, i) => {
        const txt = v == null ? '<span class="ct-muted">n/a</span>' : label === "Electron configuration" ? `<span class="ct-mono" style="font-size:.8125rem">${esc(v)}</span>` : esc(v);
        return `<td class="${i === hiIdx ? "hi" : ""}">${txt}${i === hiIdx ? '<span class="ct-sr"> (highest)</span>' : ""}</td>`;
      })
      .join("")}</tr>`;
  }).join("");
  $("#comparison-grid").innerHTML = `<table class="ct-table pt-cmp"><caption class="ct-sr">Comparison of ${els.map((e) => e.name).join(", ")}</caption><thead><tr><th scope="col">Property</th>${els
    .map((e) => `<th scope="col" style="font-size: 1rem; color: var(--ink)">${e.symbol} <span class="ct-muted" style="font-weight:400">${esc(e.name)}</span></th>`)
    .join("")}</tr></thead><tbody>${rows}</tbody></table>`;
  $("#cmp-note").textContent = els.length === 1 ? "Add another element to compare. In each numeric row the highest value is in bold." : "In each numeric row the highest value is in bold.";
}

$("#clear-comparison").addEventListener("click", () => {
  S.cmp = [];
  paint();
  if (S.sel) fillDetails(ELEMENTS[S.sel - 1]);
  renderCompare();
  writeState();
});
$("#copy-compare").addEventListener("click", () => {
  const els = S.cmp.map((z) => ELEMENTS[z - 1]);
  const lines = [["Property", ...els.map((e) => e.name)].join("\t"), ...CMP_ROWS.map(([label, get]) => [label, ...els.map((e) => get(e) ?? "")].join("\t"))];
  copyText(lines.join("\n"), "Copied the comparison. Paste it into a spreadsheet.");
});

// ---- Trend chart ----------------------------------------------------------------------------------

function niceTicks(lo, hi, n = 5) {
  const span = hi - lo || 1;
  const raw = span / n;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = (raw / p < 1.5 ? 1 : raw / p < 3.5 ? 2 : raw / p < 7.5 ? 5 : 10) * p;
  const out = [];
  for (let x = Math.ceil(lo / step) * step; x <= hi + 1e-9; x += step) out.push(+x.toPrecision(10));
  return out;
}

let trendWidth = 0;
let trendWas = null; // { by, at: element -> height in the plot, 0 to 1 } of the chart on screen

function renderTrend() {
  const card = el.trend;
  const P = PROPS[S.by];
  if (!P || S.by === "year") {
    card.hidden = true;
    trendWas = null;
    return;
  }
  card.hidden = false;
  $("#trend-heading").textContent = `${P.label} by atomic number`;
  $("#trend-sub").textContent = `Each dot is an element. Lines join the elements of one period, so the repeating pattern shows. Point at the chart to read the nearest element, and click to select it.`;
  const host = $("#trend-chart");
  trendWidth = host.clientWidth; // drawn at this width, so the resize watcher need not redraw it
  const W = Math.max(280, host.clientWidth || 700);
  const H = W < 520 ? 260 : 340;
  const m = { l: 56, r: 14, t: 14, b: 40 };
  const iw = W - m.l - m.r;
  const ih = H - m.t - m.b;
  const pts = ELEMENTS.map((e) => ({ e, v: P.get(e) })).filter((p) => p.v != null);
  const vals = pts.map((p) => p.v);
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  const f = P.log ? (v) => Math.log10(v) : (v) => v;
  let flo = f(lo);
  let fhi = f(hi);
  if (!P.log) {
    const pad = (fhi - flo) * 0.05;
    flo -= pad;
    fhi += pad;
  } else {
    flo = Math.floor(flo);
    fhi = Math.ceil(fhi);
  }
  const X = (z) => m.l + ((z - 1) / 117) * iw;
  const Y = (v) => m.t + (1 - (f(v) - flo) / (fhi - flo)) * ih;
  const yticks = P.log ? Array.from({ length: fhi - flo + 1 }, (_, i) => flo + i).map((k) => Math.pow(10, k)) : niceTicks(flo, fhi);
  const yfmt = (v) => (P.log ? (v >= 1 ? String(v) : v.toExponential(0).replace("e-", "e−")) : S.by === "mass" || S.by === "mp" || S.by === "bp" ? String(Math.round(v)).replace("-", MINUS) : String(+v.toPrecision(3)).replace("-", MINUS));
  let s = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(P.label)} plotted against atomic number">`;
  for (const t of yticks) {
    if (f(t) < flo - 1e-9 || f(t) > fhi + 1e-9) continue;
    s += `<line class="grid" x1="${m.l}" x2="${W - m.r}" y1="${Y(t)}" y2="${Y(t)}"/><text x="${m.l - 8}" y="${Y(t) + 4}" text-anchor="end">${yfmt(t)}</text>`;
  }
  for (const z of W < 520 ? [1, 20, 40, 60, 80, 100, 118] : [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 118]) s += `<text x="${X(z)}" y="${H - m.b + 18}" text-anchor="middle">${z}</text>`;
  s += `<line class="axis" x1="${m.l}" x2="${W - m.r}" y1="${m.t + ih}" y2="${m.t + ih}"/><line class="axis" x1="${m.l}" x2="${m.l}" y1="${m.t}" y2="${m.t + ih}"/>`;
  s += `<text x="${m.l + iw / 2}" y="${H - 4}" text-anchor="middle">Atomic number</text>`;
  s += `<text transform="translate(12 ${m.t + ih / 2}) rotate(-90)" text-anchor="middle">${esc(P.label + (P.unit ? " (" + P.unit + ")" : ""))}</text>`;
  const byPeriod = {};
  for (const p of pts) (byPeriod[p.e.period] ||= []).push(p);
  for (const list of Object.values(byPeriod)) {
    const d = list.map((p, i) => `${i ? "L" : "M"}${X(p.e.z).toFixed(1)} ${Y(p.v).toFixed(1)}`).join("");
    s += `<path class="seg" data-z="${list.map((p) => p.e.z).join()}" d="${d}"/>`;
  }
  for (const p of pts) {
    const isSel = p.e.z === S.sel;
    if (!isSel) s += `<circle class="p" data-z="${p.e.z}" cx="${X(p.e.z).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="${S.cmp.includes(p.e.z) ? 5 : 3.5}"/>`;
  }
  const sp = pts.find((p) => p.e.z === S.sel);
  if (sp) s += `<circle class="sel" data-z="${sp.e.z}" cx="${X(sp.e.z).toFixed(1)}" cy="${Y(sp.v).toFixed(1)}" r="6"/><text x="${Math.min(X(sp.e.z) + 9, W - 30)}" y="${Y(sp.v) - 9}" style="fill: var(--ink); font-weight: 600">${sp.e.symbol}</text>`;
  s += `<circle class="near" r="7" visibility="hidden"/><rect class="hit" x="${m.l - 6}" y="${m.t}" width="${iw + 12}" height="${ih}" fill="transparent"/></svg><div class="pt-tip" hidden></div>`;
  host.innerHTML = s;

  // The dots are too close together to aim at, so the nearest one along the axis answers.
  const tip = host.querySelector(".pt-tip");
  const ring = host.querySelector(".near");
  const hit = host.querySelector(".hit");
  const nearest = (ev) => {
    const box = host.querySelector("svg").getBoundingClientRect();
    const z = 1 + (((ev.clientX - box.left) / box.width) * W - m.l) / (iw / 117);
    return pts.reduce((a, b) => (Math.abs(b.e.z - z) < Math.abs(a.e.z - z) ? b : a));
  };
  const point = (ev) => {
    const { e, v } = nearest(ev);
    tip.innerHTML = `${e.symbol} ${esc(e.name)}: ${P.show(v)}${P.unit ? " " + P.unit : ""}`;
    tip.hidden = false;
    const cx = X(e.z);
    ring.setAttribute("cx", cx);
    ring.setAttribute("cy", Y(v));
    ring.setAttribute("visibility", "visible");
    tip.style.left = `${cx > W / 2 ? cx - tip.offsetWidth - 12 : cx + 12}px`;
    tip.style.top = `${Y(v) - 12}px`;
  };
  hit.addEventListener("pointermove", point);
  hit.addEventListener("pointerdown", point);
  hit.addEventListener("pointerleave", () => {
    tip.hidden = true;
    ring.setAttribute("visibility", "hidden");
  });
  hit.addEventListener("click", (ev) => select(nearest(ev).e.z));

  // Another property: every dot moves to its new height. A first chart is traced.
  const at = new Map(pts.map((p) => [p.e.z, (f(p.v) - flo) / (fhi - flo)]));
  const was = trendWas;
  trendWas = { by: S.by, at };
  if (was?.by === S.by) return;
  const dots = $$("circle[data-z]", host);
  const segs = $$("path.seg", host);
  if (!was) {
    trace(segs, { duration: 700, stagger: 60 });
    enter(dots, { y: 0, scale: 0.2, stagger: 7, max: 118, duration: 260 });
    return;
  }
  const y = (z, t) => (m.t + (1 - ((was.at.get(z) ?? 0) + (at.get(z) - (was.at.get(z) ?? 0)) * t)) * ih).toFixed(1);
  const lines = segs.map((p) => p.dataset.z.split(",").map(Number));
  tween(0, 1, (t) => {
    for (const c of dots) c.setAttribute("cy", y(+c.dataset.z, t));
    segs.forEach((p, k) => p.setAttribute("d", lines[k].map((z, i) => `${i ? "L" : "M"}${X(z).toFixed(1)} ${y(z, t)}`).join("")));
  }, { duration: 650 });
}

if (typeof ResizeObserver !== "undefined") {
  new ResizeObserver(() => {
    const w = $("#trend-chart").clientWidth;
    if (w && Math.abs(w - trendWidth) > 1 && !el.trend.hidden) {
      trendWidth = w;
      renderTrend();
    }
  }).observe($("#trend-chart"));
}

// ---- List view -----------------------------------------------------------------------------------------

function listColumns() {
  const cols = [
    { key: "z", label: "No.", num: true, get: (e) => e.z, show: (e) => e.z },
    { key: "symbol", label: "Symbol", get: (e) => e.symbol, show: (e) => e.symbol },
    { key: "name", label: "Name", get: (e) => e.name, show: (e) => e.name, button: true },
    { key: "mass", label: "Atomic mass (u)", num: true, get: (e) => e.mass, show: (e) => e.mass },
    { key: "category", label: "Category", get: (e) => CAT[e.category].label, show: (e) => CAT[e.category].label },
    { key: "group", label: "Group", num: true, get: (e) => e.group, show: (e) => e.group ?? "–" },
    { key: "period", label: "Period", num: true, get: (e) => e.period, show: (e) => e.period },
  ];
  // The property the table is coloured by comes right after the name, so a phone shows it.
  if (PROPS[S.by] && S.by !== "mass") {
    const P = PROPS[S.by];
    cols.splice(3, 0, { key: S.by, label: `${P.label}${P.unit ? " (" + P.unit + ")" : ""}`, num: true, get: (e) => P.get(e), show: (e) => (P.get(e) == null ? "–" : P.show(P.get(e))) });
  }
  if (S.by === "state") cols.splice(3, 0, { key: "state", label: `State at ${S.T} K`, get: (e) => stateOf(e), show: (e) => (stateOf(e) ? STATE_LABEL[stateOf(e)] : "–") });
  return cols;
}

function renderList() {
  const cols = listColumns();
  if (!cols.find((c) => c.key === S.sort.key)) S.sort = { key: "z", dir: 1 };
  const col = cols.find((c) => c.key === S.sort.key);
  // The grid dims what does not match; a list is easier to read when it narrows instead.
  const filtering = !!(S.q || S.cat || S.state);
  const rows = ELEMENTS.filter((e) => !filtering || matches(e)).sort((a, b) => {
    const x = col.get(a);
    const y = col.get(b);
    if (x == null || y == null) return (x == null) - (y == null) || a.z - b.z; // unknown values stay last
    const c = typeof x === "number" ? x - y : String(x).localeCompare(String(y));
    return (c || a.z - b.z) * S.sort.dir;
  });
  el.list.innerHTML = `<caption class="ct-sr">${filtering ? "Elements that match the search and filters" : "All elements"}. Sort by choosing a column heading.</caption><thead><tr>${cols
    .map((c) => `<th scope="col" class="${c.num ? "num" : ""}" aria-sort="${c.key === S.sort.key ? (S.sort.dir > 0 ? "ascending" : "descending") : "none"}"><button type="button" data-sort="${c.key}">${esc(c.label)}</button></th>`)
    .join("")}</tr></thead><tbody>${rows
    .map(
      (e) =>
        `<tr data-z="${e.z}" class="${matches(e) ? "" : "dim"}" data-selected="${S.sel === e.z}">${cols
          .map((c) => `<td class="${c.num ? "num" : ""}">${c.button ? `<button type="button" data-open="${e.z}">${esc(c.show(e))}</button>` : esc(c.show(e))}</td>`)
          .join("")}</tr>`,
    )
    .join("")}</tbody>`;
  $$("button[data-sort]", el.list).forEach((b) =>
    b.addEventListener("click", () => {
      S.sort = { key: b.dataset.sort, dir: S.sort.key === b.dataset.sort ? -S.sort.dir : 1 };
      flip(() => $$("tbody tr", el.list), renderList, { key: (tr) => tr.dataset.z });
      $(`button[data-sort="${b.dataset.sort}"]`, el.list).focus({ preventScroll: true });
    }),
  );
  $$("button[data-open]", el.list).forEach((b) => b.addEventListener("click", () => select(+b.dataset.open, { scroll: true })));
}

function renderListIfShown() {
  if (S.view !== "list") return;
  const open = el.list.contains(document.activeElement) ? document.activeElement.dataset.open : null;
  renderList();
  if (open) $(`button[data-open="${open}"]`, el.list)?.focus({ preventScroll: true });
}

function setView(v) {
  S.view = v;
  $("#view-table").setAttribute("aria-pressed", String(v === "table"));
  $("#view-list").setAttribute("aria-pressed", String(v === "list"));
  el.tableView.hidden = v !== "table";
  el.listView.hidden = v !== "list";
  if (v === "list") renderList();
  writeState();
}

// ---- State, URL, wiring ---------------------------------------------------------------------------------

// Dragging a slider would write the address on every step, and browsers limit how often that may happen.
const writeState = debounce(() => saveState(), 200);
function saveState() {
  writeParams({
    el: S.sel ? ELEMENTS[S.sel - 1].symbol : "",
    cmp: S.cmp.map((z) => ELEMENTS[z - 1].symbol).join(","),
    by: S.by === "category" ? "" : S.by,
    cat: S.cat,
    state: S.state,
    q: S.q,
    T: S.by === "state" && S.T !== 298 ? S.T : "",
    // A narrow screen opens in the list by default, so choosing the table has to be remembered.
    view: S.view === "list" ? "list" : window.matchMedia("(max-width: 700px)").matches ? "table" : "",
  });
}

function sync() {
  note = "";
  renderLegend();
  paint();
  refreshReadout();
  renderTrend();
  renderListIfShown();
  writeState();
}

el.by.addEventListener("change", () => {
  S.by = el.by.value;
  recolour();
  sync();
});
el.cat.addEventListener("change", () => {
  S.cat = el.cat.value;
  sync();
});
el.state.addEventListener("change", () => {
  S.state = el.state.value;
  sync();
});
el.search.addEventListener("input", () => {
  S.q = el.search.value.trim();
  found = bestMatch()?.z ?? null;
  paint();
  refreshReadout();
  renderListIfShown();
  writeState();
});
el.search.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    const best = bestMatch();
    if (best) select(best.z, { focus: S.view === "table", scroll: true });
  } else if (e.key === "Escape" && el.search.value) {
    el.search.value = "";
    S.q = "";
    found = null;
    paint();
    refreshReadout();
    renderListIfShown();
    writeState();
  }
});
$("#view-table").addEventListener("click", () => setView("table"));
$("#view-list").addEventListener("click", () => setView("list"));

el.table.addEventListener("click", (ev) => {
  if (ev.target.closest("#pt-open")) {
    if (found) select(found);
    openDetails();
    return;
  }
  const b = ev.target.closest("button.element");
  if (!b) return;
  const z = +b.dataset.z;
  if (ev.shiftKey || ev.ctrlKey || ev.metaKey) {
    toggleCompare(z);
    return;
  }
  if (z === S.sel) openDetails(); // a second click asks for more
  else select(z, { scroll: true });
});
$("#detail-back").addEventListener("click", () => {
  $("#table-heading").closest("section").scrollIntoView({ behavior: smooth(), block: "start" });
  (S.view === "table" ? tiles.get(S.sel) : $(`button[data-open="${S.sel}"]`, el.list))?.focus({ preventScroll: true });
});
el.table.addEventListener("pointerover", (ev) => {
  const b = ev.target.closest("button.element");
  hover = b ? +b.dataset.z : null;
  refreshReadout();
});
el.table.addEventListener("pointerleave", () => {
  hover = null;
  refreshReadout();
});
el.table.addEventListener("focusin", (ev) => {
  const b = ev.target.closest("button.element");
  if (!b) return;
  hover = +b.dataset.z;
  tiles.forEach((t) => (t.tabIndex = -1));
  b.tabIndex = 0;
  refreshReadout();
});
el.table.addEventListener("focusout", () => {
  hover = null;
  refreshReadout();
});
el.table.addEventListener("keydown", (ev) => {
  const b = ev.target.closest("button.element");
  if (!b) return;
  const z = +b.dataset.z;
  const [r, c] = pos.get(z);
  const dirs = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] };
  if (dirs[ev.key]) {
    ev.preventDefault();
    let [rr, cc] = [r, c];
    const [dr, dc] = dirs[ev.key];
    for (let i = 0; i < 20; i++) {
      rr += dr;
      cc += dc;
      if (rr < 0 || rr >= grid.length || cc < 0 || cc > 17) return;
      const t = grid[rr]?.[cc];
      if (t > 0) {
        tiles.get(t).focus();
        return;
      }
    }
  } else if (ev.key === "Home" || ev.key === "End") {
    ev.preventDefault();
    const row = grid[r].filter((t) => t > 0);
    tiles.get(ev.key === "Home" ? row[0] : row[row.length - 1]).focus();
  } else if (ev.key === "c" || ev.key === "C") {
    ev.preventDefault();
    toggleCompare(z);
  }
});

$("#detail-prev").addEventListener("click", () => S.sel > 1 && select(S.sel - 1));
$("#detail-next").addEventListener("click", () => S.sel < 118 && select(S.sel + 1));
$("#detail-compare").addEventListener("click", () => S.sel && toggleCompare(S.sel));
$("#detail-link").addEventListener("click", () => {
  saveState();
  copyText(location.href, "Copied the link");
});

// ---- Start ---------------------------------------------------------------------------------------------

function restore() {
  const p = readParams();
  if (p.by && (PROPS[p.by] || ["block", "state"].includes(p.by))) S.by = p.by;
  if (p.cat && (CAT[p.cat] || p.cat === "")) S.cat = p.cat;
  if (["solid", "liquid", "gas"].includes(p.state)) S.state = p.state;
  if (p.q) S.q = p.q;
  if (p.T && +p.T >= 0 && +p.T <= T_MAX) S.T = Math.round(+p.T);
  const toZ = (sym) => bySymbol(sym)?.z ?? null;
  S.cmp = (p.cmp || "").split(",").map(toZ).filter(Boolean).slice(0, MAX_COMPARE);
  const selZ = p.el ? toZ(p.el) || (/^\d+$/.test(p.el) && +p.el >= 1 && +p.el <= 118 ? +p.el : null) : null;
  S.view = p.view === "list" || (!p.view && window.matchMedia("(max-width: 700px)").matches) ? "list" : "table";
  el.by.value = S.by;
  el.cat.value = S.cat;
  el.state.value = S.state;
  el.search.value = S.q;
  if (!selZ) found = bestMatch()?.z ?? null;
  renderLegend();
  paint();
  refreshReadout();
  renderCompare();
  renderTrend();
  if (selZ) {
    S.sel = selZ;
    fillDetails(ELEMENTS[selZ - 1]);
    $("#element-details").hidden = false;
    tiles.get(selZ).tabIndex = 0;
    paint();
    refreshReadout();
    renderTrend();
  } else tiles.get(1).tabIndex = 0;
  setView(S.view);
}

build();
restore();
refreshIcons();
