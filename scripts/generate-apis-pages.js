#!/usr/bin/env node
/**
 * generate-apis-pages.js
 *
 * Builds the Public APIs section from the public-apis/public-apis list:
 *   1. Fetches the raw README (master branch) — falls back to the last
 *      committed snapshot if the network is unavailable.
 *   2. Parses every `### Category` markdown table, keeping ONLY entries
 *      whose Auth column is `No` (no API key / no auth of any kind).
 *   3. Emits:
 *        public/apis.json            — full no-auth dataset (for search)
 *        pages/apis.html             — hub: search + category cards
 *        pages/apis/<slug>.html      — one static subpage per category
 *   4. Prints the vite.config.mjs rollup input entries to paste.
 *
 * Usage:
 *   node scripts/generate-apis-pages.js [--source <readme.md>] [--no-fetch]
 *   node scripts/generate-apis-pages.js --from-json   # rebuild pages from public/apis.json only
 *
 * The generated pages are committed (like public/music-library.json) so
 * the site builds even when the upstream README is unreachable.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = join(__dirname, "..");
const README_URL =
  "https://raw.githubusercontent.com/public-apis/public-apis/master/README.md";
const SNAPSHOT = join(ROOT, "scripts", "fixtures", "public-apis-readme.md");
const OUT_JSON = join(ROOT, "public", "apis.json");
const OUT_DIR = join(ROOT, "pages", "apis");
const SITE = "https://shuvam-banerji-seal.github.io";

const args = process.argv.slice(2);
const noFetch = args.includes("--no-fetch");
const fromJson = args.includes("--from-json");
const srcIdx = args.indexOf("--source");
const srcFile = srcIdx >= 0 ? args[srcIdx + 1] : null;

async function loadReadme() {
  if (srcFile) return readFileSync(srcFile, "utf8");
  if (!noFetch) {
    try {
      const res = await fetch(README_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (text.length < 50000)
        throw new Error("suspiciously short README, refusing");
      mkdirSync(dirname(SNAPSHOT), { recursive: true });
      writeFileSync(SNAPSHOT, text);
      console.log(`fetched README (${text.length} chars), snapshot saved`);
      return text;
    } catch (e) {
      console.warn(`fetch failed (${e.message}), using snapshot`);
    }
  }
  if (!existsSync(SNAPSHOT))
    throw new Error("no snapshot and fetch disabled/failed");
  console.log("using committed snapshot");
  return readFileSync(SNAPSHOT, "utf8");
}

function esc(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function cleanMd(s) {
  return String(s)
    .replace(/\s*—\s*/g, ": ")
    .replace(/`/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*?([^*]*)\*\*?/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function slugify(name) {
  return name
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function parseReadme(text) {
  const sections = text.split(/\n### /).slice(1);
  const categories = [];
  const usedSlugs = new Set();
  for (const sec of sections) {
    const name = sec.split("\n", 1)[0].trim();
    if (!name || /^(APIs Covered|Index)/i.test(name)) continue;
    const apis = [];
    for (const line of sec.split("\n")) {
      const t = line.trim();
      if (!t.startsWith("| [")) continue;
      const cells = t
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((c) => c.trim());
      if (cells.length < 5) continue;
      const m = cells[0].match(/\[([^\]]*)\]\(([^)]*)\)/);
      if (!m) continue;
      const auth = cells[2].replace(/`/g, "").trim().toLowerCase();
      if (auth !== "no") continue; // ← no-auth only
      const url = m[2].trim();
      if (!/^https?:\/\//i.test(url)) continue;
      apis.push({
        name: cleanMd(m[1]),
        url,
        desc: cleanMd(cells[1]),
        https: /^yes$/i.test(cells[3].trim()) ? "Yes" : "No",
        cors: /^yes$/i.test(cells[4].trim())
          ? "Yes"
          : /^no$/i.test(cells[4].trim())
            ? "No"
            : "Unknown",
      });
    }
    if (apis.length === 0) continue;
    // de-duplicate identical names within a category
    const seen = new Set();
    const uniq = apis.filter((a) => {
      const k = a.name.toLowerCase() + "|" + a.url;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    let slug = slugify(name) || "misc";
    let n = 2;
    while (usedSlugs.has(slug)) slug = `${slugify(name)}-${n++}`;
    usedSlugs.add(slug);
    categories.push({ name, slug, apis: uniq });
  }
  categories.sort((a, b) => a.name.localeCompare(b.name));
  return categories;
}

