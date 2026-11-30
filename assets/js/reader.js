/**
 * reader.js: the e-reader on pages/reader.html.
 *
 * Books are listed in BOOKS below (chapters are Markdown files under
 * /books/all_books/). Any Markdown file can also be opened from disk or
 * dropped onto the page. Everything is client-side: reading position,
 * bookmarks and text settings are kept in localStorage.
 *
 * Window API kept from the earlier version: window.eReader.navigateChapter(n).
 */

/* ---------- Library ---------- */

const BOOKS_PATH = "../books/all_books";
const BOOKS = [
  {
    id: "Book_1_The_Journey_of_Adi",
    title: "The Journey of Adi",
    author: "Shuvam Banerji Seal",
    description: "A tale of dimensional walking and quantum consciousness",
    chapters: [
      {
        title: "The Beginning",
        number: 1,
        path: `${BOOKS_PATH}/Book_1_The_Journey_of_Adi/Chapter_01_The_Beginning/content.md`,
      },
    ],
  },
];

const SAMPLE_MD = `# Sample chapter

This sample shows what the reader does with a Markdown document.

## Typography

Text is set for reading: a line length of about 68 characters and generous spacing. Change the size, typeface, spacing, width and colours under Text. Use **bold**, *italic* and \`inline code\` as usual.

> "The best way to predict the future is to invent it." Alan Kay

## Mathematics

KaTeX renders equations inline, as in $E = mc^2$, and in display form:

$$
\\hat{H}\\psi = E\\psi
$$

## Code

\`\`\`python
def hello_world():
    print("Hello from the reader")
\`\`\`

## Tables

| Orbital | n | l |
| --- | --- | --- |
| 1s | 1 | 0 |
| 2p | 2 | 1 |
| 3d | 3 | 2 |

## Finding your way

Use Contents to jump between headings, Find to search this chapter, and Bookmark to keep a place. Press ] and [ to change chapter.
`;

const SAMPLE_BOOK = {
  id: "sample",
  title: "Sample book",
  author: "",
  chapters: [{ title: "Sample chapter", number: 1, markdown: SAMPLE_MD }],
};

/* ---------- Small helpers ---------- */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const WORDS_PER_MIN = 220;

const store = {
  read(key, fallback) {
    try {
      const v = JSON.parse(localStorage.getItem(key));
      return v ?? fallback;
    } catch (_) {
      return fallback;
    }
  },
  write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (_) {
      /* storage blocked or full: nothing to persist to */
    }
  },
};

function icons() {
  if (window.lucide) window.lucide.createIcons();
}

/* ---------- Markdown: protect maths, parse, sanitise ---------- */

