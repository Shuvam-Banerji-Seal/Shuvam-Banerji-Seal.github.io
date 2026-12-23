/**
 * acidbase.js: exact aqueous acid-base equilibria for the pH calculator.
 *
 * Every case reduces to one charge balance in [H+]:
 *
 *   [H+] + [spectator cations] = [OH-] + [spectator anions] - sum over weak
 *   systems of C * (average charge of the system at that [H+])
 *
 * A weak system is a (poly)protic acid H_nA with total concentration C, its
 * cumulative dissociation constants and the charge z0 of the fully
 * protonated form (0 for HA, +1 for NH4+). The charge balance is monotonic
 * in [H+], so bisection on log10[H+] always converges. Water autoionisation
 * is included, so very dilute solutions are right. Activity coefficients are
 * ignored (ideal solution), which is a good approximation below about 0.1 M.
 */

/** pKw as a function of temperature in degrees Celsius (14.00 at 25 C). */
const pKwRaw = (celsius) => {
  const T = celsius + 273.15;
  return 4470.99 / T - 6.0875 + 0.01706 * T;
};
const PKW_OFFSET = 14 - pKwRaw(25);
export function pKwAt(celsius = 25) {
  return pKwRaw(celsius) + PKW_OFFSET;
}

const LN10 = Math.LN10;

function weights(h, pKas) {
  const n = pKas.length;
  const w = new Array(n + 1);
  let prod = 1;
  w[0] = Math.pow(h, n);
  for (let k = 1; k <= n; k++) {
    prod *= Math.pow(10, -pKas[k - 1]);
    w[k] = prod * Math.pow(h, n - k);
  }
  return w;
}

/** Fractions alpha_k of H_(n-k)A at [H+] = h (k = number of protons lost). */
export function fractions(h, pKas) {
  const w = weights(h, pKas);
  const sum = w.reduce((a, b) => a + b, 0);
  return w.map((x) => x / sum);
}

function netCharge(h, sys, pKw) {
  let f = h - Math.pow(10, -pKw) / h + (sys.cations || 0) - (sys.anions || 0);
  for (const s of sys.species || []) {
    const a = fractions(h, s.pKas);
    let q = 0;
    for (let k = 0; k < a.length; k++) q += (s.z0 - k) * a[k];
    f += s.C * q;
  }
  return f;
}

/**
 * Solve for [H+]. sys = { species: [{ C, pKas, z0 }], cations, anions } with
 * concentrations in mol/L. Returns { h, pH }.
 */
export function solveH(sys, pKw = 14) {
  let lo = -6 * LN10; // ln h, pH 6 below zero is far beyond any real solution
  let hi = 18 * LN10;
  // Work in ln(h); the function increases with h.
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const f = netCharge(Math.exp(-mid), sys, pKw);
    // mid is -ln h (so larger mid = lower h); f(h) > 0 means too much H+.
    if (f > 0) lo = mid;
    else hi = mid;
  }
  const pH = (lo + hi) / 2 / LN10;
  return { pH, h: Math.pow(10, -pH) };
}

/** Distribution table for one weak system at a given pH. */
export function distribution(pKas, z0, pH) {
  const a = fractions(Math.pow(10, -pH), pKas);
  const n = pKas.length;
  return a.map((alpha, k) => ({ k, alpha, protons: n - k, charge: z0 - k }));
}

/** Buffer capacity beta in mol/(L pH) for a solution described by sys at [H+] = h. */
export function bufferCapacity(sys, pH, pKw = 14) {
  const h = Math.pow(10, -pH);
  let beta = h + Math.pow(10, -pKw) / h;
  for (const s of sys.species || []) {
    const a = fractions(h, s.pKas);
    let m1 = 0;
    let m2 = 0;
    a.forEach((x, k) => {
      m1 += k * x;
      m2 += k * k * x;
    });
    beta += s.C * (m2 - m1 * m1);
  }
  return LN10 * beta;
}

// ---- Reference data ---------------------------------------------------------

