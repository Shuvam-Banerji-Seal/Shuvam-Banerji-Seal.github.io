/**
 * Pixel work for Image Studio. Pure functions on RGBA arrays, shared by the
 * worker and the main-thread fallback.
 *
 * look = { brightness, contrast, saturation, warmth, gray } in -1..1 (gray is a flag),
 *        blur in output pixels, sharpen 0..1.
 */

export const NEUTRAL = { brightness: 0, contrast: 0, saturation: 0, warmth: 0, blur: 0, sharpen: 0, gray: false };

export const isNeutral = (l) =>
  !l.gray && !l.brightness && !l.contrast && !l.saturation && !l.warmth && !l.blur && !l.sharpen;

/** One pass for the colour adjustments, through a lookup table where it can. */
function colourPass(d, l) {
  const C = l.contrast * 128;
  const f = (259 * (C + 255)) / (255 * (259 - C));
  const lift = l.brightness * 100;
  const tone = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) tone[v] = f * (v + lift - 128) + 128;
  const sat = l.gray ? 0 : 1 + l.saturation;
  const warmR = l.warmth * 28;
  const warmB = -l.warmth * 28;
  const plain = sat === 1 && !warmR;
  for (let i = 0; i < d.length; i += 4) {
    let r = tone[d[i]];
    let g = tone[d[i + 1]];
    let b = tone[d[i + 2]];
    if (!plain) {
      const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = y + (r - y) * sat + warmR;
      g = y + (g - y) * sat;
      b = y + (b - y) * sat + warmB;
    }
    d[i] = r;
    d[i + 1] = g;
    d[i + 2] = b;
  }
}

/** Horizontal then vertical running-sum box blur, radius r, on all four channels. */
function boxBlur(src, w, h, r) {
  const tmp = new Uint8ClampedArray(src.length);
  const div = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let c = 0; c < 4; c++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += src[row + Math.min(w - 1, Math.max(0, k)) * 4 + c];
      for (let x = 0; x < w; x++) {
        tmp[row + x * 4 + c] = sum / div;
        const add = Math.min(w - 1, x + r + 1);
        const sub = Math.max(0, x - r);
        sum += src[row + add * 4 + c] - src[row + sub * 4 + c];
      }
    }
  }
  for (let x = 0; x < w; x++) {
    for (let c = 0; c < 4; c++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += tmp[Math.min(h - 1, Math.max(0, k)) * w * 4 + x * 4 + c];
      for (let y = 0; y < h; y++) {
        src[y * w * 4 + x * 4 + c] = sum / div;
        const add = Math.min(h - 1, y + r + 1);
        const sub = Math.max(0, y - r);
        sum += tmp[add * w * 4 + x * 4 + c] - tmp[sub * w * 4 + x * 4 + c];
      }
    }
  }
}

/** Three box passes come close to a Gaussian of the given radius. */
function blur(d, w, h, radius) {
  const r = Math.max(1, Math.round(radius / 3));
  for (let i = 0; i < 3; i++) boxBlur(d, w, h, r);
}

/** Unsharp mask: add back the difference from a small blur. Alpha is left alone. */
function sharpen(d, w, h, amount) {
  const soft = new Uint8ClampedArray(d);
  boxBlur(soft, w, h, 1);
  const k = amount * 1.6;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = d[i] + (d[i] - soft[i]) * k;
    d[i + 1] = d[i + 1] + (d[i + 1] - soft[i + 1]) * k;
    d[i + 2] = d[i + 2] + (d[i + 2] - soft[i + 2]) * k;
  }
}

/** Apply a look in place to RGBA data of w by h. */
export function applyLook(d, w, h, l) {
  if (l.brightness || l.contrast || l.saturation || l.warmth || l.gray) colourPass(d, l);
  if (l.blur > 0) blur(d, w, h, l.blur);
  if (l.sharpen > 0) sharpen(d, w, h, l.sharpen);
  return d;
}

/**
 * The main colours of a small RGBA sample, most common first.
 * Colours are binned to 4 bits a channel; near neighbours are merged.
 */
export function palette(d, count = 6) {
  const bins = new Map();
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 128) continue;
    const key = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
    const b = bins.get(key) || { n: 0, r: 0, g: 0, b: 0 };
    b.n++;
    b.r += d[i];
    b.g += d[i + 1];
    b.b += d[i + 2];
    bins.set(key, b);
  }
  const sorted = [...bins.values()].sort((a, b) => b.n - a.n).map((b) => [b.r / b.n, b.g / b.n, b.b / b.n]);
  const out = [];
  for (const c of sorted) {
    if (out.every((o) => Math.hypot(o[0] - c[0], o[1] - c[1], o[2] - c[2]) > 40)) out.push(c);
    if (out.length === count) break;
  }
  return out.map((c) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join(""));
}
