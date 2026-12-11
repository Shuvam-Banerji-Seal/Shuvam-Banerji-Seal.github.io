/**
 * Site-wide touch layer, loaded by navbar.js on every page.
 *
 * On touch screens it:
 *  - gives small links and buttons a 44 px tall tap area without moving
 *    anything on the page (an invisible ::after hit box), and keeps form
 *    fields at 16 px so iOS doesn't zoom in when one is focused;
 *  - shows heading anchors that are otherwise hover-only;
 *  - adds swipe gestures: left and right between neighbouring pages that
 *    have rel="prev"/"next" links (articles, API categories), left and right
 *    inside a lightbox with [data-swipe] buttons, and right or down to close
 *    the menu sheet. A short vibration confirms a swipe where supported.
 * On every screen it stops wide equations and long links from pushing the
 * page sideways.
 */
import { haptic } from "./gesture-kit.js";

const CSS = `
.katex-display{overflow-x:auto;overflow-y:hidden;max-width:100%;padding:2px 0}
.prose a,.art a{overflow-wrap:anywhere}
@media (pointer:coarse){
  input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file]):not([type=button]):not([type=submit]),select,textarea{font-size:max(16px,1em)}
  input[type=checkbox],input[type=radio]{min-width:20px;min-height:20px}
  input[type=range]{min-height:28px}
  .sbs-tt-r{position:relative}
  .sbs-tt::after{content:"";position:absolute;left:-4px;right:-4px;top:50%;height:44px;min-height:100%;transform:translateY(-50%)}
  .prose .h-anchor{opacity:.5}
  .h-more a{display:inline-block;padding-block:9px}
  .tilt-wrap{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin-top:10px}
  .tilt-btn{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 16px;border:1px solid var(--rule-strong,#8a958f);border-radius:22px;background:var(--surface,#fff);color:var(--ink,#111);font:500 15px/1 var(--font-body,system-ui,sans-serif);cursor:pointer;-webkit-tap-highlight-color:transparent}
  .tilt-btn[aria-pressed=true]{background:var(--nitrogen,#00776f);border-color:var(--nitrogen,#00776f);color:var(--paper,#fff)}
  .molecule .tilt-wrap{padding:0 clamp(16px,4vw,28px) 14px}
  .tilt-note{font-size:13px;color:var(--graphite,#555)}
}
.sbs-swipe{position:fixed;top:50%;z-index:9000;display:flex;align-items:center;gap:6px;max-width:min(70vw,320px);padding:10px 14px;border-radius:22px;
  background:var(--ink,#111);color:var(--paper,#fff);font:600 14px/1.2 var(--font-body,system-ui,sans-serif);box-shadow:0 6px 24px rgba(0,0,0,.25);
  pointer-events:none;opacity:0;transform:translateY(-50%);transition:opacity .12s}
.sbs-swipe span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sbs-swipe.l{left:10px}.sbs-swipe.r{right:10px}
.sbs-swipe.go{background:var(--nitrogen,#00776f)}
@media (prefers-reduced-motion:reduce){.sbs-swipe{transition:none}}
`;

const COARSE = matchMedia("(pointer: coarse)");
const TAPPABLE = "a[href],button,summary,[role=button],[role=tab],[role=menuitem],[role=menuitemradio]";

// ---------- bigger tap areas ----------
function inProse(el) {
  if (el.tagName !== "A") return false;
  const cs = getComputedStyle(el);
  if (cs.display !== "inline") return false;
  // A link that is a heading (a card or list title) is a target, not running text.
  if (el.closest("h1,h2,h3,h4,h5,h6")) return false;
  const p = el.closest("p,li,td,dd,figcaption,blockquote");
  return !!p && p.textContent.trim().length > el.textContent.trim().length + 12;
}
function grow(root) {
  if (!COARSE.matches) return;
  for (const el of root.querySelectorAll(TAPPABLE)) {
    if (el.dataset.sbsTt) continue;
    const r = el.getBoundingClientRect();
    // not laid out yet (hidden tab, collapsed section): look again later
    if (!r.width) continue;
    el.dataset.sbsTt = "1";
    if (r.height >= 40 || el.closest("#site-nav,#sn-sheet,svg,.katex")) continue;
    if (inProse(el)) continue;
    const cs = getComputedStyle(el);
    if (cs.overflow !== "visible" && cs.overflow !== "") continue;
    if (getComputedStyle(el, "::after").content !== "none") continue;
    el.classList.add("sbs-tt");
    if (cs.position === "static") el.classList.add("sbs-tt-r");
  }
}

// ---------- swipe ----------
const NO_SWIPE =
  "input,textarea,select,[contenteditable],canvas,video,audio,iframe,pre,code,table,.katex-display,[data-no-swipe],[role=slider],[role=tablist],[draggable=true]";
