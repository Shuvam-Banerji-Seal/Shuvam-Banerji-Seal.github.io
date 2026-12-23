/**
 * resume.js: behaviour for pages/resume.html. The page is complete HTML
 * without this file; the script adds:
 *   - a filter box (also driven by clicking a tag, and by ?q= in the URL)
 *   - a section bar that marks the section you are reading
 *   - "#" links on section headings
 *   - print buttons (full CV, or titles only)
 *   - an on-demand PDF preview (nothing third-party loads until asked)
 */

import { flip } from "./motion-kit.js";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

// Lucide is loaded with `defer`, so it may not exist yet when this runs.
function renderIcons() {
  if (window.lucide) window.lucide.createIcons();
  else window.addEventListener("load", () => window.lucide && window.lucide.createIcons());
}

function setYear() {
  const el = $("#year");
  if (el) el.textContent = new Date().getFullYear();
}

/* ---------- Filter ---------- */

function initFilter() {
  const input = $("#cv-filter");
  const status = $("#cv-filter-status");
  if (!input) return;

  const rows = $$(".cv-row").map((el) => ({
    el,
    text: el.textContent.toLowerCase().replace(/\s+/g, " "),
  }));
  const sections = $$(".cv-section");
  const groups = $$(".cv-award-group");
  const bars = $(".cv-skill-bars");
  const total = rows.length;

  // Tags become buttons that filter on their own text.
  $$(".cv-tags li.tag").forEach((li) => {
    const tag = document.createElement("button");
    tag.type = "button";
    tag.className = "tag";
    tag.textContent = li.textContent.trim();
    tag.title = `Show entries tagged ${tag.textContent}`;
    li.className = "";
    li.replaceChildren(tag);
  });

  function apply(query, { updateUrl = true } = {}) {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const r of rows) {
      const hit = terms.every((t) => r.text.includes(t));
      r.el.hidden = !hit;
      if (hit) shown++;
    }
    for (const g of groups) g.hidden = terms.length > 0 && !$(".cv-row:not([hidden])", g);
    for (const s of sections) {
      const hasRows = $(".cv-row", s);
      // Sections without entries (the PDF preview) step aside while filtering.
      s.hidden = terms.length > 0 && (!hasRows || !$(".cv-row:not([hidden])", s));
    }
    if (bars) bars.hidden = terms.length > 0;
    document.documentElement.classList.toggle("cv-filtered", terms.length > 0);

    $$(".cv-tags .tag").forEach((tag) => {
      const on = terms.length === 1 && tag.textContent.trim().toLowerCase() === terms[0];
      tag.setAttribute("aria-pressed", String(on));
    });

    status.textContent = terms.length
      ? shown
        ? `${shown} of ${total} entries match.`
        : `No entries match "${query.trim()}". Clear the filter to see the full CV.`
      : "";

    if (updateUrl) {
      const url = new URL(location.href);
      if (terms.length) url.searchParams.set("q", query.trim());
      else url.searchParams.delete("q");
      history.replaceState(null, "", url);
    }
    toc && toc.refresh();
  }

  const move = (q) => flip([...rows.map((r) => r.el), ...sections], () => apply(q), { duration: 380 });

  let timer = 0;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => move(input.value), 120);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && input.value) {
      input.value = "";
      apply("");
    }
  });
  input.addEventListener("search", () => apply(input.value));

  function pickTag(tag) {
    input.value = tag.textContent.trim();
    apply(input.value);
    input.scrollIntoView({ block: "center" });
  }
  document.addEventListener("click", (e) => {
    const tag = e.target.closest(".cv-tags .tag");
    if (tag) pickTag(tag);
  });

  const q = new URL(location.href).searchParams.get("q");
  if (q) {
    input.value = q;
    apply(q, { updateUrl: false });
  }
}

/* ---------- Section bar ---------- */

let toc = null;

