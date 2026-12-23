/**
 * PDF Studio core: DOM helpers, lazy library loading, drop zones, jobs with
 * progress and cancel, page ranges, thumbnails and saved settings.
 * Everything runs in the browser; no file is uploaded anywhere.
 */
import { burst, enter } from "../motion-kit.js";

export const MAX_PDF_SIZE = 100 * 1024 * 1024; // 100 MB

// ---------- DOM ----------
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const byId = (id) => document.getElementById(id);

/** Tiny element builder. Text is always set through textContent, never HTML. */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

export const icon = (name) => h("i", { "data-lucide": name, "aria-hidden": "true" });
export function icons() {
  try {
    window.lucide?.createIcons();
  } catch (_) {
    /* icons are decoration; the labels carry the meaning */
  }
}

// ---------- Formatting ----------
export const fmtSize = (b) =>
  b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(2)} MB`;
export const baseName = (name) => String(name || "file").replace(/\.[^./\\]+$/, "");
export const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
export const fmtPct = (x) => `${Math.abs(x) >= 10 ? Math.round(x) : x.toFixed(1)}%`;
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const tick = () => new Promise((r) => setTimeout(r, 0)); // let the UI paint between pages

// ---------- Notifications ----------
export function notify(msg, type = "info") {
  const host = byId("ps-toasts");
  if (!host) return;
  const toast = h(
    "div",
    { class: `ps-toast ${type}`, role: type === "error" ? "alert" : "status" },
    h("span", { class: "msg", text: msg }),
    h("button", { type: "button", "aria-label": "Dismiss", text: "×", onclick: () => toast.remove() }),
  );
  host.append(toast);
  while (host.children.length > 4) host.firstChild.remove();
  setTimeout(() => toast.remove(), type === "error" ? 10000 : 5000);
}

// ---------- Downloads ----------
export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export const pdfBlob = (bytes) => new Blob([bytes], { type: "application/pdf" });
export const canvasBlob = (canvas, type, quality) =>
  new Promise((res) => canvas.toBlob(res, type, quality));

// ---------- Lazy libraries (pinned versions, fetched on first use) ----------
const URLS = {
  pdfjs: "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js",
  pdfjsWorker: "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js",
  pdflib: "https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js",
  crypto: "https://cdn.jsdelivr.net/npm/@cantoo/pdf-lib@2.9.1/dist/pdf-lib.min.js",
  jszip: "https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js",
  tesseract: "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js",
};
const loading = new Map();
function loadScript(url, label) {
  if (!loading.has(url)) {
    loading.set(
      url,
      new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = url;
        s.async = true;
        s.onload = resolve;
        s.onerror = () => {
          loading.delete(url);
          s.remove();
          reject(new Error(`Could not load ${label}. Check your connection and try again.`));
        };
        document.head.append(s);
      }),
    );
  }
  return loading.get(url);
}

let stdPdfLib = null;
let cryptoPdfLib = null;
export const libs = {
  async pdfjs() {
    await loadScript(URLS.pdfjs, "the PDF reader (pdf.js)");
    const lib = window.pdfjsLib;
    if (!lib.GlobalWorkerOptions.workerSrc) lib.GlobalWorkerOptions.workerSrc = URLS.pdfjsWorker;
    return lib;
  },
  async pdflib() {
    if (!stdPdfLib) {
      await loadScript(URLS.pdflib, "the PDF writer (pdf-lib)");
      stdPdfLib = window.PDFLib;
    }
    return stdPdfLib;
  },
  /** pdf-lib fork with AES-256 encryption and decryption. Both builds use window.PDFLib, so keep them apart. */
  async crypto() {
    if (!cryptoPdfLib) {
      const std = await this.pdflib();
      await loadScript(URLS.crypto, "the encryption library");
      cryptoPdfLib = window.PDFLib;
      window.PDFLib = std;
    }
    return cryptoPdfLib;
  },
  async jszip() {
    await loadScript(URLS.jszip, "the ZIP library (JSZip)");
    return window.JSZip;
  },
  async tesseract() {
    await loadScript(URLS.tesseract, "the OCR engine (Tesseract.js)");
    return window.Tesseract;
  },
  /** Warm the two most used libraries once the page is idle. */
  warm() {
    const go = () => {
      this.pdflib().catch(() => {});
      this.pdfjs().catch(() => {});
    };
    if ("requestIdleCallback" in window) requestIdleCallback(go, { timeout: 4000 });
    else setTimeout(go, 1500);
  },
};

// ---------- Errors ----------
export class Cancelled extends Error {
  constructor() {
    super("Cancelled");
    this.name = "Cancelled";
  }
}

export function friendlyError(err) {
  const m = String(err?.message || err || "Unknown error");
  if (err?.name === "PasswordException" || /is encrypted|No password given|Incorrect Password/i.test(m))
    return "This PDF is password protected. Open the Password tool, choose Remove a password, then try again.";
  if (/Invalid PDF|No PDF header|InvalidPDFException|Failed to parse|Expected instance of PDFDict|trailer/i.test(m))
    return "This file could not be read as a PDF. It may be damaged.";
  if (/WinAnsi cannot encode/i.test(m)) {
    const ch = (m.match(/"(.)"/) || [])[1];
    return `The built-in PDF fonts cannot draw ${ch ? `the character "${ch}"` : "that character"}. Use Latin letters, digits and common punctuation.`;
  }
  if (/memory|allocation/i.test(m)) return "The browser ran out of memory. Try a smaller file or lower settings.";
  return m;
}

// ---------- Jobs: progress, cancel, busy state ----------
const allJobs = new Set();
/** Cancel whatever is running in one tool, e.g. because a new file replaced the old one. */
export function abortJobsIn(root) {
  for (const j of allJobs) if (root && root.contains(j.wrap)) j.abort();
}

export class Job {
  constructor({ wrap, runBtn, canRun = () => true }) {
    allJobs.add(this);
    this.wrap = wrap;
    this.runBtn = runBtn;
    this.canRun = canRun;
    this.fill = $(".ps-prog-fill", wrap);
    this.text = $(".ps-prog-text", wrap);
    this.bar = $(".ps-prog-bar", wrap);
    this.cancelBtn = $("[data-cancel]", wrap);
    this.result = byId(wrap.id.replace(/-prog$/, "-result")); // hidden while a new run is in progress
    this.busy = false;
    this.ctl = null;
    this.cancelBtn?.addEventListener("click", () => this.abort());
  }

  abort() {
    this.ctl?.abort();
  }

  /** Run fn({ set, signal, check }). Returns fn's result, or undefined if it failed or was cancelled. */
  async run(fn) {
    if (this.busy) return undefined;
    this.busy = true;
    this.ctl = new AbortController();
    const signal = this.ctl.signal;
    const set = (pct, msg) => {
      if (pct != null) {
        const v = clamp(Math.round(pct), 0, 100);
        this.fill.style.width = v + "%";
        this.bar.setAttribute("aria-valuenow", String(v));
      }
      if (msg != null) this.text.textContent = msg;
    };
    const check = () => {
      if (signal.aborted) throw new Cancelled();
    };
    if (this.runBtn) this.runBtn.disabled = true;
    if (this.result) this.result.hidden = true;
    this.wrap.hidden = false;
    set(0, "Starting…");
    try {
      return await fn({ set, signal, check });
    } catch (e) {
      if (e instanceof Cancelled || e?.name === "Cancelled" || e?.name === "AbortException") {
        notify("Cancelled. Nothing was saved.", "info");
      } else {
        console.error(e);
        notify(friendlyError(e), "error");
      }
      return undefined;
    } finally {
      this.wrap.hidden = true;
      this.busy = false;
      this.ctl = null;
      if (this.runBtn) this.runBtn.disabled = !this.canRun();
    }
  }
}

/** Show a result block and move reading position to it. `good: false` for a job that ran but gained nothing. */
export function showResult(el, { good = true } = {}) {
  el.hidden = false;
  icons();
  const heading = $("h3", el);
  enter(el.children, { y: 12, stagger: 45, duration: 340 });
  el.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  heading?.focus({ preventScroll: true });
  // Wait for the scroll above, so the atoms leave from where the tick ends up.
  if (good && heading) setTimeout(() => burst($("svg", heading) || heading), 400);
}

// ---------- Files ----------
const isPdf = (f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
const isImage = (f) => f.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name);
export const acceptors = { pdf: isPdf, image: isImage };

/** Check size and the %PDF header before any heavy work. */
export async function checkPdf(file, max = MAX_PDF_SIZE) {
  if (!file.size) {
    notify(`${file.name} is empty.`, "error");
    return false;
  }
  if (file.size > max) {
    notify(`${file.name} is ${fmtSize(file.size)}. The limit is ${fmtSize(max)}.`, "error");
    return false;
  }
  try {
    const head = await file.slice(0, 1024).text();
    if (!head.includes("%PDF")) {
      notify(`${file.name} does not look like a PDF.`, "error");
      return false;
    }
  } catch (_) {
    /* unreadable here, the real read will report it */
  }
  return true;
}

// ---------- Drop zones ----------
const zones = new Map(); // mode id -> { handle, el }
let activePane = "compress";
export const setActivePane = (id) => {
  activePane = id;
};

export function dropZone({ drop, input, accept = "pdf", multiple = false, label, onFiles }) {
  const test = acceptors[accept];
  const noun = accept === "pdf" ? "PDF" : "image";
  drop.setAttribute("role", "button");
  drop.tabIndex = 0;
  if (label) drop.setAttribute("aria-label", label);

  const handle = (list) => {
    const all = [...list];
    const ok = all.filter(test);
    if (!ok.length) {
      if (all.length) notify(`That is not ${accept === "pdf" ? "a" : "an"} ${noun} file.`, "error");
      return;
    }
    if (ok.length < all.length) notify(`Skipped ${all.length - ok.length} file(s) that are not ${noun}s.`, "info");
    if (!multiple && ok.length > 1) notify("This tool takes one file. Using the first.", "info");
    if (!multiple) abortJobsIn(drop.closest(".mode-pane")); // a new file replaces the one being worked on
    onFiles(multiple ? ok : [ok[0]]);
  };

  drop.addEventListener("click", (e) => {
    if (e.target === input) return;
    input.click();
  });
  drop.addEventListener("keydown", (e) => {
    if (e.target !== drop) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      input.click();
    }
  });
  input.addEventListener("change", () => {
    const files = [...input.files];
    input.value = ""; // so choosing the same file again still fires
    if (files.length) handle(files);
  });
  drop.addEventListener("dragover", (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    drop.classList.add("dragover");
  });
  drop.addEventListener("dragleave", (e) => {
    if (!drop.contains(e.relatedTarget)) drop.classList.remove("dragover");
  });
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    drop.classList.remove("dragover");
    handle(e.dataTransfer.files);
  });

  // Keyed by mode id ("split"), the same id setActivePane gets; the pane element id is "pane-split".
  const pane = drop.closest(".mode-pane");
  const modeId = pane ? pane.id.replace(/^pane-/, "") : "";
  if (modeId && !zones.has(modeId)) zones.set(modeId, { handle, el: drop });
  return {
    handle,
    setHasFile(v) {
      drop.classList.toggle("has-file", v);
      if (v) enter($(".ps-file", pane), { y: -10, duration: 300 }); // the file lands under the drop zone
    },
  };
}

/** Dropping a file anywhere on the page goes to the open tool, instead of the browser opening it. */
export function pageDropTarget() {
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  window.addEventListener("dragover", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    zones.get(activePane)?.el.classList.add("dragover");
  });
  window.addEventListener("dragleave", (e) => {
    if (e.relatedTarget === null) zones.get(activePane)?.el.classList.remove("dragover");
  });
  window.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    const z = zones.get(activePane);
    z?.el.classList.remove("dragover");
    z?.handle(e.dataTransfer.files);
  });
}

// ---------- Modes registry and "keep working on this file" ----------
export const modes = {}; // id -> { load(file) }
let switchMode = () => {};
export const bindModeSwitcher = (fn) => {
  switchMode = fn;
};

const NEXT_LABEL = {
  compress: "Compress",
  rotate: "Rotate",
  reorder: "Reorder or delete pages",
  extract: "Extract pages",
  pagenumbers: "Add page numbers",
  watermark: "Watermark",
  protect: "Password",
  meta: "Metadata",
  crop: "Crop",
  split: "Split",
  sign: "Sign or stamp",
  nup: "Pages per sheet",
  totext: "Extract text",
};
export function offerNext(container, blob, name, targets) {
  container.replaceChildren();
  container.hidden = !targets.length;
  if (!targets.length) return;
  container.append(h("span", { text: "Keep working on this file:" }));
  for (const id of targets) {
    container.append(
      h("button", {
        type: "button",
        class: "ps-link-btn",
        text: NEXT_LABEL[id] || id,
        onclick: () => {
          const file = new File([blob], name, { type: "application/pdf" });
          switchMode(id);
          abortJobsIn(byId("pane-" + id));
          modes[id]?.load(file);
        },
      }),
    );
  }
}

// ---------- Page ranges ----------
/**
 * Parse "1-3, 5, 8-" against a page count. Words odd, even and all are accepted.
 * Returns { groups: [[from, to], ...] in the order typed, pages: sorted unique, error }.
 */
export function parseRanges(text, max) {
  const out = { groups: [], pages: [], error: "" };
  const parts = String(text || "")
    .replace(/\s*(?:-|\u2013|\u2014|\bto\b)\s*/gi, "-") // "1 - 3", "5 to 9"
    .split(/[,;\s]+/)
    .filter(Boolean);
  if (!parts.length) {
    out.error = "Enter at least one page or range, for example 1-3, 5.";
    return out;
  }
  const set = new Set();
  for (const raw of parts) {
    const p = raw.toLowerCase();
    let from;
    let to;
    if (p === "all") [from, to] = [1, max];
    else if (p === "odd" || p === "even") {
      for (let i = p === "odd" ? 1 : 2; i <= max; i += 2) {
        out.groups.push([i, i]);
        set.add(i);
      }
      continue;
    } else {
      const m = p.match(/^(\d*)(-)?(\d*)$/);
      if (!m || (!m[1] && !m[3])) {
        out.error = `Could not read "${raw}". Use numbers and ranges such as 2, 4-6 or 9-.`;
        return out;
      }
      if (!m[2]) {
        from = to = parseInt(m[1], 10);
      } else {
        from = m[1] ? parseInt(m[1], 10) : 1;
        to = m[3] ? parseInt(m[3], 10) : max;
      }
    }
    if (from < 1 || to < 1 || from > max || to > max) {
      out.error = `"${raw}" is outside this file's ${plural(max, "page")}.`;
      return out;
    }
    if (from > to) {
      out.error = `"${raw}" runs backwards. Write it as ${to}-${from}.`;
      return out;
    }
    out.groups.push([from, to]);
    for (let i = from; i <= to; i++) set.add(i);
  }
  out.pages = [...set].sort((a, b) => a - b);
  return out;
}

