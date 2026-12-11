/* ================================================================
   JSONL STUDIO: page controller.
   - open a file, drop it, paste text or load a sample
   - table, record and raw-text views; problems with line numbers
   - edit cells inline or whole records in a dialog; add, duplicate,
     delete; undo and redo
   - search any field or one field; sort by a column; pages of rows
   - convert to JSONL, JSON or CSV/TSV and download or copy
   - the working data is kept in this browser between visits
   Parsing and conversion live in jsonl-core.js.
   ================================================================ */

import {
  parseAny,
  parseJsonl,
  serialise,
  columnsOf,
  flatten,
  cellText,
  getPath,
  setPath,
  recordMatches,
  compareValues,
  formatBytes,
  schemaOf,
  typeName,
  toJsonl,
} from "./jsonl-core.js";

const STORE_KEY = "jsonl-studio:v1";
const STORE_MAX = 2_000_000; // characters kept between visits
const HISTORY_MAX = 40;
const PREVIEW_LINES = 200;
const TEXT_EDIT_MAX = 8_000_000; // larger texts are shown read-only

const SAMPLE = [
  { id: 1, name: "Benzene", formula: "C6H6", mass: 78.11, aromatic: true, tags: ["solvent", "hydrocarbon"], props: { bp_c: 80.1, mp_c: 5.5 } },
  { id: 2, name: "Ethanol", formula: "C2H5OH", mass: 46.07, aromatic: false, tags: ["solvent", "alcohol"], props: { bp_c: 78.37, mp_c: -114.1 } },
  { id: 3, name: "Pyridine", formula: "C5H5N", mass: 79.1, aromatic: true, tags: ["heterocycle"], props: { bp_c: 115.2, mp_c: -41.6 } },
  { id: 4, name: "Acetone", formula: "C3H6O", mass: 58.08, aromatic: false, tags: ["solvent", "ketone"], props: { bp_c: 56.05, mp_c: -94.7 } },
  { id: 5, name: "Water", formula: "H2O", mass: 18.015, aromatic: false, tags: [], props: { bp_c: 100, mp_c: 0 }, note: "No tags on purpose" },
];

const $ = (id) => document.getElementById(id);
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids) if (kid != null) n.append(kid);
  return n;
};

/* ---------- State ---------- */
const state = {
  text: "", // the working text
  textFormat: "jsonl", // what state.text is written in
  records: [], // [{ value, line }]
  errors: [], // [{ line, column, message, text, warning }]
  fileName: "data",
  view: "table",
  page: 0,
  perPage: 50,
  sort: null, // { key, dir }
  flat: false,
  history: [],
  future: [],
};

/* ---------- Elements ---------- */
const ui = {
  drop: $("jl-drop"),
  file: $("jl-file"),
  work: $("jl-work"),
  summary: $("jl-summary"),
  format: $("jl-format"),
  csvHeader: $("jl-csv-header"),
  csvInfer: $("jl-csv-infer"),
  csvNest: $("jl-csv-nest"),
  csvEmpty: $("jl-csv-empty"),
  q: $("jl-q"),
  field: $("jl-field"),
  mode: $("jl-mode"),
  regex: $("jl-regex"),
  filter: $("jl-filter"),
  table: $("jl-table"),
  flat: $("jl-flat"),
  cards: $("jl-cards"),
  text: $("jl-text"),
  gutter: $("jl-gutter"),
  textHint: $("jl-text-hint"),
  textFormat: $("jl-text-format"),
  errors: $("jl-errors"),
  errHint: $("jl-err-hint"),
  errActions: $("jl-err-actions"),
  errBadge: $("jl-err-badge"),
  schema: $("jl-schema"),
  out: $("jl-out"),
  name: $("jl-name"),
  onlyFiltered: $("jl-only-filtered"),
  outFlat: $("jl-out-flat"),
  outBom: $("jl-out-bom"),
  outHint: $("jl-out-hint"),
  preview: $("jl-preview"),
  pager: $("jl-pager"),
  pageInfo: $("jl-page-info"),
  prev: $("jl-prev"),
  next: $("jl-next"),
  perPage: $("jl-per-page"),
  undo: $("jl-undo"),
  redo: $("jl-redo"),
  dialog: $("jl-dialog"),
  dialogTitle: $("jl-dialog-title"),
  dialogText: $("jl-dialog-text"),
  dialogMsg: $("jl-dialog-msg"),
  dialogSave: $("jl-dialog-save"),
  dialogDelete: $("jl-dialog-delete"),
  toast: $("jl-toast"),
};

