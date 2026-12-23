/**
 * balancer-page.js: behaviour of pages/tools/equation-balancer.html.
 */
import { balance, parseEquation, suggestFixes, workingSteps } from "./balance.js";
import { parseFormula, toHTML } from "./formula.js";
import { $, $$, esc, debounce, readParams, writeParams, copyText, bring, refreshIcons } from "./ui.js";
import { enter, flash, roll, shake, tween } from "../motion-kit.js";

const EXAMPLE = "C3H8 + O2 = CO2 + H2O"; // shown until the reader types an equation

const EXAMPLES = {
  basic: [
    ["H2 + O2 = H2O"], ["Fe + O2 = Fe2O3"], ["N2 + H2 = NH3"], ["Al + O2 = Al2O3"], ["KClO3 = KCl + O2"], ["CuSO4.5H2O = CuSO4 + H2O"],
  ],
  combustion: [
    ["CH4 + O2 = CO2 + H2O"], ["C2H6 + O2 = CO2 + H2O"], ["C3H8 + O2 = CO2 + H2O"], ["C4H10 + O2 = CO2 + H2O"],
    ["C6H12O6 + O2 = CO2 + H2O"], ["C2H5OH + O2 = CO2 + H2O"],
  ],
  "acid-base": [
    ["HCl + NaOH = NaCl + H2O"], ["NaOH + H2SO4 = Na2SO4 + H2O"], ["HNO3 + KOH = KNO3 + H2O"],
    ["Ca(OH)2 + H3PO4 = Ca3(PO4)2 + H2O"], ["Al(OH)3 + H2SO4 = Al2(SO4)3 + H2O"], ["H3PO4 + NaOH = Na3PO4 + H2O"],
  ],
  precipitation: [
    ["AgNO3 + NaCl = AgCl + NaNO3"], ["Pb(NO3)2 + KI = PbI2 + KNO3"], ["BaCl2 + Na2SO4 = BaSO4 + NaCl"],
    ["CaCl2 + Na2CO3 = CaCO3 + NaCl"], ["FeCl3 + NaOH = Fe(OH)3 + NaCl"],
  ],
  redox: [
    ["KMnO4 + HCl = KCl + MnCl2 + H2O + Cl2"], ["Fe2O3 + C = Fe + CO2"], ["Cu + HNO3 = Cu(NO3)2 + NO + H2O"],
    ["Cu + HNO3 = Cu(NO3)2 + NO2 + H2O"], ["Zn + HCl = ZnCl2 + H2"], ["Na + Cl2 = NaCl"],
  ],
  ionic: [
    ["Cu + Ag+ = Cu2+ + Ag"], ["Al + Cu2+ = Al3+ + Cu"], ["Ag+ + Cl- = AgCl"], ["Ca2+ + PO4^3- = Ca3(PO4)2"],
    ["Fe3+ + e- = Fe2+"], ["S2O3^2- + I2 = S4O6^2- + I-"], ["Cl2 + OH- = Cl- + ClO3- + H2O"],
  ],
  solution: [
    ["MnO4- + Fe2+ = Mn2+ + Fe3+", "acidic"], ["Cr2O7^2- + Fe2+ = Cr3+ + Fe3+", "acidic"], ["MnO4- + C2O4^2- = Mn2+ + CO2", "acidic"],
    ["MnO4- + I- = MnO2 + I2", "basic"], ["ClO- + CrO2- = Cl- + CrO4^2-", "basic"], ["Zn + NO3- = Zn2+ + NH4+", "acidic"],
  ],
};

const el = {
  input: $("#equation-input"),
  status: $("#eq-status"),
  fixes: $("#eq-fixes"),
  example: $("#eq-example"),
  card: $("#result-card"),
  eq: $("#balanced-equation"),
  notes: $("#eq-notes"),
  verify: $("#verification-table"),
  stoich: $("#stoich-table"),
  stoichNote: $("#stoich-note"),
  steps: $("#steps-content"),
  chips: $("#example-buttons"),
};

let medium = "neutral";
let category = "basic";
let result = null;
let chosen = 0;
let lastInput = "";
let failed = ""; // the last text that got an error message
let isExample = false;

// ---- Examples and controls -------------------------------------------------------

