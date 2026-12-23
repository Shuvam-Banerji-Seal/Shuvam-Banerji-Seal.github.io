/**
 * PDF Studio entry point: tabs with keyboard support, #hash routing
 * (the old pdf-reducer and pdf-to-jpg pages link to #compress and #tojpg),
 * saved settings, and one init per tool.
 */
import {
  $,
  $$,
  icons,
  persistSettings,
  bindOutputs,
  setActivePane,
  bindModeSwitcher,
  pageDropTarget,
  libs,
} from "./core.js";
import { enter } from "../motion-kit.js";
import { initCompress } from "./compress.js";
import { initToImages, initImagesToPdf, initOcr } from "./convert.js";
import { initMerge, initSplit, initExtract, initReorder, initRotate, initCrop } from "./organise.js";
import { initWatermark, initPageNumbers, initMetadata, initProtect } from "./edit.js";
import { initToText, initNup, initSign } from "./extras.js";

const tabs = $$(".mode-btn");
const panes = $$(".mode-pane");
const ALIASES = {
  reducer: "compress",
  "pdf-reducer": "compress",
  "to-images": "tojpg",
  jpg: "tojpg",
  "pdf-to-jpg": "tojpg",
  images: "tojpg",
  "images-to-pdf": "img2pdf",
  numbers: "pagenumbers",
  password: "protect",
  unlock: "protect",
  text: "totext",
  "pdf-to-text": "totext",
  "n-up": "nup",
  booklet: "nup",
  signature: "sign",
  stamp: "sign",
};

function activate(id, { focus = false, hash = true, title = true } = {}) {
  const btn = tabs.find((b) => b.dataset.mode === id);
  if (!btn) return false;
  const changed = btn.getAttribute("aria-selected") !== "true";
  for (const b of tabs) {
    const on = b === btn;
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
  }
  for (const p of panes) p.classList.toggle("active", p.id === "pane-" + id);
  setActivePane(id);
  if (changed) enter($("#pane-" + id), { y: 8, duration: 220 });
  if (hash) {
    try {
      history.replaceState(null, "", "#" + id);
    } catch (_) {
      /* file:// pages cannot change the hash this way */
    }
  }
  if (title) document.title = `${btn.textContent.trim()} - PDF Studio - SBS Tools`;
  btn.scrollIntoView({ block: "nearest", inline: "nearest" });
  if (focus) btn.focus();
  return true;
}

tabs.forEach((btn) => btn.addEventListener("click", () => activate(btn.dataset.mode)));
$('[role="tablist"]').addEventListener("keydown", (e) => {
  const keys = ["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"];
  if (!keys.includes(e.key)) return;
  e.preventDefault();
  const i = tabs.findIndex((b) => b === document.activeElement);
  let next = i;
  if (e.key === "Home") next = 0;
  else if (e.key === "End") next = tabs.length - 1;
  else if (e.key === "ArrowDown" || e.key === "ArrowRight") next = (i + 1) % tabs.length;
  else next = (i - 1 + tabs.length) % tabs.length;
  activate(tabs[next].dataset.mode, { focus: true });
});

bindModeSwitcher((id) => activate(id));

function fromHash() {
  const raw = decodeURIComponent(location.hash.replace(/^#/, "")).toLowerCase();
  return ALIASES[raw] || raw;
}
window.addEventListener("hashchange", () => activate(fromHash(), { hash: false }));

persistSettings();
bindOutputs();
[
  initCompress,
  initToImages,
  initImagesToPdf,
  initOcr,
  initMerge,
  initSplit,
  initExtract,
  initReorder,
  initRotate,
  initCrop,
  initWatermark,
  initPageNumbers,
  initMetadata,
  initProtect,
  initToText,
  initNup,
  initSign,
].forEach((init) => {
  try {
    init();
  } catch (e) {
    console.error("PDF Studio: a tool failed to start", init.name, e);
  }
});
pageDropTarget();
activate(fromHash() && tabs.some((b) => b.dataset.mode === fromHash()) ? fromHash() : "compress", { hash: false, title: false });
icons();
libs.warm();
