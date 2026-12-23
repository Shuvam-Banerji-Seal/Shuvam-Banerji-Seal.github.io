/**
 * formula.js: parse chemical formulas and compute molar masses.
 *
 * Accepts nested groups in (), [] and {}, hydrates written with . or a middle
 * dot (CuSO4.5H2O, also 0.5H2O and 1/2H2O), the isotope symbols D and T, and
 * charges (Fe^3+, SO4^2-, NH4+, [Fe(CN)6]^4-). Unicode subscripts and
 * superscripts are read as well. Errors carry a position so a page can point
 * at the mistake.
 */
import { ELEMENTS, PSEUDO, bySymbol } from "./elements.js";

export class FormulaError extends Error {
  constructor(message, index = -1, hint = null) {
    super(message);
    this.name = "FormulaError";
    this.index = index;
    this.hint = hint;
  }
}

const SUB = "₀₁₂₃₄₅₆₇₈₉";
const SUPER = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const MAX_COUNT = 99999;

/** Weight of one atom of a symbol (element, D or T). */
export function atomicWeight(sym) {
  const el = bySymbol(sym);
  if (el) return el.mass;
  if (PSEUDO[sym]) return PSEUDO[sym].mass;
  return NaN;
}

export function elementName(sym) {
  return bySymbol(sym)?.name || PSEUDO[sym]?.name || sym;
}

const isSymbol = (s) => !!bySymbol(s) || !!PSEUDO[s];

/**
 * Tidy typed input: unicode sub/superscripts and dots, minus signs, spaces.
 * Superscript runs become ^charge so they are never mistaken for counts.
 */
export function normalize(raw) {
  let s = String(raw ?? "");
  s = s.replace(/[−–‒‐]/g, "-");
  s = s.replace(/[·∙•⋅‧*]/g, ".");
  s = s.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+/g, (run) => {
    const t = [...run].map((c) => (c === "⁺" ? "+" : c === "⁻" ? "-" : String(SUPER.indexOf(c)))).join("");
    return "^" + t;
  });
  s = s.replace(/[₀₁₂₃₄₅₆₇₈₉]/g, (c) => String(SUB.indexOf(c)));
  s = s.replace(/[₊₋]/g, (c) => (c === "₊" ? "+" : "-"));
  s = s.replace(/\s+/g, "");
  return s;
}

// A trailing charge on one part: ^2-, ^-, ^3+, or the bare forms Fe3+, SO42-, NH4+, Cl-.
function splitCharge(part, offset) {
  let m = part.match(/\^(\d*)([+-])(\d*)$/);
  if (m) {
    const n = m[1] ? +m[1] : m[3] ? +m[3] : 1;
    return { body: part.slice(0, m.index), charge: m[2] === "+" ? n : -n };
  }
  if (part.includes("^")) {
    throw new FormulaError("A charge looks like ^2- or ^+ (a number, then + or -).", offset + part.indexOf("^"));
  }
  m = part.match(/^(.*?)(\d*)([+-])$/);
  if (!m || !m[1]) return { body: part, charge: 0 };
  const [, head, digits, sign] = m;
  // Several digits: the last one is the charge (SO42-, PO43-, Hg22+).
  if (digits.length >= 2) {
    return { body: head + digits.slice(0, -1), charge: (sign === "+" ? 1 : -1) * +digits.slice(-1) };
  }
  // One digit after a lone element symbol or a closing bracket is a charge (Fe3+, [Cu(NH3)4]2+).
  if (digits.length === 1 && (/^[A-Z][a-z]?$/.test(head) || /[)\]}]$/.test(head))) {
    return { body: head, charge: (sign === "+" ? 1 : -1) * +digits };
  }
  // Otherwise the digit is an atom count and the sign is a single charge (NH4+, OH-).
  return { body: head + digits, charge: sign === "+" ? 1 : -1 };
}

const CLOSE = { "(": ")", "[": "]", "{": "}" };

