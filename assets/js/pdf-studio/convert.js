/**
 * Conversions: PDF to images, images to PDF, and OCR text.
 */
import {
  $,
  byId,
  h,
  icon,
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
  Cancelled,
  dropZone,
  checkPdf,
  inspectPdf,
  openPdfJs,
  friendlyError,
  showResult,
  offerNext,
  modes,
  tick,
  parseRanges,
  enableRowDnD,
  moveItem,
  listRow,
  areaCappedScale,
} from "./core.js";
import { enter, flip } from "../motion-kit.js";

// ======================================================================
// PDF to images
// ======================================================================
export function initToImages() {
  const runBtn = byId("img-run-btn");
  const zipBtn = byId("img-dl-all-btn");
  const grid = byId("img-grid");
  const result = byId("img-result");
  const pagesInput = byId("img-pages");
  const pagesErr = byId("img-pages-err");
  const fmtSel = byId("img-fmt");
  const scaleSel = byId("img-scale");
  let file = null;
  let info = null;
  let outputs = []; // { page, blob, url, name }

  const zone = dropZone({
    drop: byId("img-drop"),
    input: byId("img-input"),
    accept: "pdf",
    label: "Choose a PDF to convert to images",
    onFiles: ([f]) => load(f),
  });
  const job = new Job({ wrap: byId("img-prog"), runBtn, canRun: () => !!file });

  const ext = () => (fmtSel.value === "jpeg" ? "jpg" : fmtSel.value);
  const mime = () => "image/" + fmtSel.value;

  function updateHints() {
    byId("img-quality-field").hidden = fmtSel.value === "png";
    const hint = byId("img-dims-hint");
    if (info) {
      const k = parseFloat(scaleSel.value);
      hint.textContent = `Page 1 will be about ${Math.round(info.width * k)} × ${Math.round(info.height * k)} px.`;
    } else hint.textContent = "Choose a PDF to see the image size.";
  }
  fmtSel.addEventListener("change", updateHints);
  scaleSel.addEventListener("change", updateHints);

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
  pagesInput.addEventListener("input", validatePages);

  function clearOutputs() {
    outputs.forEach((o) => URL.revokeObjectURL(o.url));
    outputs = [];
    grid.replaceChildren();
    zipBtn.disabled = true;
  }

  async function load(f) {
    if (!(await checkPdf(f))) return;
    clearOutputs();
    result.hidden = true;
    file = f;
    info = null;
    byId("img-fname").textContent = f.name;
    byId("img-pagecount").textContent = "Reading…";
    byId("img-info").hidden = false;
    zone.setHasFile(true);
    runBtn.disabled = false;
    try {
      const i = await inspectPdf(f);
      if (file !== f) return;
      info = i;
      byId("img-pagecount").textContent = `${plural(i.pages, "page")}, ${fmtSize(f.size)}`;
      updateHints();
      validatePages();
    } catch (e) {
      if (file !== f) return;
      notify(friendlyError(e), "error");
      file = null;
      byId("img-info").hidden = true;
      zone.setHasFile(false);
      runBtn.disabled = true;
    }
  }
  modes.tojpg = { load };

  function tile(o) {
    const dlBtn = h(
      "button",
      { type: "button", class: "ps-icon-btn", "aria-label": `Download page ${o.page}`, title: "Download this page", onclick: () => download(o.blob, o.name) },
      icon("download"),
    );
    const img = h("img", { src: o.url, alt: `Page ${o.page} as an image`, decoding: "async", loading: "lazy" });
    img.style.cssText = "width:100%;height:100%;object-fit:contain";
    const li = h(
      "li",
      { class: "ps-thumb" },
      h("span", { class: "ps-thumb-page" }, img),
      h("div", { class: "ps-thumb-foot" }, h("span", { class: "name", text: `Page ${o.page}` }), h("span", { text: fmtSize(o.blob.size) }), dlBtn),
    );
    grid.append(li);
    icons();
    enter(li, { y: 10, scale: 0.95, duration: 300 });
  }

  runBtn.addEventListener("click", () => {
    if (!file) return;
    const pages = pagesInput.value.trim() ? validatePages() : null;
    if (pages === false) {
      pagesInput.focus();
      return;
    }
    const f = file;
    job.run(async ({ set, check }) => {
      clearOutputs();
      result.hidden = true;
      const pdf = await openPdfJs(f);
      try {
        const list = pages || Array.from({ length: pdf.numPages }, (_, i) => i + 1);
        const scale0 = parseFloat(scaleSel.value);
        const q = parseInt(byId("img-quality").value, 10) / 100;
        const base = baseName(f.name);
        const pad = String(pdf.numPages).length;
        let total = 0;
        for (let i = 0; i < list.length; i++) {
          check();
          set((100 * i) / list.length, `Page ${list[i]} (${i + 1} of ${list.length})`);
          const page = await pdf.getPage(list[i]);
          const vp1 = page.getViewport({ scale: 1 });
          const scale = areaCappedScale(Math.min(scale0, 8000 / Math.max(vp1.width, vp1.height)), vp1.width, vp1.height);
          const vp = page.getViewport({ scale });
          const canvas = document.createElement("canvas");
          canvas.width = Math.ceil(vp.width);
          canvas.height = Math.ceil(vp.height);
          const g = canvas.getContext("2d");
          g.fillStyle = "#fff";
          g.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: g, viewport: vp }).promise;
          const blob = await canvasBlob(canvas, mime(), fmtSel.value === "png" ? undefined : q);
          canvas.width = canvas.height = 0;
          page.cleanup();
          check(); // a new file or Cancel while this page rendered
          if (!blob) throw new Error(`Your browser cannot save ${fmtSel.value.toUpperCase()} images.`);
          const o = {
            page: list[i],
            blob,
            url: URL.createObjectURL(blob),
            name: `${base}-page-${String(list[i]).padStart(pad, "0")}.${ext()}`,
          };
          outputs.push(o);
          total += blob.size;
          tile(o);
          if (i === 0) {
            byId("img-result-title").textContent = "Converting…";
            result.hidden = false;
          }
          byId("img-summary").textContent = `${plural(outputs.length, "image")}, ${fmtSize(total)} in total.`;
          await tick();
        }
        byId("img-result-title").textContent = "Converted pages";
        zipBtn.disabled = false;
        showResult(result);
      } catch (e) {
        // Keep what was already converted usable after a cancel or a failure.
        if (file === f && outputs.length) {
          byId("img-result-title").textContent = `Converted ${outputs.length} of ${pages ? pages.length : pdf.numPages} pages`;
          zipBtn.disabled = false;
        }
        throw e;
      } finally {
        pdf.destroy();
      }
    });
  });

  zipBtn.addEventListener("click", async () => {
    if (!outputs.length) return;
    zipBtn.disabled = true;
    try {
      const JSZip = await libs.jszip();
      const zip = new JSZip();
      outputs.forEach((o) => zip.file(o.name, o.blob, { compression: "STORE" }));
      const blob = await zip.generateAsync({ type: "blob" });
      download(blob, `${baseName(file.name)}-images.zip`);
    } catch (e) {
      notify(friendlyError(e), "error");
    } finally {
      zipBtn.disabled = false;
    }
  });
  updateHints();
}