/* ---------- Helpers ---------- */
let toastTimer = 0;
function toast(msg) {
  ui.toast.textContent = msg;
  ui.toast.classList.add("is-on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.remove("is-on"), 2600);
}

function plural(n, one, many = one + "s") {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

function csvOpts() {
  return {
    header: ui.csvHeader.checked,
    inferTypes: ui.csvInfer.checked,
    nest: ui.csvNest.checked,
    empty: ui.csvEmpty.value,
  };
}

function values() {
  return state.records.map((r) => r.value);
}

function baseName(name) {
  return String(name || "data").replace(/\.(jsonl|ndjson|jsonlines|json|csv|tsv|txt)$/i, "") || "data";
}

/** Parse a user-typed cell or record: JSON if it parses, else plain text. */
function parseLoose(s, preferString) {
  if (preferString) return s;
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}

/* ---------- Loading ---------- */
function load(text, { format = ui.format.value, name = state.fileName, keepView = false } = {}) {
  const res = parseAny(text, format, name, csvOpts());
  state.text = String(text).replace(/^\uFEFF/, "");
  state.textFormat = res.format;
  state.records = res.records;
  state.errors = res.errors;
  state.fileName = baseName(name);
  ui.name.value = state.fileName;
  state.page = 0;
  state.sort = null;
  if (!keepView) state.view = res.errors.some((e) => !e.warning) && !res.records.length ? "errors" : "table";
  ui.work.hidden = false;
  render();
  persist();
}

async function loadFile(file) {
  if (!file) return;
  try {
    const text = await file.text();
    pushHistory();
    load(text, { name: file.name });
    toast(`Opened ${file.name} (${formatBytes(file.size)})`);
  } catch (e) {
    toast(`Could not read ${file.name}: ${e.message}`);
  }
}

/* ---------- History ---------- */
function snapshot() {
  return { text: state.text, textFormat: state.textFormat, fileName: state.fileName };
}

function pushHistory() {
  if (!state.text && !state.records.length) return;
  state.history.push(snapshot());
  if (state.history.length > HISTORY_MAX) state.history.shift();
  state.future = [];
  updateUndo();
}

function restore(snap) {
  const res = parseAny(snap.text, snap.textFormat, snap.fileName, csvOpts());
  state.text = snap.text;
  state.textFormat = res.format;
  state.records = res.records;
  state.errors = res.errors;
  state.fileName = snap.fileName;
  render();
  persist();
}

function undo() {
  const snap = state.history.pop();
  if (!snap) return;
  state.future.push(snapshot());
  restore(snap);
  updateUndo();
  toast("Undone");
}

function redo() {
  const snap = state.future.pop();
  if (!snap) return;
  state.history.push(snapshot());
  restore(snap);
  updateUndo();
  toast("Redone");
}

function updateUndo() {
  ui.undo.disabled = !state.history.length;
  ui.redo.disabled = !state.future.length;
}

/* ---------- Editing ----------
   Edits always work on JSON Lines text, so a record's line number keeps
   pointing at its line and lines that are not valid yet stay in place. */
function ensureJsonl() {
  if (state.textFormat === "jsonl") return;
  state.text = toJsonl(values());
  state.textFormat = "jsonl";
  const res = parseJsonl(state.text);
  state.records = res.records;
  state.errors = res.errors;
}

function editLines(fn) {
  pushHistory();
  ensureJsonl();
  const lines = state.text.replace(/\r\n|\r/g, "\n").split("\n");
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  fn(lines);
  state.text = lines.join("\n") + (lines.length ? "\n" : "");
  const res = parseJsonl(state.text);
  state.records = res.records;
  state.errors = res.errors;
  render();
  persist();
}

function setRecord(idx, value) {
  const rec = state.records[idx];
  if (!rec) return;
  if (state.textFormat !== "jsonl") {
    // Records from CSV or JSON have no line of their own yet.
    ensureJsonl();
  }
  const line = state.records[idx].line;
  editLines((lines) => {
    lines[line - 1] = JSON.stringify(value);
  });
}

function deleteRecord(idx) {
  if (state.textFormat !== "jsonl") ensureJsonl();
  const line = state.records[idx]?.line;
  if (!line) return;
  editLines((lines) => {
    lines.splice(line - 1, 1);
  });
  toast("Record deleted. Ctrl+Z brings it back.");
}

function duplicateRecord(idx) {
  if (state.textFormat !== "jsonl") ensureJsonl();
  const rec = state.records[idx];
  if (!rec) return;
  editLines((lines) => {
    lines.splice(rec.line, 0, JSON.stringify(rec.value));
  });
  toast("Record duplicated");
}

function addRecord(value) {
  editLines((lines) => {
    lines.push(JSON.stringify(value));
  });
  // Show the new record: clear filters and go to the last page.
  const { rows } = visible();
  state.page = Math.max(0, Math.ceil(rows.length / state.perPage) - 1);
  render();
}

/* ---------- Filtering and sorting ---------- */
function filterSpec() {
  return { query: ui.q.value, field: ui.field.value, mode: ui.mode.value, regex: ui.regex.checked };
}

function filterActive() {
  const f = filterSpec();
  return !!f.query || f.mode === "missing" || (f.mode === "present" && !!f.field);
}

/** Indices into state.records that pass the filter, in sort order. */
function visible() {
  const spec = filterSpec();
  const active = filterActive();
  let rows = [];
  for (let i = 0; i < state.records.length; i++) {
    if (!active || recordMatches(state.records[i].value, spec)) rows.push(i);
  }
  if (state.sort) {
    const { key, dir } = state.sort;
    rows = rows
      .map((i) => [i, getPath(state.records[i].value, key)])
      .sort((a, b) => {
        const c = compareValues(a[1], b[1]);
        // Missing values stay last whichever way the column is sorted.
        if (a[1] === undefined || b[1] === undefined) return c;
        return dir === "desc" ? -c : c;
      })
      .map(([i]) => i);
  }
  return { rows, active };
}

function pageSlice(rows) {
  const pages = Math.max(1, Math.ceil(rows.length / state.perPage));
  state.page = Math.min(state.page, pages - 1);
  const start = state.page * state.perPage;
  return { slice: rows.slice(start, start + state.perPage), pages, start };
}

/* ---------- Rendering ---------- */
function render() {
  renderSummary();
  renderFieldOptions();
  renderTabs();
  updateUndo();
  const v = state.view;
  ui.filter.hidden = !["table", "records"].includes(v);
  ui.pager.hidden = !["table", "records"].includes(v);
  if (v === "table") renderTable();
  else if (v === "records") renderCards();
  else if (v === "text") renderText();
  else if (v === "errors") renderErrors();
  else if (v === "schema") renderSchema();
  else if (v === "convert") renderConvert();
  if (window.lucide) window.lucide.createIcons();
}

function renderSummary() {
  const s = ui.summary;
  s.textContent = "";
  if (ui.work.hidden) return;
  const bad = state.errors.filter((e) => !e.warning).length;
  const warn = state.errors.length - bad;
  const cols = columnsOf(values()).length;
  const fmt = { jsonl: "JSON Lines", json: "JSON", csv: "CSV", tsv: "TSV" }[state.textFormat] || state.textFormat;
  s.append(
    el("strong", { text: plural(state.records.length, "record") }),
    ` with ${plural(cols, "field")}, read as ${fmt}, ${formatBytes(new Blob([state.text]).size)}. `,
  );
  if (bad) s.append(el("span", { class: "is-bad", text: `${plural(bad, "line")} could not be read.` }), " ");
  if (warn) s.append(el("span", { text: `${plural(warn, "row")} had a different number of fields. ` }));
  if (!bad && !warn && state.records.length) s.append("Every line is valid.");
  const { rows, active } = visible();
  if (active) s.append(` ${plural(rows.length, "record")} match the search.`);
}

function renderFieldOptions() {
  const keep = ui.field.value;
  const cols = columnsOf(values(), { flat: true });
  const top = columnsOf(values());
  const all = [...new Set([...top, ...cols])];
  ui.field.textContent = "";
  ui.field.append(el("option", { value: "", text: "Any field" }));
  for (const c of all) ui.field.append(el("option", { value: c, text: c }));
  ui.field.value = all.includes(keep) ? keep : "";
}

function renderTabs() {
  const bad = state.errors.filter((e) => !e.warning).length;
  ui.errBadge.hidden = !state.errors.length;
  ui.errBadge.textContent = String(state.errors.length);
  ui.errBadge.classList.toggle("is-warn", !bad && state.errors.length > 0);
  document.querySelectorAll(".jl-tab").forEach((t) => {
    const on = t.dataset.view === state.view;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
    $(t.getAttribute("aria-controls")).hidden = !on;
  });
}

function renderPager(total) {
  const { pages, start, slice } = pageSlice(total);
  ui.pageInfo.textContent = total.length
    ? `Records ${(start + 1).toLocaleString()} to ${(start + slice.length).toLocaleString()} of ${total.length.toLocaleString()}`
    : "No records to show";
  ui.prev.disabled = state.page <= 0;
  ui.next.disabled = state.page >= pages - 1;
  return slice;
}

function sortButton(key) {
  const s = state.sort && state.sort.key === key ? state.sort.dir : null;
  const label = key + (s === "asc" ? " ▲" : s === "desc" ? " ▼" : "");
  const th = el("th", { scope: "col", "aria-sort": s === "asc" ? "ascending" : s === "desc" ? "descending" : null });
  th.append(
    el("button", {
      type: "button",
      text: label,
      title: `Sort by ${key}`,
      onclick: () => {
        if (!state.sort || state.sort.key !== key) state.sort = { key, dir: "asc" };
        else if (state.sort.dir === "asc") state.sort.dir = "desc";
        else state.sort = null;
        render();
      },
    }),
  );
  return th;
}

function iconButton(icon, label, onclick) {
  const b = el("button", { type: "button", class: "jl-icon-btn", title: label, "aria-label": label, onclick });
  b.append(el("i", { "data-lucide": icon, "aria-hidden": "true" }));
  return b;
}

function renderTable() {
  const { rows } = visible();
  const slice = renderPager(rows);
  const shown = slice.map((i) => state.records[i].value);
  const flat = state.flat;
  const cols = columnsOf(shown, { flat });
  const t = ui.table;
  t.textContent = "";
  if (!state.records.length) {
    t.append(el("caption", { class: "jl-hint", text: "No records yet. Add one, paste text or open a file." }));
    return;
  }
  const head = el("tr", {}, el("th", { scope: "col", text: "#" }));
  for (const c of cols) head.append(sortButton(c));
  head.append(el("th", { scope: "col", text: "Actions" }));
  t.append(el("thead", {}, head));
  const body = el("tbody");
  slice.forEach((idx) => {
    const rec = state.records[idx];
    const row = flat ? flatten(rec.value) : rec.value !== null && typeof rec.value === "object" && !Array.isArray(rec.value) ? rec.value : { value: rec.value };
    const tr = el("tr", {}, el("td", { class: "jl-num", text: rec.line ? `line ${rec.line}` : `#${idx + 1}`, title: `Record ${idx + 1}` }));
    for (const c of cols) {
      const has = Object.prototype.hasOwnProperty.call(row, c);
      const v = row[c];
      const td = el("td", {
        class: `jl-cell ${has ? "t-" + typeName(v) : "is-missing"}`,
        tabindex: "0",
        title: has ? cellText(v).slice(0, 500) : "Not present. Double-click to add.",
        text: has ? cellText(v) : "—",
      });
      td.dataset.idx = String(idx);
      td.dataset.key = c;
      td.addEventListener("dblclick", () => editCell(td));
      td.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === "F2") {
          e.preventDefault();
          editCell(td);
        }
      });
      tr.append(td);
    }
    tr.append(
      el(
        "td",
        { class: "jl-actions" },
        iconButton("pencil", `Edit record ${idx + 1}`, () => openDialog(idx)),
        iconButton("copy-plus", `Duplicate record ${idx + 1}`, () => duplicateRecord(idx)),
        iconButton("trash-2", `Delete record ${idx + 1}`, () => deleteRecord(idx)),
      ),
    );
    body.append(tr);
  });
  t.append(body);
}

