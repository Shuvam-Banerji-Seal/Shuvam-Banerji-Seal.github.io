// Markdown for model output: marked (CDN) + an allow-list sanitiser, code blocks
// with copy buttons, highlight.js and KaTeX loaded only when a reply needs them.
// Model output is untrusted: nothing from it reaches the DOM unsanitised, remote
// images are never fetched, and links open in a new tab with rel=noopener.

const MARKED_SRC = "https://cdn.jsdelivr.net/npm/marked@12.0.2/marked.min.js";
const HLJS_SRC = "https://cdn.jsdelivr.net/npm/@highlightjs/cdn-assets@11.10.0/highlight.min.js";
const KATEX_SRC = "https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js";
const KATEX_CSS = "https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css";

const loaded = new Map();

function loadScript(src) {
  if (loaded.has(src)) return loaded.get(src);
  const p = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      loaded.delete(src);
      reject(new Error("Could not load " + src));
    };
    document.head.appendChild(s);
  });
  loaded.set(src, p);
  return p;
}

function loadCss(href) {
  if (document.querySelector(`link[href="${href}"]`)) return;
  const l = document.createElement("link");
  l.rel = "stylesheet";
  l.href = href;
  document.head.appendChild(l);
}

export function ensureMarked() {
  if (window.marked) return Promise.resolve();
  return loadScript(MARKED_SRC).catch(() => {});
}

function ensureHljs() {
  if (window.hljs) return Promise.resolve();
  return loadScript(HLJS_SRC).catch(() => {});
}