export const groupLabel = ([a, b]) => (a === b ? `${a}` : `${a}-${b}`);

// ---------- pdf.js helpers ----------
export async function openPdfJs(file) {
  const lib = await libs.pdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  return lib.getDocument({ data }).promise;
}

/**
 * Read page count, first page size (pt) and the info dictionary without rendering.
 * With thumb: true, also a small picture of page 1 as an object URL (the caller revokes it).
 */
export async function inspectPdf(file, { thumb = false } = {}) {
  const pdf = await openPdfJs(file);
  try {
    const first = await pdf.getPage(1);
    const vp = first.getViewport({ scale: 1 });
    let info = {};
    try {
      info = (await pdf.getMetadata()).info || {};
    } catch (_) {
      /* metadata is optional */
    }
    let url = "";
    if (thumb) {
      try {
        const canvas = await renderPageCanvas(first, 96);
        const blob = await canvasBlob(canvas, "image/jpeg", 0.85);
        if (blob) url = URL.createObjectURL(blob);
      } catch (_) {
        /* a page that cannot be drawn can still be merged */
      }
    }
    return { pages: pdf.numPages, width: vp.width, height: vp.height, info, thumb: url };
  } finally {
    pdf.destroy();
  }
}

export async function renderPageCanvas(page, targetWidth) {
  const vp1 = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: targetWidth / vp1.width });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(vp.width));
  canvas.height = Math.max(1, Math.ceil(vp.height));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; // paper is white even on dark themes
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return canvas;
}

