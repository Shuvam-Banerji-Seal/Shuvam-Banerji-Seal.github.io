// ── Air guitar core ─────────────────────────────────────────────────────
// Pure functions and small classes with no DOM or audio access, so the
// gesture maths, chord shapes, smoothing and MIDI writer can be tested in
// Node (tests/air-guitar-tests.js) and reused by air-guitar.js.

// Open strings low to high (E2 A2 D3 G3 B3 E4) as MIDI note numbers.
export const OPEN_MIDI = [40, 45, 50, 55, 59, 64];
export const STRING_NAMES = ["E2", "A2", "D3", "G3", "B3", "E4"];

export function midiToFreq(m) {
  return 440 * Math.pow(2, (m - 69) / 12);
}

// Fret per string, low to high. null = muted (struck as a dull "chk").
export const CHORD_SHAPES = {
  Em: [0, 2, 2, 0, 0, 0],
  G: [3, 2, 0, 0, 0, 3],
  C: [null, 3, 2, 0, 1, 0],
  D: [null, null, 0, 2, 3, 2],
  Am: [null, 0, 2, 2, 1, 0],
  E: [0, 2, 2, 1, 0, 0],
  Dm: [null, null, 0, 2, 3, 1],
  Em7: [0, 2, 0, 0, 0, 0],
  A: [null, 0, 2, 2, 2, 0],
  F: [1, 3, 3, 2, 1, 1],
  Bm: [null, 2, 4, 4, 3, 2],
  B7: [null, 2, 1, 2, 0, 2],
  A7: [null, 0, 2, 0, 2, 0],
  E7: [0, 2, 0, 1, 0, 0],
  D7: [null, null, 0, 2, 1, 2],
  G7: [3, 2, 0, 0, 0, 1],
  C7: [null, 3, 2, 3, 1, 0],
  Cmaj7: [null, 3, 2, 0, 0, 0],
  Fmaj7: [null, null, 3, 2, 1, 0],
  Am7: [null, 0, 2, 0, 1, 0],
  Cadd9: [null, 3, 2, 0, 3, 3],
  Asus2: [null, 0, 2, 2, 0, 0],
  Dsus4: [null, null, 0, 2, 3, 3],
  Gsus4: [3, 3, 0, 0, 1, 3],
};

// The eight chord buttons, in the order the chord pad shows them.
export const PAD_CHORDS = ["Em", "G", "C", "D", "Am", "E", "Dm", "Em7"];
// Two to five raised fingers pick one of these.
export const GESTURE_CHORDS = ["Em", "G", "C", "D"];

export const PROGRESSIONS = {
  "G D Em C": ["G", "D", "Em", "C"],
  "C G Am F": ["C", "G", "Am", "F"],
  "Am F C G": ["Am", "F", "C", "G"],
  "Am G F E": ["Am", "G", "F", "E"],
  "Em C G D": ["Em", "C", "G", "D"],
  "12-bar blues in E": [
    "E", "E", "E", "E", "A", "A", "E", "E", "B7", "A", "E", "B7",
  ],
};

const PITCH_CLASS = {
  C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, F: 5, "F#": 6,
  Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11,
};