const THEME_SCRIPT = `<script>
      (function () {
        // Theme: saved choice wins, else follow the system. data-theme is the
        // mode (light | dark); data-palette names a palette (assets/js/navbar.js).
        var d = document.documentElement;
        var s = null;
        try {
          s = localStorage.getItem("theme");
        } catch (e) {}
        var light = { light: 1, cpk: 1, pencil: 1 };
        var dark = { dark: 1, cyanotype: 1, sodium: 1, contrast: 1 };
        var p = light[s] || dark[s] ? s : s ? "dark" : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
        var m = light[p] ? "light" : "dark";
        d.setAttribute("data-theme", m);
        if (p !== m) d.setAttribute("data-palette", p);
        d.style.colorScheme = m;
      })();
    </script>`;

const HEAD = (o) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta
      name="google-site-verification"
      content="YrLWgqBYsHm8f4f6UHH8RrbiXvd9PJwR1lb4BmgjC9g"
    />
    ${THEME_SCRIPT}
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="description" content="${esc(o.desc)}" />
    <link rel="canonical" href="${SITE}${o.path}" />
    <link rel="icon" href="/favicon.ico" sizes="any" />
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
    <meta property="og:type" content="website" />
    <meta property="og:title" content="${esc(o.title)}" />
    <meta property="og:description" content="${esc(o.desc)}" />
    <meta property="og:url" content="${SITE}${o.path}" />
    <meta property="og:image" content="${SITE}/assets/img/og-image.png" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:image" content="${SITE}/assets/img/og-image.png" />
    <meta name="twitter:title" content="${esc(o.title)}" />
    <meta name="twitter:description" content="${esc(o.desc)}" />
    <meta name="robots" content="index, follow" />
    <title>${esc(o.title)}</title>
    <script type="application/ld+json">${JSON.stringify(o.ld).replace(/</g, "\\u003c")}</script>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@300..800&family=Newsreader:opsz,wght@6..72,300..800&family=Martian+Mono:wdth,wght@75..112,100..800&display=swap" rel="stylesheet" />
    <link rel="stylesheet" href="/assets/css/site.css" />
    <style>
      /* Every rule is scoped with .site-page so it outranks the generic rules in site.css and
         element.css whichever order the build loads the stylesheets and this block in. */
      [hidden] { display: none !important; }
      .site-page .page-head { max-width: 760px; }
      .site-page .page-links { flex-wrap: wrap; gap: 6px 20px; font-size: 15px; }
      .site-page nav.page-links { margin: 16px 0 0; }
      .site-page .crumbs { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 24px; margin: 0 0 20px; font-size: 14px; color: var(--graphite); }
      .site-page .crumbs a { color: var(--graphite); }
      .site-page .crumbs .sibs { display: flex; flex-wrap: wrap; gap: 4px 16px; }
      .site-page .finder { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin: 28px 0 0; }
      .site-page .finder .f-q, .site-page .finder .f-cat { grid-column: 1 / -1; }
      .site-page .finder label { display: block; margin: 0 0 6px; font: 600 14px/1.3 var(--font-body); }
      .site-page .finder input, .site-page .finder select { width: 100%; box-sizing: border-box; min-height: 44px; padding: 0 10px; font: 400 16px/1.2 var(--font-body); }
      @media (min-width: 900px) {
        .site-page .finder { grid-template-columns: minmax(0, 1fr) 14rem 11rem 11rem; }
        .site-page .finder .f-q, .site-page .finder .f-cat { grid-column: auto; }
        .site-page .finder.in-cat { grid-template-columns: minmax(0, 1fr) 11rem 11rem; }
      }
      .site-page .finder-line { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 16px; margin: 8px 0 0; }
      .site-page .finder-line .filter-status { margin: 0; }
      .site-page .link-btn { padding: 4px 0; border: 0; background: none; color: var(--nitrogen); font: 600 14px/1.4 var(--font-body); text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 0.18em; cursor: pointer; }
      .site-page .link-btn:hover { text-decoration-thickness: 2px; }
      .site-page .empty-note { margin: 32px 0 0; max-width: 60ch; color: var(--graphite); }
      .site-page .api-rows { margin-top: 24px; border-top: 1px solid var(--ink); }
      .site-page .api-rows > li { display: grid; grid-template-columns: minmax(0, 1fr); gap: 2px 32px; }
      .site-page .api-rows h2 { margin: 0; font: 650 18px/1.35 var(--font-body); overflow-wrap: anywhere; }
      .site-page .api-rows p { margin: 0; color: var(--graphite); max-width: 68ch; overflow-wrap: anywhere; }
      .site-page .api-meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 14px; font-size: 14px; }
      .site-page .api-meta .ok { color: var(--ink); font-weight: 600; }
      @media (min-width: 860px) {
        .site-page .api-rows > li { grid-template-columns: minmax(0, 1fr) 19rem; }
        .site-page .api-rows .api-meta { grid-column: 2; grid-row: 1 / span 2; align-self: start; padding-top: 4px; }
      }
      .site-page .cats { column-width: 17rem; column-gap: 40px; margin-top: 24px; }
      .site-page .cats li { break-inside: avoid; padding: 0; border: 0; }
      .site-page .cats a { display: flex; justify-content: space-between; gap: 12px; padding: 9px 0; border-bottom: 1px solid var(--rule); color: var(--ink); text-decoration: none; }
      .site-page .cats a:hover span:first-child { color: var(--nitrogen); text-decoration: underline; }
      .site-page .cats .count { color: var(--graphite); font-size: 14px; font-variant-numeric: tabular-nums; }
      .site-page .try { margin-top: 56px; }
      .site-page .try .panel { display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px 32px; margin-top: 16px; padding: clamp(16px, 3vw, 28px); }
      @media (min-width: 900px) { .site-page .try .panel { grid-template-columns: minmax(0, 22rem) minmax(0, 1fr); } }
      .site-page .try .fields { display: grid; gap: 12px; align-content: start; }
      .site-page .try label { display: block; margin: 0 0 6px; font: 600 14px/1.3 var(--font-body); }
      .site-page .try select, .site-page .try input { width: 100%; box-sizing: border-box; min-height: 44px; padding: 0 10px; font: 400 14px/1.2 var(--font-mono); }
      .site-page .try select { font-family: var(--font-body); font-size: 16px; }
      .site-page .try .btns { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; }
      .site-page .try pre { margin: 0; padding: 12px 14px; max-height: 20rem; overflow: auto; border: 1px solid var(--rule); border-radius: var(--r-m); background: var(--surface-2); font: 400 13px/1.55 var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; }
      .site-page .try .note { margin: 8px 0 0; font-size: 14px; color: var(--graphite); max-width: 68ch; }
      .site-page .attr-note { margin: 48px 0 0; max-width: 68ch; font-size: 14px; color: var(--graphite); }
    </style>
  </head>

  <body class="site-page">
    <a href="#main-content" class="skip-link">Skip to main content</a>
    <div id="navbar-container"></div>
    <script type="module" src="/assets/js/navbar.js"></script>

    <main id="main-content" class="wrap page-main">