// marked would read _ and * inside TeX as emphasis, so TeX is swapped for
// placeholders before parsing and put back (as plain text) afterwards.
function protectMath(md) {
  const code = [];
  const math = [];
  let t = md.replace(/(^|\n)(```|~~~)[^\n]*\n[\s\S]*?\n\2[^\n]*(?=\n|$)|`[^`\n]+`/g, (m) => {
    code.push(m);
    return `\uE000C${code.length - 1}\uE001`;
  });
  t = t.replace(/\$\$[\s\S]+?\$\$|(?<![\\$])\$(?=\S)[^$\n]+?(?<=\S)\$(?!\d)/g, (m) => {
    math.push(m);
    return `\uE000M${math.length - 1}\uE001`;
  });
  t = t.replace(/\uE000C(\d+)\uE001/g, (_, i) => code[i]);
  return { text: t, restore: (html) => html.replace(/\uE000M(\d+)\uE001/g, (_, i) => esc(math[i])) };
}

const BAD_TAGS = "script,style,iframe,object,embed,link,meta,base,form,input,button,textarea,select,frame,frameset,applet";
function sanitize(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll(BAD_TAGS).forEach((n) => n.remove());
  doc.body.querySelectorAll("*").forEach((el) => {
    for (const a of Array.from(el.attributes)) {
      const name = a.name.toLowerCase();
      const value = a.value.replace(/[\u0000- ]/g, "").toLowerCase();
      if (name.startsWith("on") || name === "srcdoc" || name === "formaction") el.removeAttribute(a.name);
      else if (["href", "src", "xlink:href", "action"].includes(name) && /^(javascript|vbscript|data:(?!image\/))/.test(value))
        el.removeAttribute(a.name);
    }
    if (el.tagName === "A" && /^https?:/i.test(el.getAttribute("href") || "")) {
      el.setAttribute("target", "_blank");
      el.setAttribute("rel", "noopener noreferrer");
    }
  });
  return doc.body.innerHTML;
}

function renderMarkdown(md) {
  if (!window.marked) {
    return `<pre>${esc(md)}</pre>`;
  }
  const { text, restore } = protectMath(md);
  return sanitize(restore(window.marked.parse(text, { gfm: true })));
}

// Drop a leading "# Title" (and "## Chapter N") that repeats the chapter header.
function stripLeadingTitle(md, chapter) {
  const lines = md.replace(/^﻿/, "").split("\n");
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  const h1 = /^#\s+(.+?)\s*#*\s*$/.exec(lines[i] || "");
  if (!h1) return md;
  const norm = (x) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (norm(h1[1]) !== norm(chapter.title) && norm(h1[1]) !== `chapter ${chapter.number}`) return md;
  i++;
  while (i < lines.length && !lines[i].trim()) i++;
  const h2 = /^##\s+(.+?)\s*#*\s*$/.exec(lines[i] || "");
  if (h2 && norm(h2[1]) === `chapter ${chapter.number}`) i++;
  return lines.slice(i).join("\n");
}

const slug = (s) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "section";

/* ---------- Settings ---------- */

const SETTINGS_KEY = "reader_settings";
const DEFAULTS = { size: 18, font: "sans", leading: "normal", measure: "medium" };
const LEADING = { tight: 1.5, normal: 1.65, loose: 1.85 };
const MEASURE = { narrow: "52ch", medium: "68ch", wide: "84ch" };
const FONT = { sans: "var(--font-body)", serif: "var(--font-display)" };

const settings = { ...DEFAULTS, ...store.read(SETTINGS_KEY, {}) };
settings.size = clamp(Number(settings.size) || DEFAULTS.size, 14, 30);
if (!LEADING[settings.leading]) settings.leading = DEFAULTS.leading;
if (!MEASURE[settings.measure]) settings.measure = DEFAULTS.measure;
if (!FONT[settings.font]) settings.font = DEFAULTS.font;

function applySettings(persist = true) {
  const el = $("#reader-content");
  el.style.setProperty("--font-size", `${settings.size}px`);
  el.style.setProperty("--leading", LEADING[settings.leading]);
  el.style.setProperty("--measure", MEASURE[settings.measure]);
  el.style.setProperty("--reading-font", FONT[settings.font]);
  $("#font-size-display").textContent = `${settings.size}px`;
  $$("[data-setting]").forEach((b) => b.setAttribute("aria-pressed", String(settings[b.dataset.setting] === b.dataset.value)));
  if (persist) store.write(SETTINGS_KEY, settings);
  // Heights change with text settings; keep the bar and the place honest.
  requestAnimationFrame(updateProgress);
}

function changeFontSize(delta) {
  settings.size = clamp(settings.size + delta, 14, 30);
  applySettings();
}

/* ---------- Saved reading state ---------- */

const STATE_KEY = "reader_state_v1";
const saved = store.read(STATE_KEY, {});
saved.progress = saved.progress && typeof saved.progress === "object" ? saved.progress : {};
saved.bookmarks = Array.isArray(saved.bookmarks) ? saved.bookmarks : [];
const persist = () => store.write(STATE_KEY, saved);

/* ---------- Reader state ---------- */

const R = {
  books: [...BOOKS, SAMPLE_BOOK],
  book: null,
  index: 0,
  words: 0,
  token: 0,
  userMoved: false,
  firstLoad: true,
  notice: 0, // time until which a message stays in the status line
};

const els = {};
const progressKey = () => `${R.book.id}#${R.index}`;

function setStatus(text) {
  els.status.textContent = text || "";
}

// A message ("Bookmark added.", "Opened notes.md ...") that the reading-progress
// text, which is rewritten on every scroll and layout change, must not wipe at once.
function setNotice(text, ms = 4000) {
  R.notice = Date.now() + ms;
  setStatus(text);
  setTimeout(() => {
    if (Date.now() < R.notice) return;
    if (R.book) updateProgress();
    else setStatus("");
  }, ms + 50);
}

/* ---------- Start screen ---------- */

function showStart() {
  R.book = null;
  clearFind();
  els.layout.dataset.doc = "none";
  els.sideToggle.disabled = true;
  els.bookmarkBtn.disabled = true;
  els.chapterSelect.innerHTML = '<option value="">Select a chapter</option>';
  els.chapterSelect.disabled = true;
  els.bookSelect.value = "";
  setStatus("");
  els.fill.style.width = "0";

  const last = saved.last && R.books.find((b) => b.id === saved.last.book);
  const resume =
    last && last.chapters[saved.last.chapter]
      ? `<li><button type="button" data-book="${esc(last.id)}" data-chapter="${saved.last.chapter}">
           <span class="start-title">Continue reading</span>
           <small>${esc(last.title)}, chapter ${last.chapters[saved.last.chapter].number}: ${esc(last.chapters[saved.last.chapter].title)}</small>
         </button></li>`
      : "";
  const list = R.books
    .map(
      (b) => `<li><button type="button" data-book="${esc(b.id)}" data-chapter="0">
        <span class="start-title">${esc(b.title)}</span>
        <small>${b.author ? esc(b.author) + ". " : ""}${esc(b.description || "")}${b.description ? ". " : ""}${b.chapters.length} ${b.chapters.length === 1 ? "chapter" : "chapters"}</small>
      </button></li>`,
    )
    .join("");
  els.content.innerHTML = `<div class="start">
    <h2>Choose something to read</h2>
    <p>Pick a book below or above, or open a Markdown file from your computer, or drop one here. Maths and code are rendered. The reader remembers where you stopped, and keeps your bookmarks and text settings in this browser.</p>
    <ul class="start-list">${resume}${list}</ul>
    <p class="start-hint">Keys: [ and ] change chapter, f finds, b bookmarks, c shows or hides contents, + and - change the text size.</p>
  </div>`;
  renderBookmarks();
  syncUrl();
}

/* ---------- Books and chapters ---------- */

function populateBooks() {
  const sel = els.bookSelect;
  for (const b of R.books) {
    if (sel.querySelector(`option[value="${CSS.escape(b.id)}"]`)) continue;
    const o = document.createElement("option");
    o.value = b.id;
    o.textContent = b.author ? `${b.title} by ${b.author}` : b.title;
    sel.appendChild(o);
  }
}

function populateChapters() {
  const sel = els.chapterSelect;
  sel.innerHTML = R.book.chapters
    .map((c, i) => `<option value="${i}">Chapter ${c.number}: ${esc(c.title)}</option>`)
    .join("");
  sel.disabled = false;
  sel.value = String(R.index);
}

async function getMarkdown(chapter) {
  if (chapter.markdown != null) return chapter.markdown;
  const res = await fetch(chapter.path);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function openBook(bookId, chapterIndex = 0, opts = {}) {
  const book = R.books.find((b) => b.id === bookId);
  if (!book) {
    showStart();
    return;
  }
  R.book = book;
  els.bookSelect.value = book.id;
  await openChapter(chapterIndex, opts);
}

async function openChapter(index, { ratio = null } = {}) {
  const book = R.book;
  if (!book || index < 0 || index >= book.chapters.length) return;
  const token = ++R.token;
  R.index = index;
  const chapter = book.chapters[index];
  populateChapters();
  clearFind();
  els.layout.dataset.doc = "open";
  els.sideToggle.disabled = false;
  els.bookmarkBtn.disabled = false;
  els.content.innerHTML = '<div class="reader-status-msg">Loading chapter&hellip;</div>';
  els.content.setAttribute("aria-busy", "true");

  let markdown;
  try {
    markdown = await getMarkdown(chapter);
  } catch (err) {
    if (token !== R.token) return;
    els.content.removeAttribute("aria-busy");
    els.content.innerHTML = `<div class="reader-status-msg reader-status-error">
      <p>Could not load this chapter (${esc(err.message)}).</p>
      <button type="button" class="btn" data-retry>Try again</button>
    </div>`;
    return;
  }
  if (token !== R.token) return; // another chapter was chosen meanwhile

  const body = renderMarkdown(stripLeadingTitle(markdown, chapter));
  const words = (markdown.match(/\S+/g) || []).length;
  R.words = words;
  const minutes = Math.max(1, Math.round(words / WORDS_PER_MIN));
  const last = index === book.chapters.length - 1;
  els.content.innerHTML = `<div class="chapter-content">
      <div class="chapter-header">
        <p class="chapter-book">${esc(book.title)}${book.author ? ` by ${esc(book.author)}` : ""}</p>
        <h1 class="chapter-title-main">Chapter ${chapter.number}</h1>
        <h2 class="chapter-subtitle">${esc(chapter.title)}</h2>
        <p class="chapter-meta">${words.toLocaleString()} words, about ${minutes} min</p>
      </div>
      <div class="chapter-body" id="chapter-body">${body}</div>
      <div class="pagination">
        <button class="pagination-btn" type="button" data-nav="-1" ${index === 0 ? "disabled" : ""}>
          <i data-lucide="chevron-left" aria-hidden="true"></i> Previous
        </button>
        <button class="pagination-btn" type="button" data-nav="1" ${last ? "disabled" : ""}>
          Next <i data-lucide="chevron-right" aria-hidden="true"></i>
        </button>
      </div>
    </div>`;
  els.content.removeAttribute("aria-busy");

  if (window.renderMathInElement) {
    window.renderMathInElement(els.content, {
      delimiters: [
        { left: "$$", right: "$$", display: true },
        { left: "$", right: "$", display: false },
      ],
      throwOnError: false,
    });
  }
  buildToc();
  renderBookmarks();
  icons();
  applySettings(false);

  // Where to start: an explicit ratio (bookmark), else the saved place, else the top.
  const savedPos = saved.progress[progressKey()];
  const target = ratio != null ? ratio : savedPos && !savedPos.done ? savedPos.r : 0;
  R.userMoved = false;
  if (target > 0.005 || !R.firstLoad) placeAt(target, ratio == null && target > 0.005);
  R.firstLoad = false;
  // Fonts and maths can change heights after first paint; correct once if the reader has not moved.
  const settle = () => {
    if (token === R.token && !R.userMoved) placeAt(target, false);
  };
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(settle);
  setTimeout(settle, 500);

  saved.last = { book: book.id, chapter: index };
  persist();
  syncUrl();
  updateProgress();
}

function navigateChapter(direction) {
  if (!R.book) return;
  const next = R.index + direction;
  if (next >= 0 && next < R.book.chapters.length) openChapter(next, { ratio: 0 });
}

function syncUrl() {
  const url = new URL(location.href);
  if (R.book && R.book.id !== "sample" && !R.book.local) {
    url.searchParams.set("book", R.book.id);
    url.searchParams.set("chapter", String(R.index + 1));
  } else {
    url.searchParams.delete("book");
    url.searchParams.delete("chapter");
  }
  history.replaceState(null, "", url);
}

/* ---------- Position and progress ---------- */

function geometry() {
  const r = els.content.getBoundingClientRect();
  return { top: r.top + scrollY, height: Math.max(1, r.height) };
}

// Fraction of the text above the top edge of the viewport (just under the site bar).
function topRatio() {
  const g = geometry();
  return clamp((scrollY + 72 - g.top) / g.height, 0, 1);
}

// Fraction of the text that has been on screen so far (bottom edge of the viewport).
function seenRatio() {
  const g = geometry();
  return clamp((scrollY + innerHeight - g.top) / g.height, 0, 1);
}

function placeAt(ratio, animate) {
  const g = geometry();
  // A new chapter starts at its top, unless the top is already in view.
  if (ratio <= 0.005 && g.top - scrollY > 0 && g.top - scrollY < innerHeight * 0.6) return;
  const y = ratio <= 0.005 ? Math.max(0, g.top - 76) : g.top + ratio * g.height - 72;
  scrollTo({ top: Math.max(0, y), behavior: animate ? "smooth" : "instant" });
}

let saveTimer = 0;
function updateProgress() {
  if (!R.book) return;
  const seen = seenRatio();
  els.fill.style.width = `${(seen * 100).toFixed(1)}%`;
  const left = Math.ceil(((1 - seen) * R.words) / WORDS_PER_MIN);
  if (Date.now() >= R.notice)
    setStatus(seen >= 0.995 ? "End of chapter" : `${Math.round(seen * 100)}% read, about ${Math.max(1, left)} min left`);
  updateTocCurrent();
  const key = progressKey();
  const entry = { r: topRatio(), done: seen >= 0.98, t: Date.now() };
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saved.progress[key] = entry;
    persist();
  }, 400);
}

let ticking = false;
function onScroll() {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => {
    ticking = false;
    updateProgress();
  });
}

