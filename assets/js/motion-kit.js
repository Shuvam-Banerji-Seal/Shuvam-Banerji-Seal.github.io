/**
 * motion-kit.js: helpers for motion that shows what just changed.
 *
 * Every helper leaves the page in its final state straight away (or runs your
 * update straight away) and only animates the way there, so text can be read,
 * copied and tested at any moment. With motion Off, or on a device set to
 * reduce motion, each one does the update and nothing else.
 *
 *   enter(els)              new things arrive, one after another
 *   roll(el, text)          a value changes: only the changed characters turn
 *   flip(items, update)     a list is sorted or filtered: items travel
 *   swap(update)            a whole view changes: cross-fade
 *   tween(from, to, fn)     drive a canvas, an SVG attribute or a CSS variable
 *   draw(path)              a curve is plotted
 *   flash(el) / shake(el)   "this one changed" / "this input is wrong"
 *   burst(el)               a success, in atoms (Vivid only)
 */

const reduce = matchMedia("(prefers-reduced-motion: reduce)");
const root = document.documentElement;

/** "vivid" | "calm" | "off", from the speaker menu (sound-motion.js). */
export function level() {
  if (reduce.matches) return "off";
  if (root.dataset.motion) return root.dataset.motion;
  try {
    const v = localStorage.getItem("sbs.motion");
    return v === "calm" || v === "off" ? v : "vivid";
  } catch {
    return "vivid";
  }
}
export const moving = () => level() !== "off" && !document.hidden;

export const EASE = "cubic-bezier(0.2, 0.7, 0.2, 1)";
// A lightly damped spring, sampled for CSS linear(). Falls back to EASE.
const SPRING_PTS = Array.from({ length: 33 }, (_, i) => {
  const t = i / 32;
  return i === 32 ? 1 : +(1 - Math.exp(-6.2 * t) * Math.cos(9 * t)).toFixed(4);
});
const SPRING_CSS = `linear(${SPRING_PTS.join(",")})`;
const hasLinear = globalThis.CSS?.supports?.("transition-timing-function", SPRING_CSS);
export const spring = () => (hasLinear && level() === "vivid" ? SPRING_CSS : EASE);

const list = (x) => (!x ? [] : x instanceof Element ? [x] : [...x]);
const shown = (el) => el.isConnected && el.getClientRects().length > 0;
const near = (r) => r.bottom > -200 && r.top < innerHeight + 200;
const settled = (anims) => Promise.allSettled(anims.map((a) => a.finished));
// Moves started by this file, so the next one can take over from mid-flight.
const ID = "mk";
const halt = (el) => el.getAnimations().forEach((a) => a.id === ID && a.cancel());

/** New elements arrive. They are laid out and readable at once. */
export function enter(els, { y = 14, x = 0, scale = 1, stagger = 32, max = 14, duration = 420, delay = 0 } = {}) {
  if (!moving()) return Promise.resolve();
  const k = level() === "calm" ? 0.5 : 1;
  const anims = [];
  list(els).filter(shown).forEach((el, i) => {
    if (!near(el.getBoundingClientRect())) return;
    anims.push(
      el.animate(
        [
          { opacity: 0, transform: `translate(${x * k}px, ${y * k}px) scale(${1 - (1 - scale) * k})` },
          { opacity: 1, transform: "none" },
        ],
        { id: ID, duration, delay: delay + Math.min(i, max) * stagger, easing: EASE, fill: "backwards" },
      ),
    );
  });
  return settled(anims);
}

const rolling = new WeakMap();
/**
 * Set an element's text; the characters that differ turn over. The element
 * must hold plain text. textContent is the final text from the first frame,
 * and the element goes back to a single text node when it is done.
 */
export function roll(el, text, { duration = 380 } = {}) {
  if (!el) return Promise.resolve();
  const next = String(text);
  const prev = el.textContent;
  rolling.get(el)?.();
  if (prev === next || !moving() || !shown(el) || next.length > 40) {
    el.textContent = next;
    return Promise.resolve();
  }
  const frag = document.createDocumentFragment();
  const turned = [];
  const shift = prev.length - next.length; // compare from the right, as numbers grow leftwards
  [...next].forEach((c, i) => {
    if (c === prev[i + shift] || /\s/.test(c)) return frag.append(c);
    const s = document.createElement("span");
    s.style.display = "inline-block";
    s.textContent = c;
    turned.push(s);
    frag.append(s);
  });
  el.replaceChildren(frag);
  const down = parseFloat(next.replace(/[^\d.eE+-]/g, "")) < parseFloat(prev.replace(/[^\d.eE+-]/g, ""));
  const anims = turned.map((s, i) =>
    s.animate(
      [
        { opacity: 0, transform: `translateY(${down ? -0.55 : 0.55}em)` },
        { opacity: 1, transform: "none" },
      ],
      { duration, delay: Math.min(i, 12) * 18, easing: EASE, fill: "backwards" },
    ),
  );
  let live = true;
  const finish = () => {
    if (!live) return;
    live = false;
    rolling.delete(el);
    // Leave it alone if something else has written to the element since.
    if (el.textContent === next) el.textContent = next;
  };
  rolling.set(el, finish);
  return settled(anims).then(finish);
}

/**
 * Sort, filter or move items: run `update`, then let every item travel from
 * where it was. Items that were not showing before arrive with enter().
 * `items` is a list, or a function if the update replaces the nodes, in which
 * case give `key` so old and new can be matched.
 */
