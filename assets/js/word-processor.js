/* ================================================================
   WORD PROCESSOR: page controller.
   - many documents, saved in this browser as you type
   - headings, fonts, sizes, colours, lists, alignment, indents,
     line spacing, links, images, tables, page breaks
   - its own undo history (so table and image edits undo too)
   - find and replace, outline, word count, page estimate
   - open .docx, .md, .html, .txt; save .docx, PDF (print), .md,
     .html, .txt; back up every document as JSON
   ================================================================ */

import { htmlToDocx } from "./word-processor/docx.js";
import {
  sanitizeHtml,
  tidyOfficeHtml,
  textToHtml,
  htmlToMarkdown,
  htmlToText,
  safeUrl,
  countWords,
} from "./word-processor/convert.js";
import { toHex } from "./word-processor/docx.js";
import { enter, flash, flip, roll } from "./motion-kit.js";

const INDEX_KEY = "wp:index";
const DOC_PREFIX = "wp:doc:";
const PREFS_KEY = "wp:prefs";
const HISTORY_MAX = 100;
const IMAGE_MAX_PX = 1600;
const MAMMOTH_SRC = "https://cdn.jsdelivr.net/npm/mammoth@1.13.1/mammoth.browser.min.js";
const MARKED_SRC = "https://cdn.jsdelivr.net/npm/marked@12.0.2/marked.min.js";

const PAGE = {
  a4: { w: 794, h: 1123 },
  letter: { w: 816, h: 1056 },
};
const MARGIN = {
  normal: { px: 96, twips: 1440, css: "25.4mm" },
  narrow: { px: 48, twips: 720, css: "12.7mm" },
  wide: { px: 144, twips: 2160, css: "38.1mm" },
};

const WELCOME = `
<h1>Welcome to the word processor</h1>
<p>This is a document you can write in. It saves itself in this browser as you type, and the list on the left keeps every document you make.</p>
<h2>What you can do</h2>
<ul>
  <li><b>Format text</b> with the toolbar: <i>italic</i>, <u>underline</u>, <s>strikethrough</s>, <span style="color: #d93025">colour</span> and <span style="background-color: #ffff00">highlight</span>.</li>
  <li>Choose a <b>heading</b> from the text style menu, and see it in the outline.</li>
  <li>Insert <b>tables, images and links</b> from the Insert menu.</li>
  <li>Open Word, Markdown, HTML or text files from <b>File</b>, and download as Word, PDF, Markdown, HTML or text.</li>
</ul>
<h2>A small table</h2>
<table><thead><tr><th>Format</th><th>Open</th><th>Save</th></tr></thead>
<tbody><tr><td>Word (.docx)</td><td>Yes</td><td>Yes</td></tr>
<tr><td>Markdown (.md)</td><td>Yes</td><td>Yes</td></tr>
<tr><td>PDF</td><td>No</td><td>Yes, by printing</td></tr></tbody></table>
<blockquote>Tip: press Ctrl+Alt+1 for a heading, Ctrl+Shift+8 for a bulleted list, and Ctrl+K for a link.</blockquote>
<p>Delete this text, or start a new document with the New button.</p>`;

/* ---------- Elements ---------- */
const $ = (id) => document.getElementById(id);
const app = $("wp-app");
const editor = $("wp-editor");
const titleInput = $("wp-title");
const saveState = $("wp-save-state");
const docList = $("wp-doc-list");
const docSearch = $("wp-doc-search");
const outlineEl = $("wp-outline");
const blockSel = $("wp-block");
const fontSel = $("wp-font");
const sizeInput = $("wp-size");
const zoomSel = $("wp-zoom");
const foreInput = $("wp-fore");
const backInput = $("wp-back");
const ctxTable = $("wp-ctx-table");
const ctxLink = $("wp-ctx-link");
const ctxImage = $("wp-ctx-image");
const ctxUrl = $("wp-ctx-url");
const findBar = $("wp-find");
const findQ = $("wp-find-q");
const findR = $("wp-find-r");
const findCase = $("wp-find-case");
const findCount = $("wp-find-count");
const countEl = $("wp-count");
const pagesEl = $("wp-pages");
const toastEl = $("wp-toast");

/* ---------- Small helpers ---------- */
let toastTimer = 0;
/** A short message. With an action ({ label, run, keep }) it shows a button and stays longer, or until used. */
function toast(msg, action = null) {
  toastEl.textContent = msg;
  toastEl.classList.toggle("has-action", !!action);
  if (action) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = action.label;
    b.addEventListener("click", () => {
      toastEl.classList.remove("is-on");
      action.run();
    });
    toastEl.append(b);
  }
  toastEl.classList.add("is-on");
  clearTimeout(toastTimer);
  if (action?.keep) return;
  const hide = () => {
    // Do not take the button away from under the pointer or the keyboard.
    if (action && toastEl.matches(":hover, :focus-within")) toastTimer = setTimeout(hide, 1500);
    else toastEl.classList.remove("is-on");
  };
  toastTimer = setTimeout(hide, action ? 12000 : 2800);
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function unescapeHtml(s) {
  const t = document.createElement("textarea"); // text only: nothing in it runs or loads
  t.innerHTML = s;
  return t.value;
}

function fileSafe(name) {
  return String(name || "document").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").replace(/\s+/g, " ").trim().slice(0, 100) || "document";
}

function downloadBlob(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function readJSON(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || "null");
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

function relTime(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

const scriptPromises = new Map();
function loadScript(src, globalName, label) {
  if (window[globalName]) return Promise.resolve(window[globalName]);
  if (!scriptPromises.has(src)) {
    scriptPromises.set(
      src,
      new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = src;
        s.async = true;
        s.onload = () => (window[globalName] ? resolve(window[globalName]) : reject(new Error(`${label} did not load`)));
        s.onerror = () => {
          scriptPromises.delete(src);
          reject(new Error(`Could not load ${label}. Check your connection.`));
        };
        document.head.append(s);
      }),
    );
  }
  return scriptPromises.get(src);
}

/* ---------- Preferences ---------- */
const prefs = Object.assign({ current: null, zoom: "fit", guides: true, white: false, spell: true, side: true }, readJSON(PREFS_KEY, {}));
function savePrefs() {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore */
  }
}

/* ---------- Documents in storage ---------- */
let index = readJSON(INDEX_KEY, []);
if (!Array.isArray(index)) index = [];
let doc = null; // the open document
let dirty = false;

function loadDoc(id) {
  const d = readJSON(DOC_PREFIX + id, null);
  if (!d) return null;
  d.page = Object.assign({ size: "a4", margin: "normal" }, d.page || {});
  return d;
}

function writeIndex() {
  localStorage.setItem(INDEX_KEY, JSON.stringify(index));
}

function newDocRecord(title = "Untitled document", html = "<p><br></p>", page) {
  const now = Date.now();
  const words = countWords(html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " "));
  return { id: uid(), title, html, page: page || { size: "a4", margin: "normal" }, created: now, updated: now, words };
}

function storeDoc(d) {
  localStorage.setItem(DOC_PREFIX + d.id, JSON.stringify(d));
  const entry = { id: d.id, title: d.title, created: d.created, updated: d.updated, words: d.words || 0 };
  const i = index.findIndex((x) => x.id === d.id);
  if (i >= 0) index[i] = entry;
  else index.push(entry);
  writeIndex();
}

/** The editor's HTML without editing-only marks. */
function cleanHtml() {
  const clone = editor.cloneNode(true);
  clone.querySelectorAll(".is-selected").forEach((n) => n.classList.remove("is-selected"));
  clone.querySelectorAll("[class='']").forEach((n) => n.removeAttribute("class"));
  clone.querySelectorAll("[contenteditable]").forEach((n) => n.removeAttribute("contenteditable"));
  return clone;
}

let saveTimer = 0;
function scheduleSave() {
  dirty = true;
  saveState.textContent = "Saving…";
  saveState.classList.remove("is-bad");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 700);
}

function saveNow() {
  clearTimeout(saveTimer);
  if (!doc) return true;
  doc.html = cleanHtml().innerHTML;
  doc.title = titleInput.value.trim() || "Untitled document";
  doc.updated = Date.now();
  doc.words = countWords(editor.innerText);
  try {
    storeDoc(doc);
    dirty = false;
    saveState.textContent = "Saved in this browser";
    saveState.classList.remove("is-bad");
    renderList();
    renderStorageNote();
    return true;
  } catch (e) {
    saveState.textContent = "Not saved: this browser's storage is full. Download a copy, or delete documents or large images.";
    saveState.classList.add("is-bad");
    return false;
  }
}

/** Save the open document before it is replaced. False means: stay, or the edits are lost. */
function leaveDoc() {
  if (!doc || !dirty || saveNow()) return true;
  return confirm(
    `The latest changes to "${titleInput.value.trim() || "Untitled document"}" are not saved, because this browser's storage is full. Leave it anyway and lose them?\n\nTo keep them, choose Cancel and download a copy from the File menu.`,
  );
}