function parseGroupItems(str, start, closer, base) {
  const items = [];
  let i = start;
  while (i < str.length) {
    const ch = str[i];
    if (closer && ch === closer) return { items, end: i };
    if (ch === ")" || ch === "]" || ch === "}") {
      throw new FormulaError(`Unmatched "${ch}".`, base + i);
    }
    if (ch in CLOSE) {
      const inner = parseGroupItems(str, i + 1, CLOSE[ch], base);
      if (inner.end === undefined) throw new FormulaError(`Missing "${CLOSE[ch]}" to close "${ch}".`, base + i);
      if (!inner.items.length) throw new FormulaError("Empty brackets.", base + i);
      let j = inner.end + 1;
      let digits = "";
      while (j < str.length && /\d/.test(str[j])) digits += str[j++];
      const count = digits ? +digits : 1;
      if (count > MAX_COUNT || count === 0) throw new FormulaError("A subscript must be between 1 and 99999.", base + inner.end + 1);
      items.push({ type: "group", open: ch, close: CLOSE[ch], items: inner.items, count, pos: base + i });
      i = j;
    } else if (/[A-Z]/.test(ch)) {
      let sym = ch;
      let j = i + 1;
      if (j < str.length && /[a-z]/.test(str[j])) sym += str[j++];
      if (j < str.length && /[a-z]/.test(str[j])) {
        throw new FormulaError(`Unexpected lowercase "${str[j]}" after ${sym}. Element symbols have one or two letters.`, base + j);
      }
      if (!isSymbol(sym)) {
        // "Xy" may be X followed by an unknown lowercase; try to explain.
        const single = sym[0];
        const hint =
          sym.length === 2 && isSymbol(single)
            ? `If you meant ${single} followed by something else, check the capital letters.`
            : null;
        throw new FormulaError(`"${sym}" is not an element symbol.`, base + i, hint);
      }
      let digits = "";
      while (j < str.length && /\d/.test(str[j])) digits += str[j++];
      const count = digits ? +digits : 1;
      if (count > MAX_COUNT || count === 0) throw new FormulaError("A subscript must be between 1 and 99999.", base + i + sym.length);
      items.push({ type: "el", sym, count, pos: base + i });
      i = j;
    } else if (/[a-z]/.test(ch)) {
      throw new FormulaError(
        `Element symbols start with a capital letter, but found "${ch}".`,
        base + i,
        "Formulas are case sensitive: Co is cobalt, CO is carbon monoxide.",
      );
    } else if (/\d/.test(ch)) {
      throw new FormulaError(`A number needs an element or bracket before it.`, base + i);
    } else {
      throw new FormulaError(`Unexpected character "${ch}".`, base + i);
    }
  }
  if (closer) return { items, end: undefined };
  return { items, end: str.length };
}

function parseCoefficient(str) {
  const m = str.match(/^(\d+\/\d+|\d*\.\d+|\d+)/);
  if (!m) return { coef: 1, rest: str };
  let coef;
  if (m[1].includes("/")) {
    const [a, b] = m[1].split("/").map(Number);
    if (!b) throw new FormulaError("A fraction cannot have a zero denominator.");
    coef = a / b;
  } else coef = parseFloat(m[1]);
  return { coef, rest: str.slice(m[1].length), consumed: m[1].length };
}

function addAtoms(into, items, mult) {
  for (const it of items) {
    if (it.type === "el") into[it.sym] = (into[it.sym] || 0) + it.count * mult;
    else addAtoms(into, it.items, mult * it.count);
  }
}

/**
 * Parse a formula. Returns { input, normalized, parts, atoms, charge }.
 * Throws FormulaError (with .index into the normalised text) when it cannot.
 */
export function parseFormula(raw) {
  const normalized = normalize(raw);
  if (!normalized) throw new FormulaError("Enter a formula.");
  // Split into hydrate parts on "." unless the dot is a decimal point in a coefficient.
  const pieces = [];
  let buf = "";
  let start = 0;
  for (let i = 0; i < normalized.length; i++) {
    const c = normalized[i];
    const nextIsDigit = i + 1 < normalized.length && /\d/.test(normalized[i + 1]);
    // A dot inside a leading number (0.5H2O) is a decimal point, not a hydrate dot.
    const decimalCoef = c === "." && /^\d*$/.test(buf) && nextIsDigit;
    if (c === "." && !decimalCoef) {
      pieces.push({ text: buf, offset: start });
      buf = "";
      start = i + 1;
    } else buf += c;
  }
  pieces.push({ text: buf, offset: start });

  const atoms = {};
  let charge = 0;
  const parts = [];
  for (const piece of pieces) {
    if (!piece.text) throw new FormulaError("A dot must have a formula on both sides.", piece.offset > 0 ? piece.offset - 1 : 0);
    const { body, charge: ch } = splitCharge(piece.text, piece.offset);
    const { coef, rest, consumed } = parseCoefficient(body);
    if (!rest) throw new FormulaError("A coefficient needs a formula after it.", piece.offset);
    if (coef <= 0) throw new FormulaError("A coefficient must be greater than zero.", piece.offset);
    const { items, end } = parseGroupItems(rest, 0, null, piece.offset + (consumed || 0));
    void end;
    if (!items.length) throw new FormulaError("Enter a formula.", piece.offset);
    addAtoms(atoms, items, coef);
    charge += ch * coef;
    parts.push({ coef, items, charge: ch });
  }
  return { input: raw, normalized, parts, atoms, charge };
}

