/* ================================================================
   JSONL STUDIO: parsing and conversion, no DOM.
   JSONL (JSON Lines / NDJSON), JSON arrays and CSV/TSV in both
   directions. Imported by assets/js/jsonl-studio.js and by the tests.
   ================================================================ */

/** Split text into lines, keeping 1-based line numbers. Handles \r\n. */
export function splitLines(text) {
  return String(text ?? "").replace(/^﻿/, "").split(/\r\n|\n|\r/);
}

/**
 * Turn V8 / SpiderMonkey / JavaScriptCore JSON.parse messages into one
 * short sentence with a column number where the engine gives a position.
 */
export function describeJsonError(err, source) {
  const msg = String((err && err.message) || err || "Invalid JSON");
  let col = null;
  const pos = /position (\d+)/i.exec(msg);
  if (pos) col = Number(pos[1]) + 1;
  const colM = /column (\d+)/i.exec(msg);
  if (col == null && colM) col = Number(colM[1]);
  let text = msg
    .replace(/^JSON\.parse:\s*/i, "")
    .replace(/\s*\(line \d+ column \d+\)/i, "")
    .replace(/\s*in JSON at position \d+.*$/i, "")
    .replace(/\s*at position \d+.*$/i, "")
    .replace(/^SyntaxError:\s*/i, "")
    .replace(/,\s*"[\s\S]*" is not valid JSON$/i, "")
    .replace(/^JSON Parse error:\s*/i, "")
    .trim();
  if (/^Unexpected end of JSON input$/i.test(text) || /end of data/i.test(text)) {
    text = "The line ends before the JSON value is complete";
    if (source != null) col = String(source).length + 1;
  }
  if (!text) text = "Invalid JSON";
  return { message: text, column: col };
}

/**
 * Parse JSON Lines. Blank lines are skipped (not errors). Each record keeps
 * the line it came from so errors and edits can point back to the source.
 *   -> { records: [{ value, line }], errors: [{ line, column, message, text }], lineCount }
 */
export function parseJsonl(text) {
  const lines = splitLines(text);
  const records = [];
  const errors = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw.trim()) continue;
    try {
      records.push({ value: JSON.parse(raw), line: i + 1 });
      const big = unsafeIntegers(raw);
      if (big.length)
        errors.push({
          line: i + 1,
          column: raw.indexOf(big[0]) + 1,
          message: `${big[0]} has more digits than a number can hold, so editing or converting this record would turn it into ${JSON.stringify(Number(big[0]))}`,
          text: raw,
          warning: true,
          big,
        });
    } catch (e) {
      const d = describeJsonError(e, raw);
      errors.push({ line: i + 1, column: d.column, message: d.message, text: raw });
    }
  }
  // A trailing newline leaves one empty "line" that nobody wrote.
  const lineCount = lines.length && lines[lines.length - 1] === "" ? lines.length - 1 : lines.length;
  return { records, errors, lineCount };
}

/** Integers in a JSON line that would lose digits when read as a number (long ids). */
export function unsafeIntegers(raw) {
  if (!/\d{16}/.test(raw)) return [];
  const bare = raw.replace(/"(?:\\.|[^"\\])*"/g, (s) => " ".repeat(s.length));
  return (bare.match(/-?\d[\d.eE+-]*/g) || []).filter((n) => /^-?\d+$/.test(n) && JSON.stringify(Number(n)) !== n);
}

/** Put quotes around the integers that would lose digits, so they are kept as text. */
export function quoteIntegers(raw, list) {
  const want = new Set(list);
  return raw.replace(/"(?:\\.|[^"\\])*"|-?\d[\d.eE+-]*/g, (t) => (want.has(t) ? `"${t}"` : t));
}

/**
 * Suggest a repair for a line that is not valid JSON: trailing commas, single
 * quotes, unquoted names, Python's True/False/None, comments, missing commas
 * and closing brackets, several values on one line.
 *   -> { lines: [json text, ...], fixes: ["removed a trailing comma", ...] } or null
 * Numbers and strings that were fine are copied as written.
 */