function editCell(td) {
  if (td.querySelector("input")) return;
  const idx = Number(td.dataset.idx);
  const key = td.dataset.key;
  const rec = state.records[idx];
  if (!rec) return;
  const isObj = rec.value !== null && typeof rec.value === "object" && !Array.isArray(rec.value);
  const cur = isObj || key !== "value" ? getPath(rec.value, key) : rec.value;
  const input = el("input", { type: "text", class: "jl-cell-input", "aria-label": `Value of ${key}` });
  input.value = cur === undefined ? "" : cellText(cur);
  td.textContent = "";
  td.append(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (commit) => {
    if (done) return;
    done = true;
    if (!commit) return render();
    const raw = input.value;
    if (cur === undefined && raw === "") return render();
    // A string stays a string; anything else is read as JSON when it parses.
    const next = parseLoose(raw, typeof cur === "string");
    if (JSON.stringify(next) === JSON.stringify(cur)) return render();
    let value;
    if (!isObj && key === "value") value = next;
    else {
      value = structuredClone(isObj ? rec.value : { value: rec.value });
      if (Object.prototype.hasOwnProperty.call(value, key) || !key.includes(".")) value[key] = next;
      else setPath(value, key, next);
    }
    setRecord(idx, value);
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      finish(true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      finish(false);
    }
  });
  input.addEventListener("blur", () => finish(true));
}