// ======================================================================
// Images to PDF
// ======================================================================
const PAGE_SIZES = { a4: [595.28, 841.89], letter: [612, 792] };
const MAX_IMAGE_SIDE = 3200; // keeps memory sane when re-encoding photos
const PX_TO_PT = 0.75;

/** EXIF orientation of a JPEG (1 = upright). A raw JPEG with another value would land sideways. */
async function jpegOrientation(file) {
  try {
    const v = new DataView(await file.slice(0, 65536).arrayBuffer());
    if (v.getUint16(0) !== 0xffd8) return 1;
    let off = 2;
    while (off < v.byteLength - 4) {
      const marker = v.getUint16(off);
      off += 2;
      if ((marker & 0xff00) !== 0xff00) break;
      const len = v.getUint16(off);
      if (marker === 0xffe1 && v.getUint32(off + 2) === 0x45786966) {
        const tiff = off + 8;
        const little = v.getUint16(tiff) === 0x4949;
        const ifd = tiff + v.getUint32(tiff + 4, little);
        const n = v.getUint16(ifd, little);
        for (let i = 0; i < n; i++) {
          const e = ifd + 2 + i * 12;
          if (v.getUint16(e, little) === 0x0112) return v.getUint16(e + 8, little);
        }
        return 1;
      }
      off += len;
    }
  } catch (_) {
    /* unreadable EXIF means we re-encode, which is always safe */
  }
  return 1;
}