function prettyEquation(text) {
  const p = parseEquation(text);
  if (p.errors.length) return text;
  const side = (s) => p.species.filter((x) => x.side === s).map((x) => x.unicode + (x.state ? `(${x.state})` : "")).join(" + ");
  return `${side("L")} → ${side("R")}`;
}

function renderExamples() {
  el.chips.innerHTML = "";
  for (const [eq, med] of EXAMPLES[category]) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ct-chip";
    b.textContent = prettyEquation(eq);
    b.setAttribute("aria-label", eq);
    b.addEventListener("click", () => {
      setMedium(med || "neutral");
      el.input.value = eq;
      run(true);
    });
    el.chips.appendChild(b);
  }
}

function setCategory(c) {
  category = c;
  $$(".category-btn").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.category === c)));
  renderExamples();
}

function setMedium(m) {
  medium = m;
  $$("#medium-seg button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.medium === m)));
}

$$(".category-btn").forEach((b) => b.addEventListener("click", () => setCategory(b.dataset.category)));
$$("#medium-seg button").forEach((b) =>
  b.addEventListener("click", () => {
    setMedium(b.dataset.medium);
    if (el.input.value.trim()) run(true);
  }),
);

// ---- Balancing -------------------------------------------------------------------

function showErrors(errors) {
  el.status.dataset.kind = "error";
  const hints = new Set(); // the same advice for three species is said once
  el.status.innerHTML = errors
    .map((e) => {
      const hint = e.hint && !hints.has(e.hint) ? ` <span class="ct-muted">${esc(e.hint)}</span>` : "";
      hints.add(e.hint);
      return `<div>${esc(e.message)}${hint}</div>`;
    })
    .join("");
  el.input.setAttribute("aria-invalid", "true");
}

function clearStatus() {
  el.status.textContent = "";
  el.status.removeAttribute("data-kind");
  el.input.removeAttribute("aria-invalid");
  el.fixes.hidden = true;
  el.fixes.innerHTML = "";
}

/** Offer changes that make the equation balance. Each one has been checked. Returns their kind. */
function showFixes(text) {
  const fixes = suggestFixes(text, medium);
  if (!fixes.length) return null;
  const speciesHTML = (f) => (f === "e-" ? "e<sup>−</sup>" : f.split(" + ").map((x) => toHTML(parseFormula(x))).join(" + "));
  const label = (f) => {
    if (f.kind === "medium") return `Balance in ${f.medium} solution`;
    if (f.kind === "add") return `Add ${speciesHTML(f.add)} on the ${f.side === "R" ? "right" : "left"}`;
    if (f.kind === "combustion") return `Complete combustion: ${esc(prettyEquation(f.eq))}`;
    return esc(prettyEquation(f.eq));
  };
  const lead = document.createElement("span");
  lead.textContent = fixes[0].kind === "case" ? "Did you mean" : fixes.length > 1 ? "Each of these balances:" : "This balances:";
  el.fixes.append(lead);
  for (const f of fixes) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ct-chip";
    b.innerHTML = label(f);
    b.addEventListener("click", () => {
      setMedium(f.medium);
      el.input.value = f.eq;
      run(true);
      el.input.focus({ preventScroll: true });
    });
    el.fixes.append(b);
  }
  el.fixes.hidden = false;
  enter(el.fixes.children, { y: 6 });
  return fixes[0].kind;
}

function hideResult() {
  el.card.style.display = "none";
  result = null;
  isExample = false;
}

/**
 * Balance what is typed. explicit: the reader pressed a button or Enter.
 * quiet: still typing, so an unfinished equation is not called an error yet.
 */
function run(explicit, quiet = false) {
  const text = el.input.value.trim();
  if (quiet && text && text === failed) return; // Enter has already said what is wrong
  clearStatus();
  failed = "";
  if (!text) {
    if (!isExample) hideResult();
    if (explicit) {
      showErrors([{ message: "Enter an equation, for example H2 + O2 = H2O." }]);
      shake(el.input);
      el.input.focus();
    }
    writeParams({});
    return;
  }
  const r = balance(text, { medium });
  if (!r.ok) {
    if (quiet) return;
    failed = text;
    hideResult();
    const kind = showFixes(text);
    showErrors(
      kind === "case" && r.errors ? [{ message: "Check the capital letters.", hint: "Co is cobalt, CO is carbon monoxide." }] : r.errors || [{ message: r.error }],
    );
    if (explicit) {
      shake(el.input);
      bring(kind ? el.fixes : el.status, 120);
    }
    return;
  }
  const changed = !result || isExample || lastInput !== text || result.medium !== medium;
  const from = changed ? typedCoefs(r) : null;
  result = r;
  chosen = 0;
  lastInput = text;
  isExample = false;
  show(from);
  if (explicit) {
    writeParams({ eq: text, medium: medium === "neutral" ? "" : medium });
    bring(el.card);
  }
}

