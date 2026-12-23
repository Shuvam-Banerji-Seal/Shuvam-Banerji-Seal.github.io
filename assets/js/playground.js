// ── HTML playground ─────────────────────────────────────────────────────
// Three editors (HTML, CSS, JS) render into a sandboxed iframe. Everything is
// client side: code lives in localStorage, share links carry the code in the
// URL hash, and nothing is sent anywhere.
//
// Sections: storage · templates · highlighter · loop limit · editor · console ·
// document builder + preview shim · run · share · dialog/notice/popover ·
// snippets · import · layout (splitter, tabs, device, fullscreen) · boot.

import { enter, flash, roll } from "./motion-kit.js";

// ── storage ─────────────────────────────────────────────────────────────
const LS_KEY = "pg-code-v1"; // {h, c, j, l}
const LS_BACKUP = "pg-backup-v1"; // previous code, kept when something replaces it
const LS_SNIPS = "pg-snippets-v1";
const LS_PREFS = "pg-prefs-v1";
const LS_RUNNING = "pg-running-v1"; // set while code starts; still there on load if it hung the page

function lsGet(key, fallback = null) {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch (e) {
    return fallback;
  }
}
function lsSet(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (e) {
    return false;
  }
}

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ── templates and libraries ─────────────────────────────────────────────
const TEMPLATES = {
  blank: { h: "", c: "", j: "" },
  hello: {
    h: `<div class="card">
  <h1>Hello \u{1F44B}</h1>
  <p>Edit the code. This preview updates as you type.</p>
  <button id="go">Click me</button>
</div>`,
    c: `body {
  font-family: system-ui, sans-serif;
  display: grid;
  place-items: center;
  min-height: 100vh;
  margin: 0;
  background: #f5f5f5;
  color: #222;
}
.card {
  background: #fff;
  padding: 2rem 3rem;
  border: 1px solid #ddd;
  border-radius: 14px;
  text-align: center;
}
button {
  padding: 0.6rem 1.4rem;
  border: 1px solid #0b5cad;
  border-radius: 8px;
  background: #0b5cad;
  color: #fff;
  font-weight: 600;
  cursor: pointer;
}`,
    j: `document.getElementById("go").addEventListener("click", () => {
  console.log("clicked at", new Date().toLocaleTimeString());
});`,
  },
  flex: {
    h: `<header class="bar">
  <strong>Flexbox</strong>
  <nav>
    <a href="#a">Docs</a>
    <a href="#b">Blog</a>
    <a href="#c">About</a>
  </nav>
</header>
<main class="cards">
  <article class="item"><h2>One</h2><p>Cards share the row and wrap when it gets narrow.</p></article>
  <article class="item"><h2>Two</h2><p>flex: 1 1 200px lets each grow from a 200px base.</p></article>
  <article class="item"><h2>Three</h2><p>Resize the preview with the width buttons.</p></article>
</main>
<footer class="foot"><button id="toggle">Toggle compact</button></footer>`,
    c: `* { box-sizing: border-box; }
body { margin: 0; font: 16px/1.5 system-ui, sans-serif; color: #222; background: #f5f5f5; }
.bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.75rem 1.25rem;
  background: #fff;
  border-bottom: 1px solid #ddd;
}
nav { display: flex; gap: 1rem; }
a { color: #0b5cad; }
.cards { display: flex; flex-wrap: wrap; gap: 1rem; padding: 1.25rem; }
.item { flex: 1 1 200px; padding: 1rem; background: #fff; border: 1px solid #ddd; border-radius: 10px; }
.item h2 { margin: 0 0 0.25rem; font-size: 1.1rem; }
.item p { margin: 0; }
.cards.compact { gap: 0.25rem; }
.cards.compact .item { padding: 0.5rem; }
.foot { padding: 0 1.25rem 1.25rem; }
button { padding: 0.5rem 1rem; border: 1px solid #bbb; border-radius: 8px; background: #fff; cursor: pointer; }`,
    j: `const cards = document.querySelector(".cards");
document.getElementById("toggle").addEventListener("click", () => {
  const on = cards.classList.toggle("compact");
  console.log("compact:", on);
});`,
  },
  grid: {
    h: `<main class="wrap">
  <h1>Grid gallery</h1>
  <div class="gallery" id="gallery"></div>
</main>`,
    c: `body { margin: 0; font-family: system-ui, sans-serif; background: #f5f5f5; color: #222; }
.wrap { max-width: 900px; margin: 0 auto; padding: 1.5rem; }
.gallery {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: 12px;
}
.tile {
  aspect-ratio: 4 / 3;
  display: grid;
  place-items: center;
  border-radius: 10px;
  color: #fff;
  font-weight: 700;
  background: hsl(calc(var(--i) * 29), 55%, 40%);
}
.tile:nth-child(5n + 1) { grid-column: span 2; aspect-ratio: auto; }`,
    j: `const gallery = document.getElementById("gallery");
for (let i = 1; i <= 14; i++) {
  const tile = document.createElement("div");
  tile.className = "tile";
  tile.style.setProperty("--i", i);
  tile.textContent = i;
  gallery.append(tile);
}
console.log(gallery.children.length + " tiles");`,
  },
  canvas: {
    h: `<canvas id="stage"></canvas>`,
    c: `html, body { margin: 0; height: 100%; background: #101418; overflow: hidden; }
canvas { display: block; width: 100%; height: 100%; }`,
    j: `const canvas = document.getElementById("stage");
const ctx = canvas.getContext("2d");
let w = 0, h = 0;

function resize() {
  const dpr = window.devicePixelRatio || 1;
  w = canvas.clientWidth;
  h = canvas.clientHeight;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
addEventListener("resize", resize);
resize();

const dots = Array.from({ length: 40 }, (_, i) => ({
  x: Math.random() * w,
  y: Math.random() * h,
  vx: (Math.random() - 0.5) * 2,
  vy: (Math.random() - 0.5) * 2,
  r: 3 + Math.random() * 6,
  hue: (i * 9) % 360,
}));

function frame() {
  ctx.fillStyle = "rgba(16, 20, 24, 0.25)";
  ctx.fillRect(0, 0, w, h);
  for (const d of dots) {
    d.x += d.vx;
    d.y += d.vy;
    if (d.x < 0 || d.x > w) d.vx *= -1;
    if (d.y < 0 || d.y > h) d.vy *= -1;
    ctx.beginPath();
    ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
    ctx.fillStyle = "hsl(" + d.hue + ", 70%, 60%)";
    ctx.fill();
  }
  requestAnimationFrame(frame);
}
frame();
console.log("canvas " + w + " x " + h);`,
  },
  fetch: {
    h: `<main class="wrap">
  <h1>Users</h1>
  <p id="status">Loading</p>
  <ul id="list"></ul>
</main>`,
    c: `body { margin: 0; font-family: system-ui, sans-serif; background: #f5f5f5; color: #222; }
.wrap { max-width: 560px; margin: 0 auto; padding: 1.5rem; }
ul { padding: 0; list-style: none; }
li { padding: 0.6rem 0; border-bottom: 1px solid #ddd; }
small { color: #666; }`,
    j: `async function load() {
  const status = document.getElementById("status");
  const list = document.getElementById("list");
  try {
    const res = await fetch("https://jsonplaceholder.typicode.com/users");
    if (!res.ok) throw new Error("HTTP " + res.status);
    const users = await res.json();
    console.log("fetched", users.length, "users");
    console.log(users[0]);
    status.textContent = users.length + " users";
    list.innerHTML = users
      .map((u) => "<li><strong>" + u.name + "</strong><br><small>" + u.email + "</small></li>")
      .join("");
  } catch (err) {
    status.textContent = "Could not load users";
    console.error(err);
  }
}
load();`,
  },
  form: {
    h: `<form id="signup" novalidate>
  <h1>Sign up</h1>
  <label>Name <input name="name" required minlength="2" /></label>
  <label>Email <input name="email" type="email" required /></label>
  <label>Password <input name="pw" type="password" required minlength="8" /></label>
  <p class="msg" id="msg" role="alert"></p>
  <button type="submit">Create account</button>
</form>`,
    c: `body { margin: 0; display: grid; place-items: center; min-height: 100vh; font-family: system-ui, sans-serif; background: #f5f5f5; color: #222; }
form { display: grid; gap: 0.75rem; width: min(340px, 90vw); padding: 1.5rem; background: #fff; border: 1px solid #ddd; border-radius: 14px; }
h1 { margin: 0; font-size: 1.4rem; }
label { display: grid; gap: 0.25rem; font-size: 0.9rem; }
input { padding: 0.5rem; border: 1px solid #bbb; border-radius: 8px; font: inherit; }
input:invalid.touched { border-color: #b3261e; }
.msg { min-height: 1.2em; margin: 0; color: #b3261e; font-size: 0.85rem; }
button { padding: 0.6rem; border: 0; border-radius: 8px; background: #0b5cad; color: #fff; font-weight: 600; cursor: pointer; }`,
    j: `const form = document.getElementById("signup");
const msg = document.getElementById("msg");

form.addEventListener("input", (e) => e.target.classList.add("touched"));

form.addEventListener("submit", (e) => {
  e.preventDefault();
  for (const el of form.elements) el.classList?.add("touched");
  if (!form.checkValidity()) {
    const bad = form.querySelector(":invalid");
    msg.textContent = bad.name + ": " + bad.validationMessage;
    bad.focus();
    return;
  }
  msg.textContent = "";
  console.log("valid", Object.fromEntries(new FormData(form)));
});`,
  },
  audio: {
    h: `<main class="wrap">
  <h1>Beep</h1>
  <label>Frequency <input id="freq" type="range" min="220" max="1760" value="440" /> <output id="out">440 Hz</output></label>
  <button id="play">Play tone</button>
</main>`,
    c: `body { margin: 0; display: grid; place-items: center; min-height: 100vh; font-family: system-ui, sans-serif; background: #f5f5f5; color: #222; }
.wrap { display: grid; gap: 1rem; padding: 1.5rem; background: #fff; border: 1px solid #ddd; border-radius: 14px; }
h1 { margin: 0; }
button { padding: 0.6rem 1.2rem; border: 0; border-radius: 8px; background: #0b5cad; color: #fff; font-weight: 600; cursor: pointer; }`,
    j: `let ctx;
const freq = document.getElementById("freq");
const out = document.getElementById("out");
freq.addEventListener("input", () => (out.textContent = freq.value + " Hz"));

document.getElementById("play").addEventListener("click", () => {
  // Browsers only start audio after a click, so create the context here.
  ctx ??= new AudioContext();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = Number(freq.value);
  gain.gain.setValueAtTime(0.0001, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.5);
  osc.connect(gain).connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + 0.55);
  console.log("beep", freq.value, "Hz");
});`,
  },
};

const LIBS = [
  { id: "d3", name: "D3", note: "Data visualisation", js: "https://cdn.jsdelivr.net/npm/d3@7" },
  { id: "chart", name: "Chart.js", note: "Charts on a canvas", js: "https://cdn.jsdelivr.net/npm/chart.js@4" },
  { id: "three", name: "Three.js", note: "3D graphics (r159 global build)", js: "https://cdn.jsdelivr.net/npm/three@0.159.0/build/three.min.js" },
  { id: "p5", name: "p5.js", note: "Creative coding", js: "https://cdn.jsdelivr.net/npm/p5@1" },
  { id: "alpine", name: "Alpine.js", note: "Small reactive attributes", js: "https://cdn.jsdelivr.net/npm/alpinejs@3/dist/cdn.min.js", defer: true },
  { id: "lucide", name: "Lucide", note: "Icons, call lucide.createIcons()", js: "https://cdn.jsdelivr.net/npm/lucide@1.33.0/dist/umd/lucide.min.js" },
  { id: "pico", name: "Pico CSS", note: "Styles plain HTML", css: "https://cdn.jsdelivr.net/npm/@picocss/pico@2/css/pico.min.css" },
];

// ── syntax highlighter ──────────────────────────────────────────────────
// Each function returns HTML whose text content equals the input exactly, so
// the overlay stays aligned with the textarea. Token classes: t-k keyword or
// tag, t-s string, t-c comment, t-n number, t-f function/property/attribute,
// t-p punctuation.

