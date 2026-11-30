/**
 * mol-weight-page.js: behaviour of pages/tools/mol-weight.html.
 */
import {
  parseFormula, FormulaError, molarMass, breakdown, hillHTML, hillFormula, empiricalAtoms,
  toHTML, toMhchem, toUnicode, suggestCase,
} from "./formula.js";
import { bySymbol, CATEGORIES } from "./elements.js";
import { $, esc, sci, debounce, readStore, writeStore, readParams, writeParams, copyText, download, toast, refreshIcons } from "./ui.js";

const AVOGADRO = 6.02214076e23;
const HISTORY_KEY = "mwHistory";
const PREF_KEY = "mwDecimals";

const EXAMPLES = {
  common: ["H2O", "NaCl", "C6H12O6", "H2SO4", "CaCO3", "C2H5OH", "CH3COOH", "C12H22O11", "C9H8O4", "C8H10N4O2", "Ca(OH)2", "Fe2(SO4)3", "(NH4)2SO4"],
  hydrates: ["CuSO4.5H2O", "Na2CO3.10H2O", "Na2S2O3.5H2O", "Al2(SO4)3.18H2O", "MgSO4.7H2O", "FeSO4.7H2O", "CaSO4.2H2O", "CaSO4.0.5H2O"],
  ions: ["SO4^2-", "NH4+", "MnO4-", "Cr2O7^2-", "[Fe(CN)6]^4-", "K4[Fe(CN)6]", "[Cu(NH3)4]SO4", "D2O"],
};

// CPK atom colours (data colours, the scheme molecular viewers use). Other elements
// take a colour from their periodic-table category.
const CPK = {
  H: "#D9DDE3", C: "#909090", N: "#3050F8", O: "#FF0D0D", F: "#90E050", Na: "#AB5CF2", Mg: "#8AFF00",
  P: "#FF8000", S: "#FFE830", Cl: "#1FF01F", K: "#8F40D4", Ca: "#3DFF00", Fe: "#E06633", Cu: "#C88033",
  Zn: "#7D80B0", Br: "#A62929", I: "#940094", D: "#D9DDE3", T: "#D9DDE3",
};

function colourFor(sym) {
  if (CPK[sym]) {
    const n = parseInt(CPK[sym].slice(1), 16);
    const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
    return { bg: CPK[sym], fg: lum > 0.55 ? "#1A1D22" : "#FFFFFF" };
  }
  const el = bySymbol(sym);
  const cat = CATEGORIES.find((c) => c.id === el?.category);
  const hue = cat?.hue ?? 250;
  return { bg: `oklch(${0.7 + ((el?.z || 0) % 3) * 0.05} 0.11 ${hue})`, fg: "#1A1D22" };
}

const el = {
  input: $("#formula-input"),
  status: $("#formula-status"),
  suggest: $("#formula-suggest"),
  card: $("#result-card"),
  formula: $("#result-formula"),
  hill: $("#hill-formula"),
  emp: $("#empirical-formula"),
  charge: $("#charge-info"),
  mw: $("#result-mw"),
  note: $("#mw-note"),
  bars: $("#composition-bars"),
  table: $("#composition-table"),
  decimals: $("#decimals"),
  hCard: $("#history-card"),
  hList: $("#history-list"),
  mass: $("#conv-mass"),
  massUnit: $("#conv-mass-unit"),
  mol: $("#conv-mol"),
  molUnit: $("#conv-mol-unit"),
  count: $("#conv-count"),
  solConc: $("#sol-conc"),
  solConcUnit: $("#sol-conc-unit"),
  solVol: $("#sol-vol"),
  solVolUnit: $("#sol-vol-unit"),
  solOut: $("#sol-out"),
};

let current = null; // { parsed, atoms, mw, rows, input }
let history = readStore(HISTORY_KEY, []);
if (!Array.isArray(history)) history = [];
history = history.filter((h) => h && typeof h.formula === "string").slice(0, 20);

