/* ================================================================
   FULLSCREEN TIMER: presenter timer engine
   Spec: plans/08-fullscreen-timer.md
   - countdown that keeps going negative (overtime) and counts up
   - Web-Audio buzzer at time-up (no asset files), final-10s ticks
   - labelled segment sequences: "Talk 15" -> "Q&A 5", optional repeat
   - countdown | stopwatch, laps, +/- minute adjust while running
   - saved presets, a resumable session (survives a reload), wake lock
   - fullscreen, keyboard map, screen-reader announcements
   - a "last run" table (planned against real time) after each run
   - sequences can be shared as a link: ?s=Talk,15:00&s=Q%26A,05:00&auto=1&loop=1
   ================================================================ */

import { enter, flash, flip, roll, shake, tween } from "./motion-kit.js";

const STORAGE_KEY = "ft:v1";
const PRESETS_KEY = "ft:presets";
const SESSION_KEY = "ft:session";
const MAX_SECONDS = 99 * 3600;
const MAX_SEGMENTS = 24;
const MAX_USER_PRESETS = 12;
const SESSION_MAX_AGE_MS = 12 * 3600 * 1000;
const WARN_CHOICES = [10, 30, 60, 120, 300];
const MAX_RUN_ROWS = 60;
/* A pass through a segment shorter than this is a skip, not time spent. */
const MIN_RUN_SECONDS = 1;
/* The wall clock running this far ahead of the page clock means the computer slept. */
const SLEEP_GAP_MS = 2000;
/* Screen readers hear the remaining time at these marks only. */
const ANNOUNCE_MARKS = [300, 60, 30, 10];

const PRESETS = [
  {
    id: "talk15-qna5",
    name: "Talk 15 + Q&A 5",
    segments: [
      { label: "Talk", seconds: 900 },
      { label: "Q&A", seconds: 300 },
    ],
  },
  {
    id: "talk10-qna5",
    name: "Talk 10 + Q&A 5",
    segments: [
      { label: "Talk", seconds: 600 },
      { label: "Q&A", seconds: 300 },
    ],
  },
  {
    id: "talk20-qna10",
    name: "Talk 20 + Q&A 10",
    segments: [
      { label: "Talk", seconds: 1200 },
      { label: "Q&A", seconds: 600 },
    ],
  },
  {
    id: "keynote45",
    name: "Keynote 45",
    segments: [{ label: "Keynote", seconds: 2700 }],
  },
  {
    id: "defense45-qna15",
    name: "Defense 45 + Q&A 15",
    segments: [
      { label: "Defense", seconds: 2700 },
      { label: "Q&A", seconds: 900 },
    ],
  },
  {
    id: "lightning5",
    name: "Lightning 5",
    segments: [{ label: "Lightning talk", seconds: 300 }],
  },
  {
    id: "poster3",
    name: "Poster 3",
    segments: [{ label: "Poster pitch", seconds: 180 }],
  },
  {
    id: "pomodoro25",
    name: "Pomodoro 25 + 5",
    segments: [
      { label: "Focus", seconds: 1500 },
      { label: "Break", seconds: 300 },
    ],
    opts: { autoAdvance: true, loop: true },
  },
  {
    id: "pomodoro50",
    name: "Pomodoro 50 + 10",
    segments: [
      { label: "Focus", seconds: 3000 },
      { label: "Break", seconds: 600 },
    ],
    opts: { autoAdvance: true, loop: true },
  },
  {
    id: "standup15",
    name: "Stand-up 15",
    segments: [{ label: "Stand-up", seconds: 900 }],
  },
  {
    id: "exam3h",
    name: "Exam 3 h",
    segments: [{ label: "Exam", seconds: 10800 }],
  },
];

const DEFAULT_CONFIG = {
  segments: PRESETS[0].segments.map((s) => ({ ...s })),
  sound: true,
  ticks: true,
  autoAdvance: false,
  loop: false,
  warnAt: 10,
  volume: 90,
  mode: "countdown",
};

/* ---------------------------------------------------------------- */
/* Pure helpers (unit-tested through the DOM harness in Playwright)  */
/* ---------------------------------------------------------------- */

/** Parse "15" (minutes), "15:00", "1:02:03"; null when invalid. */
export function parseTime(raw) {
  if (typeof raw !== "string") return null;
  const text = raw.trim().replace(/\s+/g, "");
  if (!text) return null;

  if (text.includes(":")) {
    const parts = text.split(":");
    if (parts.length < 2 || parts.length > 3) return null;
    let total = 0;
    for (const part of parts) {
      if (!/^\d{1,3}$/.test(part)) return null;
      total = total * 60 + Number(part);
    }
    return total > MAX_SECONDS ? null : total;
  }

  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) return null;
  const total = Math.round(parseFloat(text) * 60);
  return total > MAX_SECONDS ? null : total;
}

/** "MM:SS" or "H:MM:SS" for a non-negative number of seconds. */
export function formatClock(seconds) {
  const s = Math.max(0, Math.floor(seconds + 1e-9));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Clock text plus overtime/warning flags for a countdown or stopwatch. */
export function computeDisplay(mode, segmentSeconds, elapsed, warnAt = 10) {
  if (mode === "stopwatch") {
    return { text: formatClock(elapsed), overtime: false, warning: false };
  }
  const remaining = segmentSeconds - elapsed;
  if (remaining >= 0) {
    return {
      text: formatClock(Math.ceil(remaining)),
      overtime: false,
      warning: remaining <= warnAt,
    };
  }
  return {
    text: `-${formatClock(Math.floor(-remaining))}`,
    overtime: true,
    warning: false,
  };
}

/**
 * Where an auto-advancing sequence stands `elapsed` seconds after segment
 * `index` started. Overshoot is carried into the next segment, so a late
 * timer tick never makes the sequence drift. `passed` lists what finished.
 */
export function settleSequence(lengths, index, elapsed, loop) {
  const passed = [];
  let i = index;
  let t = elapsed;
  const cycle = lengths.reduce((a, b) => a + b, 0);
  while (t >= lengths[i]) {
    if (i === lengths.length - 1 && !loop) break;
    if (passed.length >= MAX_RUN_ROWS && i === 0) t %= cycle; // many cycles late
    if (t < lengths[i]) break;
    t -= lengths[i];
    passed.push(i);
    i = (i + 1) % lengths.length;
  }
  return { index: i, elapsed: t, passed };
}

/** Signed difference between real and planned time: "+0:12", "-1:05", "0:00". */
export function formatDelta(seconds) {
  const s = Math.round(seconds);
  const a = Math.abs(s);
  const text = `${Math.floor(a / 60)}:${String(a % 60).padStart(2, "0")}`;
  return s > 0 ? `+${text}` : s < 0 ? `-${text}` : text;
}

/** A shareable query string for a sequence, and back. */
export function sequenceToQuery(segments, opts = {}) {
  const parts = segments.map(
    (s) => `s=${encodeURIComponent(s.label.trim() || "Untitled")},${formatClock(s.seconds)}`,
  );
  if (opts.autoAdvance) parts.push("auto=1");
  if (opts.autoAdvance && opts.loop) parts.push("loop=1");
  return parts.join("&");
}

export function sequenceFromQuery(query) {
  const params = new URLSearchParams(query);
  const segments = params
    .getAll("s")
    .slice(0, MAX_SEGMENTS)
    .map((raw) => {
      const at = raw.lastIndexOf(",");
      const seconds = parseTime(at < 0 ? raw : raw.slice(at + 1));
      if (!seconds) return null;
      return { label: (at < 0 ? "" : raw.slice(0, at)).trim().slice(0, 60) || "Untitled", seconds };
    })
    .filter(Boolean);
  if (!segments.length) return null;
  const loop = params.get("loop") === "1";
  return { segments, autoAdvance: loop || params.get("auto") === "1", loop };
}

/** Wall-clock time of day, locale style ("14:35" or "2:35 PM"). */
function clockTime(epochMs) {
  try {
    return new Date(epochMs).toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
    });
  } catch (error) {
    const d = new Date(epochMs);
    return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
}

/** Spoken form of a duration: "5 minutes", "30 seconds", "1 minute 30 seconds". */
function spokenDuration(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  const parts = [];
  if (m) parts.push(`${m} minute${m === 1 ? "" : "s"}`);
  if (r || !m) parts.push(`${r} second${r === 1 ? "" : "s"}`);
  return parts.join(" ");
}

/* ---------------------------------------------------------------- */
/* Audio (Web Audio only, lazily created after a user gesture)       */
/* ---------------------------------------------------------------- */