`;

const FOOT = `    </main>

    <footer class="site-foot">
      <div class="wrap">
        <p>&copy; <span data-year>2026</span> Shuvam Banerji Seal. Source on <a href="https://github.com/Shuvam-Banerji-Seal/Shuvam-Banerji-Seal.github.io">GitHub</a>.</p>
        <nav class="foot-nav" aria-label="Footer">
          <a href="/">Home</a><a href="/pages/research.html">Research</a><a href="/pages/projects.html">Projects</a><a href="/pages/tools.html">Tools</a><a href="/pages/blog.html">Blog</a><a href="/feed.xml">RSS</a>
        </nav>
      </div>
    </footer>
    <script>document.querySelectorAll("[data-year]").forEach(function (e) { e.textContent = new Date().getFullYear(); });</script>
`;

/* ════════════════ page builders ════════════════ */

const crumbLd = (items) => ({
  "@type": "BreadcrumbList",
  itemListElement: items.map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: `${SITE}${path}` })),
});

// One API as a row. Used by category pages (static) and mirrored by the hub script.
function apiRow(a) {
  const https = a.https === "Yes";
  const cors = a.cors === "Yes" ? "CORS" : a.cors === "No" ? "No CORS" : "CORS unknown";
  return `          <li data-https="${https ? "yes" : "no"}" data-cors="${a.cors === "Yes" ? "yes" : a.cors === "No" ? "no" : "unknown"}">
            <h2><a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">${esc(a.name)}</a></h2>
            <p>${esc(a.desc)}</p>
            <p class="api-meta"><span class="ok">No key</span><span>${https ? "HTTPS" : "HTTP only"}</span><span>${cors}</span><button type="button" class="link-btn" data-copy="${esc(a.url)}">Copy link</button></p>
          </li>`;
}

const COPY_SCRIPT = `    <script type="module">
      import { copyText, flash } from "/assets/js/list-filter.js";
      document.addEventListener("click", async (e) => {
        const b = e.target.closest("[data-copy]");
        if (!b) return;
        flash(b, (await copyText(b.dataset.copy)) ? "Copied" : "Copy failed");
      });
    </script>