/**
 * Acids and bases offered in the calculator. kind: "strong-acid" | "strong-base"
 * | "weak-acid" | "weak-base". protons / hydroxides count what a strong
 * species releases; pKas are cumulative for the acid (for a base, those of its
 * conjugate acid).
 */
export const SUBSTANCES = [
  { id: "HCl", label: "HCl", kind: "strong-acid", protons: 1 },
  { id: "HBr", label: "HBr", kind: "strong-acid", protons: 1 },
  { id: "HI", label: "HI", kind: "strong-acid", protons: 1 },
  { id: "HNO3", label: "HNO₃", kind: "strong-acid", protons: 1 },
  { id: "HClO4", label: "HClO₄", kind: "strong-acid", protons: 1 },
  { id: "NaOH", label: "NaOH", kind: "strong-base", hydroxides: 1 },
  { id: "KOH", label: "KOH", kind: "strong-base", hydroxides: 1 },
  { id: "LiOH", label: "LiOH", kind: "strong-base", hydroxides: 1 },
  { id: "CaOH2", label: "Ca(OH)₂", kind: "strong-base", hydroxides: 2 },
  { id: "BaOH2", label: "Ba(OH)₂", kind: "strong-base", hydroxides: 2 },
  { id: "acetic", label: "Acetic acid", kind: "weak-acid", pKas: [4.76], z0: 0 },
  { id: "formic", label: "Formic acid", kind: "weak-acid", pKas: [3.75], z0: 0 },
  { id: "lactic", label: "Lactic acid", kind: "weak-acid", pKas: [3.86], z0: 0 },
  { id: "benzoic", label: "Benzoic acid", kind: "weak-acid", pKas: [4.2], z0: 0 },
  { id: "HF", label: "Hydrofluoric acid", kind: "weak-acid", pKas: [3.17], z0: 0 },
  { id: "HNO2", label: "Nitrous acid", kind: "weak-acid", pKas: [3.15], z0: 0 },
  { id: "HOCl", label: "Hypochlorous acid", kind: "weak-acid", pKas: [7.53], z0: 0 },
  { id: "HCN", label: "Hydrocyanic acid", kind: "weak-acid", pKas: [9.21], z0: 0 },
  { id: "phenol", label: "Phenol", kind: "weak-acid", pKas: [9.99], z0: 0 },
  { id: "boric", label: "Boric acid", kind: "weak-acid", pKas: [9.24], z0: 0 },
  { id: "carbonic", label: "Carbonic acid (diprotic)", kind: "weak-acid", pKas: [6.35, 10.33], z0: 0 },
  { id: "oxalic", label: "Oxalic acid (diprotic)", kind: "weak-acid", pKas: [1.25, 4.27], z0: 0 },
  { id: "sulfurous", label: "Sulfurous acid (diprotic)", kind: "weak-acid", pKas: [1.85, 7.2], z0: 0 },
  { id: "malonic", label: "Malonic acid (diprotic)", kind: "weak-acid", pKas: [2.83, 5.69], z0: 0 },
  { id: "succinic", label: "Succinic acid (diprotic)", kind: "weak-acid", pKas: [4.21, 5.64], z0: 0 },
  { id: "tartaric", label: "Tartaric acid (diprotic)", kind: "weak-acid", pKas: [2.98, 4.34], z0: 0 },
  { id: "phosphoric", label: "Phosphoric acid (triprotic)", kind: "weak-acid", pKas: [2.15, 7.2, 12.35], z0: 0 },
  { id: "citric", label: "Citric acid (triprotic)", kind: "weak-acid", pKas: [3.13, 4.76, 6.4], z0: 0 },
  { id: "H2SO4", label: "H₂SO₄ (second proton, pKa 1.99)", kind: "weak-acid", pKas: [-3, 1.99], z0: 0 },
  { id: "NaOAc", label: "Sodium acetate", kind: "salt", pKas: [4.76], z0: 0, k: 1 },
  { id: "NaHCOO", label: "Sodium formate", kind: "salt", pKas: [3.75], z0: 0, k: 1 },
  { id: "NaBenz", label: "Sodium benzoate", kind: "salt", pKas: [4.2], z0: 0, k: 1 },
  { id: "NaF", label: "Sodium fluoride", kind: "salt", pKas: [3.17], z0: 0, k: 1 },
  { id: "NaCN", label: "Sodium cyanide", kind: "salt", pKas: [9.21], z0: 0, k: 1 },
  { id: "NaOCl", label: "Sodium hypochlorite", kind: "salt", pKas: [7.53], z0: 0, k: 1 },
  { id: "NaHCO3", label: "Sodium bicarbonate", kind: "salt", pKas: [6.35, 10.33], z0: 0, k: 1 },
  { id: "Na2CO3", label: "Sodium carbonate", kind: "salt", pKas: [6.35, 10.33], z0: 0, k: 2 },
  { id: "NaH2PO4", label: "Sodium dihydrogen phosphate", kind: "salt", pKas: [2.15, 7.2, 12.35], z0: 0, k: 1 },
  { id: "Na2HPO4", label: "Disodium hydrogen phosphate", kind: "salt", pKas: [2.15, 7.2, 12.35], z0: 0, k: 2 },
  { id: "Na3PO4", label: "Trisodium phosphate", kind: "salt", pKas: [2.15, 7.2, 12.35], z0: 0, k: 3 },
  { id: "NH4Cl", label: "Ammonium chloride", kind: "salt", pKas: [9.25], z0: 1, k: 0 },
  { id: "ammonia", label: "Ammonia", kind: "weak-base", pKas: [9.25], z0: 1 },
  { id: "methylamine", label: "Methylamine", kind: "weak-base", pKas: [10.64], z0: 1 },
  { id: "dimethylamine", label: "Dimethylamine", kind: "weak-base", pKas: [10.73], z0: 1 },
  { id: "trimethylamine", label: "Trimethylamine", kind: "weak-base", pKas: [9.8], z0: 1 },
  { id: "pyridine", label: "Pyridine", kind: "weak-base", pKas: [5.23], z0: 1 },
  { id: "aniline", label: "Aniline", kind: "weak-base", pKas: [4.6], z0: 1 },
  { id: "hydrazine", label: "Hydrazine", kind: "weak-base", pKas: [8.07], z0: 1 },
];

