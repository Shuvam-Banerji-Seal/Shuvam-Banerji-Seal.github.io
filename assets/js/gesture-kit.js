/**
 * Small touch helpers shared by the site-wide touch layer (touch.js) and the
 * figures (benzene-stage.js, molecule-figure.js, orbital.js).
 *
 *  haptic(ms)            a short vibration where the browser supports it,
 *                        skipped when motion is turned off on the site or in
 *                        the system (prefers-reduced-motion).
 *  attachPinch(el, fn)   two-finger pinch on an element; fn(ratio) gets the
 *                        change in finger distance since the last call.
 *  tiltButton(fig, fn)   adds a "Tilt to rotate" toggle to a figure on phones
 *                        and tablets that report device orientation. iOS asks
 *                        for motion permission on the first tap, never on load.
 */

const REDUCED = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
const COARSE = typeof matchMedia === "function" ? matchMedia("(pointer: coarse)") : { matches: false };

export function haptic(ms = 8) {
  try {
    if (REDUCED.matches || document.documentElement.dataset.motion === "off") return;
    if (navigator.vibrate) navigator.vibrate(ms);
  } catch (_) {
    /* vibration unsupported or blocked */
  }
}

export function attachPinch(el, onZoom) {
  const pts = new Map();
  let last = 0;
  const dist = () => {
    const [a, b] = [...pts.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  el.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "touch") return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) last = dist();
  });
  el.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2 && last > 0) {
      const d = dist();
      if (d > 0) onZoom(d / last);
      last = d;
    }
  });
  const up = (e) => {
    pts.delete(e.pointerId);
    if (pts.size < 2) last = 0;
  };
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
  el.addEventListener("lostpointercapture", up);
  return { active: () => pts.size >= 2 };
}

export function canTilt() {
  return typeof window !== "undefined" && "DeviceOrientationEvent" in window && COARSE.matches;
}

async function askTilt() {
  const D = window.DeviceOrientationEvent;
  if (D && typeof D.requestPermission === "function") {
    try {
      return (await D.requestPermission()) === "granted";
    } catch (_) {
      return false;
    }
  }
  return true;
}

/**
 * Adds a toggle button to `fig`. While on, `onTilt(dx, dy)` receives the
 * device's tilt since it was switched on, in radians (dx: left/right,
 * dy: towards/away), smoothed and clamped to about ±0.9.
 */
export function tiltButton(fig, onTilt, { label = "Tilt to rotate" } = {}) {
  if (!fig || !canTilt() || fig.querySelector(".tilt-btn")) return null;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "tilt-btn";
  btn.setAttribute("aria-pressed", "false");
  btn.innerHTML =
    '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="2.5" width="10" height="19" rx="2.2" transform="rotate(-14 12 12)"/><path d="M3 9a9 9 0 0 1 3-4.5M21 15a9 9 0 0 1-3 4.5"/></svg><span>' +
    label +
    "</span>";
  const note = document.createElement("span");
  note.className = "tilt-note";
  note.setAttribute("role", "status");
  const wrap = document.createElement("div");
  wrap.className = "tilt-wrap";
  wrap.append(btn, note);
  fig.appendChild(wrap);

  let on = false;
  let base = null;
  let sx = 0;
  let sy = 0;
  let got = false;
  const clamp = (v) => Math.max(-0.9, Math.min(0.9, v));
  function read(e) {
    if (e.beta == null || e.gamma == null) return;
    got = true;
    // Map to the screen's own axes, whichever way the phone is held.
    const ang = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
    let x = e.gamma;
    let y = e.beta;
    if (ang === 90) [x, y] = [e.beta, -e.gamma];
    else if (ang === -90 || ang === 270) [x, y] = [-e.beta, e.gamma];
    else if (ang === 180) [x, y] = [-e.gamma, -e.beta];
    if (!base) base = { x, y };
    const tx = clamp(((x - base.x) * Math.PI) / 180 * 1.4);
    const ty = clamp(((y - base.y) * Math.PI) / 180 * 1.4);
    sx += (tx - sx) * 0.25;
    sy += (ty - sy) * 0.25;
    onTilt(sx, sy);
  }
  function set(v) {
    on = v;
    btn.setAttribute("aria-pressed", String(v));
    if (v) {
      base = null;
      got = false;
      addEventListener("deviceorientation", read);
      note.textContent = "Tilt your phone to turn it. Tap again to stop.";
      setTimeout(() => {
        if (on && !got) {
          note.textContent = "This device isn’t sending tilt data, so drag to turn it instead.";
          set(false);
          note.textContent = "This device isn’t sending tilt data, so drag to turn it instead.";
        }
      }, 1500);
    } else {
      removeEventListener("deviceorientation", read);
      note.textContent = "";
      sx = sy = 0;
      onTilt(0, 0);
    }
  }
  btn.addEventListener("click", async () => {
    haptic(10);
    if (on) return set(false);
    if (!(await askTilt())) {
      note.textContent = "Motion access was turned down, so drag to turn it instead.";
      return;
    }
    set(true);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && on) set(false);
  });
  return { off: () => on && set(false) };
}
