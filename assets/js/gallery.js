/**
 * gallery.js: filter, search, expanded view and PNG export for pages/gallery.html.
 *
 * The figures themselves are drawn by orbital.js and molecule-figure.js from
 * the markup on the page. This file adds:
 *   - a search box and kind filter (All, Orbitals, Molecules)
 *   - an expanded view (<dialog>) with previous/next, arrow keys and a
 *     shareable link (#fig-3dz2); it creates its figures on first use
 *   - "Save as PNG" for every figure
 */
import { initOrbital } from "./orbital.js";
import { initMolecule } from "./molecule-figure.js";
import { flip } from "./motion-kit.js";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

// NFKD turns "3dz²" into "3dz2" and drops accents, so a typed id such as
// "3dz2" finds the figure whose title shows the superscript.
const fold = (s) =>
  String(s || "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ");

const grid = $("#figure-grid");
const cards = $$(".figure-card", grid).map((el) => ({
  el,
  id: el.id.replace(/^fig-/, ""),
  kind: el.dataset.kind,
  titleHtml: $("h2", el).innerHTML.replace(/<span class="qn">.*?<\/span>/, ""),
  qn: ($(".qn", el) || {}).textContent || "",
  caption: ($("figcaption p", el) || {}).textContent || "",
  text: fold(`${el.id.replace(/^fig-/, "")} ${el.textContent}`),
}));
const byId = new Map(cards.map((c) => [c.id, c]));

/* ---------- Filter ---------- */

const search = $("#gallery-search");
const status = $("#gallery-status");
const empty = $("#gallery-empty");
const chips = $$(".chip[data-kind]");
let kind = "all";

function applyFilter() {
  const terms = fold(search.value).split(" ").filter(Boolean);
  let shown = 0;
  for (const c of cards) {
    const hit = (kind === "all" || c.kind === kind) && terms.every((t) => c.text.includes(t));
    c.el.hidden = !hit;
    c.visible = hit;
    if (hit) shown++;
  }
  empty.hidden = shown > 0;
  status.textContent =
    shown === cards.length ? "" : `${shown} of ${cards.length} figures shown.`;
  for (const b of chips) b.setAttribute("aria-pressed", String(b.dataset.kind === kind));
  const url = new URL(location.href);
  if (search.value.trim()) url.searchParams.set("q", search.value.trim());
  else url.searchParams.delete("q");
  if (kind !== "all") url.searchParams.set("kind", kind);
  else url.searchParams.delete("kind");
  history.replaceState(null, "", url);
}

const moveFilter = () => flip(cards.map((c) => c.el), applyFilter);

let timer = 0;
search.addEventListener("input", () => {
  clearTimeout(timer);
  timer = setTimeout(moveFilter, 100);
});
search.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && search.value) {
    search.value = "";
    applyFilter();
  }
});
for (const b of chips)
  b.addEventListener("click", () => {
    kind = b.dataset.kind;
    moveFilter();
  });

{
  const url = new URL(location.href);
  search.value = url.searchParams.get("q") || "";
  const k = url.searchParams.get("kind");
  if (k === "orbital" || k === "molecule") kind = k;
  applyFilter();
}

/* ---------- Save as PNG ---------- */

function savePng(canvas, name) {
  // Flatten onto the surface colour: the canvases themselves are transparent.
  const out = document.createElement("canvas");
  out.width = canvas.width;
  out.height = canvas.height;
  const ctx = out.getContext("2d");
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--surface").trim() || "white";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(canvas, 0, 0);
  out.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${name}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }, "image/png");
}

const fileName = (c) => (c.kind === "orbital" ? `hydrogen-${c.id}-orbital` : `${c.id}-molecule`);

// Card buttons
for (const c of cards) {
  const row = document.createElement("div");
  row.className = "figure-actions";
  row.innerHTML =
    '<button type="button" data-act="expand">Expand</button><button type="button" data-act="save">Save as PNG</button>';
  $("figcaption", c.el).appendChild(row);
}
grid.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const c = cards.find((x) => x.el.contains(btn));
  if (!c) return;
  if (btn.dataset.act === "expand") openBox(c.id, btn);
  else savePng($("canvas", c.el), fileName(c));
});

/* ---------- Expanded view ---------- */

const box = $("#lightbox");
const stage = $("#lb-stage");
const titleEl = $("#lb-title");
const countEl = $("#lb-count");
const captionEl = $("#lb-caption");
let built = false;
let orbitalRoot = null;
let moleculeRoot = null;
let current = null;