const dp = () => +el.decimals.value || 3;
const fmtMass = (x) => x.toFixed(dp());

// ---- Examples -----------------------------------------------------------------

function renderChips() {
  for (const [key, list] of Object.entries(EXAMPLES)) {
    const host = $("#chips-" + key);
    host.innerHTML = "";
    for (const f of list) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "ct-chip";
      b.dataset.formula = f;
      try {
        b.innerHTML = toHTML(parseFormula(f));
      } catch {
        b.textContent = f;
      }
      b.title = f;
      b.setAttribute("aria-label", f.replace(/\^/g, " charge "));
      b.addEventListener("click", () => setFormula(f));
      host.appendChild(b);
    }
  }
}

// ---- Calculation ----------------------------------------------------------------

function setFormula(f) {
  el.input.value = f;
  run(true);
  el.input.focus({ preventScroll: true });
}

function clearStatus() {
  el.status.textContent = "";
  el.status.removeAttribute("data-kind");
  el.suggest.hidden = true;
  el.suggest.innerHTML = "";
  el.input.removeAttribute("aria-invalid");
}

function showError(err, raw) {
  el.input.setAttribute("aria-invalid", "true");
  el.status.dataset.kind = "error";
  el.status.textContent = "";
  const msg = document.createElement("span");
  msg.textContent = err.message + (err.hint ? " " + err.hint : "");
  el.status.appendChild(msg);
  if (err.index >= 0 && err instanceof FormulaError) {
    // Point at the offending character in the tidied formula.
    const norm = raw.replace(/\s+/g, "");
    if (err.index < norm.length) {
      const pos = document.createElement("span");
      pos.className = "ct-error-pos";
      pos.innerHTML = `${esc(norm.slice(0, err.index))}<b>${esc(norm[err.index])}</b>${esc(norm.slice(err.index + 1))}\n${" ".repeat(err.index)}^`;
      el.status.appendChild(pos);
    }
  }
  el.suggest.innerHTML = "";
  const fixes = suggestCase(raw).slice(0, 4);
  if (fixes.length) {
    const label = document.createElement("span");
    label.className = "ct-muted ct-small";
    label.textContent = "Did you mean";
    el.suggest.appendChild(label);
    for (const f of fixes) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "ct-chip";
      b.innerHTML = toHTML(parseFormula(f));
      b.setAttribute("aria-label", f);
      b.addEventListener("click", () => setFormula(f));
      el.suggest.appendChild(b);
    }
    el.suggest.hidden = false;
  } else el.suggest.hidden = true;
  el.card.style.display = "none";
  current = null;
}

/** commit: true when the user pressed Enter or a button (adds to history and the URL). */
function run(commit) {
  const raw = el.input.value.trim();
  if (!raw) {
    clearStatus();
    el.card.style.display = "none";
    current = null;
    if (commit) writeParams({});
    return;
  }
  let parsed;
  try {
    parsed = parseFormula(raw);
  } catch (e) {
    if (e instanceof FormulaError) {
      showError(e, raw);
      return;
    }
    throw e;
  }
  clearStatus();
  const atoms = parsed.atoms;
  const mw = molarMass(atoms);
  current = { parsed, atoms, mw, rows: breakdown(atoms), input: raw };
  render();
  if (commit) {
    addToHistory(raw, mw);
    writeParams({ f: raw });
  }
}

