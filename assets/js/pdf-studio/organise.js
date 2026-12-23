/**
 * Page tools: merge, split, extract, reorder, rotate and crop.
 */
import {
  $,
  $$,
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
  libs,
  Job,
  dropZone,
  checkPdf,
  inspectPdf,
  openPdfJs,
  renderPageCanvas,
  lazyThumbs,
  friendlyError,
  showResult,
  offerNext,
  modes,
  tick,
  parseRanges,
  groupLabel,
  enableRowDnD,
  moveItem,
  listRow,
  mountPagePreview,
  previewEmpty,
  selectionFor,
  selectTile,
  pageBox,
  visibleSize,
  loadPdfLib,
} from "./core.js";
import { enter, flash, flip, shake } from "../motion-kit.js";

/** Read, inspect and report a single-PDF tool's input. Shared by split, extract, reorder, rotate, crop. */
function singleFileLoader({ prefix, label, metaId, onLoaded, onCleared, modeId }) {
  let file = null;
  let token = 0;
  const runBtn = byId(`${prefix}-run-btn`);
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
      runBtn.disabled = true;
      onCleared?.();
    }
  }
  if (modeId) modes[modeId] = { load };
  return { get file() {
    return file;
  }, load, zone };
}

// ======================================================================
// Merge
// ======================================================================
export function initMerge() {
  const list = byId("mrg-list");
  const foot = byId("mrg-foot");
  const runBtn = byId("mrg-run-btn");
  const result = byId("mrg-result");
  let items = []; // { id, file, pages, error }
  let uid = 0;

  const job = new Job({ wrap: byId("mrg-prog"), runBtn, canRun: canMerge });
  const zone = dropZone({
    drop: byId("mrg-drop"),
    input: byId("mrg-input"),
    accept: "pdf",
    multiple: true,
    label: "Choose PDFs to merge",
    onFiles: (files) => add(files),
  });
  modes.merge = { load: (f) => add([f]) };

  function canMerge() {
    return items.length >= 2 && !items.some((it) => it.error);
  }

  async function add(files) {
    for (const f of files) {
      if (!(await checkPdf(f))) continue;
      const it = { id: ++uid, file: f, pages: null, error: null, thumb: "" };
      items.push(it);
      inspectPdf(f, { thumb: true })
        .then((info) => {
          it.pages = info.pages;
          if (items.includes(it)) it.thumb = info.thumb;
          else if (info.thumb) URL.revokeObjectURL(info.thumb); // removed while it was being read
        })
        .catch((e) => {
          it.error = friendlyError(e);
        })
        .finally(() => fillRow(it));
    }
    render();
  }

  const metaText = (it) => it.error || `${it.pages == null ? "Reading…" : plural(it.pages, "page")}, ${fmtSize(it.file.size)}`;
  const thumbImg = (it) => h("img", { class: "ps-row-thumb ps-row-thumb--page", src: it.thumb, alt: "", decoding: "async", draggable: "false" });

  function buildRows() {
    list.replaceChildren(
      ...items.map((it, i) =>
        listRow({
          id: it.id,
          index: i,
          count: items.length,
          name: it.file.name,
          meta: metaText(it),
          metaError: !!it.error,
          thumb: it.thumb ? thumbImg(it) : h("span", { class: "ps-row-thumb ps-row-thumb--page" }),
          onUp: () => {
            moveItem(items, i, i - 1);
            render({ i: i - 1, act: "up" });
          },
          onDown: () => {
            moveItem(items, i, i + 1);
            render({ i: i + 1, act: "down" });
          },
          onRemove: () => {
            if (it.thumb) URL.revokeObjectURL(it.thumb);
            items.splice(i, 1);
            render({ i: Math.min(i, items.length - 1), act: "remove" });
          },
        }),
      ),
    );
    icons();
  }

  /** A file has been read: fill in its row where it stands. */
  function fillRow(it) {
    const li = list.querySelector(`[data-id="${it.id}"]`);
    if (!li) return;
    const meta = $(".ps-row-meta", li);
    meta.textContent = metaText(it);
    meta.classList.toggle("err", !!it.error);
    if (it.error) shake(li);
    if (it.thumb) {
      const img = thumbImg(it);
      $(".ps-row-thumb", li).replaceWith(img);
      enter(img, { y: 0, scale: 0.8, duration: 260 });
    }
    renderFoot();
  }

  function render(focus) {
    flip(() => list.children, buildRows, { key: (li) => li.dataset.id, duration: 360 });
    zone.setHasFile(items.length > 0);
    result.hidden = true;
    renderFoot();
    if (focus) {
      const row = list.children[focus.i];
      (row?.querySelector(`[data-act="${focus.act}"]:not(:disabled)`) || row?.querySelector("button:not(:disabled)") || byId("mrg-drop")).focus();
    }
  }

  function renderFoot() {
    const pages = items.reduce((s, it) => s + (it.pages || 0), 0);
    const size = items.reduce((s, it) => s + it.file.size, 0);
    foot.hidden = items.length === 0;
    byId("mrg-totals").textContent = `${plural(items.length, "file")}, ${plural(pages, "page")}, ${fmtSize(size)}`;
    byId("mrg-sort-btn").disabled = items.length < 2;
    runBtn.disabled = !canMerge() || job.busy;
    const hint = byId("mrg-hint");
    hint.hidden = canMerge();
    hint.textContent = items.some((it) => it.error)
      ? "Remove the file with an error to continue."
      : items.length === 1
        ? "Add one more PDF to merge."
        : "Add at least two PDFs.";
  }
  enableRowDnD(list, (a, b) => {
    moveItem(items, a, b);
    render();
  });
  byId("mrg-sort-btn").addEventListener("click", () => {
    items.sort((a, b) => a.file.name.localeCompare(b.file.name, undefined, { numeric: true, sensitivity: "base" }));
    render();
  });
  byId("mrg-clear-btn").addEventListener("click", () => {
    items.forEach((it) => it.thumb && URL.revokeObjectURL(it.thumb));
    items = [];
    render();
  });

  runBtn.addEventListener("click", () => {
    if (!canMerge()) return;
    const snapshot = [...items];
    job.run(async ({ set, check }) => {
      const L = await libs.pdflib();
      const merged = await L.PDFDocument.create();
      let totalPages = 0;
      for (let i = 0; i < snapshot.length; i++) {
        check();
        set((100 * i) / snapshot.length, `File ${i + 1} of ${snapshot.length}: ${snapshot[i].file.name}`);
        let src;
        try {
          src = await loadPdfLib(snapshot[i].file, { lib: L });
        } catch (e) {
          throw new Error(`${snapshot[i].file.name}: ${friendlyError(e)}`);
        }
        const pages = await merged.copyPages(src, src.getPageIndices());
        pages.forEach((p) => merged.addPage(p));
        totalPages += pages.length;
        await tick();
      }
      set(96, "Saving…");
      const blob = pdfBlob(await merged.save());
      check();
      byId("mrg-count").textContent = String(snapshot.length);
      byId("mrg-pages").textContent = String(totalPages);
      byId("mrg-size").textContent = fmtSize(blob.size);
      byId("mrg-dl").onclick = () => download(blob, "merged.pdf");
      offerNext(byId("mrg-next"), blob, "merged.pdf", ["compress", "reorder", "pagenumbers", "protect"]);
      showResult(result);
    });
  });
  render();
}

