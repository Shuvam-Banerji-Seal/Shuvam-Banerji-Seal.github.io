/**
 * Image Studio: batch compress, resize, crop, rotate and convert images in the
 * browser. Files never leave the page. Each file is decoded, drawn on a canvas
 * with the chosen transform, and re-encoded (which also strips EXIF metadata).
 */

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
const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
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

function readSettings() {
  return {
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
  byId("bg-field").hidden = fmt !== "image/jpeg";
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
  syncControls();
}

function saveSettings() {
  const data = {};
  document.querySelectorAll("[data-persist]").forEach((el) => {
    if (el.id) data[el.id] = el.value;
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

function applyGray(ctx, w, h) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    d[i] = d[i + 1] = d[i + 2] = y;
  }
  ctx.putImageData(img, 0, 0);
}

/** Final pixel size after rotate, crop, percent and max width/height. */
function targetSize(sw, sh, s) {
  const turned = s.rotate === 90 || s.rotate === 270;
  const rw = turned ? sh : sw;
  const rh = turned ? sw : sh;
  let cw = rw;
  let ch = rh;
  if (s.ratio > 0) {
    if (rw / rh > s.ratio) cw = rh * s.ratio;
    else ch = rw / s.ratio;
  }
  let k = s.pct;
  if (s.maxW > 0) k = Math.min(k, s.maxW / cw);
  if (s.maxH > 0) k = Math.min(k, s.maxH / ch);
  k = Math.min(1, k);
  return { w: Math.max(1, Math.round(cw * k)), h: Math.max(1, Math.round(ch * k)), cw, ch, k };
}

/** Draw the source into a canvas of w by h with rotation, flips and a centred crop. */
function draw(bitmap, sw, sh, w, h2, cw, s) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h2;
  const ctx = canvas.getContext("2d", { willReadFrequently: s.gray });
  if (s.fmt === "image/jpeg") {
    ctx.fillStyle = s.bg; // JPEG has no alpha
    ctx.fillRect(0, 0, w, h2);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.translate(w / 2, h2 / 2);
  ctx.scale(w / cw, w / cw);
  ctx.scale(s.flipH ? -1 : 1, s.flipV ? -1 : 1);
  ctx.rotate((s.rotate * Math.PI) / 180);
  ctx.drawImage(bitmap, -sw / 2, -sh / 2, sw, sh);
  if (s.gray) applyGray(canvas.getContext("2d"), w, h2);
  return canvas;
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
    const canvas = draw(bitmap, sw, sh, t.w, t.h, t.cw, s);
    const lossy = s.fmt !== "image/png";
    let result;
    if (lossy && s.targetBytes > 0) result = await encodeToTarget(canvas, s.fmt, s.targetBytes, s.q);
    else result = { blob: await canvasToBlob(canvas, s.fmt, lossy ? s.q : undefined), w: t.w, h: t.h, q: s.q };
    canvas.width = canvas.height = 0;
    if (!result.blob) throw new Error("The browser could not encode this image.");
    if (result.blob.type && result.blob.type !== s.fmt) {
      throw new Error(`Your browser cannot save ${EXT[s.fmt].toUpperCase()} files. Pick another format.`);
    }
    return { ...result, origW: sw, origH: sh, fmt: s.fmt };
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
  li.append(preview, h("div", { class: "im-name", text: it.file.name, title: it.file.name }), stats, actions);
  return li;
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
restoreSettings();
syncControls();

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
