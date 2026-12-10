/**
 * Edit tools: watermark, page numbers, metadata, and passwords.
 */
import {
  $,
  $$,
  byId,
  h,
  icons,
  fmtSize,
  plural,
  baseName,
  notify,
  download,
  pdfBlob,
  canvasBlob,
  libs,
  Job,
  dropZone,
  checkPdf,
  inspectPdf,
  friendlyError,
  showResult,
  offerNext,
  modes,
  tick,
  parseRanges,
  mountPagePreview,
  previewEmpty,
  pageBox,
  visibleSize,
  visToPdf,
  placeCentered,
  rotatedHalfExtents,
  hexToRgb01,
  loadPdfLib,
} from "./core.js";

/** Same loading routine as the organise tools, for tools that need page 1 or the page count. */
export function loadOne({ prefix, label, metaId, modeId, onLoaded, onCleared }) {
  let file = null;
  let token = 0;
  const zone = dropZone({
    drop: byId(`${prefix}-drop`),
    input: byId(`${prefix}-input`),
    accept: "pdf",
    label,
    onFiles: ([f]) => load(f),
  });
  async function load(f) {
    if (!(await checkPdf(f))) return;
    const mine = ++token;
    file = f;
    byId(`${prefix}-fname`).textContent = f.name;
    byId(metaId).textContent = "Reading…";
    byId(`${prefix}-info`).hidden = false;
    byId(`${prefix}-result`).hidden = true;
    zone.setHasFile(true);
    try {
      const info = await inspectPdf(f);
      if (mine !== token) return;
      byId(metaId).textContent = `${plural(info.pages, "page")}, ${fmtSize(f.size)}`;
      await onLoaded(f, info, () => mine === token);
    } catch (e) {
      if (mine !== token) return;
      notify(friendlyError(e), "error");
      file = null;
      byId(`${prefix}-info`).hidden = true;
      zone.setHasFile(false);
      byId(`${prefix}-run-btn`).disabled = true;
      onCleared?.();
    }
  }
  if (modeId) modes[modeId] = { load };
  return {
    get file() {
      return file;
    },
    load,
    zone,
  };
}

const CANVAS_FONT = {
  HelveticaBold: 'bold {s}px Helvetica, Arial, "Liberation Sans", sans-serif',
  Helvetica: '{s}px Helvetica, Arial, "Liberation Sans", sans-serif',
  TimesRoman: '{s}px "Times New Roman", Times, "Liberation Serif", serif',
  Courier: '{s}px "Courier New", Courier, "Liberation Mono", monospace',
};
const CAP = 0.72; // cap height as a fraction of the font size, used to centre text

// ======================================================================
// Watermark
// ======================================================================
/** Centres (visible-page points, origin bottom-left) where a w-by-h mark is drawn. */
function markCentres(W, H, w, h2, deg, position) {
  const { ex, ey } = rotatedHalfExtents(w, h2, deg);
  const M = 36;
  if (position === "top-left") return [{ cx: M + ex, cy: H - M - ey }];
  if (position === "top-right") return [{ cx: W - M - ex, cy: H - M - ey }];
  if (position === "bottom-left") return [{ cx: M + ex, cy: M + ey }];
  if (position === "bottom-right") return [{ cx: W - M - ex, cy: M + ey }];
  if (position !== "tile") return [{ cx: W / 2, cy: H / 2 }];
  // Repeated marks sit in staggered rows and may run off the page edge, as tiled stamps do.
  const sx = 2 * ex + Math.max(24, w * 0.25);
  const sy = 2 * ey + Math.max(24, h2);
  const out = [];
  const rows = Math.ceil(H / sy / 2) + 1;
  const cols = Math.ceil(W / sx / 2) + 1;
  for (let j = -rows; j <= rows; j++) {
    for (let i = -cols; i <= cols; i++) {
      const cx = W / 2 + i * sx + (Math.abs(j) % 2 ? sx / 2 : 0);
      const cy = H / 2 + j * sy;
      if (cx > -ex * 0.6 && cx < W + ex * 0.6 && cy > -ey * 0.6 && cy < H + ey * 0.6) out.push({ cx, cy });
      if (out.length >= 400) return out;
    }
  }
  return out;
}