class Buzzer {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.volume = 0.9;
  }

  /** Must be called from a user gesture; safe to call repeatedly. */
  unlock() {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    if (!this.ctx) {
      try {
        this.ctx = new Ctor();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.volume;
        this.master.connect(this.ctx.destination);
      } catch (error) {
        this.ctx = null;
        return null;
      }
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setVolume(value) {
    this.volume = Math.min(Math.max(value, 0), 1);
    if (this.master) this.master.gain.value = this.volume;
  }

  /** Release the audio device (page is closing). */
  dispose() {
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
      this.master = null;
    }
  }

  /** One enveloped tone. `at` is a small offset from "now" (never negative). */
  tone({ freq, duration, at = 0, type = "square", gain = 0.2 }) {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const start = ctx.currentTime + Math.max(0, at);
    const osc = ctx.createOscillator();
    const envelope = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.exponentialRampToValueAtTime(gain, start + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(envelope);
    envelope.connect(this.master);
    osc.start(start);
    osc.stop(start + duration + 0.03);
    osc.onended = () => {
      osc.disconnect();
      envelope.disconnect();
    };
  }

  /** Three-beep "time is up" alarm. */
  timeUp() {
    if (!this.ctx) return;
    for (let i = 0; i < 3; i += 1) {
      const at = i * 0.27;
      this.tone({ freq: 880, duration: 0.19, at, type: "square", gain: 0.22 });
      this.tone({
        freq: 659.25,
        duration: 0.19,
        at,
        type: "triangle",
        gain: 0.14,
      });
    }
  }

  /** Short blip for the final ten seconds. */
  tick() {
    if (!this.ctx) return;
    this.tone({
      freq: 1244.5,
      duration: 0.045,
      at: 0,
      type: "square",
      gain: 0.07,
    });
  }

  /** Soft two-note chime when a segment advances. */
  chime() {
    if (!this.ctx) return;
    this.tone({
      freq: 784,
      duration: 0.14,
      at: 0,
      type: "triangle",
      gain: 0.12,
    });
    this.tone({
      freq: 1046.5,
      duration: 0.2,
      at: 0.14,
      type: "triangle",
      gain: 0.12,
    });
  }
}

/* ---------------------------------------------------------------- */
/* Storage helpers (every call survives disabled storage)            */
/* ---------------------------------------------------------------- */

function readJson(key) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    return null;
  }
}

function writeJson(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    /* storage disabled or full: the timer keeps working without saving */
  }
}

function removeKey(key) {
  try {
    window.localStorage.removeItem(key);
  } catch (error) {
    /* ignore */
  }
}

/** Keep only well-formed segments from untrusted stored data. */
function cleanSegments(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((s) => s && typeof s.label === "string")
    .map((s) => ({
      label: String(s.label).slice(0, 60),
      seconds: Number.isFinite(s.seconds)
        ? Math.min(Math.max(Math.round(s.seconds), 1), MAX_SECONDS)
        : 300,
    }))
    .slice(0, MAX_SEGMENTS);
}

/**
 * A steady tick that keeps its pace in a hidden tab. Browsers slow a page's
 * own timers to one a second, later one a minute, but not a worker's.
 */
class Ticker {
  constructor(onTick, ms) {
    this.onTick = onTick;
    this.ms = ms;
    this.worker = null;
    this.timer = null;
  }

  start() {
    if (this.worker || this.timer) return;
    try {
      const url = URL.createObjectURL(
        new Blob([`setInterval(() => postMessage(0), ${this.ms});`], {
          type: "text/javascript",
        }),
      );
      this.worker = new Worker(url);
      URL.revokeObjectURL(url);
      this.worker.onmessage = () => this.onTick();
      this.worker.onerror = () => {
        this.stop();
        this.timer = window.setInterval(this.onTick, this.ms);
      };
    } catch (error) {
      this.worker = null;
      this.timer = window.setInterval(this.onTick, this.ms);
    }
  }

  stop() {
    this.worker?.terminate();
    this.worker = null;
    window.clearInterval(this.timer);
    this.timer = null;
  }
}

/* ---------------------------------------------------------------- */
/* Engine                                                            */
/* ---------------------------------------------------------------- */

class FullscreenTimer {
  constructor() {
    const $ = (id) => document.getElementById(id);
    this.el = {
      main: $("ft-main"),
      setup: $("ft-setup"),
      segList: $("ft-seg-list"),
      presets: $("ft-presets"),
      add: $("ft-add-seg"),
      start: $("ft-start"),
      status: $("ft-status"),
      summary: $("ft-summary"),
      optSound: $("ft-opt-sound"),
      optTicks: $("ft-opt-ticks"),
      optAuto: $("ft-opt-auto"),
      optLoop: $("ft-opt-loop"),
      optWarn: $("ft-opt-warn"),
      optVolume: $("ft-opt-volume"),
      testSound: $("ft-test-sound"),
      saveForm: $("ft-save-form"),
      presetName: $("ft-preset-name"),
      resume: $("ft-resume"),
      resumeText: $("ft-resume-text"),
      resumeBtn: $("ft-resume-btn"),
      discardBtn: $("ft-discard-btn"),
      copyLink: $("ft-copy-link"),
      run: $("ft-run"),
      runNote: $("ft-run-note"),
      runBody: $("ft-run-body"),
      runUse: $("ft-run-use"),
      runCopy: $("ft-run-copy"),
      runClose: $("ft-run-close"),
      stage: $("ft-stage"),
      segName: $("ft-seg-name"),
      segIndex: $("ft-seg-index"),
      clock: $("ft-clock"),
      progress: $("ft-progress-bar"),
      ends: $("ft-ends"),
      nextLabel: $("ft-next-label"),
      laps: $("ft-laps"),
      lapList: $("ft-lap-list"),
      copyLaps: $("ft-copy-laps"),
      live: $("ft-live"),
      playpause: $("ft-playpause"),
      next: $("ft-next-btn"),
      prev: $("ft-prev-btn"),
      reset: $("ft-reset-btn"),
      minus: $("ft-minus-btn"),
      plus: $("ft-plus-btn"),
      lap: $("ft-lap-btn"),
      mode: $("ft-mode-btn"),
      fullscreen: $("ft-fs-btn"),
      mute: $("ft-mute-btn"),
      exit: $("ft-exit-btn"),
    };

    this.config = this.loadConfig();
    this.segments = this.config.segments;
    this.opts = {
      sound: this.config.sound,
      ticks: this.config.ticks,
      autoAdvance: this.config.autoAdvance,
      loop: this.config.loop,
      warnAt: this.config.warnAt,
      volume: this.config.volume,
    };
    this.mode = this.config.mode;
    this.userPresets = this.loadUserPresets();

    this.index = 0; // selected row in setup, current segment while running
    this.phase = "idle"; // idle | running | paused
    this.elapsedBefore = 0;
    this.startedAt = 0;
    this.adjust = []; // per-segment seconds added with the +/- buttons
    this.laps = [];
    this.buzzed = new Set();
    this.announced = new Set();
    this.lastTickSecond = null;
    this.runLog = []; // {index, label, planned, took} for each segment left
    this.rafId = null;
    this.ticker = new Ticker(() => this.onTick(), 200);
    this.tickCount = 0;
    this.lastWall = null; // [Date.now(), performance.now()] at the last tick
    this.rollNext = false; // the next clock change is a jump, not a second
    this.bar = { target: 0, from: 0, mix: 1, stop: null };
    this.segKeys = new WeakMap(); // segment object -> row key, for flip()
    this.nextKey = 1;
    this.hideChromeId = null;
    this.flashId = null;
    this.announceId = null;
    this.wakeLock = null;
    this.lastClockText = "";
    this.lastProgressPercent = -1;
    this.lastStageSignature = "";
    this.lastEndsText = "";
    this.returnFocus = null;
    this.baseTitle = document.title;

    this.audio = new Buzzer();
    this.audio.setVolume(this.opts.volume / 100);

    this.loopFrame = this.loopFrame.bind(this);
    this.onKeyDown = this.onKeyDown.bind(this);
    this.onKeyUp = this.onKeyUp.bind(this);
    this.onPointerMove = this.onPointerMove.bind(this);

    this.loadFromLink();
    this.buildPresets();
    this.renderSegments();
    this.syncOptions();
    this.renderSummary();
    this.syncModeButton();
    this.syncMuteButton();
    this.syncTransport();
    this.renderResume();
    this.bindEvents();
  }

  /* ── config ─────────────────────────────────────────────────── */