/** Render page thumbnails into .ps-thumb-page hosts when they scroll into view. */
export function lazyThumbs(pdf, hosts, { width = 220 } = {}) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const queue = [];
  const urls = [];
  let alive = true;
  let busy = false;
  const pump = async () => {
    if (busy) return;
    busy = true;
    while (alive && queue.length) {
      const host = queue.shift();
      try {
        const page = await pdf.getPage(parseInt(host.dataset.page, 10));
        const canvas = await renderPageCanvas(page, width * dpr);
        page.cleanup();
        if (!alive) break;
        // Keep a compressed image instead of the raw canvas: a 500-page file
        // would otherwise hold about 1 MB of pixels per thumbnail.
        const blob = await canvasBlob(canvas, "image/jpeg", 0.82);
        const img = h("img", { alt: "", decoding: "async", draggable: "false" });
        if (blob) {
          const url = URL.createObjectURL(blob);
          urls.push(url);
          img.src = url;
          img.width = canvas.width;
          img.height = canvas.height;
        }
        canvas.width = canvas.height = 0;
        if (!alive) break;
        host.querySelector("canvas, img")?.remove();
        host.prepend(blob ? img : canvas);
        host.classList.remove("loading");
        enter(host, { y: 0, scale: 0.94, duration: 300 });
        host.dispatchEvent(new CustomEvent("thumb-ready", { bubbles: true }));
      } catch (e) {
        host.classList.remove("loading");
      }
    }
    busy = false;
  };
  const io = new IntersectionObserver(
    (entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        io.unobserve(en.target);
        queue.push(en.target);
      }
      pump();
    },
    { rootMargin: "300px" },
  );
  hosts.forEach((host) => {
    host.classList.add("loading");
    io.observe(host);
  });
  return {
    destroy() {
      alive = false;
      io.disconnect();
      urls.forEach((u) => URL.revokeObjectURL(u));
      try {
        pdf.destroy();
      } catch (_) {
        /* already gone */
      }
    },
  };
}