`;

// Endpoints checked by hand: keyless, JSON, CORS enabled. They are listed upstream in the categories shown.
const EXAMPLES = [
  { id: "weather", label: "Weather now in Kolkata (Open-Meteo)", url: "https://api.open-meteo.com/v1/forecast?latitude=22.57&longitude=88.36&current=temperature_2m,wind_speed_10m", cat: "weather", docs: "https://open-meteo.com/en/docs" },
  { id: "cat", label: "A random cat fact (Cat Facts)", url: "https://catfact.ninja/fact", cat: "animals", docs: "https://catfact.ninja/" },
  { id: "todo", label: "A placeholder to-do item (JSONPlaceholder)", url: "https://jsonplaceholder.typicode.com/todos/1", cat: "development", docs: "https://jsonplaceholder.typicode.com" },
  { id: "age", label: "Age guessed from a first name (Agify.io)", url: "https://api.agify.io/?name=maria", cat: "development", docs: "https://agify.io" },
];

function hubPage(categories, total) {
  const rows = categories
    .map(
      (c) => `        <li><a href="apis/${c.slug}.html"><span>${esc(c.name)}</span><span class="count">${c.apis.length}</span></a></li>`,
    )
    .join("\n");
  const catOptions = categories.map((c) => `            <option value="${c.slug}">${esc(c.name)} (${c.apis.length})</option>`).join("\n");
  const title = "Public APIs (No Key Needed) - Shuvam Banerji Seal";
  const desc = `Browse ${total} free public APIs that need no API key, across ${categories.length} categories. Curated from the public-apis directory.`;
  return (
    HEAD({
      title,
      desc,
      path: "/pages/apis.html",
      ld: {
        "@context": "https://schema.org",
        "@graph": [
          { "@type": "CollectionPage", "@id": `${SITE}/pages/apis.html#page`, url: `${SITE}/pages/apis.html`, name: title, description: desc },
          crumbLd([["Home", "/"], ["Tools", "/pages/tools.html"], ["Public APIs", "/pages/apis.html"]]),
        ],
      },
    }) +
    `      <header class="page-head">
        <h1>Public APIs, no key needed</h1>
        <p>
          ${total} free APIs across ${categories.length} categories that work
          with <b>no signup and no API key</b>. Curated from the
          <a href="https://github.com/public-apis/public-apis" target="_blank" rel="noopener noreferrer">public-apis</a>
          directory, useful for prototypes, hackathons and learning.
        </p>
        <nav class="page-links" aria-label="On this page">
          <a href="#categories">Categories</a>
          <a href="#try">Call one from your browser</a>
        </nav>
      </header>

      <form class="finder" id="finder" role="search" aria-label="Search the APIs" hidden>
        <div class="f-q">
          <label for="api-search">Search all ${total} APIs</label>
          <input type="search" id="api-search" name="q" placeholder="A topic or a name, such as weather, cats or NASA" autocomplete="off" spellcheck="false" />
        </div>
        <div class="f-cat">
          <label for="api-cat">Category</label>
          <select id="api-cat" name="cat">
            <option value="">All categories</option>
${catOptions}
          </select>
        </div>
        <div>
          <label for="api-https">Transport</label>
          <select id="api-https" name="https"><option value="">Any</option><option value="1">HTTPS only</option></select>
        </div>
        <div>
          <label for="api-cors">Browser calls</label>
          <select id="api-cors" name="cors"><option value="">Any</option><option value="1">CORS enabled</option></select>
        </div>
      </form>
      <div class="finder-line">
        <p class="filter-status" id="api-status" role="status" aria-live="polite"></p>
        <button type="button" class="link-btn" id="api-clear" hidden>Clear filters</button>
      </div>

      <ul class="rows api-rows" id="search-results" hidden></ul>
      <p><button type="button" class="btn" id="api-more" hidden>Show more</button></p>
      <p class="empty-note" id="api-empty" hidden>No API matches. Try fewer words, or clear the filters.</p>

      <section id="categories" aria-labelledby="cats-h">
        <h2 class="sec-h" id="cats-h">Categories</h2>
        <ul class="rows cats" id="cat-grid">
${rows}
        </ul>
      </section>

      <section class="try" id="try" aria-labelledby="try-h">
        <h2 class="sec-h" id="try-h">Call one from your browser</h2>
        <div class="panel">
          <div class="fields">
            <div>
              <label for="try-pick">Example</label>
              <select id="try-pick">
${EXAMPLES.map((e) => `                <option value="${e.id}">${esc(e.label)}</option>`).join("\n")}
              </select>
            </div>
            <div>
              <label for="try-url">Request (GET)</label>
              <input id="try-url" type="text" readonly spellcheck="false" />
            </div>
            <div class="btns">
              <button type="button" class="btn btn-primary" id="try-run">Send request</button>
              <button type="button" class="link-btn" id="try-curl">Copy curl</button>
              <button type="button" class="link-btn" id="try-fetch">Copy fetch</button>
              <a id="try-docs" href="#" target="_blank" rel="noopener noreferrer">Docs</a>
            </div>
            <p class="note">Sending the request makes your browser contact that API's server, and nothing else. All four allow cross-origin requests and need no key.</p>
          </div>
          <div>
            <pre id="try-out" tabindex="0" aria-live="polite">Pick an example and send the request.</pre>
          </div>
        </div>
      </section>

      <p class="attr-note">
        Dataset: <a href="https://github.com/public-apis/public-apis" target="_blank" rel="noopener noreferrer">public-apis/public-apis</a>
        (MIT). Only "no auth" entries are listed: anything that needs a key, OAuth or signup is excluded.
        Statuses (HTTPS/CORS) are as listed upstream and may drift. The linked docs are authoritative.
      </p>
` +
    FOOT +
    COPY_SCRIPT +
    `    <script type="module">
      const $ = (id) => document.getElementById(id);
      const input = $("api-search"), catSel = $("api-cat"), httpsSel = $("api-https"), corsSel = $("api-cors");
      const results = $("search-results"), cats = $("categories"), status = $("api-status");
      const clear = $("api-clear"), more = $("api-more"), empty = $("api-empty");
      const PAGE = 50;
      let data = null, hits = [], shown = 0;

      const fold = (s) => String(s || "").normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").toLowerCase();
      const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
      const catUrl = (slug) => "apis/" + slug + ".html";
      const safeUrl = (u) => (/^https?:\\/\\//i.test(u) ? esc(u) : "#");
      const mark = (text, words) => {
        const t = esc(text);
        if (!words.length) return t;
        const re = new RegExp("(" + words.map((w) => esc(w).replace(/[.*+?^$\\{}()|[\\]\\\\]/g, "\\\\$&")).join("|") + ")", "gi");
        return t.replace(re, "<mark>$1</mark>");
      };
      const row = (h, words) => {
        const a = h.a;
        return '<li><h2><a href="' + safeUrl(a.url) + '" target="_blank" rel="noopener noreferrer">' + mark(a.name, words) + "</a></h2><p>" + mark(a.desc, words) +
          '</p><p class="api-meta"><span class="ok">No key</span><a href="' + catUrl(h.c.slug) + '">' + esc(h.c.name) + "</a><span>" + (a.https === "Yes" ? "HTTPS" : "HTTP only") + "</span><span>" +
          (a.cors === "Yes" ? "CORS" : a.cors === "No" ? "No CORS" : "CORS unknown") + '</span><button type="button" class="link-btn" data-copy="' + esc(a.url) + '">Copy link</button></p></li>';
      };

      function writeUrl() {
        const p = new URLSearchParams();
        if (input.value.trim()) p.set("q", input.value.trim());
        if (catSel.value) p.set("cat", catSel.value);
        if (httpsSel.value) p.set("https", "1");
        if (corsSel.value) p.set("cors", "1");
        const s = p.toString();
        try { history.replaceState(null, "", location.pathname + (s ? "?" + s : "") + location.hash); } catch (e) {}
      }

      function render(save) {
        const words = fold(input.value).split(/\\s+/).filter(Boolean);
        const active = words.length > 0 || catSel.value || httpsSel.value || corsSel.value;
        clear.hidden = !active;
        if (save) writeUrl();
        if (!active || !data) {
          results.hidden = true; results.innerHTML = ""; more.hidden = true; empty.hidden = true;
          cats.hidden = false;
          status.textContent = data ? data.total + " APIs in " + data.categories.length + " categories" : "";
          return;
        }
        hits = [];
        for (const c of data.categories) {
          if (catSel.value && c.slug !== catSel.value) continue;
          for (const a of c.apis) {
            if (httpsSel.value && a.https !== "Yes") continue;
            if (corsSel.value && a.cors !== "Yes") continue;
            const name = fold(a.name), blob = name + " " + fold(a.desc) + " " + fold(c.name);
            if (!words.every((w) => blob.includes(w))) continue;
            // names that start with or contain the query rank first
            const score = words.reduce((s, w) => s + (name.startsWith(w) ? 3 : name.includes(w) ? 2 : 0), 0);
            hits.push({ c, a, score });
          }
        }
        hits.sort((x, y) => y.score - x.score || x.a.name.localeCompare(y.a.name));
        cats.hidden = true;
        results.hidden = false;
        shown = Math.min(PAGE, hits.length);
        results.innerHTML = hits.slice(0, shown).map((h) => row(h, words)).join("");
        more.hidden = shown >= hits.length;
        empty.hidden = hits.length !== 0;
        status.textContent = hits.length === 0 ? "No APIs match these filters" : hits.length + (hits.length === 1 ? " API" : " APIs") + " match";
      }

      more.addEventListener("click", () => {
        const words = fold(input.value).split(/\\s+/).filter(Boolean);
        const next = Math.min(shown + PAGE, hits.length);
        results.insertAdjacentHTML("beforeend", hits.slice(shown, next).map((h) => row(h, words)).join(""));
        shown = next;
        more.hidden = shown >= hits.length;
      });
      let t;
      input.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => render(true), 120); });
      [catSel, httpsSel, corsSel].forEach((el) => el.addEventListener("change", () => render(true)));
      clear.addEventListener("click", () => { input.value = ""; catSel.value = ""; httpsSel.value = ""; corsSel.value = ""; render(true); input.focus(); });
      $("finder").addEventListener("submit", (e) => e.preventDefault());
      input.addEventListener("keydown", (e) => { if (e.key === "Escape" && input.value) { input.value = ""; render(true); } });
      $("finder").hidden = false;
      const p = new URLSearchParams(location.search);
      input.value = p.get("q") || "";
      catSel.value = [...catSel.options].some((o) => o.value === p.get("cat")) ? p.get("cat") : "";
      httpsSel.value = p.get("https") ? "1" : "";
      corsSel.value = p.get("cors") ? "1" : "";
      fetch("/apis.json").then((r) => r.json()).then((j) => { data = j; render(false); }).catch(() => { status.textContent = "The search data could not be loaded. Browse the categories below."; });

      // ---- call an example ----
      const EX = ${JSON.stringify(EXAMPLES)};
      const pick = $("try-pick"), url = $("try-url"), out = $("try-out"), run = $("try-run");
      const cur = () => EX.find((e) => e.id === pick.value) || EX[0];
      const sync = () => { url.value = cur().url; $("try-docs").href = cur().docs; out.textContent = "Pick an example and send the request."; };
      pick.addEventListener("change", sync);
      sync();
      run.addEventListener("click", async () => {
        run.disabled = true;
        out.textContent = "Waiting for the server...";
        try {
          const res = await fetch(cur().url, { headers: { Accept: "application/json" } });
          const text = await res.text();
          let body = text;
          try { body = JSON.stringify(JSON.parse(text), null, 2); } catch (e) {}
          out.textContent = "HTTP " + res.status + "\\n\\n" + (body.length > 6000 ? body.slice(0, 6000) + "\\n... (cut at 6000 characters)" : body);
        } catch (e) {
          out.textContent = "The request failed (" + e.message + "). The API may be down, or your network blocks it.";
        } finally {
          run.disabled = false;
        }
      });
      const copy = async (btn, text) => {
        const { copyText, flash } = await import("/assets/js/list-filter.js");
        flash(btn, (await copyText(text)) ? "Copied" : "Copy failed");
      };
      $("try-curl").addEventListener("click", (e) => copy(e.currentTarget, "curl -s '" + cur().url + "'"));
      $("try-fetch").addEventListener("click", (e) => copy(e.currentTarget, 'const res = await fetch("' + cur().url + '");\\nconst data = await res.json();\\nconsole.log(data);'));
    </script>
  </body>
</html>
`
  );
}