// ======================================================================
// Split
// ======================================================================
export function initSplit() {
  const runBtn = byId("spl-run-btn");
  const result = byId("spl-result");
  const modeSel = byId("spl-mode");
  const errEl = byId("spl-error");
  const zipBtn = byId("spl-dl-zip");
  const listEl = byId("spl-dl-list");
  let info = null;
  let outputs = [];

  const loader = singleFileLoader({
    prefix: "spl",
    label: "Choose a PDF to split",
    metaId: "spl-pages",
    modeId: "split",
    async onLoaded(f, i) {
      info = i;
      byId("spl-from").max = i.pages;
      byId("spl-to").max = i.pages;
      byId("spl-from").value = 1;
      byId("spl-to").value = i.pages;
      runBtn.disabled = false;
      outputs = [];
    },
    onCleared: () => {
      info = null;
    },
  });
  const job = new Job({ wrap: byId("spl-prog"), runBtn, canRun: () => !!loader.file && !!info });

  const syncMode = () => {
    const m = modeSel.value;
    byId("spl-range-opts").hidden = m !== "range";
    byId("spl-custom-opts").hidden = m !== "custom";
    byId("spl-every-opts").hidden = m !== "every";
    errEl.hidden = true;
  };
  modeSel.addEventListener("change", syncMode);
  syncMode();

  const fail = (msg, el) => {
    errEl.textContent = msg;
    errEl.hidden = false;
    el?.focus();
  };

  /** Turn the form into a list of { label, pages: [zero-based indices] }. */
  function plan() {
    const n = info.pages;
    const mode = modeSel.value;
    errEl.hidden = true;
    if (mode === "range") {
      const from = parseInt(byId("spl-from").value, 10);
      const to = parseInt(byId("spl-to").value, 10);
      if (!(from >= 1) || !(to >= 1) || from > n || to > n) return fail(`Pages must be between 1 and ${n}.`, byId("spl-from")), null;
      if (from > to) return fail("The first page cannot come after the last page.", byId("spl-from")), null;
      return [{ label: `pages_${from}-${to}`, from, to }];
    }
    if (mode === "custom") {
      const r = parseRanges(byId("spl-ranges").value, n);
      if (r.error) return fail(r.error, byId("spl-ranges")), null;
      return r.groups.map(([from, to]) => ({ label: `pages_${groupLabel([from, to])}`, from, to }));
    }
    if (mode === "every") {
      const k = parseInt(byId("spl-every-n").value, 10);
      if (!(k >= 1)) return fail("Enter how many pages go in each file.", byId("spl-every-n")), null;
      const out = [];
      for (let s = 1; s <= n; s += k) out.push({ label: `part_${out.length + 1}_pages_${s}-${Math.min(n, s + k - 1)}`, from: s, to: Math.min(n, s + k - 1) });
      return out;
    }
    const pad = String(n).length;
    return Array.from({ length: n }, (_, i) => ({ label: `page_${String(i + 1).padStart(pad, "0")}`, from: i + 1, to: i + 1 }));
  }

  function renderOutputs() {
    listEl.replaceChildren(
      ...outputs.map((o) =>
        h(
          "li",
          { class: "ps-row" },
          h("span", { class: "ps-row-text" }, h("span", { class: "ps-row-name", text: o.name, title: o.name }), h("span", { class: "ps-row-meta", text: `${plural(o.count, "page")}, ${fmtSize(o.blob.size)}` })),
          h("button", { type: "button", class: "btn btn-sm", onclick: () => download(o.blob, o.name) }, icon("download"), "Download"),
        ),
      ),
    );
    zipBtn.hidden = outputs.length < 2;
    icons();
  }

  runBtn.addEventListener("click", () => {
    if (!info || !loader.file) return;
    const steps = plan();
    if (!steps) return;
    const f = loader.file;
    job.run(async ({ set, check }) => {
      const L = await libs.pdflib();
      const src = await loadPdfLib(f, { lib: L });
      const base = baseName(f.name);
      const out = [];
      for (let i = 0; i < steps.length; i++) {
        check();
        const s = steps[i];
        set((100 * i) / steps.length, `File ${i + 1} of ${steps.length}`);
        const doc = await L.PDFDocument.create();
        const idx = Array.from({ length: s.to - s.from + 1 }, (_, k) => s.from - 1 + k);
        (await doc.copyPages(src, idx)).forEach((p) => doc.addPage(p));
        const blob = pdfBlob(await doc.save());
        check();
        out.push({ name: `${base}_${s.label}.pdf`, blob, count: idx.length });
        if (i % 4 === 3) await tick();
      }
      outputs = out;
      byId("spl-result-title").textContent = outputs.length === 1 ? "Split complete" : `Split into ${outputs.length} files`;
      renderOutputs();
      showResult(result);
      enter(listEl.children, { y: 8, stagger: 26, delay: 120 });
    });
  });

  zipBtn.addEventListener("click", async () => {
    zipBtn.disabled = true;
    try {
      const JSZip = await libs.jszip();
      const zip = new JSZip();
      outputs.forEach((o) => zip.file(o.name, o.blob, { compression: "STORE" }));
      download(await zip.generateAsync({ type: "blob" }), `${baseName(loader.file?.name || "split")}-split.zip`);
    } catch (e) {
      notify(friendlyError(e), "error");
    } finally {
      zipBtn.disabled = false;
    }
  });
}