function initToc() {
  const nav = $("#cv-toc");
  if (!nav) return;
  const links = $$("a", nav);
  const targets = links
    .map((a) => ({ a, section: document.getElementById(a.getAttribute("href").slice(1)) }))
    .filter((t) => t.section);

  let current = null;
  function setCurrent(link) {
    if (link === current) return;
    current = link;
    for (const t of targets) {
      if (t.a === link) t.a.setAttribute("aria-current", "location");
      else t.a.removeAttribute("aria-current");
    }
    // Keep the active chip visible when the bar scrolls sideways (phones).
    if (link && nav.scrollWidth > nav.clientWidth) {
      const left = link.offsetLeft - (nav.clientWidth - link.offsetWidth) / 2;
      nav.scrollTo({ left, behavior: "auto" });
    }
  }

  function update() {
    const line = (nav.getBoundingClientRect().bottom || 0) + 24;
    let found = null;
    for (const t of targets) {
      if (t.section.hidden) continue;
      // A link in the bar scrolls its section to scroll-margin-top from the top edge;
      // the reading line has to sit below that, or the click marks the previous section.
      const landing = (parseFloat(getComputedStyle(t.section).scrollMarginTop) || 0) + 8;
      if (t.section.getBoundingClientRect().top <= Math.max(line, landing)) found = t.a;
    }
    // At the very end of the page the last sections cannot reach the line: take the
    // linked section if it is on screen, else the last one on screen.
    if (scrollY > 8 && innerHeight + scrollY >= document.documentElement.scrollHeight - 4) {
      const onScreen = targets.filter((t) => !t.section.hidden && t.section.getBoundingClientRect().top < innerHeight);
      const linked = onScreen.find((t) => t.section.id === decodeURIComponent(location.hash.slice(1)));
      found = (linked || onScreen[onScreen.length - 1] || { a: found }).a;
    }
    setCurrent(found);
    // Hide links to sections the filter has emptied.
    for (const t of targets) t.a.hidden = t.section.hidden;
  }

  let ticking = false;
  addEventListener(
    "scroll",
    () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        update();
      });
    },
    { passive: true },
  );
  addEventListener("resize", update);
  update();
  toc = { refresh: update };
}

/* ---------- Heading anchors ---------- */

function initAnchors() {
  $$(".cv-section").forEach((section) => {
    const h = $(":scope > h2", section);
    if (!h || !section.id) return;
    const a = document.createElement("a");
    a.className = "cv-anchor";
    a.href = `#${section.id}`;
    a.setAttribute("aria-label", `Link to ${h.textContent.trim()}`);
    a.textContent = "#";
    h.appendChild(a);
  });
}

/* ---------- Print ---------- */

function initPrint() {
  const root = document.documentElement;
  const full = $("#cv-print");
  const brief = $("#cv-print-brief");
  const clear = () => root.classList.remove("cv-print-brief");
  addEventListener("afterprint", clear);
  if (full)
    full.addEventListener("click", () => {
      clear();
      window.print();
    });
  if (brief)
    brief.addEventListener("click", () => {
      root.classList.add("cv-print-brief");
      window.print();
    });
}

/* ---------- PDF preview ---------- */

const PDF_URL =
  "https://github.com/Shuvam-Banerji-Seal/My-CV/raw/main/Shuvam_Banerji_Seal_CV.pdf";

function initPdf() {
  const btn = $("#cv-pdf-toggle");
  const host = $("#cv-pdf-frame");
  if (!btn || !host) return;
  btn.addEventListener("click", () => {
    const open = host.hidden;
    if (open && !host.firstElementChild) {
      const frame = document.createElement("iframe");
      frame.className = "cv-pdf";
      frame.title = "CV as a PDF";
      frame.src = `https://docs.google.com/viewer?url=${encodeURIComponent(PDF_URL)}&embedded=true`;
      host.appendChild(frame);
    }
    host.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
    btn.textContent = open ? "Hide PDF preview" : "Show PDF preview";
  });
}

setYear();
initAnchors();
initToc();
initFilter();
initPrint();
initPdf();
renderIcons();
