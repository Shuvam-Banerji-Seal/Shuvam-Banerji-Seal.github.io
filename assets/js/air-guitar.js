// ── Air Guitar ──────────────────────────────────────────────────────────
// MediaPipe Hands tracks both hands through the webcam feed; crossing a
// string "plucks" it. Sound is Karplus–Strong plucked-string synthesis (Web
// Audio). Everything runs locally; only the MediaPipe model files come from
// a CDN, loaded lazily on first enable. Pure maths (poses, chord shapes,
// smoothing, MIDI) lives in air-guitar-core.js and is unit tested.
//
// Tracking
//  • runs once per camera result (not per animation frame), with
//    time-based velocities, so strum dynamics do not depend on frame rate
//  • One Euro smoothing on every landmark, hand identity kept between
//    frames (hands can swap order in MediaPipe's output)
//  • strumming hand setting: with two hands, one strums and the other
//    frets (chords, bends); "either" keeps both hands free
// Gestures
//  • strum across the strings (down and up strokes), tap to pick one string
//  • closed fist: palm mute
//  • pinch thumb and index on a string: pluck it, then raise or lower the
//    hand to bend the note up to two tones
//  • hold a fingertip on a ringing string and wiggle it: vibrato
//  • point at a chord on the chord pad along the top of the frame
//  • hold up two to five fingers: switch chord
//  • "rock on" (index and little finger): toggle rock mode (power chords
//    and overdrive)
// Sound and practice
//  • four voices, reverb, drive, capo, pick-position brightness, dead
//    "chk" on muted strings, 24 chords, chord progressions that follow the
//    metronome, strum timing feedback, WAV recording and MIDI export
//  • no camera needed: drag a finger or the mouse across the strings, press
//    the chord pad, or use the keyboard (1-8, Up and Down, R)

import {
  OneEuro,
  PAD_CHORDS,
  GESTURE_CHORDS,
  PROGRESSIONS,
  STRING_NAMES,
  TIPS,
  buildMidi,
  chordDiagram,
  chordNotes,
  classifyPose,
  crossedStrings,
  midiToFreq,
  padCell,
  rhythmOffsetMs,
  visualX,
} from "./air-guitar-core.js";
import { tween } from "./motion-kit.js";

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const noteName = (m) => NOTE_NAMES[m % 12] + (Math.floor(m / 12) - 1);

// MediaPipe hand skeleton connections (landmark index pairs).
const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9],
  [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

// ksOpts: seconds, damping, soften (0..1 smooths the initial noise burst,
// which rounds off the attack).
const VOICES = {
  steel: { seconds: 2.4, damping: 0.996, soften: 0, reverb: 0.15, drive: 0, program: 25 },
  nylon: { seconds: 2.0, damping: 0.992, soften: 0.7, reverb: 0.2, drive: 0, program: 24 },
  electric: { seconds: 3.0, damping: 0.9985, soften: 0.25, reverb: 0.25, drive: 0.08, program: 27 },
  overdrive: { seconds: 3.0, damping: 0.9985, soften: 0.1, reverb: 0.12, drive: 0.65, program: 29 },
};

const STORE_KEY = "ag-settings-v1";
const DEFAULTS = {
  voice: "steel",
  reverb: 0.15,
  drive: 0,
  capo: 0,
  strumSide: "either",
  stringTop: 0.34,
  stringSpan: 0.56,
  volume: 0.7,
  sensitivity: 0.5,
  bpm: 90,
  beatsPerChord: 4,
  chord: "G",
};

// Camera and tracking add about this much delay between a strum and its
// detection; the timing readout subtracts it (keys and touch have none).
const LATENCY_MS = 90;
const PAD_H = 0.12; // chord pad height as a share of the frame
const PAD_DWELL_MS = 350;

function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
    return { ...DEFAULTS, ...(raw && typeof raw === "object" ? raw : {}) };
  } catch (e) {
    return { ...DEFAULTS };
  }
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const $ = (id) => document.getElementById(id);

class AirGuitar {
  constructor() {
    this.settings = loadSettings();
    const S = this.settings;
    S.voice = VOICES[S.voice] ? S.voice : "steel";
    S.strumSide = ["either", "right", "left"].includes(S.strumSide) ? S.strumSide : "either";
    S.capo = clamp(Math.round(+S.capo || 0), 0, 7);

    this.active = false;
    this.visible = false;
    this.stream = null;
    this.video = null;
    this.canvas = null;
    this.ctx2d = null;
    this.hands = null; // MediaPipe solution
    this.handsReady = false;
    this.loadingModel = false;
    this.results = null;
    this.fresh = false;
    this.resultT = 0;
    this.rafId = null;
    this.lastSendT = 0;
    this._sending = false;

    this.chord = CHORDS_OK(S.chord) ? S.chord : "G";
    this.rock = false;
    this.volume = clamp(+S.volume, 0, 1);
    this.sensitivity = clamp(+S.sensitivity, 0, 1);
    this.notes = chordNotes(this.chord, { capo: S.capo });

    // audio graph
    this.audioCtx = null;
    this.master = null;
    this.bus = null;
    this.bufCache = new Map();
    this.chkBuffer = null;

    // geometry and visuals
    this.stringYs = [];
    this.pluckFx = [];
    this.trails = [];
    this.chordFlash = 0;
    this.rhythmFlash = null;

    // tracking state
    this.tracks = [];
    this._nextId = 1;
    this.liveHands = [];
    this._frameT = 0;
    this._lastHandSeenMs = 0;
    this.tipState = new Map(); // "id:tip" -> {y, x, t, vel}
    this.lastPluckByString = new Map();
    this.pickState = new Map();
    this.pinchState = new Map(); // id -> {active, stringIdx, startY, cents, x, y}
    this.countHold = new Map(); // id -> {count, since}
    this.hornsHold = new Map(); // id -> since
    this._hornsCool = 0;
    this.pad = { cell: -1, since: 0, done: false };
    this.palmMute = false;
    this.ringingSources = [];

    // metronome, progression and timing
    this.metroOn = false;
    this.metroBpm = clamp(+S.bpm || 90, 30, 240);
    this.metroTimer = null;
    this.metroNext = 0;
    this.metroBeat0 = 0;
    this.beatCount = 0;
    this.followProg = false;
    this.progName = "";
    this.progIdx = 0;
    this.beatsPerChord = [2, 4, 8].includes(+S.beatsPerChord) ? +S.beatsPerChord : 4;
    this.rhythm = { n: 0, hit: 0, last: null };
    this._lastStrumT = -1;

    // MIDI log and WAV recording
    this.midiEvents = [];
    this.midiT0 = null;
    this.recDest = null;
    this.recorder = null;
    this.recChunks = [];
    this.recording = false;
  }