  loadConfig() {
    const parsed = readJson(STORAGE_KEY);
    if (!parsed || typeof parsed !== "object") {
      return structuredClone(DEFAULT_CONFIG);
    }
    const segments = cleanSegments(parsed.segments);
    return {
      segments: segments.length
        ? segments
        : structuredClone(DEFAULT_CONFIG.segments),
      sound: parsed.sound !== false,
      ticks: parsed.ticks !== false,
      autoAdvance: parsed.autoAdvance === true,
      loop: parsed.loop === true,
      warnAt: WARN_CHOICES.includes(parsed.warnAt)
        ? parsed.warnAt
        : DEFAULT_CONFIG.warnAt,
      volume: Number.isFinite(parsed.volume)
        ? Math.min(Math.max(Math.round(parsed.volume), 0), 100)
        : DEFAULT_CONFIG.volume,
      mode: parsed.mode === "stopwatch" ? "stopwatch" : "countdown",
    };
  }

  /** A sequence in the address replaces the saved one on screen only. */
  loadFromLink() {
    const shared = sequenceFromQuery(window.location.search);
    if (!shared) return;
    this.fromLink = true;
    this.segments = shared.segments;
    this.opts.autoAdvance = shared.autoAdvance;
    this.opts.loop = shared.loop;
    this.setStatus("Sequence loaded from the link. Your own saved sequence is kept until you change something.");
  }

  saveConfig() {
    if (this.fromLink) {
      // From here on it is this visitor's sequence: a reload must not undo edits.
      this.fromLink = false;
      window.history.replaceState(null, "", window.location.pathname + window.location.hash);
    }
    writeJson(STORAGE_KEY, {
      segments: this.segments,
      sound: this.opts.sound,
      ticks: this.opts.ticks,
      autoAdvance: this.opts.autoAdvance,
      loop: this.opts.loop,
      warnAt: this.opts.warnAt,
      volume: this.opts.volume,
      mode: this.mode,
    });
  }

  loadUserPresets() {
    const raw = readJson(PRESETS_KEY);
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((p) => p && typeof p.name === "string")
      .map((p) => ({
        id: String(p.id || p.name),
        name: p.name.slice(0, 40),
        segments: cleanSegments(p.segments),
        opts: {
          autoAdvance: p.opts?.autoAdvance === true,
          loop: p.opts?.loop === true,
        },
      }))
      .filter((p) => p.segments.length)
      .slice(0, MAX_USER_PRESETS);
  }

  saveUserPresets() {
    writeJson(PRESETS_KEY, this.userPresets);
  }

  /* ── presets ────────────────────────────────────────────────── */