/** The coefficients the reader typed (1 where there was none, 0 for species the solution adds). */
function typedCoefs(r) {
  return r.species.map((sp) => {
    if (sp.helper) return 0;
    const [n, d = 1] = (sp.given || "1").split("/").map(Number);
    return n / d || 0;
  });
}

function effective(coefs = result.renderedAll[chosen].coefs) {
  // Per species: coefficient, and the side it ends up on (helpers may move).
  return result.species.map((sp, i) => {
    let c = coefs[i];
    let side = sp.side;
    if (sp.helper && c < 0) {
      c = -c;
      side = side === "L" ? "R" : "L";
    }
    return { sp, coef: c, side };
  });
}

/** Fill the result card. `from`: coefficients to animate from, or null for no motion. */
function show(from = null) {
  const all = result.renderedAll;
  const cur = all[chosen];
  el.example.hidden = !isExample;
  el.eq.innerHTML = cur.rendered.html;
  el.eq.setAttribute("role", "img");
  el.eq.setAttribute("aria-label", cur.rendered.unicode);

  const notes = [];
  if (result.alreadyBalanced) notes.push("<strong>This equation was already balanced.</strong>");
  for (const n of result.notes) notes.push(esc(n));
  if (result.species.some((s) => s.given) && !result.alreadyBalanced) {
    notes.push("Coefficients you typed were ignored and recalculated.");
  }
  if (all.length > 1 || result.nullity > 1) {
    const forms = all
      .map(
        (f, i) =>
          `<li><button type="button" data-form="${i}" aria-pressed="${i === chosen}">${f.rendered.unicode}</button></li>`,
      )
      .join("");
    const alt = result.alternatives.length
      ? ` It is a combination of ${result.alternatives.length} independent reactions, for example ${result.alternatives.map((a) => esc(a)).join(" and ")}.`
      : "";
    notes.push(
      `<strong>More than one balanced form exists.</strong> These species can react in ${result.nullity} independent ways.${alt} ${result.peroxide ? "The first one counts one O<sub>2</sub> for each H<sub>2</sub>O<sub>2</sub>, as when an oxidant such as permanganate reacts with peroxide" : "The smallest is shown first"}; pick the form that matches your chemistry.<ul class="eb-forms">${forms}</ul>`,
    );
  }
  el.notes.innerHTML = notes.map((n) => `<li>${n}</li>`).join("");
  el.notes.style.display = notes.length ? "grid" : "none";
  $$("#eq-notes button[data-form]").forEach((b) =>
    b.addEventListener("click", () => {
      if (chosen === +b.dataset.form) return;
      const before = result.renderedAll[chosen].coefs;
      chosen = +b.dataset.form;
      show(before);
      $(`#eq-notes button[data-form="${chosen}"]`).focus({ preventScroll: true });
    }),
  );

  renderCheck();
  renderStoich();
  renderWorking();
  el.card.style.display = "block";
  if (from) showChange(from);
}

const show4 = (x) => String(+x.toFixed(2));