/** Pretty JSON with light colouring, built as text nodes (never innerHTML). */
function prettyNode(value) {
  const pre = el("pre");
  const json = JSON.stringify(value, null, 2) ?? "undefined";
  const re = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  let last = 0;
  let m;
  while ((m = re.exec(json))) {
    if (m.index > last) pre.append(json.slice(last, m.index));
    if (m[1] && m[2]) pre.append(el("span", { class: "k", text: m[1] }), m[2]);
    else if (m[1]) pre.append(el("span", { class: "s", text: m[1] }));
    else pre.append(el("span", { class: "n", text: m[0] }));
    last = re.lastIndex;
  }
  pre.append(json.slice(last));
  return pre;
}

function renderCards() {
  const { rows } = visible();
  const slice = renderPager(rows);
  ui.cards.textContent = "";
  if (!slice.length) {
    ui.cards.append(el("p", { class: "jl-hint", text: state.records.length ? "No records match the search." : "No records yet." }));
    return;
  }
  for (const idx of slice) {
    const rec = state.records[idx];
    ui.cards.append(
      el(
        "article",
        { class: "jl-card", "aria-label": `Record ${idx + 1}` },
        el(
          "div",
          { class: "jl-card-head" },
          el("span", { text: `Record ${idx + 1}${rec.line ? `, line ${rec.line}` : ""}` }),
          el(
            "span",
            {},
            iconButton("pencil", `Edit record ${idx + 1}`, () => openDialog(idx)),
            iconButton("copy-plus", `Duplicate record ${idx + 1}`, () => duplicateRecord(idx)),
            iconButton("trash-2", `Delete record ${idx + 1}`, () => deleteRecord(idx)),
          ),
        ),
        prettyNode(rec.value),
      ),
    );
  }
}