export function chordRootPitchClass(name) {
  const m = /^([A-G])([#b]?)/.exec(name || "");
  if (!m) return 0;
  return PITCH_CLASS[m[1] + m[2]] ?? PITCH_CLASS[m[1]] ?? 0;
}

// Root, fifth and octave on strings 6-4 (or 5-3 when the root sits too
// high on the low E string). The classic rock power chord.
export function powerShape(name) {
  const pc = chordRootPitchClass(name);
  const fE = (pc - 4 + 12) % 12;
  if (fE <= 7) return [fE, fE + 2, fE + 2, null, null, null];
  const fA = (pc - 9 + 12) % 12;
  return [null, fA, fA + 2, fA + 2, null, null];
}

// MIDI note per string (null = muted) for a chord, with capo and power
// chord options applied.
export function chordNotes(name, { capo = 0, rock = false } = {}) {
  const shape = rock ? powerShape(name) : CHORD_SHAPES[name];
  if (!shape) return null;
  return shape.map((f, i) => (f === null ? null : OPEN_MIDI[i] + f + capo));
}

// What a chord diagram shows: the first fret drawn and, per string (low to
// high), the row its finger sits in. 0 = open string, null = not played.
export function chordDiagram(name, { rock = false } = {}) {
  const shape = rock ? powerShape(name) : CHORD_SHAPES[name];
  if (!shape) return null;
  const held = shape.filter((f) => f > 0);
  const base = held.length && Math.max(...held) > 5 ? Math.min(...held) : 1;
  return { base, frets: shape, rows: shape.map((f) => (f ? f - base + 1 : f)) };
}

// Strings crossed when a finger moves from y0 to y1, in the order they are hit.
export function crossedStrings(ys, y0, y1) {
  const hit = [];
  ys.forEach((y, i) => {
    if ((y0 < y && y1 >= y) || (y0 > y && y1 <= y)) hit.push(i);
  });
  return y1 < y0 ? hit.reverse() : hit;
}

// ── One Euro filter (Casiez et al. 2012) ────────────────────────────────
// Smooths jitter at rest and opens up when the hand moves fast, so
// strums are not delayed. Time is in seconds.
const alpha = (cutoff, dt) => 1 / (1 + 1 / (2 * Math.PI * cutoff) / dt);

export class OneEuro {
  constructor(minCutoff = 2.0, beta = 25, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.x = null;
    this.dx = 0;
    this.t = null;
  }
  reset() {
    this.x = null;
    this.t = null;
    this.dx = 0;
  }
  filter(value, t) {
    if (this.x === null || this.t === null) {
      this.x = value;
      this.t = t;
      this.dx = 0;
      return value;
    }
    const dt = Math.max(1e-3, t - this.t);
    const rawDx = (value - this.x) / dt;
    this.dx += alpha(this.dCutoff, dt) * (rawDx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += alpha(cutoff, dt) * (value - this.x);
    this.t = t;
    return this.x;
  }
}

// ── hand pose helpers (landmarks are MediaPipe's 21 points, 0..1) ───────
export const TIPS = [4, 8, 12, 16, 20];
export const TIP_BASES = [2, 5, 9, 13, 17];
export const PALM = [0, 5, 9, 13, 17];

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Wrist to middle-knuckle distance: normalises every pose test to the
// hand's size, so it works at any distance from the camera.
export function handScale(lm) {
  if (!lm?.[0] || !lm?.[9]) return 0.1;
  return Math.max(0.02, dist(lm[0], lm[9]));
}

// Indices 0..4 (thumb..pinky) of fingers whose tip is clearly farther from
// the wrist than its knuckle.
export function extendedFingers(lm, s = handScale(lm)) {
  const w = lm?.[0];
  if (!w) return [];
  const out = [];
  TIPS.forEach((tip, i) => {
    const t = lm[tip];
    const base = lm[TIP_BASES[i]];
    if (!t || !base) return;
    if (dist(t, w) > dist(base, w) + s * 0.12) out.push(i);
  });
  return out;
}

// Closed fist: no finger except the thumb is out and the tips are pulled in
// to the palm. (A single raised index finger is a pointing hand, not a mute.)
export function isFist(lm, s = handScale(lm), ext = extendedFingers(lm, s)) {
  if (ext.some((i) => i !== 0)) return false;
  const cx = PALM.reduce((a, i) => a + (lm[i]?.x || 0), 0) / PALM.length;
  const cy = PALM.reduce((a, i) => a + (lm[i]?.y || 0), 0) / PALM.length;
  let sum = 0;
  let n = 0;
  for (const tip of TIPS) {
    const p = lm[tip];
    if (!p) continue;
    sum += Math.hypot(p.x - cx, p.y - cy);
    n++;
  }
  return n > 0 && sum / n < s * 0.62;
}

// Thumb and index tips touching.
export function isPinch(lm, s = handScale(lm)) {
  if (!lm?.[4] || !lm?.[8]) return false;
  return dist(lm[4], lm[8]) < s * 0.32;
}

export const hasOnly = (ext, wanted) => {
  const set = new Set(ext.filter((i) => i !== 0)); // ignore the thumb
  return set.size === wanted.length && wanted.every((i) => set.has(i));
};

// Index and little finger out, middle and ring curled: "rock on".
export const isHorns = (ext) => hasOnly(ext, [1, 4]);
// Only the index finger out.
export const isPointing = (ext) => hasOnly(ext, [1]);

export function classifyPose(lm) {
  const s = handScale(lm);
  const ext = extendedFingers(lm, s);
  const fist = isFist(lm, s, ext);
  return {
    s,
    ext,
    fist,
    pinch: !fist && isPinch(lm, s),
    horns: isHorns(ext),
    pointing: isPointing(ext),
    count: ext.length,
  };
}

// 0..1 across the frame as the player sees it (the preview is mirrored).
export const visualX = (x, mirrored) => (mirrored ? 1 - x : x);

// Chord pad cell under a visual x, or -1.
export function padCell(vx, cells) {
  if (vx < 0 || vx >= 1) return -1;
  return Math.floor(vx * cells);
}

// ── timing ──────────────────────────────────────────────────────────────
// Signed offset in ms from the nearest eighth note of a beat grid that
// starts at beat0 (seconds) with the given beat period (seconds).
export function rhythmOffsetMs(tSec, beat0, period) {
  const step = period / 2;
  const k = Math.round((tSec - beat0) / step);
  return (tSec - (beat0 + k * step)) * 1000;
}

// ── Standard MIDI File (format 0) ───────────────────────────────────────
// events: [{ t: seconds, note: 0..127, vel: 0..127, dur: seconds }]
const vlq = (n) => {
  let v = Math.max(0, Math.round(n));
  const bytes = [v & 0x7f];
  while ((v >>= 7)) bytes.unshift((v & 0x7f) | 0x80);
  return bytes;
};

export function buildMidi(events, bpm = 90, program = 25) {
  const PPQ = 480;
  const toTicks = (sec) => (sec * bpm * PPQ) / 60;
  const msgs = [];
  for (const e of events) {
    const on = toTicks(e.t);
    const off = on + Math.max(30, toTicks(e.dur ?? 0.6));
    msgs.push({ tick: on, order: 1, data: [0x90, e.note & 127, Math.max(1, e.vel & 127)] });
    msgs.push({ tick: off, order: 0, data: [0x80, e.note & 127, 0] });
  }
  msgs.sort((a, b) => a.tick - b.tick || a.order - b.order);

  const track = [];
  const tempo = Math.round(60000000 / bpm);
  track.push(0, 0xff, 0x51, 0x03, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255);
  track.push(0, 0xc0, program & 127);
  let last = 0;
  for (const m of msgs) {
    const tick = Math.round(m.tick);
    track.push(...vlq(tick - last), ...m.data);
    last = tick;
  }
  track.push(0, 0xff, 0x2f, 0x00);

  const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const u16 = (n) => [(n >> 8) & 255, n & 255];
  const out = [
    0x4d, 0x54, 0x68, 0x64, ...u32(6), ...u16(0), ...u16(1), ...u16(PPQ),
    0x4d, 0x54, 0x72, 0x6b, ...u32(track.length), ...track,
  ];
  return new Uint8Array(out);
}