function build() {
  if (built) return;
  built = true;
  const ids = cards.filter((c) => c.kind === "orbital").map((c) => c.id);
  orbitalRoot = document.createElement("figure");
  orbitalRoot.setAttribute("data-orbital-root", "");
  orbitalRoot.setAttribute("data-static", "");
  orbitalRoot.dataset.orbital = ids[0];
  orbitalRoot.innerHTML =
    '<canvas data-orbital-canvas tabindex="0" role="img" aria-label="Hydrogen orbital"></canvas>' +
    ids.map((id) => `<button type="button" hidden data-orbital="${id}" tabindex="-1">${id}</button>`).join("");
  stage.appendChild(orbitalRoot);
  initOrbital(orbitalRoot);

  const mol = cards.find((c) => c.kind === "molecule");
  if (mol) {
    moleculeRoot = document.createElement("figure");
    moleculeRoot.setAttribute("data-molecule-root", "");
    moleculeRoot.dataset.src = mol.el.dataset.src;
    moleculeRoot.hidden = true;
    moleculeRoot.innerHTML =
      '<canvas data-molecule-canvas tabindex="0" role="img" aria-label="Ball-and-stick model of ATP, 44 atoms, coloured by element."></canvas>';
    stage.appendChild(moleculeRoot);
    initMolecule(moleculeRoot);
  }
}

function visibleCards() {
  const v = cards.filter((c) => c.visible);
  return v.length ? v : cards;
}

// The cards the filter leaves visible; all of them when the open one is filtered out.
function listFor(c) {
  const v = visibleCards();
  return v.includes(c) ? v : cards;
}

function show(id) {
  const c = byId.get(id);
  if (!c) return;
  build();
  current = c;
  titleEl.innerHTML = c.titleHtml + (c.qn ? ` <span class="lb-qn">${c.qn}</span>` : "");
  captionEl.textContent = c.caption;
  const list = listFor(c);
  countEl.textContent = `${list.indexOf(c) + 1} of ${list.length}`;
  if (c.kind === "orbital") {
    orbitalRoot.hidden = false;
    if (moleculeRoot) moleculeRoot.hidden = true;
    $(`[data-orbital="${c.id}"]`, orbitalRoot).click();
  } else {
    orbitalRoot.hidden = true;
    if (moleculeRoot) moleculeRoot.hidden = false;
  }
  const url = new URL(location.href);
  url.hash = `fig-${c.id}`;
  history.replaceState(null, "", url);
}

function openBox(id, opener) {
  if (!box.open) {
    box.lastOpener = opener || document.activeElement;
    box.showModal();
  }
  show(id);
}

function step(delta) {
  const list = listFor(current);
  const i = list.indexOf(current);
  show(list[(i + delta + list.length) % list.length].id);
}

$("#lb-prev").addEventListener("click", () => step(-1));
$("#lb-next").addEventListener("click", () => step(1));
$("#lb-close").addEventListener("click", () => box.close());
$("#lb-save").addEventListener("click", () => {
  const root = current.kind === "orbital" ? orbitalRoot : moleculeRoot;
  savePng($("canvas", root), fileName(current));
});

// Arrow keys switch figure, except while a figure has focus (there they rotate it).
box.addEventListener("keydown", (e) => {
  if (e.target.tagName === "CANVAS") return;
  if (e.key === "ArrowRight") {
    e.preventDefault();
    step(1);
  } else if (e.key === "ArrowLeft") {
    e.preventDefault();
    step(-1);
  } else if (e.key === "Home") {
    e.preventDefault();
    show(listFor(current)[0].id);
  } else if (e.key === "End") {
    e.preventDefault();
    const v = listFor(current);
    show(v[v.length - 1].id);
  }
});

// A click on the backdrop (the dialog element itself) closes it.
box.addEventListener("click", (e) => {
  if (e.target === box) box.close();
});

box.addEventListener("close", () => {
  const url = new URL(location.href);
  url.hash = "";
  history.replaceState(null, "", url);
  const o = box.lastOpener;
  if (o && document.contains(o)) o.focus({ preventScroll: true });
});

// #fig-3dz2 in the address opens that figure large.
function fromHash() {
  const m = /^#fig-(.+)$/.exec(location.hash);
  if (m && byId.has(m[1])) openBox(m[1], null);
}
addEventListener("hashchange", fromHash);
// On load, wait for the page to finish starting up. enhanced.js adds its
// page-transition class on DOMContentLoaded, which would otherwise drop focus
// from a dialog opened before that and leave the arrow keys with nothing to act on.
if (document.readyState === "complete") fromHash();
else addEventListener("load", fromHash, { once: true });