// ---------- Saved settings and slider read-outs ----------
const SETTINGS_KEY = "pdfstudio.settings.v1";
export function persistSettings() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") || {};
  } catch (_) {
    saved = {};
  }
  const els = $$("[data-persist]");
  for (const el of els) {
    if (!el.id || !(el.id in saved)) continue;
    if (el.type === "checkbox" || el.type === "radio") el.checked = !!saved[el.id];
    else if (el.tagName === "SELECT") {
      if ([...el.options].some((o) => o.value === saved[el.id])) el.value = saved[el.id];
    } else el.value = saved[el.id];
  }
  const save = (e) => {
    if (!e.target.matches?.("[data-persist]")) return;
    const data = {};
    for (const el of els) {
      if (!el.id) continue;
      data[el.id] = el.type === "checkbox" || el.type === "radio" ? el.checked : el.value;
    }
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(data));
    } catch (_) {
      /* storage blocked: settings just will not persist */
    }
  };
  document.addEventListener("change", save);
  document.addEventListener("input", save);
}

/** Sliders with data-out="id" write their value into that element. */
export function bindOutputs() {
  for (const range of $$("input[type=range][data-out]")) {
    const out = byId(range.dataset.out);
    if (!out) continue;
    const update = () => {
      out.textContent = range.value;
    };
    range.addEventListener("input", update);
    update();
  }
}