function scrollsSideways(el) {
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    if (n.scrollWidth > n.clientWidth + 2) {
      const ox = getComputedStyle(n).overflowX;
      if (ox === "auto" || ox === "scroll") return true;
    }
  }
  return false;
}
function pageLink(rel) {
  const a = document.querySelector(`main a[rel~="${rel}"][href], body a[rel~="${rel}"][href]`);
  return a && !a.closest("#site-nav,#sn-sheet") ? a : null;
}
function label(a, fallback) {
  const t = (a.getAttribute("aria-label") || a.textContent || "").replace(/\s+/g, " ").replace(/[←→]/g, "").trim();
  return t ? t.slice(0, 60) : fallback;
}

function initSwipe() {
  const pill = document.createElement("div");
  pill.className = "sbs-swipe";
  pill.setAttribute("aria-hidden", "true");
  pill.innerHTML = "<b></b><span></span>";
  document.body.appendChild(pill);

  let s = null;
  const reset = () => {
    s = null;
    pill.style.opacity = "0";
    pill.classList.remove("go");
  };

  addEventListener(
    "touchstart",
    (e) => {
      s = null;
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      // leave the screen edges to the browser's own back/forward gestures
      if (t.clientX < 24 || t.clientX > innerWidth - 24) return;
      const sheet = document.getElementById("sn-sheet");
      if (sheet && sheet.classList.contains("is-open")) {
        if (sheet.contains(target)) s = { x: t.clientX, y: t.clientY, t: performance.now(), kind: "sheet", sheet };
        return;
      }
      if (target.closest(NO_SWIPE) || scrollsSideways(target)) return;
      if (String(getSelection && getSelection()).length) return;
      const dlg = target.closest("dialog[open]");
      if (dlg) {
        const prev = dlg.querySelector('[data-swipe="prev"]');
        const next = dlg.querySelector('[data-swipe="next"]');
        if (prev || next) s = { x: t.clientX, y: t.clientY, t: performance.now(), kind: "dialog", prev, next };
        return;
      }
      if (document.querySelector("dialog[open]")) return;
      const prev = pageLink("prev");
      const next = pageLink("next");
      if (prev || next) s = { x: t.clientX, y: t.clientY, t: performance.now(), kind: "page", prev, next };
    },
    { passive: true },
  );

  addEventListener(
    "touchmove",
    (e) => {
      if (!s || e.touches.length !== 1) return reset();
      const t = e.touches[0];
      const dx = t.clientX - s.x;
      const dy = t.clientY - s.y;
      s.dx = dx;
      s.dy = dy;
      if (s.kind === "sheet") return;
      if (Math.abs(dy) > 50 && Math.abs(dy) > Math.abs(dx)) return reset();
      if (s.kind !== "page" || Math.abs(dx) < 30 || Math.abs(dx) < Math.abs(dy) * 2) return;
      const a = dx > 0 ? s.prev : s.next;
      if (!a) return;
      pill.className = "sbs-swipe " + (dx > 0 ? "l" : "r") + (Math.abs(dx) > 90 ? " go" : "");
      pill.firstChild.textContent = dx > 0 ? "←" : "";
      pill.lastChild.textContent = label(a, dx > 0 ? "Previous page" : "Next page") + (dx > 0 ? "" : " →");
      pill.style.opacity = String(Math.min(1, (Math.abs(dx) - 30) / 60));
    },
    { passive: true },
  );

  addEventListener(
    "touchend",
    () => {
      if (!s || s.dx == null) return reset();
      const { dx, dy } = s;
      const ms = performance.now() - s.t;
      const horiz = Math.abs(dx) > Math.abs(dy) * 2 && Math.abs(dy) < 70;
      const far = Math.abs(dx) > 90 || (Math.abs(dx) > 50 && ms < 260);
      if (s.kind === "sheet") {
        if ((dx > 80 && horiz) || (dy > 110 && Math.abs(dy) > Math.abs(dx) * 2 && s.sheet.scrollTop <= 0)) {
          haptic(8);
          document.querySelector("#site-nav .sn-burger")?.click();
        }
        return reset();
      }
      if (horiz && far) {
        const el = dx > 0 ? s.prev : s.next;
        if (el) {
          haptic(10);
          if (s.kind === "page") {
            pill.classList.add("go");
            location.href = el.href;
          } else el.click();
        }
      }
      reset();
    },
    { passive: true },
  );
  addEventListener("touchcancel", reset, { passive: true });
  addEventListener("pageshow", reset);
}

export function boot() {
  if (document.documentElement.dataset.sbsTouch) return;
  document.documentElement.dataset.sbsTouch = "1";
  const st = document.createElement("style");
  st.id = "sbs-touch";
  st.textContent = CSS;
  document.head.appendChild(st);
  initSwipe();
  const run = () => grow(document.body);
  if (document.readyState === "complete") run();
  else addEventListener("load", run, { once: true });
  setTimeout(run, 1500);
  let q = 0;
  new MutationObserver(() => {
    if (q) return;
    q = setTimeout(() => {
      q = 0;
      run();
    }, 300);
  }).observe(document.body, { childList: true, subtree: true });
  COARSE.addEventListener?.("change", run);
}