function render() {
  const { parsed, atoms, mw, rows } = current;
  el.formula.innerHTML = toHTML(parsed);
  el.hill.innerHTML = hillHTML(atoms);
  const emp = empiricalAtoms(atoms);
  const empText = emp && hillFormula(emp) !== hillFormula(atoms) ? hillHTML(emp) : null;
  el.emp.innerHTML = empText ? `Empirical formula: <b>${empText}</b>` : "";
  el.charge.textContent = parsed.charge
    ? `Charge: ${parsed.charge > 0 ? "+" : "−"}${Math.abs(parsed.charge) === 1 ? "" : Math.abs(parsed.charge)}`
    : "";
  el.mw.textContent = fmtMass(mw);
  const radio = rows.filter((r) => bySymbol(r.symbol)?.radioactive);
  el.note.textContent = radio.length
    ? `${radio.map((r) => r.symbol).join(", ")} ${radio.length > 1 ? "have" : "has"} no stable isotope; the longest-lived isotope's mass number is used.`
    : "";

  // Stacked bar: one segment per element, 2px gaps, label inside when it fits.
  el.bars.innerHTML = rows
    .map((r) => {
      const c = colourFor(r.symbol);
      return `<div class="mw-seg" style="flex: ${r.percent} 1 0; background: ${c.bg}; color: ${c.fg}" title="${esc(r.name)}: ${r.percent.toFixed(2)}%">${r.percent >= 6 ? esc(r.symbol) : ""}</div>`;
    })
    .join("");
  el.bars.setAttribute("aria-label", "Mass percent: " + rows.map((r) => `${r.symbol} ${r.percent.toFixed(1)}%`).join(", "));

  updateConvertersFromMass();
  document.title = `${parsed.normalized}: ${fmtMass(mw)} g/mol | Molecular weight calculator`;
  $("#result-formula").setAttribute("aria-label", `${parsed.normalized}, ${fmtMass(mw)} grams per mole`);
  el.card.style.display = "block";
}

function renderTable() {
  const { rows, mw } = current;
  const sample = +el.mass.value * +el.massUnit.value;
  const hasSample = sample > 0;
  const head = `<tr><th scope="col">Element</th><th scope="col" class="num">Atoms</th><th scope="col" class="num mw-hide-sm">Atomic weight</th><th scope="col" class="num">Mass (g/mol)</th><th scope="col" class="num">Mass %</th>${hasSample ? '<th scope="col" class="num">In sample (g)</th>' : ""}</tr>`;
  const body = rows
    .map((r) => {
      const c = colourFor(r.symbol);
      const count = Number.isInteger(r.count) ? r.count : +r.count.toFixed(3);
      return `<tr>
        <th scope="row"><span class="mw-sw" style="background: ${c.bg}" aria-hidden="true"></span><span class="mw-sym">${esc(r.symbol)}</span><span class="ct-muted mw-name">${esc(r.name)}</span></th>
        <td class="num">${count}</td>
        <td class="num mw-hide-sm">${r.aw.toFixed(3)}</td>
        <td class="num">${r.mass.toFixed(dp())}</td>
        <td class="num">${r.percent.toFixed(2)}%</td>
        ${hasSample ? `<td class="num">${fmtSampleMass((r.percent / 100) * sample)}</td>` : ""}
      </tr>`;
    })
    .join("");
  const foot = `<tr><th scope="row">Total</th><td class="num">${rows.reduce((a, r) => a + r.count, 0)}</td><td class="num mw-hide-sm"></td><td class="num"><b>${fmtMass(mw)}</b></td><td class="num"><b>100%</b></td>${hasSample ? `<td class="num"><b>${fmtSampleMass(sample)}</b></td>` : ""}</tr>`;
  el.table.innerHTML = `<table class="ct-table"><caption class="ct-sr">Composition of ${esc(current.parsed.normalized)} by element</caption><thead>${head}</thead><tbody>${body}</tbody><tfoot>${foot}</tfoot></table>`;
}

function fmtSampleMass(g) {
  if (g === 0) return "0";
  return g >= 1e-3 && g < 1e5 ? String(+g.toPrecision(4)) : sciText(g);
}

// ---- Converters --------------------------------------------------------------------

const sciText = (x) => sci(x, 3).text;
const num = (v) => (v === "" || v == null ? NaN : +v);
const clean = (x) => (Number.isFinite(x) ? String(+x.toPrecision(7)) : "");