let textDirty = false;
function renderText() {
  const big = state.text.length > TEXT_EDIT_MAX;
  if (!textDirty) ui.text.value = state.text;
  ui.text.readOnly = big;
  ui.textFormat.value = state.textFormat;
  const fmt = { jsonl: "JSON Lines", json: "JSON", csv: "CSV", tsv: "TSV" }[state.textFormat];
  ui.textHint.textContent = big
    ? `This text is ${formatBytes(state.text.length)}, too large to edit here. Edit records in the table instead.`
    : `This is the data as ${fmt}. Edit it, then choose Read this text (Ctrl+Enter). Lines with problems are marked in the margin.`;
  renderGutter();
}

function renderGutter() {
  const n = (ui.text.value.match(/\n/g) || []).length + 1;
  const bad = new Set(state.errors.filter((e) => e.line).map((e) => e.line));
  const g = ui.gutter;
  g.textContent = "";
  const frag = document.createDocumentFragment();
  let run = "";
  for (let i = 1; i <= n; i++) {
    if (bad.has(i) && !textDirty) {
      if (run) frag.append(run);
      run = "";
      frag.append(el("span", { class: "bad", text: `● ${i}` }), "\n");
    } else run += i + "\n";
  }
  frag.append(run);
  g.append(frag);
  g.scrollTop = ui.text.scrollTop;
}

function goToLine(line) {
  state.view = "text";
  render();
  const lines = ui.text.value.split("\n");
  let pos = 0;
  for (let i = 0; i < line - 1 && i < lines.length; i++) pos += lines[i].length + 1;
  ui.text.focus();
  ui.text.setSelectionRange(pos, pos + (lines[line - 1] || "").length);
  const lh = parseFloat(getComputedStyle(ui.text).lineHeight) || 20;
  ui.text.scrollTop = Math.max(0, (line - 4) * lh);
  ui.gutter.scrollTop = ui.text.scrollTop;
}

function renderErrors() {
  ui.errors.textContent = "";
  const bad = state.errors.filter((e) => !e.warning).length;
  ui.errHint.textContent = state.errors.length
    ? "Choose a line to open it in the text view."
    : "No problems. Every line is valid.";
  ui.errActions.hidden = !(bad && state.textFormat === "jsonl");
  for (const e of state.errors.slice(0, 1000)) {
    const where = e.line ? `Line ${e.line}${e.column ? `, column ${e.column}` : ""}` : "Text";
    const li = el("li", { class: e.warning ? "is-warn" : "" });
    li.append(
      e.line ? el("button", { type: "button", text: where, onclick: () => goToLine(e.line) }) : el("strong", { text: where }),
      `: ${e.message}.`,
    );
    if (e.text) li.append(el("code", { text: e.text.length > 300 ? e.text.slice(0, 300) + "…" : e.text }));
    ui.errors.append(li);
  }
  if (state.errors.length > 1000) ui.errors.append(el("li", { text: `And ${plural(state.errors.length - 1000, "more problem")}.` }));
}

