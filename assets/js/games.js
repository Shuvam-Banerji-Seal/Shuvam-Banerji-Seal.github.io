/* ================================================================
   CHEMISTRY GAMES: six short quizzes.
   - question banks with difficulty tiers (easy < medium < hard pools)
   - answers never repeat inside one question, distractors are checked
   - balanced equations are verified by counting atoms, not stored by hand
   - best scores saved per game and difficulty (localStorage)
   - keyboard: 1 to 4 pick an answer, Enter moves on, native dialogs
   ================================================================ */

const STORE_KEY = "chemGames:v2";
const SOUND_KEY = "gameSound";
const DIFF_KEY = "chemGames:difficulty";

const DIFFICULTY = {
  easy: { label: "Easy", n: 10, time: 0, tier: 1, similar: false },
  medium: { label: "Medium", n: 15, time: 30, tier: 2, similar: false },
  hard: { label: "Hard", n: 20, time: 15, tier: 3, similar: true },
};

const TITLES = {
  elements: "Element quiz",
  formulas: "Formula master",
  balance: "Balance blitz",
  periodic: "Periodic puzzle",
  ions: "Ion challenger",
  reactions: "Reaction types",
};

const $ = (id) => document.getElementById(id);

/* ---------------------------------------------------------------- */
/* Small helpers                                                     */
/* ---------------------------------------------------------------- */

/** Fisher-Yates, returns a new array. */
export function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function esc(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Chemistry text to HTML. Digits after a letter or ")" become subscripts,
 * "^2-" becomes a superscript charge, "->" becomes an arrow.
 */
export function chem(text) {
  return esc(text)
    .replace(/-&gt;/g, "→")
    .replace(/([A-Za-z)\]])(\d+)/g, "$1<sub>$2</sub>")
    .replace(
      /\^(\d*)([+-])/g,
      (_, n, sign) => `<sup>${n}${sign === "-" ? "−" : "+"}</sup>`,
    );
}

/** Atom counts of a formula such as Al2(SO4)3. */
export function atoms(formula) {
  const stack = [{}];
  const re = /([A-Z][a-z]?)(\d*)|(\()|\)(\d*)/g;
  let m;
  while ((m = re.exec(formula))) {
    const top = stack[stack.length - 1];
    if (m[1]) {
      top[m[1]] = (top[m[1]] || 0) + (Number(m[2]) || 1);
    } else if (m[3]) {
      stack.push({});
    } else {
      const inner = stack.pop();
      const outer = stack[stack.length - 1];
      const k = Number(m[4]) || 1;
      for (const el of Object.keys(inner)) {
        outer[el] = (outer[el] || 0) + inner[el] * k;
      }
    }
  }
  return stack[0];
}

/** Total atoms on one side of an equation for the given coefficients. */
function sideCounts(formulas, coefs) {
  const total = {};
  formulas.forEach((f, i) => {
    const counts = atoms(f);
    for (const el of Object.keys(counts)) {
      total[el] = (total[el] || 0) + counts[el] * coefs[i];
    }
  });
  return total;
}

export function isBalanced(eq, coefs) {
  const left = sideCounts(eq.left, coefs.slice(0, eq.left.length));
  const right = sideCounts(eq.right, coefs.slice(eq.left.length));
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const k of keys) {
    if ((left[k] || 0) !== (right[k] || 0)) return false;
  }
  return true;
}

function equationText(eq, coefs) {
  const side = (formulas, offset) =>
    formulas
      .map((f, i) => `${coefs[offset + i] > 1 ? coefs[offset + i] : ""}${f}`)
      .join(" + ");
  return `${side(eq.left, 0)} -> ${side(eq.right, eq.left.length)}`;
}

function countsText(counts) {
  return Object.keys(counts)
    .sort()
    .map((k) => `${k} ${counts[k]}`)
    .join(", ");
}

/** `n` distinct options: the correct one plus distractors, shuffled. */
function makeOptions(correct, pool, { n = 4, similar = false, near } = {}) {
  const others = [...new Set(pool.filter((x) => x !== correct))];
  let chosen;
  if (similar && near) {
    const scored = shuffle(others).sort((a, b) => near(correct, b) - near(correct, a));
    chosen = scored.slice(0, n - 1);
  } else {
    chosen = shuffle(others).slice(0, n - 1);
  }
  return shuffle([correct, ...chosen]);
}

const hl = (html) => `<span class="highlight">${html}</span>`;

/* ---------------------------------------------------------------- */
/* Data                                                              */
/* ---------------------------------------------------------------- */