// ======================================================================
// Thumbnail grids (extract, reorder, rotate)
// ======================================================================
function disposable() {
  let current = null;
  return {
    set(v) {
      current?.destroy();
      current = v;
    },
    clear() {
      current?.destroy();
      current = null;
    },
  };
}

// ======================================================================
// Extract
// ======================================================================
export function initExtract() {
  const runBtn = byId("ext-run-btn");
  const result = byId("ext-result");
  const wrap = byId("ext-grid-wrap");
  const grid = byId("ext-thumbs");
  const rangeInput = byId("ext-range");
  const rangeErr = byId("ext-range-err");
  const thumbs = disposable();
  let info = null;
  let selected = new Set();
  let inputs = [];

  const job = new Job({ wrap: byId("ext-prog"), runBtn, canRun: () => selected.size > 0 });

  function sync() {
    byId("ext-sel-count").textContent = String(selected.size);
    inputs.forEach((inp, i) => {
      inp.checked = selected.has(i + 1);
    });
    runBtn.disabled = selected.size === 0 || job.busy;
  }

  const loader = singleFileLoader({
    prefix: "ext",
    label: "Choose a PDF to extract pages from",
    metaId: "ext-pagecount",
    modeId: "extract",
    async onLoaded(f, i, alive) {
      info = i;
      selected = new Set();
      grid.replaceChildren();
      thumbs.clear();
      wrap.hidden = false;
      inputs = [];
      const pdf = await openPdfJs(f);
      if (!alive()) {
        pdf.destroy();
        return;
      }
      const hosts = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        const t = selectTile(n, {
          checked: false,
          onChange: (page, on) => {
            if (on) selected.add(page);
            else selected.delete(page);
            sync();
          },
        });
        inputs.push(t.input);
        hosts.push(t.host);
        grid.append(t.li);
      }
      thumbs.set(lazyThumbs(pdf, hosts));
      sync();
    },
    onCleared: () => {
      wrap.hidden = true;
      thumbs.clear();
    },
  });

  $$("[data-sel]", wrap).forEach((b) =>
    b.addEventListener("click", () => {
      if (!info) return;
      selected = selectionFor(b.dataset.sel, info.pages, selected);
      sync();
    }),
  );
  byId("ext-range-apply").addEventListener("click", applyRange);
  rangeInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      applyRange();
    }
  });
  function applyRange() {
    if (!info) return;
    const r = parseRanges(rangeInput.value, info.pages);
    rangeErr.hidden = !r.error;
    rangeErr.textContent = r.error;
    rangeInput.classList.toggle("ps-invalid", !!r.error);
    if (r.error) return;
    selected = new Set(r.pages);
    sync();
  }

  runBtn.addEventListener("click", () => {
    const f = loader.file;
    if (!f || !selected.size) return;
    const pages = [...selected].sort((a, b) => a - b);
    job.run(async ({ set, check }) => {
      const L = await libs.pdflib();
      set(10, "Reading the PDF…");
      const src = await loadPdfLib(f, { lib: L });
      check();
      const doc = await L.PDFDocument.create();
      set(40, `Copying ${plural(pages.length, "page")}…`);
      (await doc.copyPages(src, pages.map((p) => p - 1))).forEach((p) => doc.addPage(p));
      check();
      set(85, "Saving…");
      const blob = pdfBlob(await doc.save());
      check();
      const name = `${baseName(f.name)}-extracted.pdf`;
      byId("ext-result-title").textContent = `Extracted ${plural(pages.length, "page")}`;
      byId("ext-dl").onclick = () => download(blob, name);
      offerNext(byId("ext-next"), blob, name, ["reorder", "compress", "rotate", "pagenumbers"]);
      showResult(result);
    });
  });
}