function renderSchema() {
  const t = ui.schema;
  t.textContent = "";
  const sch = schemaOf(values());
  if (!sch.length) {
    t.append(el("caption", { class: "jl-hint", text: "No fields yet." }));
    return;
  }
  t.append(
    el(
      "thead",
      {},
      el("tr", {}, el("th", { scope: "col", text: "Field" }), el("th", { scope: "col", text: "Types" }), el("th", { scope: "col", text: "Present in" })),
    ),
  );
  const body = el("tbody");
  const total = state.records.length;
  for (const f of sch) {
    body.append(
      el(
        "tr",
        {},
        el("td", { text: f.key }),
        el("td", { text: f.types.join(", ") }),
        el("td", { text: `${f.count.toLocaleString()} of ${total.toLocaleString()} (${total ? Math.round((f.count / total) * 100) : 0}%)` }),
      ),
    );
  }
  t.append(body);
}

function exportValues() {
  if (ui.onlyFiltered.checked) return visible().rows.map((i) => state.records[i].value);
  return values();
}

function exportText() {
  return serialise(exportValues(), ui.out.value, { flat: ui.outFlat.checked, bom: ui.outBom.checked });
}

function renderConvert() {
  const fmt = ui.out.value;
  const isCsv = fmt === "csv" || fmt === "tsv";
  document.querySelectorAll(".jl-csv-only").forEach((n) => (n.hidden = !isCsv));
  const vals = exportValues();
  const text = exportText();
  const lines = text.split("\n");
  ui.preview.textContent = lines.slice(0, PREVIEW_LINES).join("\n") + (lines.length > PREVIEW_LINES ? `\n… ${plural(lines.length - PREVIEW_LINES, "more line")}` : "");
  const notes = [`${plural(vals.length, "record")}, ${formatBytes(new Blob([text]).size)}.`];
  const bad = state.errors.filter((e) => !e.warning).length;
  if (bad) notes.push(`${plural(bad, "line")} that could not be read ${bad === 1 ? "is" : "are"} left out.`);
  if (isCsv) {
    const hasArrays = vals.some((v) => v && typeof v === "object" && Object.values(ui.outFlat.checked ? flatten(v) : v).some((x) => x !== null && typeof x === "object"));
    if (hasArrays) notes.push("Lists and nested objects are written into one cell as JSON.");
    notes.push("CSV keeps no types, so 42 and \"42\" look the same.");
  }
  ui.outHint.textContent = notes.join(" ");
}

/* ---------- Dialog ---------- */
let dialogIdx = -1;
function openDialog(idx) {
  dialogIdx = idx;
  const adding = idx < 0;
  ui.dialogTitle.textContent = adding ? "Add a record" : `Edit record ${idx + 1}`;
  let start = {};
  if (!adding) start = state.records[idx].value;
  else {
    // Start from the fields the other records have, empty.
    const cols = columnsOf(values()).filter((c) => c !== "value");
    for (const c of cols) start[c] = null;
  }
  ui.dialogText.value = JSON.stringify(start, null, 2);
  ui.dialogDelete.hidden = adding;
  validateDialog();
  if (typeof ui.dialog.showModal === "function") ui.dialog.showModal();
  else ui.dialog.setAttribute("open", "");
  ui.dialogText.focus();
}

function validateDialog() {
  try {
    JSON.parse(ui.dialogText.value);
    ui.dialogMsg.textContent = "Valid JSON. It will be saved on one line.";
    ui.dialogMsg.classList.remove("is-bad");
    ui.dialogSave.disabled = false;
    return true;
  } catch (e) {
    const m = /position (\d+)/.exec(e.message);
    let where = "";
    if (m) {
      const before = ui.dialogText.value.slice(0, Number(m[1]));
      const line = before.split("\n").length;
      const col = Number(m[1]) - before.lastIndexOf("\n");
      where = ` (line ${line}, column ${col})`;
    }
    ui.dialogMsg.textContent = `Not valid JSON yet${where}: ${e.message.replace(/ in JSON at position \d+.*$/, "").replace(/, ".*" is not valid JSON$/s, "")}`;
    ui.dialogMsg.classList.add("is-bad");
    ui.dialogSave.disabled = true;
    return false;
  }
}