function openDoc(id, { focus = false } = {}) {
  const switching = !!doc && doc.id !== id;
  if (!leaveDoc()) return false;
  const d = loadDoc(id);
  if (!d) {
    if (doc) toast("That document could not be read from this browser's storage.");
    return false;
  }
  doc = d;
  prefs.current = id;
  savePrefs();
  titleInput.value = d.title;
  setEditorHtml(d.html);
  applyPage();
  resetHistory();
  dirty = false;
  saveState.textContent = "Saved in this browser";
  saveState.classList.remove("is-bad");
  document.title = `${d.title} - Word processor - SBS Tools`;
  renderList();
  renderStorageNote();
  refreshAll();
  if (switching) {
    $("wp-canvas").scrollTop = 0;
    enter(editor.children, { y: 10, stagger: 22, max: 9, duration: 300 });
  }
  if (focus) placeCaretAtStart();
  return true;
}

function createDoc(title, html, page) {
  if (!leaveDoc()) return null;
  dirty = false;
  const d = newDocRecord(title, html, page);
  try {
    storeDoc(d);
  } catch {
    toast("This browser's storage is full, so a new document cannot be saved.");
    return null;
  }
  openDoc(d.id, { focus: true });
  return d;
}

function deleteDoc(id) {
  const entry = index.find((x) => x.id === id);
  if (!entry) return;
  if (!confirm(`Delete "${entry.title}"? You can undo this for a few seconds afterwards.`)) return;
  let raw = null;
  try {
    if (doc && doc.id === id) {
      if (dirty) saveNow(); // so that Undo brings back the latest text, even if it did not fit in storage
      raw = JSON.stringify(doc);
    } else raw = localStorage.getItem(DOC_PREFIX + id);
    localStorage.removeItem(DOC_PREFIX + id);
  } catch {
    /* ignore */
  }
  index = index.filter((x) => x.id !== id);
  writeIndex();
  if (doc && doc.id === id) {
    doc = null;
    dirty = false;
    const next = [...index].sort((a, b) => b.updated - a.updated)[0];
    if (next) openDoc(next.id);
    else createDoc();
  }
  renderList();
  renderStorageNote();
  toast(`Deleted ${entry.title}`, raw && { label: "Undo", run: () => undelete(id, raw) });
}

function undelete(id, raw) {
  try {
    storeDoc({ ...JSON.parse(raw), id });
  } catch {
    // No room any more: keep offering it rather than dropping the only copy.
    return toast("There is no room in this browser's storage to bring it back. Delete another document or large image, then press Undo.", { label: "Undo", keep: true, run: () => undelete(id, raw) });
  }
  openDoc(id);
  toast("Document restored");
}

let listShown = false;
/** The list is rebuilt, and rows that changed place (or are new) travel there. */
function renderList() {
  if (!listShown) buildList();
  else flip(() => docList.children, buildList, { key: (li) => li.dataset.id || "note", duration: 380 });
  listShown = true;
}

function buildList() {
  const q = docSearch.value.trim().toLowerCase();
  docList.textContent = "";
  const items = [...index].sort((a, b) => b.updated - a.updated).filter((d) => !q || d.title.toLowerCase().includes(q));
  for (const d of items) {
    const li = document.createElement("li");
    li.className = "wp-doc" + (doc && d.id === doc.id ? " is-current" : "");
    li.dataset.id = d.id;
    const open = document.createElement("button");
    open.type = "button";
    open.className = "wp-doc-open";
    if (doc && d.id === doc.id) open.setAttribute("aria-current", "true");
    const name = document.createElement("span");
    name.className = "wp-doc-name";
    name.textContent = d.title || "Untitled document";
    const meta = document.createElement("span");
    meta.className = "wp-doc-meta";
    meta.textContent = `${relTime(d.updated)} · ${(d.words || 0).toLocaleString()} words`;
    open.append(name, meta);
    open.addEventListener("click", () => openDoc(d.id, { focus: true }));
    const del = document.createElement("button");
    del.type = "button";
    del.className = "wp-tb-btn wp-doc-del";
    del.title = `Delete ${d.title}`;
    del.setAttribute("aria-label", `Delete ${d.title}`);
    del.innerHTML = '<i data-lucide="trash-2" aria-hidden="true"></i>';
    del.addEventListener("click", () => deleteDoc(d.id));
    li.append(open, del);
    docList.append(li);
  }
  if (!items.length) {
    const li = document.createElement("li");
    li.className = "wp-side-note";
    li.textContent = q ? "No documents match." : "No documents yet.";
    docList.append(li);
  }
  if (window.lucide) window.lucide.createIcons();
}

function renderStorageNote() {
  let chars = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith("wp:")) chars += (localStorage.getItem(k) || "").length;
    }
  } catch {
    /* ignore */
  }
  const mb = (chars * 2) / 1024 / 1024;
  $("wp-storage-note").textContent = `${index.length} document${index.length === 1 ? "" : "s"}, about ${mb < 0.1 ? "0.1" : mb.toFixed(1)} MB of this browser's storage (browsers allow about 5 MB). Documents stay on this device only.`;
}

/* ---------- Editor content ---------- */
function setEditorHtml(html) {
  editor.innerHTML = sanitizeHtml(html || "<p><br></p>");
  fixupEditor();
}

const NESTS_WRONG = "ul,ol,table,p,h1,h2,h3,h4,h5,h6,pre,blockquote,hr,div";

/**
 * Browsers build a list inside the paragraph it came from. Saved like that, the
 * paragraph is split when the document is opened again and leaves an empty line
 * above and below the list, so lift blocks out of paragraphs straight away.
 */
function unnestBlocks() {
  const bad = [...editor.querySelectorAll("p")].filter((p) => [...p.children].some((c) => c.matches(NESTS_WRONG)));
  if (!bad.length) return;
  const s = getSelection();
  const at = s.rangeCount && inEditor(s.anchorNode) ? [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset] : null;
  for (const p of bad.reverse()) {
    const out = [];
    let line = null;
    for (const c of [...p.childNodes]) {
      if (c.nodeType === 1 && c.matches(NESTS_WRONG)) {
        line = null;
        out.push(c);
      } else if (line || c.nodeType !== 3 || c.nodeValue.trim()) {
        if (!line) out.push((line = p.cloneNode(false)));
        line.append(c);
      }
    }
    p.replaceWith(...out);
  }
  if (at && inEditor(at[0]) && inEditor(at[2])) s.setBaseAndExtent(...at);
}

/** Things that must hold after any content change. */
function fixupEditor() {
  unnestBlocks();
  editor.querySelectorAll(".wp-pagebreak").forEach((d) => (d.contentEditable = "false"));
  editor.querySelectorAll("a[href]").forEach((a) => {
    a.target = "_blank";
    a.rel = "noopener noreferrer";
  });
  if (!editor.firstElementChild && !editor.textContent.trim()) editor.innerHTML = "<p><br></p>";
}

function placeCaretAtStart() {
  editor.focus({ preventScroll: true });
  const r = document.createRange();
  r.selectNodeContents(editor);
  r.collapse(true);
  const s = getSelection();
  s.removeAllRanges();
  s.addRange(r);
}

/* ---------- Selection memory ---------- */
let savedRange = null;
function inEditor(node) {
  return node && (node === editor || editor.contains(node));
}

let countTimer = 0;
document.addEventListener("selectionchange", () => {
  const s = getSelection();
  if (s.rangeCount && inEditor(s.anchorNode)) {
    savedRange = s.getRangeAt(0).cloneRange();
    scheduleToolbarUpdate();
  }
  if (!s.isCollapsed || / selected$/.test(countEl.textContent)) {
    clearTimeout(countTimer);
    countTimer = setTimeout(showCount, 200);
  }
});

function restoreRange() {
  editor.focus({ preventScroll: true });
  const s = getSelection();
  if (savedRange && inEditor(savedRange.startContainer)) {
    s.removeAllRanges();
    s.addRange(savedRange);
  } else if (!s.rangeCount || !inEditor(s.anchorNode)) {
    const r = document.createRange();
    r.selectNodeContents(editor);
    r.collapse(false);
    s.removeAllRanges();
    s.addRange(r);
  }
}

function anchorElement() {
  const s = getSelection();
  let n = s.rangeCount ? s.anchorNode : savedRange?.startContainer;
  if (!inEditor(n)) return null;
  if (n.nodeType === 3) n = n.parentElement;
  return n;
}

function closestIn(node, selector) {
  const n = node && node.closest ? node.closest(selector) : null;
  return n && editor.contains(n) ? n : null;
}

/* Node paths survive an innerHTML round trip, so undo can put the caret back. */
function pathOf(node) {
  const path = [];
  while (node && node !== editor) {
    const p = node.parentNode;
    if (!p) return null;
    path.unshift([...p.childNodes].indexOf(node));
    node = p;
  }
  return node === editor ? path : null;
}