export function initWatermark() {
  const runBtn = byId("wm-run-btn");
  const result = byId("wm-result");
  const box = byId("wm-preview");
  const typeSel = byId("wm-type");
  const pagesInput = byId("wm-pages");
  const pagesErr = byId("wm-pages-err");
  let info = null;
  let prev = null;
  let img = null; // { file, bitmap, w, h }

  const job = new Job({ wrap: byId("wm-prog"), runBtn, canRun: () => !!loader.file });

  const loader = loadOne({
    prefix: "wm",
    label: "Choose a PDF to watermark",
    metaId: "wm-meta",
    modeId: "watermark",
    async onLoaded(f, i, alive) {
      info = i;
      runBtn.disabled = false;
      validatePages();
      try {
        const p = await mountPagePreview(box, f, undefined, alive);
        if (!alive()) return;
        prev = p;
        draw();
      } catch (_) {
        prev = null;
      }
    },
    onCleared: () => {
      prev = null;
      previewEmpty(box);
    },
  });

  function syncType() {
    const text = typeSel.value === "text";
    $$(".wm-text-only").forEach((el) => (el.hidden = !text));
    byId("wm-text-opts").hidden = !text;
    byId("wm-image-opts").hidden = text;
    $$(".wm-image-only").forEach((el) => (el.hidden = text));
    draw();
  }

  function validatePages() {
    pagesErr.hidden = true;
    pagesInput.classList.remove("ps-invalid");
    if (!pagesInput.value.trim() || !info) return null;
    const r = parseRanges(pagesInput.value, info.pages);
    if (r.error) {
      pagesErr.textContent = r.error;
      pagesErr.hidden = false;
      pagesInput.classList.add("ps-invalid");
      return false;
    }
    return r.pages;
  }

  const values = () => ({
    type: typeSel.value,
    text: byId("wm-text").value,
    font: byId("wm-font").value,
    size: parseInt(byId("wm-fontsize").value, 10),
    color: byId("wm-color").value,
    imgPct: parseInt(byId("wm-imgsize").value, 10),
    opacity: parseInt(byId("wm-opacity").value, 10) / 100,
    rotation: parseInt(byId("wm-rotation").value, 10),
    position: byId("wm-position").value,
  });

  function draw() {
    if (!prev) return;
    const { overlay, wPt, hPt, k } = prev;
    const g = overlay.getContext("2d");
    g.clearRect(0, 0, overlay.width, overlay.height);
    const v = values();
    g.save();
    g.globalAlpha = v.opacity;
    if (v.type === "text") {
      if (!v.text) return g.restore();
      g.font = CANVAS_FONT[v.font].replace("{s}", v.size * k);
      g.fillStyle = v.color;
      g.textAlign = "center";
      g.textBaseline = "alphabetic";
      const tw = g.measureText(v.text).width / k;
      const th = v.size * CAP;
      for (const { cx, cy } of markCentres(wPt, hPt, tw, th, v.rotation, v.position)) {
        g.save();
        g.translate(cx * k, (hPt - cy) * k);
        g.rotate((-v.rotation * Math.PI) / 180);
        g.fillText(v.text, 0, (th * k) / 2);
        g.restore();
      }
    } else if (img) {
      const fit = Math.min(((v.imgPct / 100) * wPt) / img.w, hPt / img.h); // keep the logo's shape
      const iw = img.w * fit;
      const ih = img.h * fit;
      for (const { cx, cy } of markCentres(wPt, hPt, iw, ih, v.rotation, v.position)) {
        g.save();
        g.translate(cx * k, (hPt - cy) * k);
        g.rotate((-v.rotation * Math.PI) / 180);
        g.drawImage(img.bitmap, (-iw * k) / 2, (-ih * k) / 2, iw * k, ih * k);
        g.restore();
      }
    }
    g.restore();
  }

  typeSel.addEventListener("change", syncType);
  ["wm-text", "wm-font", "wm-fontsize", "wm-color", "wm-imgsize", "wm-opacity", "wm-rotation", "wm-position"].forEach((id) => {
    byId(id).addEventListener("input", draw);
    byId(id).addEventListener("change", draw);
  });
  pagesInput.addEventListener("input", validatePages);

  dropZone({
    drop: byId("wm-img-drop"),
    input: byId("wm-img-input"),
    accept: "image",
    label: "Choose a watermark image",
    onFiles: async ([f]) => {
      try {
        const bitmap = await createImageBitmap(f);
        img = { file: f, bitmap, w: bitmap.width, h: bitmap.height };
        byId("wm-img-name").textContent = `${f.name} (${bitmap.width} × ${bitmap.height})`;
        draw();
      } catch (_) {
        notify("That image could not be read.", "error");
      }
    },
  });

  runBtn.addEventListener("click", () => {
    const f = loader.file;
    if (!f) return;
    const v = values();
    if (v.type === "text" && !v.text.trim()) {
      notify("Type the watermark text first.", "error");
      byId("wm-text").focus();
      return;
    }
    if (v.type === "image" && !img) {
      notify("Choose a watermark image first.", "error");
      return;
    }
    const pages = pagesInput.value.trim() ? validatePages() : null;
    if (pages === false) {
      pagesInput.focus();
      return;
    }
    const only = pages ? new Set(pages) : null;
    job.run(async ({ set, check }) => {
      const L = await libs.pdflib();
      set(3, "Reading the PDF…");
      const doc = await loadPdfLib(f, { lib: L });
      const font = await doc.embedFont(L.StandardFonts[v.font]);
      if (v.type === "text") font.encodeText(v.text); // throws a clear WinAnsi error now, not on page 1 of 400
      let embedded = null;
      if (v.type === "image") {
        // A 12 MP photo would add tens of MB to every copy, so cap it at 2000 px
        // and use JPEG when the picture has no transparent pixels.
        const k2 = Math.min(1, 2000 / Math.max(img.w, img.h));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.w * k2));
        canvas.height = Math.max(1, Math.round(img.h * k2));
        const cg = canvas.getContext("2d", { willReadFrequently: true });
        cg.drawImage(img.bitmap, 0, 0, canvas.width, canvas.height);
        const px = cg.getImageData(0, 0, canvas.width, canvas.height).data;
        let opaque = true;
        for (let j = 3; j < px.length; j += 4 * 7) {
          if (px[j] < 255) {
            opaque = false;
            break;
          }
        }
        const blob = await canvasBlob(canvas, opaque ? "image/jpeg" : "image/png", 0.9);
        const data = new Uint8Array(await blob.arrayBuffer());
        embedded = opaque ? await doc.embedJpg(data) : await doc.embedPng(data);
        canvas.width = canvas.height = 0;
      }
      const { r, g, b } = hexToRgb01(v.color);
      const pgs = doc.getPages();
      let done = 0;
      for (let i = 0; i < pgs.length; i++) {
        check();
        set(5 + (90 * i) / pgs.length, `Page ${i + 1} of ${pgs.length}`);
        if (only && !only.has(i + 1)) continue;
        const page = pgs[i];
        const box2 = pageBox(page);
        const vis = visibleSize(box2);
        if (v.type === "text") {
          const tw = font.widthOfTextAtSize(v.text, v.size);
          const th = v.size * CAP;
          for (const { cx, cy } of markCentres(vis.w, vis.h, tw, th, v.rotation, v.position)) {
            const p = placeCentered(box2, cx, cy, tw, th, v.rotation);
            page.drawText(v.text, { x: p.x, y: p.y, size: v.size, font, color: L.rgb(r, g, b), opacity: v.opacity, rotate: L.degrees(p.rotate) });
          }
        } else {
          const fit = Math.min(((v.imgPct / 100) * vis.w) / embedded.width, vis.h / embedded.height);
          const iw = embedded.width * fit;
          const ih = embedded.height * fit;
          for (const { cx, cy } of markCentres(vis.w, vis.h, iw, ih, v.rotation, v.position)) {
            const p = placeCentered(box2, cx, cy, iw, ih, v.rotation);
            page.drawImage(embedded, { x: p.x, y: p.y, width: iw, height: ih, opacity: v.opacity, rotate: L.degrees(p.rotate) });
          }
        }
        done++;
        if (i % 25 === 24) await tick();
      }
      set(96, "Saving…");
      const blob = pdfBlob(await doc.save());
      check();
      const name = `${baseName(f.name)}-watermarked.pdf`;
      byId("wm-dl").onclick = () => download(blob, name);
      offerNext(byId("wm-next"), blob, name, ["pagenumbers", "compress", "protect"]);
      showResult(result);
      notify(`Watermark added to ${plural(done, "page")}.`, "success");
    });
  });

  syncType();
}