ui.dialogText.addEventListener("input", validateDialog);
ui.dialogText.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    if (validateDialog()) {
      ui.dialog.close("save");
    }
  }
});
$("jl-dialog-pretty").addEventListener("click", () => {
  try {
    ui.dialogText.value = JSON.stringify(JSON.parse(ui.dialogText.value), null, 2);
    validateDialog();
  } catch {
    validateDialog();
  }
});
ui.dialog.addEventListener("close", () => {
  const action = ui.dialog.returnValue;
  ui.dialog.returnValue = "";
  if (action === "save") {
    let v;
    try {
      v = JSON.parse(ui.dialogText.value);
    } catch {
      return;
    }
    if (dialogIdx < 0) addRecord(v);
    else setRecord(dialogIdx, v);
  } else if (action === "delete" && dialogIdx >= 0) {
    deleteRecord(dialogIdx);
  }
});

/* ---------- Persistence ---------- */
let persistTimer = 0;
function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    try {
      if (state.text.length > STORE_MAX) {
        localStorage.removeItem(STORE_KEY);
        return;
      }
      localStorage.setItem(
        STORE_KEY,
        JSON.stringify({ text: state.text, format: state.textFormat, name: state.fileName, at: Date.now() }),
      );
    } catch {
      /* storage full or blocked: the page still works */
    }
  }, 400);
}

function offerRestore() {
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
  } catch {
    saved = null;
  }
  if (!saved || !saved.text) return;
  const when = new Date(saved.at || Date.now());
  $("jl-restore-text").textContent = `You were working on ${saved.name || "data"} (${formatBytes(saved.text.length)}), last changed ${when.toLocaleString()}.`;
  $("jl-restore").hidden = false;
  $("jl-restore-btn").onclick = () => {
    $("jl-restore").hidden = true;
    load(saved.text, { format: saved.format || "auto", name: saved.name || "data" });
  };
  $("jl-restore-discard").onclick = () => {
    $("jl-restore").hidden = true;
    try {
      localStorage.removeItem(STORE_KEY);
    } catch {
      /* ignore */
    }
  };
}