/* ---------- Contents ---------- */

let tocItems = [];

function buildToc() {
  const body = $("#chapter-body");
  const used = new Set();
  const heads = body ? $$("h1, h2, h3", body) : [];
  tocItems = heads.map((h) => {
    let id = `h-${slug(h.textContent)}`;
    let n = 2;
    while (used.has(id) || document.getElementById(id)) id = `h-${slug(h.textContent)}-${n++}`;
    used.add(id);
    h.id = id;
    return { id, el: h, text: h.textContent.trim(), level: h.tagName === "H3" ? 3 : 2 };
  });
  els.toc.innerHTML = tocItems.length
    ? tocItems
        .map((t) => `<li class="toc-${t.level}"><a href="#${esc(t.id)}">${esc(t.text)}</a></li>`)
        .join("")
    : '<li class="toc-empty">This chapter has no headings.</li>';
}

function updateTocCurrent() {
  if (!tocItems.length) return;
  let current = null;
  for (const t of tocItems) {
    if (t.el.getBoundingClientRect().top <= 110) current = t;
    else break;
  }
  $$("a", els.toc).forEach((a) => {
    const on = current && a.getAttribute("href") === `#${current.id}`;
    if (on) a.setAttribute("aria-current", "location");
    else a.removeAttribute("aria-current");
  });
}