// [Z, symbol, name, group (null for f-block), period, family, tier]
const ELEMENT_ROWS = [
  [1, "H", "Hydrogen", 1, 1, "nonmetal", 1],
  [2, "He", "Helium", 18, 1, "noble gas", 1],
  [3, "Li", "Lithium", 1, 2, "alkali metal", 1],
  [4, "Be", "Beryllium", 2, 2, "alkaline earth metal", 2],
  [5, "B", "Boron", 13, 2, "metalloid", 1],
  [6, "C", "Carbon", 14, 2, "nonmetal", 1],
  [7, "N", "Nitrogen", 15, 2, "nonmetal", 1],
  [8, "O", "Oxygen", 16, 2, "nonmetal", 1],
  [9, "F", "Fluorine", 17, 2, "halogen", 1],
  [10, "Ne", "Neon", 18, 2, "noble gas", 1],
  [11, "Na", "Sodium", 1, 3, "alkali metal", 1],
  [12, "Mg", "Magnesium", 2, 3, "alkaline earth metal", 1],
  [13, "Al", "Aluminium", 13, 3, "post-transition metal", 1],
  [14, "Si", "Silicon", 14, 3, "metalloid", 1],
  [15, "P", "Phosphorus", 15, 3, "nonmetal", 1],
  [16, "S", "Sulfur", 16, 3, "nonmetal", 1],
  [17, "Cl", "Chlorine", 17, 3, "halogen", 1],
  [18, "Ar", "Argon", 18, 3, "noble gas", 1],
  [19, "K", "Potassium", 1, 4, "alkali metal", 1],
  [20, "Ca", "Calcium", 2, 4, "alkaline earth metal", 1],
  [21, "Sc", "Scandium", 3, 4, "transition metal", 3],
  [22, "Ti", "Titanium", 4, 4, "transition metal", 2],
  [23, "V", "Vanadium", 5, 4, "transition metal", 3],
  [24, "Cr", "Chromium", 6, 4, "transition metal", 2],
  [25, "Mn", "Manganese", 7, 4, "transition metal", 2],
  [26, "Fe", "Iron", 8, 4, "transition metal", 1],
  [27, "Co", "Cobalt", 9, 4, "transition metal", 2],
  [28, "Ni", "Nickel", 10, 4, "transition metal", 2],
  [29, "Cu", "Copper", 11, 4, "transition metal", 1],
  [30, "Zn", "Zinc", 12, 4, "transition metal", 1],
  [31, "Ga", "Gallium", 13, 4, "post-transition metal", 3],
  [32, "Ge", "Germanium", 14, 4, "metalloid", 3],
  [33, "As", "Arsenic", 15, 4, "metalloid", 2],
  [34, "Se", "Selenium", 16, 4, "nonmetal", 3],
  [35, "Br", "Bromine", 17, 4, "halogen", 2],
  [36, "Kr", "Krypton", 18, 4, "noble gas", 2],
  [37, "Rb", "Rubidium", 1, 5, "alkali metal", 3],
  [38, "Sr", "Strontium", 2, 5, "alkaline earth metal", 3],
  [47, "Ag", "Silver", 11, 5, "transition metal", 1],
  [50, "Sn", "Tin", 14, 5, "post-transition metal", 2],
  [53, "I", "Iodine", 17, 5, "halogen", 2],
  [54, "Xe", "Xenon", 18, 5, "noble gas", 2],
  [55, "Cs", "Caesium", 1, 6, "alkali metal", 3],
  [56, "Ba", "Barium", 2, 6, "alkaline earth metal", 2],
  [74, "W", "Tungsten", 6, 6, "transition metal", 3],
  [78, "Pt", "Platinum", 10, 6, "transition metal", 2],
  [79, "Au", "Gold", 11, 6, "transition metal", 1],
  [80, "Hg", "Mercury", 12, 6, "transition metal", 2],
  [82, "Pb", "Lead", 14, 6, "post-transition metal", 1],
  [86, "Rn", "Radon", 18, 6, "noble gas", 3],
  [92, "U", "Uranium", null, 7, "actinide", 2],
];

export const ELEMENTS = ELEMENT_ROWS.map(([z, sym, name, g, p, family, tier]) => ({
  z,
  sym,
  name,
  g,
  p,
  family,
  tier,
}));

const FAMILIES = [...new Set(ELEMENTS.map((e) => e.family))];

// [formula, name, tier]
export const COMPOUNDS = [
  ["H2O", "Water", 1],
  ["NaCl", "Sodium chloride", 1],
  ["CO2", "Carbon dioxide", 1],
  ["H2SO4", "Sulfuric acid", 1],
  ["NaOH", "Sodium hydroxide", 1],
  ["HCl", "Hydrochloric acid", 1],
  ["NH3", "Ammonia", 1],
  ["CH4", "Methane", 1],
  ["C6H12O6", "Glucose", 1],
  ["CaCO3", "Calcium carbonate", 1],
  ["C2H5OH", "Ethanol", 1],
  ["HNO3", "Nitric acid", 1],
  ["H3PO4", "Phosphoric acid", 2],
  ["KMnO4", "Potassium permanganate", 2],
  ["Na2CO3", "Sodium carbonate", 2],
  ["NaHCO3", "Sodium hydrogencarbonate", 2],
  ["CaO", "Calcium oxide", 2],
  ["Ca(OH)2", "Calcium hydroxide", 2],
  ["MgSO4", "Magnesium sulfate", 2],
  ["KOH", "Potassium hydroxide", 2],
  ["CuSO4", "Copper(II) sulfate", 2],
  ["AgNO3", "Silver nitrate", 2],
  ["NH4Cl", "Ammonium chloride", 2],
  ["H2O2", "Hydrogen peroxide", 2],
  ["CH3COOH", "Acetic acid", 2],
  ["C3H8", "Propane", 2],
  ["C6H6", "Benzene", 2],
  ["SO2", "Sulfur dioxide", 2],
  ["CH3OH", "Methanol", 2],
  ["C12H22O11", "Sucrose", 2],
  ["FeCl3", "Iron(III) chloride", 3],
  ["Fe2O3", "Iron(III) oxide", 3],
  ["C2H4", "Ethene", 3],
  ["N2O", "Dinitrogen monoxide", 3],
  ["NO2", "Nitrogen dioxide", 3],
  ["HF", "Hydrofluoric acid", 3],
  ["Al2O3", "Aluminium oxide", 3],
  ["K2Cr2O7", "Potassium dichromate", 3],
  ["Na2S2O3", "Sodium thiosulfate", 3],
  ["Al2(SO4)3", "Aluminium sulfate", 3],
].map(([formula, name, tier]) => ({ formula, name, tier }));