/* ---------- Download / copy ---------- */
function download() {
  const fmt = ui.out.value;
  const ext = { jsonl: "jsonl", json: "json", "json-min": "json", csv: "csv", tsv: "tsv" }[fmt];
  const mime = {
    jsonl: "application/x-ndjson",
    json: "application/json",
    "json-min": "application/json",
    csv: "text/csv",
    tsv: "text/tab-separated-values",
  }[fmt];
  const blob = new Blob([exportText()], { type: `${mime};charset=utf-8` });
  const a = el("a", { href: URL.createObjectURL(blob), download: `${baseName(ui.name.value)}.${ext}` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast(`Saved ${a.download}`);
}

async function copy() {
  try {
    await navigator.clipboard.writeText(exportText());
    toast("Copied");
  } catch {
    ui.preview.focus();
    const r = document.createRange();
    r.selectNodeContents(ui.preview);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    toast("Your browser blocked copying. The preview is selected, press Ctrl+C.");
  }
}

/* ---------- Wiring ---------- */
ui.file.addEventListener("change", () => {
  loadFile(ui.file.files[0]);
  ui.file.value = "";
});

["dragenter", "dragover"].forEach((t) =>
  document.addEventListener(t, (e) => {
    if (![...(e.dataTransfer?.types || [])].includes("Files")) return;
    e.preventDefault();
    ui.drop.classList.add("is-over");
  }),
);
["dragleave", "drop"].forEach((t) =>
  document.addEventListener(t, (e) => {
    if (t === "dragleave" && e.relatedTarget) return;
    ui.drop.classList.remove("is-over");
  }),
);
document.addEventListener("drop", (e) => {
  const f = e.dataTransfer?.files?.[0];
  if (!f) return;
  e.preventDefault();
  loadFile(f);
});

$("jl-paste-btn").addEventListener("click", async () => {
  let text = "";
  try {
    text = await navigator.clipboard.readText();
  } catch {
    text = "";
  }
  if (text.trim()) {
    pushHistory();
    load(text, { name: "pasted" });
    toast("Read the text from your clipboard");
  } else {
    // No clipboard access: open the text view to paste into.
    pushHistory();
    load("", { format: "jsonl", name: "pasted" });
    state.view = "text";
    render();
    ui.text.focus();
    toast("Paste your text here, then choose Read this text");
  }
});

$("jl-sample-btn").addEventListener("click", () => {
  pushHistory();
  load(toJsonl(SAMPLE) + '{"id": 6, "name": "Broken line", }\n', { format: "jsonl", name: "solvents" });
});

$("jl-new-btn").addEventListener("click", () => {
  pushHistory();
  load("", { format: "jsonl", name: "data" });
  openDialog(-1);
});

ui.format.addEventListener("change", () => {
  if (state.text) load(state.text, { keepView: true });
});
[ui.csvHeader, ui.csvInfer, ui.csvNest, ui.csvEmpty].forEach((n) =>
  n.addEventListener("change", () => {
    if (state.text && ["csv", "tsv"].includes(state.textFormat)) load(state.text, { format: state.textFormat, keepView: true });
  }),
);

document.querySelectorAll(".jl-tab").forEach((t) => {
  t.addEventListener("click", () => {
    if (state.view === "text" && textDirty && t.dataset.view !== "text") {
      if (!confirm("You have changed the text but not read it yet. Leave the text view and lose those changes?")) return;
      textDirty = false;
    }
    state.view = t.dataset.view;
    render();
  });
  t.addEventListener("keydown", (e) => {
    const tabs = [...document.querySelectorAll(".jl-tab")];
    const i = tabs.indexOf(t);
    let j = -1;
    if (e.key === "ArrowRight") j = (i + 1) % tabs.length;
    else if (e.key === "ArrowLeft") j = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") j = 0;
    else if (e.key === "End") j = tabs.length - 1;
    if (j < 0) return;
    e.preventDefault();
    tabs[j].focus();
    tabs[j].click();
  });
});

let filterTimer = 0;
[ui.q, ui.field, ui.mode, ui.regex].forEach((n) =>
  n.addEventListener(n === ui.q ? "input" : "change", () => {
    clearTimeout(filterTimer);
    filterTimer = setTimeout(() => {
      state.page = 0;
      render();
    }, 120);
  }),
);

ui.flat.addEventListener("change", () => {
  state.flat = ui.flat.checked;
  render();
});
ui.prev.addEventListener("click", () => {
  state.page = Math.max(0, state.page - 1);
  render();
});
ui.next.addEventListener("click", () => {
  state.page += 1;
  render();
});
ui.perPage.addEventListener("change", () => {
  state.perPage = Number(ui.perPage.value) || 50;
  state.page = 0;
  render();
});

$("jl-add").addEventListener("click", () => openDialog(-1));
ui.undo.addEventListener("click", undo);
ui.redo.addEventListener("click", redo);

ui.text.addEventListener("input", () => {
  textDirty = true;
  renderGutter();
});
ui.text.addEventListener("scroll", () => {
  ui.gutter.scrollTop = ui.text.scrollTop;
});
ui.text.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    $("jl-apply").click();
  }
});
$("jl-apply").addEventListener("click", () => {
  pushHistory();
  textDirty = false;
  load(ui.text.value, { format: ui.textFormat.value, name: state.fileName, keepView: true });
  const bad = state.errors.filter((e) => !e.warning).length;
  toast(bad ? `Read ${plural(state.records.length, "record")}, ${plural(bad, "line")} still not valid` : `Read ${plural(state.records.length, "record")}`);
});
$("jl-format-lines").addEventListener("click", () => {
  // Rewrite each valid line compactly; leave lines that are not valid as they are.
  const lines = ui.text.value.split(/\r\n|\n|\r/);
  ui.text.value = lines
    .map((l) => {
      if (!l.trim()) return l;
      try {
        return JSON.stringify(JSON.parse(l));
      } catch {
        return l;
      }
    })
    .join("\n");
  textDirty = true;
  renderGutter();
});

$("jl-drop-bad").addEventListener("click", () => {
  const bad = new Set(state.errors.filter((e) => !e.warning).map((e) => e.line));
  if (!bad.size) return;
  editLines((lines) => {
    for (let i = lines.length - 1; i >= 0; i--) if (bad.has(i + 1)) lines.splice(i, 1);
  });
  toast(`Removed ${plural(bad.size, "line")}. Ctrl+Z brings them back.`);
});

[ui.out, ui.onlyFiltered, ui.outFlat, ui.outBom].forEach((n) => n.addEventListener("change", renderConvert));
ui.name.addEventListener("change", () => {
  state.fileName = baseName(ui.name.value);
  persist();
});
$("jl-download").addEventListener("click", download);
$("jl-copy").addEventListener("click", copy);

document.addEventListener("keydown", (e) => {
  const tag = (e.target && e.target.tagName) || "";
  const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(tag) || e.target.isContentEditable;
  if (typing || ui.dialog.open) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    if (e.shiftKey) redo();
    else undo();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
    e.preventDefault();
    redo();
  }
});

window.addEventListener("beforeunload", () => {
  clearTimeout(persistTimer);
  try {
    if (state.text && state.text.length <= STORE_MAX) {
      localStorage.setItem(STORE_KEY, JSON.stringify({ text: state.text, format: state.textFormat, name: state.fileName, at: Date.now() }));
    }
  } catch {
    /* ignore */
  }
});

offerRestore();
updateUndo();