/* ---------- Find in chapter ---------- */

let hits = [];
let hitIndex = -1;

function clearFind() {
  const body = $("#chapter-body");
  if (body)
    $$("mark.find-hit", body).forEach((m) => {
      const p = m.parentNode;
      p.replaceChild(document.createTextNode(m.textContent), m);
      p.normalize();
    });
  hits = [];
  hitIndex = -1;
  if (els.findCount) els.findCount.textContent = "";
}

function runFind(query) {
  clearFind();
  const body = $("#chapter-body");
  const q = query.trim();
  if (!body || q.length < 2) return;
  const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) =>
      n.parentElement && n.parentElement.closest(".katex, script, style") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const text = node.nodeValue;
    re.lastIndex = 0;
    let m;
    let last = 0;
    let frag = null;
    while ((m = re.exec(text))) {
      if (!m[0]) {
        re.lastIndex++;
        continue;
      }
      frag = frag || document.createDocumentFragment();
      frag.append(text.slice(last, m.index));
      const mark = document.createElement("mark");
      mark.className = "find-hit";
      mark.textContent = m[0];
      frag.append(mark);
      last = m.index + m[0].length;
    }
    if (frag) {
      frag.append(text.slice(last));
      node.parentNode.replaceChild(frag, node);
    }
  }
  hits = $$("mark.find-hit", body);
  if (!hits.length) {
    els.findCount.textContent = `No matches for "${q}".`;
    return;
  }
  goToHit(0);
}

