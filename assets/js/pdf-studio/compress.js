/**
 * Compress. Two methods:
 *  - images: find every embedded JPEG in the file, downscale and re-encode it,
 *    and write the PDF back. Text, fonts and vector art are not touched.
 *  - raster: draw each page to a canvas and rebuild the PDF from JPEGs.
 * The result is only offered as a download when it is actually smaller.
 */
import {
  $,
  byId,
  h,
  icons,
  fmtSize,
  fmtPct,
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
  openPdfJs,
  friendlyError,
  showResult,
  offerNext,
  modes,
  tick,
} from "./core.js";

const IMAGE_PRESETS = {
  low: { maxSide: 2800, quality: 0.85 },
  medium: { maxSide: 1800, quality: 0.7 },
  high: { maxSide: 1200, quality: 0.5 },
};
const RASTER_PRESETS = {
  low: { dpi: 150, quality: 0.85 },
  medium: { dpi: 110, quality: 0.7 },
  high: { dpi: 72, quality: 0.55 },
};
const MIN_IMAGE_BYTES = 12000; // smaller images are not worth re-encoding

/** Number of colour components of an image XObject, or 0 if we should leave it alone. */
function components(L, ctx, dict) {
  const { PDFName, PDFArray } = L;
  const cs = dict.lookup(PDFName.of("ColorSpace"));
  if (cs === PDFName.of("DeviceRGB")) return 3;
  if (cs === PDFName.of("DeviceGray")) return 1;
  if (cs instanceof PDFArray && cs.lookup(0) === PDFName.of("ICCBased")) {
    const prof = cs.lookup(1);
    const n = prof?.dict?.lookup(PDFName.of("N"));
    const v = n?.asNumber?.();
    return v === 1 || v === 3 ? v : 0;
  }
  return 0;
}

async function shrinkImages(file, level, { set, check }) {
  const L = await libs.pdflib();
  const { PDFDocument, PDFName, PDFArray, PDFRawStream } = L;
  const preset = IMAGE_PRESETS[level];
  set(3, "Reading the PDF…");
  const doc = await PDFDocument.load(new Uint8Array(await file.arrayBuffer()), { updateMetadata: false });
  const ctx = doc.context;

  const targets = [];
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const d = obj.dict;
    if (d.lookup(PDFName.of("Subtype")) !== PDFName.of("Image")) continue;
    let f = d.lookup(PDFName.of("Filter"));
    if (f instanceof PDFArray) f = f.size() === 1 ? f.lookup(0) : null;
    if (f !== PDFName.of("DCTDecode")) continue;
    if (d.has(PDFName.of("Mask")) || d.has(PDFName.of("Decode")) || d.has(PDFName.of("ImageMask"))) continue;
    if (obj.contents.length < MIN_IMAGE_BYTES) continue;
    if (!components(L, ctx, d)) continue;
    targets.push([ref, obj]);
  }

  let shrunk = 0;
  for (let i = 0; i < targets.length; i++) {
    check();
    set(5 + (85 * i) / targets.length, `Image ${i + 1} of ${targets.length}`);
    const [ref, obj] = targets[i];
    try {
      const bmp = await createImageBitmap(new Blob([obj.contents], { type: "image/jpeg" }));
      const k = Math.min(1, preset.maxSide / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * k));
      const hh = Math.max(1, Math.round(bmp.height * k));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = hh;
      const g = canvas.getContext("2d");
      g.imageSmoothingQuality = "high";
      g.drawImage(bmp, 0, 0, w, hh);
      bmp.close?.();
      const blob = await canvasBlob(canvas, "image/jpeg", preset.quality);
      canvas.width = canvas.height = 0;
      if (!blob) continue;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (bytes.length >= obj.contents.length * 0.97) continue;
      const dict = ctx.obj({
        Type: "XObject",
        Subtype: "Image",
        Width: w,
        Height: hh,
        ColorSpace: "DeviceRGB",
        BitsPerComponent: 8,
        Filter: "DCTDecode",
        Length: bytes.length,
      });
      const smask = obj.dict.get(PDFName.of("SMask"));
      if (smask) dict.set(PDFName.of("SMask"), smask);
      ctx.assign(ref, PDFRawStream.of(dict, bytes));
      shrunk++;
    } catch (e) {
      /* an image the browser cannot decode stays as it was */
    }
    await tick();
  }
  check();
  set(94, "Saving…");
  const bytes = await doc.save({ useObjectStreams: true });
  return { bytes, found: targets.length, shrunk, note: "" };
}