// ======================================================================
// Reorder (and delete)
// ======================================================================
export function initReorder() {
  const runBtn = byId("reod-run-btn");
  const result = byId("reod-result");
  const wrap = byId("reod-grid-wrap");
  const grid = byId("reod-thumbs");
  const thumbs = disposable();
  let total = 0;
  let items = []; // { page, removed }
  const tiles = new Map(); // page -> li

  const job = new Job({ wrap: byId("reod-prog"), runBtn, canRun: () => items.some((it) => !it.removed) });
  const kept = () => items.filter((it) => !it.removed);

  function refresh(focus) {
    // Pages travel to their new places, so it is clear what moved past what.
    flip([...tiles.values()], () => layOut());
    byId("reod-count").textContent = `${kept().length} of ${total} pages kept`;
    runBtn.disabled = kept().length === 0 || job.busy;
    result.hidden = true;
    if (focus) tiles.get(focus.page)?.querySelector(`[data-act="${focus.act}"]:not(:disabled)`)?.focus();
  }

  function layOut() {
    const frag = document.createDocumentFragment();
    let pos = 0;
    items.forEach((it, i) => {
      const li = tiles.get(it.page);
      li.classList.toggle("removed", it.removed);
      li.draggable = !it.removed;
      if (!it.removed) pos++;
      const field = $(".ps-pos", li);
      field.hidden = it.removed;
      field.value = String(pos);
      $(".ps-pos-off", li).hidden = !it.removed;
      $('[data-act="left"]', li).disabled = i === 0;
      $('[data-act="right"]', li).disabled = i === items.length - 1;
      const rm = $('[data-act="remove"]', li);
      rm.setAttribute("aria-label", `${it.removed ? "Restore" : "Remove"} page ${it.page}`);
      rm.title = it.removed ? "Restore" : "Remove";
      rm.replaceChildren(icon(it.removed ? "undo-2" : "x"));
      frag.append(li);
    });
    grid.replaceChildren(frag);
    icons();
  }

  /** Put a page at a position typed by hand, counted among the pages that are kept. */
  function moveTo(n, field) {
    const from = items.findIndex((it) => it.page === n);
    const last = kept().length;
    const want = Math.round(Number(field.value));
    const now = kept().indexOf(items[from]) + 1;
    if (!field.value.trim() || !(want >= 1)) {
      field.value = String(now);
      shake(field);
      return notify(`Type a position from 1 to ${last}.`, "error");
    }
    const to = Math.min(want, last);
    if (to === now) return void (field.value = String(now));
    const [it] = items.splice(from, 1);
    const before = kept()[to - 1]; // the page that now holds that position
    items.splice(before ? items.indexOf(before) : items.length, 0, it);
    refresh({ page: n, act: "position" });
    flash($(".ps-thumb-foot", tiles.get(n)));
  }

  function move(i, to, act) {
    if (to < 0 || to >= items.length) return;
    const page = items[i].page;
    moveItem(items, i, to);
    refresh({ page, act });
  }

  /** Pressing a field that already has the focus would put the caret inside the old number; select it all instead. */
  function keepSelected(e) {
    if (document.activeElement !== e.target) return;
    e.preventDefault();
    e.target.select();
  }

  function makeTile(n) {
    const host = h("span", { class: "ps-thumb-page", dataset: { page: String(n) } });
    const btn = (act, ic, label, fn) =>
      h("button", { type: "button", class: "ps-icon-btn", "data-act": act, "aria-label": `${label} page ${n}`, title: label, onclick: fn }, icon(ic));
    const idxOf = () => items.findIndex((it) => it.page === n);
    const li = h(
      "li",
      { class: "ps-thumb", draggable: "true" },
      host,
      h(
        "div",
        { class: "ps-thumb-foot" },
        h("span", { class: "name", text: `Page ${n}` }),
        h("input", { type: "number", class: "ps-pos", min: "1", max: String(total), inputmode: "numeric", "data-act": "position", "aria-label": `Position of page ${n}`, title: "Type a new position", onfocus: (e) => e.target.select(), onclick: (e) => e.target.select(), onmousedown: keepSelected, onchange: (e) => moveTo(n, e.target) }),
        h("span", { class: "ps-pos-off", text: "Removed" }),
      ),
      h(
        "div",
        { class: "ps-thumb-tools" },
        btn("left", "arrow-left", "Move earlier", () => move(idxOf(), idxOf() - 1, "left")),
        btn("remove", "x", "Remove", () => {
          const it = items[idxOf()];
          it.removed = !it.removed;
          refresh({ page: n, act: "remove" });
        }),
        btn("right", "arrow-right", "Move later", () => move(idxOf(), idxOf() + 1, "right")),
      ),
    );
    li.addEventListener("dragstart", (e) => {
      if (items[idxOf()]?.removed) return e.preventDefault();
      li.classList.add("dragging");
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", String(n));
    });
    li.addEventListener("dragend", () => {
      li.classList.remove("dragging");
      $$(".drop-target", grid).forEach((x) => x.classList.remove("drop-target"));
    });
    li.addEventListener("dragover", (e) => {
      if (![...e.dataTransfer.types].includes("text/plain")) return;
      e.preventDefault();
      e.stopPropagation();
      li.classList.add("drop-target");
    });
    li.addEventListener("dragleave", () => li.classList.remove("drop-target"));
    li.addEventListener("drop", (e) => {
      const from = parseInt(e.dataTransfer.getData("text/plain"), 10);
      if (!from) return;
      e.preventDefault();
      e.stopPropagation();
      li.classList.remove("drop-target");
      const a = items.findIndex((it) => it.page === from);
      const b = idxOf();
      if (a >= 0 && a !== b) {
        moveItem(items, a, b);
        refresh();
      }
    });
    return { li, host };
  }

  const loader = singleFileLoader({
    prefix: "reod",
    label: "Choose a PDF to reorder",
    metaId: "reod-pages",
    modeId: "reorder",
    async onLoaded(f, i, alive) {
      thumbs.clear();
      tiles.clear();
      grid.replaceChildren();
      total = i.pages;
      items = Array.from({ length: total }, (_, k) => ({ page: k + 1, removed: false }));
      wrap.hidden = false;
      const pdf = await openPdfJs(f);
      if (!alive()) {
        pdf.destroy();
        return;
      }
      const hosts = [];
      for (let n = 1; n <= total; n++) {
        const t = makeTile(n);
        tiles.set(n, t.li);
        hosts.push(t.host);
      }
      refresh();
      thumbs.set(lazyThumbs(pdf, hosts));
    },
    onCleared: () => {
      wrap.hidden = true;
      thumbs.clear();
    },
  });

  byId("reod-reverse").addEventListener("click", () => {
    items.reverse();
    refresh();
  });
  byId("reod-reset").addEventListener("click", () => {
    items = Array.from({ length: total }, (_, k) => ({ page: k + 1, removed: false }));
    refresh();
  });

  runBtn.addEventListener("click", () => {
    const f = loader.file;
    const order = kept().map((it) => it.page - 1);
    if (!f || !order.length) return;
    job.run(async ({ set, check }) => {
      const L = await libs.pdflib();
      set(10, "Reading the PDF…");
      const src = await loadPdfLib(f, { lib: L });
      check();
      const doc = await L.PDFDocument.create();
      set(50, "Copying pages…");
      (await doc.copyPages(src, order)).forEach((p) => doc.addPage(p));
      set(90, "Saving…");
      const blob = pdfBlob(await doc.save());
      check();
      const name = `${baseName(f.name)}-reordered.pdf`;
      const removed = total - order.length;
      byId("reod-result-title").textContent = removed ? `Saved ${plural(order.length, "page")} (${removed} removed)` : "Reorder complete";
      byId("reod-dl").onclick = () => download(blob, name);
      offerNext(byId("reod-next"), blob, name, ["pagenumbers", "compress", "rotate", "protect"]);
      showResult(result);
    });
  });
}