// [ion, name, charge, tier]
const ION_ROWS = [
  ["H^+", "Hydrogen", "+1", 1],
  ["Na^+", "Sodium", "+1", 1],
  ["K^+", "Potassium", "+1", 1],
  ["NH4^+", "Ammonium", "+1", 1],
  ["Li^+", "Lithium", "+1", 2],
  ["Ag^+", "Silver", "+1", 2],
  ["Ca^2+", "Calcium", "+2", 1],
  ["Mg^2+", "Magnesium", "+2", 1],
  ["Zn^2+", "Zinc", "+2", 2],
  ["Cu^2+", "Copper(II)", "+2", 2],
  ["Fe^2+", "Iron(II)", "+2", 3],
  ["Al^3+", "Aluminium", "+3", 1],
  ["Fe^3+", "Iron(III)", "+3", 3],
  ["Cl^-", "Chloride", "−1", 1],
  ["Br^-", "Bromide", "−1", 1],
  ["F^-", "Fluoride", "−1", 1],
  ["I^-", "Iodide", "−1", 2],
  ["OH^-", "Hydroxide", "−1", 1],
  ["NO3^-", "Nitrate", "−1", 1],
  ["HCO3^-", "Hydrogencarbonate", "−1", 2],
  ["MnO4^-", "Permanganate", "−1", 3],
  ["O^2-", "Oxide", "−2", 1],
  ["S^2-", "Sulfide", "−2", 2],
  ["SO4^2-", "Sulfate", "−2", 1],
  ["CO3^2-", "Carbonate", "−2", 1],
  ["SO3^2-", "Sulfite", "−2", 3],
  ["Cr2O7^2-", "Dichromate", "−2", 3],
  ["PO4^3-", "Phosphate", "−3", 2],
  ["N^3-", "Nitride", "−3", 3],
].map(([ion, name, charge, tier]) => ({ ion, name, charge, tier }));

const CHARGES = ["+1", "+2", "+3", "−1", "−2", "−3"];

const REACTION_TYPES = {
  Synthesis: "Two or more substances combine into one product.",
  Decomposition: "One compound breaks down into simpler substances.",
  "Single replacement": "One element takes the place of another in a compound.",
  "Double replacement": "The ions of two compounds swap partners.",
  Combustion: "A fuel burns in oxygen, giving CO2 and H2O for hydrocarbons.",
  Neutralisation: "An acid and a base react to give a salt and water.",
};

// [equation, type, tier]
export const REACTIONS = [
  ["2H2 + O2 -> 2H2O", "Synthesis", 1],
  ["2H2O -> 2H2 + O2", "Decomposition", 1],
  ["Zn + 2HCl -> ZnCl2 + H2", "Single replacement", 1],
  ["CH4 + 2O2 -> CO2 + 2H2O", "Combustion", 1],
  ["2Na + Cl2 -> 2NaCl", "Synthesis", 1],
  ["CaCO3 -> CaO + CO2", "Decomposition", 1],
  ["HCl + NaOH -> NaCl + H2O", "Neutralisation", 1],
  ["C3H8 + 5O2 -> 3CO2 + 4H2O", "Combustion", 1],
  ["Fe + CuSO4 -> FeSO4 + Cu", "Single replacement", 2],
  ["AgNO3 + NaCl -> AgCl + NaNO3", "Double replacement", 2],
  ["N2 + 3H2 -> 2NH3", "Synthesis", 2],
  ["2KClO3 -> 2KCl + 3O2", "Decomposition", 2],
  ["BaCl2 + Na2SO4 -> BaSO4 + 2NaCl", "Double replacement", 2],
  ["H2SO4 + 2KOH -> K2SO4 + 2H2O", "Neutralisation", 2],
  ["2H2O2 -> 2H2O + O2", "Decomposition", 2],
  ["2C2H6 + 7O2 -> 4CO2 + 6H2O", "Combustion", 2],
  ["Cl2 + 2KBr -> 2KCl + Br2", "Single replacement", 3],
  ["Pb(NO3)2 + 2KI -> PbI2 + 2KNO3", "Double replacement", 3],
  ["2Al + 3Br2 -> 2AlBr3", "Synthesis", 3],
  ["CuCO3 -> CuO + CO2", "Decomposition", 3],
].map(([equation, type, tier]) => ({ equation, type, tier }));

// [reactants, products, coefficients, tier]
export const BALANCE = [
  [["H2", "O2"], ["H2O"], [2, 1, 2], 1],
  [["N2", "H2"], ["NH3"], [1, 3, 2], 1],
  [["CH4", "O2"], ["CO2", "H2O"], [1, 2, 1, 2], 1],
  [["Na", "Cl2"], ["NaCl"], [2, 1, 2], 1],
  [["Mg", "O2"], ["MgO"], [2, 1, 2], 1],
  [["Ca", "O2"], ["CaO"], [2, 1, 2], 1],
  [["Zn", "HCl"], ["ZnCl2", "H2"], [1, 2, 1, 1], 1],
  [["Na", "H2O"], ["NaOH", "H2"], [2, 2, 2, 1], 1],
  [["H2O2"], ["H2O", "O2"], [2, 2, 1], 1],
  [["KClO3"], ["KCl", "O2"], [2, 2, 3], 1],
  [["Fe", "O2"], ["Fe2O3"], [4, 3, 2], 2],
  [["Al", "O2"], ["Al2O3"], [4, 3, 2], 2],
  [["C3H8", "O2"], ["CO2", "H2O"], [1, 5, 3, 4], 2],
  [["Al", "HCl"], ["AlCl3", "H2"], [2, 6, 2, 3], 2],
  [["Ca(OH)2", "HCl"], ["CaCl2", "H2O"], [1, 2, 1, 2], 2],
  [["Fe2O3", "CO"], ["Fe", "CO2"], [1, 3, 2, 3], 2],
  [["P4", "O2"], ["P4O10"], [1, 5, 1], 2],
  [["CaCO3", "HCl"], ["CaCl2", "H2O", "CO2"], [1, 2, 1, 1, 1], 2],
  [["C2H6", "O2"], ["CO2", "H2O"], [2, 7, 4, 6], 3],
  [["C6H12O6", "O2"], ["CO2", "H2O"], [1, 6, 6, 6], 3],
  [["NH3", "O2"], ["NO", "H2O"], [4, 5, 4, 6], 3],
  [["Al(OH)3", "H2SO4"], ["Al2(SO4)3", "H2O"], [2, 3, 1, 6], 3],
  [["C4H10", "O2"], ["CO2", "H2O"], [2, 13, 8, 10], 3],
].map(([left, right, coefs, tier]) => ({ left, right, coefs, tier }));