function goToHit(i) {
  if (!hits.length) return;
  hits[hitIndex]?.classList.remove("current");
  hitIndex = (i + hits.length) % hits.length;
  const h = hits[hitIndex];
  h.classList.add("current");
  h.scrollIntoView({ block: "center", behavior: "instant" });
  els.findCount.textContent = `Match ${hitIndex + 1} of ${hits.length}.`;
}

/* ---------- Bookmarks ---------- */

function nearestHeading() {
  let best = null;
  for (const t of tocItems) {
    if (t.el.getBoundingClientRect().top <= 110) best = t;
    else break;
  }
  return best ? best.text : "";
}

function textAtTop() {
  const body = $("#chapter-body");
  if (!body) return "";
  for (const el of $$("p, li, blockquote, pre, h1, h2, h3, h4", body)) {
    if (el.getBoundingClientRect().bottom > 90) return el.textContent.trim().replace(/\s+/g, " ").slice(0, 80);
  }
  return "";
}

function addBookmark() {
  if (!R.book) return;
  const r = topRatio();
  const near = saved.bookmarks.find((b) => b.book === R.book.id && b.chapter === R.index && Math.abs(b.ratio - r) < 0.015);
  if (near) {
    setNotice("Already bookmarked here.");
    return;
  }
  saved.bookmarks.push({
    id: Date.now().toString(36),
    book: R.book.id,
    chapter: R.index,
    ratio: r,
    heading: nearestHeading(),
    snippet: textAtTop(),
    t: Date.now(),
  });
  persist();
  renderBookmarks();
  setNotice("Bookmark added.");
  if (els.layout.dataset.side !== "open") toggleSide(true);
}