  buildPresets() {
    this.el.presets.textContent = "";
    for (const preset of PRESETS) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ft-preset";
      button.dataset.preset = preset.id;
      button.textContent = preset.name;
      button.addEventListener("click", () => this.applyPreset(preset));
      this.el.presets.appendChild(button);
    }
    for (const preset of this.userPresets) {
      const wrap = document.createElement("span");
      wrap.className = "ft-preset-own";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ft-preset";
      button.dataset.preset = preset.id;
      button.textContent = preset.name;
      button.addEventListener("click", () => this.applyPreset(preset));
      const del = document.createElement("button");
      del.type = "button";
      del.className = "ft-preset-del";
      del.setAttribute("aria-label", `Delete preset ${preset.name}`);
      del.title = `Delete preset ${preset.name}`;
      del.innerHTML = `<i data-lucide="x" aria-hidden="true"></i>`;
      del.addEventListener("click", () => this.deleteUserPreset(preset.id));
      wrap.append(button, del);
      this.el.presets.appendChild(wrap);
    }
    this.refreshIcons();
  }

  applyPreset(preset) {
    this.segments = preset.segments.map((s) => ({ ...s }));
    this.index = 0;
    let note = "";
    if (preset.opts) {
      this.opts.autoAdvance = preset.opts.autoAdvance === true;
      this.opts.loop = preset.opts.loop === true;
      this.syncOptions();
      if (this.opts.autoAdvance) note = " (auto-advance on)";
      if (this.opts.loop) note = " (auto-advance and repeat on)";
    }
    this.changeRows();
    this.renderSummary();
    this.saveConfig();
    this.setStatus(`Preset loaded: ${preset.name}${note}`);
  }

  saveCurrentAsPreset(name) {
    const clean = name.trim().slice(0, 40);
    if (!clean) {
      this.setStatus("Type a name for the preset first.");
      shake(this.el.presetName);
      this.el.presetName.focus();
      return;
    }
    if (this.userPresets.length >= MAX_USER_PRESETS) {
      this.setStatus(
        `You can keep ${MAX_USER_PRESETS} presets. Delete one to save another.`,
      );
      return;
    }
    const entry = {
      id: `u-${Date.now().toString(36)}`,
      name: clean,
      segments: this.segments.map((s) => ({ ...s })),
      opts: { autoAdvance: this.opts.autoAdvance, loop: this.opts.loop },
    };
    // Same name replaces the older preset instead of duplicating it.
    this.userPresets = this.userPresets.filter(
      (p) => p.name.toLowerCase() !== clean.toLowerCase(),
    );
    this.userPresets.push(entry);
    this.saveUserPresets();
    this.buildPresets();
    enter(this.el.presets.lastElementChild, { y: 8 });
    this.el.presetName.value = "";
    this.setStatus(`Saved preset: ${clean}`);
  }

  deleteUserPreset(id) {
    const gone = this.userPresets.find((p) => p.id === id);
    this.userPresets = this.userPresets.filter((p) => p.id !== id);
    this.saveUserPresets();
    this.buildPresets();
    this.setStatus(gone ? `Deleted preset: ${gone.name}` : "Preset deleted");
  }

  /* ── setup rendering ────────────────────────────────────────── */

  /** Redraw the rows and let each one travel to its new place. */
  changeRows() {
    flip(() => this.el.segList.children, () => this.renderSegments(), {
      key: (row) => row.dataset.key,
    });
  }

  renderSegments() {
    this.el.segList.textContent = "";
    this.segments.forEach((segment, i) => {
      const row = document.createElement("div");
      row.className = `ft-seg-row${i === this.index ? " is-selected" : ""}`;
      row.dataset.index = String(i);
      if (!this.segKeys.has(segment)) this.segKeys.set(segment, String(this.nextKey++));
      row.dataset.key = this.segKeys.get(segment);

      const chip = document.createElement("span");
      chip.className = "ft-seg-chip";
      chip.textContent = String(i + 1);

      const label = document.createElement("input");
      label.type = "text";
      label.className = "ft-seg-label";
      label.value = segment.label;
      label.maxLength = 60;
      label.setAttribute("aria-label", `Segment ${i + 1} label`);
      label.addEventListener("input", () => {
        segment.label = label.value;
        this.renderSummary();
        this.saveConfig();
      });
      label.addEventListener("focus", () => this.selectRow(i));

      const time = document.createElement("input");
      time.type = "text";
      time.className = "ft-seg-time";
      time.value = formatClock(segment.seconds);
      time.inputMode = "numeric";
      time.setAttribute("aria-label", `Segment ${i + 1} duration (MM:SS)`);
      time.addEventListener("input", () => {
        const parsed = parseTime(time.value);
        const valid = parsed !== null && parsed >= 1;
        time.classList.toggle("is-invalid", !valid);
        time.setAttribute("aria-invalid", String(!valid));
        if (valid) {
          segment.seconds = parsed;
          this.renderSummary();
          this.saveConfig();
        }
      });
      time.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        event.preventDefault();
        const step = event.shiftKey ? 10 : 60;
        const delta = event.key === "ArrowUp" ? step : -step;
        segment.seconds = Math.min(
          Math.max(segment.seconds + delta, 1),
          MAX_SECONDS,
        );
        time.value = formatClock(segment.seconds);
        time.classList.remove("is-invalid");
        time.removeAttribute("aria-invalid");
        time.select();
        this.renderSummary();
        this.saveConfig();
      });
      time.addEventListener("focus", () => {
        this.selectRow(i);
        time.select();
      });
      time.addEventListener("blur", () => {
        time.classList.remove("is-invalid");
        time.removeAttribute("aria-invalid");
        time.value = formatClock(segment.seconds);
      });

      const actions = document.createElement("div");
      actions.className = "ft-seg-actions";
      actions.appendChild(
        this.makeIconButton(
          "play",
          `Start the timer at segment ${i + 1}`,
          () => this.startSession(i),
        ),
      );
      actions.appendChild(
        this.makeIconButton(
          "chevron-up",
          `Move segment ${i + 1} up`,
          () => this.moveSegment(i, -1),
          i === 0,
        ),
      );
      actions.appendChild(
        this.makeIconButton(
          "chevron-down",
          `Move segment ${i + 1} down`,
          () => this.moveSegment(i, 1),
          i === this.segments.length - 1,
        ),
      );
      actions.appendChild(
        this.makeIconButton(
          "copy",
          `Duplicate segment ${i + 1}`,
          () => this.duplicateSegment(i),
          this.segments.length >= MAX_SEGMENTS,
        ),
      );
      actions.appendChild(
        this.makeIconButton(
          "trash-2",
          `Delete segment ${i + 1}`,
          () => this.removeSegment(i),
          this.segments.length === 1,
          "is-danger",
        ),
      );

      row.append(chip, label, time, actions);
      row.addEventListener("click", () => this.selectRow(i));
      this.el.segList.appendChild(row);
    });
    this.el.add.disabled = this.segments.length >= MAX_SEGMENTS;
    this.refreshIcons();
  }

  refreshIcons() {
    if (window.lucide && typeof window.lucide.createIcons === "function") {
      window.lucide.createIcons();
    }
  }

  makeIconButton(icon, label, onClick, disabled = false, extraClass = "") {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `ft-icon-btn ${extraClass}`.trim();
    button.title = label;
    button.setAttribute("aria-label", label);
    button.disabled = disabled;
    button.innerHTML = `<i data-lucide="${icon}" aria-hidden="true"></i>`;
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      onClick();
    });
    return button;
  }

  selectRow(i) {
    if (i < 0 || i >= this.segments.length) return;
    if (i === this.index && this.el.segList.children[i]?.classList.contains("is-selected")) {
      return;
    }
    this.index = i;
    [...this.el.segList.children].forEach((row, rowIndex) => {
      row.classList.toggle("is-selected", rowIndex === i);
    });
  }

  moveSegment(i, delta) {
    const target = i + delta;
    if (target < 0 || target >= this.segments.length) return;
    const [moved] = this.segments.splice(i, 1);
    this.segments.splice(target, 0, moved);
    this.index = target;
    this.changeRows();
    this.renderSummary();
    this.saveConfig();
    this.focusRowButton(target, `Move segment ${target + 1} ${delta < 0 ? "up" : "down"}`);
  }

  /** Keep keyboard focus on the moved row so repeated moves keep working. */
  focusRowButton(rowIndex, label) {
    const row = this.el.segList.children[rowIndex];
    if (!row) return;
    const button =
      row.querySelector(`.ft-icon-btn[aria-label="${label}"]:not(:disabled)`) ||
      row.querySelector(".ft-icon-btn:not(:disabled)");
    if (button) button.focus();
  }

  duplicateSegment(i) {
    if (this.segments.length >= MAX_SEGMENTS) return;
    const source = this.segments[i];
    this.segments.splice(i + 1, 0, { ...source });
    this.index = i + 1;
    this.changeRows();
    this.renderSummary();
    this.saveConfig();
    this.setStatus(`Duplicated segment ${i + 1}`);
  }

  removeSegment(i) {
    if (this.segments.length === 1) return;
    this.segments.splice(i, 1);
    this.index = Math.min(this.index, this.segments.length - 1);
    this.changeRows();
    this.renderSummary();
    this.saveConfig();
    this.setStatus(`Deleted segment ${i + 1}`);
    const row = this.el.segList.children[this.index];
    const target = row && row.querySelector(".ft-seg-label");
    if (target) target.focus();
  }

  addSegment() {
    if (this.segments.length >= MAX_SEGMENTS) return;
    this.segments.push({
      label: `Segment ${this.segments.length + 1}`,
      seconds: 300,
    });
    this.index = this.segments.length - 1;
    this.changeRows();
    this.renderSummary();
    this.saveConfig();
    const lastRow = this.el.segList.querySelector(
      ".ft-seg-row:last-child .ft-seg-label",
    );
    if (lastRow) {
      lastRow.focus();
      lastRow.select();
    }
  }

  totalSeconds() {
    return this.segments.reduce((sum, segment) => sum + segment.seconds, 0);
  }

  renderSummary() {
    const count = this.segments.length;
    const parts = this.segments.map(
      (segment) =>
        `${segment.label || "Untitled"} ${formatClock(segment.seconds)}`,
    );
    const tail = this.totalSeconds() > 0 && this.opts.loop && this.opts.autoAdvance
      ? ", repeats"
      : "";
    if (!this.summaryParts) {
      const line = document.createElement("div");
      const total = document.createElement("div");
      total.className = "ft-summary-total";
      const strong = document.createElement("strong");
      const rest = document.createElement("span");
      total.append(strong, rest);
      this.el.summary.replaceChildren(line, total);
      this.summaryParts = { line, strong, rest };
    }
    const { line, strong, rest } = this.summaryParts;
    line.textContent = parts.join("  →  ");
    roll(strong, `Total ${formatClock(this.totalSeconds())}`);
    rest.textContent = ` · ${count} segment${count === 1 ? "" : "s"}${tail}`;
  }

  syncOptions() {
    this.el.optSound.checked = this.opts.sound;
    this.el.optTicks.checked = this.opts.ticks;
    this.el.optAuto.checked = this.opts.autoAdvance;
    this.el.optLoop.checked = this.opts.loop;
    this.el.optWarn.value = String(this.opts.warnAt);
    this.el.optVolume.value = String(this.opts.volume);
    this.el.optVolume.setAttribute("aria-valuetext", `${this.opts.volume} percent`);
    this.renderSummary();
  }

  setStatus(text) {
    this.el.status.textContent = text;
  }

  /* ── events ─────────────────────────────────────────────────── */

  bindEvents() {
    this.el.add.addEventListener("click", () => this.addSegment());
    this.el.start.addEventListener("click", () => this.startSession());
    this.el.saveForm.addEventListener("submit", (event) => {
      event.preventDefault();
      this.saveCurrentAsPreset(this.el.presetName.value);
    });
    this.el.optSound.addEventListener("change", () => {
      this.opts.sound = this.el.optSound.checked;
      if (this.opts.sound) this.audio.unlock();
      this.syncMuteButton();
      this.saveConfig();
    });
    this.el.optTicks.addEventListener("change", () => {
      this.opts.ticks = this.el.optTicks.checked;
      this.saveConfig();
    });
    this.el.optAuto.addEventListener("change", () => {
      this.opts.autoAdvance = this.el.optAuto.checked;
      this.renderSummary();
      this.saveConfig();
    });
    this.el.optLoop.addEventListener("change", () => {
      this.opts.loop = this.el.optLoop.checked;
      if (this.opts.loop && !this.opts.autoAdvance) {
        this.opts.autoAdvance = true;
        this.el.optAuto.checked = true;
        this.setStatus("Auto-advance turned on, because repeating needs it.");
      }
      this.renderSummary();
      this.saveConfig();
    });
    this.el.optWarn.addEventListener("change", () => {
      const value = Number(this.el.optWarn.value);
      this.opts.warnAt = WARN_CHOICES.includes(value) ? value : 10;
      this.lastClockText = "";
      this.saveConfig();
    });
    this.el.optVolume.addEventListener("input", () => {
      this.opts.volume = Number(this.el.optVolume.value);
      this.audio.setVolume(this.opts.volume / 100);
      this.el.optVolume.setAttribute("aria-valuetext", `${this.opts.volume} percent`);
      this.saveConfig();
    });
    this.el.testSound.addEventListener("click", () => {
      if (!this.audio.unlock()) {
        this.setStatus("This browser cannot play the buzzer.");
        return;
      }
      if (this.opts.volume === 0) {
        this.setStatus("The buzzer volume is at zero.");
        return;
      }
      this.audio.timeUp();
      this.setStatus(
        this.opts.sound
          ? "Playing test beeps."
          : "Playing test beeps. The buzzer option is off, so the timer will stay silent.",
      );
    });

    this.el.copyLink.addEventListener("click", () => this.copyLink());
    this.el.runUse.addEventListener("click", () => this.useRunTimes());
    this.el.runCopy.addEventListener("click", () => this.copyRun());
    this.el.runClose.addEventListener("click", () => {
      this.el.run.hidden = true;
      this.el.start.focus();
    });

    this.el.resumeBtn.addEventListener("click", () => this.resumeSession());
    this.el.discardBtn.addEventListener("click", () => {
      this.clearSession();
      this.renderResume();
      this.el.start.focus();
    });

    this.el.playpause.addEventListener("click", () => this.togglePlay());
    this.el.next.addEventListener("click", () =>
      this.advance(1, { manual: true }),
    );
    this.el.prev.addEventListener("click", () =>
      this.advance(-1, { manual: true }),
    );
    this.el.reset.addEventListener("click", () => this.resetSegment());
    this.el.minus.addEventListener("click", () => this.adjustTime(-60));
    this.el.plus.addEventListener("click", () => this.adjustTime(60));
    this.el.lap.addEventListener("click", () => this.addLap());
    this.el.copyLaps.addEventListener("click", () => this.copyLaps());
    this.el.mode.addEventListener("click", () => this.toggleMode());
    this.el.fullscreen.addEventListener("click", () => this.toggleFullscreen());
    this.el.mute.addEventListener("click", () => this.toggleMute());
    this.el.exit.addEventListener("click", () => this.exitStage());

    document.addEventListener("keydown", this.onKeyDown);
    document.addEventListener("keyup", this.onKeyUp);
    document.addEventListener("fullscreenchange", () =>
      this.syncFullscreenButton(),
    );
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && this.phase === "running") {
        // The browser drops a wake lock when the tab is hidden: take it again.
        this.requestWakeLock();
        this.renderStage(performance.now());
      }
    });
    // Remember where the timer was so a reload or a closed tab can resume.
    window.addEventListener("pagehide", () => {
      this.saveSession();
      this.audio.dispose();
    });

    this.el.stage.addEventListener("pointermove", this.onPointerMove);
    this.el.stage.addEventListener("pointerdown", this.onPointerMove);
    this.el.stage.addEventListener("focusin", this.onPointerMove);
  }

  onPointerMove() {
    this.showChrome();
  }

  showChrome() {
    this.el.stage.classList.remove("is-chrome-hidden");
    if (
      this.phase !== "running" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    window.clearTimeout(this.hideChromeId);
    this.hideChromeId = window.setTimeout(() => {
      if (this.phase === "running") {
        this.el.stage.classList.add("is-chrome-hidden");
      }
    }, 4000);
  }

  stageOpen() {
    return !this.el.stage.hidden;
  }

  onKeyDown(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target;
    const typing =
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable);
    if (typing) return;
    const stage = this.stageOpen();
    const onControl = Boolean(
      target && target.closest && target.closest("button, a, summary"),
    );

    switch (event.key) {
      case " ":
      case "Spacebar":
        // In setup a focused button or link keeps its own Space behaviour.
        if (!stage && onControl) return;
        // Over the stage, Space is always play/pause, even on a button.
        event.preventDefault();
        this.togglePlay();
        break;
      case "n":
      case "N":
        if (stage) this.advance(1, { manual: true });
        break;
      case "b":
      case "B":
        if (stage) this.advance(-1, { manual: true });
        break;
      case "r":
      case "R":
        if (stage) this.resetSegment();
        break;
      case "l":
      case "L":
        if (stage) this.addLap();
        break;
      case "s":
      case "S":
        if (stage) this.toggleMode();
        break;
      case "f":
      case "F":
        if (stage) this.toggleFullscreen();
        break;
      case "m":
      case "M":
        if (stage) this.toggleMute();
        break;
      case "+":
      case "=":
        if (stage) this.adjustTime(60);
        break;
      case "-":
      case "_":
        if (stage) this.adjustTime(-60);
        break;
      case "ArrowUp":
      case "ArrowDown":
        if (stage) {
          event.preventDefault();
          const step = event.shiftKey ? 10 : 60;
          this.adjustTime(event.key === "ArrowUp" ? step : -step);
        }
        break;
      case "Escape":
        if (stage && !document.fullscreenElement) this.exitStage();
        break;
      default:
        break;
    }
  }

  /** A handled Space must not also click the focused button on key release. */
  onKeyUp(event) {
    if (
      (event.key === " " || event.key === "Spacebar") &&
      this.stageOpen() &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      const target = event.target;
      if (target && target.closest && target.closest("button")) {
        event.preventDefault();
      }
    }
  }

  /* ── runtime ────────────────────────────────────────────────── */

  elapsedSeconds(now = performance.now()) {
    const base = this.elapsedBefore;
    if (this.phase !== "running") return base;
    // A frame's timestamp can be a little older than startedAt; without the
    // floor, that frame would show one second more than the segment has.
    return base + Math.max(0, now - this.startedAt) / 1000;
  }

  currentSegment() {
    return this.segments[this.index];
  }

  /** Length of a segment including +/- minute adjustments made this run. */
  segSeconds(i = this.index) {
    const segment = this.segments[i];
    if (!segment) return 0;
    return Math.max(1, segment.seconds + (this.adjust[i] || 0));
  }

  startSession(fromIndex = 0) {
    this.audio.unlock();
    this.index = Math.min(Math.max(fromIndex, 0), this.segments.length - 1);
    this.buzzed.clear();
    this.announced.clear();
    this.adjust = [];
    this.laps = [];
    this.runLog = [];
    this.el.run.hidden = true;
    this.renderLaps();
    this.elapsedBefore = 0;
    this.startedAt = performance.now();
    this.phase = "running";
    this.lastTickSecond = null;
    this.openStage();
    this.startLoops();
    this.requestWakeLock();
    this.syncTransport();
    this.renderStage();
    this.setStatus("");
    this.announce(`${this.currentSegment().label} started`);
    this.showChrome();
    this.saveSession();
  }

  openStage() {
    this.returnFocus = document.activeElement;
    this.el.stage.hidden = false;
    document.body.classList.add("ft-locked");
    this.setBackgroundInert(true);
    this.lastStageSignature = "";
    this.lastEndsText = "";
    this.bar.stop?.();
    this.bar.mix = 1;
    this.el.playpause.focus({ preventScroll: true });
    enter([this.el.segName, this.el.clock], { y: 18, stagger: 60 });
  }

  setBackgroundInert(on) {
    const targets = [
      document.getElementById("navbar-container"),
      this.el.main,
      document.querySelector("footer"),
    ];
    for (const node of targets) {
      if (!node) continue;
      if (on) node.setAttribute("inert", "");
      else node.removeAttribute("inert");
    }
  }

  togglePlay() {
    if (this.phase === "idle") {
      this.startSession();
      return;
    }
    if (this.phase === "running") {
      this.elapsedBefore = this.elapsedSeconds();
      this.phase = "paused";
      this.releaseWakeLock();
      this.stopLoops();
      this.syncTransport();
      this.announce("Timer paused");
      this.el.stage.classList.remove("is-chrome-hidden");
      this.renderStage();
      this.saveSession();
      return;
    }
    this.audio.unlock();
    this.startedAt = performance.now();
    this.phase = "running";
    this.lastTickSecond = null;
    this.startLoops();
    this.requestWakeLock();
    this.syncTransport();
    this.announce("Timer resumed");
    this.showChrome();
    this.saveSession();
  }

  resetSegment() {
    if (this.phase === "idle") return;
    this.jump();
    this.elapsedBefore = 0;
    this.startedAt = performance.now();
    this.buzzed.delete(this.index);
    this.dropAnnounced(this.index);
    this.lastTickSecond = null;
    if (this.phase === "running") {
      this.startLoops();
    }
    this.renderStage();
    this.announce("Segment reset");
    this.saveSession();
  }

  /** Forget spoken marks for a segment so they can be said again. */
  dropAnnounced(index) {
    for (const key of [...this.announced]) {
      if (key.startsWith(`${index}:`)) this.announced.delete(key);
    }
  }

  /** The clock and the bar are about to jump: show the way there. */
  jump() {
    this.rollNext = true;
    const { bar } = this;
    bar.stop?.();
    bar.from = this.shownProgress();
    bar.stop = tween(0, 1, (mix) => {
      bar.mix = mix;
      this.paintBar();
    }, { duration: 450 });
  }

  /** Note how long the segment being left really took. */
  logRun(index, took) {
    if (took < MIN_RUN_SECONDS) return;
    this.runLog.push({
      index,
      label: this.segments[index].label || "Untitled",
      planned: this.segSeconds(index),
      took,
    });
    if (this.runLog.length > MAX_RUN_ROWS) this.runLog.shift();
  }

  /** Move to a segment by index, `carry` seconds into it. */
  goTo(target, { manual = false, carry = 0, now = performance.now() } = {}) {
    if (target < 0 || target >= this.segments.length) return false;
    const direction = Math.sign(target - this.index) || 1;
    this.jump();
    this.index = target;
    this.elapsedBefore = carry;
    this.startedAt = now;
    this.buzzed.delete(this.index);
    this.dropAnnounced(this.index);
    this.lastTickSecond = null;
    if (manual && this.opts.sound) this.audio.chime();
    this.renderStage(now);
    enter([this.el.segName, this.el.segIndex], { x: 36 * direction, y: 0, stagger: 50 });
    if (this.phase === "running") this.showChrome();
    this.saveSession();
    return true;
  }

  advance(direction, { manual = false } = {}) {
    if (this.phase === "idle") return;
    const target = this.index + direction;
    if (target < 0 || target >= this.segments.length) {
      this.announce(direction > 0 ? "This is the last segment" : "This is the first segment");
      return;
    }
    this.logRun(this.index, this.elapsedSeconds());
    this.goTo(target, { manual });
    const segment = this.currentSegment();
    this.announce(
      `${direction > 0 ? "Next" : "Previous"} segment: ${segment.label} ${formatClock(this.segSeconds())}`,
    );
  }

  /** Add or remove seconds on the current segment for this run only. */
  adjustTime(delta) {
    if (this.phase === "idle") return;
    const before = this.segSeconds();
    const next = Math.min(Math.max(before + delta, 1), MAX_SECONDS);
    this.adjust[this.index] = (this.adjust[this.index] || 0) + (next - before);
    // A segment pushed back above zero may buzz again when it ends.
    if (this.elapsedSeconds() < next) this.buzzed.delete(this.index);
    this.dropAnnounced(this.index);
    this.lastClockText = "";
    this.lastEndsText = "";
    this.jump();
    this.renderStage();
    this.announce(
      `${delta > 0 ? "Added" : "Removed"} ${spokenDuration(Math.abs(next - before))}. Segment is now ${formatClock(next)}.`,
    );
    this.saveSession();
  }

  addLap() {
    if (this.phase === "idle") return;
    const elapsed = this.elapsedSeconds();
    const previous = this.laps.length ? this.laps[this.laps.length - 1] : null;
    const lap = {
      n: this.laps.length + 1,
      label: this.currentSegment().label || "Untitled",
      segment: this.index,
      at: elapsed,
      // Split is measured inside the same segment only.
      split:
        previous && previous.segment === this.index ? elapsed - previous.at : elapsed,
    };
    this.laps.push(lap);
    this.renderLaps();
    enter(this.el.lapList.firstElementChild, { y: -10 });
    this.announce(`Lap ${lap.n}, ${lap.label} ${formatClock(lap.at)}`);
    this.saveSession();
  }

  renderLaps() {
    const list = this.el.lapList;
    list.textContent = "";
    this.el.laps.hidden = this.laps.length === 0;
    // Newest first, five shown; every lap is kept for Copy laps.
    [...this.laps]
      .slice(-5)
      .reverse()
      .forEach((lap) => {
        const item = document.createElement("li");
        item.value = lap.n;
        const name = document.createElement("span");
        name.className = "ft-lap-name";
        name.textContent = lap.label;
        const at = document.createElement("span");
        at.className = "ft-lap-time";
        at.textContent = formatClock(lap.at);
        const split = document.createElement("span");
        split.className = "ft-lap-split";
        split.textContent = `+${formatClock(lap.split)}`;
        item.append(name, at, split);
        list.appendChild(item);
      });
  }

  async copyLaps() {
    if (!this.laps.length) return;
    const text = this.laps
      .map(
        (lap) =>
          `${lap.n}\t${lap.label}\t${formatClock(lap.at)}\t+${formatClock(lap.split)}`,
      )
      .join("\n");
    try {
      await navigator.clipboard.writeText(`Lap\tSegment\tTime\tSplit\n${text}`);
      this.announce("Laps copied");
      this.el.copyLaps.textContent = "Copied";
    } catch (error) {
      this.announce("Copying is not allowed here");
      this.el.copyLaps.textContent = "Copy failed";
    }
    window.setTimeout(() => {
      this.el.copyLaps.textContent = "Copy laps";
    }, 1800);
  }

  handleTimeUp(now) {
    this.el.stage.classList.add("is-flash");
    if (this.opts.sound) this.audio.timeUp();
    window.clearTimeout(this.flashId);
    this.flashId = window.setTimeout(
      () => this.el.stage.classList.remove("is-flash"),
      1000,
    );
    const segment = this.currentSegment();
    const last = this.index >= this.segments.length - 1;
    if (this.opts.autoAdvance && (!last || this.opts.loop)) {
      // The tick that notices zero may be late (hidden tab, sleep): the time
      // past zero belongs to the next segment, or the ones after it.
      const lengths = this.segments.map((_, i) => this.segSeconds(i));
      const next = settleSequence(lengths, this.index, this.elapsedSeconds(now), this.opts.loop);
      for (const i of next.passed) this.logRun(i, lengths[i]);
      this.goTo(next.index, { carry: next.elapsed, now });
      this.announce(
        `${segment.label} finished. ${this.currentSegment().label} started, ${formatClock(this.segSeconds())}`,
      );
    } else {
      this.announce(`${segment.label} finished. Now over time.`);
    }
    this.renderStage(now);
  }

  toggleMode() {
    this.mode = this.mode === "countdown" ? "stopwatch" : "countdown";
    this.lastTickSecond = null;
    this.lastClockText = "";
    this.lastEndsText = "";
    this.syncModeButton();
    this.jump();
    this.renderStage();
    this.saveConfig();
    this.saveSession();
    this.announce(
      this.mode === "countdown" ? "Countdown mode" : "Stopwatch mode",
    );
  }

  syncModeButton() {
    const label = this.mode === "countdown" ? "Countdown (S)" : "Stopwatch (S)";
    this.el.mode.title = label;
    this.el.mode.setAttribute("aria-label", label);
    const text = this.el.mode.querySelector("span");
    if (text)
      text.textContent = this.mode === "countdown" ? "Countdown" : "Stopwatch";
  }

  toggleMute() {
    this.opts.sound = !this.opts.sound;
    this.el.optSound.checked = this.opts.sound;
    if (this.opts.sound) this.audio.unlock();
    this.syncMuteButton();
    this.saveConfig();
    this.announce(this.opts.sound ? "Sound on" : "Sound off");
  }

  /** Swap the icon inside a stage button (lucide replaces <i> with <svg>). */
  setButtonIcon(button, name) {
    const holder = button.querySelector("i, svg");
    if (!holder) return;
    if (holder.tagName === "I") {
      holder.setAttribute("data-lucide", name);
    } else {
      const i = document.createElement("i");
      i.setAttribute("data-lucide", name);
      i.setAttribute("aria-hidden", "true");
      holder.replaceWith(i);
    }
    this.refreshIcons();
  }

  syncMuteButton() {
    const label = this.opts.sound ? "Mute (M)" : "Unmute (M)";
    this.el.mute.title = label;
    this.el.mute.setAttribute("aria-label", label);
    this.el.mute.setAttribute("aria-pressed", String(!this.opts.sound));
    this.setButtonIcon(this.el.mute, this.opts.sound ? "volume-2" : "volume-x");
  }

  syncTransport() {
    const running = this.phase === "running";
    const label = running ? "Pause (Space)" : "Start (Space)";
    this.el.playpause.title = label;
    this.el.playpause.setAttribute("aria-label", label);
    this.el.playpause.setAttribute("aria-pressed", String(running));
    this.setButtonIcon(this.el.playpause, running ? "pause" : "play");
    const text = this.el.playpause.querySelector("span");
    if (text) text.textContent = running ? "Pause" : "Start";
  }

  async toggleFullscreen() {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch (error) {
      /* denied or unsupported (headless): the stage stays windowed */
    }
    this.syncFullscreenButton();
  }

  syncFullscreenButton() {
    const active = Boolean(document.fullscreenElement);
    const label = active ? "Exit fullscreen (F)" : "Fullscreen (F)";
    this.el.fullscreen.title = label;
    this.el.fullscreen.setAttribute("aria-label", label);
    this.el.fullscreen.setAttribute("aria-pressed", String(active));
    this.setButtonIcon(this.el.fullscreen, active ? "minimize" : "maximize");
  }

  exitStage() {
    if (this.phase === "idle") return;
    const lapCount = this.laps.length;
    this.logRun(this.index, this.elapsedSeconds());
    this.stopLoops();
    this.releaseWakeLock();
    window.clearTimeout(this.flashId);
    this.el.stage.classList.remove("is-flash", "is-chrome-hidden");
    this.el.stage.hidden = true;
    document.body.classList.remove("ft-locked");
    this.setBackgroundInert(false);
    document.title = this.baseTitle;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    this.phase = "idle";
    this.elapsedBefore = 0;
    this.buzzed.clear();
    this.announced.clear();
    this.index = Math.min(this.index, this.segments.length - 1);
    this.clearSession();
    this.syncTransport();
    this.renderSegments();
    this.renderResume();
    this.renderRun();
    this.setStatus(
      lapCount
        ? `Timer stopped. ${lapCount} lap${lapCount === 1 ? "" : "s"} recorded.`
        : "Timer stopped. Adjust the sequence and start again.",
    );
    this.announce("Timer stopped");
    const prior = this.returnFocus;
    const back =
      prior && document.contains(prior) && prior.getClientRects().length
        ? prior
        : this.el.start;
    back.focus({ preventScroll: true });
  }

  /* ── last run: planned against real time ────────────────────── */

  renderRun() {
    const log = this.runLog;
    this.el.run.hidden = log.length === 0;
    if (!log.length) return;
    const took = log.reduce((sum, r) => sum + r.took, 0);
    const planned = log.reduce((sum, r) => sum + r.planned, 0);
    const diff = Math.round(took) - Math.round(planned);
    this.el.runNote.textContent = `You used ${formatClock(Math.round(took))} of ${formatClock(planned)} planned${
      diff === 0 ? ", exactly on time" : `, ${spokenDuration(Math.abs(diff))} ${diff > 0 ? "over" : "under"}`
    }.`;
    // Bars share one scale, so their lengths can be compared between rows.
    const scale = Math.max(...log.map((r) => Math.max(r.planned, r.took)));
    const bars = [];
    this.el.runBody.replaceChildren(
      ...log.map((r) => {
        const tr = document.createElement("tr");
        const cell = (text, cls = "") => {
          const td = document.createElement("td");
          td.textContent = text;
          td.className = cls;
          return td;
        };
        const over = Math.round(r.took) > r.planned;
        const chart = cell("", "ft-run-chart");
        const track = document.createElement("div");
        track.className = "ft-run-track";
        track.setAttribute("aria-hidden", "true");
        const fill = document.createElement("i");
        fill.className = over ? "is-over" : "";
        const mark = document.createElement("b");
        mark.style.left = `${(r.planned / scale) * 100}%`;
        track.append(fill, mark);
        chart.append(track);
        bars.push([fill, (r.took / scale) * 100]);
        const name = document.createElement("th");
        name.scope = "row";
        name.textContent = r.label;
        tr.append(
          name,
          chart,
          cell(formatClock(r.planned), "ft-run-num"),
          cell(formatClock(Math.round(r.took)), "ft-run-num"),
          cell(formatDelta(Math.round(r.took) - r.planned), `ft-run-num${over ? " is-over" : ""}`),
        );
        return tr;
      }),
    );
    tween(0, 1, (k) => {
      for (const [fill, width] of bars) fill.style.width = `${width * k}%`;
    }, { duration: 700 });
    // Pausing over a repeat makes "the" real time of a segment ambiguous.
    this.el.runUse.hidden = new Set(log.map((r) => r.index)).size !== log.length;
  }

  /** Copy the real times into the sequence, so the plan matches a rehearsal. */
  useRunTimes() {
    const rows = [];
    for (const r of this.runLog) {
      const segment = this.segments[r.index];
      if (!segment) continue;
      segment.seconds = Math.min(Math.max(Math.round(r.took), 1), MAX_SECONDS);
      rows.push(r.index);
    }
    this.renderSegments();
    this.renderSummary();
    this.saveConfig();
    flash(rows.map((i) => this.el.segList.children[i]?.querySelector(".ft-seg-time")));
    this.setStatus("The sequence now uses the times from your last run.");
  }

  async copyRun() {
    const lines = this.runLog.map((r) =>
      [r.label, formatClock(r.planned), formatClock(Math.round(r.took)), formatDelta(Math.round(r.took) - r.planned)].join("\t"),
    );
    await this.copyText(["Segment\tPlanned\tTook\tDifference", ...lines].join("\n"), this.el.runCopy, "Run times copied.");
  }

  async copyLink() {
    const url = `${window.location.origin}${window.location.pathname}?${sequenceToQuery(this.segments, this.opts)}`;
    await this.copyText(url, this.el.copyLink, "Link copied. It opens this page with the same sequence.");
  }

  async copyText(text, button, done) {
    const label = button.querySelector("span") || button;
    button.dataset.label ||= label.textContent;
    try {
      await navigator.clipboard.writeText(text);
      this.setStatus(done);
      label.textContent = "Copied";
    } catch (error) {
      this.setStatus("Copying is not allowed here.");
      label.textContent = "Copy failed";
    }
    window.clearTimeout(this.copyId);
    this.copyId = window.setTimeout(() => {
      label.textContent = button.dataset.label;
    }, 1800);
  }

  /* ── session persistence ────────────────────────────────────── */

  saveSession() {
    if (this.phase === "idle") {
      this.clearSession();
      return;
    }
    writeJson(SESSION_KEY, {
      v: 1,
      savedAt: Date.now(),
      phase: this.phase,
      index: this.index,
      elapsed: this.elapsedSeconds(),
      mode: this.mode,
      segments: this.segments,
      adjust: this.adjust,
      laps: this.laps,
      buzzed: [...this.buzzed],
      run: this.runLog,
    });
  }

  clearSession() {
    removeKey(SESSION_KEY);
  }

  loadSession() {
    const raw = readJson(SESSION_KEY);
    if (!raw || raw.v !== 1 || !Number.isFinite(raw.savedAt)) return null;
    if (Date.now() - raw.savedAt > SESSION_MAX_AGE_MS) return null;
    const segments = cleanSegments(raw.segments);
    if (!segments.length) return null;
    const index = Number.isInteger(raw.index)
      ? Math.min(Math.max(raw.index, 0), segments.length - 1)
      : 0;
    const adjust = Array.isArray(raw.adjust)
      ? segments.map((_, i) => (Number.isFinite(raw.adjust[i]) ? raw.adjust[i] : 0))
      : [];
    const running = raw.phase === "running";
    const mode = raw.mode === "stopwatch" ? "stopwatch" : "countdown";
    const run = Array.isArray(raw.run)
      ? raw.run
          .filter(
            (r) =>
              r &&
              Number.isInteger(r.index) &&
              segments[r.index] &&
              Number.isFinite(r.planned) &&
              Number.isFinite(r.took) &&
              typeof r.label === "string",
          )
          .map((r) => ({ index: r.index, label: r.label.slice(0, 60), planned: r.planned, took: r.took }))
          .slice(-MAX_RUN_ROWS)
      : [];
    let at = index;
    let elapsed =
      (Number.isFinite(raw.elapsed) ? Math.max(raw.elapsed, 0) : 0) +
      (running ? (Date.now() - raw.savedAt) / 1000 : 0);
    if (running && mode === "countdown" && this.opts.autoAdvance) {
      // The sequence kept going while the page was closed.
      const lengths = segments.map((s, i) => Math.max(1, s.seconds + (adjust[i] || 0)));
      const next = settleSequence(lengths, index, elapsed, this.opts.loop);
      for (const i of next.passed) {
        run.push({ index: i, label: segments[i].label || "Untitled", planned: lengths[i], took: lengths[i] });
      }
      at = next.index;
      elapsed = next.elapsed;
    }
    const laps = Array.isArray(raw.laps)
      ? raw.laps
          .filter(
            (l) =>
              l &&
              Number.isFinite(l.n) &&
              Number.isFinite(l.at) &&
              Number.isFinite(l.split) &&
              typeof l.label === "string",
          )
          .map((l) => ({
            n: l.n,
            label: l.label.slice(0, 60),
            segment: Number.isInteger(l.segment) ? l.segment : 0,
            at: l.at,
            split: l.split,
          }))
          .slice(-200)
      : [];
    return {
      segments,
      index: at,
      adjust,
      running,
      elapsed,
      laps,
      mode,
      run: run.slice(-MAX_RUN_ROWS),
      buzzed: Array.isArray(raw.buzzed) ? raw.buzzed.filter(Number.isInteger) : [],
    };
  }

  renderResume() {
    const session = this.loadSession();
    this.el.resume.hidden = !session;
    if (!session) return;
    const segment = session.segments[session.index];
    const length = Math.max(
      1,
      segment.seconds + (session.adjust[session.index] || 0),
    );
    const remaining = length - session.elapsed;
    const state =
      session.mode === "stopwatch"
        ? `${formatClock(session.elapsed)} elapsed`
        : remaining >= 0
          ? `${formatClock(Math.ceil(remaining))} left`
          : `${formatClock(Math.floor(-remaining))} over time`;
    const how = session.running ? "was running" : "was paused";
    this.el.resumeText.textContent = `An unfinished timer ${how}: ${segment.label || "Untitled"}, segment ${session.index + 1} of ${session.segments.length}, ${state}.`;
  }

  resumeSession() {
    const session = this.loadSession();
    if (!session) {
      this.renderResume();
      return;
    }
    this.audio.unlock();
    this.segments = session.segments;
    this.adjust = session.adjust;
    this.laps = session.laps;
    this.runLog = session.run;
    this.el.run.hidden = true;
    this.mode = session.mode;
    this.index = session.index;
    this.buzzed = new Set(session.buzzed);
    this.announced.clear();
    this.elapsedBefore = session.elapsed;
    // Segments that already ran out while the page was closed stay quiet.
    if (
      this.mode === "countdown" &&
      this.segSeconds() - this.elapsedBefore <= 0
    ) {
      this.buzzed.add(this.index);
    }
    this.syncModeButton();
    this.renderSegments();
    this.renderSummary();
    this.renderLaps();
    this.phase = session.running ? "running" : "paused";
    this.startedAt = performance.now();
    this.lastTickSecond = null;
    this.openStage();
    if (session.running) {
      this.startLoops();
      this.requestWakeLock();
    }
    this.syncTransport();
    this.renderStage();
    this.announce(session.running ? "Timer resumed" : "Timer restored, paused");
    this.showChrome();
    this.saveSession();
  }

  /* ── loops ──────────────────────────────────────────────────── */

  startLoops() {
    if (this.rafId === null) {
      this.rafId = window.requestAnimationFrame(this.loopFrame);
    }
    this.lastWall = null;
    this.ticker.start();
  }

  stopLoops() {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.ticker.stop();
    window.clearTimeout(this.hideChromeId);
  }

  /** Five times a second, also while the tab is hidden and frames stop. */
  onTick() {
    if (this.phase !== "running") return;
    this.catchUpAfterSleep();
    const now = performance.now();
    this.checkTimeUp(now);
    if (document.hidden) this.renderStage(now); // the tab title keeps counting
    this.tickCount += 1;
    // Cheap insurance: keep the saved session fresh for reloads.
    if (this.tickCount % 5 === 0) this.saveSession();
  }

  /**
   * performance.now() stands still while some computers sleep. The talk or
   * exam does not, so add the time the wall clock says has passed.
   */
  catchUpAfterSleep() {
    const wall = Date.now();
    const page = performance.now();
    if (this.lastWall) {
      const gap = wall - this.lastWall[0] - (page - this.lastWall[1]);
      if (gap > SLEEP_GAP_MS) this.startedAt -= gap;
    }
    this.lastWall = [wall, page];
  }

  loopFrame(now) {
    this.rafId = window.requestAnimationFrame(this.loopFrame);
    this.checkTimeUp(now);
    this.renderStage(now);
  }

  checkTimeUp(now) {
    const segment = this.currentSegment();
    if (!segment || this.mode !== "countdown") return;
    const remaining = this.segSeconds() - this.elapsedSeconds(now);
    if (remaining <= 0) {
      if (!this.buzzed.has(this.index)) {
        this.buzzed.add(this.index);
        this.handleTimeUp(now);
      }
      return;
    }
    this.announceRemaining(remaining);
    if (this.opts.ticks && remaining <= 10) {
      const second = Math.ceil(remaining);
      if (second !== this.lastTickSecond) {
        this.lastTickSecond = second;
        if (second >= 1 && second <= 10 && this.opts.sound) this.audio.tick();
      }
    }
  }

  /** Speak the remaining time at a few marks, never every second. */
  announceRemaining(remaining) {
    const total = this.segSeconds();
    for (const mark of ANNOUNCE_MARKS) {
      const key = `${this.index}:${mark}`;
      if (this.announced.has(key)) continue;
      if (remaining <= mark) {
        this.announced.add(key);
        // A mark longer than the segment, or already passed by a big jump,
        // is silently recorded so it does not fire late.
        if (mark < total && mark - remaining < 3) {
          this.announce(`${spokenDuration(mark)} left`);
        }
      }
    }
  }

  renderStage(now = performance.now()) {
    const segment = this.currentSegment();
    if (!segment) return;
    const elapsed = this.elapsedSeconds(now);
    const length = this.segSeconds();
    const display = computeDisplay(this.mode, length, elapsed, this.opts.warnAt);

    this.renderClock(display);

    // Static text only changes on segment or option changes, so it is not
    // rewritten on every animation frame.
    const nextSegment = this.segments[this.index + 1];
    const signature = [
      this.index,
      segment.label,
      length,
      this.segments.length,
      nextSegment ? `${nextSegment.label}|${this.segSeconds(this.index + 1)}` : "",
      this.opts.loop && this.opts.autoAdvance ? "loop" : "",
    ].join("~");
    if (signature !== this.lastStageSignature) {
      this.lastStageSignature = signature;
      this.el.segName.textContent = segment.label || "Untitled segment";
      this.el.segIndex.textContent = `Segment ${this.index + 1} of ${this.segments.length}`;
      this.el.nextLabel.textContent = nextSegment
        ? `Next: ${nextSegment.label || "Untitled"} · ${formatClock(this.segSeconds(this.index + 1))}`
        : this.segments.length > 1
          ? this.opts.loop && this.opts.autoAdvance
            ? `Last segment. Then back to ${this.segments[0].label || "the first segment"}.`
            : "Last segment"
          : "";
    }

    let progress;
    if (this.mode === "stopwatch") {
      progress = (elapsed % 60) / 60;
    } else {
      progress = Math.min(elapsed / Math.max(length, 1), 1);
    }
    this.bar.target = progress;
    this.paintBar();
    const percent = Math.round(progress * 100);
    if (percent !== this.lastProgressPercent) {
      this.lastProgressPercent = percent;
      const bar = this.el.progress.closest(".ft-progress");
      if (bar) bar.setAttribute("aria-valuenow", String(percent));
    }
    this.el.stage.classList.toggle("is-overtime", display.overtime);
    this.renderEnds(now, elapsed, length);

    if (this.phase === "running") {
      document.title = `${display.text} ${segment.label || "Timer"} | Fullscreen timer`;
    } else if (this.phase === "paused") {
      document.title = `Paused ${display.text} | Fullscreen timer`;
    }
  }

  /** Bar position on screen: the true one, or on its way there after a jump. */
  shownProgress() {
    const { target, from, mix } = this.bar;
    return from + (target - from) * mix;
  }

  paintBar() {
    this.el.progress.style.width = `${(this.shownProgress() * 100).toFixed(2)}%`;
  }

  /** "Ends at 14:35" style line, rewritten only when its text changes. */
  renderEnds(now, elapsed, length) {
    let text = "";
    if (this.phase === "paused") {
      text = "Paused";
    } else if (this.mode === "countdown") {
      const remaining = length - elapsed;
      if (remaining < 0) {
        text = `Over time by ${formatClock(Math.floor(-remaining))}`;
      } else {
        const wall = Date.now() + remaining * 1000;
        text = `Segment ends ${clockTime(wall)}`;
        if (this.index < this.segments.length - 1) {
          let rest = remaining;
          for (let i = this.index + 1; i < this.segments.length; i += 1) {
            rest += this.segSeconds(i);
          }
          text += ` · sequence ends ${clockTime(Date.now() + rest * 1000)}`;
        }
      }
    } else {
      text = `Started ${clockTime(Date.now() - elapsed * 1000)}`;
    }
    if (text !== this.lastEndsText) {
      this.lastEndsText = text;
      this.el.ends.textContent = text;
    }
  }

  renderClock(display) {
    const signature = `${display.text}|${display.overtime}|${display.warning}`;
    if (signature === this.lastClockText) return;
    this.lastClockText = signature;
    // Plain text each second; a jump (next segment, one minute more) rolls.
    if (this.rollNext) roll(this.el.clock, display.text);
    else this.el.clock.textContent = display.text;
    this.rollNext = false;
    this.el.clock.classList.toggle("is-overtime", display.overtime);
    this.el.clock.classList.toggle(
      "is-warning",
      display.warning && !display.overtime,
    );
  }

  announce(text) {
    if (!this.el.live) return;
    this.el.live.textContent = "";
    window.clearTimeout(this.announceId);
    this.announceId = window.setTimeout(() => {
      this.el.live.textContent = text;
    }, 30);
  }

  /* ── wake lock ──────────────────────────────────────────────── */

  async requestWakeLock() {
    try {
      if ("wakeLock" in navigator && !this.wakeLock) {
        const lock = await navigator.wakeLock.request("screen");
        lock.addEventListener("release", () => {
          if (this.wakeLock === lock) this.wakeLock = null;
        });
        // The user may have paused while the request was pending.
        if (this.phase !== "running") {
          lock.release().catch(() => {});
        } else {
          this.wakeLock = lock;
        }
      }
    } catch (error) {
      /* not supported / denied: ignore */
    }
  }

  async releaseWakeLock() {
    const lock = this.wakeLock;
    this.wakeLock = null;
    try {
      if (lock) await lock.release();
    } catch (error) {
      /* ignore */
    }
  }
}

if (typeof document !== "undefined") {
  const boot = () => {
    const engine = new FullscreenTimer();
    // Expose for end-to-end tests and debugging (no API surface otherwise).
    window.__fullscreenTimer = engine;
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
}