/**
 * Buffer pairs: the acid form is the form with `k` protons lost. weigh: the
 * compounds that supply the two forms, as [name, formula], and the one to
 * start from when the other form is made with NaOH (from the acid) or HCl
 * (from the base). Carbonic acid has none: it is dissolved carbon dioxide.
 */
export const BUFFERS = [
  { id: "acetate", label: "Acetic acid / acetate", acid: "CH₃COOH", base: "CH₃COO⁻", pKas: [4.76], z0: 0, k: 0,
    weigh: { acid: ["Acetic acid", "CH3COOH"], base: ["Sodium acetate", "CH3COONa"], start: "acid" } },
  { id: "formate", label: "Formic acid / formate", acid: "HCOOH", base: "HCOO⁻", pKas: [3.75], z0: 0, k: 0,
    weigh: { acid: ["Formic acid", "HCOOH"], base: ["Sodium formate", "HCOONa"], start: "acid" } },
  { id: "lactate", label: "Lactic acid / lactate", acid: "Lactic acid", base: "Lactate", pKas: [3.86], z0: 0, k: 0,
    weigh: { acid: ["Lactic acid", "C3H6O3"], base: ["Sodium lactate", "NaC3H5O3"], start: "acid" } },
  { id: "citrate1", label: "Citrate, first pair (pKa 3.13)", acid: "H₃Cit", base: "H₂Cit⁻", pKas: [3.13, 4.76, 6.4], z0: 0, k: 0,
    weigh: { acid: ["Citric acid", "H3C6H5O7"], base: ["Monosodium citrate", "NaH2C6H5O7"], start: "acid" } },
  { id: "citrate2", label: "Citrate, second pair (pKa 4.76)", acid: "H₂Cit⁻", base: "HCit²⁻", pKas: [3.13, 4.76, 6.4], z0: 0, k: 1,
    weigh: { acid: ["Monosodium citrate", "NaH2C6H5O7"], base: ["Disodium citrate", "Na2HC6H5O7"], start: "acid" } },
  { id: "citrate3", label: "Citrate, third pair (pKa 6.40)", acid: "HCit²⁻", base: "Cit³⁻", pKas: [3.13, 4.76, 6.4], z0: 0, k: 2,
    weigh: { acid: ["Disodium citrate", "Na2HC6H5O7"], base: ["Trisodium citrate", "Na3C6H5O7"], start: "acid" } },
  { id: "carbonate1", label: "Carbonic acid / bicarbonate (pKa 6.35)", acid: "H₂CO₃", base: "HCO₃⁻", pKas: [6.35, 10.33], z0: 0, k: 0 },
  { id: "carbonate2", label: "Bicarbonate / carbonate (pKa 10.33)", acid: "HCO₃⁻", base: "CO₃²⁻", pKas: [6.35, 10.33], z0: 0, k: 1,
    weigh: { acid: ["Sodium bicarbonate", "NaHCO3"], base: ["Sodium carbonate", "Na2CO3"], start: "acid" } },
  { id: "phosphate1", label: "Phosphoric acid / dihydrogen phosphate (pKa 2.15)", acid: "H₃PO₄", base: "H₂PO₄⁻", pKas: [2.15, 7.2, 12.35], z0: 0, k: 0,
    weigh: { acid: ["Phosphoric acid", "H3PO4"], base: ["Sodium dihydrogen phosphate", "NaH2PO4"], start: "acid" } },
  { id: "phosphate2", label: "Dihydrogen / hydrogen phosphate (pKa 7.20)", acid: "H₂PO₄⁻", base: "HPO₄²⁻", pKas: [2.15, 7.2, 12.35], z0: 0, k: 1,
    weigh: { acid: ["Sodium dihydrogen phosphate", "NaH2PO4"], base: ["Disodium hydrogen phosphate", "Na2HPO4"], start: "acid" } },
  { id: "phosphate3", label: "Hydrogen phosphate / phosphate (pKa 12.35)", acid: "HPO₄²⁻", base: "PO₄³⁻", pKas: [2.15, 7.2, 12.35], z0: 0, k: 2,
    weigh: { acid: ["Disodium hydrogen phosphate", "Na2HPO4"], base: ["Trisodium phosphate", "Na3PO4"], start: "acid" } },
  { id: "mes", label: "MES (pKa 6.15)", acid: "MES (acid form)", base: "MES (base form)", pKas: [6.15], z0: 0, k: 0,
    weigh: { acid: ["MES", "C6H13NO4S"], base: ["MES sodium salt", "C6H12NNaO4S"], start: "acid" } },
  { id: "mops", label: "MOPS (pKa 7.20)", acid: "MOPS (acid form)", base: "MOPS (base form)", pKas: [7.2], z0: 0, k: 0,
    weigh: { acid: ["MOPS", "C7H15NO4S"], base: ["MOPS sodium salt", "C7H14NNaO4S"], start: "acid" } },
  { id: "hepes", label: "HEPES (pKa 7.48)", acid: "HEPES (acid form)", base: "HEPES (base form)", pKas: [7.48], z0: 0, k: 0,
    weigh: { acid: ["HEPES", "C8H18N2O4S"], base: ["HEPES sodium salt", "C8H17N2NaO4S"], start: "acid" } },
  { id: "tris", label: "Tris (pKa 8.07)", acid: "Tris-H⁺", base: "Tris", pKas: [8.07], z0: 1, k: 0,
    weigh: { acid: ["Tris hydrochloride", "C4H12ClNO3"], base: ["Tris", "C4H11NO3"], start: "base" } },
  { id: "ammonium", label: "Ammonium / ammonia (pKa 9.25)", acid: "NH₄⁺", base: "NH₃", pKas: [9.25], z0: 1, k: 0,
    weigh: { acid: ["Ammonium chloride", "NH4Cl"], base: ["Ammonia", "NH3"], start: "acid" } },
  { id: "borate", label: "Boric acid / borate (pKa 9.24)", acid: "B(OH)₃", base: "B(OH)₄⁻", pKas: [9.24], z0: 0, k: 0,
    weigh: { acid: ["Boric acid", "H3BO3"], start: "acid" } },
  { id: "glycine1", label: "Glycine cation / zwitterion (pKa 2.34)", acid: "Gly-H⁺", base: "Gly (zwitterion)", pKas: [2.34, 9.6], z0: 1, k: 0,
    weigh: { acid: ["Glycine hydrochloride", "C2H6ClNO2"], base: ["Glycine", "C2H5NO2"], start: "base" } },
  { id: "glycine2", label: "Glycine zwitterion / anion (pKa 9.60)", acid: "Gly (zwitterion)", base: "Gly⁻", pKas: [2.34, 9.6], z0: 1, k: 1,
    weigh: { acid: ["Glycine", "C2H5NO2"], base: ["Sodium glycinate", "C2H4NNaO2"], start: "acid" } },
];