async function decodeImage(file) {
  try {
    return await createImageBitmap(file); // applies EXIF rotation
  } catch (_) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error(`Could not read the image ${file.name}.`));
      };
      img.src = url;
    });
  }
}

export function initImagesToPdf() {
  const list = byId("i2p-list");
  const foot = byId("i2p-foot");
  const runBtn = byId("i2p-run-btn");
  const result = byId("i2p-result");
  let items = []; // { id, file, url }
  let uid = 0;

  const job = new Job({ wrap: byId("i2p-prog"), runBtn, canRun: () => items.length > 0 });
  const zone = dropZone({
    drop: byId("i2p-drop"),
    input: byId("i2p-input"),
    accept: "image",
    multiple: true,
    label: "Choose images to combine into a PDF",
    onFiles: (files) => add(files),
  });

  function add(files) {
    for (const f of files) {
      if (f.size > 50 * 1024 * 1024) {
        notify(`${f.name} is over 50 MB and was skipped.`, "error");
        continue;
      }
      items.push({ id: ++uid, file: f, url: URL.createObjectURL(f) });
    }
    render();
  }

  function drop(i) {
    URL.revokeObjectURL(items[i].url);
    items.splice(i, 1);
    render({ i: Math.min(i, items.length - 1), act: "remove" });
  }

  function buildRows() {
    list.replaceChildren(
      ...items.map((it, i) => {
        const thumb = h("img", { class: "ps-row-thumb", src: it.url, alt: "", decoding: "async" });
        return listRow({
          id: it.id,
          index: i,
          count: items.length,
          name: it.file.name,
          meta: fmtSize(it.file.size),
          thumb,
          onUp: () => {
            moveItem(items, i, i - 1);
            render({ i: i - 1, act: "up" });
          },
          onDown: () => {
            moveItem(items, i, i + 1);
            render({ i: i + 1, act: "down" });
          },
          onRemove: () => drop(i),
        });
      }),
    );
    icons();
  }

  function render(focus) {
    flip(() => list.children, buildRows, { key: (li) => li.dataset.id, duration: 360 });
    foot.hidden = items.length === 0;
    byId("i2p-count").textContent = plural(items.length, "image");
    runBtn.disabled = items.length === 0 || job.busy;
    result.hidden = true;
    zone.setHasFile(items.length > 0);
    if (focus) {
      const row = list.children[focus.i];
      (row?.querySelector(`[data-act="${focus.act}"]:not(:disabled)`) || row?.querySelector("button:not(:disabled)") || byId("i2p-drop")).focus();
    }
  }
  enableRowDnD(list, (a, b) => {
    moveItem(items, a, b);
    render();
  });
  byId("i2p-clear-btn").addEventListener("click", () => {
    items.forEach((it) => URL.revokeObjectURL(it.url));
    items = [];
    render();
  });

  runBtn.addEventListener("click", () => {
    if (!items.length) return;
    const snapshot = [...items];
    job.run(async ({ set, check }) => {
      const L = await libs.pdflib();
      const pdf = await L.PDFDocument.create();
      const pageSize = byId("i2p-pagesize").value;
      const orientOpt = byId("i2p-orient").value;
      const margin = pageSize === "fit" ? 0 : parseFloat(byId("i2p-margin").value) || 0;
      const qualityPct = parseInt(byId("i2p-quality").value, 10);
      const enlarge = byId("i2p-enlarge").checked;
      const title = byId("i2p-title").value.trim();
      if (title) pdf.setTitle(title);

      for (let i = 0; i < snapshot.length; i++) {
        check();
        const f = snapshot[i].file;
        set((100 * i) / snapshot.length, `Image ${i + 1} of ${snapshot.length}: ${f.name}`);
        let embedded;
        const isJpeg = f.type === "image/jpeg" || /\.jpe?g$/i.test(f.name);
        if (isJpeg && qualityPct === 100 && (await jpegOrientation(f)) === 1) {
          try {
            embedded = await pdf.embedJpg(new Uint8Array(await f.arrayBuffer()));
          } catch (_) {
            embedded = null; // unusual JPEG: re-encode below
          }
        }
        if (!embedded) {
          const img = await decodeImage(f);
          const sw = img.width || img.naturalWidth;
          const sh = img.height || img.naturalHeight;
          const k = Math.min(1, MAX_IMAGE_SIDE / Math.max(sw, sh));
          const w = Math.max(1, Math.round(sw * k));
          const hh = Math.max(1, Math.round(sh * k));
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = hh;
          const g = canvas.getContext("2d");
          g.fillStyle = "#fff"; // JPEG has no alpha: flatten onto white
          g.fillRect(0, 0, w, hh);
          g.imageSmoothingQuality = "high";
          g.drawImage(img, 0, 0, w, hh);
          img.close?.();
          const blob = await canvasBlob(canvas, "image/jpeg", Math.min(0.95, qualityPct / 100));
          canvas.width = canvas.height = 0;
          if (!blob) throw new Error(`Could not encode ${f.name}.`);
          embedded = await pdf.embedJpg(new Uint8Array(await blob.arrayBuffer()));
        }
        const w = embedded.width;
        const hh = embedded.height;
        let pw;
        let ph;
        if (pageSize === "fit") {
          pw = Math.max(72, w * PX_TO_PT);
          ph = Math.max(72, hh * PX_TO_PT);
        } else {
          [pw, ph] = PAGE_SIZES[pageSize];
          const wantLandscape = orientOpt === "landscape" || (orientOpt === "auto" && w > hh);
          if (wantLandscape !== pw > ph) [pw, ph] = [ph, pw];
        }
        const page = pdf.addPage([pw, ph]);
        const availW = pw - 2 * margin;
        const availH = ph - 2 * margin;
        const natural = PX_TO_PT; // 96 px per inch
        let fit = Math.min(availW / (w * natural), availH / (hh * natural));
        if (!enlarge && pageSize !== "fit") fit = Math.min(fit, 1);
        const dw = w * natural * fit;
        const dh = hh * natural * fit;
        page.drawImage(embedded, { x: (pw - dw) / 2, y: (ph - dh) / 2, width: dw, height: dh });
        await tick();
      }
      set(97, "Saving…");
      const blob = pdfBlob(await pdf.save());
      check();
      byId("i2p-summary").textContent = plural(snapshot.length, "page") + ".";
      byId("i2p-size").textContent = `File size ${fmtSize(blob.size)}.`;
      const name = `${title ? title.replace(/[\\/:*?"<>|]+/g, "-") : "images"}.pdf`;
      byId("i2p-dl").onclick = () => download(blob, name);
      offerNext(byId("i2p-next"), blob, name, ["compress", "reorder", "pagenumbers", "protect"]);
      showResult(result);
    });
  });
}