// ---------- Page geometry for writing into PDFs (pdf-lib) ----------
/** The visible page area of a pdf-lib page: crop box, plus its display rotation. */
export function pageBox(page) {
  const cb = page.getCropBox();
  // Some files carry odd values such as 45; viewers snap to quarter turns, so do the same.
  const R = ((Math.round((page.getRotation().angle || 0) / 90) * 90) % 360 + 360) % 360;
  return { x: cb.x, y: cb.y, w: cb.width, h: cb.height, R };
}
export const visibleSize = (b) => (b.R === 90 || b.R === 270 ? { w: b.h, h: b.w } : { w: b.w, h: b.h });
/** Convert a point in the visible page (pt, origin bottom-left) to PDF page coordinates. */
export function visToPdf(b, xv, yv) {
  switch (b.R) {
    case 90:
      return { x: b.x + (b.w - yv), y: b.y + xv };
    case 180:
      return { x: b.x + (b.w - xv), y: b.y + (b.h - yv) };
    case 270:
      return { x: b.x + yv, y: b.y + (b.h - xv) };
    default:
      return { x: b.x + xv, y: b.y + yv };
  }
}
/**
 * Where to draw a w-by-h object (text box or image) so its centre lands on the
 * visible point (cx, cy) and it appears rotated `deg` degrees counter-clockwise.
 * Returns pdf-lib's x, y (bottom-left origin before rotation) and rotation.
 */