// ======================================================================
// Page numbers
// ======================================================================
function toRoman(num) {
  const vals = [1000, 900, 500, 400, 100, 90, 50, 40, 10, 9, 5, 4, 1];
  const syms = ["M", "CM", "D", "CD", "C", "XC", "L", "XL", "X", "IX", "V", "IV", "I"];
  let out = "";
  vals.forEach((v, i) => {
    while (num >= v) {
      out += syms[i];
      num -= v;
    }
  });
  return out.toLowerCase();
}

function numberLabel(fmt, n, last) {
  if (fmt === "dash") return `- ${n} -`;
  if (fmt === "page") return `Page ${n}`;
  if (fmt === "of") return `${n} of ${last}`;
  if (fmt === "roman") return n > 0 ? toRoman(n) : String(n);
  return String(n);
}

export function initPageNumbers() {
  const runBtn = byId("pn-run-btn");
  const result = byId("pn-result");
  const box = byId("pn-preview");
  let info = null;
  let prev = null;
  const note = h("p", { class: "ps-hint", "aria-live": "polite" });
  box.after(note);

  const job = new Job({ wrap: byId("pn-prog"), runBtn, canRun: () => !!loader.file });

  const settings = () => ({
    pos: byId("pn-pos").value,
    fmt: byId("pn-format").value,
    size: parseInt(byId("pn-fontsize").value, 10),
    color: byId("pn-color").value,
    margin: parseInt(byId("pn-margin").value, 10),
    start: (() => {
      const n = parseInt(byId("pn-start").value, 10);
      return Number.isFinite(n) ? Math.max(0, n) : 1;
    })(),
    skip: Math.max(0, parseInt(byId("pn-skip").value, 10) || 0),
  });
  const lastNumber = (s, total) => s.start + Math.max(0, total - s.skip) - 1;

  /** Baseline-left origin of a label in visible-page points. */
  function origin(pos, W, H, tw, th, m) {
    const x = pos.includes("center") ? (W - tw) / 2 : pos.includes("left") ? m : W - m - tw;
    const y = pos.includes("bottom") ? m : H - m - th;
    return { x, y };
  }

  function draw() {
    if (!prev || !info) return;
    const { overlay, wPt, hPt, k } = prev;
    const s = settings();
    const g = overlay.getContext("2d");
    g.clearRect(0, 0, overlay.width, overlay.height);
    if (s.skip >= info.pages) {
      note.textContent = "Every page is skipped, so no numbers will be added.";
      return;
    }
    const label = numberLabel(s.fmt, s.start, lastNumber(s, info.pages));
    g.font = CANVAS_FONT.Helvetica.replace("{s}", s.size * k);
    g.fillStyle = s.color;
    g.textBaseline = "alphabetic";
    const tw = g.measureText(label).width / k;
    const th = s.size * CAP;
    const o = origin(s.pos, wPt, hPt, tw, th, s.margin);
    g.fillText(label, o.x * k, (hPt - o.y) * k);
    note.textContent =
      s.skip > 0
        ? `Page ${s.skip + 1} gets the first number (${label}). The preview shows it on page 1.`
        : `The first number is ${label}.`;
  }

  const loader = loadOne({
    prefix: "pn",
    label: "Choose a PDF to number",
    metaId: "pn-pagecount",
    modeId: "pagenumbers",
    async onLoaded(f, i, alive) {
      info = i;
      runBtn.disabled = false;
      try {
        const p = await mountPagePreview(box, f, undefined, alive);
        if (!alive()) return;
        prev = p;
        draw();
      } catch (_) {
        prev = null;
      }
    },
    onCleared: () => {
      prev = null;
      previewEmpty(box);
      note.textContent = "";
    },
  });
  ["pn-pos", "pn-format", "pn-fontsize", "pn-color", "pn-margin", "pn-start", "pn-skip"].forEach((id) => {
    byId(id).addEventListener("input", draw);
    byId(id).addEventListener("change", draw);
  });

  runBtn.addEventListener("click", () => {
    const f = loader.file;
    if (!f) return;
    const s = settings();
    job.run(async ({ set, check }) => {
      const L = await libs.pdflib();
      set(3, "Reading the PDF…");
      const doc = await loadPdfLib(f, { lib: L });
      const font = await doc.embedFont(L.StandardFonts.Helvetica);
      const pages = doc.getPages();
      if (s.skip >= pages.length) throw new Error("Every page is skipped. Lower the number of pages to skip.");
      const last = lastNumber(s, pages.length);
      const { r, g, b } = hexToRgb01(s.color);
      for (let i = 0; i < pages.length; i++) {
        check();
        set(5 + (90 * i) / pages.length, `Page ${i + 1} of ${pages.length}`);
        if (i < s.skip) continue;
        const page = pages[i];
        const bx = pageBox(page);
        const vis = visibleSize(bx);
        const label = numberLabel(s.fmt, s.start + (i - s.skip), last);
        const tw = font.widthOfTextAtSize(label, s.size);
        const th = s.size * CAP;
        const o = origin(s.pos, vis.w, vis.h, tw, th, s.margin);
        const p = visToPdf(bx, o.x, o.y);
        page.drawText(label, { x: p.x, y: p.y, size: s.size, font, color: L.rgb(r, g, b), rotate: L.degrees(bx.R) });
        if (i % 40 === 39) await tick();
      }
      set(96, "Saving…");
      const blob = pdfBlob(await doc.save());
      check();
      const name = `${baseName(f.name)}-numbered.pdf`;
      byId("pn-dl").onclick = () => download(blob, name);
      offerNext(byId("pn-next"), blob, name, ["watermark", "compress", "protect"]);
      showResult(result);
    });
  });
}

