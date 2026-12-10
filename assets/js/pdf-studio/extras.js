/**
 * Extra tools: extract text (no OCR), pages per sheet (n-up), and sign or stamp.
 */
import {
  byId,
  h,
  plural,
  baseName,
  fmtSize,
  notify,
  download,
  pdfBlob,
  canvasBlob,
  libs,
  Job,
  openPdfJs,
  renderPageCanvas,
  showResult,
  offerNext,
  modes,
  tick,
  parseRanges,
  previewEmpty,
  pageBox,
  visibleSize,
  placeCentered,
  loadPdfLib,
  fieldError,
  clamp,
} from "./core.js";
import { loadOne } from "./edit.js";

/** Validate an optional page-range field. Returns null (all pages), an array, or false. */
function readPages(input, err, max) {
  const raw = input.value.trim();
  if (!raw || !max) {
    fieldError(input, err, "");
    return null;
  }
  const r = parseRanges(raw, max);
  fieldError(input, err, r.error);
  return r.error ? false : r.pages;
}

// ======================================================================
// Extract text
// ======================================================================

/** Turn pdf.js text items into lines with their baseline y and height. */
function itemsToLines(items) {
  const lines = [];
  let cur = null;
  for (const it of items) {
    if (typeof it.str !== "string") continue; // marked-content markers
    const y = it.transform ? it.transform[5] : 0;
    const hgt = Math.abs(it.height || (it.transform ? it.transform[3] : 0)) || 10;
    if (!cur || (cur.closed && it.str) || (cur.text && Math.abs(y - cur.y) > hgt * 0.6)) {
      if (cur && cur.text.trim()) lines.push(cur);
      cur = { text: "", y, h: hgt, closed: false };
    }
    // pdf.js leaves out the space between some words that sit apart on the page
    if (cur.text && it.str && !/\s$/.test(cur.text) && !/^\s/.test(it.str) && cur.endX != null && it.transform) {
      const gap = it.transform[4] - cur.endX;
      if (gap > hgt * 0.15) cur.text += " ";
    }
    cur.text += it.str;
    cur.h = Math.max(cur.h, hgt);
    if (it.transform) cur.endX = it.transform[4] + (it.width || 0);
    if (it.hasEOL) cur.closed = true;
  }
  if (cur && cur.text.trim()) lines.push(cur);
  return lines.map((l) => ({ text: l.text.replace(/\s+/g, " ").trim(), y: l.y, h: l.h }));
}

/** Group lines into paragraphs using the vertical gaps between them. */
function paragraphs(lines) {
  if (!lines.length) return [];
  const gaps = [];
  for (let i = 1; i < lines.length; i++) gaps.push(Math.abs(lines[i - 1].y - lines[i].y));
  const sorted = gaps.filter((g) => g > 0).sort((a, b) => a - b);
  // Line spacing is the common small gap; paragraph gaps are the larger ones.
  const typical = sorted.length ? sorted[Math.floor(sorted.length / 4)] : 12;
  const out = [[lines[0].text]];
  for (let i = 1; i < lines.length; i++) {
    const gap = Math.abs(lines[i - 1].y - lines[i].y);
    if (gap > typical * 1.55 || gap > lines[i].h * 2.2 || gap === 0) out.push([lines[i].text]);
    else out[out.length - 1].push(lines[i].text);
  }
  return out;
}

const joinLines = (ls) =>
  ls.reduce((acc, line) => {
    if (!acc) return line;
    if (/[A-Za-z]-$/.test(acc) && /^[a-z]/.test(line)) return acc.slice(0, -1) + line; // re-join hyphenated words
    return acc + " " + line;
  }, "");