/** Indicators: transition range in pH and the colour change. */
export const INDICATORS = [
  { name: "Thymol blue (acid range)", lo: 1.2, hi: 2.8, from: "red", to: "yellow" },
  { name: "Methyl orange", lo: 3.1, hi: 4.4, from: "red", to: "yellow" },
  { name: "Bromocresol green", lo: 3.8, hi: 5.4, from: "yellow", to: "blue" },
  { name: "Methyl red", lo: 4.4, hi: 6.2, from: "red", to: "yellow" },
  { name: "Bromothymol blue", lo: 6.0, hi: 7.6, from: "yellow", to: "blue" },
  { name: "Phenol red", lo: 6.8, hi: 8.4, from: "yellow", to: "red" },
  { name: "Thymol blue (base range)", lo: 8.0, hi: 9.6, from: "yellow", to: "blue" },
  { name: "Phenolphthalein", lo: 8.3, hi: 10.0, from: "colourless", to: "pink" },
  { name: "Thymolphthalein", lo: 9.3, hi: 10.5, from: "colourless", to: "blue" },
  { name: "Alizarin yellow R", lo: 10.1, hi: 12.0, from: "yellow", to: "red" },
];

// ---- Cases -------------------------------------------------------------------

/**
 * Solve one acid, base or salt solution. spec:
 *  { kind, C, protons?, hydroxides?, pKas?, z0?, k? } with C in mol/L.
 * Returns { pH, h, system } where system can be reused for distributions.
 */