// ======================================================================
// Metadata
// ======================================================================
function pdfDate(s) {
  const m = /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(s || "");
  if (!m) return "";
  const d = new Date(Date.UTC(+m[1], (+m[2] || 1) - 1, +m[3] || 1, +m[4] || 0, +m[5] || 0, +m[6] || 0));
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
}

export function initMetadata() {
  const runBtn = byId("meta-run-btn");
  const result = byId("meta-result");
  const fields = byId("meta-fields");
  const ids = ["title", "author", "subject", "keywords", "creator"];
  const job = new Job({ wrap: byId("meta-prog"), runBtn, canRun: () => !!loader.file });

  const loader = loadOne({
    prefix: "meta",
    label: "Choose a PDF to edit its properties",
    metaId: "meta-pages",
    modeId: "meta",
    async onLoaded(f, info) {
      const i = info.info || {};
      byId("meta-title").value = i.Title || "";
      byId("meta-author").value = i.Author || "";
      byId("meta-subject").value = i.Subject || "";
      byId("meta-keywords").value = i.Keywords || "";
      byId("meta-creator").value = i.Creator || "";
      byId("meta-producer").value = i.Producer || "";
      const created = pdfDate(i.CreationDate);
      const modified = pdfDate(i.ModDate);
      byId("meta-dates").textContent = [created && `Created ${created}`, modified && `last modified ${modified}`, `PDF version ${i.PDFFormatVersion || "unknown"}`]
        .filter(Boolean)
        .join(", ") + ". Saving also removes the XMP copy of these values that some programs embed.";
      fields.hidden = false;
      runBtn.disabled = false;
    },
    onCleared: () => {
      fields.hidden = true;
    },
  });

  byId("meta-clear-btn").addEventListener("click", () => {
    ids.forEach((id) => {
      byId(`meta-${id}`).value = "";
    });
    byId("meta-title").focus();
  });

  runBtn.addEventListener("click", () => {
    const f = loader.file;
    if (!f) return;
    const val = (id) => byId(`meta-${id}`).value.trim();
    job.run(async ({ set, check }) => {
      const L = await libs.pdflib();
      set(20, "Reading the PDF…");
      const doc = await loadPdfLib(f, { lib: L });
      const dict = doc.getInfoDict();
      const put = (key, value) => {
        const k = L.PDFName.of(key);
        if (value) dict.set(k, L.PDFHexString.fromText(value));
        else dict.delete(k);
      };
      put("Title", val("title"));
      put("Author", val("author"));
      put("Subject", val("subject"));
      put("Keywords", val("keywords"));
      put("Creator", val("creator"));
      doc.catalog.delete(L.PDFName.of("Metadata"));
      doc.setModificationDate(new Date());
      set(70, "Saving…");
      const blob = pdfBlob(await doc.save());
      check();
      const name = `${baseName(f.name)}-metadata.pdf`;
      byId("meta-dl").onclick = () => download(blob, name);
      offerNext(byId("meta-next"), blob, name, ["compress", "protect"]);
      showResult(result);
    });
  });
}