const span = (cls, s) => (cls ? `<span class="${cls}">${esc(s)}</span>` : esc(s));

class Out {
  constructor() {
    this.parts = [];
    this.plain = "";
  }
  text(s) {
    this.plain += s;
  }
  tok(cls, s) {
    if (!s) return;
    this.flush();
    this.parts.push(span(cls, s));
  }
  raw(html) {
    this.flush();
    this.parts.push(html);
  }
  flush() {
    if (this.plain) {
      this.parts.push(esc(this.plain));
      this.plain = "";
    }
  }
  toString() {
    this.flush();
    return this.parts.join("");
  }
}

const JS_KEYWORDS = new Set(
  (
    "break case catch class const continue debugger default delete do else export extends finally for function if " +
    "import in instanceof let new return static super switch this throw try typeof var void while with yield async await"
  ).split(" "),
);
const JS_LITERALS = new Set(["true", "false", "null", "undefined", "NaN", "Infinity"]);
const JS_REGEX_AFTER = new Set(["return", "typeof", "case", "do", "else", "in", "of", "instanceof", "new", "delete", "void", "throw", "yield", "await"]);
const JS_RE =
  /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|`(?:[^`\\]|\\[\s\S])*`?)|(0[xX][\da-fA-F_]+n?|0[bB][01_]+n?|\d[\d_]*(?:\.[\d_]*)?(?:[eE][+-]?\d+)?n?|\.\d[\d_]*(?:[eE][+-]?\d+)?)|([A-Za-z_$][\w$]*)|(\/(?![*/])(?:[^/\\\n[]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/[dgimsuyv]*)|([\s\S])/g;

function hlJsInto(out, src) {
  // A private regex per call: templates re-enter this function for ${ }.
  const re = new RegExp(JS_RE.source, "g");
  let m;
  let last = ""; // kind of the last significant token
  while ((m = re.exec(src))) {
    if (m[1] !== undefined) {
      out.tok("t-c", m[1]);
    } else if (m[2] !== undefined) {
      if (m[2][0] === "`") hlTemplateInto(out, m[2]);
      else out.tok("t-s", m[2]);
      last = "val";
    } else if (m[3] !== undefined) {
      out.tok("t-n", m[3]);
      last = "val";
    } else if (m[4] !== undefined) {
      const id = m[4];
      if (JS_KEYWORDS.has(id)) {
        out.tok("t-k", id);
        last = JS_REGEX_AFTER.has(id) ? "op" : "kw";
      } else if (JS_LITERALS.has(id)) {
        out.tok("t-n", id);
        last = "val";
      } else {
        const rest = src.slice(re.lastIndex, re.lastIndex + 80);
        if (/^\s*\(/.test(rest)) out.tok("t-f", id);
        else out.text(id);
        last = "val";
      }
    } else if (m[5] !== undefined) {
      if (last === "val" || last === ")") {
        out.text("/");
        re.lastIndex = m.index + 1;
        last = "op";
      } else {
        out.tok("t-s", m[5]);
        last = "val";
      }
    } else {
      const ch = m[6];
      if (/\s/.test(ch)) {
        out.text(ch);
      } else {
        if (/[()[\]{}]/.test(ch)) out.tok("t-p", ch);
        else out.text(ch);
        last = ch === ")" || ch === "]" ? ")" : "op";
      }
    }
  }
}

// Template literal: string parts coloured, ${ ... } highlighted as code.
function hlTemplateInto(out, tpl) {
  let i = 0;
  let chunk = "";
  const flush = () => {
    if (chunk) out.tok("t-s", chunk);
    chunk = "";
  };
  while (i < tpl.length) {
    const ch = tpl[i];
    if (ch === "\\") {
      chunk += tpl.slice(i, i + 2);
      i += 2;
    } else if (ch === "$" && tpl[i + 1] === "{") {
      let depth = 1;
      let j = i + 2;
      while (j < tpl.length && depth > 0) {
        if (tpl[j] === "{") depth++;
        else if (tpl[j] === "}") depth--;
        j++;
      }
      if (depth > 0) {
        // unterminated: treat the rest as string
        chunk += tpl.slice(i);
        i = tpl.length;
        break;
      }
      flush();
      out.tok("t-p", "${");
      hlJsInto(out, tpl.slice(i + 2, j - 1));
      out.tok("t-p", "}");
      i = j;
    } else {
      chunk += ch;
      i++;
    }
  }
  flush();
}

function hlJs(src) {
  const out = new Out();
  hlJsInto(out, src);
  return out.toString();
}

// CSS: a segment scanner. Finds the end of each statement ({ ; or }) while
// skipping strings, comments and parentheses, then classifies the segment.
function cssEnd(src, from) {
  let i = from;
  let paren = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "/" && src[i + 1] === "*") {
      const e = src.indexOf("*/", i + 2);
      i = e < 0 ? src.length : e + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== ch && src[j] !== "\n") j += src[j] === "\\" ? 2 : 1;
      i = j + 1;
      continue;
    }
    if (ch === "(") paren++;
    else if (ch === ")") paren = Math.max(0, paren - 1);
    else if (!paren && (ch === "{" || ch === ";" || ch === "}")) return i;
    i++;
  }
  return src.length;
}