function nodeAt(path) {
  let n = editor;
  for (const i of path || []) {
    if (!n.childNodes[i]) return null;
    n = n.childNodes[i];
  }
  return n;
}

function selectionPaths() {
  const s = getSelection();
  if (!s.rangeCount || !inEditor(s.anchorNode)) return null;
  const r = s.getRangeAt(0);
  const a = pathOf(r.startContainer);
  const b = pathOf(r.endContainer);
  return a && b ? { a, ao: r.startOffset, b, bo: r.endOffset } : null;
}

function restorePaths(sel) {
  if (!sel) return;
  const a = nodeAt(sel.a);
  const b = nodeAt(sel.b);
  if (!a || !b) return;
  try {
    const r = document.createRange();
    r.setStart(a, Math.min(sel.ao, a.nodeType === 3 ? a.length : a.childNodes.length));
    r.setEnd(b, Math.min(sel.bo, b.nodeType === 3 ? b.length : b.childNodes.length));
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(r);
  } catch {
    /* ignore */
  }
}

/* ---------- Undo history ---------- */
let history = [];
let hpos = -1;
let typingTimer = 0;

function resetHistory() {
  history = [{ html: editor.innerHTML, sel: null }];
  hpos = 0;
}

function commit() {
  clearTimeout(typingTimer);
  const html = editor.innerHTML;
  if (history[hpos] && history[hpos].html === html) {
    history[hpos].sel = selectionPaths();
    return;
  }
  history = history.slice(0, hpos + 1);
  history.push({ html, sel: selectionPaths() });
  if (history.length > HISTORY_MAX) history.shift();
  hpos = history.length - 1;
}

function undo() {
  commit();
  if (hpos <= 0) return toast("Nothing to undo");
  hpos--;
  editor.innerHTML = history[hpos].html;
  fixupEditor();
  editor.focus({ preventScroll: true });
  restorePaths(history[hpos].sel);
  changed(false);
}

function redo() {
  commit();
  if (hpos >= history.length - 1) return toast("Nothing to redo");
  hpos++;
  editor.innerHTML = history[hpos].html;
  fixupEditor();
  editor.focus({ preventScroll: true });
  restorePaths(history[hpos].sel);
  changed(false);
}

/** After any change: save, recount, refresh. record=false when the change came from history itself. */
function changed(record = true) {
  if (record) commit();
  scheduleSave();
  refreshAll();
}

/* ---------- Commands ---------- */
function exec(cmd, value = null) {
  restoreRange();
  commit();
  document.execCommand(cmd, false, value);
  normalizeFonts();
  fixupEditor();
  changed();
}

function execStyled(cmd, value) {
  restoreRange();
  commit();
  document.execCommand("styleWithCSS", false, true);
  document.execCommand(cmd, false, value);
  document.execCommand("styleWithCSS", false, false);
  normalizeFonts();
  changed();
}

let pendingPt = 11;
const FONT_SIZE_PT = { 1: 8, 2: 10, 3: 12, 4: 13.5, 5: 18, 6: 24, 7: 36 };

/** <font> tags from execCommand become spans with real sizes. */
function normalizeFonts() {
  editor.querySelectorAll("font").forEach((f) => {
    const span = document.createElement("span");
    const size = f.getAttribute("size");
    if (size === "7") {
      span.style.fontSize = `${pendingPt}pt`;
      // An inner size would win over the new one.
      f.querySelectorAll("[style]").forEach((n) => n.style.removeProperty("font-size"));
    } else if (size) span.style.fontSize = `${FONT_SIZE_PT[size] || 12}pt`;
    if (f.getAttribute("color")) span.style.color = f.getAttribute("color");
    if (f.getAttribute("face")) span.style.fontFamily = f.getAttribute("face");
    span.append(...f.childNodes);
    f.replaceWith(span);
  });
  editor.querySelectorAll('span[style*="xxx-large"]').forEach((s) => {
    s.style.fontSize = `${pendingPt}pt`;
    s.querySelectorAll("[style]").forEach((n) => n.style.removeProperty("font-size"));
  });
}

function setFontSize(pt) {
  pt = Math.max(6, Math.min(96, Math.round(pt * 2) / 2));
  pendingPt = pt;
  sizeInput.value = String(pt);
  restoreRange();
  commit();
  document.execCommand("styleWithCSS", false, false);
  document.execCommand("fontSize", false, "7");
  normalizeFonts();
  changed();
}

const BLOCK_SELECTOR = "p,h1,h2,h3,h4,h5,h6,li,blockquote,pre,div:not(.wp-pagebreak),td,th";

/** Leaf blocks touched by the selection (for indent and line spacing). */
function selectedBlocks() {
  restoreRange();
  const s = getSelection();
  if (!s.rangeCount) return [];
  const r = s.getRangeAt(0);
  const all = [...editor.querySelectorAll(BLOCK_SELECTOR)].filter((b) => !b.querySelector(BLOCK_SELECTOR) || b.tagName === "LI");
  let hit = all.filter((b) => r.intersectsNode(b));
  if (!hit.length) {
    const a = anchorElement();
    const b = a && closestIn(a, BLOCK_SELECTOR);
    if (b) hit = [b];
    else if (a && a !== editor) {
      // Bare text directly in the editor: wrap it in a paragraph first.
      document.execCommand("formatBlock", false, "<p>");
      const p = closestIn(anchorElement(), "p");
      if (p) hit = [p];
    }
  }
  return hit;
}

function indentBlocks(delta) {
  const a = anchorElement();
  if (a && closestIn(a, "li")) {
    exec(delta > 0 ? "indent" : "outdent");
    return;
  }
  commit();
  for (const b of selectedBlocks()) {
    if (b.tagName === "TD" || b.tagName === "TH") continue;
    const cur = parseFloat(b.style.marginLeft) || 0;
    const next = Math.max(0, Math.min(480, cur + delta * 48));
    b.style.marginLeft = next ? `${next}px` : "";
    if (!b.getAttribute("style")) b.removeAttribute("style");
  }
  changed();
}

function lineSpacing(v) {
  commit();
  for (const b of selectedBlocks()) b.style.lineHeight = v === "1" ? "1.15" : v;
  changed();
}

function setBlock(tag) {
  const a = anchorElement();
  const li = a && closestIn(a, "li");
  if (li && tag !== "p") {
    // Headings inside a list item would break the list; leave the list first.
    exec(closestIn(li, "ol") ? "insertOrderedList" : "insertUnorderedList");
  }
  exec("formatBlock", `<${tag}>`);
}

/* ---------- Links ---------- */
const linkDialog = $("wp-link-dialog");
const linkText = $("wp-link-text");
const linkUrl = $("wp-link-url");
let linkTarget = null;

function openLinkDialog() {
  restoreRange();
  const a = closestIn(anchorElement(), "a");
  linkTarget = a;
  const s = getSelection();
  linkText.value = a ? a.textContent : s.toString();
  linkUrl.value = a ? a.getAttribute("href") || "" : "";
  linkDialog.showModal();
  (linkText.value ? linkUrl : linkText).focus();
}

function normaliseUrl(u) {
  u = u.trim();
  if (!u) return "";
  if (/^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(u)) return `mailto:${u}`;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(u) && !u.startsWith("#") && !u.startsWith("/")) u = `https://${u}`;
  return safeUrl(u);
}

linkDialog.addEventListener("close", () => {
  if (linkDialog.returnValue !== "ok") return restoreRange();
  const url = normaliseUrl(linkUrl.value);
  const text = linkText.value || url;
  if (!url) return toast("That address cannot be used as a link.");
  restoreRange();
  commit();
  if (linkTarget) {
    linkTarget.setAttribute("href", url);
    if (linkText.value && linkText.value !== linkTarget.textContent) linkTarget.textContent = linkText.value;
  } else {
    const s = getSelection();
    if (s.rangeCount && !s.isCollapsed && s.toString() === linkText.value) document.execCommand("createLink", false, url);
    else document.execCommand("insertHTML", false, `<a href="${escapeHtml(url)}">${escapeHtml(text)}</a>&nbsp;`);
  }
  fixupEditor();
  changed();
});

/* ---------- Images ---------- */
let selectedImg = null;

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

/** Large photos are scaled down so documents fit in browser storage. */
async function imageToDataUrl(file) {
  const url = await readAsDataUrl(file);
  if (/svg|gif/.test(file.type)) return url;
  const img = await new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = reject;
    i.src = url;
  });
  const scale = Math.min(1, IMAGE_MAX_PX / Math.max(img.naturalWidth, img.naturalHeight));
  if (scale === 1 && file.size < 400_000) return url;
  const c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * scale);
  c.height = Math.round(img.naturalHeight * scale);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return file.type === "image/png" ? c.toDataURL("image/png") : c.toDataURL("image/jpeg", 0.85);
}