/* ---------------------------------------------------------------- */
/* Question builders                                                 */
/* ---------------------------------------------------------------- */

/*
 * A question is { html, options: [raw strings], answer: raw string,
 * fmt: "text" | "chem", explain: html, plain: string }.
 * Templates return null when they do not apply to an item.
 */

function elementTemplates(cfg) {
  const info = (e) =>
    `${esc(e.name)} (${chem(e.sym)}) is ${/^[aeiou]/i.test(e.family) ? "an" : "a"} ${esc(e.family)} with atomic number ${e.z}` +
    (e.g ? `, in group ${e.g}, period ${e.p}.` : `, in period ${e.p}.`);
  const similarName = (a, b) => {
    const ea = ELEMENTS.find((x) => x.name === a);
    const eb = ELEMENTS.find((x) => x.name === b);
    return ea && eb ? (ea.family === eb.family ? 2 : 0) + (ea.p === eb.p ? 1 : 0) : 0;
  };
  return [
    (e, pool) => ({
      html: `Which element has the symbol ${hl(chem(e.sym))}?`,
      plain: `Symbol ${e.sym}`,
      options: makeOptions(e.name, pool.map((x) => x.name), { similar: cfg.similar, near: similarName }),
      answer: e.name,
      fmt: "text",
      explain: info(e),
    }),
    (e, pool) => ({
      html: `Which element has atomic number ${hl(e.z)}?`,
      plain: `Atomic number ${e.z}`,
      options: makeOptions(e.name, pool.map((x) => x.name), { similar: cfg.similar, near: similarName }),
      answer: e.name,
      fmt: "text",
      explain: info(e),
    }),
    (e, pool) => ({
      html: `What is the symbol for ${hl(esc(e.name))}?`,
      plain: `Symbol for ${e.name}`,
      options: makeOptions(e.sym, pool.map((x) => x.sym)),
      answer: e.sym,
      fmt: "chem",
      explain: info(e),
    }),
    cfg.tier >= 2
      ? (e) => ({
          html: `Which family does ${hl(esc(e.name))} belong to?`,
          plain: `Family of ${e.name}`,
          options: makeOptions(e.family, FAMILIES),
          answer: e.family,
          fmt: "text",
          explain: info(e),
        })
      : null,
  ].filter(Boolean);
}

function periodicTemplates() {
  const info = (e) =>
    `${esc(e.name)} (${chem(e.sym)}) is ${/^[aeiou]/i.test(e.family) ? "an" : "a"} ${esc(e.family)} in period ${e.p}` +
    (e.g ? `, group ${e.g}.` : ".");
  const groupOptions = (correct) =>
    makeOptions(
      String(correct),
      Array.from({ length: 18 }, (_, i) => String(i + 1)),
    );
  return [
    (e) => ({
      html: `Which period is ${hl(esc(e.name))} in?`,
      plain: `Period of ${e.name}`,
      options: makeOptions(String(e.p), ["1", "2", "3", "4", "5", "6", "7"]),
      answer: String(e.p),
      fmt: "text",
      explain: info(e),
    }),
    (e) =>
      e.g
        ? {
            html: `Which group is ${hl(esc(e.name))} in?`,
            plain: `Group of ${e.name}`,
            options: groupOptions(e.g),
            answer: String(e.g),
            fmt: "text",
            explain: info(e),
          }
        : null,
    (e, pool) =>
      e.g
        ? {
            html: `Which element is in group ${hl(e.g)}, period ${hl(e.p)}?`,
            plain: `Group ${e.g}, period ${e.p}`,
            options: makeOptions(
              e.name,
              pool.filter((x) => !(x.g === e.g && x.p === e.p)).map((x) => x.name),
            ),
            answer: e.name,
            fmt: "text",
            explain: info(e),
          }
        : null,
    (e, pool) => {
      const other = pool.filter((x) => x.family !== e.family).map((x) => x.name);
      if (other.length < 3) return null;
      const options = shuffle([e.name, ...shuffle(other).slice(0, 3)]);
      return {
        html: `Which of these is ${/^[aeiou]/i.test(e.family) ? "an" : "a"} ${hl(esc(e.family))}?`,
        plain: `Which is a ${e.family}`,
        options,
        answer: e.name,
        fmt: "text",
        explain: info(e),
      };
    },
  ];
}

