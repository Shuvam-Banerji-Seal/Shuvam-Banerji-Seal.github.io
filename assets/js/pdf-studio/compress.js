/**
 * Compress. Two methods:
 *  - images: find every embedded JPEG and every large losslessly stored picture
 *    (how PNG screenshots, plots and scans end up in a PDF), downscale and
 *    re-encode it, and write the PDF back. Text, fonts and vector art are not touched.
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
  loadPdfLib,
  areaCappedScale,
} from "./core.js";
import { roll, tween } from "../motion-kit.js";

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
// A lossless picture gives up exactness when it becomes a JPEG, so it has to win by a lot.
// Plots, diagrams and screenshots of text already pack to a small part of their raw size
// (photos and scans hardly do) and would get smudged edges, so those are left alone.
const MIN_LOSSLESS_BYTES = 40000;
const FLAT_ART_RATIO = 0.2;
const LOSSLESS_GAIN = 0.6;
const LOSSLESS_MIN_QUALITY = 0.75;
const MAX_LOSSLESS_PIXELS = 60e6;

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

/**
 * A copy of a JPEG without its EXIF block. PDF readers ignore the EXIF
 * orientation tag, but createImageBitmap obeys it. Decoding the raw file would
 * turn a photo (and swap its width and height) relative to how the PDF draws
 * it, so the tag is removed before decoding. Re-encoding drops EXIF anyway.
 */
function withoutExif(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return new Blob([bytes], { type: "image/jpeg" });
  const parts = [bytes.subarray(0, 2)];
  let off = 2;
  while (off + 4 <= bytes.length && bytes[off] === 0xff) {
    const marker = bytes[off + 1];
    if (marker === 0xda) break; // start of scan: the rest is picture data
    if (marker === 0xff) {
      off++; // fill byte
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      parts.push(bytes.subarray(off, off + 2)); // markers that carry no length
      off += 2;
      continue;
    }
    const end = off + 2 + ((bytes[off + 2] << 8) | bytes[off + 3]);
    const isExif = marker === 0xe1 && bytes[off + 4] === 0x45 && bytes[off + 5] === 0x78 && bytes[off + 6] === 0x69 && bytes[off + 7] === 0x66;
    if (!isExif) parts.push(bytes.subarray(off, end));
    off = end;
  }
  parts.push(bytes.subarray(Math.min(off, bytes.length)));
  return new Blob(parts, { type: "image/jpeg" });
}

/** Undo zlib. The browser does it natively; pdf-lib's own decoder is the fallback. */
async function inflate(L, stream) {
  if (typeof DecompressionStream !== "undefined") {
    try {
      const out = new Blob([stream.contents]).stream().pipeThrough(new DecompressionStream("deflate"));
      return new Uint8Array(await new Response(out).arrayBuffer());
    } catch (_) {
      /* padding after the data, which the native decoder refuses */
    }
  }
  return L.decodePDFRawStream(stream).decode();
}

/**
 * Pixels of a losslessly stored 8-bit image as a bitmap, or null if it is
 * stored in a way this does not handle (it is then left as it was).
 */
async function losslessBitmap(L, stream, n) {
  const { PDFName, PDFDict } = L;
  const d = stream.dict;
  const num = (dict, key, fallback) => dict?.lookup(PDFName.of(key))?.asNumber?.() ?? fallback;
  const w = num(d, "Width", 0);
  const hh = num(d, "Height", 0);
  if (!(w > 0) || !(hh > 0) || w * hh > MAX_LOSSLESS_PIXELS || num(d, "BitsPerComponent", 0) !== 8) return null;
  if (stream.contents.length < w * hh * n * FLAT_ART_RATIO) return null;
  let parms = d.lookup(PDFName.of("DecodeParms"));
  if (parms instanceof L.PDFArray) parms = parms.size() === 1 ? parms.lookup(0) : null;
  if (parms && !(parms instanceof PDFDict)) parms = null;
  const predictor = num(parms, "Predictor", 1);
  if (predictor !== 1) {
    if (predictor < 10 || num(parms, "Colors", 1) !== n || num(parms, "Columns", 1) !== w || num(parms, "BitsPerComponent", 8) !== 8) return null;
  }
  const raw = await inflate(L, stream);
  const row = w * n;
  const stride = predictor === 1 ? row : row + 1;
  if (raw.length < stride * hh) return null;
  if (predictor !== 1) {
    // PNG filters: each row starts with a byte that says how it was predicted.
    for (let y = 0; y < hh; y++) {
      const o = y * stride + 1;
      const type = raw[o - 1];
      if (type > 4) return null;
      for (let x = 0; x < row && type; x++) {
        const a = x >= n ? raw[o + x - n] : 0;
        const b = y ? raw[o + x - stride] : 0;
        if (type === 1) raw[o + x] += a;
        else if (type === 2) raw[o + x] += b;
        else if (type === 3) raw[o + x] += (a + b) >> 1;
        else {
          const c = x >= n && y ? raw[o + x - stride - n] : 0;
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          raw[o + x] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        }
      }
    }
  }
  const rgba = new Uint8ClampedArray(w * hh * 4);
  for (let y = 0, j = 0; y < hh; y++) {
    let i = y * stride + (stride - row);
    for (let x = 0; x < w; x++, i += n, j += 4) {
      rgba[j] = raw[i];
      rgba[j + 1] = raw[n === 3 ? i + 1 : i];
      rgba[j + 2] = raw[n === 3 ? i + 2 : i];
      rgba[j + 3] = 255;
    }
  }
  return createImageBitmap(new ImageData(rgba, w, hh));
}