function updateConvertersFromMass() {
  if (!current) return;
  const g = num(el.mass.value) * +el.massUnit.value;
  if (Number.isFinite(g)) {
    const mol = g / current.mw;
    el.mol.value = clean(mol / +el.molUnit.value);
    el.count.value = clean(mol * AVOGADRO);
  }
  renderTable();
  updateSolution();
}

function onMolInput() {
  if (!current) return;
  const mol = num(el.mol.value) * +el.molUnit.value;
  if (Number.isFinite(mol)) {
    el.mass.value = clean((mol * current.mw) / +el.massUnit.value);
    el.count.value = clean(mol * AVOGADRO);
  } else {
    el.mass.value = "";
    el.count.value = "";
  }
  renderTable();
  updateSolution();
}

function onCountInput() {
  if (!current) return;
  const n = num(el.count.value);
  if (Number.isFinite(n)) {
    const mol = n / AVOGADRO;
    el.mol.value = clean(mol / +el.molUnit.value);
    el.mass.value = clean((mol * current.mw) / +el.massUnit.value);
  } else {
    el.mol.value = "";
    el.mass.value = "";
  }
  renderTable();
  updateSolution();
}

function updateSolution() {
  if (!current) return;
  const c = num(el.solConc.value) * +el.solConcUnit.value;
  const v = num(el.solVol.value) * +el.solVolUnit.value;
  const out = [];
  if (c > 0 && v > 0) {
    const mol = c * v;
    const g = mol * current.mw;
    const shown = g >= 1 ? `${+g.toPrecision(4)} g` : g >= 1e-3 ? `${+(g * 1e3).toPrecision(4)} mg` : `${+(g * 1e6).toPrecision(4)} \u00b5g`;
    out.push(`Weigh <b>${shown}</b> (${+(mol * 1e3).toPrecision(4)} mmol) and make up to the final volume.`);
  } else out.push("Enter a concentration and a volume.");
  const sample = num(el.mass.value) * +el.massUnit.value;
  if (v > 0 && sample > 0) {
    const molarity = sample / current.mw / v;
    out.push(`The mass in the first box, in this volume, is <b>${+molarity.toPrecision(4)} M</b>.`);
  }
  el.solOut.innerHTML = out.join("<br />");
}

// ---- History -----------------------------------------------------------------------

function addToHistory(formula, mw) {
  history = [{ formula, mw: mw.toFixed(4), timestamp: Date.now() }, ...history.filter((h) => h.formula !== formula)].slice(0, 20);
  writeStore(HISTORY_KEY, history);
  renderHistory();
}

function renderHistory() {
  if (!history.length) {
    el.hCard.style.display = "none";
    return;
  }
  el.hCard.style.display = "block";
  el.hList.innerHTML = "";
  history.forEach((item) => {
    const li = document.createElement("li");
    let html;
    let mass = `${item.mw}`;
    try {
      const p = parseFormula(item.formula);
      html = toHTML(p);
      mass = fmtMass(molarMass(p.atoms));
    } catch {
      html = esc(item.formula);
    }
    const load = document.createElement("button");
    load.type = "button";
    load.className = "mw-hload";
    load.innerHTML = `<span class="ct-formula">${html}</span><span class="mw-hmass">${mass} g/mol</span>`;
    load.setAttribute("aria-label", `${item.formula}, ${mass} grams per mole. Load.`);
    load.addEventListener("click", () => setFormula(item.formula));
    const del = document.createElement("button");
    del.type = "button";
    del.className = "mw-hdel";
    del.textContent = "×";
    del.setAttribute("aria-label", `Remove ${item.formula} from history`);
    del.addEventListener("click", () => {
      history = history.filter((h) => h.formula !== item.formula);
      writeStore(HISTORY_KEY, history);
      renderHistory();
    });
    li.append(load, del);
    el.hList.appendChild(li);
  });
}

// ---- Copy and export --------------------------------------------------------------------

