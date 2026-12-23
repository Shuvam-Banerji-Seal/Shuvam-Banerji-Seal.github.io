/**
 * balance.js: balance a chemical equation by exact linear algebra.
 *
 * Each species is a column and each element (plus net charge, when any
 * species is charged) is a row. A balanced equation is a vector in the
 * null space of that matrix with every coefficient positive. The null space
 * is found by Gauss-Jordan elimination over exact fractions (BigInt), so
 * there is no rounding and no search limit. Ionic and redox equations work
 * because charge is conserved like an element, and electrons are species.
 * In acidic or basic medium, H+/OH- and H2O are added as helper species
 * that may land on either side.
 */
import { parseFormula, FormulaError, normalize, toHTML, toUnicode, toMhchem, molarMass, suggestCase } from "./formula.js";
import { bySymbol } from "./elements.js";

const ZERO = 0n;
const ONE = 1n;
const absB = (a) => (a < ZERO ? -a : a);
const gcdB = (a, b) => {
  a = absB(a);
  b = absB(b);
  while (b) [a, b] = [b, a % b];
  return a;
};

export class Fr {
  constructor(n, d = ONE) {
    n = BigInt(n);
    d = BigInt(d);
    if (d < ZERO) [n, d] = [-n, -d];
    const g = gcdB(n, d) || ONE;
    this.n = n / g;
    this.d = d / g;
  }
  add(o) {
    return new Fr(this.n * o.d + o.n * this.d, this.d * o.d);
  }
  sub(o) {
    return new Fr(this.n * o.d - o.n * this.d, this.d * o.d);
  }
  mul(o) {
    return new Fr(this.n * o.n, this.d * o.d);
  }
  div(o) {
    return new Fr(this.n * o.d, this.d * o.n);
  }
  neg() {
    return new Fr(-this.n, this.d);
  }
  isZero() {
    return this.n === ZERO;
  }
  sign() {
    return this.n === ZERO ? 0 : this.n > ZERO ? 1 : -1;
  }
  toString() {
    return this.d === ONE ? String(this.n) : `${this.n}/${this.d}`;
  }
}

/** Reduced row echelon form. Returns { rref, pivots } (pivots: column per pivot row). */
export function rref(matrix) {
  const m = matrix.map((r) => r.map((x) => (x instanceof Fr ? x : new Fr(x))));
  const rows = m.length;
  const cols = rows ? m[0].length : 0;
  const pivots = [];
  let r = 0;
  for (let c = 0; c < cols && r < rows; c++) {
    let p = r;
    while (p < rows && m[p][c].isZero()) p++;
    if (p === rows) continue;
    [m[r], m[p]] = [m[p], m[r]];
    const pv = m[r][c];
    m[r] = m[r].map((x) => x.div(pv));
    for (let i = 0; i < rows; i++) {
      if (i !== r && !m[i][c].isZero()) {
        const f = m[i][c];
        m[i] = m[i].map((x, j) => x.sub(f.mul(m[r][j])));
      }
    }
    pivots.push(c);
    r++;
  }
  return { rref: m, pivots };
}

/** Basis of the null space of a matrix, as arrays of Fr. */
export function nullspace(matrix, ncols) {
  const { rref: R, pivots } = rref(matrix);
  const free = [];
  for (let c = 0; c < ncols; c++) if (!pivots.includes(c)) free.push(c);
  const basis = free.map((f) => {
    const v = new Array(ncols).fill(null).map(() => new Fr(0));
    v[f] = new Fr(1);
    pivots.forEach((pc, i) => {
      v[pc] = R[i][f].neg();
    });
    return v;
  });
  return { basis, free, pivots, rref: R };
}

function toIntegers(vec) {
  let l = ONE;
  for (const x of vec) l = (l * x.d) / gcdB(l, x.d);
  const ints = vec.map((x) => (x.n * l) / x.d);
  let g = ZERO;
  for (const i of ints) g = gcdB(g, i);
  if (g === ZERO) return ints.map(() => 0);
  return ints.map((i) => Number(i / g));
}

// ---- Reading the equation ------------------------------------------------

const ARROW = /\s*(?:<[-=]+>|[-=]+>|⇌|⇄|↔|→|⟶|⟹|=+)\s*/;
const ARROW_G = new RegExp(ARROW.source, "g");
const STATE_RE = /\s*\((aq|s|l|g|cr)\)\s*$/i;
const ELECTRON_RE = /^e(?:\^-|-)?$/;