export function solveSolution(spec, pKw = 14) {
  const sys = { species: [], cations: 0, anions: 0 };
  if (spec.kind === "strong-acid") sys.anions = spec.C * (spec.protons || 1);
  else if (spec.kind === "strong-base") sys.cations = spec.C * (spec.hydroxides || 1);
  else if (spec.kind === "weak-acid") sys.species.push({ C: spec.C, pKas: spec.pKas, z0: 0 });
  else if (spec.kind === "salt") return { ...solveH(bufferSystem(spec, spec.C, 0), pKw), system: bufferSystem(spec, spec.C, 0) };
  else if (spec.kind === "weak-base") {
    // BH+ is the fully protonated form; the base is dissolved alone, so no counter-ion.
    sys.species.push({ C: spec.C, pKas: spec.pKas, z0: spec.z0 ?? 1 });
  }
  const r = solveH(sys, pKw);
  return { ...r, system: sys };
}

/**
 * Weak system with a given composition: `acidC` mol/L of the form with k
 * protons lost and `baseC` mol/L of the next form, with spectator ions
 * (Na+, Cl-, ...) carrying whatever charge the stated composition needs.
 * Used for buffers and for salts of weak acids and bases.
 */
export function bufferSystem(pair, acidC, baseC) {
  const qAcid = pair.z0 - pair.k;
  const qBase = qAcid - 1;
  const net = acidC * qAcid + baseC * qBase; // charge carried by the weak species
  const sys = { species: [{ C: acidC + baseC, pKas: pair.pKas, z0: pair.z0 }], cations: 0, anions: 0 };
  if (net < 0) sys.cations = -net;
  else if (net > 0) sys.anions = net;
  return sys;
}