/** The coefficients turn to their new values, and the atom counts of the two sides meet. */
function showChange(from) {
  const now = result.renderedAll[chosen].coefs;
  $$(".coef", el.eq).forEach((c) => {
    const was = Math.abs(from[+c.dataset.i]);
    const text = c.textContent;
    c.textContent = was === 1 || was === 0 ? "" : show4(was);
    roll(c, text);
  });
  const before = countRows(effective(from));
  const after = countRows(effective(now));
  const top = Math.max(1, ...after.map((r) => Math.max(Math.abs(r.left), Math.abs(r.right))));
  $$("tr[data-row]", el.verify).forEach((tr, k) => {
    const a = before[k];
    const b = after[k];
    const [left, right] = $$("td.num", tr);
    for (const [cell, was] of [[left, a.left], [right, a.right]]) {
      const text = cell.textContent;
      cell.textContent = signedCount(+show4(was), a.label);
      roll(cell, text);
    }
    if (Math.abs(a.left - a.right) > 1e-9) flash($("td:last-child", tr));
    const [barL, barR] = $$(".eb-pair span", tr);
    if (!barL) return;
    const w = (x) => Math.min(1, Math.abs(x) / top);
    tween(0, 1, (t) => {
      barL.style.setProperty("--w", w(a.left + (b.left - a.left) * t));
      barR.style.setProperty("--w", w(a.right + (b.right - a.right) * t));
    }, { duration: 700 });
  });
}

const signedCount = (n, label) => (label === "charge" ? (n > 0 ? "+" + n : n < 0 ? "−" + Math.abs(n) : "0") : String(n));

/** Atoms of each element, and the net charge, on each side. */
function countRows(eff) {
  return result.labels.map((label) => {
    let left = 0;
    let right = 0;
    for (const { sp, coef, side } of eff) {
      const v = label === "charge" ? sp.charge : sp.atoms[label] || 0;
      if (side === "L") left += coef * v;
      else right += coef * v;
    }
    return { label, left, right };
  });
}

function renderCheck() {
  const eff = effective();
  const rows = countRows(eff);
  let massL = 0;
  let massR = 0;
  for (const { sp, coef, side } of eff) (side === "L" ? (massL += coef * sp.mass) : (massR += coef * sp.mass));
  const top = Math.max(1, ...rows.map((r) => Math.max(Math.abs(r.left), Math.abs(r.right))));
  const bar = (n) => `<span style="--w: ${Math.abs(n) / top}"></span>`;
  const body = rows
    .map((r) => {
      const ok = r.left === r.right;
      return `<tr data-row><th scope="row">${r.label === "charge" ? "Net charge" : esc(r.label)}</th><td class="num">${signedCount(r.left, r.label)}</td><td class="eb-bars" aria-hidden="true"><div class="eb-pair">${bar(r.left)}${bar(r.right)}</div></td><td class="num">${signedCount(r.right, r.label)}</td><td class="${ok ? "eb-ok" : "eb-bad"}">${ok ? "Yes" : "No"}</td></tr>`;
    })
    .join("");
  const hasMass = massL > 0 && massR > 0;
  const massRow = hasMass
    ? `<tr><th scope="row">Mass (g/mol)</th><td class="num">${massL.toFixed(3)}</td><td class="eb-bars" aria-hidden="true"></td><td class="num">${massR.toFixed(3)}</td><td class="${Math.abs(massL - massR) < 0.005 ? "eb-ok" : "eb-bad"}">${Math.abs(massL - massR) < 0.005 ? "Yes" : "No"}</td></tr>`
    : "";
  el.verify.innerHTML = `<table class="ct-table"><caption class="ct-sr">Atoms and charge on each side</caption><thead><tr><th scope="col">Element</th><th scope="col" class="num">Reactants</th><td class="eb-bars" aria-hidden="true"></td><th scope="col" class="num">Products</th><th scope="col">Equal</th></tr></thead><tbody>${body}${massRow}</tbody></table>`;
}

// ---- Limiting reagent -------------------------------------------------------------------