export function placeCentered(b, cx, cy, w, h, deg) {
  const c = visToPdf(b, cx, cy);
  const phi = ((deg + b.R) * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  return { x: c.x - (cos * w) / 2 + (sin * h) / 2, y: c.y - (sin * w) / 2 - (cos * h) / 2, rotate: deg + b.R };
}
/** Half extents of a rotated w-by-h box, to keep corners inside the margin. */
export function rotatedHalfExtents(w, h, deg) {
  const r = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(r));
  const s = Math.abs(Math.sin(r));
  return { ex: (w * c + h * s) / 2, ey: (w * s + h * c) / 2 };
}

export function hexToRgb01(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  const n = m ? parseInt(m[1], 16) : 0x888888;
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
}

// ---------- Reorderable rows (drag, plus buttons wired by the caller) ----------
export function enableRowDnD(list, onMove) {
  let from = -1;
  const clear = () => $$(".ps-row", list).forEach((r) => r.classList.remove("dragging", "drop-target"));
  list.addEventListener("dragstart", (e) => {
    const li = e.target.closest?.(".ps-row");
    if (!li) return;
    from = Number(li.dataset.index);
    li.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(from));
  });
  list.addEventListener("dragend", () => {
    clear();
    from = -1;
  });
  list.addEventListener("dragover", (e) => {
    const li = e.target.closest?.(".ps-row");
    if (from < 0 || !li) return;
    e.preventDefault();
    e.stopPropagation();
    $$(".drop-target", list).forEach((r) => r.classList.remove("drop-target"));
    li.classList.add("drop-target");
  });
  list.addEventListener("drop", (e) => {
    const li = e.target.closest?.(".ps-row");
    if (from < 0 || !li) return;
    e.preventDefault();
    e.stopPropagation();
    const to = Number(li.dataset.index);
    const src = from;
    clear();
    from = -1;
    if (to !== src) onMove(src, to);
  });
}

/** Move one item of an array from index a to index b. */
export function moveItem(arr, a, b) {
  if (a === b || a < 0 || b < 0 || a >= arr.length || b >= arr.length) return;
  arr.splice(b, 0, arr.splice(a, 1)[0]);
}

/** Build one row of a reorderable list. Returns { li, up, down, remove }. */
export function listRow({ id, index, count, name, meta, metaError, thumb, onUp, onDown, onRemove }) {
  const li = h("li", { class: "ps-row", draggable: "true", dataset: { index: String(index), id: String(id) } });
  li.append(h("i", { class: "ps-row-grip", "data-lucide": "grip-vertical", "aria-hidden": "true" }));
  li.append(h("span", { class: "ps-row-index", text: String(index + 1) }));
  if (thumb) li.append(thumb);
  li.append(
    h(
      "span",
      { class: "ps-row-text" },
      h("span", { class: "ps-row-name", text: name, title: name }),
      h("span", { class: "ps-row-meta" + (metaError ? " err" : ""), text: meta }),
    ),
  );
  const btn = (act, ic, label, fn, disabled, extra = "") =>
    h(
      "button",
      { type: "button", class: "ps-icon-btn " + extra, "aria-label": `${label}: ${name}`, title: label, "data-act": act, disabled, onclick: fn },
      icon(ic),
    );
  const up = btn("up", "arrow-up", "Move up", onUp, index === 0);
  const down = btn("down", "arrow-down", "Move down", onDown, index === count - 1);
  const remove = btn("remove", "x", "Remove", onRemove, false, "danger");
  li.append(h("span", { class: "ps-row-actions" }, up, down, remove));
  return li;
}