// ======================================================================
// Rotate
// ======================================================================
export function initRotate() {
  const runBtn = byId("rot-run-btn");
  const result = byId("rot-result");
  const wrap = byId("rot-page-select");
  const grid = byId("rot-thumbs");
  const degSel = byId("rot-deg");
  const scopeSel = byId("rot-scope");
  const hint = byId("rot-hint");
  const thumbs = disposable();
  let info = null;
  let selected = new Set();
  let inputs = [];
  let hosts = [];
  let badges = [];

  const job = new Job({ wrap: byId("rot-prog"), runBtn, canRun: canRun });
  function canRun() {
    return !!loader.file && (scopeSel.value === "all" || selected.size > 0);
  }

  function preview() {
    const deg = parseInt(degSel.value, 10);
    const all = scopeSel.value === "all";
    wrap.querySelector(".ps-toolbar").hidden = all;
    hosts.forEach((host, i) => {
      const on = all || selected.has(i + 1);
      const d = on ? deg : 0;
      host.style.setProperty("--rot", `${d}deg`);
      host.style.setProperty("--rs", d === 90 || d === 270 ? "0.75" : "1");
      badges[i].hidden = !on;
      badges[i].textContent = `+${deg === 270 ? "270" : deg}°`;
      inputs[i].checked = selected.has(i + 1);
      inputs[i].parentElement.style.pointerEvents = all ? "none" : "";
      inputs[i].style.visibility = all ? "hidden" : "";
    });
    byId("rot-sel-count").textContent = `${selected.size} selected`;
    const ok = canRun();
    runBtn.disabled = !ok || job.busy;
    hint.hidden = ok || !loader.file;
    hint.textContent = ok ? "" : "Select at least one page, or switch to All pages.";
  }

  const loader = singleFileLoader({
    prefix: "rot",
    label: "Choose a PDF to rotate",
    metaId: "rot-pages",
    modeId: "rotate",
    async onLoaded(f, i, alive) {
      info = i;
      selected = new Set();
      thumbs.clear();
      grid.replaceChildren();
      wrap.hidden = false;
      const pdf = await openPdfJs(f);
      if (!alive()) {
        pdf.destroy();
        return;
      }
      inputs = [];
      hosts = [];
      badges = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        const t = selectTile(n, {
          checked: false,
          onChange: (page, on) => {
            if (on) selected.add(page);
            else selected.delete(page);
            preview();
          },
        });
        const badge = h("span", { class: "ps-thumb-badge" });
        t.host.append(badge);
        inputs.push(t.input);
        hosts.push(t.host);
        badges.push(badge);
        grid.append(t.li);
      }
      thumbs.set(lazyThumbs(pdf, hosts));
      preview();
    },
    onCleared: () => {
      wrap.hidden = true;
      thumbs.clear();
    },
  });

  [degSel, scopeSel].forEach((el) => el.addEventListener("change", preview));
  $$("[data-sel]", wrap).forEach((b) =>
    b.addEventListener("click", () => {
      if (!info) return;
      selected = selectionFor(b.dataset.sel, info.pages, selected);
      preview();
    }),
  );

  runBtn.addEventListener("click", () => {
    const f = loader.file;
    if (!f || !canRun()) return;
    const deg = parseInt(degSel.value, 10);
    const only = scopeSel.value === "selected" ? new Set(selected) : null;
    job.run(async ({ set, check }) => {
      const L = await libs.pdflib();
      set(5, "Reading the PDF…");
      // A fresh copy each time, so saving twice never turns pages twice.
      const doc = await loadPdfLib(f, { lib: L });
      const pages = doc.getPages();
      let n = 0;
      pages.forEach((page, i) => {
        if (only && !only.has(i + 1)) return;
        const cur = (((page.getRotation().angle || 0) % 360) + 360) % 360;
        page.setRotation(L.degrees((cur + deg) % 360));
        n++;
      });
      check();
      set(70, "Saving…");
      const blob = pdfBlob(await doc.save());
      check();
      const name = `${baseName(f.name)}-rotated.pdf`;
      byId("rot-dl").onclick = () => download(blob, name);
      offerNext(byId("rot-next"), blob, name, ["crop", "reorder", "pagenumbers", "compress"]);
      showResult(result);
      notify(`Rotated ${plural(n, "page")}.`, "success");
    });
  });
}