async function insertImages(files) {
  for (const f of files) {
    if (!f.type.startsWith("image/")) continue;
    try {
      const src = await imageToDataUrl(f);
      exec("insertHTML", `<img src="${escapeHtml(src)}" alt="${escapeHtml(f.name.replace(/\.[^.]+$/, ""))}">`);
    } catch {
      toast(`Could not read ${f.name}`);
    }
  }
}

function selectImage(img) {
  if (selectedImg) selectedImg.classList.remove("is-selected");
  selectedImg = img;
  if (img) img.classList.add("is-selected");
  ctxImage.hidden = !img;
}

function imageCommand(cmd) {
  const img = selectedImg;
  if (!img || !editor.contains(img)) return selectImage(null);
  commit();
  if (cmd.startsWith("img-") && /\d+$/.test(cmd)) {
    img.style.width = `${cmd.slice(4)}%`;
    img.style.height = "auto";
    img.removeAttribute("width");
    img.removeAttribute("height");
  } else if (cmd === "img-left" || cmd === "img-center" || cmd === "img-right") {
    const block = closestIn(img, "p,div,li,td,th,h1,h2,h3,h4") || img;
    if (block === img) {
      const p = document.createElement("p");
      img.replaceWith(p);
      p.append(img);
      p.style.textAlign = cmd.slice(4) === "center" ? "center" : cmd.slice(4);
    } else block.style.textAlign = cmd.slice(4) === "center" ? "center" : cmd.slice(4);
  } else if (cmd === "img-alt") {
    const alt = prompt("Describe the image for people who cannot see it:", img.getAttribute("alt") || "");
    if (alt !== null) img.setAttribute("alt", alt);
  } else if (cmd === "img-delete") {
    img.remove();
    selectImage(null);
  }
  changed();
}

/* ---------- Tables ---------- */
const tableDialog = $("wp-table-dialog");

function tableHtml(rows, cols, head) {
  const cell = (t) => `<${t}><br></${t}>`;
  let h = "<table>";
  let r0 = 0;
  if (head) {
    h += `<thead><tr>${cell("th").repeat(cols)}</tr></thead>`;
    r0 = 1;
  }
  h += "<tbody>";
  for (let r = r0; r < rows; r++) h += `<tr>${cell("td").repeat(cols)}</tr>`;
  return h + "</tbody></table><p><br></p>";
}

tableDialog.addEventListener("close", () => {
  if (tableDialog.returnValue !== "ok") return restoreRange();
  const rows = Math.max(1, Math.min(100, parseInt($("wp-table-rows").value, 10) || 3));
  const cols = Math.max(1, Math.min(20, parseInt($("wp-table-cols").value, 10) || 3));
  exec("insertHTML", tableHtml(rows, cols, $("wp-table-head").checked));
});

function caretInto(cell) {
  if (!cell) return;
  const r = document.createRange();
  r.selectNodeContents(cell);
  r.collapse(true);
  const s = getSelection();
  s.removeAllRanges();
  s.addRange(r);
}

function tableCommand(cmd) {
  restoreRange();
  const cell = closestIn(anchorElement(), "td,th");
  if (!cell) return;
  const row = cell.parentElement;
  const table = cell.closest("table");
  const ci = cell.cellIndex;
  commit();
  const blank = (tag) => {
    const c = document.createElement(tag);
    c.innerHTML = "<br>";
    return c;
  };
  let focus = cell;
  if (cmd === "row-above" || cmd === "row-below") {
    const nr = document.createElement("tr");
    const inHead = row.parentElement.tagName === "THEAD";
    for (const c of row.cells) {
      const n = blank(inHead && cmd === "row-below" ? "td" : c.tagName.toLowerCase());
      if (c.colSpan > 1) n.colSpan = c.colSpan;
      nr.append(n);
    }
    if (cmd === "row-above") row.before(nr);
    else if (inHead) {
      let body = table.tBodies[0];
      if (!body) {
        body = document.createElement("tbody");
        table.append(body);
      }
      body.prepend(nr);
    } else row.after(nr);
    focus = nr.cells[Math.min(ci, nr.cells.length - 1)];
  } else if (cmd === "col-left" || cmd === "col-right") {
    for (const r of table.rows) {
      const ref = r.cells[Math.min(ci, r.cells.length - 1)];
      if (!ref) continue;
      const n = blank(ref.tagName.toLowerCase());
      if (cmd === "col-left") ref.before(n);
      else ref.after(n);
      if (r === row) focus = n;
    }
  } else if (cmd === "row-delete") {
    const rows = [...table.rows];
    const i = rows.indexOf(row);
    if (rows.length === 1) {
      focus = null;
      table.remove();
    } else {
      row.remove();
      const left = [...table.rows];
      focus = left[Math.min(i, left.length - 1)].cells[0];
    }
  } else if (cmd === "col-delete") {
    for (const r of [...table.rows]) {
      if (r.cells[ci]) r.cells[ci].remove();
      if (!r.cells.length) r.remove();
    }
    if (!table.rows.length) {
      table.remove();
      focus = null;
    } else focus = row.cells[Math.max(0, ci - 1)] || table.rows[0].cells[0];
  } else if (cmd === "header-toggle") {
    const first = table.rows[0];
    const isHead = first.parentElement.tagName === "THEAD";
    const swap = (r, tag) => {
      for (const c of [...r.cells]) {
        const n = document.createElement(tag);
        n.append(...c.childNodes);
        if (c.colSpan > 1) n.colSpan = c.colSpan;
        if (c.getAttribute("style")) n.setAttribute("style", c.getAttribute("style"));
        c.replaceWith(n);
      }
    };
    if (isHead) {
      swap(first, "td");
      const thead = first.parentElement;
      let body = table.tBodies[0];
      if (!body) {
        body = document.createElement("tbody");
        table.append(body);
      }
      body.prepend(first);
      thead.remove();
    } else {
      swap(first, "th");
      const thead = document.createElement("thead");
      table.prepend(thead);
      thead.append(first);
    }
    focus = table.rows[0].cells[0];
  } else if (cmd === "table-delete") {
    const after = document.createElement("p");
    after.innerHTML = "<br>";
    table.replaceWith(after);
    focus = after;
  }
  changed();
  editor.focus({ preventScroll: true });
  if (focus && editor.contains(focus)) caretInto(focus);
  if (/^row-(above|below)$/.test(cmd)) flash(focus.parentElement.cells);
  else if (/^col-(left|right)$/.test(cmd)) flash([...table.rows].map((r) => r.cells[focus.cellIndex]).filter(Boolean));
}

function tabInTable(cell, back) {
  const table = cell.closest("table");
  const cells = [...table.querySelectorAll("td,th")].filter((c) => c.closest("table") === table);
  const i = cells.indexOf(cell);
  const next = cells[i + (back ? -1 : 1)];
  if (next) caretInto(next);
  else if (!back) {
    tableCommand("row-below");
  }
}

/* ---------- Page setup, zoom, view ---------- */
function applyPage() {
  const size = PAGE[doc?.page?.size] || PAGE.a4;
  const m = MARGIN[doc?.page?.margin] || MARGIN.normal;
  app.style.setProperty("--wp-page-w", `${size.w}px`);
  app.style.setProperty("--wp-page-h", `${size.h}px`);
  app.style.setProperty("--wp-margin", `${m.px}px`);
  applyZoom();
}

const narrowScreen = window.matchMedia("(max-width: 960px)");

/** The zoom in use. "Fit" shrinks the page so its whole width shows; on
    narrow screens the page itself narrows to fit, so it stays at 100%. */
function currentZoom() {
  if (prefs.zoom !== "fit") return parseFloat(prefs.zoom) || 1;
  if (narrowScreen.matches) return 1;
  const canvas = $("wp-canvas");
  const pageW = (PAGE[doc?.page?.size] || PAGE.a4).w + 2;
  const room = canvas.clientWidth - 32;
  if (!room || room <= 0) return 1;
  return Math.max(0.3, Math.min(1, Math.floor((room / pageW) * 100) / 100));
}

function applyZoom() {
  app.style.setProperty("--wp-zoom", String(currentZoom()));
}

function applyView() {
  applyZoom();
  zoomSel.value = String(prefs.zoom);
  if (zoomSel.value !== String(prefs.zoom)) zoomSel.value = "fit";
  editor.classList.toggle("has-guides", !!prefs.guides);
  app.classList.toggle("is-white-paper", !!prefs.white);
  app.classList.toggle("is-side-hidden", !prefs.side);
  $("wp-side-toggle").setAttribute("aria-expanded", String(narrowScreen.matches ? app.classList.contains("is-side-open") : !!prefs.side));
  editor.spellcheck = !!prefs.spell;
  document.querySelector('[data-cmd="toggle-guides"]').setAttribute("aria-checked", String(!!prefs.guides));
  document.querySelector('[data-cmd="toggle-paper"]').setAttribute("aria-checked", String(!!prefs.white));
  document.querySelector('[data-cmd="toggle-spell"]').setAttribute("aria-checked", String(!!prefs.spell));
}