function categoryPage(cat, prev, next) {
  const rows = cat.apis.map(apiRow).join("\n");
  const sibs = [prev ? `<a href="${prev.slug}.html" rel="prev">&larr; ${esc(prev.name)}</a>` : "", next ? `<a href="${next.slug}.html" rel="next">${esc(next.name)} &rarr;</a>` : ""].filter(Boolean).join("");
  const title = `${cat.name} APIs (No Key Needed) - Shuvam Banerji Seal`;
  const desc =
    `${cat.apis.length} free ${cat.name} APIs that need no API key: ` +
    cat.apis.slice(0, 5).map((a) => a.name).join(", ") +
    (cat.apis.length > 5 ? ", and more." : ".");
  return (
    HEAD({
      title,
      desc,
      path: `/pages/apis/${cat.slug}.html`,
      ld: {
        "@context": "https://schema.org",
        "@graph": [
          { "@type": "CollectionPage", "@id": `${SITE}/pages/apis/${cat.slug}.html#page`, url: `${SITE}/pages/apis/${cat.slug}.html`, name: title, description: desc },
          crumbLd([["Home", "/"], ["Public APIs", "/pages/apis.html"], [cat.name, `/pages/apis/${cat.slug}.html`]]),
        ],
      },
    }) +
    `      <nav class="crumbs" aria-label="Breadcrumb">
        <span><a href="../apis.html">Public APIs</a> / ${esc(cat.name)}</span>
        <span class="sibs">${sibs}</span>
      </nav>
      <header class="page-head">
        <h1>${esc(cat.name)} APIs</h1>
        <p>
          ${cat.apis.length} free APIs with <b>no signup and no API key</b>. Data from
          <a href="https://github.com/public-apis/public-apis" target="_blank" rel="noopener noreferrer">public-apis</a>
          (MIT).
        </p>
      </header>

      <form class="finder in-cat" id="finder" role="search" aria-label="Filter ${esc(cat.name)} APIs" hidden>
        <div class="f-q">
          <label for="q">Search this category</label>
          <input type="search" id="q" name="q" placeholder="A name or a word from the description" autocomplete="off" spellcheck="false" />
        </div>
        <div>
          <label for="https">Transport</label>
          <select id="https" name="https"><option value="">Any</option><option value="yes">HTTPS only</option></select>
        </div>
        <div>
          <label for="cors">Browser calls</label>
          <select id="cors" name="cors"><option value="">Any</option><option value="yes">CORS enabled</option></select>
        </div>
      </form>
      <div class="finder-line">
        <p class="filter-status" id="status" role="status" aria-live="polite">${cat.apis.length} APIs</p>
        <button type="button" class="link-btn" id="clear" hidden>Clear filters</button>
      </div>
      <ul class="rows api-rows" id="api-list">
${rows}
      </ul>
      <p class="empty-note" id="empty" hidden>No API in this category matches. Try fewer words, or clear the filters.</p>
      <p class="attr-note">
        <a href="../apis.html">All categories</a>. HTTPS and CORS labels are
        as listed upstream and may drift. The linked docs are authoritative.
      </p>
` +
    FOOT +
    COPY_SCRIPT +
    `    <script type="module">
      import { listFilter } from "/assets/js/list-filter.js";
      const $ = (id) => document.getElementById(id);
      $("finder").hidden = false;
      listFilter({
        items: document.querySelectorAll("#api-list > li"),
        search: $("q"),
        facets: [
          { el: $("https"), attr: "https", param: "https" },
          { el: $("cors"), attr: "cors", param: "cors" },
        ],
        status: $("status"),
        noun: ["API", "APIs"],
        clear: $("clear"),
        empty: $("empty"),
      });
    </script>
  </body>
</html>
`
  );
}