  // ── settings ───────────────────────────────────────────────────────────
  save() {
    const S = this.settings;
    S.chord = this.chord;
    S.volume = this.volume;
    S.sensitivity = this.sensitivity;
    S.bpm = this.metroBpm;
    S.beatsPerChord = this.beatsPerChord;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(S));
    } catch (e) {
      /* storage blocked */
    }
  }

  say(msg) {
    const el = $("guitar-status");
    if (el) el.textContent = msg;
    this._lastStatus = "msg";
  }

  // ── public API (called from webcam-tester.js) ──────────────────────────
  attach(videoStream) {
    this.stream = videoStream;
    // webcam-tester.js hands us the MediaStream; the <video> element it
    // feeds is the frame source MediaPipe needs.
    this.video = document.getElementById("cam") || this.video;
    if (this.active && !this.hands) this.enable();
  }

  show() {
    this.visible = true;
    $("stage")?.classList.add("guitar-view");
    this._lastStatus = undefined; // let the tracking line come back
    if (!this.canvas) {
      this.canvas = $("overlay");
      this.ctx2d = this.canvas.getContext("2d");
    }
    this.video = document.getElementById("cam") || this.video;
    if (!this.audioCtx) this.initAudio();
    // A context created before the first click starts suspended.
    if (this.audioCtx.state === "suspended") this.audioCtx.resume().catch(() => {});
    if (this.stream && !this.hands && !this.loadingModel) this.enable();
    if (!this.rafId) this.loop();
  }

  hide() {
    this.visible = false;
    $("stage")?.classList.remove("guitar-view");
    // The overlay is shared with the camera view: wipe the strings and hands.
    if (this.canvas && this.ctx2d) {
      this.ctx2d.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
    this.releaseAllBends();
    this.say("Point your hand at the camera and strum through the strings.");
  }

  // Release audio, timers and the model when the page goes away.
  dispose() {
    this.visible = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    this.stopMetronome();
    if (this.recording) this.stopRecording();
    try {
      this.hands?.close?.();
    } catch (e) {
      /* already closed */
    }
    if (this.audioCtx) this.audioCtx.close().catch(() => {});
    this.audioCtx = null;
    this.bufCache.clear();
  }

  setVolume(v) {
    this.volume = clamp(v, 0, 1);
    if (this.master) this.master.gain.value = this.volume;
    this.save();
  }

  setSensitivity(v) {
    this.sensitivity = clamp(v, 0, 1);
    this.save();
  }

  setChord(name, { quiet = false } = {}) {
    const notes = chordNotes(name, { capo: this.settings.capo, rock: this.rock });
    if (!notes) return;
    this.chord = name;
    this.notes = notes;
    this.chordFlash = performance.now();
    this.prewarm();
    this.syncChordUI();
    this.drawDiagram();
    if (!quiet) this.save();
  }

  refreshNotes() {
    this.notes = chordNotes(this.chord, { capo: this.settings.capo, rock: this.rock });
    this.prewarm();
    this.drawDiagram();
  }

  // Finger positions of the chord. The fingers move from the last chord's
  // places to the new ones, which is the change a player has to make.
  drawDiagram() {
    const svg = $("chord-diagram");
    const shape = chordDiagram(this.chord, { rock: this.rock });
    if (!svg || !shape) return;
    const X = (i) => 14 + i * 16;
    const TOP = 26;
    const ROW = 18;
    const node = (tag, attrs, text) => {
      const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      if (text) n.textContent = text;
      svg.append(n);
      return n;
    };
    if (!this.diagram) {
      const lines = [];
      for (let i = 0; i < 6; i++) lines.push(`M${X(i)} ${TOP}V${TOP + ROW * 5}`);
      for (let r = 1; r <= 5; r++) lines.push(`M${X(0)} ${TOP + ROW * r}H${X(5)}`);
      node("path", { class: "grid", d: lines.join("") });
      this.diagram = {
        nut: node("path", { class: "nut", d: `M${X(0) - 1} ${TOP}H${X(5) + 1}` }),
        base: node("text", { x: 107, y: TOP + ROW / 2 + 4 }),
        muted: STRING_NAMES.map((_, i) => node("text", { x: X(i), y: 18 }, "x")),
        dots: STRING_NAMES.map((_, i) => node("circle", { class: "dot", cx: X(i), cy: 14, r: 0 })),
        at: STRING_NAMES.map(() => [14, 0]), // [cy, r] on screen
      };
    }
    const D = this.diagram;
    D.nut.style.visibility = shape.base === 1 ? "" : "hidden";
    D.base.textContent = shape.base === 1 ? "" : `fr ${shape.base}`;
    const from = D.at.map((p) => p.slice());
    const to = shape.rows.map((r) => (r === null ? [14, 0] : r === 0 ? [14, 4] : [TOP + (r - 0.5) * ROW, 6.5]));
    shape.rows.forEach((r, i) => {
      D.muted[i].style.visibility = r === null ? "" : "hidden";
      D.dots[i].classList.toggle("open", r === 0);
    });
    D.stop?.();
    D.stop = tween(0, 1, (k) => {
      D.dots.forEach((dot, i) => {
        D.at[i] = [from[i][0] + (to[i][0] - from[i][0]) * k, from[i][1] + (to[i][1] - from[i][1]) * k];
        dot.setAttribute("cy", D.at[i][0]);
        dot.setAttribute("r", Math.max(0, D.at[i][1]));
      });
    }, { duration: 260 });
    const said = shape.frets.map((f) => (f === null ? "not played" : f === 0 ? "open" : `fret ${f}`)).join(", ");
    svg.setAttribute("aria-label", `${this.chord}${this.rock ? " power chord" : ""}, from the low E string: ${said}`);
  }

  // ── finger or mouse on the stage ──────────────────────────────────────
  // Press a chord on the strip, press one string, or drag across them.
  bindPointer() {
    const stage = $("stage");
    if (!stage) return;
    let last = null; // {id, y, t}
    const place = (e) => {
      const r = stage.getBoundingClientRect();
      return { x: (e.clientX - r.left) / r.width, y: ((e.clientY - r.top) / r.height) * (this.canvas?.height || r.height), h: this.canvas?.height || r.height };
    };
    const hit = (si, velocity, dir, vx, delay = 0) => {
      this.lastPluckByString.set(si, performance.now());
      this.pluck(si, velocity, dir, { vx: clamp(vx, 0, 1), delay, direct: true });
    };
    stage.addEventListener("pointerdown", (e) => {
      if (!this.visible || e.button !== 0 || e.target.closest(".wc-empty, button")) return;
      if (this.audioCtx?.state === "suspended") this.audioCtx.resume().catch(() => {});
      const p = place(e);
      if (p.y < p.h * PAD_H) {
        const name = PAD_CHORDS[padCell(p.x, PAD_CHORDS.length)];
        if (name) {
          this.setChord(name);
          this.say(`Chord ${name}`);
        }
        return;
      }
      stage.setPointerCapture(e.pointerId);
      last = { id: e.pointerId, y: p.y, t: e.timeStamp };
      const gap = this.stringYs[1] - this.stringYs[0];
      const near = this.stringYs.findIndex((y) => Math.abs(y - p.y) < gap * 0.35);
      if (near >= 0) hit(near, 0.7, "pick", p.x);
    });
    stage.addEventListener("pointermove", (e) => {
      if (!last || last.id !== e.pointerId) return;
      const p = place(e);
      const speed = Math.abs(p.y - last.y) / p.h / Math.max(1, e.timeStamp - last.t); // frames per ms
      const dir = p.y > last.y ? "down" : "up";
      const now = performance.now();
      crossedStrings(this.stringYs, last.y, p.y)
        .filter((si) => now - (this.lastPluckByString.get(si) || 0) > 60)
        .forEach((si, i) => hit(si, clamp(0.35 + speed * 180, 0.35, 1), dir, p.x, i * 0.006));
      last = { id: e.pointerId, y: p.y, t: e.timeStamp };
    });
    const end = (e) => {
      if (last?.id === e.pointerId) last = null;
    };
    stage.addEventListener("pointerup", end);
    stage.addEventListener("pointercancel", end);
  }

  setCapo(n) {
    this.settings.capo = clamp(Math.round(+n || 0), 0, 7);
    this.refreshNotes();
    this.save();
  }

  setVoice(name, { applyPreset = true } = {}) {
    if (!VOICES[name]) return;
    this.settings.voice = name;
    if (applyPreset) {
      this.settings.reverb = VOICES[name].reverb;
      this.settings.drive = VOICES[name].drive;
      this.applyFx();
    }
    this.prewarm();
    this.syncControls();
    this.save();
  }

  setReverb(v) {
    this.settings.reverb = clamp(v, 0, 1);
    this.applyFx();
    this.save();
  }

  setDrive(v) {
    this.settings.drive = clamp(v, 0, 1);
    this.applyFx();
    this.save();
  }

  setStrumSide(v) {
    this.settings.strumSide = ["either", "right", "left"].includes(v) ? v : "either";
    this.pinchState.clear();
    this.save();
  }

  setStringArea({ top, span }) {
    if (top !== undefined) this.settings.stringTop = clamp(top, 0.14, 0.6);
    if (span !== undefined) this.settings.stringSpan = clamp(span, 0.3, 0.8);
    this.save();
  }

  toggleRock(force) {
    this.rock = force === undefined ? !this.rock : !!force;
    this.refreshNotes();
    this.applyFx();
    this.chordFlash = performance.now();
    const btn = $("rock-btn");
    if (btn) {
      btn.classList.toggle("active", this.rock);
      btn.setAttribute("aria-pressed", String(this.rock));
    }
  }

  // ── audio ──────────────────────────────────────────────────────────────
  initAudio() {
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = (this.audioCtx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;

    // drive: clean and shaped paths crossfaded, then a gentle low-pass
    this.cleanGain = ctx.createGain();
    this.driveIn = ctx.createGain();
    this.shaper = ctx.createWaveShaper();
    const curve = new Float32Array(2048);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * 3);
    }
    this.shaper.curve = curve;
    this.shaper.oversample = "2x";
    this.driveOut = ctx.createGain();
    this.tone = ctx.createBiquadFilter();
    this.tone.type = "lowpass";
    this.tone.frequency.value = 5200;
    this.master.connect(this.cleanGain);
    this.master.connect(this.driveIn);
    this.driveIn.connect(this.shaper);
    this.shaper.connect(this.driveOut);
    this.cleanGain.connect(this.tone);
    this.driveOut.connect(this.tone);

    // reverb: convolution with a synthetic decaying-noise impulse
    this.bus = ctx.createGain();
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this.impulse(1.8);
    this.reverbGain = ctx.createGain();
    this.tone.connect(this.bus);
    this.tone.connect(this.reverb);
    this.reverb.connect(this.reverbGain);
    this.reverbGain.connect(this.bus);
    // a limiter at the output: six strings plus reverb would otherwise clip
    this.out = ctx.createDynamicsCompressor();
    this.out.threshold.value = -12;
    this.out.knee.value = 8;
    this.out.ratio.value = 12;
    this.out.attack.value = 0.003;
    this.out.release.value = 0.2;
    this.bus.connect(this.out);
    this.out.connect(ctx.destination);

    this.applyFx();
    this.prewarm();
  }

  impulse(seconds) {
    const sr = this.audioCtx.sampleRate;
    const len = Math.floor(sr * seconds);
    const buf = this.audioCtx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
      }
    }
    return buf;
  }

  effectiveDrive() {
    return this.rock ? Math.max(this.settings.drive, 0.6) : this.settings.drive;
  }

  applyFx() {
    if (!this.audioCtx) return;
    const d = this.effectiveDrive();
    this.cleanGain.gain.value = 1 - d * 0.85;
    this.driveIn.gain.value = 1 + d * 9;
    this.driveOut.gain.value = d * 0.7;
    this.reverbGain.gain.value = this.settings.reverb * 0.9;
  }

  // Karplus–Strong string, integrated into a buffer.
  ksBuffer(freq, seconds, damping, soften = 0) {
    const sr = this.audioCtx.sampleRate;
    // Averaging each sample with the next one shortens the loop by half a
    // sample, so N samples ring at sr / (N - 0.5). The rest of the error
    // from a whole-number N is taken out by the playback rate.
    const N = Math.max(2, Math.round(sr / freq + 0.5));
    const len = Math.floor(sr * seconds);
    const buf = this.audioCtx.createBuffer(1, len, sr);
    const out = buf.getChannelData(0);
    const ring = new Float32Array(N);
    let p = 0;
    let peak = 1e-6;
    for (let i = 0; i < N; i++) {
      p = p * soften + (Math.random() * 2 - 1) * (1 - soften);
      ring[i] = p;
      peak = Math.max(peak, Math.abs(p));
    }
    for (let i = 0; i < N; i++) ring[i] /= peak;
    let idx = 0;
    for (let i = 0; i < len; i++) {
      const cur = ring[idx];
      const nxt = ring[(idx + 1) % N];
      out[i] = cur;
      ring[idx] = (cur + nxt) * 0.5 * damping;
      idx = (idx + 1) % N;
    }
    const fade = Math.min(2000, len);
    for (let i = 0; i < fade; i++) out[len - 1 - i] *= i / fade;
    buf._rate = (freq * (N - 0.5)) / sr;
    return buf;
  }

  // Buffer for one note: kind "down", "up" (brighter, shorter) or "mute".
  getBuf(kind, midi) {
    const v = VOICES[this.settings.voice];
    const key = `${this.settings.voice}|${kind}|${midi}`;
    let buf = this.bufCache.get(key);
    if (buf) return buf;
    const f = midiToFreq(midi);
    if (kind === "up") buf = this.ksBuffer(f, v.seconds * 0.67, Math.min(0.9995, v.damping + 0.0025), v.soften * 0.5);
    else if (kind === "mute") buf = this.ksBuffer(f, 0.35, 0.972, v.soften);
    else buf = this.ksBuffer(f, v.seconds, v.damping, v.soften);
    this.bufCache.set(key, buf);
    if (this.bufCache.size > 96) this.bufCache.delete(this.bufCache.keys().next().value);
    return buf;
  }

  prewarm() {
    if (!this.audioCtx) return;
    for (const m of this.notes || []) {
      if (m !== null) {
        this.getBuf("down", m);
        this.getBuf("mute", m);
      }
    }
    if (!this.chkBuffer) {
      const sr = this.audioCtx.sampleRate;
      const len = Math.floor(sr * 0.07);
      const buf = this.audioCtx.createBuffer(1, len, sr);
      const d = buf.getChannelData(0);
      let prev = 0;
      for (let i = 0; i < len; i++) {
        const n = Math.random() * 2 - 1;
        prev = (prev + n) / 2; // soften the click
        d[i] = prev * Math.exp(-i / (sr * 0.012));
      }
      this.chkBuffer = buf;
    }
  }

  pluck(stringIdx, velocity = 1, dir = "down", opts = {}) {
    if (!this.audioCtx) return;
    const ctx = this.audioCtx;
    const when = ctx.currentTime + (opts.delay || 0);
    const vx = clamp(opts.vx ?? 0.5, 0, 1);
    const midi = this.notes?.[stringIdx];

    // a muted string gives the dull percussive "chk" of a damped strum
    if (midi === null || midi === undefined) {
      if (!this.chkBuffer) this.prewarm();
      const s = ctx.createBufferSource();
      s.buffer = this.chkBuffer;
      const g = ctx.createGain();
      g.gain.value = clamp(velocity, 0, 1) * 0.35;
      s.connect(g);
      g.connect(this.master);
      s.start(when);
      this.pluckFx.push({ stringIdx, t0: performance.now(), dir, dead: true });
      return;
    }

    const kind = this.palmMute ? "mute" : dir === "up" ? "up" : "down";
    const src = ctx.createBufferSource();
    src.buffer = this.getBuf(kind, midi);
    src.playbackRate.value = src.buffer._rate * (0.995 + Math.random() * 0.01); // in tune, then a human detune
    const g = ctx.createGain();
    const vol = Math.min(1, 0.3 + velocity * 0.7) * 0.55;
    g.gain.value = this.palmMute ? vol * 0.75 : vol;
    // pick position: near the bridge (right) is brighter than near the neck
    const filt = ctx.createBiquadFilter();
    filt.type = "lowpass";
    filt.frequency.value = 1800 + vx * 5200;
    src.connect(g);
    g.connect(filt);
    filt.connect(this.master);
    src.start(when);

    const voice = { src, gain: g, stringIdx, bend: 0, vib: 0, vibT: 0 };
    this.ringingSources.push(voice);
    if (this.ringingSources.length > 24) this.ringingSources.shift();
    src.onended = () => {
      const i = this.ringingSources.indexOf(voice);
      if (i >= 0) this.ringingSources.splice(i, 1);
    };

    this.pluckFx.push({ stringIdx, t0: performance.now(), dir, muted: this.palmMute });
    this.logNote(when, midi, velocity);
    this.noteStrumTiming(when, opts.direct ? 0 : LATENCY_MS);
    if (navigator.vibrate) navigator.vibrate(8);
  }

  logNote(when, midi, velocity) {
    if (this.midiT0 === null) this.midiT0 = when;
    if (this.midiEvents.length < 6000) {
      this.midiEvents.push({
        t: Math.max(0, when - this.midiT0),
        note: midi,
        vel: Math.round(40 + clamp(velocity, 0, 1) * 80),
        dur: this.palmMute ? 0.15 : 0.9,
      });
    }
    const b = $("export-midi-btn");
    if (b) b.disabled = false;
  }

  // Strum all six strings with a few ms between them, like a real stroke.
  strum(dir = "down", velocity = 0.8, vx = 0.5, direct = false) {
    const order = dir === "up" ? [5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5];
    order.forEach((si, i) => {
      this.lastPluckByString.set(si, performance.now());
      this.pluck(si, velocity * (dir === "up" ? 0.85 : 1), dir, { delay: i * 0.012, vx, direct });
    });
  }

  // Choke all ringing voices (palm-mute engage).
  chokeAll() {
    if (!this.audioCtx) return;
    const t = this.audioCtx.currentTime;
    this.ringingSources.forEach(({ src, gain }) => {
      try {
        gain.gain.cancelScheduledValues(t);
        gain.gain.setValueAtTime(gain.gain.value, t);
        gain.gain.linearRampToValueAtTime(0.0001, t + 0.06);
        src.stop(t + 0.08);
      } catch (e) {
        /* already ended */
      }
    });
    this.ringingSources.length = 0;
  }

  // Pitch of the newest ringing note on a string: bend and vibrato in cents.
  updateDetune(v) {
    if (!this.audioCtx) return;
    try {
      v.src.detune.setTargetAtTime(v.bend + v.vib, this.audioCtx.currentTime, 0.025);
    } catch (e) {
      /* voice ended */
    }
  }

  latestVoice(stringIdx) {
    for (let i = this.ringingSources.length - 1; i >= 0; i--) {
      if (this.ringingSources[i].stringIdx === stringIdx) return this.ringingSources[i];
    }
    return null;
  }

  setBend(stringIdx, cents) {
    const v = this.latestVoice(stringIdx);
    if (!v) return;
    v.bend = cents;
    this.updateDetune(v);
  }

  setVibrato(stringIdx, cents) {
    const v = this.latestVoice(stringIdx);
    if (!v) return;
    v.vib = cents;
    v.vibT = performance.now();
    this.updateDetune(v);
  }

  // Let vibrato fall back to zero once the finger stops wiggling.
  settleVibrato(nowMs) {
    for (const v of this.ringingSources) {
      if (v.vib !== 0 && nowMs - v.vibT > 140) {
        v.vib = 0;
        this.updateDetune(v);
      }
    }
  }

  releaseAllBends() {
    for (const st of this.pinchState.values()) {
      if (st.active && st.stringIdx >= 0) this.setBend(st.stringIdx, 0);
    }
    this.pinchState.clear();
  }

  // ── metronome, progressions, timing ───────────────────────────────────
  toggleMetronome(force) {
    this.metroOn = force === undefined ? !this.metroOn : !!force;
    if (this.metroOn) this.startMetronome();
    else this.stopMetronome();
    const btn = $("metro-btn");
    if (btn) {
      btn.classList.toggle("active", this.metroOn);
      btn.setAttribute("aria-pressed", String(this.metroOn));
    }
  }

  startMetronome() {
    if (!this.audioCtx) this.initAudio();
    if (this.audioCtx.state === "suspended") this.audioCtx.resume().catch(() => {});
    this.stopMetronome();
    this.metroNext = this.audioCtx.currentTime + 0.1;
    this.metroBeat0 = this.metroNext;
    this.beatCount = 0;
    // lookahead scheduler: accurate timing regardless of timer jitter
    this.metroTimer = setInterval(() => {
      const period = 60 / (this.metroBpm || 90);
      while (this.metroNext < this.audioCtx.currentTime + 0.15) {
        this.onBeat(this.metroNext, this.beatCount);
        this.metroNext += period;
        this.beatCount++;
      }
    }, 50);
  }

  stopMetronome() {
    if (this.metroTimer) clearInterval(this.metroTimer);
    this.metroTimer = null;
  }

  setMetroBpm(v) {
    this.metroBpm = clamp(v | 0, 30, 240);
    if (this.metroOn && this.audioCtx) {
      // restart the grid so the timing readout stays aligned
      this.startMetronome();
    }
    this.save();
  }

  onBeat(when, count) {
    this.click(when, count % 4 === 0);
    if (!this.followProg || !this.progName) return;
    const prog = PROGRESSIONS[this.progName];
    if (!prog || count % this.beatsPerChord !== 0) return;
    const idx = (count / this.beatsPerChord) % prog.length;
    const delay = Math.max(0, (when - this.audioCtx.currentTime) * 1000);
    setTimeout(() => {
      if (!this.followProg) return;
      this.progIdx = idx;
      this.setChord(prog[idx], { quiet: true });
    }, delay);
  }

  click(when, accent = false) {
    const o = this.audioCtx.createOscillator();
    const g = this.audioCtx.createGain();
    o.frequency.value = accent ? 2093 : 1568;
    g.gain.setValueAtTime(accent ? 0.32 : 0.22, when);
    g.gain.exponentialRampToValueAtTime(0.001, when + 0.05);
    o.connect(g);
    g.connect(this.bus || this.audioCtx.destination);
    o.start(when);
    o.stop(when + 0.06);
  }

  nextProgChord() {
    const prog = PROGRESSIONS[this.progName];
    if (!prog) return null;
    return prog[(this.progIdx + 1) % prog.length];
  }

  setProgression(name) {
    this.progName = PROGRESSIONS[name] ? name : "";
    this.progIdx = 0;
    if (!this.progName) this.toggleFollow(false);
  }

  toggleFollow(force) {
    const on = force === undefined ? !this.followProg : !!force;
    if (on && !this.progName) {
      this.say("Pick a chord progression first.");
      return;
    }
    this.followProg = on;
    if (on) {
      this.progIdx = 0;
      this.setChord(PROGRESSIONS[this.progName][0], { quiet: true });
      this.toggleMetronome(true); // restarts the grid at beat one
    }
    const btn = $("prog-btn");
    if (btn) {
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    }
  }

  setBeatsPerChord(n) {
    this.beatsPerChord = [2, 4, 8].includes(+n) ? +n : 4;
    this.save();
  }

  // Compare the first pluck of each strum with the metronome grid.
  noteStrumTiming(when, latency) {
    if (!this.metroOn || !this.audioCtx) return;
    if (when - this._lastStrumT < 0.18) return; // same strum
    this._lastStrumT = when;
    const period = 60 / (this.metroBpm || 90);
    // plucks scheduled with a delay are not late: compare with when we saw them
    const off = rhythmOffsetMs(this.audioCtx.currentTime - latency / 1000, this.metroBeat0, period);
    const r = this.rhythm;
    r.n++;
    if (Math.abs(off) <= 110) r.hit++;
    r.last = off;
    this.rhythmFlash = { t0: performance.now(), off };
    const el = $("rhythm-readout");
    if (el) {
      const pct = Math.round((r.hit / r.n) * 100);
      const dir = off > 0 ? "late" : "early";
      el.textContent = `Timing: ${pct}% on the beat over ${r.n} strums. Last strum ${Math.abs(Math.round(off))} ms ${dir}.`;
    }
  }

  resetRhythm() {
    this.rhythm = { n: 0, hit: 0, last: null };
    const el = $("rhythm-readout");
    if (el) el.textContent = "Timing: turn on the metronome and strum to see how close you are to the beat.";
  }

  // ── session recording (WAV) ───────────────────────────────────────────
  toggleRecord() {
    if (this.recording) this.stopRecording();
    else this.startRecording();
  }

  startRecording() {
    if (!this.audioCtx) this.initAudio();
    if (this.audioCtx.state === "suspended") this.audioCtx.resume().catch(() => {});
    try {
      this.recDest = this.audioCtx.createMediaStreamDestination();
      this.out.connect(this.recDest);
      this.recorder = new MediaRecorder(this.recDest.stream);
      this.recChunks = [];
      this.recorder.ondataavailable = (e) => {
        if (e.data.size > 0) this.recChunks.push(e.data);
      };
      this.recorder.onstop = async () => {
        try {
          const blob = new Blob(this.recChunks, { type: this.recorder.mimeType || "audio/webm" });
          const ab = await blob.arrayBuffer();
          const buf = await this.audioCtx.decodeAudioData(ab);
          this.download(this.encodeWAV(buf), `air-guitar-session-${this.stamp()}.wav`);
          this.say("Session saved as a WAV file.");
        } catch (e) {
          this.say("Recording save failed: " + e.message);
        }
        if (this.recDest) {
          try {
            this.out.disconnect(this.recDest);
          } catch (e) {
            /* already disconnected */
          }
          this.recDest = null;
        }
      };
      this.recorder.start(250);
      this.recording = true;
      const btn = $("record-session-btn");
      if (btn) {
        btn.classList.add("recording");
        btn.innerHTML = '<i data-lucide="square"></i> Stop & Save';
        if (typeof lucide !== "undefined") lucide.createIcons();
      }
    } catch (e) {
      this.say("Recording unavailable: " + e.message);
    }
  }

  stopRecording() {
    if (this.recorder && this.recording) {
      this.recorder.stop();
      this.recording = false;
      const btn = $("record-session-btn");
      if (btn) {
        btn.classList.remove("recording");
        btn.innerHTML = '<i data-lucide="disc-3"></i> Record session';
        if (typeof lucide !== "undefined") lucide.createIcons();
      }
    }
  }

  stamp() {
    return new Date().toISOString().slice(11, 19).replace(/:/g, "");
  }

  download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  // Notes played since the last export, as a Standard MIDI File.
  exportMidi() {
    if (!this.midiEvents.length) {
      this.say("Play a few notes first, then export them as MIDI.");
      return null;
    }
    const bytes = buildMidi(this.midiEvents, this.metroBpm, VOICES[this.settings.voice].program);
    const blob = new Blob([bytes], { type: "audio/midi" });
    this.download(blob, `air-guitar-${this.stamp()}.mid`);
    this.say(`Exported ${this.midiEvents.length} notes as a MIDI file.`);
    this.midiEvents = [];
    this.midiT0 = null;
    const b = $("export-midi-btn");
    if (b) b.disabled = true;
    return blob;
  }

  // Minimal 16-bit PCM WAV encoder for the recorded session.
  encodeWAV(buffer) {
    const numCh = Math.min(2, buffer.numberOfChannels);
    const sr = buffer.sampleRate;
    const dataLen = buffer.length * numCh * 2;
    const ab = new ArrayBuffer(44 + dataLen);
    const v = new DataView(ab);
    const ws = (o, s) => {
      for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
    };
    ws(0, "RIFF");
    v.setUint32(4, ab.byteLength - 8, true);
    ws(8, "WAVE");
    ws(12, "fmt ");
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, numCh, true);
    v.setUint32(24, sr, true);
    v.setUint32(28, sr * numCh * 2, true);
    v.setUint16(32, numCh * 2, true);
    v.setUint16(34, 16, true);
    ws(36, "data");
    v.setUint32(40, dataLen, true);
    const chs = [];
    for (let i = 0; i < numCh; i++) chs.push(buffer.getChannelData(i));
    let off = 44;
    for (let i = 0; i < buffer.length; i++) {
      for (let ch = 0; ch < numCh; ch++) {
        const s = clamp(chs[ch][i], -1, 1);
        v.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        off += 2;
      }
    }
    return new Blob([ab], { type: "audio/wav" });
  }

  // ── hand tracking model ───────────────────────────────────────────────
  async enable() {
    if (this.handsReady || this.loadingModel) return;
    this.loadingModel = true;
    this.active = true;
    const status = $("guitar-status");
    try {
      status.textContent = this.stream
        ? "Loading hand-tracking model…"
        : "Loading hand-tracking model. Start the camera so it has a picture to track.";
      // MediaPipe surfaces some WASM/GL failures via window.alert, which
      // would block the page: route them into the status line instead.
      this._origAlert = window.alert;
      window.alert = (msg) => {
        throw new Error(String(msg).slice(0, 90));
      };
      try {
        await this.loadScript("https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/hands.js");
        this.hands = new window.Hands({
          locateFile: (f) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/${f}`,
        });
        this.hands.setOptions({
          maxNumHands: 2,
          modelComplexity: 1, // full model: steadier landmarks for picking
          minDetectionConfidence: 0.6,
          minTrackingConfidence: 0.5,
        });
        this.hands.onResults((r) => this.onHands(r));
        await this.hands.initialize();
        window.alert = this._origAlert;
      } catch (e) {
        window.alert = this._origAlert;
        throw e;
      }
      this.handsReady = true;
      status.textContent = "Tracking is ready. Sweep your fingertips across the strings.";
      const btn = $("guitar-enable-btn");
      btn.innerHTML = '<i data-lucide="check"></i> Hand tracking active';
      btn.disabled = true;
      if (typeof lucide !== "undefined") lucide.createIcons();
    } catch (e) {
      status.textContent = /webgl|canvas context/i.test(String(e.message || e))
        ? "This device/browser cannot create the 3D context MediaPipe needs (WebGL). Try a different browser or enable hardware acceleration."
        : "Could not load the hand-tracking model (“" +
          (e.message || e).toString().slice(0, 60) +
          "”). Check your connection and retry. The keyboard still works: 1 to 8 pick a chord, Up and Down strum.";
    } finally {
      this.loadingModel = false;
    }
  }

  loadScript(src) {
    if (document.querySelector(`script[src="${src}"]`)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.crossOrigin = "anonymous";
      s.onload = resolve;
      s.onerror = () => reject(new Error("network error"));
      document.head.appendChild(s);
    });
  }

  onHands(results) {
    this.results = results;
    this.resultT = performance.now();
    this.fresh = true;
  }

  // ── main loop: send frames, process new results, draw ─────────────────
  loop() {
    // Idle while the camera view is showing; show() starts the loop again.
    if (!this.visible) {
      this.rafId = null;
      return;
    }
    this.rafId = requestAnimationFrame(() => this.loop());

    const canvas = this.canvas || $("overlay");
    if (!canvas) return;
    const stage = $("stage");
    const rect = stage.getBoundingClientRect();
    if (canvas.width !== Math.round(rect.width) || canvas.height !== Math.round(rect.height)) {
      canvas.width = Math.round(rect.width);
      canvas.height = Math.round(rect.height);
    }
    this.ctx2d.clearRect(0, 0, canvas.width, canvas.height);
    if (!this.audioCtx) return;

    this.layoutStrings();

    // feed frames to MediaPipe at ~30fps; never stack sends
    const now = performance.now();
    if (
      this.hands && this.handsReady && this.stream && !this._sending &&
      now - this.lastSendT > 33 && this.video && this.video.readyState >= 2
    ) {
      this.lastSendT = now;
      this._sending = true;
      this.hands
        .send({ image: this.video })
        .catch(() => {
          /* transient decode hiccup: skip frame */
        })
        .finally(() => {
          this._sending = false;
        });
    }

    // gesture logic runs once per camera result, not once per paint
    if (this.handsReady && this.fresh) {
      this.fresh = false;
      this.processFrame(this.results?.multiHandLandmarks || [], this.resultT);
    }
    this.settleVibrato(now);

    if (this.handsReady) {
      this.drawHands();
      this.updateTrackingStatus(this.liveHands.length || -1);
      this.drawTrails(now);
    }
    this.drawPad(now);
    this.drawStrings(now);
    this.drawOverlays(now);
  }

  layoutStrings(H = this.canvas.height) {
    const top = H * this.settings.stringTop;
    const gap = (H * this.settings.stringSpan) / (STRING_NAMES.length - 1);
    this.stringYs = STRING_NAMES.map((_, i) => top + gap * i);
  }

  isMirrored() {
    return $("stage")?.classList.contains("mirrored");
  }

  // ── tracking: identity, smoothing, roles ──────────────────────────────
  matchTracks(list, nowMs) {
    const tSec = nowMs / 1000;
    const free = new Set(this.tracks);
    const used = [];
    const detections = list.map((lm) => ({ lm, wrist: lm[0] })).filter((d) => d.wrist);
    // greedy nearest-wrist assignment keeps a hand's identity when MediaPipe
    // reorders its output
    const pairs = [];
    for (const d of detections) {
      for (const tr of this.tracks) {
        pairs.push({ d, tr, dist: Math.hypot(d.wrist.x - tr.wrist.x, d.wrist.y - tr.wrist.y) });
      }
    }
    pairs.sort((a, b) => a.dist - b.dist);
    const taken = new Set();
    for (const p of pairs) {
      if (p.dist > 0.3 || taken.has(p.d) || !free.has(p.tr)) continue;
      taken.add(p.d);
      free.delete(p.tr);
      p.d.track = p.tr;
    }
    for (const d of detections) {
      if (!d.track) {
        d.track = {
          id: this._nextId++,
          fil: Array.from({ length: 21 }, () => ({ x: new OneEuro(), y: new OneEuro() })),
          wrist: d.wrist,
        };
        this.tracks.push(d.track);
      }
      const tr = d.track;
      tr.lastMs = nowMs;
      tr.lm = d.lm.map((p, i) => ({
        x: tr.fil[i].x.filter(p.x, tSec),
        y: tr.fil[i].y.filter(p.y, tSec),
      }));
      tr.wrist = tr.lm[0];
      used.push(tr);
    }
    this.tracks = this.tracks.filter((tr) => nowMs - (tr.lastMs || 0) < 300);
    return used;
  }

  processFrame(list, nowMs) {
    if (!this.canvas) return;
    const H = this.canvas.height;
    const W = this.canvas.width;
    const dt = clamp(nowMs - (this._frameT || nowMs - 33), 8, 120);
    const gap = nowMs - (this._lastHandSeenMs || 0) > 250;
    this._frameT = nowMs;
    if (gap) {
      // tracking was lost: forget positions so nothing "teleports" into a pluck
      this.tipState.clear();
      this.pickState.clear();
      this.countHold.clear();
      this.hornsHold.clear();
      this.releaseAllBends();
    }
    this.layoutStrings(H);

    const hands = this.matchTracks(list, nowMs).map((tr) => ({
      id: tr.id,
      lm: tr.lm,
      vx: visualX(tr.lm[0].x, this.isMirrored()),
      pose: classifyPose(tr.lm),
      role: "any",
    }));
    if (hands.length) this._lastHandSeenMs = nowMs;
    this.liveHands = hands;

    // roles: with two hands and a chosen side, one strums and one frets
    const side = this.settings.strumSide;
    if (hands.length === 2 && side !== "either") {
      const [a, b] = [...hands].sort((p, q) => p.vx - q.vx);
      const strummer = side === "right" ? b : a;
      for (const h of hands) h.role = h === strummer ? "strum" : "fret";
    }
    const canPluck = (h) => h.role !== "fret";
    const canFret = (h) => h.role !== "strum";

    // palm mute: a closed fist on the strumming hand
    const muteNow = hands.some((h) => h.pose.fist && h.role !== "fret");
    if (muteNow && !this.palmMute) {
      this.palmMute = true;
      this.chokeAll();
      this.say("Palm mute on.");
    } else if (!muteNow && this.palmMute) {
      this.palmMute = false;
      this.say("Palm mute off.");
    }

    for (const h of hands) {
      if (canFret(h)) {
        this.chordGestures(h, nowMs, W, H);
        this.hornsGesture(h, nowMs);
      }
      this.pinchBend(h, nowMs, W, H, canPluck(h));
    }
    for (const h of hands) {
      if (canPluck(h) && !this.pinchState.get(h.id)?.active) this.strumAndPick(h, nowMs, dt, W, H);
    }
    // nobody pointing at the chord pad any more
    if (this.pad.cell !== -1 && nowMs - (this._padSeen || 0) > 200) {
      this.pad = { cell: -1, since: 0, done: false };
    }
    // drop state of hands that are gone
    const ids = new Set(hands.map((h) => h.id));
    for (const m of [this.countHold, this.hornsHold, this.pinchState]) {
      for (const id of [...m.keys()]) {
        if (!ids.has(id)) {
          if (m === this.pinchState && m.get(id)?.active) this.setBend(m.get(id).stringIdx, 0);
          m.delete(id);
        }
      }
    }
    if (this.tipState.size > 600) this.tipState.clear();
  }

  // ── gestures that pick chords ─────────────────────────────────────────
  chordGestures(h, nowMs, W, H) {
    const { pose, lm } = h;
    // chord pad: point at a cell along the top of the frame and hold
    const tip = lm[8];
    const cell = pose.pointing && tip.y < PAD_H ? padCell(visualX(tip.x, this.isMirrored()), PAD_CHORDS.length) : -1;
    if (cell >= 0) {
      this._padSeen = nowMs;
      if (this.pad.cell !== cell) this.pad = { cell, since: nowMs, done: false };
      else if (!this.pad.done && nowMs - this.pad.since >= PAD_DWELL_MS) {
        this.pad.done = true;
        const name = PAD_CHORDS[cell];
        if (name !== this.chord) {
          this.setChord(name);
          this.say(`Chord pad: ${name}`);
        }
      }
    }

    // finger count: raise two to five fingers (top of the frame when one
    // hand does everything, anywhere for the fretting hand)
    const raised = h.role === "fret" || lm[0].y < 0.35;
    const n = pose.count;
    if (raised && n >= 2 && n <= 5 && !pose.horns) {
      const hold = this.countHold.get(h.id);
      if (hold && hold.count === n) {
        if (nowMs - hold.since > 500 && !hold.done) {
          hold.done = true;
          const name = GESTURE_CHORDS[n - 2];
          if (name && name !== this.chord) {
            this.setChord(name);
            this.say(`Gesture: ${n} fingers, chord ${name}`);
          }
        }
      } else this.countHold.set(h.id, { count: n, since: nowMs, done: false });
    } else this.countHold.delete(h.id);
  }

  // "Rock on" held for half a second toggles rock mode.
  hornsGesture(h, nowMs) {
    if (!h.pose.horns) {
      this.hornsHold.delete(h.id);
      return;
    }
    const hold = this.hornsHold.get(h.id);
    if (!hold) {
      this.hornsHold.set(h.id, { since: nowMs, done: false });
    } else if (!hold.done && nowMs - hold.since > 500 && nowMs > this._hornsCool) {
      hold.done = true; // not again until the sign is released
      this._hornsCool = nowMs + 1500;
      this.toggleRock();
      this.say(this.rock ? "Rock mode on: power chords and overdrive." : "Rock mode off.");
    }
  }

  // ── pinch to pluck and bend ───────────────────────────────────────────
  pinchBend(h, nowMs, W, H, canPluck) {
    const { lm, pose } = h;
    const s = pose.s;
    const thumb = lm[4];
    const index = lm[8];
    const d = Math.hypot(thumb.x - index.x, thumb.y - index.y) / s;
    let st = this.pinchState.get(h.id);
    const px = ((thumb.x + index.x) / 2) * W;
    const py = ((thumb.y + index.y) / 2) * H;

    if (!st?.active) {
      if (!pose.pinch) return;
      // find the string being grabbed
      let si = -1;
      let best = 1e9;
      this.stringYs.forEach((sy, i) => {
        const dd = Math.abs(py - sy);
        if (dd < best) {
          best = dd;
          si = i;
        }
      });
      if (si < 0 || best > s * H * 0.45) return;
      st = { active: true, stringIdx: si, startY: py, cents: 0, x: px, y: py, since: nowMs };
      this.pinchState.set(h.id, st);
      if (canPluck) {
        this.lastPluckByString.set(si, nowMs);
        this.pluck(si, 0.75, "pinch", { vx: visualX(px / W, this.isMirrored()) });
      }
      return;
    }

    // release with hysteresis so a wobbling pinch does not chatter
    if (d > 0.5) {
      this.setBend(st.stringIdx, 0);
      st.active = false;
      this.pinchState.delete(h.id);
      return;
    }
    // raising the hand by about a hand-length bends two tones
    const cents = clamp(((st.startY - py) / (s * H * 1.1)) * 200, -60, 250);
    st.cents = cents;
    st.x = px;
    st.y = py;
    this.setBend(st.stringIdx, cents);
  }

  // ── strumming and picking ─────────────────────────────────────────────
  strumAndPick(h, nowMs, dt, W, H) {
    const s = h.pose.s;
    const minSpeed = 1.2 + this.sensitivity * 6;
    const k480 = 480 / H;
    const crossing = new Map(); // stringIdx -> {speed, dir, vx}

    for (const tip of TIPS) {
      const p = h.lm[tip];
      const y = p.y * H;
      const x = p.x * W;
      const key = h.id + ":" + tip;
      const prev = this.tipState.get(key);
      // speed in "pixels of a 480p frame per 33 ms": independent of the
      // camera frame rate and of the stage size
      const inst = prev ? (Math.abs(y - prev.y) * k480 * 33) / clamp(nowMs - prev.t, 8, 120) : 0;
      const vel = (prev?.vel ?? 0) * 0.6 + inst * 0.4;
      this.tipState.set(key, { y, x, t: nowMs, vel });
      if (!prev) continue;

      let nearSi = -1;
      let nearD = 1e9;
      this.stringYs.forEach((sy, si) => {
        const dd = Math.abs(y - sy);
        if (dd < nearD) {
          nearD = dd;
          nearSi = si;
        }
      });

      // finger-pick: dwell on a string, then lift
      const st = this.pickState.get(key);
      if (nearD < s * H * 0.045 && inst < 1.2) {
        if (!st || st.stringIdx !== nearSi) {
          this.pickState.set(key, { stringIdx: nearSi, sinceMs: nowMs, lastX: x, lifted: false });
        } else if (nowMs - st.sinceMs > 250) {
          // vibrato: resting on the string and wiggling sideways
          const dx = ((x - st.lastX) * 640) / W;
          if (Math.abs(dx) > 1.5) this.setVibrato(nearSi, clamp(dx * 3, -45, 45));
          st.lastX = x;
        }
      } else if (st && !st.lifted && inst >= 1.2) {
        st.lifted = true;
        const dwell = nowMs - st.sinceMs;
        if (dwell > 60 && dwell < 900) {
          const last = this.lastPluckByString.get(st.stringIdx) || 0;
          if (nowMs - last > 90) {
            this.lastPluckByString.set(st.stringIdx, nowMs);
            this.pluck(st.stringIdx, 0.85, "pick", { vx: visualX(x / W, this.isMirrored()) });
          }
        }
        this.pickState.delete(key);
      } else if (st && nearD > s * H * 0.08) {
        this.pickState.delete(key);
      }

      // strum crossing
      this.stringYs.forEach((sy, si) => {
        const crossed = (prev.y < sy && y >= sy) || (prev.y > sy && y <= sy);
        if (!crossed) return;
        const speed = Math.max(inst, vel);
        if (speed < minSpeed) return;
        const dir = y > prev.y ? "down" : "up";
        const cur = crossing.get(si);
        if (!cur || speed > cur.speed) crossing.set(si, { speed, dir, vx: visualX(x / W, this.isMirrored()) });
      });
    }

    // at most one pluck per string per hand per debounce window; a sweep
    // across several strings is spread over a few milliseconds
    const ordered = [...crossing.entries()].sort((a, b) => (a[1].dir === "up" ? b[0] - a[0] : a[0] - b[0]));
    ordered.forEach(([si, { speed, dir, vx }], i) => {
      const last = this.lastPluckByString.get(si) || 0;
      if (nowMs - last < 90) return;
      this.lastPluckByString.set(si, nowMs);
      const vel = Math.min(1, (speed / 22) * (dir === "up" ? 0.8 : 1));
      this.pluck(si, vel, dir, { delay: i * 0.006, vx });
    });
  }

  updateTrackingStatus(handCount) {
    const el = $("guitar-status");
    if (!el) return;
    if (handCount === -1) {
      if (this._lastStatus !== "idle") {
        el.textContent = "Waiting for hand… show your palm to the camera.";
        this._lastStatus = "idle";
      }
    } else if (
      this._lastStatus === undefined ||
      this._lastStatus === "idle" ||
      (this._lastStatus === "tracking" && handCount !== this._lastCount)
    ) {
      el.textContent = `Tracking ${handCount} hand${handCount > 1 ? "s" : ""}. Strum!`;
      this._lastStatus = "tracking";
    }
    this._lastCount = handCount;
  }

  // ── UI sync ───────────────────────────────────────────────────────────
  syncChordUI() {
    document.querySelectorAll(".chord-btn").forEach((b) => {
      const on = b.dataset.chord === this.chord;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
    });
    const more = $("chord-more");
    if (more) more.value = PAD_CHORDS.includes(this.chord) ? "" : this.chord;
  }

  syncControls() {
    const S = this.settings;
    const set = (id, v) => {
      const el = $(id);
      if (el) el.value = v;
    };
    set("voice-select", S.voice);
    set("capo-select", S.capo);
    set("strum-side", S.strumSide);
    set("guitar-reverb", Math.round(S.reverb * 100));
    set("guitar-drive", Math.round(S.drive * 100));
    set("guitar-top", Math.round(S.stringTop * 100));
    set("guitar-span", Math.round(S.stringSpan * 100));
    set("guitar-vol", Math.round(this.volume * 100));
    set("guitar-sens", Math.round(this.sensitivity * 100));
    set("metro-bpm", this.metroBpm);
    set("prog-beats", this.beatsPerChord);
    this.syncChordUI();
  }

  // ── drawing ───────────────────────────────────────────────────────────
  // Draw text that stays readable even though CSS mirrors the overlay.
  drawLabel(text, x, y, font, color, align = "left") {
    const ctx = this.ctx2d;
    ctx.save();
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.lineJoin = "round";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(0,0,0,0.6)"; // keeps text readable over any video
    if (this.isMirrored()) {
      ctx.translate(x, y);
      ctx.scale(-1, 1);
      ctx.strokeText(text, 0, 0);
      ctx.fillText(text, 0, 0);
    } else {
      ctx.strokeText(text, x, y);
      ctx.fillText(text, x, y);
    }
    ctx.restore();
  }

  // Canvas x for a spot fixed on the screen, given as pixels from the left
  // edge as the player sees it. The overlay is mirrored with the video, so
  // text anchors must be flipped to land where they are meant to.
  sx(px) {
    return this.isMirrored() ? this.canvas.width - px : px;
  }

  // x in canvas pixels for a position given as the player sees it (0..1)
  canvasX(vx) {
    return (this.isMirrored() ? 1 - vx : vx) * this.canvas.width;
  }

  drawPad(nowMs) {
    const ctx = this.ctx2d;
    const W = this.canvas.width;
    const padH = this.canvas.height * PAD_H;
    const P = palette();
    const n = PAD_CHORDS.length;
    ctx.fillStyle = "rgba(0,0,0,0.38)";
    ctx.fillRect(0, 0, W, padH);
    for (let i = 0; i < n; i++) {
      const a = this.canvasX(i / n);
      const b = this.canvasX((i + 1) / n);
      const x0 = Math.min(a, b);
      const w = Math.abs(b - a);
      const name = PAD_CHORDS[i];
      const active = name === this.chord;
      if (active) {
        ctx.fillStyle = `rgba(${P.accent},0.35)`;
        ctx.fillRect(x0, 0, w, padH);
      }
      if (this.pad.cell === i && !this.pad.done) {
        const t = clamp((nowMs - this.pad.since) / PAD_DWELL_MS, 0, 1);
        ctx.fillStyle = `rgba(${P.sulfur},0.6)`;
        ctx.fillRect(x0, padH - 5, w * t, 5);
      }
      ctx.strokeStyle = "rgba(255,255,255,0.18)";
      ctx.lineWidth = 1;
      ctx.strokeRect(x0 + 0.5, 0.5, w - 1, padH - 1);
      this.drawLabel(
        name,
        x0 + w / 2,
        padH / 2 + 5,
        `${active ? 700 : 500} 15px 'Martian Mono', 'IBM Plex Mono', monospace`,
        active ? `rgba(${P.sulfur},1)` : "rgba(255,255,255,0.85)",
        "center",
      );
    }
  }

  drawStrings(nowMs) {
    const ctx = this.ctx2d;
    const W = this.canvas.width;
    this.pluckFx = this.pluckFx.filter((f) => nowMs - f.t0 < 700);

    const P = palette();
    this.stringYs.forEach((y, i) => {
      const fx = this.pluckFx.find((f) => f.stringIdx === i);
      const dead = this.notes?.[i] === null || this.notes?.[i] === undefined;
      let amp = 0;
      if (fx && !fx.dead) {
        const t = (nowMs - fx.t0) / 700;
        amp = Math.sin(t * Math.PI * 14) * (1 - t) * (fx.muted ? 3 : 7);
      }
      const bend = this.stringBendCents(i);
      const lit = fx || bend;
      const grad = ctx.createLinearGradient(0, y - 8, 0, y + 8);
      const hot = lit ? (fx?.muted || fx?.dead ? `rgba(${P.danger},` : `rgba(${P.accent},`) : "rgba(255,255,255,";
      grad.addColorStop(0, hot + "0)");
      grad.addColorStop(0.5, hot + (lit ? 0.95 : dead ? 0.22 : 0.55) + ")");
      grad.addColorStop(1, hot + "0)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, y - 8, W, 16);

      ctx.strokeStyle = lit
        ? fx?.muted || fx?.dead ? `rgba(${P.danger},0.95)` : `rgba(${P.accent},0.95)`
        : dead ? "rgba(255,255,255,0.3)" : "rgba(255,255,255,0.75)";
      ctx.lineWidth = lit ? 2.4 : 1.4;
      ctx.beginPath();
      const bendPx = bend ? clamp(bend / 200, -0.4, 1.25) * -18 : 0;
      for (let x = 0; x <= W; x += 14) {
        const wob = amp ? Math.sin(x / 26 + nowMs / 30) * amp * (x / W) : 0;
        // a bent string bows upward in the middle
        const bow = bendPx * Math.sin((x / W) * Math.PI);
        const yy = y + wob + bow;
        x === 0 ? ctx.moveTo(x, yy) : ctx.lineTo(x, yy);
      }
      ctx.stroke();

      // string label: the note this string sounds in the current chord
      const label = dead ? "x" : noteName(this.notes[i]);
      this.drawLabel(label, this.sx(8), y - 6, "11px 'IBM Plex Mono', monospace", "rgba(255,255,255,0.75)");
    });
  }

  stringBendCents(i) {
    for (const st of this.pinchState.values()) {
      if (st.active && st.stringIdx === i) return st.cents;
    }
    return 0;
  }

  // chord badge, tracking dot, mode and timing badges
  drawOverlays(nowMs) {
    const ctx = this.ctx2d;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const P = palette();
    const padH = H * PAD_H;

    const flash = Math.max(0, 1 - (nowMs - this.chordFlash) / 500);
    this.drawLabel(
      this.chord + (this.rock ? " power" : "") + (this.settings.capo ? ` capo ${this.settings.capo}` : ""),
      this.sx(W - 14),
      this.stringYs[0] - 14,
      `700 ${22 + flash * 6}px 'IBM Plex Mono', monospace`,
      `rgba(${P.sulfur},${0.8 + flash * 0.2})`,
      "right",
    );

    const next = this.followProg ? this.nextProgChord() : null;
    if (next) {
      this.drawLabel(`Next: ${next}`, this.sx(W - 14), this.stringYs[0] - 42, "600 14px 'IBM Plex Mono', monospace", "rgba(255,255,255,0.85)", "right");
    }

    const seen = nowMs - (this._lastHandSeenMs || 0) < 400 && this.handsReady;
    ctx.beginPath();
    ctx.arc(this.sx(W - 18), padH + 16, 5, 0, Math.PI * 2);
    ctx.fillStyle = seen ? "rgba(52,211,153,0.95)" : this.handsReady ? "rgba(245,158,11,0.8)" : "rgba(100,116,139,0.6)";
    ctx.fill();

    let by = padH + 22;
    if (this.palmMute) {
      this.drawLabel("Palm mute", this.sx(10), by, "700 12px 'IBM Plex Mono', monospace", `rgba(${P.danger},0.95)`);
      by += 18;
    }
    if (this.rock) {
      this.drawLabel("Rock mode", this.sx(10), by, "700 12px 'IBM Plex Mono', monospace", `rgba(${P.sulfur},0.95)`);
      by += 18;
    }
    for (const h of this.liveHands) {
      if (h.role === "any") continue;
      const wx = h.lm[0].x * W;
      const wy = h.lm[0].y * H;
      this.drawLabel(h.role === "strum" ? "strum" : "fret", wx, Math.min(H - 8, wy + 22), "700 11px 'IBM Plex Mono', monospace", "rgba(255,255,255,0.8)", "center");
    }
    // bend readout next to the pinch point
    for (const st of this.pinchState.values()) {
      if (!st.active) continue;
      ctx.strokeStyle = `rgba(${P.sulfur},0.9)`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(st.x, st.startY);
      ctx.lineTo(st.x, st.y);
      ctx.stroke();
      const semi = st.cents / 100;
      this.drawLabel(`${semi >= 0 ? "+" : ""}${semi.toFixed(1)} st`, st.x + (this.isMirrored() ? -10 : 10), st.y, "700 13px 'IBM Plex Mono', monospace", `rgba(${P.sulfur},1)`);
    }
    // strum timing flash
    if (this.rhythmFlash && nowMs - this.rhythmFlash.t0 < 700) {
      const { off, t0 } = this.rhythmFlash;
      const ok = Math.abs(off) <= 110;
      const a = 1 - (nowMs - t0) / 700;
      this.drawLabel(
        `${off > 0 ? "+" : ""}${Math.round(off)} ms`,
        W / 2,
        padH + 28,
        "700 16px 'IBM Plex Mono', monospace",
        ok ? `rgba(52,211,153,${a})` : `rgba(${P.danger},${a})`,
        "center",
      );
    }
  }

  drawHands() {
    const ctx = this.ctx2d;
    const P = palette();
    const W = this.canvas.width;
    const H = this.canvas.height;
    const nowMs = performance.now();
    for (const h of this.liveHands) {
      const lm = h.lm;
      ctx.strokeStyle = `rgba(${P.accent},0.75)`;
      ctx.lineWidth = 2;
      for (const [a, b] of HAND_CONNECTIONS) {
        ctx.beginPath();
        ctx.moveTo(lm[a].x * W, lm[a].y * H);
        ctx.lineTo(lm[b].x * W, lm[b].y * H);
        ctx.stroke();
      }
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      for (const p of lm) {
        ctx.beginPath();
        ctx.arc(p.x * W, p.y * H, 3, 0, Math.PI * 2);
        ctx.fill();
      }
      for (const tip of TIPS) {
        const p = lm[tip];
        const x = p.x * W;
        const y = p.y * H;
        ctx.fillStyle = `rgba(${P.sulfur},0.95)`;
        ctx.beginPath();
        ctx.arc(x, y, 6, 0, Math.PI * 2);
        ctx.fill();
        const key = h.id + ":" + tip;
        let trail = this.trails.find((t) => t.key === key);
        if (!trail) {
          trail = { key, pts: [] };
          this.trails.push(trail);
        }
        trail.pts.push({ x, y, t: nowMs });
      }
    }
    const live = new Set();
    this.liveHands.forEach((h) => TIPS.forEach((tip) => live.add(h.id + ":" + tip)));
    this.trails = this.trails.filter((t) => live.has(t.key));
  }

  drawTrails(nowMs) {
    const ctx = this.ctx2d;
    const LIFE = 320;
    const P = palette();
    this.trails.forEach((trail) => {
      trail.pts = trail.pts.filter((p) => nowMs - p.t < LIFE);
      if (trail.pts.length < 2) return;
      ctx.lineWidth = 2.5;
      ctx.lineCap = "round";
      for (let i = 1; i < trail.pts.length; i++) {
        const a = trail.pts[i - 1];
        const b = trail.pts[i];
        ctx.strokeStyle = `rgba(${P.sulfur},${(1 - (nowMs - b.t) / LIFE) * 0.55})`;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    });
  }
}

function CHORDS_OK(name) {
  return !!chordNotes(name);
}

// Overlay colours come from the Element tokens, so they follow every palette.
// Returns "r,g,b" strings for building rgba() values on the canvas.
function palette() {
  const cs = getComputedStyle(document.documentElement);
  const rgb = (name, fallback) => {
    const hex = cs.getPropertyValue(name).trim();
    const m = /^#([0-9a-f]{6})$/i.exec(hex);
    if (!m) return fallback;
    const n = parseInt(m[1], 16);
    return [n >> 16, (n >> 8) & 255, n & 255].join(",");
  };
  return {
    accent: rgb("--nitrogen", "143,164,255"),
    danger: rgb("--oxygen", "255,97,112"),
    sulfur: rgb("--sulfur", "233,197,71"),
  };
}

const guitar = new AirGuitar();
window.AirGuitar = guitar;

// ── UI wiring ───────────────────────────────────────────────────────────
const on = (id, evt, fn) => $(id)?.addEventListener(evt, fn);

on("guitar-enable-btn", "click", () => {
  guitar.show();
  guitar.enable();
});
document.querySelectorAll(".chord-btn").forEach((btn) => {
  btn.addEventListener("click", () => guitar.setChord(btn.dataset.chord));
});
on("chord-more", "change", (e) => {
  if (e.target.value) guitar.setChord(e.target.value);
});
on("guitar-vol", "input", (e) => guitar.setVolume(e.target.value / 100));
on("guitar-sens", "input", (e) => guitar.setSensitivity(e.target.value / 100));
on("voice-select", "change", (e) => guitar.setVoice(e.target.value));
on("capo-select", "change", (e) => guitar.setCapo(e.target.value));
on("strum-side", "change", (e) => guitar.setStrumSide(e.target.value));
on("guitar-reverb", "input", (e) => guitar.setReverb(e.target.value / 100));
on("guitar-drive", "input", (e) => guitar.setDrive(e.target.value / 100));
on("guitar-top", "input", (e) => guitar.setStringArea({ top: e.target.value / 100 }));
on("guitar-span", "input", (e) => guitar.setStringArea({ span: e.target.value / 100 }));
on("rock-btn", "click", () => guitar.toggleRock());
on("metro-btn", "click", () => guitar.toggleMetronome());
on("metro-bpm", "change", (e) => guitar.setMetroBpm(parseInt(e.target.value) || 90));
on("prog-select", "change", (e) => guitar.setProgression(e.target.value));
on("prog-beats", "change", (e) => guitar.setBeatsPerChord(e.target.value));
on("prog-btn", "click", () => guitar.toggleFollow());
on("record-session-btn", "click", () => guitar.toggleRecord());
on("export-midi-btn", "click", () => guitar.exportMidi());
on("rhythm-reset-btn", "click", () => guitar.resetRhythm());
on("guitar-reset-btn", "click", () => {
  try {
    localStorage.removeItem(STORE_KEY);
  } catch (e) {
    /* storage blocked */
  }
  Object.assign(guitar.settings, DEFAULTS);
  guitar.volume = DEFAULTS.volume;
  guitar.sensitivity = DEFAULTS.sensitivity;
  guitar.metroBpm = DEFAULTS.bpm;
  guitar.beatsPerChord = DEFAULTS.beatsPerChord;
  guitar.applyFx();
  guitar.setChord(DEFAULTS.chord, { quiet: true });
  guitar.master && (guitar.master.gain.value = guitar.volume);
  guitar.syncControls();
  guitar.say("Settings reset.");
});

// Keyboard fallback, active only while the air guitar tab is showing.
document.addEventListener("keydown", (e) => {
  if (!guitar.visible || e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = e.target?.tagName;
  if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || e.target?.isContentEditable) return;
  if (guitar.audioCtx?.state === "suspended") guitar.audioCtx.resume().catch(() => {});
  if (/^[1-8]$/.test(e.key)) {
    guitar.setChord(PAD_CHORDS[+e.key - 1]);
    guitar.say(`Chord ${guitar.chord}`);
  } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    guitar.strum(e.key === "ArrowDown" ? "down" : "up", 0.8, 0.5, true);
  } else if (e.key.toLowerCase() === "r") {
    guitar.toggleRock();
    guitar.say(guitar.rock ? "Rock mode on." : "Rock mode off.");
  }
});

guitar.bindPointer();
guitar.syncControls();
guitar.setChord(guitar.chord, { quiet: true });