// ======================================================================
// OCR
// ======================================================================
export function initOcr() {
  const runBtn = byId("ocr-run-btn");
  const result = byId("ocr-result");
  const pagesInput = byId("ocr-pages");
  const pagesErr = byId("ocr-pages-err");
  let file = null;
  let info = null;
  let text = "";

  const zone = dropZone({
    drop: byId("ocr-drop"),
    input: byId("ocr-input"),
    accept: "pdf",
    label: "Choose a scanned PDF to read",
    onFiles: ([f]) => load(f),
  });
  const job = new Job({ wrap: byId("ocr-prog"), runBtn, canRun: () => !!file });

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
  pagesInput.addEventListener("input", validatePages);

  async function load(f) {
    if (!(await checkPdf(f))) return;
    file = f;
    info = null;
    result.hidden = true;
    byId("ocr-fname").textContent = f.name;
    byId("ocr-pagecount").textContent = "Reading…";
    byId("ocr-info").hidden = false;
    zone.setHasFile(true);
    runBtn.disabled = false;
    try {
      const i = await inspectPdf(f);
      if (file !== f) return;
      info = i;
      byId("ocr-pagecount").textContent = `${plural(i.pages, "page")}, ${fmtSize(f.size)}`;
      validatePages();
    } catch (e) {
      if (file !== f) return;
      notify(friendlyError(e), "error");
      file = null;
      byId("ocr-info").hidden = true;
      zone.setHasFile(false);
      runBtn.disabled = true;
    }
  }
  modes.ocr = { load };

  runBtn.addEventListener("click", () => {
    if (!file) return;
    const pages = pagesInput.value.trim() ? validatePages() : null;
    if (pages === false) {
      pagesInput.focus();
      return;
    }
    const f = file;
    job.run(async ({ set, check, signal }) => {
      result.hidden = true;
      const lang = byId("ocr-lang").value;
      const scale = parseFloat(byId("ocr-scale").value);
      set(0, "Starting the OCR engine…");
      const T = await libs.tesseract();
      const pdf = await openPdfJs(f);
      let curIndex = 0;
      let total = 1;
      let worker = null;
      try {
        const list = pages || Array.from({ length: pdf.numPages }, (_, i) => i + 1);
        total = list.length;
        let stop = false;
        signal.addEventListener("abort", () => {
          stop = true;
          worker?.terminate();
        });
        worker = await T.createWorker(lang, 1, {
          logger: (m) => {
            if (m.status === "recognizing text") {
              set(((curIndex + m.progress) / total) * 100, `Reading page ${list[curIndex]} (${curIndex + 1} of ${total})`);
            } else if (/loading|initializing/.test(m.status)) {
              set(null, `Preparing ${lang}: ${m.status.replace(/_/g, " ")}${m.progress ? ` ${Math.round(m.progress * 100)}%` : ""}`);
            }
          },
        });
        if (stop) {
          worker.terminate();
          throw new Cancelled();
        }
        const parts = [];
        let confSum = 0;
        for (let i = 0; i < list.length; i++) {
          curIndex = i;
          check();
          set((100 * i) / total, `Rendering page ${list[i]} (${i + 1} of ${total})`);
          const page = await pdf.getPage(list[i]);
          const vp1 = page.getViewport({ scale: 1 });
          const vp = page.getViewport({ scale: areaCappedScale(Math.min(scale, 5000 / Math.max(vp1.width, vp1.height)), vp1.width, vp1.height) });
          const canvas = document.createElement("canvas");
          canvas.width = Math.ceil(vp.width);
          canvas.height = Math.ceil(vp.height);
          const g = canvas.getContext("2d");
          g.fillStyle = "#fff";
          g.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: g, viewport: vp }).promise;
          let data;
          try {
            ({ data } = await worker.recognize(canvas));
          } catch (e) {
            if (signal.aborted) throw new Cancelled();
            throw e;
          }
          canvas.width = canvas.height = 0;
          page.cleanup();
          confSum += data.confidence || 0;
          parts.push(list.length > 1 ? `--- Page ${list[i]} ---\n${data.text.trim()}` : data.text.trim());
        }
        text = parts.join("\n\n") + "\n";
        const words = (text.match(/\S+/g) || []).length;
        byId("ocr-output").value = text;
        byId("ocr-stats").textContent = `${plural(list.length, "page")} read, ${words.toLocaleString()} words, average confidence ${Math.round(confSum / list.length)}%.`;
        showResult(result);
      } finally {
        pdf.destroy();
        try {
          await worker?.terminate();
        } catch (_) {
          /* already terminated */
        }
      }
    });
  });

  byId("ocr-copy-btn").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(text);
      notify("Text copied to the clipboard.", "success");
    } catch (_) {
      const ta = byId("ocr-output");
      ta.focus();
      ta.select();
      notify("Copy was blocked. The text is selected, press Ctrl+C.", "info");
    }
  });
  byId("ocr-dl-btn").addEventListener("click", () => {
    download(new Blob([text], { type: "text/plain;charset=utf-8" }), `${baseName(file?.name || "ocr")}-ocr.txt`);
  });
}