/** Split one side of an equation into species on "+" (charges stay attached). */
export function splitSpecies(side) {
  const out = [];
  let cur = "";
  for (let i = 0; i < side.length; i++) {
    const c = side[i];
    if (c === "+") {
      const before = side[i - 1];
      const after = side[i + 1];
      if (before === undefined || /\s/.test(before)) {
        out.push(cur);
        cur = "";
      } else if (after !== undefined && /[A-Z(\[{\d]/.test(after)) {
        out.push(cur);
        cur = "";
      } else cur += c;
    } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function readSpecies(raw, side, errors) {
  let text = raw.trim();
  let given = null;
  const lead = text.match(/^(\d+\/\d+|\d+(?:\.\d+)?)\s*(?=[A-Za-z(\[{])/);
  if (lead) {
    given = lead[1];
    text = text.slice(lead[0].length);
  }
  text = text.replace(/[↑↓]\s*$/, "").trim();
  let state = null;
  const sm = text.match(STATE_RE);
  if (sm) {
    state = sm[1].toLowerCase();
    text = text.slice(0, sm.index);
  }
  const norm = normalize(text);
  if (ELECTRON_RE.test(norm)) {
    return {
      raw, label: "e-", side, given, state, electron: true, atoms: {}, charge: -1, mass: 0,
      html: "e<sup>−</sup>", unicode: "e⁻", plain: "e-", mhchem: "e^-", parsed: null,
    };
  }
  try {
    const parsed = parseFormula(text);
    return {
      raw, label: parsed.normalized, side, given, state, electron: false, atoms: parsed.atoms, charge: parsed.charge,
      mass: molarMass(parsed.atoms), html: toHTML(parsed), unicode: toUnicode(parsed), plain: parsed.normalized,
      mhchem: toMhchem(parsed).slice(4, -1), parsed,
    };
  } catch (e) {
    if (e instanceof FormulaError) {
      const fix = suggestCase(text);
      errors.push({
        message: `"${raw.trim()}": ${e.message}`,
        index: e.index,
        hint: e.hint || (fix.length ? `Did you mean ${fix.slice(0, 3).join(" or ")}?` : null),
        species: raw.trim(),
      });
      return null;
    }
    throw e;
  }
}

function helperSpecies(formula, side) {
  const p = parseFormula(formula);
  return {
    raw: formula, label: p.normalized, side, given: null, state: null, electron: false, helper: true, atoms: p.atoms,
    charge: p.charge, mass: molarMass(p.atoms), html: toHTML(p), unicode: toUnicode(p), plain: p.normalized,
    mhchem: toMhchem(p).slice(4, -1), parsed: p,
  };
}

/**
 * Parse an equation into species. Returns { species, errors, arrows }.
 * species[i].side is "L" or "R".
 */
export function parseEquation(text) {
  const errors = [];
  const src = String(text ?? "").trim();
  if (!src) return { species: [], errors: [{ message: "Enter an equation, for example H2 + O2 = H2O." }], arrows: 0 };
  const arrows = (src.match(ARROW_G) || []).length;
  if (arrows === 0) {
    return { species: [], errors: [{ message: "Separate reactants from products with = or ->." }], arrows };
  }
  if (arrows > 1) {
    return { species: [], errors: [{ message: "Use one arrow. Multi-step reactions need to be balanced one step at a time." }], arrows };
  }
  const [left, right] = src.split(ARROW);
  const species = [];
  for (const [sideText, side] of [[left, "L"], [right, "R"]]) {
    if (!sideText.trim()) {
      errors.push({ message: `The ${side === "L" ? "left" : "right"} side is empty.` });
      continue;
    }
    const pieces = splitSpecies(sideText);
    if (pieces.some((p) => !p)) {
      errors.push({ message: `A "+" on the ${side === "L" ? "left" : "right"} side has nothing after or before it.` });
      continue;
    }
    for (const p of pieces) {
      const sp = readSpecies(p, side, errors);
      if (sp) species.push(sp);
    }
  }
  return { species, errors, arrows };
}

// ---- Balancing -------------------------------------------------------------

function buildMatrix(species) {
  const elems = [];
  for (const s of species) for (const k of Object.keys(s.atoms)) if (!elems.includes(k)) elems.push(k);
  const hasCharge = species.some((s) => s.charge !== 0);
  const rows = [];
  const labels = [];
  for (const el of elems) {
    rows.push(species.map((s) => (s.side === "L" ? 1 : -1) * (s.atoms[el] || 0)));
    labels.push(el);
  }
  if (hasCharge) {
    rows.push(species.map((s) => (s.side === "L" ? 1 : -1) * s.charge));
    labels.push("charge");
  }
  return { rows, labels, elems, hasCharge };
}

function oneSidedMessage(matrixRows, labels, species) {
  const msgs = [];
  matrixRows.forEach((row, i) => {
    const nz = row.filter((x) => x !== 0);
    if (!nz.length || !(nz.every((x) => x > 0) || nz.every((x) => x < 0))) return;
    if (labels[i] === "charge") {
      // Every charge pulls the same way, so say what each side carries.
      const net = (side) => {
        const q = species.filter((s) => s.side === side && s.charge !== 0);
        return q.length ? (q[0].charge > 0 ? "positive" : "negative") : "zero";
      };
      msgs.push(`The net charge is ${net("L")} on the left and ${net("R")} on the right.`);
    } else msgs.push(`${labels[i]} appears only on the ${nz[0] > 0 ? "left" : "right"} side.`);
  });
  return msgs;
}

function combos(k, range, fn) {
  const c = new Array(k).fill(-range);
  const total = (2 * range + 1) ** k;
  for (let n = 0; n < total; n++) {
    let x = n;
    for (let i = 0; i < k; i++) {
      c[i] = (x % (2 * range + 1)) - range;
      x = Math.floor(x / (2 * range + 1));
    }
    if (c.every((v) => v === 0)) continue;
    fn(c);
  }
}

/**
 * Pick coefficients from a null-space basis: every regular species strictly
 * positive (helpers may take either sign). Returns up to eight distinct
 * solutions, smallest total first.
 */
function chooseSolutions(basis, species) {
  const n = species.length;
  const isHelper = species.map((s) => !!s.helper);
  const orient = (vec) => {
    let sign = 0;
    for (let i = 0; i < n; i++) {
      if (isHelper[i]) continue;
      const s = vec[i].sign();
      if (s === 0) return null;
      if (sign === 0) sign = s;
      else if (s !== sign) return null;
    }
    if (sign === 0) return null;
    return toIntegers(sign < 0 ? vec.map((x) => x.neg()) : vec);
  };
  if (basis.length === 1) {
    const one = orient(basis[0]);
    return { solutions: one ? [one] : [] };
  }
  const k = basis.length;
  if (k > 6) return { solutions: [], tooMany: true };
  const range = k <= 3 ? 8 : k === 4 ? 5 : 3;
  const found = new Map();
  combos(k, range, (c) => {
    const vec = new Array(n).fill(null).map(() => new Fr(0));
    for (let j = 0; j < k; j++) {
      if (c[j] === 0) continue;
      const f = new Fr(c[j]);
      for (let i = 0; i < n; i++) vec[i] = vec[i].add(basis[j][i].mul(f));
    }
    const ints = orient(vec);
    if (ints) found.set(ints.join(","), ints);
  });
  const score = (v) => v.reduce((a, b) => a + Math.abs(b), 0);
  const all = [...found.values()].sort((a, b) => score(a) - score(b));
  // When an oxidant turns hydrogen peroxide into oxygen, both atoms of each O2 come from one
  // H2O2, so the two coefficients are equal. Show that form first when it exists.
  const at = (side, h) => species.findIndex((s) => s.side === side && !s.charge && s.atoms.O === 2 && (s.atoms.H || 0) === h && Object.keys(s.atoms).length === (h ? 2 : 1));
  const h2o2 = at("L", 2);
  const o2 = at("R", 0);
  const chemical = h2o2 >= 0 && o2 >= 0 ? all.findIndex((v) => v[h2o2] === v[o2]) : -1;
  if (chemical >= 0) all.unshift(...all.splice(chemical, 1));
  return { solutions: all.slice(0, 8), peroxide: chemical >= 0 };
}

function formatSide(items, key) {
  return items
    .filter((it) => it.coef !== 0)
    .map((it) => {
      const c = it.coef === 1 ? "" : String(it.coef);
      const state = it.sp.state ? (key === "html" ? `<span class="st">(${it.sp.state})</span>` : `(${it.sp.state})`) : "";
      return (key === "html" ? (c ? `<span class="coef" data-i="${it.i}">${c}</span>` : "") : c) + it.sp[key] + state;
    });
}

/** Render a solved equation as html, unicode, text, mhchem. */
export function renderEquation(species, coefs, arrow = "→") {
  const sides = { L: [], R: [] };
  species.forEach((sp, i) => {
    let c = coefs[i];
    let side = sp.side;
    if (sp.helper && c < 0) {
      c = -c;
      side = side === "L" ? "R" : "L";
    }
    if (c !== 0) sides[side].push({ sp, coef: c, i });
  });
  const join = (arr, sep) => arr.join(sep);
  const make = (key, plus, arr_) => `${join(formatSide(sides.L, key), plus)} ${arr_} ${join(formatSide(sides.R, key), plus)}`;
  return {
    html: `${join(formatSide(sides.L, "html"), '<span class="plus"> + </span>')}<span class="arrow"> ${arrow} </span>${join(formatSide(sides.R, "html"), '<span class="plus"> + </span>')}`,
    unicode: make("unicode", " + ", arrow),
    text: make("plain", " + ", "->"),
    mhchem: `\\ce{${make("mhchem", " + ", "->")}}`,
    sides,
  };
}

/**
 * Balance an equation. options.medium: "neutral" | "acidic" | "basic".
 * Returns { ok, error?, hints?, ... }.
 */
export function balance(text, options = {}) {
  const medium = options.medium || "neutral";
  const parsed = parseEquation(text);
  if (parsed.errors.length) return { ok: false, errors: parsed.errors, error: parsed.errors[0].message };
  let species = parsed.species;
  const notes = [];

  if (medium !== "neutral") {
    const helperFormulas = medium === "acidic" ? ["H+", "H2O"] : ["OH-", "H2O"];
    const norm = (s) => s.label + "|" + s.charge;
    const helperKeys = new Set(helperFormulas.map((f) => helperSpecies(f, "L")).map(norm));
    const dropped = species.filter((s) => helperKeys.has(norm(s)));
    if (dropped.length) {
      notes.push(`${dropped.map((s) => s.plain).join(" and ")} typed in the equation ${dropped.length > 1 ? "were" : "was"} replaced by the ${medium} medium, which adds them on whichever side they are needed.`);
      species = species.filter((s) => !helperKeys.has(norm(s)));
    }
    for (const f of helperFormulas) species.push(helperSpecies(f, "L"));
  }

  if (species.length < 2) return { ok: false, error: "Enter at least two species.", errors: [{ message: "Enter at least two species." }] };
  const { rows, labels, elems, hasCharge } = buildMatrix(species);
  const n = species.length;
  const { basis, free, pivots, rref: R } = nullspace(rows, n);
  const base = { species, matrix: rows, labels, elems, hasCharge, rref: R, pivots, free, nullity: basis.length, notes, medium };

  if (basis.length === 0) {
    const why = oneSidedMessage(rows, labels, species);
    return {
      ...base, ok: false,
      error: why.length
        ? why.join(" ") + " The equation cannot be balanced as written."
        : "No set of coefficients conserves every element and the charge. Check the formulas and which side each species is on.",
    };
  }

  const pick = chooseSolutions(basis, species);
  if (pick.tooMany) {
    return { ...base, ok: false, error: `The species allow ${basis.length} independent reactions, which is too many to pick one. Split the equation into separate steps.` };
  }
  if (!pick.solutions.length) {
    const why = oneSidedMessage(rows, labels, species);
    const zero = basis.length === 1 ? species.filter((sp, i) => basis[0][i].isZero() && !sp.helper) : [];
    return {
      ...base, ok: false,
      error:
        (why.length ? why.join(" ") + " " : "") +
        (zero.length ? `${zero.map((z) => z.plain).join(", ")} would need a coefficient of 0, so it cannot take part. ` : "") +
        (basis.length === 1
          ? "No all-positive set of coefficients exists. Check which side each species belongs on, or whether a species is missing."
          : "None of the independent solutions has all coefficients positive. Check which side each species belongs on."),
    };
  }
  const coefs = pick.solutions[0];
  const rendered = renderEquation(species, coefs);
  const renderedAll = pick.solutions.map((c) => ({ coefs: c, rendered: renderEquation(species, c) }));
  const alreadyBalanced = medium === "neutral" && species.every((s, i) => (s.given ? +s.given : 1) === coefs[i]);

  // Verification: recompute each element and the charge from the coefficients.
  const checks = labels.map((label) => {
    let left = 0;
    let right = 0;
    species.forEach((s, j) => {
      let c = coefs[j];
      let side = s.side;
      if (s.helper && c < 0) {
        c = -c;
        side = side === "L" ? "R" : "L";
      }
      const v = label === "charge" ? s.charge : s.atoms[label] || 0;
      if (side === "L") left += c * v;
      else right += c * v;
    });
    return { label, left, right, ok: left === right };
  });
  // Mass balance.
  const massSide = { L: 0, R: 0 };
  species.forEach((s, j) => {
    let c = coefs[j];
    let side = s.side;
    if (s.helper && c < 0) {
      c = -c;
      side = side === "L" ? "R" : "L";
    }
    massSide[side] += c * s.mass;
  });

  // Alternatives (other basis directions), rendered as small equations.
  const alternatives = [];
  if (basis.length > 1) {
    for (const b of basis) {
      const ints = toIntegers(b);
      const asEq = renderSigned(species, ints);
      if (asEq) alternatives.push(asEq);
    }
  }

  return {
    ...base, ok: true, coefs, rendered, renderedAll, checks, mass: massSide, alreadyBalanced, alternatives, peroxide: !!pick.peroxide,
    arrow: parsed.arrows,
  };
}

// A basis vector as an equation (negative entries move to the other side).
function renderSigned(species, ints) {
  const sides = { L: [], R: [] };
  species.forEach((sp, i) => {
    const c = ints[i];
    if (!c) return;
    const side = c > 0 ? sp.side : sp.side === "L" ? "R" : "L";
    sides[side].push(`${Math.abs(c) === 1 ? "" : Math.abs(c)}${sp.unicode}`);
  });
  if (!sides.L.length || !sides.R.length) return null;
  return `${sides.L.join(" + ")} → ${sides.R.join(" + ")}`;
}

// ---- Suggestions -----------------------------------------------------------

const SMALL = ["H2O", "O2", "CO2", "H2", "N2"];
const IONIC = ["e-", "H+", "OH-"];

function sidesOf(text) {
  const src = String(text ?? "").trim();
  const m = src.match(ARROW);
  return m ? [src.slice(0, m.index).trim(), src.slice(m.index + m[0].length).trim()] : [src, ""];
}

/** One typed species split into its coefficient, formula and state. */
function pieceParts(piece) {
  const [, coef, rest] = piece.match(/^((?:\d+\/\d+|\d+(?:\.\d+)?)?\s*)(.*)$/);
  const state = rest.match(STATE_RE)?.[0] || "";
  return { coef, core: state ? rest.slice(0, -state.length) : rest, state };
}

function readable(core) {
  if (ELECTRON_RE.test(normalize(core))) return true;
  try {
    parseFormula(core);
    return true;
  } catch {
    return false;
  }
}

/**
 * Small changes that turn an equation `balance` could not solve into one it
 * can: right capitals, acidic or basic solution, or one common species that
 * is missing. Each is checked by balancing it. Returns up to three
 * { kind, eq, medium, add?, side? }.
 */
export function suggestFixes(text, medium = "neutral") {
  const [left, right] = sidesOf(text);
  if (!left && !right) return [];
  const solves = (eq, med) => {
    const r = balance(eq, { medium: med });
    return r.ok ? r : null;
  };

  // Fuel and oxygen with no products typed: complete combustion.
  if (left && !right) {
    const { species, errors } = parseEquation(`${left} = H2O`);
    const fuel = species.filter((s) => s.side === "L" && s.label !== "O2");
    const burns =
      !errors.length && species.some((s) => s.side === "L" && s.label === "O2") && fuel.length === 1 && !fuel[0].charge &&
      fuel[0].atoms.C && fuel[0].atoms.H && Object.keys(fuel[0].atoms).every((k) => "CHO".includes(k));
    const eq = `${left} = CO2 + H2O`;
    return burns && solves(eq, "neutral") ? [{ kind: "combustion", eq, medium: "neutral" }] : [];
  }
  if (!left || !right || (text.match(ARROW_G) || []).length !== 1) return [];

  const out = [];
  const pieces = [left, right].map((s) => splitSpecies(s).map((raw) => ({ raw, ...pieceParts(raw) })));
  const flat = pieces.flat();
  const build = (cores) => {
    let i = 0;
    return pieces.map((side) => side.map((p) => p.coef + cores[i++] + p.state).join(" + ")).join(" = ");
  };
  const bad = flat.map((p) => !readable(p.core));

  if (bad.some(Boolean)) {
    // Wrong capitals: try each reading of the species that do not parse.
    const options = flat.map((p, i) => (bad[i] ? suggestCase(p.core).slice(0, 4) : [p.core]));
    if (options.some((o) => !o.length)) return [];
    let combos = [[]];
    for (const opts of options) combos = combos.flatMap((c) => opts.map((o) => [...c, o])).slice(0, 96);
    const eqs = combos.map(build);
    let good = eqs.filter((eq) => solves(eq, medium));
    // "nano3" is sodium nitrate, not a nobelium compound.
    const rare = (eq) => parseEquation(eq).species.some((s) => Object.keys(s.atoms).some((k) => bySymbol(k)?.radioactive));
    if (good.some((eq) => !rare(eq))) good = good.filter((eq) => !rare(eq));
    return (good.length ? good.slice(0, 3) : eqs.slice(0, 1)).map((eq) => ({ kind: "case", eq, medium }));
  }

  const parsed = parseEquation(text);
  if (parsed.errors.length) return [];
  const present = new Set(parsed.species.map((s) => s.label));
  const charged = parsed.species.some((s) => s.charge !== 0);
  if (charged && medium === "neutral") {
    for (const med of ["acidic", "basic"]) if (solves(text, med)?.nullity === 1) out.push({ kind: "medium", eq: text, medium: med });
  }
  // One symbol read as two, such as Co for CO.
  flat.forEach((p, i) => {
    for (const alt of suggestCase(p.core)) {
      if (alt === normalize(p.core) || out.length >= 3) continue;
      const eq = build(flat.map((q, j) => (j === i ? alt : q.core)));
      if (solves(eq, medium)?.nullity === 1) out.push({ kind: "case", eq, medium });
    }
  });
  for (const add of out.length ? [] : [...SMALL, ...(charged && medium === "neutral" ? IONIC : [])]) {
    if (present.has(add) || (medium !== "neutral" && add === "H2O")) continue; // the solution already adds water
    for (const side of ["R", "L"]) {
      const eq = side === "R" ? `${left} = ${right} + ${add}` : `${left} + ${add} = ${right}`;
      if (solves(eq, medium)?.nullity === 1) out.push({ kind: "add", eq, medium, add, side });
    }
  }
  if (!out.length && !present.has("CO2") && !present.has("H2O")) {
    const eq = `${left} = ${right} + CO2 + H2O`;
    if (solves(eq, medium)?.nullity === 1) out.push({ kind: "add", eq, medium, add: "CO2 + H2O", side: "R" });
  }
  return out.slice(0, 3);
}

/** Plain-language working for the "show the working" panel. */
export function workingSteps(result) {
  const { species, labels, matrix, rref: R, pivots, free } = result;
  const names = species.map((_, i) => `x${i + 1}`);
  const eqns = labels.map((label, i) => {
    const left = [];
    const right = [];
    species.forEach((s, j) => {
      const v = Math.abs(matrix[i][j]);
      if (!v) return;
      const term = `${v === 1 ? "" : v}${names[j]}`;
      (matrix[i][j] > 0 ? left : right).push(term);
    });
    const l = left.join(" + ") || "0";
    const r = right.join(" + ") || "0";
    return { label: label === "charge" ? "Charge" : label, text: `${l} = ${r}` };
  });
  const solutionLines = [];
  pivots.forEach((pc, i) => {
    const terms = [];
    free.forEach((fc) => {
      const v = R[i][fc].neg();
      if (v.isZero()) return;
      terms.push(`${v.toString()}·${names[fc]}`);
    });
    solutionLines.push(`${names[pc]} = ${terms.join(" + ") || "0"}`);
  });
  return { names, eqns, solutionLines, freeNames: free.map((f) => names[f]) };
}