/** Total molar mass in g/mol of an atoms map. */
export function molarMass(atoms) {
  let total = 0;
  for (const [sym, n] of Object.entries(atoms)) total += atomicWeight(sym) * n;
  return total;
}

export const ELECTRON_MASS = 0.00054857990907; // u, CODATA 2018

/**
 * Mass in u of the molecule made of the most abundant isotope of every
 * element, for reading mass spectra. Null when an element has no natural
 * isotopes or a count is not whole.
 */
export function exactMass(atoms) {
  let total = 0;
  for (const [sym, n] of Object.entries(atoms)) {
    const m = (bySymbol(sym) || PSEUDO[sym])?.exact;
    if (m == null || !Number.isInteger(n)) return null;
    total += m * n;
  }
  return total;
}

/** Per-element rows: symbol, name, count, atomic weight, subtotal and mass percent. */
export function breakdown(atoms) {
  const total = molarMass(atoms);
  return Object.entries(atoms)
    .map(([symbol, count]) => {
      const aw = atomicWeight(symbol);
      const mass = aw * count;
      return { symbol, name: elementName(symbol), count, aw, mass, percent: (mass / total) * 100 };
    })
    .sort((a, b) => b.percent - a.percent || a.symbol.localeCompare(b.symbol));
}

/** Order symbols as Hill notation: C, H (D, T), then alphabetical; all alphabetical without carbon. */
export function hillOrder(atoms) {
  const keys = Object.keys(atoms);
  if (keys.includes("C")) {
    const head = ["C", "H", "D", "T"].filter((k) => keys.includes(k));
    return [...head, ...keys.filter((k) => !head.includes(k)).sort()];
  }
  return keys.sort();
}

const fmtCount = (n) => (Number.isInteger(n) ? (n === 1 ? "" : String(n)) : String(+n.toFixed(4)));

/** Hill formula as plain text (C6H12O6). */
export function hillFormula(atoms) {
  return hillOrder(atoms)
    .map((s) => s + fmtCount(atoms[s]))
    .join("");
}

/** Hill formula with real subscripts. */
export function hillHTML(atoms) {
  return hillOrder(atoms)
    .map((s) => s + (atoms[s] === 1 ? "" : `<sub>${fmtCount(atoms[s])}</sub>`))
    .join("");
}

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

/** Empirical formula (smallest whole-number ratio), or null for fractional counts. */
export function empiricalAtoms(atoms) {
  const counts = Object.values(atoms);
  if (!counts.length || counts.some((c) => !Number.isInteger(c))) return null;
  const g = counts.reduce((a, b) => gcd(a, b));
  const out = {};
  for (const [k, v] of Object.entries(atoms)) out[k] = v / g;
  return out;
}

function chargeText(q) {
  if (!q) return "";
  const n = Math.abs(q);
  return (n === 1 ? "" : String(n)) + (q > 0 ? "+" : "−");
}

function itemsHTML(items) {
  return items
    .map((it) => {
      const n = it.count === 1 ? "" : `<sub>${it.count}</sub>`;
      return it.type === "el" ? it.sym + n : it.open + itemsHTML(it.items) + it.close + n;
    })
    .join("");
}

function numHTML(c) {
  return Number.isInteger(c) ? String(c) : String(+c.toFixed(4));
}

/** Formula with real <sub>/<sup>, hydrate dots and the charge. */
export function toHTML(parsed) {
  return parsed.parts
    .map((p, i) => {
      const coef = p.coef === 1 ? "" : numHTML(p.coef);
      const ch = p.charge ? `<sup>${chargeText(p.charge)}</sup>` : "";
      return (i ? "·" : "") + coef + itemsHTML(p.items) + ch;
    })
    .join("");
}