const CSS_VAL_RE =
  /(\/\*[\s\S]*?(?:\*\/|$))|("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?)|(#[\da-fA-F]{3,8}\b|[+-]?(?:\d+\.?\d*|\.\d+)(?:%|[a-zA-Z]+)?)|(!\s*important\b)|([A-Za-z_-][\w-]*)(?=\()|([A-Za-z_-][\w-]*)|([\s\S])/g;

function hlCssValue(out, src) {
  CSS_VAL_RE.lastIndex = 0;
  let m;
  while ((m = CSS_VAL_RE.exec(src))) {
    if (m[1] !== undefined) out.tok("t-c", m[1]);
    else if (m[2] !== undefined) out.tok("t-s", m[2]);
    else if (m[3] !== undefined) out.tok("t-n", m[3]);
    else if (m[4] !== undefined) out.tok("t-k", m[4]);
    else if (m[5] !== undefined) out.tok("t-f", m[5]);
    else out.text(m[6] !== undefined ? m[6] : m[7]);
  }
}

// Selector / at-rule prelude: comments and strings aside, colour the whole
// thing as a selector but leave combinators and commas plain.
function hlCssPrelude(out, src) {
  const re = /(\/\*[\s\S]*?(?:\*\/|$))|("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?)|(@[\w-]+)|([.#:]{1,2}[\w-]+|\[[^\]]*\]|[A-Za-z_*][\w-]*)|([\s\S])/g;
  let m;
  while ((m = re.exec(src))) {
    if (m[1] !== undefined) out.tok("t-c", m[1]);
    else if (m[2] !== undefined) out.tok("t-s", m[2]);
    else if (m[3] !== undefined) out.tok("t-k", m[3]);
    else if (m[4] !== undefined) out.tok("t-k", m[4]);
    else out.text(m[5]);
  }
}

function hlCss(src) {
  const out = new Out();
  let i = 0;
  let depth = 0;
  while (i < src.length) {
    const end = cssEnd(src, i);
    const seg = src.slice(i, end);
    const term = src[end]; // "{", ";", "}" or undefined
    if (term === "{") {
      hlCssPrelude(out, seg);
      out.tok("t-p", "{");
      depth++;
    } else {
      // declaration (inside a block) or a statement such as @import
      const lead = seg.match(/^\s*/)[0];
      const body = seg.slice(lead.length);
      out.text(lead);
      if (body.startsWith("@")) {
        hlCssPrelude(out, body);
      } else if (depth > 0) {
        const colon = body.indexOf(":");
        if (colon > 0 && !body.startsWith("/*")) {
          out.tok("t-f", body.slice(0, colon));
          out.text(":");
          hlCssValue(out, body.slice(colon + 1));
        } else {
          hlCssValue(out, body);
        }
      } else {
        hlCssPrelude(out, body);
      }
      if (term === ";") out.text(";");
      else if (term === "}") {
        out.tok("t-p", "}");
        depth = Math.max(0, depth - 1);
      }
    }
    i = term === undefined ? src.length : end + 1;
  }
  return out.toString();
}

// HTML: comments, doctype, tags with attributes; <script> and <style> bodies
// are handed to the JS and CSS highlighters.
const HTML_TAG_RE = /<(\/?)([A-Za-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)(\/?>)?/y;
const HTML_ATTR_RE = /(\s+)|([^\s=/"'>]+)|(=)|("[^"]*"?|'[^']*'?)|([\s\S])/g;

function hlHtml(src) {
  const out = new Out();
  let i = 0;
  const n = src.length;
  while (i < n) {
    const lt = src.indexOf("<", i);
    if (lt < 0) {
      hlHtmlText(out, src.slice(i));
      break;
    }
    if (lt > i) hlHtmlText(out, src.slice(i, lt));
    i = lt;
    if (src.startsWith("<!--", i)) {
      const e = src.indexOf("-->", i + 4);
      const stop = e < 0 ? n : e + 3;
      out.tok("t-c", src.slice(i, stop));
      i = stop;
      continue;
    }
    if (src[i + 1] === "!" || src[i + 1] === "?") {
      const e = src.indexOf(">", i);
      const stop = e < 0 ? n : e + 1;
      out.tok("t-c", src.slice(i, stop));
      i = stop;
      continue;
    }
    HTML_TAG_RE.lastIndex = i;
    const m = HTML_TAG_RE.exec(src);
    if (!m) {
      out.text("<");
      i++;
      continue;
    }
    out.tok("t-p", "<" + m[1]);
    out.tok("t-k", m[2]);
    const attrs = m[3];
    HTML_ATTR_RE.lastIndex = 0;
    let a;
    let afterEq = false;
    while ((a = HTML_ATTR_RE.exec(attrs))) {
      if (a[1] !== undefined) out.text(a[1]);
      else if (a[2] !== undefined) {
        if (afterEq) {
          out.tok("t-s", a[2]);
          afterEq = false;
        } else out.tok("t-f", a[2]);
      } else if (a[3] !== undefined) {
        out.text("=");
        afterEq = true;
      } else if (a[4] !== undefined) {
        out.tok("t-s", a[4]);
        afterEq = false;
      } else out.text(a[5]);
    }
    if (m[4]) out.tok("t-p", m[4]);
    i = HTML_TAG_RE.lastIndex;
    const name = m[2].toLowerCase();
    if (!m[1] && m[4] === ">" && (name === "script" || name === "style")) {
      const close = src.slice(i).search(new RegExp("</" + name, "i"));
      const stop = close < 0 ? n : i + close;
      const inner = src.slice(i, stop);
      const tm = /\btype\s*=\s*["']?([^\s"'>]+)/i.exec(m[3]);
      const ty = tm ? tm[1].toLowerCase() : "";
      if (name === "style") out.raw(hlCss(inner));
      else if (!ty || ty === "module" || ty.includes("javascript")) hlJsInto(out, inner);
      else out.text(inner);
      i = stop;
    }
  }
  return out.toString();
}

function hlHtmlText(out, s) {
  const re = /&#?\w+;/g;
  let last = 0;
  let m;
  while ((m = re.exec(s))) {
    out.text(s.slice(last, m.index));
    out.tok("t-n", m[0]);
    last = m.index + m[0].length;
  }
  out.text(s.slice(last));
}

// ── loop limit ──────────────────────────────────────────────────────────
// A loop that never ends (often one that is only half typed) would freeze the
// page. In the preview each while and for condition first asks __pgLoop(line),
// which throws when the loop has held the page for too long. Nothing is added
// to downloaded, shared or opened-in-a-tab code. Every insertion stays on its
// own line, so line numbers in errors are right; `cuts` corrects the columns.
const LOOP_OFF = /\/[*/]\s*long loop\b/i;
function limitLoops(src) {
  const cuts = [];
  if (LOOP_OFF.test(src) || !/\b(?:while|for)\b/.test(src)) return { code: src, cuts };
  // Significant tokens only: strings, comments and regular expressions are skipped.
  const re = new RegExp(JS_RE.source, "g");
  const toks = [];
  let last = "";
  let m;
  while ((m = re.exec(src))) {
    if (m[1] !== undefined || /^\s$/.test(m[0])) continue;
    if (m[5] !== undefined && (last === "val" || last === ")")) re.lastIndex = m.index + 1;
    const text = m[5] !== undefined && re.lastIndex === m.index + 1 ? "/" : m[0];
    const word = m[4] !== undefined;
    toks.push({ text: word || m[6] !== undefined || text === "/" ? text : "", at: m.index });
    if (word) last = JS_KEYWORDS.has(text) ? (JS_REGEX_AFTER.has(text) ? "op" : "kw") : "val";
    else if (m[6] !== undefined || text === "/") last = text === ")" || text === "]" ? ")" : "op";
    else last = "val";
  }
  const line = (at) => src.slice(0, at).split("\n").length;
  const adds = [];
  for (let i = 0; i < toks.length - 2; i++) {
    const w = toks[i].text;
    if ((w !== "while" && w !== "for") || toks[i - 1]?.text === "." || toks[i + 1].text !== "(") continue;
    const call = `__pgLoop(${line(toks[i].at)})`;
    if (w === "while") adds.push([toks[i + 1].at + 1, call + ","]);
    else {
      // for (start; test; step): the test is after the first ; of its own brackets.
      let depth = 0;
      for (let j = i + 1; j < toks.length; j++) {
        const t = toks[j].text;
        if ("([{".includes(t) && t) depth++;
        else if (")]}".includes(t) && t && !--depth) break;
        else if (t === ";" && depth === 1) {
          adds.push([toks[j].at + 1, toks[j + 1]?.text === ";" ? call : call + ","]);
          break;
        }
      }
    }
  }
  if (!adds.length) return { code: src, cuts };
  let code = "";
  let from = 0;
  for (const [at, text] of adds) {
    code += src.slice(from, at) + text;
    from = at;
    cuts.push({ line: line(at), col: at - lineStart(src, at) + 1, len: text.length });
  }
  code += src.slice(from);
  try {
    // Parsed, never called: if the insertion broke the script, run it untouched.
    new Function(code);
  } catch (e) {
    return { code: src, cuts: [] };
  }
  return { code, cuts };
}

const HIGHLIGHT = { html: hlHtml, css: hlCss, js: hlJs };
const HIGHLIGHT_LIMIT = 60000; // characters; bigger files are shown unstyled
const LONG_LINE = /[^\n]{3001}/; // a single line this long (minified code) is shown unstyled


// ── editor ──────────────────────────────────────────────────────────────
const UNIT = "  ";
const VOID_TAGS = new Set("area base br col embed hr img input link meta param source track wbr".split(" "));
const PAIRS = { "(": ")", "[": "]", "{": "}", '"': '"', "'": "'", "`": "`" };
const CLOSERS = new Set([")", "]", "}", '"', "'", "`"]);

const lineStart = (v, i) => (i <= 0 ? 0 : v.lastIndexOf("\n", i - 1) + 1);
const lineEnd = (v, i) => {
  const k = v.indexOf("\n", i);
  return k < 0 ? v.length : k;
};

// Replace a range through the browser's editing pipeline so Ctrl+Z still
// works; fall back to setRangeText where execCommand is unavailable.
function replaceRange(ta, start, end, text, selStart = start + text.length, selEnd = selStart) {
  if (text === ta.value.slice(start, end)) {
    ta.setSelectionRange(selStart, selEnd);
    return;
  }
  ta.setSelectionRange(start, end);
  let ok = false;
  try {
    ok = text === "" ? document.execCommand("delete") : document.execCommand("insertText", false, text);
  } catch (e) {}
  if (!ok) {
    ta.setRangeText(text, start, end, "end");
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }
  ta.setSelectionRange(selStart, selEnd);
}

class Editor {
  constructor(lang, onChange) {
    this.lang = lang;
    this.onChange = onChange;
    this.root = $("pane-" + lang);
    this.ta = $("ed-" + lang);
    this.pre = this.root.querySelector(".pg-hl");
    this.gutter = this.root.querySelector(".pg-gutter");
    this.pos = $("pos-" + lang);
    this.lines = 0;
    this.marks = new Set(); // lines with an error in the last run
    this.tabFocus = false;

    const ta = this.ta;
    ta.addEventListener("input", () => {
      this.mark(null);
      this.refresh();
      this.onChange(this.lang);
    });
    ta.addEventListener("scroll", () => this.syncScroll());
    ta.addEventListener("keydown", (e) => this.onKey(e));
    ["keyup", "mouseup", "focus", "select"].forEach((t) => ta.addEventListener(t, () => this.updatePos()));
    ta.addEventListener("blur", () => (this.tabFocus = false));
    this.refresh();
    this.root.classList.add("is-hl");
  }

  get value() {
    return this.ta.value;
  }
  set value(v) {
    this.ta.value = v;
    this.refresh();
  }

  refresh() {
    const v = this.ta.value;
    let html;
    try {
      // Huge or minified text is left unstyled; it would only slow typing down.
      html = v.length > HIGHLIGHT_LIMIT || LONG_LINE.test(v) ? esc(v) : HIGHLIGHT[this.lang](v);
    } catch (e) {
      html = esc(v);
    }
    // The extra newline keeps a final empty line measurable.
    this.pre.innerHTML = html + "\n";
    let n = 1;
    for (let i = v.indexOf("\n"); i >= 0; i = v.indexOf("\n", i + 1)) n++;
    if (n !== this.lines) {
      this.lines = n;
      this.number();
    }
    this.syncScroll();
    this.updatePos();
  }

  number() {
    const n = this.lines;
    const parts = [];
    let run = "";
    for (let i = 1; i <= n; i++) {
      const nl = i < n ? "\n" : "";
      if (this.marks.has(i)) {
        parts.push(run, mk("span", "bad", String(i)));
        run = nl;
      } else run += i + nl;
    }
    this.gutter.replaceChildren(...parts, run);
    this.gutter.style.setProperty("--digits", Math.max(2, String(n).length));
  }

  /** Mark a line that failed; null clears the marks. */
  mark(line) {
    if (line === null ? !this.marks.size : this.marks.has(line)) return;
    if (line === null) this.marks.clear();
    else this.marks.add(line);
    this.number();
    this.syncScroll();
  }

  /** Put the caret at a line and column, in view. */
  goTo(line, col) {
    const ta = this.ta;
    const v = ta.value;
    let at = 0;
    for (let i = 1; i < line; i++) {
      const nl = v.indexOf("\n", at);
      if (nl < 0) break;
      at = nl + 1;
    }
    const pos = Math.min(at + Math.max(0, (col || 1) - 1), lineEnd(v, at));
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(pos, pos);
    const lh = parseFloat(getComputedStyle(ta).lineHeight) || 22;
    ta.scrollTop = Math.max(0, (line - 1) * lh - ta.clientHeight / 2 + lh);
    ta.scrollLeft = 0;
    this.syncScroll();
    this.updatePos();
    this.root.scrollIntoView({ block: "nearest" });
    // The line itself is lit up for a moment, under the text.
    const bar = mk("div", "pg-lit");
    bar.style.top = `calc(var(--pg-pady) + ${(line - 1) * lh - ta.scrollTop}px)`;
    this.pre.before(bar);
    flash(bar, { duration: 1100 });
    setTimeout(() => bar.remove(), 1100);
  }

  syncScroll() {
    const { scrollTop: t, scrollLeft: l } = this.ta;
    this.pre.scrollTop = t;
    this.pre.scrollLeft = l;
    this.gutter.scrollTop = t;
  }

  updatePos() {
    const ta = this.ta;
    const v = ta.value;
    const s = ta.selectionStart;
    const e = ta.selectionEnd;
    const p = ta.selectionDirection === "backward" ? s : e;
    let line = 1;
    for (let i = v.indexOf("\n"); i >= 0 && i < p; i = v.indexOf("\n", i + 1)) line++;
    const col = p - lineStart(v, p) + 1;
    this.pos.textContent = `Ln ${line}, Col ${col}` + (e > s ? ` (${e - s} selected)` : "");
  }

  onKey(e) {
    if (e.isComposing || e.keyCode === 229) return;
    const k = e.key;
    const mod = e.ctrlKey || e.metaKey;
    if (k === "Escape") {
      this.tabFocus = true; // the next Tab leaves the editor
      return;
    }
    if (k === "Tab") {
      if (this.tabFocus) {
        this.tabFocus = false;
        return;
      }
      e.preventDefault();
      this.indent(e.shiftKey);
      return;
    }
    if (k !== "Shift") this.tabFocus = false;
    if (mod && k === "/") {
      e.preventDefault();
      this.toggleComment();
      return;
    }
    if (mod || e.altKey) return;
    if (k === "Enter" && !e.shiftKey) return this.onEnter(e);
    if (k === "Backspace") return this.onBackspace(e);
    if (k.length === 1) this.onChar(e);
  }

  onEnter(e) {
    const ta = this.ta;
    const v = ta.value;
    const s = ta.selectionStart;
    const en = ta.selectionEnd;
    const before = v[s - 1];
    const after = v[en];
    const lineBefore = v.slice(lineStart(v, s), s);
    const indent = lineBefore.match(/^[ \t]*/)[0];
    let text = "\n" + indent;
    let caret = null;
    const expand = () => {
      text = "\n" + indent + UNIT + "\n" + indent;
      caret = s + 1 + indent.length + UNIT.length;
    };
    const closer = { "{": "}", "[": "]", "(": ")" }[before];
    if (closer) {
      if (after === closer) expand();
      else text = "\n" + indent + UNIT;
    } else if (this.lang === "html" && before === ">") {
      const m = /<([A-Za-z][\w:-]*)(?:\s(?:[^<>"']|"[^"]*"|'[^']*')*)?>$/.exec(lineBefore);
      if (m && !VOID_TAGS.has(m[1].toLowerCase()) && !/\/>$/.test(lineBefore)) {
        if (v.startsWith("</" + m[1], en)) expand();
        else text = "\n" + indent + UNIT;
      }
    }
    e.preventDefault();
    replaceRange(ta, s, en, text, caret ?? s + text.length);
  }

  onBackspace(e) {
    const ta = this.ta;
    const v = ta.value;
    const s = ta.selectionStart;
    if (s !== ta.selectionEnd || s === 0) return;
    const p = v[s - 1];
    const n = v[s];
    if (n !== undefined && PAIRS[p] === n) {
      e.preventDefault();
      replaceRange(ta, s - 1, s + 1, "", s - 1);
      return;
    }
    // Backspace in leading spaces removes one indent step.
    const lead = v.slice(lineStart(v, s), s);
    if (lead.length >= UNIT.length && /^ +$/.test(lead) && lead.length % UNIT.length === 0) {
      e.preventDefault();
      replaceRange(ta, s - UNIT.length, s, "", s - UNIT.length);
    }
  }

  onChar(e) {
    const k = e.key;
    const ta = this.ta;
    const v = ta.value;
    const s = ta.selectionStart;
    const en = ta.selectionEnd;
    const next = v[en];
    const prev = v[s - 1];
    if (s === en && CLOSERS.has(k) && next === k) {
      e.preventDefault();
      ta.setSelectionRange(s + 1, s + 1);
      this.updatePos();
      return;
    }
    const close = PAIRS[k];
    if (close !== undefined) {
      if (s !== en) {
        e.preventDefault();
        replaceRange(ta, s, en, k + v.slice(s, en) + close, s + 1, en + 1);
        return;
      }
      if (k === close) {
        if (/[\w$]/.test(prev || "") || /[\w$]/.test(next || "")) return;
      } else if (next && !/[\s)\]}>;,.:]/.test(next)) return;
      e.preventDefault();
      replaceRange(ta, s, en, k + close, s + 1);
      return;
    }
    if (this.lang === "html" && k === ">" && s === en) {
      const before = v.slice(Math.max(0, s - 400), s);
      const m = /<([A-Za-z][\w:-]*)(?:\s(?:[^<>"']|"[^"]*"|'[^']*')*)?$/.exec(before);
      if (m && !VOID_TAGS.has(m[1].toLowerCase()) && !/\/\s*$/.test(before)) {
        e.preventDefault();
        replaceRange(ta, s, en, "></" + m[1] + ">", s + 1);
      }
    }
  }

  // Indent or outdent the selected lines (or insert one step at a bare caret).
  indent(outdent) {
    const ta = this.ta;
    const v = ta.value;
    const s = ta.selectionStart;
    const en = ta.selectionEnd;
    if (!outdent && s === en) {
      replaceRange(ta, s, en, UNIT);
      return;
    }
    const bs = lineStart(v, s);
    const be = lineEnd(v, en > s && v[en - 1] === "\n" ? en - 1 : en);
    let first = 0;
    let total = 0;
    const lines = v.slice(bs, be).split("\n").map((l, i) => {
      const nl = outdent ? l.replace(/^(?: {1,2}|\t)/, "") : l.trim() ? UNIT + l : l;
      if (i === 0) first = nl.length - l.length;
      total += nl.length - l.length;
      return nl;
    });
    replaceRange(ta, bs, be, lines.join("\n"), Math.max(bs, s + first), Math.max(bs, en + total));
  }

  toggleComment() {
    const ta = this.ta;
    const v = ta.value;
    const s = ta.selectionStart;
    const en = ta.selectionEnd;
    const bs = lineStart(v, s);
    const be = lineEnd(v, en > s && v[en - 1] === "\n" ? en - 1 : en);
    const lines = v.slice(bs, be).split("\n");
    const filled = lines.filter((l) => l.trim());
    let out;
    if (this.lang === "js") {
      const all = filled.length > 0 && filled.every((l) => /^\s*\/\//.test(l));
      if (all) out = lines.map((l) => l.replace(/^(\s*)\/\/ ?/, (_, a) => a));
      else {
        const ind = Math.min(...filled.map((l) => l.match(/^\s*/)[0].length));
        out = lines.map((l) => (l.trim() ? l.slice(0, ind) + "// " + l.slice(ind) : l));
      }
    } else {
      const css = this.lang === "css";
      const [o, c] = css ? ["/* ", " */"] : ["<!-- ", " -->"];
      const re = css ? /^(\s*)\/\*\s?([\s\S]*?)\s?\*\/(\s*)$/ : /^(\s*)<!--\s?([\s\S]*?)\s?-->(\s*)$/;
      const all = filled.length > 0 && filled.every((l) => re.test(l));
      out = lines.map((l) =>
        !l.trim()
          ? l
          : all
            ? l.replace(re, (_, a, b, d) => a + b + d)
            : l.replace(/^(\s*)([\s\S]*?)(\s*)$/, (_, a, b, d) => a + o + b + c + d),
      );
    }
    const text = out.join("\n");
    if (lines.length === 1) {
      const delta = out[0].length - lines[0].length;
      replaceRange(ta, bs, be, text, Math.max(bs, s + delta), Math.max(bs, en + delta));
    } else {
      replaceRange(ta, bs, be, text, bs, bs + text.length);
    }
  }
}

// ── preview shim ────────────────────────────────────────────────────────
// Runs inside the sandboxed iframe (stringified into the document, so it must
// not touch anything outside itself). It mirrors console output and errors to
// the parent as plain serialisable data and evaluates expressions on request.
function pgShim(RUN, OPT) {
  const P = window.parent;
  const post = (m) => {
    m.__pg = true;
    m.run = RUN;
    try {
      P.postMessage(m, "*");
    } catch (e) {}
  };
  const LIMIT = 100;
  const DEPTH = 4;
  const cname = (v) => {
    try {
      const c = v.constructor;
      return c && c.name ? c.name : "Object";
    } catch (e) {
      return "Object";
    }
  };
  function ser(v, d, seen) {
    const t = typeof v;
    if (v === null) return { t: "null" };
    if (t === "undefined") return { t: "undef" };
    if (t === "string") return { t: "str", v: v.length > 4000 ? v.slice(0, 4000) : v, more: Math.max(0, v.length - 4000) };
    if (t === "number") return { t: "num", v: Object.is(v, -0) ? "-0" : String(v) };
    if (t === "boolean") return { t: "bool", v: String(v) };
    if (t === "bigint") return { t: "num", v: String(v) + "n" };
    if (t === "symbol") return { t: "sym", v: String(v) };
    if (t === "function") return { t: "fn", v: v.name || "anonymous" };
    if (seen.indexOf(v) >= 0) return { t: "circ" };
    if (v === window) return { t: "obj", cls: "Window", n: 0, kids: [] };
    if (v instanceof Error) return { t: "err", v: String(v.stack || v) };
    if (v instanceof Date) return { t: "date", v: isNaN(v) ? "Invalid Date" : v.toISOString() };
    if (v instanceof RegExp) return { t: "re", v: String(v) };
    if (typeof Node !== "undefined" && v instanceof Node) {
      let label;
      try {
        label = v.nodeType === 1 ? v.outerHTML.replace(/>[\s\S]*$/, ">") : v.nodeName;
      } catch (e) {
        label = "Node";
      }
      return { t: "dom", v: label.length > 140 ? label.slice(0, 140) + "…" : label };
    }
    seen = seen.concat([v]);
    const kids = [];
    if (Array.isArray(v) || (ArrayBuffer.isView(v) && !(v instanceof DataView))) {
      const n = v.length;
      if (d >= DEPTH) return { t: "arr", cls: cname(v), n, collapsed: true };
      for (let i = 0; i < Math.min(n, LIMIT); i++) kids.push(ser(v[i], d + 1, seen));
      return { t: "arr", cls: cname(v), n, kids, more: Math.max(0, n - LIMIT) };
    }
    if (v instanceof Map) {
      if (d >= DEPTH) return { t: "map", n: v.size, collapsed: true };
      let i = 0;
      v.forEach((val, key) => {
        if (i++ < LIMIT) kids.push([ser(key, d + 1, seen), ser(val, d + 1, seen)]);
      });
      return { t: "map", n: v.size, kids, more: Math.max(0, v.size - LIMIT) };
    }
    if (v instanceof Set) {
      if (d >= DEPTH) return { t: "set", n: v.size, collapsed: true };
      let i = 0;
      v.forEach((val) => {
        if (i++ < LIMIT) kids.push(ser(val, d + 1, seen));
      });
      return { t: "set", n: v.size, kids, more: Math.max(0, v.size - LIMIT) };
    }
    if (typeof Promise !== "undefined" && v instanceof Promise) return { t: "obj", cls: "Promise", n: 0, kids: [] };
    let keys = [];
    try {
      keys = Object.keys(v);
    } catch (e) {}
    if (d >= DEPTH) return { t: "obj", cls: cname(v), n: keys.length, collapsed: true };
    for (let i = 0; i < Math.min(keys.length, LIMIT); i++) {
      let val;
      try {
        val = v[keys[i]];
      } catch (e) {
        val = "[Getter threw]";
      }
      kids.push([keys[i], ser(val, d + 1, seen)]);
    }
    return { t: "obj", cls: cname(v), n: keys.length, kids, more: Math.max(0, keys.length - LIMIT) };
  }

  // printf-style substitution for the first argument.
  function format(args) {
    if (typeof args[0] !== "string" || args.length < 2 || !/%[sdifoOjc%]/.test(args[0])) return args;
    let i = 1;
    const head = args[0].replace(/%([sdifoOjc%])/g, (m, c) => {
      if (c === "%") return "%";
      if (i >= args.length) return m;
      const a = args[i++];
      if (c === "c") return "";
      if (c === "d" || c === "i") return typeof a === "object" ? "NaN" : String(c === "i" ? parseInt(a, 10) : Number(a));
      if (c === "f") return String(parseFloat(a));
      if (c === "s") return typeof a === "object" && a !== null ? (a instanceof Error ? String(a) : cname(a)) : String(a);
      try {
        return JSON.stringify(a);
      } catch (e) {
        return String(a);
      }
    });
    return [head].concat(args.slice(i));
  }

  let depth = 0;
  const emit = (level, args, extra) => {
    const m = { kind: "log", level, g: depth, ts: Date.now(), args: format(args).map((a) => ser(a, 0, [])) };
    if (extra) for (const k in extra) m[k] = extra[k];
    post(m);
  };
  const brief = (x) => {
    if (typeof x === "string") return JSON.stringify(x);
    if (x === null || typeof x !== "object") return String(x);
    if (Array.isArray(x)) return "Array(" + x.length + ")";
    return "{…}";
  };

  const real = {};
  ["log", "info", "warn", "error", "debug"].forEach((level) => {
    real[level] = console[level];
    console[level] = function () {
      const a = [].slice.call(arguments);
      emit(level, a);
      try {
        real[level].apply(console, a);
      } catch (e) {}
    };
  });
  const counts = {};
  const timers = {};
  console.dir = (x) => emit("log", [x]);
  console.clear = () => post({ kind: "clear" });
  console.assert = function (c) {
    if (!c) emit("error", ["Assertion failed:"].concat([].slice.call(arguments, 1)));
  };
  console.count = (l) => {
    l = l === undefined ? "default" : String(l);
    counts[l] = (counts[l] || 0) + 1;
    emit("log", [l + ": " + counts[l]]);
  };
  console.countReset = (l) => {
    counts[l === undefined ? "default" : String(l)] = 0;
  };
  console.time = (l) => {
    timers[l === undefined ? "default" : String(l)] = performance.now();
  };
  const timeLog = (l, end) => {
    l = l === undefined ? "default" : String(l);
    if (!(l in timers)) return emit("warn", ["Timer '" + l + "' does not exist"]);
    emit("log", [l + ": " + (performance.now() - timers[l]).toFixed(2) + " ms"]);
    if (end) delete timers[l];
  };
  console.timeLog = (l) => timeLog(l, false);
  console.timeEnd = (l) => timeLog(l, true);
  console.group = console.groupCollapsed = function () {
    if (arguments.length) emit("log", [].slice.call(arguments));
    depth++;
  };
  console.groupEnd = () => {
    depth = Math.max(0, depth - 1);
  };
  console.trace = function () {
    emit("log", [].slice.call(arguments).concat([new Error().stack.split("\n").slice(2).join("\n")]));
  };
  console.table = (data) => {
    if (data === null || typeof data !== "object") return emit("log", [data]);
    const cols = [];
    let hasValues = false;
    const entries = Array.isArray(data)
      ? data.map((v, i) => [String(i), v])
      : data instanceof Map
        ? Array.from(data.entries()).map((e) => [brief(e[0]), e[1]])
        : Object.keys(data).map((k) => [k, data[k]]);
    const rows = entries.slice(0, LIMIT).map((e) => {
      const v = e[1];
      const row = {};
      if (v !== null && typeof v === "object") {
        Object.keys(v).forEach((k) => {
          if (cols.indexOf(k) < 0) cols.push(k);
          row[k] = brief(v[k]);
        });
      } else {
        hasValues = true;
        row.__v = brief(v);
      }
      return [e[0], row];
    });
    const head = ["(index)"].concat(cols, hasValues ? ["Value"] : []);
    post({
      kind: "table",
      head,
      rows: rows.map((r) => [r[0]].concat(cols.map((c) => (c in r[1] ? r[1][c] : "")), hasValues ? [r[1].__v || ""] : [])),
    });
  };

  window.addEventListener(
    "error",
    (e) => {
      const t = e.target;
      if (t && t !== window && (t.src || t.href)) {
        post({ kind: "error", text: "Failed to load " + (t.src || t.href) });
        return;
      }
      post({ kind: "error", text: e.message || "Script error", line: e.lineno, col: e.colno });
    },
    true,
  );
  window.addEventListener("unhandledrejection", (e) => {
    const r = e.reason;
    post({ kind: "error", text: "Unhandled promise rejection: " + (r && r.stack ? r.stack : String(r)) });
  });

  // The loop limit: the time since the page last had a chance to do something else.
  const later = window.setTimeout.bind(window);
  const clock = performance.now.bind(performance);
  let looping = false;
  let since = 0;
  let turns = 0;
  window.__pgLoop = (line) => {
    if (!looping) {
      looping = true;
      since = clock();
      turns = 0;
      later(() => (looping = false), 0);
      return true;
    }
    // Reading the clock is slow next to a tight loop, so read it less and less.
    if (++turns > 2000 && turns % 256) return true;
    if (clock() - since < OPT.limit * 1000) return true;
    looping = false;
    const err = new Error("Stopped a loop that ran for " + OPT.limit + " seconds without a pause, on JS line " + line + ". If it should take that long, put the comment /* long loop */ in the script to lift the limit.");
    err.stack = "Error: " + err.message;
    throw err;
  };

  // Keep the scroll position from one run to the next.
  let told = false;
  window.addEventListener("scroll", () => {
    if (told) return;
    told = true;
    requestAnimationFrame(() => {
      told = false;
      post({ kind: "scroll", x: window.scrollX, y: window.scrollY });
    });
  });
  window.addEventListener("load", () => {
    if (OPT.x || OPT.y) window.scrollTo({ left: OPT.x, top: OPT.y, behavior: "instant" });
  });

  window.addEventListener("message", (e) => {
    const d = e.data;
    if (e.source === P && d && d.__pgCss) {
      const style = document.querySelector("style[data-pg]");
      if (style) style.textContent = d.css;
      return;
    }
    if (e.source !== P || !d || !d.__pgEval) return;
    const id = d.id;
    post({ kind: "evalack", id });
    const done = (ok, v) => post({ kind: "eval", id, ok, val: ser(v, 0, []) });
    let res;
    try {
      res = (0, eval)(d.code);
    } catch (err) {
      if (err instanceof SyntaxError && /\bawait\b/.test(d.code)) {
        try {
          res = (0, eval)("(async()=>(" + d.code + "))()");
        } catch (e2) {
          return done(false, e2);
        }
      } else return done(false, err);
    }
    if (res && typeof res.then === "function") res.then((v) => done(true, v), (x) => done(false, x));
    else done(true, res);
  });
}

// ── building the document ───────────────────────────────────────────────
const safeScript = (s) => s.replace(/<\/(script)/gi, "<\\/$1");
const safeStyle = (s) => s.replace(/<\/(style)/gi, "<\\/$1");

// Returns the HTML and a map of which document lines belong to the user's
// CSS, HTML and JS, so error line numbers can be reported in editor terms.
function buildDocument({ preview = false, runId = 0, limit = 5 } = {}) {
  const { h, c, j, l } = getCode();
  let out = "";
  let line = 1;
  const push = (s) => {
    out += s;
    for (let i = s.indexOf("\n"); i >= 0; i = s.indexOf("\n", i + 1)) line++;
  };
  const map = {};
  push('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n');
  push('<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>Playground</title>\n');
  // A light canvas: pages written here expect one, whatever the site theme.
  push("<style>:root{color-scheme:light}html{background:Canvas;color:CanvasText}</style>\n");
  if (preview) push(`<script>(${pgShim.toString()})(${runId}, ${JSON.stringify({ limit, ...scroll })});</script>\n`);
  for (const id of l) {
    const lib = LIBS.find((x) => x.id === id);
    if (!lib) continue;
    if (lib.css) push(`<link rel="stylesheet" href="${lib.css}">\n`);
    else push(`<script ${lib.defer ? "defer " : ""}src="${lib.js}"><\/script>\n`);
  }
  push(preview ? "<style data-pg>" : "<style>");
  map.cssFrom = line;
  push(safeStyle(c));
  map.cssTo = line;
  push("\n</style>\n</head>\n<body>\n");
  map.htmlFrom = line;
  push(h);
  map.htmlTo = line;
  push("\n<script>");
  map.jsFrom = line;
  const js = preview ? limitLoops(j) : { code: j, cuts: [] };
  map.cuts = js.cuts;
  push(safeScript(js.code));
  map.jsTo = line;
  push("\n<\/script>\n</body>\n</html>\n");
  return { html: out, map };
}

// ── state, preferences, small helpers ───────────────────────────────────
const els = {
  frame: $("pg-frame"),
  con: $("pg-console"),
  info: $("render-info"),
  grid: $("pg-grid"),
};
const prefs = Object.assign(
  {
    auto: true,
    keepLogs: false,
    times: false,
    filter: "all",
    conOpen: true,
    layout: "row",
    split: 50,
    splitH: 45,
    device: "fit",
  },
  lsGet(LS_PREFS, {}),
);
const savePrefs = () => lsSet(LS_PREFS, prefs);
const state = { libs: [] };
const editors = {};

function mk(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
const icons = () => {
  try {
    window.lucide?.createIcons();
  } catch (e) {}
};

function getCode() {
  return { h: editors.html.value, c: editors.css.value, j: editors.js.value, l: state.libs.slice() };
}
const str = (v) => (typeof v === "string" ? v : "");
function normalise(o) {
  o = o && typeof o === "object" ? o : {};
  const known = new Set(LIBS.map((x) => x.id));
  return { h: str(o.h), c: str(o.c), j: str(o.j), l: Array.isArray(o.l) ? o.l.filter((x) => known.has(x)) : [] };
}
const isEmptyCode = (c) => !c.h.trim() && !c.c.trim() && !c.j.trim();
const sameCode = (a, b) => a.h === b.h && a.c === b.c && a.j === b.j && (a.l || []).join() === (b.l || []).join();

// ── console ─────────────────────────────────────────────────────────────
const con = { last: null, key: "", repeat: 1, warn: 0, error: 0 };
const MAX_LINES = 500;

function showEmpty() {
  if (els.con.children.length === 0)
    els.con.append(mk("div", "pg-empty", "No output yet. console.log calls, errors and the expressions you type below appear here."));
}
function updateCount() {
  const parts = [];
  if (con.error) parts.push(`${con.error} error${con.error > 1 ? "s" : ""}`);
  if (con.warn) parts.push(`${con.warn} warning${con.warn > 1 ? "s" : ""}`);
  $("console-count").textContent = parts.join(", ");
  // On a narrow screen the console is behind the Preview tab, so say it there too.
  const n = $("tab-errors");
  n.hidden = !con.error;
  roll(n, con.error);
  $("tab-preview").setAttribute("aria-label", con.error ? `Preview, ${parts[0]}` : "Preview");
}
function clearConsole() {
  els.con.replaceChildren();
  Object.assign(con, { last: null, key: "", repeat: 1, warn: 0, error: 0 });
  updateCount();
  showEmpty();
}

const pad = (n, w = 2) => String(n).padStart(w, "0");
function timeText(ts) {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

let lastLine = 0;
// level: log | info | debug | warn | error | in | res | sys | run
// where: { lang, line, col, text } of the code that is to blame, if known
function addLine({ level = "log", build, key = "", ts = Date.now(), g = 0, where = null }) {
  els.con.querySelector(".pg-empty")?.remove();
  const kind = level === "warn" || level === "error" ? level : level === "log" || level === "info" || level === "debug" ? "log" : "io";
  if (kind === "warn") con.warn++;
  if (kind === "error") con.error++;
  updateCount();
  if (key && con.last && con.key === key) {
    con.repeat++;
    let badge = con.last.querySelector(".rep");
    if (!badge) {
      badge = mk("span", "rep");
      con.last.insertBefore(badge, con.last.querySelector(".msg"));
    }
    // A loop can log thousands of times: turn the number only when it is slow enough to read.
    if (performance.now() - lastLine > 120) roll(badge, con.repeat);
    else badge.textContent = String(con.repeat);
    lastLine = performance.now();
    return;
  }
  const stick = els.con.scrollHeight - els.con.scrollTop - els.con.clientHeight < 40;
  const line = mk("div", `pg-line l-${level === "info" || level === "debug" ? "log" : level}`);
  line.dataset.lvl = kind;
  if (g) {
    line.classList.add("is-group");
    line.style.setProperty("--g", g);
  }
  line.append(mk("span", "ts", timeText(ts)));
  if (kind === "warn" || kind === "error") line.append(mk("span", "lvl", kind === "warn" ? "Warning" : "Error"));
  const msg = mk("span", "msg");
  const nodes = build();
  nodes.forEach((n) => msg.append(n));
  line.append(msg);
  if (where) {
    const b = mk("button", "where", where.text);
    b.type = "button";
    b.title = "Go to this line";
    b.addEventListener("click", () => goToCode(where));
    line.append(b);
    editors[where.lang].mark(where.line);
  }
  els.con.append(line);
  // Single lines slide in; a burst of them would only be a blur.
  if (performance.now() - lastLine > 120 || kind === "error") enter(line, { x: -10, y: 0, duration: 240 });
  lastLine = performance.now();
  con.last = key ? line : null;
  con.key = key;
  con.repeat = 1;
  while (els.con.children.length > MAX_LINES) els.con.firstChild.remove();
  if (stick) els.con.scrollTop = els.con.scrollHeight;
}

// Where in the editors does a document line belong?
let curMap = null;
function locate(line, col) {
  const m = curMap;
  if (!m || !line) return null;
  if (line >= m.jsFrom && line <= m.jsTo) {
    const n = line - m.jsFrom + 1;
    let c = col ? (line === m.jsFrom ? col - "<script>".length : col) : 0;
    // Take out what the loop limit added before this column.
    let added = 0;
    for (const cut of m.cuts) if (cut.line === n && c - added > cut.col) added += Math.min(cut.len, c - added - cut.col);
    c -= added;
    return { lang: "js", line: n, col: c, text: `JS line ${n}${c > 0 ? ":" + c : ""}` };
  }
  if (line >= m.htmlFrom && line <= m.htmlTo) return { lang: "html", line: line - m.htmlFrom + 1, col: 0, text: `HTML line ${line - m.htmlFrom + 1}` };
  if (line >= m.cssFrom && line <= m.cssTo) return { lang: "css", line: line - m.cssFrom + 1, col: 0, text: `CSS line ${line - m.cssFrom + 1}` };
  return null;
}
const mapStack = (s) => s.replace(/about:srcdoc:(\d+):(\d+)/g, (m, l, c) => locate(+l, +c)?.text || m);
let showPane = () => {}; // set by setupTabs: brings a panel forward on narrow screens
function goToCode({ lang, line, col }) {
  showPane(lang);
  editors[lang].goTo(line, col);
}

const moreText = (s) => (s.more ? ` … (${s.more} more characters)` : "");
function previewText(s, budget = 70) {
  switch (s.t) {
    case "str":
      return JSON.stringify(s.v.length > 30 ? s.v.slice(0, 30) + "…" : s.v);
    case "num":
    case "bool":
    case "sym":
    case "re":
    case "date":
    case "dom":
      return s.v;
    case "null":
      return "null";
    case "undef":
      return "undefined";
    case "fn":
      return `ƒ ${s.v}()`;
    case "circ":
      return "[Circular]";
    case "err":
      return s.v.split("\n")[0];
    case "arr":
    case "set": {
      const head = s.t === "set" ? `Set(${s.n})` : s.cls === "Array" ? `(${s.n})` : `${s.cls}(${s.n})`;
      if (!s.kids) return head + " […]";
      const [a, b] = s.t === "set" ? ["{", "}"] : ["[", "]"];
      return `${head} ${a}${joinPreview(s.kids.map((k) => previewText(k, 24)), budget, s.more)}${b}`;
    }
    case "map": {
      if (!s.kids) return `Map(${s.n}) {…}`;
      return `Map(${s.n}) {${joinPreview(s.kids.map((k) => previewText(k[0], 16) + " => " + previewText(k[1], 16)), budget, s.more)}}`;
    }
    default: {
      const head = s.cls && s.cls !== "Object" ? s.cls + " " : "";
      if (!s.kids) return head + "{…}";
      return `${head}{${joinPreview(s.kids.map((k) => k[0] + ": " + previewText(k[1], 24)), budget, s.more)}}`;
    }
  }
}
function joinPreview(items, budget, more) {
  const out = [];
  let len = 0;
  for (const it of items) {
    len += it.length + 2;
    if (len > budget) {
      out.push("…");
      more = 0;
      break;
    }
    out.push(it);
  }
  if (more) out.push("…");
  return out.join(", ");
}

function renderSer(s, top) {
  switch (s.t) {
    case "str":
      return mk("span", top ? "" : "v-str", (top ? s.v : JSON.stringify(s.v)) + moreText(s));
    case "num":
      return mk("span", "v-num", s.v);
    case "bool":
      return mk("span", "v-bool", s.v);
    case "null":
      return mk("span", "v-null", "null");
    case "undef":
      return mk("span", "v-null", "undefined");
    case "sym":
      return mk("span", "v-sym", s.v);
    case "fn":
      return mk("span", "v-fn", `ƒ ${s.v}()`);
    case "circ":
      return mk("span", "v-circ", "[Circular]");
    case "re":
    case "date":
      return mk("span", "v-str", s.v);
    case "dom":
      return mk("span", "v-key", s.v);
    case "err":
      return mk("span", "", mapStack(s.v));
    default:
      return tree(s);
  }
}
function tree(s) {
  const label = previewText(s);
  if (s.collapsed || !s.kids || !s.kids.length) return mk("span", "", label);
  const d = mk("details", "pg-tree");
  d.append(mk("summary", "", label));
  d.addEventListener("toggle", () => {
    if (!d.open || d.dataset.built) return;
    d.dataset.built = "1";
    const ul = mk("ul", "kids");
    s.kids.forEach((k, i) => {
      const li = mk("li");
      if (s.t === "obj") li.append(mk("span", "v-key", k[0]), ": ", renderSer(k[1], false));
      else if (s.t === "arr") li.append(mk("span", "v-key", String(i)), ": ", renderSer(k, false));
      else if (s.t === "map") li.append(renderSer(k[0], false), " => ", renderSer(k[1], false));
      else li.append(renderSer(k, false));
      ul.append(li);
    });
    if (s.more) ul.append(mk("li", "more", `… ${s.more} more`));
    d.append(ul);
  });
  return d;
}

function renderTable(d) {
  const wrap = mk("div", "pg-table-wrap");
  const table = mk("table", "pg-table");
  const tr = mk("tr");
  d.head.forEach((h) => tr.append(mk("th", "", h)));
  const thead = mk("thead");
  thead.append(tr);
  table.append(thead);
  const body = mk("tbody");
  d.rows.forEach((r) => {
    const row = mk("tr");
    r.forEach((cell) => row.append(mk("td", "", cell)));
    body.append(row);
  });
  table.append(body);
  wrap.append(table);
  return wrap;
}

// Messages from the preview iframe.
let runId = 0;
const pending = new Map();
window.addEventListener("message", (e) => {
  if (e.source !== els.frame.contentWindow) return;
  const d = e.data;
  if (!d || d.__pg !== true || d.run !== runId) return;
  switch (d.kind) {
    case "log":
      addLine({
        level: d.level,
        key: d.level + "|" + d.g + "|" + JSON.stringify(d.args).slice(0, 2000),
        ts: d.ts,
        g: d.g,
        build: () => d.args.map((a) => renderSer(a, true)),
      });
      break;
    case "table":
      addLine({ level: "log", build: () => [renderTable(d)] });
      break;
    case "clear":
      clearConsole();
      break;
    case "scroll":
      scroll = { x: d.x, y: d.y };
      break;
    case "error": {
      // The loop limit names its line in the message; an unhandled rejection has it in the stack.
      const loop = /^(?:Uncaught Error: )?Stopped a loop .* on JS line (\d+)\./.exec(d.text);
      const at = /about:srcdoc:(\d+):(\d+)/.exec(d.text);
      const where = loop ? { lang: "js", line: +loop[1], col: 1, text: `JS line ${loop[1]}` } : locate(d.line, d.col) || (at && locate(+at[1], +at[2]));
      addLine({ level: "error", key: "error|" + d.text + "|" + (where?.text || ""), where, build: () => [mk("span", "", mapStack(d.text))] });
      break;
    }
    case "evalack":
      clearTimeout(pending.get(d.id));
      break;
    case "eval":
      pending.delete(d.id);
      if (d.ok) addLine({ level: "res", build: () => [mk("span", "v-null", "← "), renderSer(d.val, false)] });
      else
        addLine({
          level: "error",
          build: () => [d.val.t === "err" ? mk("span", "", d.val.v.split("\n")[0]) : renderSer(d.val, true)],
        });
      break;
  }
});

let evalSeq = 0;
function evaluate(code) {
  addLine({ level: "in", build: () => [mk("span", "", "> " + code)] });
  const id = ++evalSeq;
  const timer = setTimeout(() => {
    pending.delete(id);
    addLine({ level: "error", build: () => [mk("span", "", "The preview did not respond. Run the code again, then retry.")] });
  }, 2500);
  pending.set(id, timer);
  els.frame.contentWindow?.postMessage({ __pgEval: true, id, code }, "*");
}

// ── run ─────────────────────────────────────────────────────────────────
let scroll = { x: 0, y: 0 }; // where the preview was scrolled to
let ran = null; // the code in the preview
let autoTimer = 0;
let saveTimer = 0;
let t0 = 0;
const CHIPS = ["html", "css", "js"];

function setChip(which, isDirty) {
  const chip = $("chip-" + which);
  if (!chip) return;
  const was = chip.classList.contains("dirty");
  chip.textContent = isDirty ? "edited" : "synced";
  chip.classList.toggle("dirty", isDirty);
  // The editors whose changes have just reached the preview.
  if (was && !isDirty) flash(chip);
}
function persist() {
  clearTimeout(saveTimer);
  lsSet(LS_KEY, getCode());
}

// A loop with no exit would freeze the tab, so auto-run waits for a manual Run.
const LOOP_RISK = /\bwhile\s*\(\s*(?:true|1|!0)\s*\)|\bfor\s*\(\s*;\s*;\s*\)/;
function riskyLoop(js) {
  return LOOP_RISK.test(js) && !/\b(?:break|return|await|requestAnimationFrame)\b/.test(js);
}
function autoRun() {
  if (riskyLoop(editors.js.value)) {
    addLine({
      level: "sys",
      key: "sys|loop",
      build: () => [mk("span", "", "Auto-run paused: the script has a loop that may never end. Press Run to run it anyway.")],
    });
    return;
  }
  if (restyle()) return;
  run({ limit: 2 });
}

/** Only the CSS changed: swap it in the running page, which keeps its state. */
function restyle() {
  const now = getCode();
  if (!ran || ran.id !== runId || !ran.loaded || ran.c === now.c || !sameCode({ ...ran, c: "" }, { ...now, c: "" })) return false;
  els.frame.contentWindow.postMessage({ __pgCss: true, css: now.c }, "*");
  ran.c = now.c;
  els.info.textContent = "Styles updated";
  CHIPS.forEach((w) => setChip(w, false));
  persist();
  return true;
}

function onEdit(which) {
  setChip(which, true);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, 400);
  clearTimeout(autoTimer);
  if (prefs.auto) autoTimer = setTimeout(autoRun, 800);
}

function run({ limit = 5 } = {}) {
  clearTimeout(autoTimer);
  const id = ++runId;
  const { html, map } = buildDocument({ preview: true, runId: id, limit });
  curMap = map;
  ran = { ...getCode(), id, loaded: false };
  CHIPS.forEach((w) => editors[w].mark(null));
  if (!prefs.keepLogs) clearConsole();
  else if (els.con.querySelector(".pg-line")) {
    addLine({ level: "run", build: () => [mk("span", "", "Ran at " + timeText(Date.now()))] });
  }
  pending.forEach((t) => clearTimeout(t));
  pending.clear();
  t0 = performance.now();
  els.info.textContent = "Running";
  CHIPS.forEach((w) => setChip(w, false));
  persist();
  lsSet(LS_RUNNING, true);
  els.frame.srcdoc = html;
}
const doneRunning = () => {
  try {
    localStorage.removeItem(LS_RUNNING);
  } catch (e) {}
};
els.frame.addEventListener("load", () => {
  doneRunning();
  if (ran) ran.loaded = true;
  if (t0) els.info.textContent = `Ran in ${Math.max(1, Math.round(performance.now() - t0))} ms`;
});

// ── share links ─────────────────────────────────────────────────────────
function bytesToB64url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlToBytes(str) {
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "===".slice((b64.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
const b64urlEncode = (s) => bytesToB64url(new TextEncoder().encode(s));
const b64urlDecode = (s) => new TextDecoder().decode(b64urlToBytes(s));

async function deflate(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
async function inflate(bytes) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > 4_000_000) {
      reader.cancel();
      throw new Error("Shared code is too large");
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let o = 0;
  chunks.forEach((c) => {
    all.set(c, o);
    o += c.length;
  });
  return new TextDecoder().decode(all);
}

async function shareUrl() {
  const c = getCode();
  const payload = { h: c.h, c: c.c, j: c.j };
  if (c.l.length) payload.l = c.l;
  const json = JSON.stringify(payload);
  const base = location.href.split("#")[0];
  if (typeof CompressionStream === "function") {
    try {
      return `${base}#z=${bytesToB64url(await deflate(json))}`;
    } catch (e) {}
  }
  return `${base}#code=${b64urlEncode(json)}`;
}

// Returns normalised code, {error: true} for an unreadable link, or null.
async function readShared() {
  const hash = location.hash;
  try {
    if (hash.startsWith("#z=")) return normalise(JSON.parse(await inflate(b64urlToBytes(hash.slice(3)))));
    const m = /#code=([A-Za-z0-9\-_]+)/.exec(hash);
    if (m) return normalise(JSON.parse(b64urlDecode(m[1])));
    if (hash.startsWith("#code=")) throw new Error("unreadable");
  } catch (e) {
    return { error: true };
  }
  return null;
}

function flashBtn(id, msg) {
  const btn = $(id);
  const label = btn?.querySelector(".pg-label");
  if (!label) return;
  if (label.dataset.orig === undefined) label.dataset.orig = label.textContent;
  label.textContent = msg;
  clearTimeout(btn._t);
  btn._t = setTimeout(() => (label.textContent = label.dataset.orig), 1400);
}

async function copyShareLink() {
  const url = await shareUrl();
  let copied = false;
  try {
    await navigator.clipboard.writeText(url);
    copied = true;
  } catch (e) {}
  const long = url.length > 8000;
  let msg = copied ? "Link copied." : "Your browser blocked copying. Select the link below and copy it.";
  if (long)
    msg += ` The link is ${url.length.toLocaleString()} characters long. Some chat apps and servers cut links this long, so download the file to share it instead.`;
  notify(msg, { warn: long, input: copied ? "" : url, timeout: long || !copied ? 0 : 5000 });
  flashBtn("copy-link-btn", copied ? "Copied" : "See below");
}

function downloadStandalone() {
  const blob = new Blob([buildDocument({ preview: false }).html], { type: "text/html" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "playground-export.html";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  flashBtn("download-btn", "Saved");
}

// The new tab shows the page inside its own sandboxed frame, so shared code
// never runs with this site's origin (and its saved data).
function openInTab() {
  const inner = buildDocument({ preview: false }).html.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const wrapper =
    '<!doctype html><meta charset="utf-8"><title>Playground preview</title>' +
    "<style>html,body{margin:0;height:100%}iframe{display:block;width:100%;height:100%;border:0}</style>" +
    `<iframe sandbox="allow-scripts allow-modals allow-forms allow-popups" srcdoc="${inner}"></iframe>`;
  const url = URL.createObjectURL(new Blob([wrapper], { type: "text/html" }));
  const w = window.open(url, "_blank");
  if (!w) notify("The browser blocked the new tab. Allow pop-ups for this page and try again.", { warn: true });
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// ── notice, dialog, popovers ────────────────────────────────────────────
const noticeEl = $("pg-notice");
let noticeTimer = 0;
function hideNotice() {
  clearTimeout(noticeTimer);
  noticeEl.hidden = true;
  noticeEl.replaceChildren();
}
function notify(text, { actions = [], warn = false, input = "", timeout = 8000 } = {}) {
  clearTimeout(noticeTimer);
  noticeEl.replaceChildren();
  noticeEl.classList.toggle("is-warn", warn);
  noticeEl.append(mk("span", "pg-notice-text", text));
  let field = null;
  if (input) {
    field = mk("input");
    field.readOnly = true;
    field.value = input;
    field.setAttribute("aria-label", "Link to copy");
    field.addEventListener("focus", () => field.select());
    noticeEl.append(field);
  }
  actions.forEach((a) => {
    const b = mk("button", "btn pg-btn", a.label);
    b.type = "button";
    b.addEventListener("click", () => {
      hideNotice();
      a.run();
    });
    noticeEl.append(b);
  });
  const x = mk("button", "btn pg-btn pg-icon");
  x.type = "button";
  x.setAttribute("aria-label", "Dismiss message");
  x.innerHTML = '<i data-lucide="x"></i>';
  x.addEventListener("click", hideNotice);
  noticeEl.append(x);
  noticeEl.hidden = false;
  icons();
  if (field) field.focus();
  if (timeout) noticeTimer = setTimeout(hideNotice, timeout);
}

function ask({ title, body = "", ok = "OK", input = null }) {
  const dlg = $("pg-dialog");
  if (typeof dlg.showModal !== "function") {
    return Promise.resolve(input !== null ? prompt(title, input) : confirm(`${title}\n${body}`));
  }
  return new Promise((resolve) => {
    const field = $("pg-dialog-input");
    $("pg-dialog-title").textContent = title;
    $("pg-dialog-body").textContent = body;
    $("pg-dialog-body").hidden = !body;
    $("pg-dialog-ok").textContent = ok;
    field.hidden = input === null;
    field.value = input ?? "";
    field.setAttribute("aria-label", title);
    const ac = new AbortController();
    const { signal } = ac;
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      ac.abort();
      if (dlg.open) dlg.close();
      resolve(value);
    };
    $("pg-dialog-cancel").addEventListener("click", () => done(null), { signal });
    $("pg-dialog-form").addEventListener(
      "submit",
      (e) => {
        e.preventDefault();
        done(input !== null ? field.value.trim() || null : true);
      },
      { signal },
    );
    dlg.addEventListener("cancel", () => done(null), { signal });
    dlg.addEventListener("close", () => done(null), { signal });
    dlg.showModal();
    if (input !== null) {
      field.focus();
      field.select();
    }
  });
}

const pops = [];
function placePop(panel) {
  panel.style.transform = "";
  const r = panel.getBoundingClientRect();
  let shift = 0;
  if (r.right > innerWidth - 8) shift = innerWidth - 8 - r.right;
  if (r.left + shift < 8) shift = 8 - r.left;
  if (shift) panel.style.transform = `translateX(${Math.round(shift)}px)`;
}
function setupPop(btn, panel, onOpen) {
  const close = () => {
    panel.hidden = true;
    btn.setAttribute("aria-expanded", "false");
  };
  const open = () => {
    pops.forEach((p) => p.close());
    panel.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    placePop(panel);
    onOpen?.();
  };
  btn.addEventListener("click", () => (panel.hidden ? open() : close()));
  pops.push({ btn, panel, close });
}
document.addEventListener("click", (e) => {
  pops.forEach((p) => {
    if (!p.panel.hidden && !p.panel.contains(e.target) && !p.btn.contains(e.target)) p.close();
  });
  const menu = $("pg-actions");
  if (menu.classList.contains("is-open") && !menu.contains(e.target) && !$("more-btn").contains(e.target)) closeMenu();
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  pops.forEach((p) => {
    if (!p.panel.hidden) {
      p.close();
      p.btn.focus();
    }
  });
  if ($("pg-actions").classList.contains("is-open")) {
    closeMenu();
    $("more-btn").focus();
  }
});
function closeMenu() {
  $("pg-actions").classList.remove("is-open");
  $("more-btn").setAttribute("aria-expanded", "false");
}

// ── replacing the code (templates, snippets, import, clear, share) ──────
function applyCode(code) {
  const c = normalise(code);
  scroll = { x: 0, y: 0 };
  editors.html.value = c.h;
  editors.css.value = c.c;
  editors.js.value = c.j;
  state.libs = c.l;
  renderLibs();
}
function recoverable(cur) {
  const strip = (c) => ({ ...c, l: c.l || [] });
  if (Object.values(TEMPLATES).some((t) => sameCode(strip(t), cur))) return true;
  return lsGet(LS_SNIPS, []).some((s) => sameCode(strip(normalise(s)), cur));
}
async function confirmReplace(what) {
  const cur = getCode();
  if (isEmptyCode(cur) || recoverable(cur)) return true;
  return !!(await ask({
    title: "Replace your code?",
    body: `${what} You can undo this straight afterwards.`,
    ok: "Replace",
  }));
}
function setCode(code, { message = "", undo = true } = {}) {
  const prev = getCode();
  applyCode(code);
  run();
  if (undo && !isEmptyCode(prev) && !sameCode(prev, getCode())) {
    lsSet(LS_BACKUP, prev);
    refreshBackup();
    notify(message || "Code replaced.", { actions: [{ label: "Undo", run: () => setCode(prev, { undo: false }) }], timeout: 15000 });
  } else if (message) notify(message);
}

// ── libraries ───────────────────────────────────────────────────────────
function updateLibsCount() {
  const n = state.libs.length;
  const b = $("libs-count");
  b.hidden = n === 0;
  b.textContent = String(n);
}
function renderLibs() {
  const ul = $("libs-list");
  ul.replaceChildren();
  LIBS.forEach((lib) => {
    const li = mk("li");
    const label = mk("label");
    const cb = mk("input");
    cb.type = "checkbox";
    cb.checked = state.libs.includes(lib.id);
    cb.addEventListener("change", () => {
      state.libs = LIBS.map((x) => x.id).filter((id) => (id === lib.id ? cb.checked : state.libs.includes(id)));
      updateLibsCount();
      onEdit("html");
    });
    const text = mk("span");
    text.append(lib.name, mk("small", "", lib.note));
    label.append(cb, text);
    li.append(label);
    ul.append(li);
  });
  updateLibsCount();
}

// ── snippets ────────────────────────────────────────────────────────────
function refreshBackup() {
  const b = lsGet(LS_BACKUP);
  $("restore-backup").hidden = !(b && !isEmptyCode(normalise(b)));
}
function renderSnips() {
  refreshBackup();
  const list = lsGet(LS_SNIPS, []);
  const ul = $("snip-list");
  ul.replaceChildren();
  $("snip-empty").hidden = list.length > 0;
  const count = $("snip-count");
  count.hidden = list.length === 0;
  count.textContent = String(list.length);
  list.forEach((sn) => {
    const li = mk("li");
    const load = mk("button", "pg-snip-load");
    load.type = "button";
    load.append(mk("span", "pg-snip-name", sn.name), mk("small", "", new Date(sn.t).toLocaleDateString()));
    load.addEventListener("click", async () => {
      if (!(await confirmReplace(`This replaces the editors with "${sn.name}".`))) return;
      setCode(sn, { message: `Loaded "${sn.name}".` });
    });
    const ren = mk("button", "btn pg-btn pg-icon");
    ren.type = "button";
    ren.setAttribute("aria-label", `Rename ${sn.name}`);
    ren.title = "Rename";
    ren.innerHTML = '<i data-lucide="pencil"></i>';
    ren.addEventListener("click", async () => {
      const name = await ask({ title: "Rename snippet", ok: "Rename", input: sn.name });
      if (!name) return;
      const all = lsGet(LS_SNIPS, []);
      const hit = all.find((x) => x.id === sn.id);
      if (hit) hit.name = name;
      lsSet(LS_SNIPS, all);
      renderSnips();
    });
    const del = mk("button", "btn pg-btn pg-icon");
    del.type = "button";
    del.setAttribute("aria-label", `Delete ${sn.name}`);
    del.title = "Delete";
    del.innerHTML = '<i data-lucide="trash-2"></i>';
    del.addEventListener("click", async () => {
      const yes = await ask({ title: "Delete snippet?", body: `"${sn.name}" will be removed from this browser.`, ok: "Delete" });
      if (!yes) return;
      lsSet(LS_SNIPS, lsGet(LS_SNIPS, []).filter((x) => x.id !== sn.id));
      renderSnips();
    });
    li.append(load, ren, del);
    ul.append(li);
  });
  icons();
}
function saveSnippet(name) {
  const all = lsGet(LS_SNIPS, []);
  const code = getCode();
  const clean = name.trim() || `Snippet ${all.length + 1}`;
  const same = all.find((s) => s.name.toLowerCase() === clean.toLowerCase());
  if (same) Object.assign(same, code, { t: Date.now() });
  else if (all.length >= 50) {
    notify("You have 50 snippets, the limit. Delete one first.", { warn: true });
    return false;
  } else all.unshift({ id: Date.now().toString(36), name: clean, t: Date.now(), ...code });
  if (!lsSet(LS_SNIPS, all)) {
    notify("The browser has no room left to store this snippet.", { warn: true });
    return false;
  }
  renderSnips();
  notify(same ? `Updated "${clean}".` : `Saved "${clean}".`);
  return true;
}

// ── import ──────────────────────────────────────────────────────────────
function splitHtml(src) {
  const doc = new DOMParser().parseFromString(src, "text/html");
  const css = [];
  const js = [];
  const keep = [];
  const libs = new Set();
  doc.querySelectorAll("style").forEach((s) => {
    css.push(s.textContent.trim());
    s.remove();
  });
  doc.querySelectorAll("script").forEach((s) => {
    const url = s.getAttribute("src");
    const type = (s.getAttribute("type") || "").toLowerCase();
    if (url) {
      const lib = LIBS.find((l) => l.js === url);
      if (lib) libs.add(lib.id);
      else keep.push(s.outerHTML);
    } else if (!type || type === "module" || type.includes("javascript")) js.push(s.textContent.trim());
    else keep.push(s.outerHTML);
    s.remove();
  });
  doc.querySelectorAll('link[rel~="stylesheet"]').forEach((l) => {
    const lib = LIBS.find((x) => x.css === l.getAttribute("href"));
    if (lib) libs.add(lib.id);
    else keep.push(l.outerHTML);
    l.remove();
  });
  return {
    h: (keep.join("\n") + "\n" + doc.body.innerHTML.trim()).trim(),
    c: css.filter(Boolean).join("\n\n"),
    j: js.filter(Boolean).join("\n\n"),
    l: [...libs],
  };
}
async function importFiles(fileList) {
  const files = [...fileList];
  const big = files.filter((f) => f.size > 1_000_000);
  if (big.length) notify(`${big.map((f) => f.name).join(", ")} is over 1 MB and was skipped.`, { warn: true });
  const usable = files.filter((f) => f.size <= 1_000_000);
  if (!usable.length) return;
  const next = getCode();
  for (const f of usable) {
    const text = await f.text();
    const name = f.name.toLowerCase();
    if (name.endsWith(".css")) next.c = text;
    else if (/\.m?js$/.test(name)) next.j = text;
    else Object.assign(next, splitHtml(text));
  }
  if (!(await confirmReplace("Importing replaces the code in the editors."))) return;
  setCode(next, { message: `Imported ${usable.map((f) => f.name).join(", ")}.` });
}

// ── layout: splitter, tabs, device width, fullscreen ────────────────────
const isCol = () => els.grid.dataset.layout === "col";
function applySplit() {
  const sp = $("pg-split");
  els.grid.style.setProperty("--pg-split", prefs.split + "%");
  els.grid.style.setProperty("--pg-split-h", prefs.splitH + "%");
  sp.setAttribute("aria-orientation", isCol() ? "horizontal" : "vertical");
  sp.setAttribute("aria-valuenow", String(Math.round(isCol() ? prefs.splitH : prefs.split)));
}
function setupSplit() {
  const sp = $("pg-split");
  let dragging = false;
  const set = (pct) => {
    pct = Math.min(80, Math.max(20, pct));
    if (isCol()) prefs.splitH = pct;
    else prefs.split = pct;
    applySplit();
  };
  const cur = () => (isCol() ? prefs.splitH : prefs.split);
  sp.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    sp.setPointerCapture(e.pointerId);
    dragging = true;
    els.grid.classList.add("is-drag");
    sp.classList.add("is-drag");
  });
  sp.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const r = els.grid.getBoundingClientRect();
    set(isCol() ? ((e.clientY - r.top - 7) / r.height) * 100 : ((e.clientX - r.left - 7) / r.width) * 100);
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    els.grid.classList.remove("is-drag");
    sp.classList.remove("is-drag");
    savePrefs();
  };
  sp.addEventListener("pointerup", end);
  sp.addEventListener("pointercancel", end);
  sp.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 10 : 2;
    const back = isCol() ? "ArrowUp" : "ArrowLeft";
    const fwd = isCol() ? "ArrowDown" : "ArrowRight";
    if (e.key === back) set(cur() - step);
    else if (e.key === fwd) set(cur() + step);
    else if (e.key === "Home") set(20);
    else if (e.key === "End") set(80);
    else return;
    e.preventDefault();
    savePrefs();
  });
  sp.addEventListener("dblclick", () => {
    set(isCol() ? 45 : 50);
    savePrefs();
  });
}

function setupTabs() {
  const tabs = [...document.querySelectorAll(".pg-tab")];
  const mq = matchMedia("(max-width: 899px)");
  showPane = (name) => mq.matches && select(name);
  const select = (name, focus) => {
    els.grid.dataset.tab = name;
    tabs.forEach((t) => {
      const on = t.dataset.tab === name;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
    });
    Object.values(editors).forEach((ed) => ed.syncScroll());
  };
  tabs.forEach((t) => t.addEventListener("click", () => select(t.dataset.tab)));
  $("pg-tabs").addEventListener("keydown", (e) => {
    const i = tabs.findIndex((t) => t.getAttribute("aria-selected") === "true");
    let n = -1;
    if (e.key === "ArrowRight") n = (i + 1) % tabs.length;
    else if (e.key === "ArrowLeft") n = (i + tabs.length - 1) % tabs.length;
    else if (e.key === "Home") n = 0;
    else if (e.key === "End") n = tabs.length - 1;
    if (n < 0) return;
    e.preventDefault();
    select(tabs[n].dataset.tab, true);
  });
  const sync = () => {
    ["html", "css", "js", "preview"].forEach((k) => {
      const pane = $("pane-" + k);
      pane.setAttribute("role", mq.matches ? "tabpanel" : "group");
      pane.setAttribute("aria-labelledby", (mq.matches ? "tab-" : "name-") + k);
    });
    Object.values(editors).forEach((ed) => ed.syncScroll());
  };
  mq.addEventListener("change", sync);
  sync();
}

function setDevice(w) {
  prefs.device = w;
  document.querySelectorAll("#pg-device [data-w]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.w === w)));
  $("pg-frame-wrap").dataset.device = { fit: "fit", 375: "phone", 768: "tablet", 1280: "desktop" }[w] || "fit";
  els.frame.style.setProperty("--pg-w", w === "fit" ? "100%" : w + "px");
  savePrefs();
}
function setLayout(layout) {
  prefs.layout = layout;
  const col = layout === "col";
  if (col) els.grid.dataset.layout = "col";
  else delete els.grid.dataset.layout;
  const b = $("layout-btn");
  b.setAttribute("aria-pressed", String(col));
  b.title = col ? "Put editors beside the preview" : "Stack editors above the preview";
  applySplit();
  savePrefs();
}
function setConsoleOpen(open) {
  prefs.conOpen = open;
  $("console-box").classList.toggle("is-closed", !open);
  const b = $("console-toggle");
  b.setAttribute("aria-expanded", String(open));
  b.setAttribute("aria-label", open ? "Hide console" : "Show console");
  b.title = open ? "Hide console" : "Show console";
  b.style.transform = open ? "" : "rotate(180deg)";
  savePrefs();
}
function setFilter(f) {
  prefs.filter = f;
  els.con.dataset.filter = f;
  document.querySelectorAll("#console-filter [data-filter]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.filter === f)));
  savePrefs();
}

// ── boot ────────────────────────────────────────────────────────────────
function wire() {
  $("run-btn").addEventListener("click", () => run());
  $("reload-btn").addEventListener("click", () => run());
  $("clear-btn").addEventListener("click", () => setCode({ h: "", c: "", j: "", l: [] }, { message: "Cleared the editors." }));
  $("download-btn").addEventListener("click", downloadStandalone);
  $("copy-link-btn").addEventListener("click", copyShareLink);
  $("newtab-btn").addEventListener("click", openInTab);
  $("console-clear-btn").addEventListener("click", clearConsole);
  $("layout-btn").addEventListener("click", () => setLayout(isCol() ? "row" : "col"));

  $("autorun-toggle").addEventListener("change", (e) => {
    prefs.auto = e.target.checked;
    savePrefs();
    if (prefs.auto && CHIPS.some((w) => $("chip-" + w).classList.contains("dirty"))) autoRun();
    else clearTimeout(autoTimer);
  });
  $("keep-logs").addEventListener("change", (e) => {
    prefs.keepLogs = e.target.checked;
    savePrefs();
  });
  $("show-times").addEventListener("change", (e) => {
    prefs.times = e.target.checked;
    els.con.dataset.times = prefs.times ? "on" : "off";
    savePrefs();
  });
  $("console-toggle").addEventListener("click", () => setConsoleOpen(!prefs.conOpen));
  $("console-filter").addEventListener("click", (e) => {
    const b = e.target.closest("[data-filter]");
    if (b) setFilter(b.dataset.filter);
  });
  $("pg-device").addEventListener("click", (e) => {
    const b = e.target.closest("[data-w]");
    if (b) setDevice(b.dataset.w);
  });

  $("more-btn").addEventListener("click", () => {
    const menu = $("pg-actions");
    const open = !menu.classList.contains("is-open");
    pops.forEach((p) => p.close());
    menu.classList.toggle("is-open", open);
    $("more-btn").setAttribute("aria-expanded", String(open));
  });
  $("pg-actions").addEventListener("click", (e) => {
    if (e.target.closest("button") && e.target.closest("button").id !== "help-btn") closeMenu();
  });
  setupPop($("libs-btn"), $("libs-pop"));
  setupPop($("snip-btn"), $("snip-pop"), () => $("snip-name").focus());
  $("restore-backup").addEventListener("click", () => {
    const b = lsGet(LS_BACKUP);
    if (b) setCode(b, { message: "Restored the code from before the last replace." });
    $("snip-pop").hidden = true;
    $("snip-btn").setAttribute("aria-expanded", "false");
  });
  setupPop($("help-btn"), $("help-pop"));
  $("help-btn").addEventListener("click", closeMenu);

  $("snip-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $("snip-name");
    if (saveSnippet(input.value)) input.value = "";
  });

  $("tpl-select").addEventListener("change", async (e) => {
    const key = e.target.value;
    const label = e.target.selectedOptions[0]?.textContent || key;
    e.target.value = "";
    if (!key || !TEMPLATES[key]) return;
    if (!(await confirmReplace(`This replaces the editors with the "${label}" starter.`))) return;
    setCode({ ...TEMPLATES[key], l: [] }, { message: `Loaded the "${label}" starter.` });
  });

  $("import-btn").addEventListener("click", () => $("import-file").click());
  $("import-file").addEventListener("change", (e) => {
    importFiles(e.target.files);
    e.target.value = "";
  });
  let depth = 0;
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes("Files");
  const drop = $("pg-drop");
  els.grid.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth++;
    drop.hidden = false;
  });
  els.grid.addEventListener("dragover", (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  els.grid.addEventListener("dragleave", (e) => {
    if (!hasFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (!depth) drop.hidden = true;
  });
  els.grid.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth = 0;
    drop.hidden = true;
    importFiles(e.dataTransfer.files);
  });

  // Console input: evaluate in the preview, Up/Down recall earlier lines.
  const evalInput = $("pg-eval");
  const hist = [];
  let at = 0;
  $("eval-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const code = evalInput.value.trim();
    if (!code) return;
    if (hist[hist.length - 1] !== code) hist.push(code);
    at = hist.length;
    evalInput.value = "";
    evaluate(code);
  });
  evalInput.addEventListener("keydown", (e) => {
    if (e.key === "ArrowUp" && at > 0) {
      e.preventDefault();
      evalInput.value = hist[--at];
    } else if (e.key === "ArrowDown" && at < hist.length) {
      e.preventDefault();
      evalInput.value = ++at < hist.length ? hist[at] : "";
    }
  });

  // Run and download shortcuts work anywhere inside the playground.
  document.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || !e.target.closest?.(".pg-wrap")) return;
    if (e.key === "Enter") {
      e.preventDefault();
      run();
    } else if ((e.key === "s" || e.key === "S") && !e.shiftKey) {
      e.preventDefault();
      downloadStandalone();
    }
  });

  const fsBtn = $("fullscreen-btn");
  const pv = $("pane-preview");
  fsBtn.addEventListener("click", async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await pv.requestFullscreen();
    } catch (err) {
      notify("Your browser did not allow full screen.", { warn: true });
    }
  });
  document.addEventListener("fullscreenchange", () => {
    const on = document.fullscreenElement === pv;
    fsBtn.setAttribute("aria-label", on ? "Exit full screen" : "Full screen preview");
    fsBtn.title = on ? "Exit full screen" : "Full screen preview";
  });

  window.addEventListener("pagehide", () => {
    persist();
    doneRunning();
  });
  window.addEventListener("hashchange", loadSharedFromHash);
}

async function loadSharedFromHash() {
  const shared = await readShared();
  if (!shared) return;
  history.replaceState(null, "", location.pathname + location.search);
  if (shared.error) {
    notify("That link could not be read, so the editors were left as they are.", { warn: true });
    return;
  }
  const prev = getCode();
  const keep = !isEmptyCode(prev) && !sameCode(prev, shared) ? prev : null;
  setCode(shared, { undo: false });
  if (keep) {
    lsSet(LS_BACKUP, keep);
    notify("Loaded the code from a shared link. Your previous code is kept.", {
      actions: [{ label: "Restore my previous code", run: () => setCode(keep, { undo: false }) }],
      timeout: 0,
    });
  } else notify("Loaded the code from a shared link.");
}

async function boot() {
  CHIPS.forEach((w) => {
    editors[w] = new Editor(w, onEdit);
  });

  const saved = lsGet(LS_KEY);
  const shared = await readShared();
  const savedCode = saved ? normalise(saved) : null;
  let message = null;
  if (shared && !shared.error) {
    applyCode(shared);
    if (savedCode && !isEmptyCode(savedCode) && !sameCode(savedCode, shared)) {
      lsSet(LS_BACKUP, savedCode);
      message = [
        "Loaded the code from a shared link. Your previous code is kept.",
        { actions: [{ label: "Restore my previous code", run: () => setCode(savedCode, { undo: false }) }], timeout: 0 },
      ];
    } else message = ["Loaded the code from a shared link."];
    history.replaceState(null, "", location.pathname + location.search);
  } else {
    applyCode(savedCode || { ...TEMPLATES.hello, l: [] });
    if (shared && shared.error) message = ["That link could not be read, so your own code was loaded.", { warn: true }];
    if (location.hash.startsWith("#z=") || location.hash.startsWith("#code=")) history.replaceState(null, "", location.pathname + location.search);
  }

  // preferences -> controls
  $("autorun-toggle").checked = prefs.auto;
  $("keep-logs").checked = prefs.keepLogs;
  $("show-times").checked = prefs.times;
  els.con.dataset.times = prefs.times ? "on" : "off";
  setFilter(prefs.filter);
  setDevice(prefs.device);
  setLayout(prefs.layout === "col" ? "col" : "row");
  setConsoleOpen(prefs.conOpen);

  wire();
  setupSplit();
  setupTabs();
  renderSnips();
  showEmpty();
  $("year").textContent = new Date().getFullYear();
  const hung = lsGet(LS_RUNNING);
  if (hung) {
    // The last run froze or crashed the page. Running it again would lock the
    // reader out of their own code.
    doneRunning();
    els.info.textContent = "Not run";
    message ??= ["Your code did not finish starting last time, so it was opened without running. Check it for a loop that never ends, then press Run.", { warn: true, timeout: 0 }];
  } else run({ limit: 2 });
  icons();
  if (message) notify(message[0], message[1] || {});
}

boot();