// ---------- Page 1 preview with a canvas overlay (watermark, numbers, crop) ----------
export async function mountPagePreview(box, file, width = 680, alive = () => true) {
  box.replaceChildren(h("div", { class: "ps-preview-empty", text: "Loading preview…" }));
  const pdf = await openPdfJs(file);
  try {
    const page = await pdf.getPage(1);
    const vp1 = page.getViewport({ scale: 1 });
    const canvas = await renderPageCanvas(page, width);
    const overlay = h("canvas", { class: "overlay", "aria-hidden": "true" });
    overlay.width = canvas.width;
    overlay.height = canvas.height;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "Preview of page 1");
    if (!alive()) throw new Cancelled(); // a newer file took over this preview
    box.replaceChildren(canvas, overlay);
    return { canvas, overlay, wPt: vp1.width, hPt: vp1.height, k: canvas.width / vp1.width };
  } catch (e) {
    if (alive()) box.replaceChildren(h("div", { class: "ps-preview-empty", text: "Preview is not available for this file." }));
    throw e;
  } finally {
    pdf.destroy();
  }
}

export const previewEmpty = (box, text = "Page 1 appears here") =>
  box.replaceChildren(h("div", { class: "ps-preview-empty", text }));

/** Page numbers picked by a quick-select button. */
export function selectionFor(kind, total, current) {
  const out = new Set();
  for (let i = 1; i <= total; i++) {
    if (kind === "all") out.add(i);
    else if (kind === "odd" && i % 2 === 1) out.add(i);
    else if (kind === "even" && i % 2 === 0) out.add(i);
    else if (kind === "invert" && !current.has(i)) out.add(i);
  }
  return out;
}

/** A page tile with a checkbox. Returns { li, host, input }. */
export function selectTile(n, { checked, onChange }) {
  const input = h("input", { type: "checkbox", "aria-label": `Select page ${n}` });
  input.checked = !!checked;
  input.addEventListener("change", () => onChange(n, input.checked));
  const host = h("span", { class: "ps-thumb-page", dataset: { page: String(n) } });
  const li = h(
    "li",
    { class: "ps-thumb" },
    h("label", { class: "ps-thumb-select" }, input, host),
    h("div", { class: "ps-thumb-foot" }, h("span", { class: "name", text: `Page ${n}` })),
  );
  return { li, host, input };
}

// ---------- Shared loaders and limits ----------
/**
 * Open a file with pdf-lib. PDFs that open without a password but carry owner
 * restrictions ("encrypted" with an empty user password) are common for papers
 * and statements; pdf-lib refuses them, so decrypt with the crypto build and
 * hand back a plain pdf-lib document that every tool can use.
 */
export async function loadPdfLib(file, { lib } = {}) {
  const L = lib || (await libs.pdflib());
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    return await L.PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e) {
    if (!/encrypt/i.test(String(e?.message))) throw e;
    const C = await libs.crypto();
    let doc;
    try {
      doc = await C.PDFDocument.load(bytes, { password: "", updateMetadata: false });
    } catch (_) {
      throw e; // it needs a real password: the caller explains that
    }
    const plain = await doc.save();
    return L.PDFDocument.load(plain, { updateMetadata: false });
  }
}

/** iOS Safari refuses canvases above about 16.7 million pixels. Keep renders under that. */
export const MAX_CANVAS_PIXELS = 16e6;
export function areaCappedScale(scale, wPt, hPt) {
  return Math.min(scale, Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, wPt * hPt)));
}

/** Show or clear an error under a field, linked for screen readers. */
export function fieldError(input, errEl, msg) {
  if (!errEl) return;
  errEl.textContent = msg || "";
  errEl.hidden = !msg;
  if (!errEl.getAttribute("role")) errEl.setAttribute("role", "alert");
  if (!input) return;
  if (msg) {
    input.setAttribute("aria-invalid", "true");
    if (errEl.id) input.setAttribute("aria-describedby", errEl.id);
  } else input.removeAttribute("aria-invalid");
}