export function repairJson(src) {
  const s = String(src ?? "");
  const n = s.length;
  const fixes = new Set();
  let i = 0;
  const CLOSE = { '"': '"', "'": "'", "\u201c": "\u201d", "\u201d": "\u201d", "\u2018": "\u2019", "\u2019": "\u2019" };
  const isOpen = (c) => c === '"' || c in CLOSE;
  const skip = () => {
    for (;;) {
      while (i < n && /\s/.test(s[i])) i++;
      if (s.startsWith("//", i)) {
        fixes.add("removed a comment");
        i = n;
      } else if (s.startsWith("/*", i)) {
        fixes.add("removed a comment");
        const e = s.indexOf("*/", i + 2);
        i = e < 0 ? n : e + 2;
      } else return;
    }
  };
  const string = () => {
    const q = s[i++];
    const end = CLOSE[q];
    if (q === "'") fixes.add("changed single quotes to double quotes");
    else if (q !== '"') fixes.add("changed curly quotes to straight quotes");
    let out = '"';
    while (i < n && s[i] !== end) {
      const c = s[i];
      if (c === "\\") {
        const e = s[i + 1];
        if (e === "u" && /^[\da-fA-F]{4}$/.test(s.slice(i + 2, i + 6))) {
          out += s.slice(i, i + 6);
          i += 6;
        } else if (e && '"\\/bfnrt'.includes(e)) {
          out += c + e;
          i += 2;
        } else if (e === "'") {
          out += "'";
          i += 2;
        } else {
          fixes.add("escaped a backslash");
          out += "\\\\";
          i++;
        }
        continue;
      }
      if (c === '"') out += '\\"';
      else if (c < " ") {
        fixes.add("escaped a tab or line break inside text");
        out += JSON.stringify(c).slice(1, -1);
      } else out += c;
      i++;
    }
    if (i >= n) fixes.add("closed a quote");
    else i++;
    return out + '"';
  };
  const word = () => {
    const m = /^[^\s,:{}[\]"']+/.exec(s.slice(i));
    if (!m) return null;
    i += m[0].length;
    return m[0];
  };
  const WORDS = { true: "true", false: "false", null: "null", True: "true", False: "false", None: "null", undefined: "null", NaN: "null", Infinity: "null", "-Infinity": "null", TRUE: "true", FALSE: "false", NULL: "null" };
  const bare = (w) => {
    if (Object.hasOwn(WORDS, w)) {
      if (WORDS[w] !== w) fixes.add(`changed ${w} to ${WORDS[w]}`);
      return WORDS[w];
    }
    if (/^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(w)) return w;
    if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(w) && !/^[+-]?0\d/.test(w) && Number.isFinite(Number(w))) {
      const fixed = w.replace(/^\+/, "").replace(/^(-?)\./, "$10.").replace(/\.(?=$|[eE])/, "");
      fixes.add(`wrote ${w} as ${fixed}`);
      return fixed;
    }
    fixes.add(`put quotes around ${w.length > 24 ? w.slice(0, 24) + "…" : w}`);
    return JSON.stringify(w);
  };
  // Items of an object or list, up to its closing bracket.
  const group = (open, depth) => {
    const close = open === "{" ? "}" : "]";
    const items = [];
    for (;;) {
      skip();
      let commas = 0;
      while (s[i] === ",") {
        commas++;
        i++;
        skip();
      }
      const over = i >= n || s[i] === close || s[i] === "}" || s[i] === "]";
      if (commas > (over || !items.length ? 0 : 1)) fixes.add(over ? "removed a trailing comma" : "removed an extra comma");
      if (over) {
        if (s[i] === close) i++;
        else fixes.add(`added a missing ${close}`);
        return open + items.join(",") + close;
      }
      if (items.length && !commas) fixes.add("added a missing comma");
      if (open === "[") {
        const v = value(depth + 1);
        if (v == null) return null;
        items.push(v);
        continue;
      }
      let key;
      if (isOpen(s[i])) key = string();
      else {
        const w = word();
        if (w == null) return null;
        fixes.add("put quotes around a field name");
        key = JSON.stringify(w);
      }
      skip();
      if (s[i] === ":" || s[i] === "=") {
        if (s[i] === "=") fixes.add("changed = to :");
        i++;
      } else return null;
      skip();
      const v = i >= n || s[i] === "," || s[i] === "}" ? (fixes.add("filled in null for a missing value"), "null") : value(depth + 1);
      if (v == null) return null;
      items.push(`${key}:${v}`);
    }
  };
  const value = (depth) => {
    if (depth > 200) return null;
    skip();
    const c = s[i];
    if (c === "{" || c === "[") {
      i++;
      return group(c, depth);
    }
    if (isOpen(c)) return string();
    const w = word();
    return w == null ? null : bare(w);
  };

  const lines = [];
  skip();
  // "a": 1, ... } with the opening brace lost
  if (/^\s*"(?:\\.|[^"\\])*"\s*:/.test(s.slice(i))) {
    fixes.add("added a missing {");
    const v = group("{", 0);
    if (v == null) return null;
    lines.push(v);
  }
  for (;;) {
    skip();
    if (i >= n) break;
    if (lines.length && (s[i] === "}" || s[i] === "]")) {
      fixes.add(`removed an extra ${s[i]}`);
      i++;
      continue;
    }
    if (s[i] === "," && lines.length) {
      i++;
      skip();
      if (i >= n) fixes.add("removed a comma after the record");
      continue;
    }
    // Only an object or a list can follow another value or stand for broken text.
    if (s[i] !== "{" && s[i] !== "[") return null;
    const v = value(0);
    if (v == null) return null;
    lines.push(v);
  }
  if (!lines.length || (!fixes.size && lines.length < 2)) return null;
  if (lines.length > 1) fixes.add(`split ${lines.length} records onto their own lines`);
  try {
    lines.forEach((l) => JSON.parse(l));
  } catch {
    return null;
  }
  return { lines, fixes: [...fixes] };
}