async function rasterise(file, level, { set, check }) {
  const L = await libs.pdflib();
  const preset = RASTER_PRESETS[level];
  set(3, "Reading the PDF…");
  const src = await openPdfJs(file);
  try {
    const out = await L.PDFDocument.create();
    const total = src.numPages;
    for (let i = 1; i <= total; i++) {
      check();
      set(5 + (88 * (i - 1)) / total, `Page ${i} of ${total}`);
      const page = await src.getPage(i);
      const vp1 = page.getViewport({ scale: 1 });
      const scale = Math.min(preset.dpi / 72, 6000 / Math.max(vp1.width, vp1.height));
      const vp = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(vp.width);
      canvas.height = Math.ceil(vp.height);
      const g = canvas.getContext("2d");
      g.fillStyle = "#fff";
      g.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: g, viewport: vp }).promise;
      const blob = await canvasBlob(canvas, "image/jpeg", preset.quality);
      canvas.width = canvas.height = 0;
      if (!blob) throw new Error("The browser could not encode a page image.");
      const img = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()));
      const p = out.addPage([vp1.width, vp1.height]);
      p.drawImage(img, { x: 0, y: 0, width: vp1.width, height: vp1.height });
      page.cleanup();
      await tick();
    }
    set(95, "Saving…");
    const bytes = await out.save();
    return { bytes, found: total, shrunk: total, note: "Pages are now pictures, so the text can no longer be selected or searched." };
  } finally {
    src.destroy();
  }
}

export function initCompress() {
  const runBtn = byId("cmp-run-btn");
  const result = byId("cmp-result");
  const dl = byId("cmp-dl");
  const dlAlt = byId("cmp-dl-alt");
  let file = null;
  let current = null; // { blob, name }

  const zone = dropZone({
    drop: byId("cmp-drop"),
    input: byId("cmp-input"),
    accept: "pdf",
    label: "Choose a PDF to compress",
    onFiles: ([f]) => load(f),
  });
  const job = new Job({ wrap: byId("cmp-prog"), runBtn, canRun: () => !!file });

  async function load(f) {
    if (!(await checkPdf(f))) return;
    file = f;
    current = null;
    result.hidden = true;
    byId("cmp-fname").textContent = f.name;
    byId("cmp-fsize").textContent = `${fmtSize(f.size)}, reading…`;
    byId("cmp-info").hidden = false;
    zone.setHasFile(true);
    runBtn.disabled = false;
    try {
      const info = await inspectPdf(f);
      if (file === f) byId("cmp-fsize").textContent = `${plural(info.pages, "page")}, ${fmtSize(f.size)}`;
    } catch (e) {
      if (file !== f) return;
      notify(friendlyError(e), "error");
      file = null;
      byId("cmp-info").hidden = true;
      zone.setHasFile(false);
      runBtn.disabled = true;
    }
  }
  modes.compress = { load };

  const saveAs = (blob, name) => () => download(blob, name);

  runBtn.addEventListener("click", () => {
    if (!file) return;
    const f = file;
    job.run(async (ctl) => {
      const method = $('input[name="cmp-method"]:checked').value;
      const level = $('input[name="cmp-level"]:checked').value;
      const out = method === "images" ? await shrinkImages(f, level, ctl) : await rasterise(f, level, ctl);
      const orig = f.size;
      const now = out.bytes.length;
      const smaller = now < orig;
      const blob = pdfBlob(out.bytes);
      const name = `${baseName(f.name)}-compressed.pdf`;
      current = { blob, name };

      byId("cmp-orig").textContent = fmtSize(orig);
      byId("cmp-new").textContent = fmtSize(now);
      byId("cmp-bar-new").style.width = Math.min(100, (now / orig) * 100).toFixed(1) + "%";
      byId("cmp-result-title").textContent = smaller ? "Compression complete" : "No smaller version found";

      const saving = byId("cmp-saving");
      const detail =
        method === "images"
          ? out.found
            ? `${plural(out.shrunk, "image")} of ${out.found} shrunk.`
            : "No large JPEG images were found in this file."
          : out.note;
      if (smaller) {
        saving.replaceChildren(
          "Reduced by ",
          h("strong", { id: "cmp-pct", text: fmtPct((1 - now / orig) * 100) }),
          ` (${fmtSize(orig - now)} saved). ${detail}`,
        );
      } else {
        saving.replaceChildren(
          h("strong", { id: "cmp-pct", text: "0%" }),
          method === "images"
            ? ` This setting could not shrink the file. ${detail} Try Strong, or switch to Rasterise pages.`
            : " Rasterising made this file larger, which happens with text-only PDFs. Use Shrink embedded images instead.",
        );
      }
      dl.hidden = !smaller;
      dlAlt.hidden = smaller;
      dl.onclick = saveAs(blob, name);
      dlAlt.onclick = saveAs(blob, name);
      offerNext(byId("cmp-next"), blob, name, ["rotate", "reorder", "pagenumbers", "watermark", "protect"]);
      showResult(result);
      icons();
    });
  });
}