const pageDialog = $("wp-page-dialog");
pageDialog.addEventListener("close", () => {
  if (pageDialog.returnValue !== "ok" || !doc) return;
  doc.page = { size: $("wp-page-size").value, margin: $("wp-page-margin").value };
  applyPage();
  scheduleSave();
  refreshAll();
});

/** The printed page follows the document's paper size and margins. */
function setPrintPage() {
  let st = document.getElementById("wp-print-page");
  if (!st) {
    st = document.createElement("style");
    st.id = "wp-print-page";
    document.head.append(st);
  }
  const size = doc?.page?.size === "letter" ? "letter" : "A4";
  const m = (MARGIN[doc?.page?.margin] || MARGIN.normal).css;
  st.textContent = `@page { size: ${size}; margin: ${m}; }`;
}
window.addEventListener("beforeprint", () => {
  setPrintPage();
  if (selectedImg) selectedImg.classList.remove("is-selected");
});
window.addEventListener("afterprint", () => {
  if (selectedImg) selectedImg.classList.add("is-selected");
});

/* ---------- Find and replace ---------- */
let matches = [];
let matchPos = -1;
const canHighlight = typeof CSS !== "undefined" && CSS.highlights && typeof Highlight !== "undefined";

function blockOf(node) {
  const el = node.parentElement;
  return el ? el.closest(BLOCK_SELECTOR) || editor : editor;
}

function computeMatches() {
  matches = [];
  const q = findQ.value;
  if (!q) return;
  const nodes = [];
  let text = "";
  let lastBlock = null;
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const b = blockOf(n);
    if (lastBlock && b !== lastBlock) text += "\u0000";
    lastBlock = b;
    nodes.push({ node: n, start: text.length });
    text += n.nodeValue;
  }
  const hay = findCase.checked ? text : text.toLowerCase();
  const needle = findCase.checked ? q : q.toLowerCase();
  const locate = (pos, end) => {
    // Last node starting at or before pos (for an end, strictly before).
    let lo = 0;
    let hi = nodes.length - 1;
    let ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (end ? nodes[mid].start < pos : nodes[mid].start <= pos) {
        ans = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return { node: nodes[ans].node, offset: pos - nodes[ans].start };
  };
  for (let i = hay.indexOf(needle); i >= 0 && matches.length < 5000; i = hay.indexOf(needle, i + needle.length)) {
    const s = locate(i, false);
    const e = locate(i + needle.length, true);
    const r = document.createRange();
    r.setStart(s.node, s.offset);
    r.setEnd(e.node, e.offset);
    matches.push(r);
  }
}

function paintMatches() {
  if (!canHighlight) return;
  CSS.highlights.delete("wp-find");
  CSS.highlights.delete("wp-find-current");
  if (matches.length) CSS.highlights.set("wp-find", new Highlight(...matches));
  if (matches[matchPos]) CSS.highlights.set("wp-find-current", new Highlight(matches[matchPos]));
}

function showMatch(i) {
  if (!matches.length) {
    matchPos = -1;
    findCount.textContent = findQ.value ? "No matches" : "";
    paintMatches();
    return;
  }
  matchPos = (i + matches.length) % matches.length;
  const r = matches[matchPos];
  savedRange = r.cloneRange(); // closing the bar selects this match
  if (!canHighlight) {
    // Selecting text in the page takes the focus with it. Give it back, or the
    // next key typed into Find would land in the document.
    const field = document.activeElement;
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(r);
    if (findBar.contains(field)) field.focus({ preventScroll: true });
  }
  const rect = r.getBoundingClientRect();
  const view = $("wp-canvas").getBoundingClientRect();
  if (rect.top < view.top + 20 || rect.bottom > view.bottom - 20) {
    (r.startContainer.parentElement || editor).scrollIntoView({ block: "center", behavior: "smooth" });
  }
  findCount.textContent = `${matchPos + 1} of ${matches.length}${matches.length >= 5000 ? "+" : ""}`;
  paintMatches();
}

function refreshFind(keepPos = false) {
  if (findBar.hidden) return;
  computeMatches();
  if (!matches.length) return showMatch(0);
  findCount.textContent = `${matches.length} match${matches.length === 1 ? "" : "es"}`;
  if (keepPos) showMatch(Math.min(Math.max(matchPos, 0), matches.length - 1));
  else paintMatches();
}

function openFind(replace) {
  findBar.hidden = false;
  const sel = getSelection().toString();
  if (sel && !sel.includes("\n") && sel.length < 100) findQ.value = sel;
  (replace && findQ.value ? findR : findQ).focus();
  findQ.select();
  computeMatches();
  showMatch(0);
}

function closeFind() {
  findBar.hidden = true;
  matches = [];
  if (canHighlight) {
    CSS.highlights.delete("wp-find");
    CSS.highlights.delete("wp-find-current");
  }
  restoreRange();
}

function replaceOne() {
  if (!matches[matchPos]) return showMatch(0);
  commit();
  const r = matches[matchPos];
  r.deleteContents();
  if (findR.value) r.insertNode(document.createTextNode(findR.value));
  editor.normalize();
  changed();
  computeMatches();
  showMatch(matchPos);
}

function replaceAll() {
  computeMatches();
  if (!matches.length) return toast("No matches to replace");
  commit();
  const n = matches.length;
  const touched = new Set();
  for (let i = matches.length - 1; i >= 0; i--) {
    const r = matches[i];
    touched.add(blockOf(r.startContainer));
    r.deleteContents();
    if (findR.value) r.insertNode(document.createTextNode(findR.value));
  }
  editor.normalize();
  changed();
  computeMatches();
  showMatch(0);
  touched.delete(editor);
  flash([...touched].slice(0, 200));
  toast(`Replaced ${n} match${n === 1 ? "" : "es"}`);
}

/* ---------- Toolbar state, counts, outline ---------- */
let toolbarTimer = 0;
function scheduleToolbarUpdate() {
  cancelAnimationFrame(toolbarTimer);
  toolbarTimer = requestAnimationFrame(updateToolbar);
}