const SUBU = (n) => String(n).replace(/\d/g, (d) => SUB[d]);
const SUPU = (n) => String(n).replace(/\d/g, (d) => SUPER[d]);

function itemsUnicode(items) {
  return items
    .map((it) => {
      const n = it.count === 1 ? "" : SUBU(it.count);
      return it.type === "el" ? it.sym + n : it.open + itemsUnicode(it.items) + it.close + n;
    })
    .join("");
}

/** Plain text with unicode sub/superscripts, good for pasting into documents. */
export function toUnicode(parsed) {
  return parsed.parts
    .map((p, i) => {
      const coef = p.coef === 1 ? "" : numHTML(p.coef);
      const q = p.charge ? SUPU(Math.abs(p.charge) === 1 ? "" : Math.abs(p.charge)) + (p.charge > 0 ? "⁺" : "⁻") : "";
      return (i ? "·" : "") + coef + itemsUnicode(p.items) + q;
    })
    .join("");
}

function itemsLatex(items) {
  return items
    .map((it) => {
      const n = it.count === 1 ? "" : `_{${it.count}}`;
      if (it.type === "el") return it.sym + n;
      const o = it.open === "{" ? "\\{" : it.open;
      const c = it.close === "}" ? "\\}" : it.close;
      return o + itemsLatex(it.items) + c + n;
    })
    .join("");
}

/** LaTeX using only \mathrm (no packages). */
export function toLatex(parsed) {
  const body = parsed.parts
    .map((p, i) => {
      const coef = p.coef === 1 ? "" : numHTML(p.coef);
      const q = p.charge ? `^{${Math.abs(p.charge) === 1 ? "" : Math.abs(p.charge)}${p.charge > 0 ? "+" : "-"}}` : "";
      return (i ? " \\cdot " : "") + coef + itemsLatex(p.items) + q;
    })
    .join("");
  return `\\mathrm{${body}}`;
}

/** mhchem form, \ce{...}. */
export function toMhchem(parsed) {
  const body = parsed.parts
    .map((p, i) => {
      const coef = p.coef === 1 ? "" : numHTML(p.coef);
      const q = p.charge ? `^{${Math.abs(p.charge) === 1 ? "" : Math.abs(p.charge)}${p.charge > 0 ? "+" : "-"}}` : "";
      return (i ? "." : "") + coef + itemsToPlain(p.items) + q;
    })
    .join("");
  return `\\ce{${body}}`;
}

function itemsToPlain(items) {
  return items
    .map((it) => {
      const n = it.count === 1 ? "" : String(it.count);
      return it.type === "el" ? it.sym + n : it.open + itemsToPlain(it.items) + it.close + n;
    })
    .join("");
}

/**
 * Segment a run of letters into element symbols, e.g. "nacl" -> [["Na","Cl"]].
 * Used to suggest the right capitals for lowercase input.
 */
function segmentations(letters, limit = 12) {
  const out = [];
  const walk = (i, acc) => {
    if (out.length >= limit) return;
    if (i === letters.length) return void out.push(acc.slice());
    for (const len of [1, 2]) {
      if (i + len > letters.length) continue;
      const sym = letters[i].toUpperCase() + letters.slice(i + 1, i + len);
      if (isSymbol(sym)) {
        acc.push(sym);
        walk(i + len, acc);
        acc.pop();
      }
    }
  };
  walk(0, []);
  return out;
}

/** Possible corrected spellings for input typed with the wrong case, or []. */
export function suggestCase(raw) {
  const s = normalize(raw);
  if (!/[a-z]/.test(s) || /[^A-Za-z0-9()[\]{}.^+\-/]/.test(s)) return [];
  const chunks = s.split(/([a-zA-Z]+)/);
  let results = [""];
  for (const chunk of chunks) {
    if (/^[a-zA-Z]+$/.test(chunk)) {
      // Keep correctly-cased runs as they are when they already parse.
      const segs = segmentations(chunk.toLowerCase());
      if (!segs.length) return [];
      const opts = segs.map((x) => x.join(""));
      const next = [];
      for (const r of results) for (const o of opts) if (next.length < 8) next.push(r + o);
      results = next;
    } else results = results.map((r) => r + chunk);
  }
  return results.filter((r) => {
    try {
      parseFormula(r);
      return true;
    } catch {
      return false;
    }
  });
}

export { ELEMENTS };
