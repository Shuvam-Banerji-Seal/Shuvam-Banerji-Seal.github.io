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
    } catch (e) {
      const d = describeJsonError(e, raw);
      errors.push({ line: i + 1, column: d.column, message: d.message, text: raw });
    }
  }
  // A trailing newline leaves one empty "line" that nobody wrote.
  const lineCount = lines.length && lines[lines.length - 1] === "" ? lines.length - 1 : lines.length;
  return { records, errors, lineCount };
}

/** Parse a JSON document: an array gives one record per element, anything else one record. */
export function parseJsonDocument(text) {
  const src = String(text ?? "").replace(/^﻿/, "");
  try {
    const v = JSON.parse(src);
    const arr = Array.isArray(v) ? v : [v];
    return { records: arr.map((value, i) => ({ value, line: null, index: i })), errors: [] };
  } catch (e) {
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
 *   mode: "contains" | "equals" | "missing" | "present"
 */
export function recordMatches(value, { query = "", field = "", mode = "contains", regex = false } = {}) {
  if (mode === "missing") return field ? getPath(value, field) === undefined : false;
  if (mode === "present") return field ? getPath(value, field) !== undefined : true;
  if (!query) return true;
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
    return { key: c, count, types: [...types.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t) };
  });
}