/**
 * Titration curve. spec:
 *  analyte: { kind: "strong-acid" | "strong-base" | "weak-acid" | "weak-base", C, V (L), protons?, pKas?, z0? }
 *  titrant: { C } (strong base for acids, strong acid for bases)
 * Returns { veq: [L], points: [{ V, pH }], v at which each point is computed }.
 */
export function titrationSystem(analyte, titrant, Vt, pKw = 14) {
  const Va = analyte.V;
  const V = Va + Vt;
  const Ca = (analyte.C * Va) / V;
  const T = (titrant.C * Vt) / V;
  const sys = { species: [], cations: 0, anions: 0 };
  switch (analyte.kind) {
    case "strong-acid":
      sys.anions = Ca * (analyte.protons || 1);
      sys.cations = T; // titrant is NaOH
      break;
    case "weak-acid":
      sys.species.push({ C: Ca, pKas: analyte.pKas, z0: 0 });
      sys.cations = T;
      break;
    case "strong-base":
      sys.cations = Ca * (analyte.hydroxides || 1);
      sys.anions = T; // titrant is HCl
      break;
    case "weak-base":
      sys.species.push({ C: Ca, pKas: analyte.pKas, z0: analyte.z0 ?? 1 });
      sys.anions = T;
      break;
    default:
      throw new Error("Unknown analyte");
  }
  const r = solveH(sys, pKw);
  return { ...r, system: sys };
}

/** Equivalence volumes in litres for an analyte and titrant concentration. */
export function equivalenceVolumes(analyte, titrant) {
  const mol = analyte.C * analyte.V;
  const per =
    analyte.kind === "strong-acid"
      ? analyte.protons || 1
      : analyte.kind === "strong-base"
        ? analyte.hydroxides || 1
        : analyte.pKas.length;
  const out = [];
  if (analyte.kind === "strong-acid" || analyte.kind === "strong-base") out.push((mol * per) / titrant.C);
  else for (let k = 1; k <= per; k++) out.push((mol * k) / titrant.C);
  return out;
}

/** Sample the curve from 0 to `extent` times the last equivalence volume. */
export function titrationCurve(analyte, titrant, pKw = 14, extent = 1.6, steps = 400) {
  const veq = equivalenceVolumes(analyte, titrant);
  const vmax = veq[veq.length - 1] * extent;
  const vols = new Set();
  for (let i = 0; i <= steps; i++) vols.add((vmax * i) / steps);
  // Denser sampling near each equivalence point, where pH changes fastest.
  for (const ve of veq) for (let i = -40; i <= 40; i++) vols.add(Math.max(0, ve * (1 + i * 0.0005)));
  const sorted = [...vols].sort((a, b) => a - b);
  const points = sorted.map((V) => ({ V, pH: titrationSystem(analyte, titrant, V, pKw).pH }));
  return { veq, vmax, points };
}

/** Indicators whose transition range sits inside the pH jump around an equivalence point. */
export function indicatorsFor(pHLow, pHHigh) {
  const mid = (a, b) => (a + b) / 2;
  return INDICATORS.filter((i) => i.lo < pHHigh && i.hi > pHLow).sort(
    (a, b) => Math.abs(mid(a.lo, a.hi) - mid(pHLow, pHHigh)) - Math.abs(mid(b.lo, b.hi) - mid(pHLow, pHHigh)),
  );
}

/** Common substances for the reference table: name, typical pH. */
export const COMMON = [
  ["Battery acid", 0.5],
  ["Stomach acid", 1.5],
  ["Lemon juice", 2.4],
  ["Vinegar", 2.9],
  ["Tomato juice", 4.1],
  ["Black coffee", 5.0],
  ["Milk", 6.5],
  ["Pure water (25 °C)", 7.0],
  ["Blood", 7.4],
  ["Sea water", 8.1],
  ["Baking soda solution", 8.3],
  ["Milk of magnesia", 10.5],
  ["Household ammonia", 11.5],
  ["Bleach", 12.5],
  ["Drain cleaner", 14.0],
];