function ensureKatex() {
  loadCss(KATEX_CSS);
  if (window.katex) return Promise.resolve();
  return loadScript(KATEX_SRC).catch(() => {});
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// ------------------------------------------------------------------ math

function protectMath(text, bag) {
  const put = (tex, display) => {
    bag.push({ tex, display });
    return `@@MATH${bag.length - 1}@@`;
  };
  const parts = text.split(/(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]+`)/);
  return parts
    .map((seg, i) => {
      if (i % 2) return seg;
      return seg
        .replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => put(t.trim(), true))
        .replace(/\\\[([\s\S]+?)\\\]/g, (_, t) => put(t.trim(), true))
        .replace(/\\\(([\s\S]+?)\\\)/g, (_, t) => put(t.trim(), false))
        .replace(/(^|[^\\$\w])\$([^\s$](?:[^$\n]*?[^\s$])?)\$(?![\d\w])/g, (m, pre, t) => pre + put(t, false));
    })
    .join("");
}

function restoreMath(html, bag) {
  return html.replace(/@@MATH(\d+)@@/g, (m, n) => {
    const item = bag[Number(n)];
    if (!item) return m;
    const tex = escapeHtml(item.tex);
    return item.display
      ? `<div class="math math-display" data-tex="${tex}">$$${tex}$$</div>`
      : `<span class="math" data-tex="${tex}">$${tex}$</span>`;
  });
}

export async function typesetMath(root) {
  const nodes = [...root.querySelectorAll(".math[data-tex]:not([data-done])")];
  if (!nodes.length) return;
  await ensureKatex();
  if (!window.katex) return;
  for (const el of nodes) {
    try {
      window.katex.render(el.dataset.tex, el, {
        displayMode: el.classList.contains("math-display"),
        throwOnError: false,
        output: "htmlAndMathml",
      });
      el.dataset.done = "1";
    } catch {}
  }
}

// ------------------------------------------------------------- sanitiser

const ALLOWED = new Set(
  "P BR HR STRONG EM B I U S DEL CODE PRE BLOCKQUOTE UL OL LI H1 H2 H3 H4 H5 H6 TABLE THEAD TBODY TFOOT TR TH TD A SUB SUP SPAN DIV DETAILS SUMMARY KBD MARK".split(" "),
);
const DROP = new Set(
  "SCRIPT STYLE IFRAME OBJECT EMBED FORM SVG MATH TEXTAREA SELECT BUTTON LINK META BASE TEMPLATE NOSCRIPT AUDIO VIDEO CANVAS".split(" "),
);

function safeUrl(u) {
  try {
    const url = new URL(u, "https://example.invalid/");
    if (url.origin === "https://example.invalid") return /^#/.test(u) ? u : "";
    return /^(https?:|mailto:)$/.test(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

function clean(node) {
  for (const child of [...node.childNodes]) {
    if (child.nodeType === 3) continue;
    if (child.nodeType !== 1) {
      child.remove();
      continue;
    }
    const tag = child.tagName;
    if (DROP.has(tag)) {
      child.remove();
      continue;
    }
    if (tag === "IMG") {
      // Remote images in model output can leak data through the URL: show the alt text instead.
      const href = safeUrl(child.getAttribute("src") || "");
      const label = "[image: " + (child.getAttribute("alt") || "no description") + "]";
      if (href) {
        const a = document.createElement("a");
        a.textContent = label;
        a.setAttribute("href", href);
        a.setAttribute("target", "_blank");
        a.setAttribute("rel", "noopener noreferrer nofollow");
        child.replaceWith(a);
      } else child.replaceWith(document.createTextNode(label));
      continue;
    }
    if (tag === "INPUT") {
      child.replaceWith(document.createTextNode(child.hasAttribute("checked") ? "[x] " : "[ ] "));
      continue;
    }
    if (!ALLOWED.has(tag)) {
      clean(child);
      child.replaceWith(...child.childNodes);
      continue;
    }
    for (const attr of [...child.attributes]) {
      const n = attr.name;
      const v = attr.value;
      let keep = false;
      if (tag === "A" && n === "href") {
        const u = safeUrl(v);
        if (u) {
          child.setAttribute("href", u);
          keep = true;
        }
      } else if (tag === "A" && n === "title") keep = true;
      else if (tag === "CODE" && n === "class") keep = /^language-[\w+#.-]+$/.test(v);
      else if ((tag === "TD" || tag === "TH") && n === "align") keep = /^(left|right|center)$/.test(v);
      else if (tag === "OL" && n === "start") keep = /^\d+$/.test(v);
      else if (tag === "DETAILS" && n === "open") keep = true;
      if (!keep) child.removeAttribute(n);
    }
    if (tag === "A" && !child.hasAttribute("href")) {
      // a link whose address was unsafe: keep the words, drop the link
      clean(child);
      child.replaceWith(...child.childNodes);
      continue;
    }
    if (tag === "A" && !child.getAttribute("href").startsWith("#")) {
      child.setAttribute("target", "_blank");
      child.setAttribute("rel", "noopener noreferrer nofollow");
    }
    clean(child);
  }
}

export function sanitize(html) {
  const doc = new DOMParser().parseFromString("<!doctype html><body>" + html, "text/html");
  clean(doc.body);
  return doc.body.innerHTML;
}

// --------------------------------------------------------------- render

function fallbackMarkdown(text) {
  // Used only if the marked CDN script is unreachable: paragraphs and fenced code.
  const out = [];
  const re = /```([\w+#.-]*)\n([\s\S]*?)(?:```|$)/g;
  let last = 0;
  let m;
  const para = (s) =>
    s
      .split(/\n{2,}/)
      .filter((x) => x.trim())
      .map((x) => "<p>" + escapeHtml(x).replace(/\n/g, "<br>") + "</p>")
      .join("");
  while ((m = re.exec(text))) {
    out.push(para(text.slice(last, m.index)));
    out.push(`<pre><code${m[1] ? ` class="language-${escapeHtml(m[1])}"` : ""}>${escapeHtml(m[2])}</code></pre>`);
    last = re.lastIndex;
  }
  out.push(para(text.slice(last)));
  return out.join("");
}

export function renderMarkdown(text) {
  const bag = [];
  const src = protectMath(String(text || ""), bag);
  let html;
  if (window.marked) {
    try {
      html = window.marked.parse(src, { gfm: true, breaks: false, async: false });
    } catch {
      html = fallbackMarkdown(src);
    }
  } else html = fallbackMarkdown(src);
  return restoreMath(sanitize(html), bag);
}

/** Wrap code blocks with a header (language, Copy) and highlight them when asked. */
export function decorate(root, { highlight = false } = {}) {
  for (const pre of root.querySelectorAll("pre")) {
    if (pre.parentElement && pre.parentElement.classList.contains("code-block")) continue;
    const code = pre.querySelector("code");
    const m = code && /language-([\w+#.-]+)/.exec(code.className);
    const lang = m ? m[1] : "";
    const wrap = document.createElement("div");
    wrap.className = "code-block";
    const head = document.createElement("div");
    head.className = "code-head";
    const label = document.createElement("span");
    label.className = "code-lang";
    label.textContent = lang || "text";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "code-copy";
    btn.textContent = "Copy";
    btn.setAttribute("aria-label", "Copy " + (lang || "code") + " block");
    head.append(label, btn);
    pre.replaceWith(wrap);
    wrap.append(head, pre);
  }
  if (highlight) {
    const blocks = [...root.querySelectorAll("pre code")];
    if (blocks.length) {
      ensureHljs().then(() => {
        if (!window.hljs) return;
        for (const el of blocks) {
          if (el.dataset.hl || !el.isConnected) continue;
          const m = /language-([\w+#.-]+)/.exec(el.className);
          if (m && window.hljs.getLanguage(m[1])) {
            try {
              window.hljs.highlightElement(el);
            } catch {}
          }
          el.dataset.hl = "1";
        }
      });
    }
  }
}

/** Full pass for a finished message. */
export function finalize(root) {
  decorate(root, { highlight: true });
  typesetMath(root);
}