// ======================================================================
// Crop
// ======================================================================
const PT_PER = { pt: 1, mm: 72 / 25.4, in: 72 };

export function initCrop() {
  const runBtn = byId("crop-run-btn");
  const detectBtn = byId("crop-detect-btn");
  const result = byId("crop-result");
  const box = byId("crop-preview");
  const unitSel = byId("crop-unit");
  const errEl = byId("crop-error");
  const sides = ["top", "bottom", "left", "right"];
  const inputs = Object.fromEntries(sides.map((s) => [s, byId(`crop-${s}`)]));
  let info = null;
  let prev = null; // { overlay, wPt, hPt, k }
  let lastUnit = unitSel.value;

  const job = new Job({ wrap: byId("crop-prog"), runBtn, canRun: () => !!loader.file });

  const readPt = () =>
    Object.fromEntries(sides.map((s) => [s, Math.max(0, parseFloat(inputs[s].value) || 0) * PT_PER[unitSel.value]]));
  const writePt = (m) => {
    const f = PT_PER[unitSel.value];
    const digits = unitSel.value === "pt" ? 0 : unitSel.value === "mm" ? 1 : 2;
    sides.forEach((s) => {
      inputs[s].value = (m[s] / f).toFixed(digits).replace(/\.?0+$/, "") || "0";
    });
  };

  function drawOverlay() {
    if (!prev) return;
    const { overlay, wPt, hPt, k } = prev;
    const g = overlay.getContext("2d");
    g.clearRect(0, 0, overlay.width, overlay.height);
    const m = readPt();
    const x0 = m.left * k;
    const y0 = m.top * k;
    const x1 = overlay.width - m.right * k;
    const y1 = overlay.height - m.bottom * k;
    const bad = x1 - x0 < 20 || y1 - y0 < 20;
    errEl.hidden = !bad;
    errEl.textContent = bad ? "The margins leave no page. Reduce them." : "";
    g.fillStyle = "rgba(0, 0, 0, 0.5)"; // shade over the white page image
    g.fillRect(0, 0, overlay.width, Math.max(0, y0));
    g.fillRect(0, Math.min(overlay.height, y1), overlay.width, overlay.height);
    g.fillRect(0, Math.max(0, y0), Math.max(0, x0), Math.max(0, y1 - y0));
    g.fillRect(Math.min(overlay.width, x1), Math.max(0, y0), overlay.width, Math.max(0, y1 - y0));
    if (!bad) {
      g.lineWidth = 2;
      g.setLineDash([8, 6]);
      g.strokeStyle = "rgba(255, 255, 255, 0.9)";
      g.strokeRect(x0, y0, x1 - x0, y1 - y0);
      g.lineDashOffset = 7;
      g.strokeStyle = "rgba(0, 0, 0, 0.9)";
      g.strokeRect(x0, y0, x1 - x0, y1 - y0);
    }
  }

  const loader = singleFileLoader({
    prefix: "crop",
    label: "Choose a PDF to crop",
    metaId: "crop-dims",
    modeId: "crop",
    async onLoaded(f, i, alive) {
      info = i;
      byId("crop-dims").textContent = `${plural(i.pages, "page")}, page 1 is ${(i.width / PT_PER.mm).toFixed(0)} × ${(i.height / PT_PER.mm).toFixed(0)} mm`;
      runBtn.disabled = false;
      detectBtn.disabled = false;
      writePt({ top: 0, bottom: 0, left: 0, right: 0 });
      try {
        const p = await mountPagePreview(box, f, undefined, alive);
        if (!alive()) return;
        prev = p;
        drawOverlay();
      } catch (_) {
        prev = null;
      }
    },
    onCleared: () => {
      prev = null;
      detectBtn.disabled = true;
      previewEmpty(box);
    },
  });

  sides.forEach((s) => inputs[s].addEventListener("input", drawOverlay));
  unitSel.addEventListener("change", () => {
    // convert what is shown into the new unit
    const old = lastUnit;
    const m = Object.fromEntries(sides.map((s) => [s, Math.max(0, parseFloat(inputs[s].value) || 0) * PT_PER[old]]));
    lastUnit = unitSel.value;
    writePt(m);
    drawOverlay();
  });
  byId("crop-reset-btn").addEventListener("click", () => {
    writePt({ top: 0, bottom: 0, left: 0, right: 0 });
    drawOverlay();
  });

  detectBtn.addEventListener("click", async () => {
    const f = loader.file;
    if (!f || job.busy) return;
    detectBtn.disabled = true;
    job.run(async ({ set, check }) => {
      const pdf = await openPdfJs(f);
      try {
        const n = pdf.numPages;
        const picks = n <= 30 ? Array.from({ length: n }, (_, i) => i + 1) : Array.from({ length: 30 }, (_, i) => 1 + Math.round((i * (n - 1)) / 29));
        let best = null;
        for (let i = 0; i < picks.length; i++) {
          check();
          set((100 * i) / picks.length, `Looking at page ${picks[i]}`);
          const page = await pdf.getPage(picks[i]);
          const canvas = await renderPageCanvas(page, 420);
          const g = canvas.getContext("2d", { willReadFrequently: true });
          const { data, width, height } = g.getImageData(0, 0, canvas.width, canvas.height);
          let minX = width;
          let maxX = -1;
          let minY = height;
          let maxY = -1;
          for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
              const o = (y * width + x) * 4;
              if (data[o] < 245 || data[o + 1] < 245 || data[o + 2] < 245) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
              }
            }
          }
          const vp1 = page.getViewport({ scale: 1 });
          const k = width / vp1.width;
          page.cleanup();
          if (maxX < 0) continue; // blank page
          const m = { left: minX / k, top: minY / k, right: (width - 1 - maxX) / k, bottom: (height - 1 - maxY) / k };
          best = best ? Object.fromEntries(sides.map((s) => [s, Math.min(best[s], m[s])])) : m;
          await tick();
        }
        if (!best) {
          notify("No printed content was found, so there is nothing to detect.", "info");
          return;
        }
        const pad = 6;
        writePt(Object.fromEntries(sides.map((s) => [s, Math.max(0, Math.floor(best[s] - pad))])));
        drawOverlay();
        notify("Margins detected. Check the preview, then crop.", "success");
      } finally {
        pdf.destroy();
      }
    }).finally(() => {
      detectBtn.disabled = !loader.file;
    });
  });

  runBtn.addEventListener("click", () => {
    const f = loader.file;
    if (!f) return;
    const m = readPt();
    job.run(async ({ set, check }) => {
      const L = await libs.pdflib();
      set(5, "Reading the PDF…");
      const doc = await loadPdfLib(f, { lib: L });
      const pages = doc.getPages();
      for (let i = 0; i < pages.length; i++) {
        check();
        set(5 + (85 * i) / pages.length, `Cropping page ${i + 1} of ${pages.length}`);
        const page = pages[i];
        const b = pageBox(page);
        // Margins are measured on the page as displayed. A page shown turned 90 degrees has its
        // unrotated left edge at the top, so map each displayed side back onto the unrotated box.
        const u = {
          0: { top: m.top, right: m.right, bottom: m.bottom, left: m.left },
          90: { left: m.top, top: m.right, right: m.bottom, bottom: m.left },
          180: { bottom: m.top, left: m.right, top: m.bottom, right: m.left },
          270: { right: m.top, bottom: m.right, left: m.bottom, top: m.left },
        }[b.R];
        const x = b.x + u.left;
        const y = b.y + u.bottom;
        const w = b.w - u.left - u.right;
        const hh = b.h - u.top - u.bottom;
        const vis = visibleSize(b);
        if (w < 18 || hh < 18) throw new Error(`The margins leave no page on page ${i + 1} (it is ${Math.round(vis.w)} × ${Math.round(vis.h)} pt).`);
        page.setCropBox(x, y, w, hh);
        page.setMediaBox(x, y, w, hh);
        if (i % 20 === 19) await tick();
      }
      set(92, "Saving…");
      const blob = pdfBlob(await doc.save());
      check();
      const name = `${baseName(f.name)}-cropped.pdf`;
      byId("crop-dl").onclick = () => download(blob, name);
      offerNext(byId("crop-next"), blob, name, ["rotate", "pagenumbers", "compress"]);
      showResult(result);
    });
  });
}