async function shrinkImages(file, level, { set, check }) {
  const L = await libs.pdflib();
  const { PDFDocument, PDFName, PDFArray, PDFRawStream } = L;
  const preset = IMAGE_PRESETS[level];
  set(3, "Reading the PDF…");
  const doc = await loadPdfLib(file, { lib: L });
  const ctx = doc.context;

  const targets = [];
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const d = obj.dict;
    if (d.lookup(PDFName.of("Subtype")) !== PDFName.of("Image")) continue;
    let f = d.lookup(PDFName.of("Filter"));
    if (f instanceof PDFArray) f = f.size() === 1 ? f.lookup(0) : null;
    const jpeg = f === PDFName.of("DCTDecode");
    if (!jpeg && f !== PDFName.of("FlateDecode")) continue;
    if (d.has(PDFName.of("Mask")) || d.has(PDFName.of("Decode")) || d.has(PDFName.of("ImageMask"))) continue;
    if (obj.contents.length < (jpeg ? MIN_IMAGE_BYTES : MIN_LOSSLESS_BYTES)) continue;
    const n = components(L, ctx, d);
    if (!n) continue;
    // A soft mask with a matte colour has to keep the size of its picture.
    if (d.lookup(PDFName.of("SMask"))?.dict?.has(PDFName.of("Matte"))) continue;
    targets.push([ref, obj, jpeg, n]);
  }

  let shrunk = 0;
  for (let i = 0; i < targets.length; i++) {
    check();
    set(5 + (85 * i) / targets.length, `Image ${i + 1} of ${targets.length}`);
    const [ref, obj, jpeg, n] = targets[i];
    try {
      const bmp = jpeg ? await createImageBitmap(withoutExif(obj.contents)) : await losslessBitmap(L, obj, n);
      if (!bmp) continue;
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
      const blob = await canvasBlob(canvas, "image/jpeg", jpeg ? preset.quality : Math.max(preset.quality, LOSSLESS_MIN_QUALITY));
      canvas.width = canvas.height = 0;
      if (!blob) continue;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (bytes.length >= obj.contents.length * (jpeg ? 0.97 : LOSSLESS_GAIN)) continue;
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
      const scale = areaCappedScale(Math.min(preset.dpi / 72, 6000 / Math.max(vp1.width, vp1.height)), vp1.width, vp1.height);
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
      ctl.check();
      const orig = f.size;
      const now = out.bytes.length;
      // A one-byte saving is not worth a new file, and rasterising throws away
      // the text, so it has to win by a clear margin to count.
      const smaller = now < orig * (method === "raster" ? 0.9 : 0.99);
      const blob = pdfBlob(out.bytes);
      const name = `${baseName(f.name)}-compressed.pdf`;
      current = { blob, name };
      byId("cmp-bar-orig").style.width = (now > orig ? Math.max(1, (orig / now) * 100) : 100).toFixed(1) + "%";

      byId("cmp-orig").textContent = fmtSize(orig);
      byId("cmp-new").textContent = fmtSize(now);
      byId("cmp-bar-new").style.width = Math.min(100, (now / orig) * 100).toFixed(1) + "%";
      byId("cmp-result-title").textContent = smaller ? "Compression complete" : "No smaller version found";

      const saving = byId("cmp-saving");
      const detail =
        method === "images"
          ? out.found
            ? `${plural(out.shrunk, "image")} of ${out.found} shrunk.`
            : "No large photos or scans were found in this file."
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
            : now >= orig
              ? " Rasterising made this file larger, which happens with text-only PDFs. Use Shrink embedded images instead."
              : ` Rasterising saved only ${fmtPct((1 - now / orig) * 100)}, which is not worth losing the selectable text. Your original is kept.`,
        );
      }
      dl.hidden = !smaller;
      dlAlt.hidden = smaller;
      dl.onclick = saveAs(blob, name);
      // When nothing was gained, hand back the original rather than a bigger copy.
      dlAlt.onclick = saveAs(f, f.name);
      const keep = smaller ? blob : f;
      offerNext(byId("cmp-next"), keep, smaller ? name : f.name, ["rotate", "reorder", "pagenumbers", "watermark", "protect"]);
      showResult(result, { good: smaller });
      icons();
      if (smaller) {
        // The bar shrinks from the size it was to the size it is.
        const bar = byId("cmp-bar-new");
        tween(100, (now / orig) * 100, (v) => (bar.style.width = `${v.toFixed(1)}%`), { duration: 900 });
        const pct = byId("cmp-pct");
        const said = pct.textContent;
        pct.textContent = "0%";
        roll(pct, said, { duration: 600 });
      }
    });
  });
}