export function flip(items, update, { key = (el) => el, duration = 460, limit = 160 } = {}) {
  const get = typeof items === "function" ? items : () => items;
  if (!moving()) {
    update();
    return Promise.resolve();
  }
  const before = new Map();
  const olds = list(get()).slice(0, limit);
  for (const el of olds) if (shown(el)) before.set(key(el), el.getBoundingClientRect());
  olds.forEach(halt);
  update();
  const anims = [];
  const fresh = [];
  for (const el of list(get()).slice(0, limit)) {
    if (!shown(el)) continue;
    const a = before.get(key(el));
    const b = el.getBoundingClientRect();
    if (!a) {
      fresh.push(el);
      continue;
    }
    const dx = a.left - b.left;
    const dy = a.top - b.top;
    if ((Math.abs(dx) < 1 && Math.abs(dy) < 1) || (!near(a) && !near(b))) continue;
    anims.push(el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { id: ID, duration, easing: spring() }));
  }
  return Promise.all([settled(anims), enter(fresh, { y: 8, stagger: 14 })]);
}

/**
 * Change a whole view with a cross-fade (View Transitions where the browser
 * has them). `update` may be async. Resolves when the update has run.
 */
export async function swap(update) {
  if (!moving() || !document.startViewTransition || root.dataset.vt) return void (await update());
  root.dataset.vt = "swap"; // element.css: no page-change animation for these
  const vt = document.startViewTransition(update);
  vt.ready.catch(() => {}); // a skipped transition still runs the update
  vt.finished.catch(() => {}).finally(() => delete root.dataset.vt);
  await vt.updateCallbackDone;
}

/** Call fn(value) from `from` to `to`. Returns a function that stops it. */
export function tween(from, to, fn, { duration = 500, done } = {}) {
  if (!moving() || from === to || !Number.isFinite(from)) {
    fn(to);
    done?.();
    return () => {};
  }
  let raf = 0;
  let t0;
  const step = (t) => {
    t0 ??= t;
    const p = Math.min(1, (t - t0) / duration);
    fn(p === 1 ? to : from + (to - from) * (1 - (1 - p) ** 3));
    if (p < 1) raf = requestAnimationFrame(step);
    else done?.();
  };
  raf = requestAnimationFrame(step);
  return () => cancelAnimationFrame(raf);
}

/** Trace an SVG path or polyline from start to end. */
export function draw(paths, { duration = 900, stagger = 120 } = {}) {
  if (!moving()) return Promise.resolve();
  const anims = [];
  list(paths).forEach((p, i) => {
    const len = p.getTotalLength?.();
    if (!len || getComputedStyle(p).strokeDasharray !== "none") return;
    anims.push(
      p.animate(
        [
          { strokeDasharray: `${len} ${len}`, strokeDashoffset: len },
          { strokeDasharray: `${len} ${len}`, strokeDashoffset: 0 },
        ],
        { duration, delay: i * stagger, easing: "cubic-bezier(0.4, 0, 0.2, 1)", fill: "backwards" },
      ),
    );
  });
  return settled(anims);
}

/** Mark the thing that changed with a short wash of the accent colour. */
export function flash(els, { colour = "var(--nitrogen-wash)", duration = 900 } = {}) {
  if (!moving()) return;
  const c = getComputedStyle(root).getPropertyValue(colour.replace(/^var\((.+)\)$/, "$1")).trim() || colour;
  for (const el of list(els)) el.animate([{ backgroundColor: c }, { backgroundColor: getComputedStyle(el).backgroundColor }], { duration, easing: "ease-out" });
}

/** A wrong or empty input. Always pair it with a written message. */
export function shake(el) {
  if (!el || !moving()) return;
  const d = level() === "calm" ? 3 : 6;
  el.animate({ transform: [0, -d, d, -d * 0.6, d * 0.4, 0].map((x) => `translateX(${x}px)`) }, { duration: 340, easing: "ease-out" });
}

/** Atoms fly out of an element: for a finished job or a right answer. */
export function burst(el, { count = 18 } = {}) {
  if (!el || level() !== "vivid" || !moving() || !shown(el)) return;
  const r = el.getBoundingClientRect();
  const css = getComputedStyle(root);
  const cols = ["--nitrogen", "--oxygen", "--sulfur", "--graphite"].map((n) => css.getPropertyValue(n).trim());
  const box = document.createElement("div");
  box.setAttribute("aria-hidden", "true");
  box.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:9998;overflow:hidden";
  document.body.append(box);
  const anims = Array.from({ length: count }, (_, i) => {
    const a = document.createElement("i");
    const d = 5 + (i % 4) * 2;
    a.style.cssText = `position:absolute;left:${r.left + r.width / 2 - d / 2}px;top:${r.top + r.height / 2 - d / 2}px;width:${d}px;height:${d}px;border-radius:50%;background:${cols[i % cols.length]}`;
    box.append(a);
    const ang = (i / count) * Math.PI * 2 + Math.random() * 0.5;
    const v = 60 + Math.random() * 90;
    const x = Math.cos(ang) * v * 1.3;
    const y = Math.sin(ang) * v;
    return a.animate(
      [
        { transform: "none", opacity: 1 },
        { transform: `translate(${x}px, ${y}px)`, opacity: 1, offset: 0.6, easing: "ease-in" },
        { transform: `translate(${x * 1.15}px, ${y + 46}px) scale(0.4)`, opacity: 0 },
      ],
      { duration: 700 + Math.random() * 350, easing: "cubic-bezier(0.1, 0.8, 0.3, 1)" },
    );
  });
  settled(anims).then(() => box.remove());
}