// ======================================================================
// Passwords
// ======================================================================
async function looksEncrypted(file) {
  // The /Encrypt entry can sit anywhere in a cross-reference stream, so ask the parser.
  try {
    const L = await libs.pdflib();
    const doc = await L.PDFDocument.load(new Uint8Array(await file.arrayBuffer()), { ignoreEncryption: true, updateMetadata: false });
    return !!doc.isEncrypted;
  } catch (_) {
    const head = await file.slice(0, 8192).text();
    const tail = await file.slice(Math.max(0, file.size - 8192)).text();
    return /\/Encrypt\b/.test(head) || /\/Encrypt\b/.test(tail);
  }
}

export function initProtect() {
  const runBtn = byId("prot-run-btn");
  const result = byId("prot-result");
  const actionRadios = $$('input[name="prot-action"]');
  const pwInputs = ["prot-user-pw", "prot-user-pw2", "prot-owner-pw", "prot-cur-pw"].map(byId);
  let encrypted = false;
  const action = () => $('input[name="prot-action"]:checked').value;

  const job = new Job({ wrap: byId("prot-prog"), runBtn, canRun: () => !!file });
  let file = null;
  let token = 0;
  const zone = dropZone({
    drop: byId("prot-drop"),
    input: byId("prot-input"),
    accept: "pdf",
    label: "Choose a PDF to add or remove a password",
    onFiles: ([f]) => load(f),
  });

  function syncAction() {
    const enc = action() === "encrypt";
    byId("prot-encrypt-opts").hidden = !enc;
    byId("prot-decrypt-opts").hidden = enc;
    byId("prot-run-label").textContent = enc ? "Encrypt PDF" : "Remove password";
    byId("prot-result-title").textContent = enc ? "PDF encrypted" : "Password removed";
    byId("prot-dl-label").textContent = enc ? "Download encrypted PDF" : "Download PDF without password";
    result.hidden = true;
  }
  actionRadios.forEach((r) => r.addEventListener("change", syncAction));
  byId("prot-show-pw").addEventListener("change", (e) => {
    pwInputs.forEach((p) => {
      p.type = e.target.checked ? "text" : "password";
    });
  });
  const matchErr = byId("prot-match-err");
  const checkMatch = () => {
    const a = byId("prot-user-pw").value;
    const b = byId("prot-user-pw2").value;
    matchErr.hidden = !b || a === b;
    return a === b;
  };
  byId("prot-user-pw").addEventListener("input", checkMatch);
  byId("prot-user-pw2").addEventListener("input", checkMatch);

  async function load(f) {
    if (!(await checkPdf(f))) return;
    const mine = ++token;
    file = f;
    result.hidden = true;
    byId("prot-fname").textContent = f.name;
    byId("prot-info").hidden = false;
    zone.setHasFile(true);
    encrypted = await looksEncrypted(f);
    if (mine !== token) return;
    byId("prot-meta").textContent = `${fmtSize(f.size)}, ${encrypted ? "already password protected" : "not protected"}`;
    byId(encrypted ? "prot-action-decrypt" : "prot-action-encrypt").checked = true;
    syncAction();
    runBtn.disabled = false;
  }
  modes.protect = { load };

  runBtn.addEventListener("click", () => {
    const f = file;
    if (!f) return;
    const enc = action() === "encrypt";
    if (enc && encrypted) {
      notify("This file already has a password. Remove it first, then add a new one.", "error");
      byId("prot-action-decrypt").checked = true;
      syncAction();
      return;
    }
    const userPw = byId("prot-user-pw").value;
    const ownerPw = byId("prot-owner-pw").value;
    if (enc) {
      if (!userPw && !ownerPw) {
        notify("Enter a password.", "error");
        byId("prot-user-pw").focus();
        return;
      }
      if (!checkMatch()) {
        matchErr.hidden = false;
        byId("prot-user-pw2").setAttribute("aria-invalid", "true");
        byId("prot-user-pw2").focus();
        return;
      }
    }
    // An empty current password is allowed: many PDFs open freely but carry
    // owner restrictions (no printing, no copying), and removing those needs no password.
    job.run(async ({ set, check }) => {
      set(10, "Loading the encryption library…");
      const C = await libs.crypto();
      const bytes = new Uint8Array(await f.arrayBuffer());
      let out;
      if (enc) {
        set(35, "Reading the PDF…");
        const doc = await C.PDFDocument.load(bytes, { updateMetadata: false });
        set(60, "Applying AES-256 encryption…");
        doc.encrypt({
          userPassword: userPw || undefined,
          ownerPassword: ownerPw || userPw || undefined,
          permissions: {
            printing: byId("prot-allow-print").checked ? "highResolution" : false,
            copying: byId("prot-allow-copy").checked,
            modifying: byId("prot-allow-edit").checked,
            annotating: byId("prot-allow-edit").checked,
            fillingForms: byId("prot-allow-edit").checked,
            contentAccessibility: true,
            documentAssembly: byId("prot-allow-edit").checked,
          },
        });
        out = await doc.save();
        // Refuse to hand over a file that merely looks protected.
        const probe = new TextDecoder("latin1").decode(out.slice(0, 8192)) + new TextDecoder("latin1").decode(out.slice(Math.max(0, out.length - 8192)));
        if (!/\/Encrypt\b/.test(probe)) throw new Error("Encryption could not be applied, so nothing was saved.");
      } else {
        set(40, "Opening with the password…");
        let doc;
        try {
          doc = await C.PDFDocument.load(bytes, { password: byId("prot-cur-pw").value, updateMetadata: false });
        } catch (e) {
          throw new Error(
            byId("prot-cur-pw").value
              ? "That password did not open the file, or the file is damaged."
              : "This file needs its password to open. Type it in Current password and try again.",
          );
        }
        set(75, "Saving a copy without the password…");
        // The library decrypts while reading and drops the trailer's Encrypt entry, but the old
        // cross-reference stream and the security dictionary stay behind as stray objects.
        // Remove them so no trace of the old encryption is written.
        const ctx = doc.context;
        const NAME = C.PDFName.of;
        for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
          if (obj instanceof C.PDFRawStream && obj.dict.lookup(NAME("Type")) === NAME("XRef")) {
            const enc = obj.dict.get(NAME("Encrypt"));
            if (enc instanceof C.PDFRef) ctx.delete(enc);
            ctx.delete(ref);
          } else if (obj instanceof C.PDFDict && obj.get(NAME("Filter")) === NAME("Standard") && obj.has(NAME("O")) && obj.has(NAME("U"))) {
            ctx.delete(ref);
          }
        }
        delete ctx.trailerInfo.Encrypt;
        out = await doc.save();
        // Prove it: a copy that still needed a password would make the reader ask for one.
        try {
          await inspectPdf(new File([out], "check.pdf", { type: "application/pdf" }));
        } catch (e) {
          throw new Error("The password could not be removed from this file.");
        }
      }
      check();
      const blob = pdfBlob(out);
      const name = `${baseName(f.name)}-${enc ? "protected" : "no-password"}.pdf`;
      byId("prot-dl").onclick = () => download(blob, name);
      offerNext(byId("prot-next"), blob, name, enc ? [] : ["compress", "rotate", "pagenumbers", "watermark"]);
      showResult(result);
    });
  });
  syncAction();
}