function renderStoich() {
  const eff = effective();
  // Choosing another balanced form keeps the amounts already typed.
  const typed = el.stoich.dataset.eq === result.rendered.text ? Object.fromEntries($$("input[data-stoich]", el.stoich).map((i) => [i.dataset.stoich, i.value])) : {};
  el.stoich.dataset.eq = result.rendered.text;
  const rows = eff
    .map(({ sp, coef, side }, i) => {
      if (coef === 0) return "";
      const reactant = side === "L";
      const input = sp.electron
        ? ""
        : `<input type="number" min="0" step="any" inputmode="decimal" class="ct-input" data-stoich="${i}" value="${esc(typed[i] || "")}" aria-label="Grams of ${esc(sp.plain)} ${reactant ? "available" : "obtained"}" placeholder="${reactant ? "in excess" : "obtained"}" />`;
      return `<tr data-row="${i}">
        <th scope="row"><span class="ct-formula">${sp.html}</span> <span class="ct-muted ct-small">${reactant ? "reactant" : "product"}</span></th>
        <td class="num" data-label="Coefficient">${coef}</td>
        <td class="num" data-label="Molar mass (g/mol)">${sp.electron ? "n/a" : sp.mass.toFixed(3)}</td>
        <td data-label="${reactant ? "Available" : "Obtained"} (g)">${input}</td>
        <td class="num" data-label="${reactant ? "Used" : "Formed"} (g)" data-used="${i}"></td>
        <td class="num" data-label="${reactant ? "Left over (g)" : "Yield"}" data-left="${i}"></td>
      </tr>`;
    })
    .join("");
  el.stoich.innerHTML = `<table class="ct-table"><caption class="ct-sr">Reagent amounts</caption><thead><tr><th scope="col">Species</th><th scope="col" class="num">Coefficient</th><th scope="col" class="num">Molar mass (g/mol)</th><th scope="col">Available or obtained (g)</th><th scope="col" class="num">Used or formed (g)</th><th scope="col" class="num">Left over (g) or yield</th></tr></thead><tbody>${rows}</tbody></table>`;
  $$("input[data-stoich]", el.stoich).forEach((inp) => inp.addEventListener("input", updateStoich));
  updateStoich();
}

const g4 = (x) => (x === 0 ? "0" : String(+x.toPrecision(4)));

function updateStoich() {
  const eff = effective();
  const given = [];
  const obtained = new Map();
  let bad = null;
  $$("input[data-stoich]", el.stoich).forEach((inp) => {
    const i = +inp.dataset.stoich;
    const grams = inp.value === "" ? NaN : +inp.value;
    const wrong = inp.validity.badInput || grams < 0;
    inp.removeAttribute("aria-invalid");
    if (wrong) {
      inp.setAttribute("aria-invalid", "true");
      bad = eff[i].sp;
    } else if (Number.isFinite(grams) && eff[i].sp.mass > 0) {
      if (eff[i].side === "L") given.push({ i, grams, moles: grams / eff[i].sp.mass });
      else obtained.set(i, grams);
    }
  });
  let xi = 1;
  let limiting = null;
  for (const g of given) {
    const r = g.moles / eff[g.i].coef;
    if (limiting === null || r < xi) {
      xi = r;
      limiting = g.i;
    }
  }
  let over = null;
  eff.forEach(({ sp, coef, side }, i) => {
    if (coef === 0) return;
    const used = $(`[data-used="${i}"]`, el.stoich);
    const left = $(`[data-left="${i}"]`, el.stoich);
    if (!used) return;
    if (sp.electron) {
      used.textContent = "n/a";
      left.textContent = "";
      return;
    }
    const full = xi * coef * sp.mass;
    roll(used, g4(full));
    const g = given.find((x) => x.i === i);
    if (side === "L") roll(left, g ? g4(Math.max(0, g.grams - full)) : given.length ? "in excess" : "");
    else if (obtained.has(i) && given.length && full > 0) {
      const pc = (obtained.get(i) / full) * 100;
      if (pc > 100.5) over = sp;
      roll(left, `${pc >= 1000 ? Math.round(pc) : pc.toPrecision(3)}%`);
    } else roll(left, "");
  });
  const note = el.stoichNote;
  note.dataset.kind = bad ? "error" : "ok";
  if (bad) note.innerHTML = `The amount of ${bad.html} must be a number of grams, zero or more.`;
  else if (!given.length) {
    note.textContent = obtained.size
      ? "Enter the mass of at least one reactant to get the percent yield."
      : "With nothing entered, the masses are for one mole of reaction as written.";
  } else {
    const sp = eff[limiting].sp;
    note.innerHTML = `Limiting reagent: <strong>${sp.html}</strong>. The reaction runs ${g4(xi)} mol of the equation as written.${over ? ` The mass of ${over.html} is more than this reaction can form. Check that it is dry and pure, and that the amounts are right.` : ""}`;
  }
}

// ---- Working ------------------------------------------------------------------------------