function formulaTemplates(cfg) {
  const firstWord = (n) => n.split(/[\s(]/)[0];
  const nearName = (a, b) => (firstWord(a) === firstWord(b) ? 2 : 0) + (a.split(" ").pop() === b.split(" ").pop() ? 1 : 0);
  const nearFormula = (a, b) => {
    const ea = Object.keys(atoms(a));
    const eb = Object.keys(atoms(b));
    return ea.filter((x) => eb.includes(x)).length;
  };
  return [
    (c, pool) => ({
      html: `What is the name of ${hl(chem(c.formula))}?`,
      plain: `Name of ${c.formula}`,
      options: makeOptions(c.name, pool.map((x) => x.name), { similar: cfg.similar, near: nearName }),
      answer: c.name,
      fmt: "text",
      explain: `${chem(c.formula)} is ${esc(c.name.toLowerCase())}.`,
    }),
    (c, pool) => ({
      html: `What is the formula of ${hl(esc(c.name.toLowerCase()))}?`,
      plain: `Formula of ${c.name}`,
      options: makeOptions(c.formula, pool.map((x) => x.formula), { similar: cfg.similar, near: nearFormula }),
      answer: c.formula,
      fmt: "chem",
      explain: `${esc(c.name)} is ${chem(c.formula)}.`,
    }),
  ];
}

function ionTemplates(cfg) {
  const lowerFirst = (t) => t.charAt(0).toLowerCase() + t.slice(1);
  const nearCharge = (a, b) => {
    const ia = ION_ROWS.find((x) => x.ion === a || x.name === a);
    const ib = ION_ROWS.find((x) => x.ion === b || x.name === b);
    return ia && ib && ia.charge === ib.charge ? 1 : 0;
  };
  const info = (i) =>
    `The ${esc(lowerFirst(i.name))} ion is ${chem(i.ion)}, charge ${esc(i.charge)}.`;
  return [
    (i, pool) => ({
      html: `What is the name of ${hl(chem(i.ion))}?`,
      plain: `Name of ${i.ion}`,
      options: makeOptions(i.name, pool.map((x) => x.name), { similar: cfg.similar, near: nearCharge }),
      answer: i.name,
      fmt: "text",
      explain: info(i),
    }),
    (i, pool) => ({
      html: `Which formula is the ${hl(esc(lowerFirst(i.name)))} ion?`,
      plain: `Ion for ${i.name}`,
      options: makeOptions(i.ion, pool.map((x) => x.ion), { similar: cfg.similar, near: nearCharge }),
      answer: i.ion,
      fmt: "chem",
      explain: info(i),
    }),
    (i) => ({
      html: `What is the charge of ${hl(chem(i.ion))}?`,
      plain: `Charge of ${i.ion}`,
      options: makeOptions(i.charge, CHARGES),
      answer: i.charge,
      fmt: "text",
      explain: info(i),
    }),
  ];
}

function reactionTemplates() {
  const types = Object.keys(REACTION_TYPES);
  return [
    (r) => ({
      html: `What type of reaction is ${hl(chem(r.equation))}?`,
      plain: `Type of ${r.equation}`,
      options: makeOptions(r.type, types),
      answer: r.type,
      fmt: "text",
      explain: `${esc(r.type)}. ${chem(REACTION_TYPES[r.type])}`,
    }),
    (r, pool) => {
      const wrong = shuffle(pool.filter((x) => x.type !== r.type));
      const picked = [];
      for (const w of wrong) {
        if (!picked.some((p) => p.type === w.type)) picked.push(w);
        if (picked.length === 3) break;
      }
      if (picked.length < 3) return null;
      return {
        html: `Which of these is a ${hl(esc(r.type.toLowerCase()))} reaction?`,
        plain: `Which is ${r.type}`,
        options: shuffle([r.equation, ...picked.map((p) => p.equation)]),
        answer: r.equation,
        fmt: "chem",
        explain: `${chem(r.equation)} is ${esc(r.type.toLowerCase())}. ${chem(REACTION_TYPES[r.type])}`,
      };
    },
  ];
}

function balanceQuestion(eq) {
  const n = eq.coefs.length;
  const key = (c) => c.join(",");
  const correctKey = key(eq.coefs);
  const seen = new Set([correctKey]);
  const wrong = [];
  const addIfWrong = (coefs) => {
    const k = key(coefs);
    if (seen.has(k) || coefs.some((c) => c < 1 || c > 14)) return;
    if (isBalanced(eq, coefs)) return; // a multiple of the answer is balanced too
    seen.add(k);
    wrong.push(coefs);
  };
  // The unbalanced starting equation is the classic wrong answer.
  addIfWrong(new Array(n).fill(1));
  let guard = 0;
  while (wrong.length < 3 && guard < 200) {
    guard += 1;
    const c = [...eq.coefs];
    const edits = 1 + Math.floor(Math.random() * 2);
    for (let e = 0; e < edits; e += 1) {
      const idx = Math.floor(Math.random() * n);
      c[idx] += Math.random() < 0.5 ? -1 : 1;
    }
    addIfWrong(c);
  }
  const texts = wrong.slice(0, 3).map((c) => equationText(eq, c));
  const answer = equationText(eq, eq.coefs);
  const left = sideCounts(eq.left, eq.coefs.slice(0, eq.left.length));
  const right = sideCounts(eq.right, eq.coefs.slice(eq.left.length));
  return {
    html: `Which equation is balanced?`,
    plain: "Which equation is balanced",
    options: shuffle([answer, ...texts]),
    answer,
    fmt: "chem",
    explain: `The balanced equation is ${chem(answer)}. Atoms on the left: ${esc(countsText(left))}. On the right: ${esc(countsText(right))}.`,
  };
}

/** Take `n` questions: one per item first, then reuse items with other templates. */
function pickQuestions(items, templates, n) {
  const out = [];
  const used = new Set();
  const pairs = shuffle(
    items.flatMap((item, ii) => templates.map((tpl, ti) => ({ item, tpl, key: `${ii}:${ti}`, ii }))),
  );
  const seenQuestions = new Set();
  for (let pass = 0; pass < 3 && out.length < n; pass += 1) {
    const itemsUsed = pass === 0 ? new Set() : null;
    for (const p of pairs) {
      if (out.length >= n) break;
      if (used.has(p.key)) continue;
      if (itemsUsed && itemsUsed.has(p.ii)) continue;
      const q = p.tpl(p.item, items);
      if (!q) continue;
      const sig = `${q.plain}|${q.answer}`;
      if (seenQuestions.has(sig)) continue;
      seenQuestions.add(sig);
      used.add(p.key);
      if (itemsUsed) itemsUsed.add(p.ii);
      out.push(q);
    }
  }
  return out;
}

export function buildQuestions(game, difficulty) {
  const cfg = DIFFICULTY[difficulty];
  const tierOf = (x) => x.tier <= cfg.tier;
  switch (game) {
    case "elements":
      return pickQuestions(ELEMENTS.filter(tierOf), elementTemplates({ ...cfg }), cfg.n);
    case "periodic":
      return pickQuestions(ELEMENTS.filter(tierOf), periodicTemplates(), cfg.n);
    case "formulas":
      return pickQuestions(COMPOUNDS.filter(tierOf), formulaTemplates(cfg), cfg.n);
    case "ions":
      return pickQuestions(ION_ROWS.filter(tierOf), ionTemplates(cfg), cfg.n);
    case "reactions":
      return pickQuestions(REACTIONS.filter(tierOf), reactionTemplates(), cfg.n);
    case "balance":
      return shuffle(BALANCE.filter(tierOf))
        .slice(0, cfg.n)
        .map(balanceQuestion);
    default:
      return [];
  }
}

/* ---------------------------------------------------------------- */
/* Scores                                                            */
/* ---------------------------------------------------------------- */

function loadScores() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
    if (raw && typeof raw === "object") return raw;
  } catch (e) {
    /* fall through to migration */
  }
  const scores = {};
  // Older versions kept one raw score per game with no difficulty.
  for (const game of Object.keys(TITLES)) {
    try {
      const legacy = parseInt(localStorage.getItem(`highScore_${game}`) || "0", 10);
      if (legacy > 0 && legacy <= DIFFICULTY.easy.n) {
        scores[game] = { easy: { best: legacy, total: DIFFICULTY.easy.n, plays: 1 } };
      }
    } catch (e) {
      /* storage unavailable */
    }
  }
  return scores;
}