export function initToText() {
  const runBtn = byId("txt-run-btn");
  const result = byId("txt-result");
  const pagesInput = byId("txt-pages");
  const pagesErr = byId("txt-pages-err");
  const job = new Job({ wrap: byId("txt-prog"), runBtn, canRun: () => !!loader.file });
  let info = null;
  let text = "";
  let ext = "txt";

  const loader = loadOne({
    prefix: "txt",
    label: "Choose a PDF to extract its text",
    metaId: "txt-meta",
    modeId: "totext",
    async onLoaded(f, i) {
      info = i;
      runBtn.disabled = false;
      readPages(pagesInput, pagesErr, info.pages);
    },
    onCleared: () => {
      info = null;
    },
  });
  pagesInput.addEventListener("input", () => readPages(pagesInput, pagesErr, info?.pages));

  runBtn.addEventListener("click", () => {
    const f = loader.file;
    if (!f) return;
    const pages = readPages(pagesInput, pagesErr, info?.pages);
    if (pages === false) return pagesInput.focus();
    const layout = byId("txt-layout").value;
    const marks = byId("txt-pagebreaks").checked;
    job.run(async ({ set, check }) => {
      const pdf = await openPdfJs(f);
      try {
        const list = pages || Array.from({ length: pdf.numPages }, (_, i) => i + 1);
        const parts = [];
        let empty = 0;
        for (let i = 0; i < list.length; i++) {
          check();
          set((100 * i) / list.length, `Reading page ${list[i]} (${i + 1} of ${list.length})`);
          const page = await pdf.getPage(list[i]);
          const tc = await page.getTextContent();
          page.cleanup();
          const lines = itemsToLines(tc.items);
          if (!lines.length) empty++;
          let body;
          if (layout === "lines") body = paragraphs(lines).map((p) => p.join("\n")).join("\n\n");
          else body = paragraphs(lines).map(joinLines).join("\n\n");
          if (layout === "markdown") parts.push(`## Page ${list[i]}\n\n${body}`.trim());
          else if (marks && list.length > 1) parts.push(`--- Page ${list[i]} ---\n${body}`.trim());
          else parts.push(body);
          if (i % 10 === 9) await tick();
        }
        check();
        text = parts.join("\n\n").trim() + "\n";
        ext = layout === "markdown" ? "md" : "txt";
        const words = (text.match(/[\p{L}\p{N}]+/gu) || []).length;
        byId("txt-output").value = text;
        const scanned = empty === list.length;
        byId("txt-result-title").textContent = scanned ? "No text layer found" : "Text extracted";
        byId("txt-stats").textContent = scanned
          ? "These pages are pictures with no text inside them. OCR can read them instead."
          : `${plural(list.length, "page")}, ${words.toLocaleString()} words${empty ? `. ${plural(empty, "page")} had no text and may be scans` : ""}.`;
        byId("txt-ocr-btn").hidden = !empty;
        showResult(result);
      } finally {
        pdf.destroy();
      }
    });
  });

  byId("txt-copy-btn").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(text);
      notify("Text copied to the clipboard.", "success");
    } catch (_) {
      const ta = byId("txt-output");
      ta.focus();
      ta.select();
      notify("Copy was blocked. The text is selected, press Ctrl+C.", "info");
    }
  });
  byId("txt-dl-btn").addEventListener("click", () => {
    const type = ext === "md" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8";
    download(new Blob([text], { type }), `${baseName(loader.file?.name || "text")}.${ext}`);
  });
  byId("txt-ocr-btn").addEventListener("click", () => {
    const f = loader.file;
    if (!f) return;
    byId("tab-ocr")?.click();
    modes.ocr?.load(f);
  });
}

// ======================================================================
// Pages per sheet (n-up)
// ======================================================================
const SHEETS = { a4: [595.28, 841.89], letter: [612, 792], a3: [841.89, 1190.55] };
const NUP_MARGIN = 24;

/** Best grid and sheet orientation for n pages of aspect pw:ph on a W x H sheet. */
function bestLayout(n, pw, ph, W, H, gap) {
  let best = null;
  for (const [sw, sh] of [
    [W, H],
    [H, W],
  ]) {
    for (let c = 1; c <= n; c++) {
      if (n % c) continue;
      const r = n / c;
      const cw = (sw - 2 * NUP_MARGIN - (c - 1) * gap) / c;
      const ch = (sh - 2 * NUP_MARGIN - (r - 1) * gap) / r;
      if (cw <= 0 || ch <= 0) continue;
      const s = Math.min(cw / pw, ch / ph);
      if (!best || s > best.s + 1e-6) best = { c, r, sw, sh, cw, ch, s };
    }
  }
  return best;
}