function renderWorking() {
  const w = workingSteps(result);
  const sp = result.species;
  const names = w.names;
  const tag = (s) => `<span class="ct-formula">${s.html}</span>${s.helper ? ' <span class="ct-muted ct-small">(added for the solution)</span>' : ""}`;
  const head = `<tr><th></th>${names.map((n) => `<th scope="col">${n}</th>`).join("")}</tr>`;
  const matrixRows = result.matrix
    .map((row, i) => `<tr><th scope="row">${result.labels[i] === "charge" ? "charge" : esc(result.labels[i])}</th>${row.map((v) => `<td>${v}</td>`).join("")}</tr>`)
    .join("");
  const rrefRows = result.rref
    .map((row, i) => (row.every((x) => x.isZero()) ? "" : `<tr><th scope="row">${i + 1}</th>${row.map((v) => `<td>${v.toString()}</td>`).join("")}</tr>`))
    .join("");
  const cur = result.renderedAll[chosen].coefs;
  const items = [
    `<li><strong>Give each species an unknown coefficient.</strong><br />${sp.map((s, i) => `${names[i]} for ${tag(s)}`).join("; ")}.</li>`,
    `<li><strong>Write one equation per element, and one for charge when any species is charged.</strong> Atoms on the left equal atoms on the right.<ul class="eb-eqlist">${w.eqns.map((e) => `<li>${esc(e.label)}: ${esc(e.text)}</li>`).join("")}</ul></li>`,
    `<li><strong>Put the equations in a matrix</strong> (reactants positive, products negative), then reduce it with exact fractions.<div class="ct-table-wrap"><table class="ct-table eb-matrix"><caption class="ct-sr">Conservation matrix</caption><thead>${head}</thead><tbody>${matrixRows}</tbody></table></div><div class="ct-table-wrap"><table class="ct-table eb-matrix"><caption class="ct-sr">Reduced matrix</caption><thead>${head}</thead><tbody>${rrefRows}</tbody></table></div></li>`,
    `<li><strong>Read off the solution.</strong> ${w.freeNames.length === 1 ? `Every coefficient is a multiple of ${w.freeNames[0]}:` : `The free variables are ${w.freeNames.join(", ")}:`}<ul class="eb-eqlist">${w.solutionLines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul></li>`,
    `<li><strong>Choose the free variable${w.freeNames.length > 1 ? "s" : ""} to get the smallest whole numbers.</strong> The coefficients are ${cur.map((c, i) => `${names[i]} = ${c}`).join(", ")}.</li>`,
  ];
  el.steps.innerHTML = items.join("");
}

// ---- Copy ---------------------------------------------------------------------------------

$("#copy-btn").addEventListener("click", () => {
  if (result) copyText(result.renderedAll[chosen].rendered.unicode, "Copied the equation");
});
$("#copy-latex-btn").addEventListener("click", () => {
  if (result) copyText(result.renderedAll[chosen].rendered.mhchem, "Copied LaTeX (needs the mhchem package)");
});
$("#copy-link-btn").addEventListener("click", () => {
  if (!result) return;
  const url = new URL(location.href);
  url.search = "";
  url.searchParams.set("eq", lastInput);
  if (medium !== "neutral") url.searchParams.set("medium", medium);
  copyText(url.toString(), "Copied the link");
});
$("#clear-btn").addEventListener("click", () => {
  el.input.value = "";
  clearStatus();
  hideResult();
  writeParams({});
  el.input.focus();
});

// ---- Wiring --------------------------------------------------------------------------------

$("#balance-btn").addEventListener("click", () => run(true));
el.input.addEventListener("keydown", (e) => {
  if (e.key === "Enter") run(true);
});
// Balance quietly while typing: a result appears when the equation is complete and valid.
// An equation left unfinished for a moment gets its message, and a suggestion if there is one.
const live = debounce(() => run(false, true), 400);
const settle = debounce(() => {
  const text = el.input.value.trim();
  if (text !== failed && (!result || lastInput !== text)) run(false);
}, 1500);
el.input.addEventListener("input", () => {
  clearStatus();
  live();
  settle();
});

renderExamples();
const params = readParams();
if (params.medium && ["acidic", "basic"].includes(params.medium)) setMedium(params.medium);
if (params.eq) {
  el.input.value = params.eq;
  run(false);
} else {
  result = balance(EXAMPLE);
  lastInput = EXAMPLE;
  isExample = true;
  show();
}
refreshIcons();