/* ════════════════ main ════════════════ */

let categories;
if (fromJson) {
  // Rebuild the pages from the dataset already in public/apis.json (no network).
  categories = JSON.parse(readFileSync(OUT_JSON, "utf8")).categories.map(({ name, slug, apis }) => ({ name, slug, apis }));
} else {
  categories = parseReadme(await loadReadme());
}
const total = categories.reduce((s, c) => s + c.apis.length, 0);
console.log(
  `parsed ${categories.length} categories, ${total} no-auth APIs`,
);

mkdirSync(OUT_DIR, { recursive: true });
if (!fromJson)
writeFileSync(
  OUT_JSON,
  JSON.stringify(
    {
      updated: new Date().toISOString().slice(0, 10),
      source: "https://github.com/public-apis/public-apis (master)",
      filter: "auth == No (no API key, no OAuth, no signup)",
      total,
      categories: categories.map((c) => ({
        name: c.name,
        slug: c.slug,
        count: c.apis.length,
        apis: c.apis,
      })),
    },
    null,
    1,
  ),
);
if (!fromJson) console.log(`wrote ${OUT_JSON}`);

writeFileSync(join(ROOT, "pages", "apis.html"), hubPage(categories, total));
console.log("wrote pages/apis.html");

categories.forEach((cat, i) => {
  const prev = i > 0 ? categories[i - 1] : null;
  const next = i < categories.length - 1 ? categories[i + 1] : null;
  writeFileSync(join(OUT_DIR, `${cat.slug}.html`), categoryPage(cat, prev, next));
});
console.log(`wrote ${categories.length} category pages`);

console.log("\n── vite.config.mjs input entries (paste into rollupOptions.input) ──");
console.log(`        "apis": resolve(__dirname, "pages/apis.html"),`);
for (const c of categories) {
  console.log(
    `        "apis-${c.slug}": resolve(__dirname, "pages/apis/${c.slug}.html"),`,
  );
}