function saveScores(scores) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(scores));
  } catch (e) {
    /* private mode: scores last for this page view only */
  }
}

let scores = loadScores();

function recordScore(game, difficulty, score, total) {
  scores[game] = scores[game] || {};
  const entry = scores[game][difficulty] || { best: 0, total, plays: 0 };
  const isBest = score > entry.best;
  entry.plays += 1;
  entry.total = total;
  if (isBest) entry.best = score;
  entry.last = Date.now();
  scores[game][difficulty] = entry;
  saveScores(scores);
  return isBest;
}

/* ---------------------------------------------------------------- */
/* Sound                                                             */
/* ---------------------------------------------------------------- */

let soundOn = true;
try {
  soundOn = localStorage.getItem(SOUND_KEY) !== "false";
} catch (e) {
  soundOn = true;
}
let audioCtx = null;

function playSound(kind) {
  if (!soundOn) return;
  try {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return;
    if (!audioCtx) audioCtx = new Ctor();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const t = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    const steps = {
      correct: [[523.25, 0], [659.25, 0.1], 0.22],
      wrong: [[200, 0], [150, 0.15], 0.32],
      gameover: [[440, 0], [330, 0.2], 0.5],
    }[kind];
    if (!steps) return;
    const dur = steps[2];
    osc.frequency.setValueAtTime(steps[0][0], t + steps[0][1]);
    osc.frequency.setValueAtTime(steps[1][0], t + steps[1][1]);
    gain.gain.setValueAtTime(0.1, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.start(t);
    osc.stop(t + dur);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
  } catch (e) {
    /* audio is optional */
  }
}

/* ---------------------------------------------------------------- */
/* Game state and UI                                                 */
/* ---------------------------------------------------------------- */

const state = {
  game: null,
  difficulty: "easy",
  questions: [],
  i: 0,
  score: 0,
  streak: 0,
  bestStreak: 0,
  answered: false,
  missed: [],
  times: [],
  deadline: 0,
  qStart: 0,
  timerId: null,
  advanceId: null,
  picked: -1,
  pausedAt: 0,
};

function readDifficulty() {
  const checked = document.querySelector('input[name="difficulty"]:checked');
  return checked ? checked.value : "easy";
}

function describeDifficulty(d) {
  const c = DIFFICULTY[d];
  return `${c.n} questions, ${c.time ? `${c.time} seconds each` : "no timer"}.`;
}

function renderHome() {
  const d = readDifficulty();
  state.difficulty = d;
  $("diff-note").textContent = `${DIFFICULTY[d].label}: ${describeDifficulty(d)}`;
  let totalPlays = 0;
  for (const game of Object.keys(TITLES)) {
    for (const dd of Object.keys(DIFFICULTY)) {
      totalPlays += scores[game]?.[dd]?.plays || 0;
    }
    const el = $(`high-${game}`);
    if (!el) continue;
    const e = scores[game]?.[d];
    el.textContent = "";
    if (e) {
      const strong = document.createElement("strong");
      strong.textContent = `${e.best}/${e.total}`;
      el.append(
        `Best on ${DIFFICULTY[d].label.toLowerCase()}: `,
        strong,
        ` \u00B7 played ${e.plays} time${e.plays === 1 ? "" : "s"}`,
      );
    } else {
      el.textContent = `Not played on ${DIFFICULTY[d].label.toLowerCase()} yet.`;
    }
  }
  $("games-total").textContent = totalPlays
    ? `${totalPlays} round${totalPlays === 1 ? "" : "s"} played in total. `
    : "";
  $("reset-scores").hidden = totalPlays === 0;
}

function show(which) {
  $("games-home").hidden = which !== "home";
  $("game-container").hidden = which !== "game";
  $("results-container").hidden = which !== "results";
}

function clearTimers() {
  window.clearInterval(state.timerId);
  window.clearTimeout(state.advanceId);
  state.timerId = null;
  state.advanceId = null;
}

function startGame(game) {
  clearTimers();
  const d = readDifficulty();
  state.game = game;
  state.difficulty = d;
  state.questions = buildQuestions(game, d);
  state.i = 0;
  state.score = 0;
  state.streak = 0;
  state.bestStreak = 0;
  state.missed = [];
  state.times = [];
  state.answered = false;

  const total = state.questions.length;
  $("game-title").textContent = TITLES[game];
  $("game-diff").textContent = DIFFICULTY[d].label;
  $("score").textContent = "0";
  $("total-q").textContent = String(total);
  const bar = $("game-progress-bar");
  bar.setAttribute("aria-valuemax", String(total));
  bar.setAttribute("aria-valuenow", "0");
  $("game-progress").style.width = "0%";
  show("game");
  renderQuestion();
  $("game-container").scrollIntoView({ block: "start", behavior: "auto" });
}

function renderQuestion() {
  const q = state.questions[state.i];
  state.answered = false;
  state.picked = -1;
  $("timer-bar").classList.remove("answered");
  $("question-num").textContent = String(state.i + 1);
  $("game-feedback").textContent = "";
  $("game-next").hidden = true;

  const content = $("game-content");
  content.textContent = "";
  const qEl = document.createElement("p");
  qEl.className = "question-text";
  qEl.id = "q-text";
  qEl.innerHTML = q.html;
  const grid = document.createElement("div");
  grid.className = "options-grid";
  grid.setAttribute("role", "group");
  grid.setAttribute("aria-labelledby", "q-text");
  q.options.forEach((opt, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "option-btn";
    btn.dataset.index = String(idx);
    const key = document.createElement("span");
    key.className = "key";
    key.setAttribute("aria-hidden", "true");
    key.textContent = String(idx + 1);
    const label = document.createElement("span");
    label.className = "label";
    if (q.fmt === "chem") label.innerHTML = chem(opt);
    else label.textContent = opt;
    btn.append(key, label);
    btn.addEventListener("click", () => answer(idx));
    grid.appendChild(btn);
  });
  content.append(qEl, grid);

  state.qStart = performance.now();
  startTimer();
  grid.querySelector(".option-btn")?.focus({ preventScroll: true });
}

function startTimer() {
  const secs = DIFFICULTY[state.difficulty].time;
  const timerEl = $("game-timer");
  const bar = $("timer-bar");
  window.clearInterval(state.timerId);
  if (!secs) {
    timerEl.classList.remove("on", "danger");
    bar.hidden = true;
    return;
  }
  state.deadline = performance.now() + secs * 1000;
  timerEl.classList.add("on");
  bar.hidden = false;
  runTimer();
}

/** Stop the clock while the exit dialog is open, then give the time back. */
function pauseTimer() {
  if (state.timerId === null) return;
  window.clearInterval(state.timerId);
  state.timerId = null;
  state.pausedAt = performance.now();
}

function resumeTimer() {
  if (!state.pausedAt) return;
  state.deadline += performance.now() - state.pausedAt;
  state.pausedAt = 0;
  if (!state.answered && DIFFICULTY[state.difficulty].time) runTimer();
}

function runTimer() {
  const secs = DIFFICULTY[state.difficulty].time;
  const timerEl = $("game-timer");
  const bar = $("timer-bar");
  window.clearInterval(state.timerId);
  const tick = () => {
    const left = Math.max(0, state.deadline - performance.now());
    const whole = Math.ceil(left / 1000);
    timerEl.textContent = `0:${String(whole).padStart(2, "0")}`;
    $("timer-fill").style.width = `${(left / (secs * 1000)) * 100}%`;
    const danger = whole <= 5;
    timerEl.classList.toggle("danger", danger);
    bar.classList.toggle("danger", danger);
    if (left <= 0) answer(-1);
  };
  tick();
  if (!state.answered) state.timerId = window.setInterval(tick, 100);
}

function answer(idx) {
  if (state.answered) return;
  state.answered = true;
  window.clearInterval(state.timerId);
  state.timerId = null;
  const q = state.questions[state.i];
  const chosen = idx >= 0 ? q.options[idx] : null;
  const right = chosen === q.answer;
  state.times.push((performance.now() - state.qStart) / 1000);

  $("game-content")
    .querySelectorAll(".option-btn")
    .forEach((btn, i) => {
      btn.disabled = true;
      const mark = document.createElement("span");
      mark.className = "opt-mark";
      if (q.options[i] === q.answer) {
        btn.classList.add("correct");
        mark.textContent = right ? "Correct" : "Right answer";
        btn.append(mark);
      } else if (i === idx) {
        btn.classList.add("incorrect");
        mark.textContent = "Your answer";
        btn.append(mark);
      }
    });

  const fb = $("game-feedback");
  fb.textContent = "";
  const verdict = document.createElement("span");
  verdict.className = `verdict${right ? "" : " bad"}`;
  if (right) {
    state.score += 1;
    state.streak += 1;
    state.bestStreak = Math.max(state.bestStreak, state.streak);
    verdict.textContent = "Correct. ";
    playSound("correct");
  } else {
    state.streak = 0;
    verdict.textContent = idx < 0 ? "Time is up. " : "Not quite. ";
    state.missed.push({ q, chosen });
    playSound("wrong");
  }
  const detail = document.createElement("span");
  detail.innerHTML = q.explain;
  fb.append(verdict, detail);

  $("score").textContent = String(state.score);
  const done = state.i + 1;
  $("game-progress").style.width = `${(done / state.questions.length) * 100}%`;
  $("game-progress-bar").setAttribute("aria-valuenow", String(done));

  const last = state.i + 1 >= state.questions.length;
  $("next-btn").textContent = last ? "See results" : "Next question";
  $("game-next").hidden = false;
  $("timer-bar").classList.add("answered");
  $("next-btn").focus({ preventScroll: true });
  // A right answer moves on by itself; a wrong one waits so it can be read.
  if (right) state.advanceId = window.setTimeout(next, last ? 1000 : 1200);
}

function next() {
  window.clearTimeout(state.advanceId);
  state.advanceId = null;
  if (!state.answered) return;
  state.i += 1;
  if (state.i >= state.questions.length) showResults();
  else renderQuestion();
}

function showResults() {
  clearTimers();
  playSound("gameover");
  const total = state.questions.length;
  const score = state.score;
  const pct = total ? Math.round((score / total) * 100) : 0;
  const isBest = recordScore(state.game, state.difficulty, score, total);

  $("final-score").textContent = `${score}/${total}`;
  $("correct-count").textContent = String(score);
  $("accuracy").textContent = `${pct}%`;
  $("best-streak").textContent = String(state.bestStreak);
  const avg = state.times.length ? state.times.reduce((a, b) => a + b, 0) / state.times.length : 0;
  $("avg-time").textContent = `${avg.toFixed(1)} s`;
  $("new-high-score").hidden = !isBest;
  $("new-high-score").textContent = `New best score for ${DIFFICULTY[state.difficulty].label.toLowerCase()}.`;
  $("results-title").textContent =
    pct >= 90 ? "Outstanding" : pct >= 70 ? "Well done" : pct >= 50 ? "Good effort" : "Keep practising";
  $("results-message").textContent = `${TITLES[state.game]}, ${DIFFICULTY[state.difficulty].label.toLowerCase()}.`;

  const review = $("review");
  const list = $("review-list");
  list.textContent = "";
  review.hidden = state.missed.length === 0;
  for (const { q, chosen } of state.missed) {
    const li = document.createElement("li");
    const qt = document.createElement("p");
    qt.className = "review-q";
    qt.innerHTML = q.html.replace(/<span class="highlight">/g, "<span>");
    const a = document.createElement("p");
    a.className = "review-a";
    const fmt = (v) => (q.fmt === "chem" ? chem(v) : esc(v));
    a.innerHTML = `${chosen === null ? "You did not answer in time." : `You chose <strong>${fmt(chosen)}</strong>.`} ${q.explain}`;
    li.append(qt, a);
    list.appendChild(li);
  }
  show("results");
  $("results-title").focus({ preventScroll: true });
  $("results-container").scrollIntoView({ block: "start", behavior: "auto" });
}

function backToGames() {
  clearTimers();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  show("home");
  renderHome();
  const btn = state.game ? document.querySelector(`[data-play="${state.game}"]`) : null;
  btn?.focus({ preventScroll: false });
}

/* ---------------------------------------------------------------- */
/* Wiring                                                            */
/* ---------------------------------------------------------------- */

function syncSoundButton() {
  const btn = $("sound-btn");
  btn.textContent = soundOn ? "Sound on" : "Sound off";
  btn.setAttribute("aria-pressed", String(soundOn));
}

function init() {
  syncSoundButton();
  try {
    const saved = localStorage.getItem(DIFF_KEY);
    if (saved && DIFFICULTY[saved]) $(`diff-${saved}`).checked = true;
  } catch (e) {
    /* default stays easy */
  }
  renderHome();

  document.querySelectorAll('input[name="difficulty"]').forEach((r) =>
    r.addEventListener("change", () => {
      try {
        localStorage.setItem(DIFF_KEY, readDifficulty());
      } catch (e) {
        /* ignore */
      }
      renderHome();
    }),
  );
  document.querySelectorAll("[data-play]").forEach((b) =>
    b.addEventListener("click", () => startGame(b.dataset.play)),
  );
  $("sound-btn").addEventListener("click", () => {
    soundOn = !soundOn;
    try {
      localStorage.setItem(SOUND_KEY, String(soundOn));
    } catch (e) {
      /* ignore */
    }
    syncSoundButton();
    if (soundOn) playSound("correct");
  });
  $("help-btn").addEventListener("click", () => $("help-dialog").showModal());
  const openExit = () => {
    pauseTimer();
    $("exit-dialog").showModal();
  };
  $("exit-btn").addEventListener("click", openExit);
  $("exit-dialog").addEventListener("close", resumeTimer);
  $("keep-btn").addEventListener("click", () => $("exit-dialog").close());
  $("leave-btn").addEventListener("click", () => {
    state.pausedAt = 0;
    $("exit-dialog").close();
    backToGames();
  });
  $("next-btn").addEventListener("click", next);
  $("again-btn").addEventListener("click", () => startGame(state.game));
  $("more-btn").addEventListener("click", backToGames);

  const reset = $("reset-scores");
  let armed = false;
  reset.addEventListener("click", () => {
    if (!armed) {
      armed = true;
      reset.textContent = "Click again to delete all saved scores";
      window.setTimeout(() => {
        armed = false;
        reset.textContent = "Reset saved scores";
      }, 4000);
      return;
    }
    armed = false;
    scores = {};
    saveScores(scores);
    for (const game of Object.keys(TITLES)) {
      try {
        localStorage.removeItem(`highScore_${game}`);
      } catch (e) {
        /* ignore */
      }
    }
    reset.textContent = "Reset saved scores";
    renderHome();
  });

  const fs = $("fs-btn");
  fs.addEventListener("click", () => {
    const box = $("game-container");
    if (!document.fullscreenElement) box.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen();
  });
  document.addEventListener("fullscreenchange", () => {
    const on = Boolean(document.fullscreenElement);
    fs.setAttribute("aria-pressed", String(on));
    fs.textContent = on ? "Exit fullscreen" : "Fullscreen";
  });

  // Keyboard: 1 to 4 answer, Enter or N continue, Escape asks before leaving.
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.querySelector("dialog[open]")) return;
    if ($("game-container").hidden) return;
    if (e.key === "Escape") {
      // preventDefault: otherwise the same keypress closes the dialog again.
      e.preventDefault();
      openExit();
      return;
    }
    if (/^[1-9]$/.test(e.key) && !state.answered) {
      const idx = Number(e.key) - 1;
      if (idx < state.questions[state.i].options.length) {
        e.preventDefault();
        answer(idx);
      }
    } else if (state.answered && (e.key === "n" || e.key === "N")) {
      next();
    }
  });

  window.addEventListener("pagehide", () => {
    clearTimers();
    if (audioCtx) audioCtx.close().catch(() => {});
    audioCtx = null;
  });

  if (window.lucide && typeof window.lucide.createIcons === "function") {
    window.lucide.createIcons();
  }
  window.__games = { state, buildQuestions, startGame };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
}
