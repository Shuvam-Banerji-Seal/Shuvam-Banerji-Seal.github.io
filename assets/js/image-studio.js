/**
 * Image Studio: batch compress, resize, crop, rotate, adjust, watermark and
 * convert images in the browser. Files never leave the page. Each file is
 * decoded, drawn on a canvas with the chosen transform, adjusted in a worker,
 * and re-encoded (which also strips EXIF metadata).
 */
import { applyLook, palette, isNeutral } from "./image-studio/pixels.js";

const $ = (sel, root = document) => root.querySelector(sel);
const byId = (id) => document.getElementById(id);

/** Element builder. Text always goes through textContent, so file names cannot inject markup. */
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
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
const icon = (name) => h("i", { "data-lucide": name, "aria-hidden": "true" });
const icons = () => {
  try {
    window.lucide?.createIcons();
  } catch (_) {
    /* decoration only */
  }
};

const fmtSize = (b) =>
  b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(2)} MB`;
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const baseName = (n) => String(n || "image").replace(/\.[^./\\]+$/, "");
const safe = (s) => s.replace(/[\\/:*?"<>|]+/g, "-");
const tick = () => new Promise((r) => setTimeout(r, 0));

const MAX_FILE = 80 * 1024 * 1024; // 80 MB per image
const MAX_PIXELS = 100e6; // refuse anything the canvas could not hold anyway
const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/avif": "avif" };
const SETTINGS_KEY = "imagestudio.settings.v1";

// ---------- Toasts ----------
function notify(msg, type = "info") {
  const host = byId("im-toasts");
  const toast = h(
    "div",
    { class: `im-toast ${type}`, role: type === "error" ? "alert" : "status" },
    h("span", { class: "msg", text: msg }),
    h("button", { type: "button", "aria-label": "Dismiss", text: "×", onclick: () => toast.remove() }),
  );
  host.append(toast);
  while (host.children.length > 4) host.firstChild.remove();
  setTimeout(() => toast.remove(), type === "error" ? 9000 : 4500);
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function loadScriptOnce(src, test, what) {
  if (test()) return Promise.resolve(test());
  return new Promise((resolve, reject) => {
    const s = h("script", { src });
    s.onload = () => resolve(test());
    s.onerror = () => {
      s.remove();
      reject(new Error(`Could not load ${what}. Check your connection.`));
    };
    document.head.append(s);
  });
}
let pdfLib = null;
function loadPdfLib() {
  pdfLib ??= loadScriptOnce("https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js", () => window.PDFLib, "the PDF writer").catch((e) => {
    pdfLib = null;
    throw e;
  });
  return pdfLib;
}

let zipLib = null;
function loadJsZip() {
  if (window.JSZip) return Promise.resolve(window.JSZip);
  zipLib ??= new Promise((resolve, reject) => {
    const s = h("script", { src: "https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js" });
    s.onload = () => resolve(window.JSZip);
    s.onerror = () => {
      zipLib = null;
      reject(new Error("Could not load the ZIP library. Check your connection."));
    };
    document.head.append(s);
  });
  return zipLib;
}

// ---------- Elements ----------
const drop = byId("img-drop");
const input = byId("img-input");
const batch = byId("img-batch");
const summary = byId("img-summary");
const statusEl = byId("img-status");
const statusText = byId("img-status-text");
const fmtSel = byId("out-format");
const qSlider = byId("quality");
const qVal = byId("q-val");
const maxW = byId("max-w");
const maxH = byId("max-h");
const scalePct = byId("scale-pct");
const targetKb = byId("target-kb");
const cropRatio = byId("crop-ratio");
const rotateSel = byId("rotate");
const flipH = byId("flip-h");
const flipV = byId("flip-v");
const gray = byId("grayscale");
const bgColor = byId("bg-color");
const suffix = byId("name-suffix");
const preset = byId("img-preset");
const fitSel = byId("fit-mode");
const lookSel = byId("look");
const LOOK_IDS = ["adj-brightness", "adj-contrast", "adj-saturation", "adj-warmth", "adj-blur", "adj-sharpen"];
const wmText = byId("wm-text");

let items = []; // { id, file, state: "queued"|"working"|"done"|"error", out, error, origW, origH }
let uid = 0;
let runToken = 0;
let timer = 0;
let settingsSeen = false;

// ---------- Settings ----------
const PRESETS = {
  web: { fmt: "image/webp", q: 80, w: 1920, h: 0, ratio: "0", pct: 100, kb: 0 },
  email: { fmt: "image/jpeg", q: 72, w: 1280, h: 0, ratio: "0", pct: 100, kb: 0 },
  thumb: { fmt: "image/webp", q: 75, w: 512, h: 512, ratio: "0", pct: 100, kb: 0 },
  square: { fmt: "image/jpeg", q: 88, w: 1080, h: 1080, ratio: "1", pct: 100, kb: 0 },
  avatar: { fmt: "image/webp", q: 85, w: 256, h: 256, ratio: "1", pct: 100, kb: 0 },
};

/** Looks are just slider positions, so a look can be tuned after picking it. */
const LOOKS = {
  none: [0, 0, 0, 0, 0, 0],
  vivid: [0, 12, 35, 0, 0, 20],
  warm: [4, 6, 10, 40, 0, 0],
  cool: [0, 6, 0, -40, 0, 0],
  fade: [10, -25, -20, 6, 0, 0],
  sepia: [4, 8, -100, 70, 0, 0],
  noir: [-4, 45, -100, 0, 0, 25],
  soft: [6, -10, 0, 8, 2, 0],
  crisp: [0, 10, 5, 0, 0, 60],
};

function readLook() {
  const v = (id) => parseInt(byId(id).value, 10) || 0;
  return {
    brightness: v("adj-brightness") / 100,
    contrast: v("adj-contrast") / 100,
    saturation: v("adj-saturation") / 100,
    warmth: v("adj-warmth") / 100,
    blur: v("adj-blur"),
    sharpen: v("adj-sharpen") / 100,
    gray: gray.checked,
  };
}

function readSettings() {
  return {
    fit: fitSel.value,
    look: readLook(),
    wm: wmText.value.trim()
      ? {
          text: wmText.value.trim(),
          pos: byId("wm-pos").value,
          size: (parseInt(byId("wm-size").value, 10) || 4) / 100,
          opacity: (parseInt(byId("wm-opacity").value, 10) || 50) / 100,
          color: byId("wm-color").value || "#ffffff",
        }
      : null,
    fmt: fmtSel.value,
    q: parseInt(qSlider.value, 10) / 100,
    maxW: Math.max(0, parseInt(maxW.value, 10) || 0),
    maxH: Math.max(0, parseInt(maxH.value, 10) || 0),
    pct: Math.min(100, Math.max(5, parseInt(scalePct.value, 10) || 100)) / 100,
    targetBytes: Math.max(0, parseFloat(targetKb.value) || 0) * 1024,
    ratio: parseFloat(cropRatio.value) || 0,
    rotate: parseInt(rotateSel.value, 10) || 0,
    flipH: flipH.checked,
    flipV: flipV.checked,
    gray: gray.checked,
    bg: bgColor.value || "#ffffff",
    suffix: suffix.value,
  };
}

function syncControls() {
  const fmt = fmtSel.value;
  const lossy = fmt !== "image/png";
  qSlider.disabled = !lossy;
  targetKb.disabled = !lossy;
  byId("q-field").style.opacity = lossy ? "" : "0.55";
  byId("target-field").style.opacity = lossy ? "" : "0.55";
  byId("bg-field").hidden = fmt !== "image/jpeg" && fitSel.value !== "pad";
  const exact = fitSel.value !== "shrink";
  byId("fit-hint").textContent = exact
    ? (parseInt(maxW.value, 10) || 0) > 0 && (parseInt(maxH.value, 10) || 0) > 0
      ? `Every image comes out at exactly ${maxW.value} by ${maxH.value} px, enlarged if needed.`
      : "Set both a width and a height for an exact size."
    : "0 keeps the original. Images are never enlarged.";
  byId("max-w-label").textContent = exact ? "Width (px)" : "Max width (px)";
  byId("max-h-label").textContent = exact ? "Height (px)" : "Max height (px)";
  for (const id of LOOK_IDS) byId(id + "-val").textContent = byId(id).value;
  byId("wm-size-val").textContent = byId("wm-size").value;
  byId("wm-opacity-val").textContent = byId("wm-opacity").value;
  qVal.textContent = qSlider.value;
  byId("scale-val").textContent = scalePct.value;
  byId("suffix-demo").textContent = suffix.value;
  const ext = EXT[fmt];
  byId("suffix-demo").nextSibling && (byId("suffix-demo").nextSibling.textContent = "." + ext);
}

function applyPreset(name) {
  const p = PRESETS[name];
  if (!p) return;
  fmtSel.value = p.fmt;
  qSlider.value = p.q;
  maxW.value = p.w;
  maxH.value = p.h;
  cropRatio.value = p.ratio;
  scalePct.value = p.pct;
  targetKb.value = p.kb;
  fitSel.value = "shrink";
  syncControls();
}

function saveSettings() {
  const data = {};
  document.querySelectorAll("[data-persist]").forEach((el) => {
    if (el.id) data[el.id] = el.type === "checkbox" ? el.checked : el.value;
  });
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(data));
  } catch (_) {
    /* settings just will not persist */
  }
}

function restoreSettings() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") || {};
  } catch (_) {
    saved = {};
  }
  document.querySelectorAll("[data-persist]").forEach((el) => {
    if (!(el.id in saved)) return;
    if (el.type === "checkbox") return void (el.checked = !!saved[el.id]);
    if (el.tagName === "SELECT" && ![...el.options].some((o) => o.value === saved[el.id])) return;
    el.value = saved[el.id];
  });
}

// ---------- File intake ----------
const isImage = (f) => f.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name);

function addFiles(list) {
  const all = [...list];
  const ok = all.filter(isImage);
  if (!ok.length) {
    if (all.length) notify("Those files are not images.", "error");
    return;
  }
  if (ok.length < all.length) notify(`Skipped ${all.length - ok.length} file(s) that are not images.`, "info");
  const fresh = [];
  for (const file of ok) {
    if (file.size > MAX_FILE) {
      notify(`${file.name} is ${fmtSize(file.size)}. The limit is ${fmtSize(MAX_FILE)} per image.`, "error");
      continue;
    }
    const it = { id: ++uid, file, state: "queued", out: null, error: "", origW: 0, origH: 0 };
    items.push(it);
    fresh.push(it);
  }
  if (!fresh.length) return;
  // On a phone, tuck the settings away so the results are not pushed off screen.
  if (!settingsSeen && matchMedia("(max-width: 640px)").matches) byId("img-settings").open = false;
  settingsSeen = true;
  renderAll();
  run(fresh);
}

drop.addEventListener("click", (e) => {
  if (e.target !== input) input.click();
});
drop.addEventListener("keydown", (e) => {
  if (e.target === drop && (e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    input.click();
  }
});
input.addEventListener("change", () => {
  const files = [...input.files];
  input.value = ""; // choosing the same file again must still fire
  addFiles(files);
});
drop.addEventListener("dragleave", (e) => {
  if (!drop.contains(e.relatedTarget)) drop.classList.remove("dragover");
});

const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
window.addEventListener("dragover", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  drop.classList.add("dragover");
});
window.addEventListener("dragleave", (e) => {
  if (e.relatedTarget === null) drop.classList.remove("dragover");
});
window.addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  drop.classList.remove("dragover");
  addFiles(e.dataTransfer.files);
});
document.addEventListener("paste", (e) => {
  const files = [...(e.clipboardData?.items || [])].filter((i) => i.kind === "file" && i.type.startsWith("image/")).map((i) => i.getAsFile());
  if (files.length) {
    e.preventDefault();
    addFiles(files.map((f, i) => (f.name && f.name !== "image.png" ? f : new File([f], `pasted-${Date.now()}-${i + 1}.${(f.type.split("/")[1] || "png").replace("jpeg", "jpg")}`, { type: f.type }))));
  }
});

// ---------- Processing ----------
function canvasToBlob(canvas, type, q) {
  return new Promise((res) => canvas.toBlob(res, type, q));
}

// ---------- Adjustments worker (one is enough: files are processed in turn) ----------
let worker = null;
let workerBroken = false;
let jobId = 0;
const pending = new Map();
function getWorker() {
  if (workerBroken || typeof Worker === "undefined") return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("./image-studio/worker.js", import.meta.url), { type: "module" });
    worker.onmessage = (e) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.error) p.reject(new Error(e.data.error));
      else p.resolve(e.data.buffer);
    };
    worker.onerror = (e) => {
      e.preventDefault?.();
      workerBroken = true; // fall back to the main thread from now on
      worker?.terminate();
      worker = null;
      for (const p of pending.values()) p.reject(new Error("worker"));
      pending.clear();
    };
  } catch (_) {
    workerBroken = true;
    worker = null;
  }
  return worker;
}

/** Adjust the canvas pixels, in the worker when possible. */
async function adjust(canvas, look) {
  const ctx = canvas.getContext("2d");
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const w = getWorker();
  if (w) {
    try {
      const id = ++jobId;
      const buffer = await new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        w.postMessage({ id, buffer: img.data.buffer, w: img.width, h: img.height, look }, [img.data.buffer]);
      });
      ctx.putImageData(new ImageData(new Uint8ClampedArray(buffer), img.width, img.height), 0, 0);
      return;
    } catch (_) {
      workerBroken = true; // the buffer went with the message, so read the pixels again
    }
  }
  const again = ctx.getImageData(0, 0, canvas.width, canvas.height);
  applyLook(again.data, again.width, again.height, look);
  ctx.putImageData(again, 0, 0);
}

/** Size after rotate, crop, percent and the size fields. */
function targetSize(sw, sh, s) {
  const turned = s.rotate === 90 || s.rotate === 270;
  const rw = turned ? sh : sw;
  const rh = turned ? sw : sh;
  const exact = s.fit !== "shrink" && s.maxW > 0 && s.maxH > 0;
  let ratio = s.ratio;
  if (exact && s.fit === "cover") ratio = s.maxW / s.maxH;
  let cw = rw;
  let ch = rh;
  if (ratio > 0) {
    if (rw / rh > ratio) cw = rh * ratio;
    else ch = rw / ratio;
  }
  if (exact) {
    // Exact output size. Pad fits the picture inside it; cover fills it after cropping.
    const k = Math.min(s.maxW / cw, s.maxH / ch);
    return { w: s.maxW, h: s.maxH, cw, ch, k, contentW: Math.max(1, Math.round(cw * k)) };
  }
  let k = s.pct;
  if (s.maxW > 0) k = Math.min(k, s.maxW / cw);
  if (s.maxH > 0) k = Math.min(k, s.maxH / ch);
  k = Math.min(1, k);
  const w = Math.max(1, Math.round(cw * k));
  return { w, h: Math.max(1, Math.round(ch * k)), cw, ch, k, contentW: w };
}

/** Draw the source into a w by h canvas with rotation, flips and a centred crop. */
function draw(bitmap, sw, sh, t, s) {
  const { w, h: h2, cw, contentW } = t;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h2;
  const ctx = canvas.getContext("2d", { willReadFrequently: !isNeutral(s.look) });
  if (s.fmt === "image/jpeg" || s.fit === "pad") {
    ctx.fillStyle = s.bg; // JPEG has no alpha, and padding takes the chosen colour
    ctx.fillRect(0, 0, w, h2);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.save();
  if (contentW < w || t.ch * t.k < h2 - 0.5) {
    // padded: clip to the picture so the crop does not spill into the border
    const ph = Math.round(t.ch * t.k);
    ctx.beginPath();
    ctx.rect(Math.round((w - contentW) / 2), Math.round((h2 - ph) / 2), contentW, ph);
    ctx.clip();
  }
  ctx.translate(w / 2, h2 / 2);
  ctx.scale(contentW / cw, contentW / cw);
  ctx.scale(s.flipH ? -1 : 1, s.flipV ? -1 : 1);
  ctx.rotate((s.rotate * Math.PI) / 180);
  ctx.drawImage(bitmap, -sw / 2, -sh / 2, sw, sh);
  ctx.restore();
  return canvas;
}

/** Text watermark, drawn after adjustments so it stays sharp. */
function stampText(canvas, wm) {
  const ctx = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  const size = Math.max(10, Math.round(Math.min(W, H) * wm.size));
  ctx.save();
  ctx.globalAlpha = wm.opacity;
  ctx.fillStyle = wm.color;
  ctx.font = `600 ${size}px "Hanken Grotesk", system-ui, sans-serif`;
  ctx.textBaseline = "middle";
  const tw = ctx.measureText(wm.text).width;
  const m = size;
  if (wm.pos === "tile") {
    ctx.translate(W / 2, H / 2);
    ctx.rotate(-Math.PI / 6);
    ctx.textAlign = "center";
    const stepX = tw + size * 3;
    const stepY = size * 4;
    const R = Math.hypot(W, H) / 2 + stepX;
    for (let y = -R, row = 0; y <= R; y += stepY, row++) {
      for (let x = -R + (row % 2) * (stepX / 2); x <= R; x += stepX) ctx.fillText(wm.text, x, y);
    }
  } else {
    const left = wm.pos.endsWith("left");
    const right = wm.pos.endsWith("right");
    ctx.textAlign = left ? "left" : right ? "right" : "center";
    const x = left ? m : right ? W - m : W / 2;
    const y = wm.pos.startsWith("top") ? m : wm.pos === "centre" ? H / 2 : H - m;
    ctx.fillText(wm.text, x, y);
  }
  ctx.restore();
}

/** The main colours, read from a small copy of the result. */
function colours(canvas) {
  const k = Math.min(1, 64 / Math.max(canvas.width, canvas.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(canvas.width * k));
  c.height = Math.max(1, Math.round(canvas.height * k));
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, c.width, c.height);
  return palette(ctx.getImageData(0, 0, c.width, c.height).data, 6);
}

/** Highest quality that fits the byte budget; shrinks the picture if quality alone cannot. */
async function encodeToTarget(canvas, type, targetBytes, startQ) {
  let c = canvas;
  for (let round = 0; round < 6; round++) {
    let lo = 0.05;
    let hi = Math.min(0.95, startQ);
    let best = await canvasToBlob(c, type, lo);
    if (best && best.size <= targetBytes) {
      for (let i = 0; i < 6; i++) {
        const mid = (lo + hi) / 2;
        const b = await canvasToBlob(c, type, mid);
        if (b && b.size <= targetBytes) {
          best = b;
          lo = mid;
        } else hi = mid;
      }
      return { blob: best, w: c.width, h: c.height, q: lo };
    }
    const w = Math.max(16, Math.round(c.width * 0.8));
    const h2 = Math.max(16, Math.round(c.height * 0.8));
    const smaller = document.createElement("canvas");
    smaller.width = w;
    smaller.height = h2;
    const ctx = smaller.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(c, 0, 0, w, h2);
    c = smaller;
  }
  const blob = await canvasToBlob(c, type, 0.05);
  return { blob, w: c.width, h: c.height, q: 0.05 };
}

async function processOne(file, s) {
  const bitmap = await createImageBitmap(file); // applies EXIF rotation
  try {
    const sw = bitmap.width;
    const sh = bitmap.height;
    if (sw * sh > MAX_PIXELS) throw new Error("This image has too many pixels for the browser to process.");
    const t = targetSize(sw, sh, s);
    if (t.w * t.h > MAX_PIXELS) throw new Error("That output size is too large for the browser.");
    const canvas = draw(bitmap, sw, sh, t, s);
    bitmap.close?.(); // free the decoded original before the heavy work
    if (!isNeutral(s.look)) await adjust(canvas, s.look);
    if (s.wm) stampText(canvas, s.wm);
    const pal = colours(canvas);
    const lossy = s.fmt !== "image/png";
    let result;
    if (lossy && s.targetBytes > 0) result = await encodeToTarget(canvas, s.fmt, s.targetBytes, s.q);
    else result = { blob: await canvasToBlob(canvas, s.fmt, lossy ? s.q : undefined), w: t.w, h: t.h, q: s.q };
    canvas.width = canvas.height = 0;
    if (!result.blob) throw new Error("The browser could not encode this image.");
    if (result.blob.type && result.blob.type !== s.fmt) {
      throw new Error(`Your browser cannot save ${EXT[s.fmt].toUpperCase()} files. Pick another format.`);
    }
    return { ...result, origW: sw, origH: sh, fmt: s.fmt, palette: pal };
  } finally {
    bitmap.close?.();
  }
}

/** Download names: original name plus the chosen suffix, unique within the batch. */
function assignNames() {
  const used = new Set();
  const sfx = safe(suffix.value);
  for (const it of items) {
    if (it.state !== "done") continue;
    const ext = EXT[it.out.fmt];
    const stem = safe(baseName(it.file.name)) + sfx;
    let name = `${stem}.${ext}`;
    for (let n = 2; used.has(name); n++) name = `${stem}-${n}.${ext}`;
    used.add(name);
    it.out.name = name;
  }
}

async function run(list) {
  const token = ++runToken;
  const s = readSettings();
  const todo = list.filter((it) => items.includes(it));
  todo.forEach((it) => {
    if (it.out?.url) URL.revokeObjectURL(it.out.url);
    it.state = "queued";
    it.out = null;
    it.error = "";
  });
  renderAll();
  statusEl.hidden = false;
  for (let i = 0; i < todo.length; i++) {
    if (token !== runToken) return; // settings changed: a newer run owns the list
    const it = todo[i];
    if (!items.includes(it)) continue;
    it.state = "working";
    statusText.textContent = `Processing ${i + 1} of ${todo.length}: ${it.file.name}`;
    renderItem(it);
    try {
      const out = await processOne(it.file, s);
      if (token !== runToken) return;
      it.out = { ...out, url: URL.createObjectURL(out.blob) };
      it.origW = out.origW;
      it.origH = out.origH;
      it.state = "done";
    } catch (e) {
      if (token !== runToken) return;
      console.warn("Image Studio:", it.file.name, e);
      it.state = "error";
      it.error = /decode|source image|InvalidState|could not be/i.test(String(e?.message)) || e?.name === "InvalidStateError" ? "This file could not be read as an image." : e.message || "Processing failed.";
    }
    assignNames();
    renderItem(it);
    updateSummary();
    await tick();
  }
  if (token === runToken) {
    statusEl.hidden = true;
    updateSummary();
  }
}

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (items.length) run(items);
  }, 400);
}

// ---------- Rendering ----------
function renderAll() {
  assignNames();
  batch.replaceChildren(...items.map((it) => buildItem(it)));
  icons();
  drop.classList.toggle("has-files", items.length > 0);
  updateSummary();
}

function renderItem(it) {
  const old = batch.querySelector(`[data-id="${it.id}"]`);
  if (!old) return renderAll();
  old.replaceWith(buildItem(it));
  icons();
}

function buildItem(it) {
  const li = h("li", { class: "im-item", "data-id": String(it.id) });
  const preview = h("div", { class: "im-preview" + (it.state === "error" ? " error" : "") });
  if (it.state === "done") {
    preview.append(h("img", { src: it.out.url, alt: `${it.file.name} after processing`, decoding: "async", loading: "lazy" }));
  } else if (it.state === "error") {
    preview.append(h("span", { class: "im-state", text: it.error }));
  } else {
    preview.append(h("span", { class: "im-state", text: it.state === "working" ? "Processing…" : "Waiting…" }));
  }
  const stats = h("div", { class: "im-stats" });
  const actions = h("div", { class: "im-actions" });
  if (it.state === "done") {
    const saved = Math.round((1 - it.out.blob.size / it.file.size) * 100);
    const name = it.out.name;
    stats.append(
      h("span", { text: `${it.out.w}×${it.out.h}` }),
      h("span", { text: `${fmtSize(it.file.size)} → ${fmtSize(it.out.blob.size)}` }),
      saved > 0 ? h("span", { class: "saved", text: `−${saved}%` }) : saved < 0 ? h("span", { class: "grew", text: `+${-saved}%` }) : null,
    );
    actions.append(
      h("button", { type: "button", class: "btn btn-sm", "aria-label": `Download ${name}`, onclick: () => download(it.out.blob, name) }, icon("download"), EXT[it.out.fmt].toUpperCase()),
      h("button", { type: "button", class: "im-icon-btn", "aria-label": `Compare ${it.file.name} with the original`, title: "Compare with original", onclick: () => openCompare(it) }, icon("columns-2")),
    );
  } else {
    stats.append(h("span", { text: `${fmtSize(it.file.size)}` }));
  }
  actions.append(h("button", { type: "button", class: "im-icon-btn", "aria-label": `Remove ${it.file.name}`, title: "Remove", onclick: () => removeItem(it) }, icon("x")));
  li.append(preview, h("div", { class: "im-name", text: it.file.name, title: it.file.name }), stats);
  if (it.state === "done" && it.out.palette?.length) {
    li.append(
      h(
        "div",
        { class: "im-palette", role: "group", "aria-label": `Main colours of ${it.file.name}` },
        it.out.palette.map((hex) =>
          h("button", {
            type: "button",
            class: "im-swatch",
            style: `--swatch:${hex}`,
            title: `Copy ${hex}`,
            "aria-label": `Copy colour ${hex}`,
            onclick: () => copyText(hex),
          }),
        ),
      ),
    );
  }
  li.append(actions);
  return li;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    notify(`Copied ${text}.`, "success");
  } catch (_) {
    notify(`Copy was blocked. The colour is ${text}.`, "info");
  }
}

function updateSummary() {
  const done = items.filter((it) => it.state === "done");
  summary.hidden = items.length === 0;
  const before = done.reduce((n, it) => n + it.file.size, 0);
  const after = done.reduce((n, it) => n + it.out.blob.size, 0);
  byId("sum-count").textContent = String(done.length);
  byId("sum-before").textContent = fmtSize(before);
  byId("sum-after").textContent = fmtSize(after);
  const pct = before > 0 ? Math.round((1 - after / before) * 100) : 0;
  const el = byId("sum-saved");
  el.textContent = pct >= 0 ? `Saved ${pct}%` : `${-pct}% larger`;
  el.classList.toggle("good", pct > 0);
  byId("dl-all-btn").disabled = done.length === 0;
  byId("pdf-btn").disabled = done.length === 0;
  byId("dl-all-label").textContent = done.length === 1 ? "Download image" : "Download all (ZIP)";
}

function removeItem(it) {
  if (it.out?.url) URL.revokeObjectURL(it.out.url);
  items = items.filter((x) => x !== it);
  if (!items.length) {
    runToken++; // nothing left to wait for
    statusEl.hidden = true;
  }
  renderAll();
}

byId("clear-btn").addEventListener("click", () => {
  runToken++;
  items.forEach((it) => it.out?.url && URL.revokeObjectURL(it.out.url));
  items = [];
  statusEl.hidden = true;
  renderAll();
});

byId("dl-all-btn").addEventListener("click", async () => {
  const done = items.filter((it) => it.state === "done");
  if (!done.length) return;
  if (done.length === 1) return download(done[0].out.blob, done[0].out.name);
  const btn = byId("dl-all-btn");
  btn.disabled = true;
  try {
    const JSZip = await loadJsZip();
    const zip = new JSZip();
    done.forEach((it) => zip.file(it.out.name, it.out.blob, { compression: "STORE" }));
    download(await zip.generateAsync({ type: "blob" }), "image-studio.zip");
  } catch (e) {
    notify(`${e.message} Downloading the files one by one instead.`, "error");
    done.forEach((it, i) => setTimeout(() => download(it.out.blob, it.out.name), i * 300));
  } finally {
    btn.disabled = false;
  }
});

// ---------- One PDF from all results ----------
const A4 = [595.28, 841.89];
async function asJpegBytes(blob) {
  const bmp = await createImageBitmap(blob);
  const c = document.createElement("canvas");
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0);
  bmp.close?.();
  const out = await canvasToBlob(c, "image/jpeg", 0.92);
  c.width = c.height = 0;
  return new Uint8Array(await out.arrayBuffer());
}
byId("pdf-btn").addEventListener("click", async () => {
  const done = items.filter((it) => it.state === "done");
  if (!done.length) return;
  const btn = byId("pdf-btn");
  btn.disabled = true;
  statusEl.hidden = false;
  try {
    statusText.textContent = "Loading the PDF writer…";
    const { PDFDocument } = await loadPdfLib();
    const doc = await PDFDocument.create();
    for (let i = 0; i < done.length; i++) {
      const it = done[i];
      statusText.textContent = `Adding ${i + 1} of ${done.length} to the PDF`;
      const bytes = it.out.fmt === "image/jpeg" || it.out.fmt === "image/png" ? new Uint8Array(await it.out.blob.arrayBuffer()) : await asJpegBytes(it.out.blob);
      const img = it.out.fmt === "image/png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
      const land = img.width > img.height;
      const [W, H] = land ? [A4[1], A4[0]] : A4;
      const M = 28;
      const k = Math.min((W - 2 * M) / img.width, (H - 2 * M) / img.height, 1.5);
      const page = doc.addPage([W, H]);
      page.drawImage(img, { x: (W - img.width * k) / 2, y: (H - img.height * k) / 2, width: img.width * k, height: img.height * k });
      await tick();
    }
    const blob = new Blob([await doc.save()], { type: "application/pdf" });
    download(blob, "image-studio.pdf");
    notify(`Made a PDF of ${plural(done.length, "page")}, ${fmtSize(blob.size)}.`, "success");
  } catch (e) {
    console.error(e);
    notify(e.message || "The PDF could not be made.", "error");
  } finally {
    statusEl.hidden = true;
    btn.disabled = false;
  }
});

// ---------- Compare dialog ----------
const dialog = byId("cmp-dialog");
const slider = byId("cmp-slider");
let origUrl = "";

function setReveal() {
  const v = slider.value;
  byId("cmp-orig").style.clipPath = `inset(0 ${100 - v}% 0 0)`;
  byId("cmp-divider").style.left = v + "%";
}
slider.addEventListener("input", setReveal);

function openCompare(it) {
  origUrl = URL.createObjectURL(it.file);
  byId("cmp-title").textContent = it.file.name;
  byId("cmp-orig").src = origUrl;
  byId("cmp-result").src = it.out.url;
  byId("cmp-info").textContent = `Left: original, ${it.origW}×${it.origH}, ${fmtSize(it.file.size)}. Right: result, ${it.out.w}×${it.out.h}, ${fmtSize(it.out.blob.size)}.`;
  slider.value = 50;
  setReveal();
  dialog.showModal();
  slider.focus();
}
function closeCompare() {
  if (dialog.open) dialog.close();
}
dialog.addEventListener("close", () => {
  if (origUrl) URL.revokeObjectURL(origUrl);
  origUrl = "";
  byId("cmp-orig").removeAttribute("src");
});
byId("cmp-close").addEventListener("click", closeCompare);
dialog.addEventListener("click", (e) => {
  if (e.target === dialog) closeCompare(); // click on the backdrop
});

// ---------- Wiring ----------
/** Offer AVIF only where this browser can write it. */
async function detectAvif() {
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 2;
    const b = await canvasToBlob(c, "image/avif", 0.5);
    return !!b && b.type === "image/avif";
  } catch (_) {
    return false;
  }
}
detectAvif().then((ok) => {
  if (!ok) return;
  fmtSel.append(h("option", { value: "image/avif", text: "AVIF (smallest, newer browsers)" }));
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") || {};
  } catch (_) {
    /* ignore */
  }
  if (saved["out-format"] === "image/avif") {
    fmtSel.value = "image/avif";
    syncControls();
  }
});

restoreSettings();
syncControls();

lookSel.addEventListener("change", () => {
  const vals = LOOKS[lookSel.value];
  if (!vals) return;
  LOOK_IDS.forEach((id, i) => (byId(id).value = vals[i]));
  syncControls();
  schedule();
});
byId("look-reset").addEventListener("click", () => {
  lookSel.value = "none";
  LOOK_IDS.forEach((id) => (byId(id).value = 0));
  gray.checked = false;
  syncControls();
  schedule();
});
LOOK_IDS.forEach((id) =>
  byId(id).addEventListener("input", () => {
    lookSel.value = "custom";
    syncControls();
    schedule();
  }),
);
["wm-text", "wm-pos", "wm-size", "wm-opacity", "wm-color", "fit-mode"].forEach((id) =>
  byId(id).addEventListener("input", () => {
    syncControls();
    saveSettings();
    if (id === "fit-mode") preset.value = "custom";
    schedule();
  }),
);

[fmtSel, qSlider, maxW, maxH, scalePct, targetKb, cropRatio, rotateSel, flipH, flipV, gray, bgColor].forEach((el) => {
  el.addEventListener("input", () => {
    syncControls();
    saveSettings();
    preset.value = "custom";
    schedule();
  });
});
// The suffix only changes download names, so it never re-encodes anything.
suffix.addEventListener("input", () => {
  syncControls();
  saveSettings();
  renderAll();
});
preset.addEventListener("change", () => {
  if (preset.value === "custom") return;
  applyPreset(preset.value);
  saveSettings();
  schedule();
});

icons();