function tableRows() {
  return current.rows.map((r) => [r.symbol, r.name, r.count, r.aw.toFixed(3), r.mass.toFixed(dp()), r.percent.toFixed(2)]);
}

$("#copy-btn").addEventListener("click", () => {
  if (!current) return;
  copyText(`${toUnicode(current.parsed)}: ${fmtMass(current.mw)} g/mol`, "Copied the molar mass");
});
$("#copy-table-btn").addEventListener("click", () => {
  if (!current) return;
  const lines = [["Element", "Name", "Atoms", "Atomic weight", "Mass in formula (g/mol)", "Mass %"], ...tableRows(), ["Total", "", "", "", fmtMass(current.mw), "100"]];
  copyText(lines.map((r) => r.join("\t")).join("\n"), "Copied the table. Paste it into a spreadsheet.");
});
$("#csv-btn").addEventListener("click", () => {
  if (!current) return;
  const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const lines = [["Element", "Name", "Atoms", "Atomic weight", "Mass in formula (g/mol)", "Mass %"], ...tableRows(), ["Total", "", "", "", fmtMass(current.mw), "100"]];
  const safe = current.parsed.normalized.replace(/[^A-Za-z0-9+\-]/g, "_");
  download(`molar-mass-${safe}.csv`, lines.map((r) => r.map(q).join(",")).join("\n"), "text/csv");
});
$("#latex-btn").addEventListener("click", () => {
  if (!current) return;
  copyText(toMhchem(current.parsed), "Copied LaTeX (needs the mhchem package)");
});
$("#link-btn").addEventListener("click", () => {
  if (!current) return;
  const url = new URL(location.href);
  url.search = "";
  url.searchParams.set("f", current.input);
  copyText(url.toString(), "Copied the link");
});
$("#clear-btn").addEventListener("click", () => {
  el.input.value = "";
  clearStatus();
  el.card.style.display = "none";
  current = null;
  writeParams({});
  document.title = "Molecular weight calculator | Shuvam Banerji Seal";
  el.input.focus();
});
$("#history-clear").addEventListener("click", () => {
  history = [];
  writeStore(HISTORY_KEY, null);
  renderHistory();
});

// ---- Wiring -----------------------------------------------------------------------------

$("#calc-btn").addEventListener("click", () => run(true));
el.input.addEventListener("keydown", (e) => {
  if (e.key === "Enter") run(true);
});
const showErrorLater = debounce(() => run(false), 700);
el.input.addEventListener("input", () => {
  // Valid input updates at once; an unfinished formula waits before it is called an error.
  const raw = el.input.value.trim();
  if (!raw) return run(false);
  try {
    parseFormula(raw);
    run(false);
    commitLater();
  } catch {
    showErrorLater();
  }
});
// A formula left alone for a moment counts as one the user wanted: keep it in history and the URL.
const commitLater = debounce(() => {
  if (current && el.input.value.trim() === current.input) {
    addToHistory(current.input, current.mw);
    writeParams({ f: current.input });
  }
}, 1600);

el.mass.addEventListener("input", updateConvertersFromMass);
el.massUnit.addEventListener("change", updateConvertersFromMass);
el.mol.addEventListener("input", onMolInput);
el.molUnit.addEventListener("change", onMolInput);
el.count.addEventListener("input", onCountInput);
for (const k of ["solConc", "solConcUnit", "solVol", "solVolUnit"]) el[k].addEventListener("input", updateSolution);

el.decimals.value = String(readStore(PREF_KEY, 3));
if (!["2", "3", "4"].includes(el.decimals.value)) el.decimals.value = "3";
el.decimals.addEventListener("change", () => {
  writeStore(PREF_KEY, +el.decimals.value);
  if (current) render();
  renderHistory();
});

renderChips();
renderHistory();
const initial = readParams().f;
if (initial) {
  el.input.value = initial;
  run(false);
}
refreshIcons();