function renderBookmarks() {
  const mine = R.book ? saved.bookmarks.filter((b) => b.book === R.book.id) : [];
  mine.sort((a, b) => a.chapter - b.chapter || a.ratio - b.ratio);
  els.bookmarks.innerHTML = mine.length
    ? mine
        .map((b) => {
          const ch = R.book.chapters[b.chapter];
          const label = b.heading || b.snippet || "Start of chapter";
          return `<li>
            <button type="button" class="bookmark-go" data-go="${esc(b.id)}">
              ${esc(label)}
              <small>Chapter ${ch ? ch.number : b.chapter + 1}, ${Math.round(b.ratio * 100)}%</small>
            </button>
            <button type="button" class="bookmark-del" data-del="${esc(b.id)}" aria-label="Remove bookmark: ${esc(label)}">Remove</button>
          </li>`;
        })
        .join("")
    : '<li class="bookmark-empty">No bookmarks yet. Press b to keep your place.</li>';
}

function goBookmark(id) {
  const b = saved.bookmarks.find((x) => x.id === id);
  if (!b || !R.book) return;
  if (b.chapter === R.index) placeAt(b.ratio, true);
  else openChapter(b.chapter, { ratio: b.ratio });
  closeDrawer();
}

/* ---------- Side panel and settings panel ---------- */

const isDrawer = () => matchMedia("(max-width: 1023px)").matches;

function toggleSide(force) {
  const open = force ?? els.layout.dataset.side !== "open";
  els.layout.dataset.side = open ? "open" : "closed";
  els.sideToggle.setAttribute("aria-expanded", String(open));
  requestAnimationFrame(updateProgress);
}

function closeDrawer() {
  if (isDrawer() && els.layout.dataset.side === "open") toggleSide(false);
}

function toggleSettings(force) {
  const open = force ?? els.settingsPanel.hidden;
  els.settingsPanel.hidden = !open;
  els.settingsToggle.setAttribute("aria-expanded", String(open));
}

/* ---------- Colours (the site's palettes) ---------- */

function themeChoice() {
  try {
    return localStorage.getItem("theme") || "system";
  } catch (_) {
    return "system";
  }
}

function buildThemeSelect() {
  const list = window.SITE_THEMES || [
    { id: "light", name: "Light" },
    { id: "dark", name: "Dark" },
  ];
  els.theme.innerHTML =
    `<option value="system">Match system</option>` + list.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join("");
  syncTheme();
}

function syncTheme() {
  const choice = themeChoice();
  if ($(`option[value="${CSS.escape(choice)}"]`, els.theme)) els.theme.value = choice;
  else els.theme.value = "system";
  const dark = document.documentElement.getAttribute("data-theme") === "dark";
  els.themeBtn.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
  els.themeBtn.innerHTML = `<i data-lucide="${dark ? "sun" : "moon"}" aria-hidden="true"></i>`;
  icons();
}

function setTheme(id) {
  if (typeof window.setSiteTheme === "function") window.setSiteTheme(id);
}

/* ---------- Files from disk ---------- */