function updateToolbar() {
  const a = anchorElement();
  if (!a) return;
  const state = (c) => {
    try {
      return document.queryCommandState(c);
    } catch {
      return false;
    }
  };
  document.querySelectorAll(".wp-toolbar [aria-pressed]").forEach((b) => b.setAttribute("aria-pressed", String(state(b.dataset.cmd))));
  const block = closestIn(a, "h1,h2,h3,h4,blockquote,pre");
  blockSel.value = block ? block.tagName.toLowerCase() : "p";
  if (!blockSel.value) blockSel.value = "p";
  const cs = getComputedStyle(a);
  const pt = Math.round(parseFloat(cs.fontSize) * 0.75 * 2) / 2;
  if (document.activeElement !== sizeInput && pt) sizeInput.value = String(pt);
  const fam = cs.fontFamily.split(",")[0].replace(/["']/g, "").trim().toLowerCase();
  const opt = [...fontSel.options].find((o) => o.value && o.value.split(",")[0].replace(/["']/g, "").trim().toLowerCase() === fam);
  fontSel.value = opt ? opt.value : "";
  const link = closestIn(a, "a[href]");
  ctxLink.hidden = !link;
  if (link) {
    ctxUrl.textContent = link.getAttribute("href");
    ctxUrl.href = safeUrl(link.getAttribute("href")) || "#";
  }
  ctxTable.hidden = !closestIn(a, "td,th");
  if (selectedImg && !editor.contains(selectedImg)) selectImage(null);
}

const wordsText = (n) => `${n.toLocaleString()} word${n === 1 ? "" : "s"}`;
let lastWords = 0;

/** Word count of the document, or of the selection while some text is selected. */
function showCount() {
  const s = getSelection();
  const picked = s.rangeCount && !s.isCollapsed && inEditor(s.anchorNode) && inEditor(s.focusNode) ? countWords(s.toString()) : 0;
  const text = editor.innerText || "";
  const words = countWords(text);
  if (picked) {
    countEl.textContent = `${picked.toLocaleString()} of ${wordsText(words)} selected`;
    return;
  }
  const chars = text.replace(/\n/g, "").length;
  const full = `${wordsText(words)}, ${chars.toLocaleString()} characters`;
  // Turning digits help after a paste, an undo or a new document, not while typing.
  if (Math.abs(words - lastWords) > 2 && lastWords) roll(countEl, full);
  else if (countEl.textContent !== full) countEl.textContent = full;
  lastWords = words;
}

let refreshTimer = 0;
function refreshAll() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    showCount();
    const size = PAGE[doc?.page?.size] || PAGE.a4;
    const m = (MARGIN[doc?.page?.margin] || MARGIN.normal).px;
    const contentH = editor.getBoundingClientRect().height / currentZoom() - 2 * m;
    const breaks = editor.querySelectorAll(".wp-pagebreak").length;
    const pages = Math.max(1, Math.ceil(contentH / (size.h - 2 * m) - 0.02) + breaks);
    const about = `About ${pages} page${pages === 1 ? "" : "s"} (${doc?.page?.size === "letter" ? "Letter" : "A4"})`;
    if (pagesEl.textContent) roll(pagesEl, about);
    else pagesEl.textContent = about;
    renderOutline();
    if (!findBar.hidden) refreshFind(true);
  }, 150);
}

function renderOutline() {
  outlineEl.textContent = "";
  const heads = [...editor.querySelectorAll("h1,h2,h3,h4")];
  if (!heads.length) {
    const li = document.createElement("li");
    li.className = "wp-side-note";
    li.textContent = "Headings you add appear here.";
    outlineEl.append(li);
    return;
  }
  for (const h of heads.slice(0, 200)) {
    const li = document.createElement("li");
    li.className = `lvl-${h.tagName[1]}`;
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = h.textContent.trim() || "(empty heading)";
    b.addEventListener("click", () => {
      h.scrollIntoView({ block: "start", behavior: "smooth" });
      editor.focus({ preventScroll: true });
      caretInto(h);
    });
    li.append(b);
    outlineEl.append(li);
  }
}

/* ---------- Import and export ---------- */
async function importFile(file) {
  const name = file.name.replace(/\.[^.]+$/, "") || "Imported document";
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  try {
    if (ext === "docx") {
      toast("Reading the Word file…");
      const mammoth = await loadScript(MAMMOTH_SRC, "mammoth", "the Word reader");
      const res = await mammoth.convertToHtml(
        { arrayBuffer: await file.arrayBuffer() },
        { styleMap: ["p[style-name='Title'] => h1:fresh", "p[style-name='Subtitle'] => h2:fresh", "p[style-name='Quote'] => blockquote:fresh", "p[style-name='Code'] => pre:fresh"] },
      );
      if (!createDoc(name, sanitizeHtml(res.value))) return;
      const lost = (res.messages || []).filter((m) => m.type === "warning").length;
      toast(lost ? `Opened ${file.name}. Some Word formatting has no match here and was left out.` : `Opened ${file.name}`);
    } else if (ext === "md" || ext === "markdown") {
      const marked = await loadScript(MARKED_SRC, "marked", "the Markdown reader");
      const html = marked.parse(await file.text(), { gfm: true, breaks: false });
      if (createDoc(name, sanitizeHtml(html))) toast(`Opened ${file.name}`);
    } else if (ext === "html" || ext === "htm") {
      const raw = await file.text();
      const t = /<title[^>]*>([^<]*)<\/title>/i.exec(raw);
      const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(raw);
      const box = document.createElement("div");
      box.innerHTML = sanitizeHtml(tidyOfficeHtml(body ? body[1] : raw));
      stripDefaultStyles(box);
      if (createDoc(unescapeHtml((t && t[1].trim()) || name), box.innerHTML)) toast(`Opened ${file.name}`);
    } else if (ext === "json") {
      importBackup(JSON.parse(await file.text()));
    } else {
      if (createDoc(name, textToHtml(await file.text()))) toast(`Opened ${file.name}`);
    }
  } catch (e) {
    toast(`Could not open ${file.name}: ${e.message}`);
  }
}

function importBackup(data) {
  const list = Array.isArray(data?.documents) ? data.documents : data?.html ? [data] : null;
  if (!list) throw new Error("this JSON file is not a word processor backup");
  let n = 0;
  let last = null;
  let full = false;
  for (const d of list) {
    if (typeof d.html !== "string") continue;
    const rec = newDocRecord(String(d.title || "Restored document").slice(0, 120), sanitizeHtml(d.html), d.page);
    if (d.created) rec.created = Number(d.created) || rec.created;
    try {
      storeDoc(rec);
      n++;
      last = rec;
    } catch {
      full = true;
      break;
    }
  }
  if (last) openDoc(last.id);
  toast(full ? `Restored ${n} of ${list.length} documents. The rest did not fit in this browser's storage.` : `Restored ${n} document${n === 1 ? "" : "s"}`);
}

function exportName(ext) {
  return `${fileSafe(titleInput.value)}.${ext}`;
}

async function exportAs(kind) {
  saveNow();
  const root = cleanHtml();
  const title = titleInput.value.trim() || "Untitled document";
  try {
    if (kind === "docx") {
      toast("Making the Word file…");
      const blob = await htmlToDocx(root, {
        title,
        pageSize: doc?.page?.size || "a4",
        margin: (MARGIN[doc?.page?.margin] || MARGIN.normal).twips,
      });
      downloadBlob(blob, exportName("docx"));
      toast(`Saved ${exportName("docx")}`);
    } else if (kind === "md") {
      downloadBlob(new Blob([htmlToMarkdown(root)], { type: "text/markdown;charset=utf-8" }), exportName("md"));
      toast(`Saved ${exportName("md")}`);
    } else if (kind === "txt") {
      downloadBlob(new Blob([htmlToText(root)], { type: "text/plain;charset=utf-8" }), exportName("txt"));
      toast(`Saved ${exportName("txt")}`);
    } else if (kind === "html") {
      const size = doc?.page?.size === "letter" ? "letter" : "A4";
      const m = (MARGIN[doc?.page?.margin] || MARGIN.normal).css;
      const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  @page { size: ${size}; margin: ${m}; }
  body { max-width: 46rem; margin: 2rem auto; padding: 0 1rem; font: 11pt/1.5 Arial, Helvetica, sans-serif; color: #1f1f1f; }
  h1 { font-size: 20pt; } h2 { font-size: 16pt; } h3 { font-size: 14pt; } h4 { font-size: 12pt; }
  table { width: 100%; border-collapse: collapse; } td, th { border: 1px solid #9aa0a6; padding: 0.35em 0.5em; vertical-align: top; }
  th { background: #f1f3f4; text-align: left; }
  blockquote { margin: 0.6em 0; padding-left: 1em; border-left: 3px solid #c4c7c5; font-style: italic; }
  pre { padding: 0.75em 1em; background: #f1f3f4; white-space: pre-wrap; font: 10pt/1.45 "Courier New", monospace; }
  img { max-width: 100%; height: auto; }
  .wp-pagebreak { break-after: page; page-break-after: always; }
</style>
</head>
<body>
${root.innerHTML}
</body>
</html>
`;
      downloadBlob(new Blob([html], { type: "text/html;charset=utf-8" }), exportName("html"));
      toast(`Saved ${exportName("html")}`);
    } else if (kind === "backup") {
      if (dirty) saveNow();
      const documents = index.map((e) => loadDoc(e.id)).filter(Boolean).map(({ title: t, html, page, created, updated }) => ({ title: t, html, page, created, updated }));
      const data = { app: "sbs-word-processor", version: 1, exported: new Date().toISOString(), documents };
      downloadBlob(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }), `word-processor-backup-${new Date().toISOString().slice(0, 10)}.json`);
      toast(`Backed up ${documents.length} document${documents.length === 1 ? "" : "s"}`);
      return;
    }
  } catch (e) {
    toast(`Could not save the file: ${e.message}`);
  }
}

/* ---------- Command dispatcher ---------- */
function run(cmd) {
  switch (cmd) {
    case "new":
      return createDoc();
    case "open":
      return $("wp-file").click();
    case "duplicate":
      if (!doc) return;
      saveNow();
      return createDoc(`Copy of ${doc.title}`, doc.html, { ...doc.page }) ? toast("Made a copy") : undefined;
    case "delete":
      return doc && deleteDoc(doc.id);
    case "dl-docx":
      return exportAs("docx");
    case "dl-md":
      return exportAs("md");
    case "dl-html":
      return exportAs("html");
    case "dl-txt":
      return exportAs("txt");
    case "backup":
      return exportAs("backup");
    case "print":
      saveNow();
      setPrintPage();
      return window.print();
    case "page-setup":
      $("wp-page-size").value = doc?.page?.size || "a4";
      $("wp-page-margin").value = doc?.page?.margin || "normal";
      return pageDialog.showModal();
    case "undo":
      return undo();
    case "redo":
      return redo();
    case "selectAll":
      restoreRange();
      return document.execCommand("selectAll");
    case "find":
      return openFind(true);
    case "image":
      return $("wp-image-file").click();
    case "table":
      return tableDialog.showModal();
    case "link":
      return openLinkDialog();
    case "unlink": {
      restoreRange();
      const a = closestIn(anchorElement(), "a");
      if (a) {
        const r = document.createRange();
        r.selectNodeContents(a);
        const s = getSelection();
        s.removeAllRanges();
        s.addRange(r);
        savedRange = r;
      }
      return exec("unlink");
    }
    case "hr":
      return exec("insertHorizontalRule");
    case "pagebreak":
      return exec("insertHTML", '<div class="wp-pagebreak"></div><p><br></p>');
    case "date":
      return exec("insertText", new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }));
    case "code":
      return exec("formatBlock", "<pre>");
    case "size-up":
      return setFontSize((parseFloat(sizeInput.value) || 11) + 1);
    case "size-down":
      return setFontSize((parseFloat(sizeInput.value) || 11) - 1);
    case "indent":
      return indentBlocks(1);
    case "outdent":
      return indentBlocks(-1);
    case "toggle-guides":
      prefs.guides = !prefs.guides;
      savePrefs();
      return applyView();
    case "toggle-paper":
      prefs.white = !prefs.white;
      savePrefs();
      return applyView();
    case "toggle-spell":
      prefs.spell = !prefs.spell;
      savePrefs();
      return applyView();
    case "focus":
      return toggleFullscreen();
    case "bold":
    case "italic":
    case "underline":
    case "strikeThrough":
    case "superscript":
    case "subscript":
    case "justifyLeft":
    case "justifyCenter":
    case "justifyRight":
    case "justifyFull":
    case "insertOrderedList":
    case "insertUnorderedList":
      return exec(cmd);
    case "removeFormat":
      exec("removeFormat");
      // removeFormat leaves font sizes and highlights in spans: clear them too.
      restoreRange();
      {
        const s = getSelection();
        if (s.rangeCount && !s.isCollapsed) {
          const r = s.getRangeAt(0);
          editor.querySelectorAll("span[style]").forEach((n) => {
            if (r.intersectsNode(n)) n.replaceWith(...n.childNodes);
          });
          changed();
        }
      }
      return;
    default:
      if (cmd.startsWith("lh-")) return lineSpacing(cmd.slice(3));
      if (cmd.startsWith("img-")) return imageCommand(cmd);
      if (/^(row|col)-|^header-toggle$|^table-delete$/.test(cmd)) return tableCommand(cmd);
  }
}

/* ---------- Menus ---------- */
const menuButtons = [...document.querySelectorAll(".wp-menu-btn")];
function closeMenus(except) {
  for (const b of menuButtons) {
    if (b === except) continue;
    b.setAttribute("aria-expanded", "false");
    $(b.getAttribute("aria-controls")).hidden = true;
  }
}
for (const b of menuButtons) {
  const list = $(b.getAttribute("aria-controls"));
  b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", () => {
    const open = b.getAttribute("aria-expanded") === "true";
    closeMenus(b);
    b.setAttribute("aria-expanded", String(!open));
    list.hidden = open;
    if (!open) list.querySelector("button")?.focus();
  });
  b.addEventListener("mouseenter", () => {
    if (menuButtons.some((x) => x !== b && x.getAttribute("aria-expanded") === "true")) b.click();
  });
  list.addEventListener("keydown", (e) => {
    const items = [...list.querySelectorAll("button")];
    const i = items.indexOf(document.activeElement);
    if (e.key === "ArrowDown") items[(i + 1) % items.length]?.focus();
    else if (e.key === "ArrowUp") items[(i - 1 + items.length) % items.length]?.focus();
    else if (e.key === "Escape") {
      closeMenus();
      b.focus();
    } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      const j = menuButtons.indexOf(b) + (e.key === "ArrowRight" ? 1 : -1);
      menuButtons[(j + menuButtons.length) % menuButtons.length].click();
    } else return;
    e.preventDefault();
  });
}
document.addEventListener("click", (e) => {
  if (!e.target.closest(".wp-menu")) closeMenus();
});

// Every button with data-cmd (menus, toolbar, context bars). mousedown is
// cancelled so the text selection stays where it was.
document.querySelectorAll("[data-cmd]").forEach((b) => {
  b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", () => {
    closeMenus();
    run(b.dataset.cmd);
  });
});

/* ---------- Toolbar controls ---------- */
blockSel.addEventListener("change", () => setBlock(blockSel.value));
fontSel.addEventListener("change", () => {
  if (fontSel.value) execStyled("fontName", fontSel.value);
  else {
    // Default font: take explicit families off the selection.
    restoreRange();
    commit();
    const s = getSelection();
    if (s.rangeCount) {
      const r = s.getRangeAt(0);
      editor.querySelectorAll("[style*='font-family']").forEach((n) => {
        if (r.intersectsNode(n)) n.style.removeProperty("font-family");
      });
    }
    changed();
  }
});
sizeInput.addEventListener("change", () => setFontSize(parseFloat(sizeInput.value) || 11));
sizeInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    setFontSize(parseFloat(sizeInput.value) || 11);
  }
});
foreInput.addEventListener("input", () => execStyled("foreColor", foreInput.value));
backInput.addEventListener("input", () => execStyled("hiliteColor", backInput.value));
zoomSel.addEventListener("change", () => {
  prefs.zoom = zoomSel.value === "fit" ? "fit" : parseFloat(zoomSel.value) || 1;
  savePrefs();
  applyView();
  refreshAll();
});

/* Documents list: a column on wide screens, a drawer on narrow ones. */
const sideToggle = $("wp-side-toggle");
function setDrawer(open) {
  app.classList.toggle("is-side-open", open);
  sideToggle.setAttribute("aria-expanded", String(open));
  if (open) $("wp-doc-search").focus({ preventScroll: true });
}
sideToggle.addEventListener("click", () => {
  if (narrowScreen.matches) return setDrawer(!app.classList.contains("is-side-open"));
  prefs.side = !prefs.side;
  savePrefs();
  applyView();
  applyZoom();
});
$("wp-scrim").addEventListener("click", () => setDrawer(false));
$("wp-side").addEventListener("keydown", (e) => {
  if (e.key === "Escape" && app.classList.contains("is-side-open")) {
    setDrawer(false);
    sideToggle.focus();
  }
});
$("wp-new").addEventListener("click", () => {
  if (narrowScreen.matches) setDrawer(false);
});
$("wp-doc-list").addEventListener("click", (e) => {
  if (narrowScreen.matches && e.target.closest(".wp-doc-open")) setDrawer(false);
});
narrowScreen.addEventListener("change", () => {
  setDrawer(false);
  applyView();
});
new ResizeObserver(() => {
  if (prefs.zoom === "fit") applyZoom();
}).observe($("wp-canvas"));

/* True full screen: the whole page, so dialogs and messages still show. */
const fsBtn = $("wp-fs-btn");
function toggleFullscreen() {
  if (document.fullscreenElement) return document.exitFullscreen();
  const root = document.documentElement;
  if (!root.requestFullscreen) return toast("Full screen is not available in this browser.");
  return root.requestFullscreen().catch(() => toast("Full screen is not available here."));
}
document.addEventListener("fullscreenchange", () => {
  const on = !!document.fullscreenElement;
  fsBtn.setAttribute("aria-pressed", String(on));
  fsBtn.title = on ? "Leave full screen (Esc)" : "Full screen (Ctrl+Shift+F)";
});

titleInput.addEventListener("input", () => {
  scheduleSave();
  document.title = `${titleInput.value || "Untitled document"} - Word processor - SBS Tools`;
});
titleInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    placeCaretAtStart();
  }
});
docSearch.addEventListener("input", renderList);

$("wp-file").addEventListener("change", (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (f) importFile(f);
});
$("wp-image-file").addEventListener("change", (e) => {
  const files = [...e.target.files];
  e.target.value = "";
  insertImages(files);
});

/* Find bar */
findQ.addEventListener("input", () => {
  computeMatches();
  showMatch(0);
});
findCase.addEventListener("change", () => {
  computeMatches();
  showMatch(0);
});
findQ.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    showMatch(matchPos + (e.shiftKey ? -1 : 1));
  } else if (e.key === "Escape") closeFind();
});
findR.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    replaceOne();
  } else if (e.key === "Escape") closeFind();
});
$("wp-find-next").addEventListener("click", () => showMatch(matchPos + 1));
$("wp-find-prev").addEventListener("click", () => showMatch(matchPos - 1));
$("wp-find-one").addEventListener("click", replaceOne);
$("wp-find-all").addEventListener("click", replaceAll);
$("wp-find-close").addEventListener("click", closeFind);

/* ---------- Lists and headings while typing ---------- */
let formatting = false;
const MARKERS = [
  [/^[-*]$/, () => ["insertUnorderedList"]],
  [/^1[.)]$/, () => ["insertOrderedList"]],
  [/^#{1,4}$/, (m) => ["formatBlock", `<h${m.length}>`]],
  [/^>$/, () => ["formatBlock", "<blockquote>"]],
];

/** "- ", "1. ", "# " or "> " at the start of a paragraph becomes the real thing. Undo gives the characters back. */
function formatAsTyped(e) {
  if (e.inputType !== "insertText" || !/^[ \u00a0]$/.test(e.data || "")) return false;
  const s = getSelection();
  const block = closestIn(anchorElement(), BLOCK_SELECTOR);
  if (!s.isCollapsed || !block || !/^(P|DIV)$/.test(block.tagName) || closestIn(block, "li,blockquote,pre")) return false;
  const r = document.createRange();
  r.setStart(block, 0);
  r.setEnd(s.anchorNode, s.anchorOffset);
  const typed = r.toString().replace(/[ \u00a0]$/, "");
  const hit = MARKERS.find(([re]) => re.test(typed));
  if (!hit) return false;
  commit(); // the characters as typed: one undo step back
  s.removeAllRanges();
  s.addRange(r);
  document.execCommand("delete");
  const [cmd, value] = hit[1](typed);
  document.execCommand(cmd, false, value ?? null);
  fixupEditor();
  changed();
  return true;
}

/* ---------- Editor events ---------- */
editor.addEventListener("input", (e) => {
  if (formatting) return; // our own delete and list commands fire this event too
  formatting = true;
  try {
    if (formatAsTyped(e)) return;
  } finally {
    formatting = false;
  }
  normalizeFonts();
  if (!editor.firstElementChild && !editor.textContent) editor.innerHTML = "<p><br></p>";
  clearTimeout(typingTimer);
  typingTimer = setTimeout(commit, 500);
  scheduleSave();
  refreshAll();
});

editor.addEventListener("beforeinput", (e) => {
  if (e.inputType === "historyUndo") {
    e.preventDefault();
    undo();
  } else if (e.inputType === "historyRedo") {
    e.preventDefault();
    redo();
  }
});

const isBlack = (hex) => {
  const c = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return Math.max(...c) < 0x40 && Math.max(...c) - Math.min(...c) < 0x10;
};

/** Pasted text keeps headings, lists, tables and simple formatting, not page styles. */
function stripDefaultStyles(box) {
  const cs = getComputedStyle(editor);
  const ink = toHex(cs.color);
  const fam = cs.fontFamily.split(",")[0].replace(/["']/g, "").trim().toLowerCase();
  box.querySelectorAll("[style]").forEach((n) => {
    // Black is the default text colour elsewhere; kept, it would vanish on a dark page.
    const hex = toHex(n.style.color);
    if (hex && (hex === ink || isBlack(hex)) && !n.style.backgroundColor) n.style.removeProperty("color");
    const f = n.style.fontFamily.split(",")[0].replace(/["']/g, "").trim().toLowerCase();
    if (f && f === fam) n.style.removeProperty("font-family");
    if (/^(rgba\(0, 0, 0, 0\)|transparent)$/.test(n.style.backgroundColor)) n.style.removeProperty("background-color");
    if (!n.getAttribute("style").trim()) n.removeAttribute("style");
  });
  box.querySelectorAll("span:not([style]):not([class])").forEach((s) => s.replaceWith(...s.childNodes));
}

editor.addEventListener("paste", (e) => {
  const dt = e.clipboardData;
  if (!dt) return;
  const images = [...dt.files].filter((f) => f.type.startsWith("image/"));
  const html = dt.getData("text/html");
  if (images.length && !html) {
    e.preventDefault();
    insertImages(images);
    return;
  }
  if (html) {
    e.preventDefault();
    const box = document.createElement("div");
    box.innerHTML = sanitizeHtml(tidyOfficeHtml(html));
    stripDefaultStyles(box);
    exec("insertHTML", box.innerHTML);
    return;
  }
  const text = dt.getData("text/plain");
  if (text) {
    e.preventDefault();
    if (/\n/.test(text)) exec("insertHTML", textToHtml(text));
    else exec("insertText", text);
  }
});

editor.addEventListener("drop", (e) => {
  const files = [...(e.dataTransfer?.files || [])];
  if (!files.length) return;
  e.preventDefault();
  const imgs = files.filter((f) => f.type.startsWith("image/"));
  const docs = files.filter((f) => /\.(docx|md|markdown|html?|txt|json)$/i.test(f.name));
  if (imgs.length) {
    if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(e.clientX, e.clientY);
      if (r && inEditor(r.startContainer)) savedRange = r;
    }
    insertImages(imgs);
  }
  docs.forEach(importFile);
});

editor.addEventListener("click", (e) => {
  const img = e.target.closest("img");
  selectImage(img && editor.contains(img) ? img : null);
  const a = e.target.closest("a[href]");
  if (a && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    const href = safeUrl(a.getAttribute("href"));
    if (href) window.open(href, "_blank", "noopener");
  }
});

editor.addEventListener("keydown", (e) => {
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  if (mod && !e.altKey && key === "z") {
    e.preventDefault();
    return e.shiftKey ? redo() : undo();
  }
  if (mod && !e.altKey && key === "y") {
    e.preventDefault();
    return redo();
  }
  if (mod && !e.shiftKey && !e.altKey) {
    const map = { k: "link", "\\": "removeFormat", ".": "superscript", ",": "subscript", b: "bold", i: "italic", u: "underline" };
    if (map[key]) {
      e.preventDefault();
      return run(map[key]);
    }
    if (key === "enter") {
      e.preventDefault();
      return run("pagebreak");
    }
  }
  if (mod && e.altKey && /^Digit[0-6]$/.test(e.code)) {
    e.preventDefault();
    const n = e.code.slice(5);
    return setBlock(n === "0" ? "p" : `h${n}`);
  }
  if (mod && e.shiftKey && !e.altKey) {
    const map = { Digit7: "insertOrderedList", Digit8: "insertUnorderedList", KeyL: "justifyLeft", KeyE: "justifyCenter", KeyR: "justifyRight", KeyJ: "justifyFull" };
    if (map[e.code]) {
      e.preventDefault();
      return run(map[e.code]);
    }
  }
  if (e.altKey && e.shiftKey && e.code === "Digit5") {
    e.preventDefault();
    return run("strikeThrough");
  }
  if (e.key === "Tab" && !mod && !e.altKey) {
    const a = anchorElement();
    const cell = a && closestIn(a, "td,th");
    e.preventDefault();
    if (cell) return tabInTable(cell, e.shiftKey);
    if (a && closestIn(a, "li")) return exec(e.shiftKey ? "outdent" : "indent");
    if (!e.shiftKey) return exec("insertText", "    ");
    return;
  }
  if ((e.key === "Backspace" || e.key === "Delete") && selectedImg && editor.contains(selectedImg)) {
    e.preventDefault();
    return imageCommand("img-delete");
  }
});

/* Page-wide shortcuts. */
document.addEventListener("keydown", (e) => {
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  if (mod && key === "s") {
    e.preventDefault();
    if (saveNow()) toast("Saved in this browser");
  } else if (mod && e.shiftKey && !e.altKey && e.code === "KeyF") {
    e.preventDefault();
    toggleFullscreen();
  } else if (mod && (key === "f" || key === "h") && !e.altKey) {
    e.preventDefault();
    openFind(key === "h");
  } else if (mod && key === "p") {
    setPrintPage();
  } else if (e.altKey && key === "n" && !mod) {
    e.preventDefault();
    run("new");
  } else if (e.key === "Escape" && !findBar.hidden && findBar.contains(document.activeElement)) {
    closeFind();
  }
});

/* Other tabs of this page share the same storage. */
window.addEventListener("storage", (e) => {
  if (e.key === INDEX_KEY) {
    index = readJSON(INDEX_KEY, []);
    renderList();
    if (doc && !index.some((x) => x.id === doc.id)) {
      toast("This document was deleted in another tab.");
    }
  } else if (doc && e.key === DOC_PREFIX + doc.id && !dirty && e.newValue) {
    const d = JSON.parse(e.newValue);
    if (d.html !== editor.innerHTML) {
      doc = Object.assign(d, { page: Object.assign({ size: "a4", margin: "normal" }, d.page || {}) });
      titleInput.value = d.title;
      setEditorHtml(d.html);
      applyPage();
      resetHistory();
      refreshAll();
      toast("Updated with changes from another tab");
    }
  }
});

window.addEventListener("beforeunload", (e) => {
  if (dirty && !saveNow()) {
    e.preventDefault();
    e.returnValue = "";
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden" && dirty) saveNow();
});

/* ---------- Start ---------- */
document.execCommand("defaultParagraphSeparator", false, "p");
document.execCommand("styleWithCSS", false, false);
applyView();

let started = false;
if (prefs.current && index.some((d) => d.id === prefs.current)) started = openDoc(prefs.current);
if (!started && index.length) started = openDoc([...index].sort((a, b) => b.updated - a.updated)[0].id);
if (!started) {
  // First visit: one welcome document.
  const d = newDocRecord("Welcome", WELCOME.trim());
  try {
    storeDoc(d);
    openDoc(d.id);
  } catch {
    doc = d;
    titleInput.value = d.title;
    setEditorHtml(d.html);
    resetHistory();
    saveState.textContent = "This browser is not letting the page save. Download your work before you leave.";
    saveState.classList.add("is-bad");
  }
}
renderStorageNote();
refreshAll();
if (window.lucide && typeof window.lucide.createIcons === "function") window.lucide.createIcons();
