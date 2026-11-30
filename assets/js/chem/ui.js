/**
 * ui.js: small helpers shared by the chemistry tool pages.
 */

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

export function debounce(fn, ms = 250) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

/** localStorage that never throws (private mode, corrupt JSON). */
export function readStore(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function writeStore(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable: history simply is not kept */
  }
}

/** Current URL query as an object. */
export function readParams() {
  return Object.fromEntries(new URLSearchParams(location.search));
}

/** Replace the query string without adding history entries. Empty values are dropped. */
export function writeParams(obj) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(obj)) if (v !== "" && v != null) q.set(k, v);
  const s = q.toString();
  history.replaceState(null, "", location.pathname + (s ? "?" + s : "") + location.hash);
}

let toastEl;
let toastTimer;
/** Short confirmation message, announced to screen readers. */
export function toast(message, kind = "ok") {
  if (!toastEl) {
    toastEl = document.createElement("div");
    toastEl.className = "ct-toast";
    toastEl.setAttribute("role", "status");
    toastEl.setAttribute("aria-live", "polite");
    document.body.appendChild(toastEl);
  }
  toastEl.textContent = message;
  toastEl.dataset.kind = kind;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2400);
}

/** Copy text to the clipboard, with a fallback for non-secure contexts. */
export async function copyText(text, okMessage = "Copied") {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
    if (!ok) {
      toast("Copy failed. Select the text and copy it by hand.", "error");
      return false;
    }
  }
  toast(okMessage);
  return true;
}

/** Download a text file. */
export function download(filename, text, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type: type + ";charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Number with sensible significant figures, plain text. */
export function fmt(x, digits = 4) {
  if (x == null || Number.isNaN(x)) return "n/a";
  if (x === 0) return "0";
  const a = Math.abs(x);
  if (a >= 1e5 || a < 1e-3) return sci(x, digits - 1).text;
  return String(+x.toPrecision(digits));
}

/** Scientific notation: { html, text } such as 1.23 x 10^-4. */
export function sci(x, decimals = 2) {
  if (x === 0 || x == null || Number.isNaN(x)) return { html: "0", text: "0" };
  let exp = Math.floor(Math.log10(Math.abs(x)));
  let m = x / Math.pow(10, exp);
  if (+Math.abs(m).toFixed(decimals) >= 10) {
    m /= 10;
    exp += 1;
  }
  const mant = m.toFixed(decimals);
  const minus = "−";
  const e = String(exp).replace("-", minus);
  const sup = String(exp)
    .split("")
    .map((c) => (c === "-" ? "⁻" : "⁰¹²³⁴⁵⁶⁷⁸⁹"[+c]))
    .join("");
  // The nowrap span keeps "1.31×10⁻³" on one line, so a narrow tile breaks before the unit instead.
  return { html: `<span class="ct-nw">${mant}×10<sup>${e}</sup></span>`, text: `${mant}×10${sup}` };
}

export function refreshIcons() {
  if (typeof window !== "undefined" && window.lucide && window.lucide.createIcons) window.lucide.createIcons();
}