/** Values written one after another, each over as many lines as it likes. Null if they are not all valid. */
export function splitConcatenated(src) {
  const out = [];
  let depth = 0;
  let start = -1;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '"') {
      for (i++; i < src.length && src[i] !== '"'; i++) if (src[i] === "\\") i++;
    } else if (c === "{" || c === "[") {
      if (!depth++) start = i;
    } else if (c === "}" || c === "]") {
      if (--depth < 0) return null;
      if (!depth) out.push(src.slice(start, i + 1));
    } else if (!depth && !/[\s,]/.test(c)) return null;
  }
  if (depth || out.length < 2) return null;
  try {
    return out.map((t) => JSON.parse(t));
  } catch {
    return null;
  }
}

/** Parse a JSON document: an array gives one record per element, anything else one record. */
export function parseJsonDocument(text) {
  const src = String(text ?? "").replace(/^﻿/, "");
  try {
    const v = JSON.parse(src);
    const arr = Array.isArray(v) ? v : [v];
    return { records: arr.map((value, i) => ({ value, line: null, index: i })), errors: [] };
  } catch (e) {
    const many = splitConcatenated(src);
    if (many) return { records: many.map((value, i) => ({ value, line: null, index: i })), errors: [] };
    const d = describeJsonError(e, src);
    let line = 1;
    let column = d.column;
    if (d.column != null) {
      // Convert an absolute position into line and column.
      const before = src.slice(0, d.column - 1);
      line = before.split(/\r\n|\n|\r/).length;
      column = d.column - 1 - Math.max(before.lastIndexOf("\n"), before.lastIndexOf("\r"));
    }
    const lineMatch = /line (\d+) column (\d+)/i.exec(String(e && e.message));
    if (lineMatch) {
      line = Number(lineMatch[1]);
      column = Number(lineMatch[2]);
    }
    return { records: [], errors: [{ line, column, message: d.message, text: splitLines(src)[line - 1] ?? "" }] };
  }
}