export function initNup() {
  const runBtn = byId("nup-run-btn");
  const result = byId("nup-result");
  const prevBox = byId("nup-preview");
  const note = byId("nup-note");
  const job = new Job({ wrap: byId("nup-prog"), runBtn, canRun: () => !!loader.file });
  let info = null;

  const settings = () => ({
    n: parseInt(byId("nup-count").value, 10),
    sheet: byId("nup-sheet").value,
    order: byId("nup-order").value,
    gap: parseInt(byId("nup-gap").value, 10) || 0,
    border: byId("nup-border").checked,
  });
  const sheetSize = (s, pw, ph) => (s.sheet === "same" ? [Math.min(pw, ph), Math.max(pw, ph)] : SHEETS[s.sheet]);
  const slot = (k, L, order) => (order === "down" ? { col: Math.floor(k / L.r), row: k % L.r } : { col: k % L.c, row: Math.floor(k / L.c) });

  /** Draw a small schematic sheet so the order and layout are clear before running. */
  function drawPreview() {
    const s = settings();
    const pw = info?.width || 595;
    const ph = info?.height || 842;
    const [W, H] = sheetSize(s, pw, ph);
    const L = bestLayout(s.n, pw, ph, W, H, s.gap);
    if (!L) return;
    const css = getComputedStyle(document.documentElement);
    const ink = css.getPropertyValue("--ink").trim() || "#222";
    const rule = css.getPropertyValue("--rule-strong").trim() || "#999";
    const accent = css.getPropertyValue("--nitrogen").trim() || "#0a7";
    const k = 260 / Math.max(L.sw, L.sh);
    const c = h("canvas");
    const dpr = Math.min(2, devicePixelRatio || 1);
    c.width = Math.round(L.sw * k * dpr);
    c.height = Math.round(L.sh * k * dpr);
    c.style.width = `${Math.round(L.sw * k)}px`;
    const g = c.getContext("2d");
    g.scale(dpr * k, dpr * k);
    g.fillStyle = "#fff";
    g.fillRect(0, 0, L.sw, L.sh);
    g.font = `600 ${Math.max(14, 0.32 * Math.min(L.cw, L.ch))}px ui-sans-serif, system-ui, sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    for (let i = 0; i < s.n; i++) {
      const { col, row } = slot(i, L, s.order);
      const dw = pw * L.s;
      const dh = ph * L.s;
      const x = NUP_MARGIN + col * (L.cw + s.gap) + (L.cw - dw) / 2;
      const y = NUP_MARGIN + row * (L.ch + s.gap) + (L.ch - dh) / 2;
      g.fillStyle = i === 0 ? accent : rule;
      g.globalAlpha = 0.18;
      g.fillRect(x, y, dw, dh);
      g.globalAlpha = 1;
      g.strokeStyle = s.border ? ink : rule;
      g.lineWidth = 1.5 / k;
      g.strokeRect(x, y, dw, dh);
      g.fillStyle = ink;
      g.fillText(String(i + 1), x + dw / 2, y + dh / 2);
    }
    prevBox.replaceChildren(c);
    const sheets = info ? Math.ceil(info.pages / s.n) : 0;
    note.textContent =
      `${L.sw > L.sh ? "Landscape" : "Portrait"} sheet, ${L.c} by ${L.r}. Each page is shown at ${Math.round(L.s * 100)}% of its size.` +
      (info ? ` ${plural(info.pages, "page")} fit on ${plural(sheets, "sheet")}.` : "");
  }

  const loader = loadOne({
    prefix: "nup",
    label: "Choose a PDF to put several pages on each sheet",
    metaId: "nup-meta",
    modeId: "nup",
    async onLoaded(f, i) {
      info = i;
      runBtn.disabled = false;
      drawPreview();
    },
    onCleared: () => {
      info = null;
      drawPreview();
    },
  });
  ["nup-count", "nup-sheet", "nup-order", "nup-gap", "nup-border"].forEach((id) => byId(id).addEventListener("input", drawPreview));
  drawPreview();

  runBtn.addEventListener("click", () => {
    const f = loader.file;
    if (!f) return;
    const s = settings();
    job.run(async ({ set, check }) => {
      const L0 = await libs.pdflib();
      set(3, "Reading the PDF…");
      const src = await loadPdfLib(f, { lib: L0 });
      const out = await L0.PDFDocument.create();
      const pages = src.getPages();
      const first = visibleSize(pageBox(pages[0]));
      const [W, H] = sheetSize(s, first.w, first.h);
      const L = bestLayout(s.n, first.w, first.h, W, H, s.gap);
      const grey = L0.rgb(0.55, 0.55, 0.55);
      let sheet = null;
      for (let i = 0; i < pages.length; i += s.n) {
        check();
        set(5 + (88 * i) / pages.length, `Sheet ${Math.floor(i / s.n) + 1} of ${Math.ceil(pages.length / s.n)}`);
        const chunk = pages.slice(i, i + s.n);
        const boxes = chunk.map((p) => {
          const cb = p.getCropBox();
          return { left: cb.x, bottom: cb.y, right: cb.x + cb.width, top: cb.y + cb.height };
        });
        const embedded = await out.embedPages(chunk, boxes);
        sheet = out.addPage([L.sw, L.sh]);
        chunk.forEach((p, k) => {
          const b = pageBox(p);
          const vis = visibleSize(b);
          const { col, row } = slot(k, L, s.order);
          const sc = Math.min(L.cw / vis.w, L.ch / vis.h);
          const dw = vis.w * sc;
          const dh = vis.h * sc;
          const cellX = NUP_MARGIN + col * (L.cw + s.gap);
          const cellTop = L.sh - NUP_MARGIN - row * (L.ch + s.gap);
          const ox = cellX + (L.cw - dw) / 2;
          const oy = cellTop - L.ch + (L.ch - dh) / 2;
          // Embedded pages ignore /Rotate, so turn them the way a viewer would show them.
          const at = { 0: [ox, oy, 0], 90: [ox, oy + dh, -90], 180: [ox + dw, oy + dh, 180], 270: [ox + dw, oy, 90] }[b.R];
          sheet.drawPage(embedded[k], { x: at[0], y: at[1], xScale: sc, yScale: sc, rotate: L0.degrees(at[2]) });
          if (s.border) sheet.drawRectangle({ x: ox, y: oy, width: dw, height: dh, borderColor: grey, borderWidth: 0.5 });
        });
        await tick();
      }
      set(95, "Saving…");
      const blob = pdfBlob(await out.save());
      check();
      const name = `${baseName(f.name)}-${s.n}-up.pdf`;
      byId("nup-summary").textContent = `${plural(pages.length, "page")} on ${plural(out.getPageCount(), "sheet")}, ${fmtSize(blob.size)}.`;
      byId("nup-dl").onclick = () => download(blob, name);
      offerNext(byId("nup-next"), blob, name, ["pagenumbers", "compress"]);
      showResult(result);
    });
  });
}

// ======================================================================
// Sign or stamp
// ======================================================================
const SCRIPT_FONTS = `"Segoe Script", "Bradley Hand", "Snell Roundhand", "Brush Script MT", "Apple Chancery", cursive`;

function signaturePad(canvas, inkInput, onChange) {
  const strokes = [];
  let cur = null;
  const g = canvas.getContext("2d");
  const toPad = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * canvas.width, y: ((e.clientY - r.top) / r.height) * canvas.height, p: e.pressure || 0.5 };
  };
  function paint() {
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.strokeStyle = getComputedStyle(canvas).getPropertyValue("--rule-strong") || "#bbb";
    g.setLineDash([6, 6]);
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(24, canvas.height * 0.78);
    g.lineTo(canvas.width - 24, canvas.height * 0.78);
    g.stroke();
    g.setLineDash([]);
    strokeAll(g, strokes, inkInput.value, 1);
  }
  canvas.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    cur = [toPad(e)];
    strokes.push(cur);
    paint();
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!cur) return;
    for (const ev of e.getCoalescedEvents?.() || [e]) cur.push(toPad(ev));
    paint();
  });
  const end = () => {
    if (!cur) return;
    if (cur.length === 1) cur.push({ ...cur[0], x: cur[0].x + 0.5 }); // a dot
    cur = null;
    onChange();
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  inkInput.addEventListener("input", () => {
    paint();
    onChange();
  });
  paint();
  return {
    strokes,
    undo() {
      strokes.pop();
      paint();
      onChange();
    },
    clear() {
      strokes.length = 0;
      paint();
      onChange();
    },
  };
}

/** Smooth strokes with quadratic curves through midpoints; width follows pen pressure. */
function strokeAll(g, strokes, color, k, dx = 0, dy = 0) {
  g.strokeStyle = color;
  g.lineCap = "round";
  g.lineJoin = "round";
  for (const st of strokes) {
    if (st.length < 2) continue;
    const avgP = st.reduce((n, p) => n + p.p, 0) / st.length;
    g.lineWidth = (2.2 + 2.6 * avgP) * k;
    g.beginPath();
    g.moveTo((st[0].x - dx) * k, (st[0].y - dy) * k);
    for (let i = 1; i < st.length - 1; i++) {
      const mx = (st[i].x + st[i + 1].x) / 2;
      const my = (st[i].y + st[i + 1].y) / 2;
      g.quadraticCurveTo((st[i].x - dx) * k, (st[i].y - dy) * k, (mx - dx) * k, (my - dy) * k);
    }
    const last = st[st.length - 1];
    g.lineTo((last.x - dx) * k, (last.y - dy) * k);
    g.stroke();
  }
}

export function initSign() {
  const runBtn = byId("sig-run-btn");
  const result = byId("sig-result");
  const box = byId("sig-preview");
  const note = byId("sig-note");
  const pageInput = byId("sig-page");
  const applySel = byId("sig-apply");
  const pagesInput = byId("sig-pages");
  const pagesErr = byId("sig-pages-err");
  const job = new Job({ wrap: byId("sig-prog"), runBtn, canRun: () => !!loader.file && !!mark });
  let pdf = null; // pdf.js document kept open for page switching
  let info = null;
  let view = null; // { canvas, overlay, wPt, hPt, k, n }
  let mark = null; // { canvas, w, h }
  let stampImg = null;
  let pos = { fx: 0.68, fy: 0.84 }; // mark centre as a fraction of the visible page, y from the top
  let token = 0;

  const src = () => document.querySelector('input[name="sig-src"]:checked').value;
  const pad = signaturePad(byId("sig-pad"), byId("sig-ink"), () => rebuild());
  byId("sig-undo").addEventListener("click", () => pad.undo());
  byId("sig-clear").addEventListener("click", () => pad.clear());

  /** Build the mark as a transparent canvas, at print resolution. */
  async function buildMark() {
    const ink = byId("sig-ink").value;
    const withDate = byId("sig-date").checked;
    let c = null;
    const kind = src();
    if (kind === "draw") {
      const pts = pad.strokes.flat();
      if (!pts.length) return null;
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const pad0 = 10;
      const x0 = Math.min(...xs) - pad0;
      const y0 = Math.min(...ys) - pad0;
      const w = Math.max(...xs) + pad0 - x0;
      const hh = Math.max(...ys) + pad0 - y0;
      const k = 4;
      c = h("canvas");
      c.width = Math.ceil(w * k);
      c.height = Math.ceil(hh * k);
      strokeAll(c.getContext("2d"), pad.strokes, ink, k, x0, y0);
    } else if (kind === "type") {
      const text = byId("sig-text").value.trim();
      if (!text) return null;
      const style = byId("sig-font").value;
      const size = 160;
      const font =
        style === "script" ? `400 ${size}px ${SCRIPT_FONTS}` : style === "serif" ? `500 ${size}px Newsreader, Georgia, serif` : `800 ${size * 0.8}px "Hanken Grotesk", Arial, sans-serif`;
      await document.fonts?.load?.(font).catch(() => {});
      const m = h("canvas").getContext("2d");
      m.font = font;
      const tw = Math.ceil(m.measureText(text).width);
      const padX = style === "stamp" ? 60 : 20;
      c = h("canvas");
      c.width = tw + padX * 2;
      c.height = Math.ceil(size * 1.45);
      const g = c.getContext("2d");
      g.font = font;
      g.fillStyle = ink;
      g.textBaseline = "middle";
      g.fillText(text, padX, c.height / 2);
      if (style === "stamp") {
        g.strokeStyle = ink;
        g.lineWidth = 14;
        g.strokeRect(10, 10, c.width - 20, c.height - 20);
      }
    } else {
      if (!stampImg) return null;
      const k = Math.min(1, 2000 / Math.max(stampImg.width, stampImg.height));
      c = h("canvas");
      c.width = Math.max(1, Math.round(stampImg.width * k));
      c.height = Math.max(1, Math.round(stampImg.height * k));
      const g = c.getContext("2d", { willReadFrequently: true });
      g.drawImage(stampImg, 0, 0, c.width, c.height);
      if (byId("sig-knockout").checked) {
        const img = g.getImageData(0, 0, c.width, c.height);
        const d = img.data;
        for (let i = 0; i < d.length; i += 4) {
          const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          if (lum > 200) d[i + 3] = Math.round(d[i + 3] * clamp((245 - lum) / 45, 0, 1)); // soft edge
        }
        g.putImageData(img, 0, 0);
      }
    }
    if (withDate && c) {
      const date = new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
      const ds = Math.max(28, Math.round(c.height * 0.2));
      const font = `500 ${ds}px "Hanken Grotesk", Arial, sans-serif`;
      const m = h("canvas").getContext("2d");
      m.font = font;
      const dw = Math.ceil(m.measureText(date).width);
      const both = h("canvas");
      both.width = Math.max(c.width, dw + 8);
      both.height = c.height + Math.round(ds * 1.5);
      const g = both.getContext("2d");
      g.drawImage(c, Math.round((both.width - c.width) / 2), 0);
      g.font = font;
      g.fillStyle = ink;
      g.textAlign = "center";
      g.textBaseline = "top";
      g.fillText(date, both.width / 2, c.height + ds * 0.2);
      c = both;
    }
    return c ? { canvas: c, w: c.width, h: c.height } : null;
  }

  /** Mark size and centre on a visible page, in points, kept inside the page. */
  function geometry(visW, visH, at = pos) {
    const pct = parseInt(byId("sig-size").value, 10) / 100;
    let w = visW * pct;
    let hh = (w * mark.h) / mark.w;
    if (hh > visH * 0.9) {
      hh = visH * 0.9;
      w = (hh * mark.w) / mark.h;
    }
    const cx = clamp(at.fx * visW, w / 2, visW - w / 2);
    const cyTop = clamp(at.fy * visH, hh / 2, visH - hh / 2);
    return { w, h: hh, cx, cy: visH - cyTop };
  }

  function drawOverlay() {
    if (!view) return;
    const g = view.overlay.getContext("2d");
    g.clearRect(0, 0, view.overlay.width, view.overlay.height);
    runBtn.disabled = !loader.file || !mark;
    if (!mark) {
      note.textContent = src() === "draw" ? "Draw your signature on the pad first." : src() === "type" ? "Type the text first." : "Choose an image first.";
      return;
    }
    const geo = geometry(view.wPt, view.hPt);
    const k = view.k;
    const x = (geo.cx - geo.w / 2) * k;
    const y = (view.hPt - geo.cy - geo.h / 2) * k;
    g.drawImage(mark.canvas, x, y, geo.w * k, geo.h * k);
    g.setLineDash([5, 4]);
    g.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--nitrogen").trim() || "#0a7";
    g.lineWidth = 1.5;
    g.strokeRect(x - 3, y - 3, geo.w * k + 6, geo.h * k + 6);
    g.setLineDash([]);
    note.textContent = "Click or drag on the page to move it. Arrow keys nudge it; hold Shift for bigger steps.";
  }

  let rebuildTimer = 0;
  function rebuild() {
    clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(async () => {
      mark = await buildMark();
      drawOverlay();
    }, 60);
  }

  async function showPage(n) {
    if (!pdf) return;
    const mine = ++token;
    n = clamp(n | 0, 1, pdf.numPages);
    pageInput.value = String(n);
    const page = await pdf.getPage(n);
    const vp1 = page.getViewport({ scale: 1 });
    const canvas = await renderPageCanvas(page, 680);
    page.cleanup();
    if (mine !== token) return;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", `Preview of page ${n}`);
    const overlay = h("canvas", { class: "overlay", "aria-hidden": "true" });
    overlay.width = canvas.width;
    overlay.height = canvas.height;
    box.replaceChildren(canvas, overlay);
    view = { canvas, overlay, wPt: vp1.width, hPt: vp1.height, k: canvas.width / vp1.width, n };
    drawOverlay();
  }

  const loader = loadOne({
    prefix: "sig",
    label: "Choose a PDF to sign or stamp",
    metaId: "sig-meta",
    modeId: "sign",
    async onLoaded(f, i, alive) {
      info = i;
      try {
        pdf?.destroy();
      } catch (_) {
        /* already closed */
      }
      pdf = null;
      const doc = await openPdfJs(f);
      if (!alive()) return doc.destroy();
      pdf = doc;
      pageInput.max = String(i.pages);
      await showPage(1);
    },
    onCleared: () => {
      info = null;
      view = null;
      previewEmpty(box, "The page appears here");
    },
  });

  // Place by pointer or keyboard
  box.tabIndex = 0;
  box.setAttribute("aria-label", "Page preview. Use the arrow keys to move the mark.");
  let dragging = false;
  const moveTo = (e) => {
    if (!view) return;
    const r = view.canvas.getBoundingClientRect();
    pos = { fx: clamp((e.clientX - r.left) / r.width, 0, 1), fy: clamp((e.clientY - r.top) / r.height, 0, 1) };
    drawOverlay();
  };
  box.addEventListener("pointerdown", (e) => {
    if (!view) return;
    dragging = true;
    box.setPointerCapture(e.pointerId);
    moveTo(e);
  });
  box.addEventListener("pointermove", (e) => dragging && moveTo(e));
  box.addEventListener("pointerup", () => (dragging = false));
  box.addEventListener("pointercancel", () => (dragging = false));
  box.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 0.05 : 0.01;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d || !view) return;
    e.preventDefault();
    pos = { fx: clamp(pos.fx + d[0], 0, 1), fy: clamp(pos.fy + d[1], 0, 1) };
    drawOverlay();
  });

  pageInput.addEventListener("change", () => showPage(parseInt(pageInput.value, 10) || 1));
  const syncSource = () => {
    const k = src();
    byId("sig-draw-box").hidden = k !== "draw";
    byId("sig-type-box").hidden = k !== "type";
    byId("sig-image-box").hidden = k !== "image";
  };
  document.querySelectorAll('input[name="sig-src"]').forEach((r) =>
    r.addEventListener("change", () => {
      syncSource();
      rebuild();
    }),
  );
  syncSource();
  ["sig-text", "sig-font", "sig-knockout", "sig-date"].forEach((id) => byId(id).addEventListener("input", rebuild));
  byId("sig-size").addEventListener("input", drawOverlay);
  byId("sig-image").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      stampImg?.close?.();
      stampImg = await createImageBitmap(f);
    } catch (_) {
      notify("That image could not be read.", "error");
      stampImg = null;
    }
    rebuild();
  });
  pagesInput.hidden = applySel.value !== "custom";
  applySel.addEventListener("change", () => {
    pagesInput.hidden = applySel.value !== "custom";
    if (!pagesInput.hidden) pagesInput.focus();
    else fieldError(pagesInput, pagesErr, "");
  });
  pagesInput.addEventListener("input", () => readPages(pagesInput, pagesErr, info?.pages));

  runBtn.addEventListener("click", async () => {
    const f = loader.file;
    if (!f || !info) return;
    mark = await buildMark();
    if (!mark) return drawOverlay();
    const total = info.pages;
    let targets;
    const mode = applySel.value;
    if (mode === "all") targets = Array.from({ length: total }, (_, i) => i + 1);
    else if (mode === "last") targets = [total];
    else if (mode === "custom") {
      const p = readPages(pagesInput, pagesErr, total);
      if (!p) {
        if (p === null) fieldError(pagesInput, pagesErr, "Enter the pages, for example 1, 3-5.");
        return pagesInput.focus();
      }
      targets = p;
    } else targets = [view?.n || 1];
    const fixedPos = { ...pos };
    const markCanvas = mark.canvas;
    job.run(async ({ set, check }) => {
      const L = await libs.pdflib();
      set(5, "Reading the PDF…");
      const doc = await loadPdfLib(f, { lib: L });
      const png = await canvasBlob(markCanvas, "image/png");
      const img = await doc.embedPng(new Uint8Array(await png.arrayBuffer()));
      const pages = doc.getPages();
      for (let i = 0; i < targets.length; i++) {
        check();
        set(10 + (80 * i) / targets.length, `Page ${targets[i]}`);
        const page = pages[targets[i] - 1];
        const b = pageBox(page);
        const vis = visibleSize(b);
        const geo = geometry(vis.w, vis.h, fixedPos);
        const p = placeCentered(b, geo.cx, geo.cy, geo.w, geo.h, 0);
        page.drawImage(img, { x: p.x, y: p.y, width: geo.w, height: geo.h, rotate: L.degrees(p.rotate) });
        if (i % 40 === 39) await tick();
      }
      set(94, "Saving…");
      const blob = pdfBlob(await doc.save());
      check();
      const name = `${baseName(f.name)}-signed.pdf`;
      byId("sig-dl").onclick = () => download(blob, name);
      offerNext(byId("sig-next"), blob, name, ["pagenumbers", "protect", "compress"]);
      showResult(result);
      notify(`Placed on ${plural(targets.length, "page")}.`, "success");
    });
  });

}