function splitChapters(text, fileName) {
  const lines = text.replace(/^﻿/, "").split("\n");
  const starts = [];
  let fence = false;
  lines.forEach((line, i) => {
    if (/^(```|~~~)/.test(line)) fence = !fence;
    else if (!fence && /^#\s+\S/.test(line)) starts.push(i);
  });
  if (starts.length < 2) {
    const first = starts.length ? lines[starts[0]].replace(/^#\s+/, "").trim() : fileName.replace(/\.[^.]+$/, "");
    return [{ title: first, number: 1, markdown: text }];
  }
  return starts.map((s, n) => {
    const end = starts[n + 1] ?? lines.length;
    return { title: lines[s].replace(/^#\s+/, "").replace(/\s*#+\s*$/, "").trim(), number: n + 1, markdown: lines.slice(s, end).join("\n") };
  });
}

async function openLocal(file) {
  if (!file) return;
  let text;
  try {
    text = await file.text();
  } catch (_) {
    setNotice("That file could not be read.");
    return;
  }
  const id = `local:${file.name}:${text.length}`;
  let book = R.books.find((b) => b.id === id);
  if (!book) {
    book = { id, local: true, title: file.name.replace(/\.[^.]+$/, ""), author: "", description: "From your computer", chapters: splitChapters(text, file.name) };
    R.books.push(book);
    populateBooks();
  }
  await openBook(id, 0);
  setNotice(`Opened ${file.name}. The file stays on your computer.`);
}

/* ---------- Events ---------- */

function typingTarget(t) {
  return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
}

function wire() {
  els.bookSelect.addEventListener("change", () => {
    const id = els.bookSelect.value;
    if (!id) showStart();
    else {
      const last = saved.last && saved.last.book === id ? saved.last.chapter : 0;
      openBook(id, R.books.find((b) => b.id === id)?.chapters[last] ? last : 0);
    }
  });
  els.chapterSelect.addEventListener("change", () => {
    const i = parseInt(els.chapterSelect.value, 10);
    if (!Number.isNaN(i)) openChapter(i, { ratio: 0 });
  });

  els.content.addEventListener("click", (e) => {
    const nav = e.target.closest("[data-nav]");
    if (nav) return navigateChapter(Number(nav.dataset.nav));
    const start = e.target.closest("[data-book]");
    if (start) return openBook(start.dataset.book, Number(start.dataset.chapter) || 0);
    if (e.target.closest("[data-retry]")) openChapter(R.index);
  });

  els.toc.addEventListener("click", (e) => {
    if (e.target.closest("a")) closeDrawer();
  });
  els.bookmarks.addEventListener("click", (e) => {
    const go = e.target.closest("[data-go]");
    if (go) return goBookmark(go.dataset.go);
    const del = e.target.closest("[data-del]");
    if (del) {
      saved.bookmarks = saved.bookmarks.filter((b) => b.id !== del.dataset.del);
      persist();
      renderBookmarks();
    }
  });

  els.sideToggle.addEventListener("click", () => toggleSide());
  els.bookmarkBtn.addEventListener("click", addBookmark);
  els.settingsToggle.addEventListener("click", () => toggleSettings());
  els.openBtn.addEventListener("click", () => els.openFile.click());
  els.openFile.addEventListener("change", () => {
    openLocal(els.openFile.files[0]);
    els.openFile.value = "";
  });
  els.themeBtn.addEventListener("click", () => {
    const dark = document.documentElement.getAttribute("data-theme") === "dark";
    setTheme(dark ? "light" : "dark");
  });
  els.theme.addEventListener("change", () => setTheme(els.theme.value));
  document.addEventListener("themechange", syncTheme);

  els.settingsPanel.addEventListener("click", (e) => {
    const size = e.target.closest("[data-size]");
    if (size) return changeFontSize(Number(size.dataset.size));
    const opt = e.target.closest("[data-setting]");
    if (opt) {
      settings[opt.dataset.setting] = opt.dataset.value;
      applySettings();
    }
  });
  $("#settings-close").addEventListener("click", () => {
    toggleSettings(false);
    els.settingsToggle.focus();
  });
  $("#settings-reset").addEventListener("click", () => {
    Object.assign(settings, DEFAULTS);
    applySettings();
  });

  // Find
  let findTimer = 0;
  els.findInput.addEventListener("input", () => {
    clearTimeout(findTimer);
    findTimer = setTimeout(() => runFind(els.findInput.value), 150);
  });
  els.findInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (hits.length) goToHit(hitIndex + (e.shiftKey ? -1 : 1));
      else runFind(els.findInput.value);
    } else if (e.key === "Escape") {
      els.findInput.value = "";
      clearFind();
    }
  });
  $("#find-next").addEventListener("click", () => goToHit(hitIndex + 1));
  $("#find-prev").addEventListener("click", () => goToHit(hitIndex - 1));

  // Drop a file anywhere on the reader
  const layout = els.layout;
  let drag = 0;
  addEventListener("dragenter", (e) => {
    if (![...(e.dataTransfer?.types || [])].includes("Files")) return;
    drag++;
    layout.classList.add("is-drop");
  });
  addEventListener("dragleave", () => {
    drag = Math.max(0, drag - 1);
    if (!drag) layout.classList.remove("is-drop");
  });
  addEventListener("dragover", (e) => {
    if ([...(e.dataTransfer?.types || [])].includes("Files")) e.preventDefault();
  });
  addEventListener("drop", (e) => {
    drag = 0;
    layout.classList.remove("is-drop");
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    e.preventDefault();
    openLocal(file);
  });

  // Outside click closes the settings panel and the narrow-screen drawer
  document.addEventListener("click", (e) => {
    if (!els.settingsPanel.hidden && !e.target.closest("#settings-panel, #settings-toggle")) toggleSettings(false);
    if (isDrawer() && els.layout.dataset.side === "open" && !e.target.closest("#reader-side, #side-toggle, [data-go], [data-del]"))
      toggleSide(false);
  });

  addEventListener("scroll", onScroll, { passive: true });
  addEventListener("resize", onScroll);
  for (const ev of ["wheel", "touchstart", "keydown"]) addEventListener(ev, () => (R.userMoved = true), { passive: true });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!els.settingsPanel.hidden) {
        toggleSettings(false);
        els.settingsToggle.focus();
      } else if (isDrawer() && els.layout.dataset.side === "open") {
        toggleSide(false);
        els.sideToggle.focus();
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || typingTarget(e.target)) return;
    switch (e.key) {
      case "]":
        navigateChapter(1);
        break;
      case "[":
        navigateChapter(-1);
        break;
      case "+":
      case "=":
        changeFontSize(2);
        break;
      case "-":
        changeFontSize(-2);
        break;
      case "b":
        if (R.book) addBookmark();
        break;
      case "c":
        if (R.book) toggleSide();
        break;
      case "f":
        if (R.book) {
          e.preventDefault();
          if (els.layout.dataset.side !== "open") toggleSide(true);
          els.findInput.focus();
          els.findInput.select();
        }
        break;
      default:
    }
  });
}

/* ---------- Boot ---------- */

function init() {
  Object.assign(els, {
    bookSelect: $("#book-select"),
    chapterSelect: $("#chapter-select"),
    content: $("#reader-content"),
    layout: $("#reader-layout"),
    status: $("#reader-status"),
    fill: $("#read-progress-fill"),
    sideToggle: $("#side-toggle"),
    bookmarkBtn: $("#bookmark-btn"),
    settingsToggle: $("#settings-toggle"),
    settingsPanel: $("#settings-panel"),
    openBtn: $("#open-btn"),
    openFile: $("#open-file"),
    theme: $("#reader-theme"),
    themeBtn: $("#theme-btn"),
    toc: $("#toc-list"),
    bookmarks: $("#bookmark-list"),
    findInput: $("#find-input"),
    findCount: $("#find-count"),
  });
  if (!els.content) return;

  populateBooks();
  buildThemeSelect();
  applySettings(false);
  wire();
  icons();
  toggleSide(!isDrawer());

  window.eReader = { navigateChapter, openChapter, openBook, changeFontSize };

  // ?book=...&chapter=2 wins; otherwise the start screen offers "Continue reading".
  const url = new URL(location.href);
  const wanted = url.searchParams.get("book");
  if (wanted && R.books.some((b) => b.id === wanted)) {
    const ch = Math.max(0, (parseInt(url.searchParams.get("chapter"), 10) || 1) - 1);
    openBook(wanted, ch);
  } else {
    showStart();
  }
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