/** Guess the format from the file name first, then from the text itself. */
export function detectFormat(text, filename = "") {
  const ext = String(filename).toLowerCase().split(".").pop();
  if (["jsonl", "ndjson", "jsonlines"].includes(ext)) return "jsonl";
  if (ext === "csv") return "csv";
  if (ext === "tsv" || ext === "tab") return "tsv";
  const t = String(text ?? "").replace(/^﻿/, "").trim();
  if (!t) return "jsonl";
  if (t[0] === "[") return "json";
  if (t[0] === "{") {
    // One object over many lines is JSON; one object per line is JSONL.
    const lines = t.split(/\r\n|\n|\r/).filter((l) => l.trim());
    if (lines.length > 1) {
      try {
        JSON.parse(lines[0]);
        return "jsonl";
      } catch {
        return "json";
      }
    }
    return "jsonl";
  }
  if (/^["\d\-tfn]/.test(t)) {
    // Primitive per line (numbers, strings) is still valid JSONL.
    const first = t.split(/\r\n|\n|\r/)[0];
    try {
      JSON.parse(first);
      return "jsonl";
    } catch {
      /* fall through */
    }
  }
  const first = t.split(/\r\n|\n|\r/)[0];
  if (first.includes("\t") && !first.includes(",")) return "tsv";
  return "csv";
}

/**
 * RFC 4180 CSV parser: quoted fields, doubled quotes, newlines inside
 * quotes, \r\n or \n line ends. Returns an array of rows (arrays of strings).
 */
export function parseCsvRows(text, delimiter = ",") {
  const src = String(text ?? "").replace(/^﻿/, "");
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += c;
      i++;
      continue;
    }
    if (c === '"' && field === "") {
      inQuotes = true;
      i++;
      continue;
    }
    if (c === delimiter) {
      row.push(field);
      field = "";
      i++;
      continue;
    }
    if (c === "\r" || c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += c === "\r" && src[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    field += c;
    i++;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  // Drop fully empty rows (blank lines).
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

const NUM_RE = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;

/** "42" -> 42, "true" -> true, "null" -> null, '{"a":1}' -> object. Leading zeros stay text. */
export function inferValue(s) {
  if (s === "") return "";
  if (s === "true") return true;
  if (s === "false") return false;
  if (s === "null") return null;
  if (NUM_RE.test(s)) {
    const n = Number(s);
    // Keep integers that a double would round as text (ids, phone numbers).
    if (Number.isFinite(n) && (!/^-?\d+$/.test(s) || Number.isSafeInteger(n))) return n;
    return s;
  }
  const t = s.trim();
  if ((t[0] === "{" && t[t.length - 1] === "}") || (t[0] === "[" && t[t.length - 1] === "]")) {
    try {
      return JSON.parse(t);
    } catch {
      return s;
    }
  }
  return s;
}

/** Set a value at a dotted path, creating objects on the way: "a.b" -> {a:{b}}. */
export function setPath(obj, path, value) {
  const parts = path.split(".");
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (cur[k] === null || typeof cur[k] !== "object" || Array.isArray(cur[k])) cur[k] = {};
    cur = cur[k];
  }
  cur[parts[parts.length - 1]] = value;
  return obj;
}

/**
 * CSV text -> records.
 * opts: delimiter (","), header (true), inferTypes (true), nest (true: "a.b" columns become nested objects),
 *       empty ("keep": empty cells become "", "omit": the key is left out, "null": they become null)
 */
export function parseCsv(text, opts = {}) {
  const { delimiter = ",", header = true, inferTypes = true, nest = true, empty = "keep" } = opts;
  const rows = parseCsvRows(text, delimiter);
  const errors = [];
  if (!rows.length) return { records: [], errors, headers: [] };
  let headers;
  let body;
  if (header) {
    headers = rows[0].map((h, i) => h.trim() || `column_${i + 1}`);
    // Make duplicate headers unique so no column is lost.
    const seen = new Map();
    headers = headers.map((h) => {
      const k = seen.get(h) || 0;
      seen.set(h, k + 1);
      return k ? `${h}_${k + 1}` : h;
    });
    body = rows.slice(1);
  } else {
    const width = Math.max(...rows.map((r) => r.length));
    headers = Array.from({ length: width }, (_, i) => `column_${i + 1}`);
    body = rows;
  }
  const records = body.map((r, idx) => {
    const lineNo = idx + (header ? 2 : 1);
    if (r.length !== headers.length) {
      errors.push({
        line: lineNo,
        column: null,
        message: `Row has ${r.length} field${r.length === 1 ? "" : "s"}, the header has ${headers.length}`,
        text: r.join(delimiter),
        warning: true,
      });
    }
    const obj = {};
    headers.forEach((h, i) => {
      const cell = r[i] ?? "";
      if (cell === "" && empty === "omit") return;
      const v = cell === "" && empty === "null" ? null : inferTypes ? inferValue(cell) : cell;
      if (nest && h.includes(".") && !h.startsWith(".") && !h.endsWith(".")) setPath(obj, h, v);
      else obj[h] = v;
    });
    // Extra cells past the header keep their data.
    for (let i = headers.length; i < r.length; i++) obj[`column_${i + 1}`] = inferTypes ? inferValue(r[i]) : r[i];
    return { value: obj, line: lineNo };
  });
  return { records, errors, headers };
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** Nested objects -> dotted keys. Arrays stay whole (written as JSON in a cell). */
export function flatten(value, prefix = "", out = {}) {
  if (!isPlainObject(value)) {
    out[prefix || "value"] = value;
    return out;
  }
  const keys = Object.keys(value);
  if (!keys.length && prefix) out[prefix] = {};
  for (const k of keys) {
    const key = prefix ? `${prefix}.${k}` : k;
    const v = value[k];
    if (isPlainObject(v) && Object.keys(v).length) flatten(v, key, out);
    else out[key] = v;
  }
  return out;
}

/** Union of top-level keys in first-seen order. Non-object records add a "value" column. */
export function columnsOf(values, { flat = false } = {}) {
  const cols = [];
  const seen = new Set();
  for (const v of values) {
    const obj = flat ? flatten(v) : isPlainObject(v) ? v : { value: v };
    for (const k of Object.keys(obj)) {
      if (!seen.has(k)) {
        seen.add(k);
        cols.push(k);
      }
    }
  }
  return cols;
}

/** A cell's text: strings as they are, everything else as compact JSON, missing as "". */
export function cellText(v) {
  if (v === undefined) return "";
  if (typeof v === "string") return v;
  return JSON.stringify(v);
}

function csvEscape(s, delimiter) {
  if (s === "") return "";
  if (s.includes('"') || s.includes(delimiter) || s.includes("\n") || s.includes("\r") || /^\s|\s$/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * values -> CSV text.
 * opts: delimiter (","), flat (true: nested objects become dotted columns), columns (override), bom (false)
 * CSV has no types, so a string "42" and a number 42 look the same in the file. Use JSONL or JSON
 * when types matter.
 */
export function toCsv(values, opts = {}) {
  const { delimiter = ",", flat = true, columns = null, bom = false, eol = "\r\n" } = opts;
  const rows = values.map((v) => (flat ? flatten(v) : isPlainObject(v) ? v : { value: v }));
  const cols = columns || columnsOf(values, { flat });
  const lines = [cols.map((c) => csvEscape(c, delimiter)).join(delimiter)];
  for (const r of rows) {
    lines.push(cols.map((c) => csvEscape(cellText(r[c]), delimiter)).join(delimiter));
  }
  return (bom ? "﻿" : "") + lines.join(eol) + eol;
}

export function toJsonl(values) {
  return values.map((v) => JSON.stringify(v === undefined ? null : v)).join("\n") + (values.length ? "\n" : "");
}

export function toJsonArray(values, indent = 2) {
  return JSON.stringify(values, null, indent || undefined) + "\n";
}

/** Parse any supported format. format: "auto" | "jsonl" | "json" | "csv" | "tsv". */
export function parseAny(text, format = "auto", filename = "", csvOpts = {}) {
  const fmt = format === "auto" ? detectFormat(text, filename) : format;
  if (fmt === "json") return { format: fmt, ...parseJsonDocument(text) };
  if (fmt === "csv") return { format: fmt, ...parseCsv(text, { ...csvOpts, delimiter: csvOpts.delimiter || "," }) };
  if (fmt === "tsv") return { format: fmt, ...parseCsv(text, { ...csvOpts, delimiter: "\t" }) };
  return { format: "jsonl", ...parseJsonl(text) };
}

/** Serialise to a target format. */
export function serialise(values, format, opts = {}) {
  if (format === "json") return toJsonArray(values, opts.indent ?? 2);
  if (format === "json-min") return toJsonArray(values, 0);
  if (format === "csv") return toCsv(values, { ...opts, delimiter: "," });
  if (format === "tsv") return toCsv(values, { ...opts, delimiter: "\t" });
  return toJsonl(values);
}

/** Read a value at a dotted path ("user.name"). Literal keys with dots win. */
export function getPath(obj, path) {
  if (obj == null || typeof obj !== "object") return path === "value" ? obj : undefined;
  if (Object.prototype.hasOwnProperty.call(obj, path)) return obj[path];
  let cur = obj;
  for (const p of path.split(".")) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = cur[p];
  }
  return cur;
}

/**
 * Does a record match the filter?
 *   query: text to find (case-insensitive) unless regex is true
 *   field: "" for any field, else a column / dotted path
 *   mode: "contains" | "equals" | "missing" | "present" | "type" (query is a type name)
 */
export function recordMatches(value, { query = "", field = "", mode = "contains", regex = false } = {}) {
  if (mode === "missing") return field ? getPath(value, field) === undefined : false;
  if (mode === "present") return field ? getPath(value, field) !== undefined : true;
  if (!query) return true;
  if (mode === "type") {
    const is = (v) => typeName(v) === query.trim().toLowerCase();
    if (field) return is(getPath(value, field));
    return isPlainObject(value) ? Object.values(value).some(is) : is(value);
  }
  const hay = field ? cellText(getPath(value, field)) : JSON.stringify(value);
  if (regex) {
    let re;
    try {
      re = new RegExp(query, "i");
    } catch {
      return false;
    }
    return mode === "equals" ? re.test(hay) && hay.replace(re, "") === "" : re.test(hay);
  }
  if (mode === "equals") return hay.toLowerCase() === query.toLowerCase();
  return hay.toLowerCase().includes(query.toLowerCase());
}

/** Compare two cell values for sorting: numbers numerically, then text, missing last. */
export function compareValues(a, b) {
  if (a === undefined && b === undefined) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return cellText(a).localeCompare(cellText(b), undefined, { numeric: true, sensitivity: "base" });
}

/** "4.2 kB" style sizes. */
export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} kB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Short type name for the schema summary. */
export function typeName(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  return typeof v;
}

/** For each column: the types seen and how many records have it. */
export function schemaOf(values) {
  const cols = columnsOf(values);
  return cols.map((c) => {
    const types = new Map();
    let count = 0;
    for (const v of values) {
      const x = isPlainObject(v) ? v[c] : c === "value" ? v : undefined;
      if (x === undefined) continue;
      count++;
      const t = typeName(x);
      types.set(t, (types.get(t) || 0) + 1);
    }
    const seen = [...types.entries()].sort((a, b) => b[1] - a[1]);
    return { key: c, count, types: seen.map(([t]) => t), typeCounts: seen };
  });
}

/** JSON text with sorted keys, so two objects that differ only in key order are equal. */
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (!isPlainObject(v)) return JSON.stringify(v) ?? "null";
  return `{${Object.keys(v)
    .sort()
    .map((k) => JSON.stringify(k) + ":" + canonical(v[k]))
    .join(",")}}`;
}

/** Indices of records that repeat an earlier one: the whole record, or one field ("" = whole). */
export function repeatsOf(values, field = "") {
  const seen = new Set();
  const out = [];
  values.forEach((v, i) => {
    const x = field ? getPath(v, field) : v;
    if (x === undefined) return;
    const k = canonical(x);
    if (seen.has(k)) out.push(i);
    else seen.add(k);
  });
  return out;
}
