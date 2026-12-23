/**
 * SBS Audio Studio: multitrack recorder and editor.
 *
 * This file holds the engine (AudioContext graph, transport, edits, history,
 * keyboard). Drawing lives in audio-studio-view.js, import / recording /
 * export in audio-studio-io.js, effects in audio-studio-fx.js and the
 * encoders in audio-studio-codecs.js. The last three are mixed into
 * AudioStudio.prototype below.
 *
 * Audio graph:
 *   track source -> track gain -> track pan -> bus -> effects chain
 *     -> master gain -> destination   (analysers tap the master gain)
 */

import { FxChain, defaultFx, sanitizeFx, EQ_FREQS, EQ_PRESETS, FX_ORDER } from "./audio-studio-fx.js";
import { viewMethods, registerStatic, $ } from "./audio-studio-view.js";
import { ioMethods } from "./audio-studio-io.js";
import { flash, flip } from "./motion-kit.js";

const FX_KEY = "sbs-audio-studio-fx-v1";
const PREF_KEY = "sbs-audio-studio-prefs-v1";
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const MAX_HISTORY = 100;
const MAX_HISTORY_BYTES = 600 * 1024 * 1024;
const PALETTE_SIZE = 8;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// effect controls: [slider id, effect, parameter, label formatter]
const FX_CONTROLS = [
  ["comp-threshold", "compressor", "threshold", (v) => `${v} dB`],
  ["comp-ratio", "compressor", "ratio", (v) => `${v}:1`],
  ["comp-attack", "compressor", "attack", (v) => `${v} ms`],
  ["comp-release", "compressor", "release", (v) => `${v} ms`],
  ["comp-gain", "compressor", "makeup", (v) => `${v} dB`],
  ["reverb-size", "reverb", "size", (v) => `${v}%`],
  ["reverb-damping", "reverb", "damping", (v) => `${v}%`],
  ["reverb-mix", "reverb", "mix", (v) => `${v}%`],
  ["delay-time", "delay", "time", (v) => `${v} ms`],
  ["delay-feedback", "delay", "feedback", (v) => `${v}%`],
  ["delay-mix", "delay", "mix", (v) => `${v}%`],
  ["gate-threshold", "gate", "threshold", (v) => `${v} dB`],
  ["gate-attack", "gate", "attack", (v) => `${v} ms`],
  ["gate-release", "gate", "release", (v) => `${v} ms`],
  ["gate-hold", "gate", "hold", (v) => `${v} ms`],
  ["limit-ceiling", "limiter", "ceiling", (v) => `${v} dB`],
  ["limit-release", "limiter", "release", (v) => `${v} ms`],
  ["limit-gain", "limiter", "gain", (v) => `${v} dB`],
];
const EQ_IDS = ["60", "170", "310", "600", "1k", "3k", "6k", "12k", "16k"];

class AudioTrack {
  constructor(id, name, buffer, ctx, dest) {
    this.id = id;
    this.name = name;
    this.buffer = buffer; // never mutated after creation: edits make a new buffer
    this.colorIdx = id % PALETTE_SIZE;
    this.volume = 1;
    this.pan = 0;
    this.muted = false;
    this.soloed = false;
    this.height = "M"; // S | M | L lane height
    this.gainNode = ctx.createGain();
    this.panNode = ctx.createStereoPanner();
    this.analyser = ctx.createAnalyser(); // metering tap, passes no audio on
    this.analyser.fftSize = 512;
    this.gainNode.connect(this.panNode);
    this.panNode.connect(dest);
    this.panNode.connect(this.analyser);
    this._lvl = 0;
  }

  dispose() {
    for (const n of [this.gainNode, this.panNode, this.analyser]) {
      try {
        n.disconnect();
      } catch (e) {
        /* already gone */
      }
    }
  }
}

class AudioStudio {
  constructor() {
    registerStatic();
    this.ctx = null;
    this.bus = null;
    this.masterGain = null;
    this.analyser = null;
    this.anL = null;
    this.anR = null;
    this.chain = null;
    this.masterVolume = 1;

    this.tracks = [];
    this.selectedTrackId = null;
    this.nextTrackId = 0;

    // transport
    this.isPlaying = false;
    this.isRecording = false;
    this.isLooping = false;
    this.rate = 1;
    this.pos = 0; // playhead (s) whenever playback is not running
    this._anchorCtx = 0;
    this._anchorPos = 0;
    this._playStartPos = 0;
    this._playLoop = null;
    this._voices = [];
    this._loopTimer = null;
    this._nextLoopStart = null;
    this._raf = null;
    this._starting = false;

    this.metroOn = false;
    this.metroTimer = null;
    this.metroNext = 0;
    this.metroBeat = 0;
    this.bpm = 120;
    this.snapEnabled = true;

    // view state
    this.selection = { start: 0, end: 0 };
    this.hasSelection = false;
    this._dragging = false;
    this.markers = [];
    this.clipboard = null;
    this.pps = 100; // pixels per second
    this.scrollLeft = 0;
    this.listW = 280;
    this.visMode = "spectrum";
    this.eqFreqs = EQ_FREQS;
    this._meter = {
      bufL: new Float32Array(1024),
      bufR: new Float32Array(1024),
      bufT: new Float32Array(512),
      lvl: [0, 0],
      hold: [0, 0],
      holdAt: [0, 0],
      maxPeak: 0,
      clipped: false,
    };
    this._hist = [];

    this.history = [];
    this.historyIndex = -1;

    this.fxSettings = defaultFx();
    this.ready = this.init();
  }

  // ═══════════════════════════════════════════
  // SETUP
  // ═══════════════════════════════════════════

  async init() {
    this.refreshTokens();
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) {
      this.showAlert("This browser does not support the Web Audio API, so the studio cannot run. Try a current version of Chrome, Edge, Firefox or Safari.");
      document.querySelectorAll(".studio-container button").forEach((b) => (b.disabled = true));
      return;
    }
    try {
      try {
        this.ctx = new AC({ latencyHint: "interactive" });
      } catch (e) {
        this.ctx = new AC();
      }
      this.bus = this.ctx.createGain();
      this.masterGain = this.ctx.createGain();
      this.masterGain.connect(this.ctx.destination);
      // analysers only listen; they are not part of the signal path
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.8;
      this.analyser.minDecibels = -90;
      this.analyser.maxDecibels = -10;
      this.masterGain.connect(this.analyser);
      const split = this.ctx.createChannelSplitter(2);
      this.anL = this.ctx.createAnalyser();
      this.anR = this.ctx.createAnalyser();
      this.anL.fftSize = this.anR.fftSize = 1024;
      this.masterGain.connect(split);
      split.connect(this.anL, 0);
      split.connect(this.anR, 1);

      this.loadPrefs();
      this.masterGain.gain.value = this.masterVolume;
      this.bindEvents();
      this.initCanvases();
      this.annotateExportFormats();
      this.syncFxUi();
      this.renderTracks();
      this.renderMixer();
      this.updateStatus();
      this.updateExportSummary();
      this.drawEmptyVisualizer();
      this.drawEQCurve();
      this.commit("Start");
      this.populateInputDevices();
      this.offerSavedProject();
      if (!navigator.mediaDevices?.getUserMedia) {
        const rec = $("record-btn");
        if (rec) rec.title = "Recording needs HTTPS or localhost";
      }
    } catch (e) {
      console.error("Init failed:", e);
      this.showAlert("The studio could not start: " + e.message);
      return;
    }

    try {
      this.chain = await FxChain.create(this.ctx, this.fxSettings);
      this.bus.connect(this.chain.input);
      this.chain.output.connect(this.masterGain);
    } catch (e) {
      console.error("Effects unavailable:", e);
      this.bus.connect(this.masterGain);
      this.notify("Effects could not start, playing without them", "error");
    }
    this.drawEQCurve();
  }

  loadPrefs() {
    try {
      const fx = JSON.parse(localStorage.getItem(FX_KEY) || "null");
      this.fxSettings = sanitizeFx(fx);
    } catch (e) {
      this.fxSettings = defaultFx();
    }
    try {
      const p = JSON.parse(localStorage.getItem(PREF_KEY) || "null") || {};
      if (Number.isFinite(p.masterVolume)) this.masterVolume = clamp(p.masterVolume, 0, 1.5);
      if (Number.isFinite(p.bpm)) this.bpm = clamp(Math.round(p.bpm), 20, 300);
      if (typeof p.snap === "boolean") this.snapEnabled = p.snap;
      const set = (id, v) => {
        const el = $(id);
        if (el && v !== undefined) el.checked = !!v;
      };
      set("raw-input-toggle", p.raw);
      set("overdub-toggle", p.overdub);
      set("export-normalize", p.normalize);
      for (const id of ["export-format", "sample-rate", "export-bitrate"]) {
        const el = $(id);
        if (el && p[id] && [...el.options].some((o) => o.value === p[id] && !o.disabled)) el.value = p[id];
      }
    } catch (e) {
      /* defaults */
    }
    const bpm = $("bpm-input");
    if (bpm) bpm.value = this.bpm;
    const mv = $("master-volume");
    if (mv) mv.value = Math.round(this.masterVolume * 100);
    const mdb = $("master-volume-db");
    if (mdb) mdb.textContent = this.toDB(this.masterVolume);
    const snap = $("snap-btn");
    if (snap) {
      snap.classList.toggle("active", this.snapEnabled);
      snap.setAttribute("aria-pressed", String(this.snapEnabled));
    }
    this.setZoomSlider();
  }

  savePrefsSoon() {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(FX_KEY, JSON.stringify(this.fxSettings));
        localStorage.setItem(
          PREF_KEY,
          JSON.stringify({
            masterVolume: this.masterVolume,
            bpm: this.bpm,
            snap: this.snapEnabled,
            raw: $("raw-input-toggle")?.checked,
            overdub: $("overdub-toggle")?.checked,
            normalize: $("export-normalize")?.checked,
            "export-format": $("export-format")?.value,
            "sample-rate": $("sample-rate")?.value,
            "export-bitrate": $("export-bitrate")?.value,
          }),
        );
      } catch (e) {
        /* storage blocked */
      }
    }, 300);
  }

  // ═══════════════════════════════════════════
  // EVENTS
  // ═══════════════════════════════════════════

  bindEvents() {
    const on = (id, ev, fn) => $(id)?.addEventListener(ev, fn);
    const click = (id, fn) => on(id, "click", fn);

    click("play-btn", () => this.togglePlay());
    click("stop-btn", () => this.stop());
    click("skip-start-btn", () => this.seek(0));
    click("skip-end-btn", () => this.seek(this.totalDuration));
    click("record-btn", () => this.toggleRecord());
    click("loop-btn", () => this.toggleLoop());
    click("metro-btn", () => this.toggleMetronome());
    click("snap-btn", () => this.toggleSnap());
    click("rec-stop-btn", () => this.stopRecording());
    click("studio-alert-close", () => this.hideAlert());

    click("zoom-in-btn", () => this.setZoom(this.pps * 1.5));
    click("zoom-out-btn", () => this.setZoom(this.pps / 1.5));
    click("zoom-fit-btn", () => this.zoomToFit());
    on("zoom-slider", "input", (e) => this.setZoom(this.sliderToPps(parseFloat(e.target.value))));
    on("bpm-input", "change", (e) => {
      this.bpm = clamp(parseInt(e.target.value, 10) || 120, 20, 300);
      e.target.value = this.bpm;
      this.drawTimeRuler();
      this.savePrefsSoon();
    });

    click("add-track-btn", () => this.addEmptyTrack());
    click("import-audio-btn", () => $("audio-file-input")?.click());
    click("empty-import-btn", () => $("audio-file-input")?.click());
    click("empty-add-btn", () => this.addEmptyTrack());
    click("empty-record-btn", () => this.toggleRecord());
    on("audio-file-input", "change", (e) => {
      const files = [...e.target.files];
      e.target.value = "";
      this.importFiles(files);
    });
    for (const id of ["raw-input-toggle", "overdub-toggle", "export-normalize", "export-format", "sample-rate", "export-bitrate"])
      on(id, "change", () => this.savePrefsSoon());
    navigator.mediaDevices?.addEventListener?.("devicechange", () => this.populateInputDevices());

    // edit tools
    click("cut-btn", () => this.cut());
    click("copy-btn", () => this.copy());
    click("paste-btn", () => this.paste());
    click("delete-btn", () => this.deleteSelection());
    click("undo-btn", () => this.undo());
    click("redo-btn", () => this.redo());
    click("select-all-btn", () => this.selectAll());
    click("mark-in-btn", () => this.setSelectionEdge("start"));
    click("mark-out-btn", () => this.setSelectionEdge("end"));
    click("silence-btn", () => this.silenceSelection());
    click("align-btn", () => this.alignToPlayhead());
    click("restore-btn", () => this.openSavedProject());
    click("restore-discard-btn", () => this.discardSavedProject());
    click("trim-btn", () => this.trimToSelection());
    click("fade-in-btn", () => this.applyFade("in"));
    click("fade-out-btn", () => this.applyFade("out"));
    click("normalize-btn", () => this.normalize());
    click("marker-btn", () => this.addMarker());
    click("reverse-btn", () => this.reverse());
    click("stripsilence-btn", () => this.stripSilence());
    click("speed-btn", () => this.setSpeed(SPEEDS[(SPEEDS.indexOf(this.rate) + 1) % SPEEDS.length] ?? 1));
    click("help-btn", (e) => this.openModal("help-modal", e.currentTarget));
    click("help-close", () => this.closeModal());
    click("processing-cancel", () => this._modal?.onCancel?.());

    on("master-volume", "input", (e) => {
      this.masterVolume = parseFloat(e.target.value) / 100;
      this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.01);
      $("master-volume-db").textContent = this.toDB(this.masterVolume);
      this.savePrefsSoon();
    });
    click("master-clip", () => {
      this._meter.clipped = false;
      this._meter.maxPeak = 0;
      this.setClipLed(false);
      const el = $("master-peak-db");
      if (el) el.textContent = "peak -inf";
    });

    // visualizer and effect tabs
    document.querySelectorAll(".viz-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        document.querySelectorAll(".viz-tab").forEach((t) => {
          t.classList.toggle("active", t === tab);
          t.setAttribute("aria-selected", String(t === tab));
        });
        this.visMode = tab.dataset.viz;
        if (!this.isPlaying && !this.isRecording) this.drawEmptyVisualizer();
      });
    });
    this.fxTabs = [...document.querySelectorAll(".effect-tab")];
    this.fxPanels = [...document.querySelectorAll(".effect-panel")];
    this.fxToggles = {};
    this.fxTabs.forEach((tab) => {
      tab.addEventListener("click", () => this.showEffectTab(tab.dataset.effect));
    });
    document.querySelectorAll(".effect-toggle-btn").forEach((btn) => {
      this.fxToggles[btn.dataset.effect] = btn;
      btn.addEventListener("click", () => this.setEffectEnabled(btn.dataset.effect, !this.fxSettings[btn.dataset.effect].enabled));
    });
    this.bindEffectsControls();
    click("export-btn", () => this.exportAudio());

    // timeline
    const scroll = $("lanes-scroll");
    const inner = $("lanes-inner");
    if (scroll) {
      scroll.addEventListener("scroll", () => this.onLanesScroll(), { passive: true });
      scroll.addEventListener(
        "wheel",
        (e) => {
          if (!e.ctrlKey && !e.metaKey) return;
          e.preventDefault();
          this.setZoom(this.pps * (e.deltaY < 0 ? 1.15 : 1 / 1.15), { clientX: e.clientX });
        },
        { passive: false },
      );
      scroll.addEventListener("pointerdown", () => (this._userScrollAt = performance.now()), { passive: true });
      scroll.addEventListener("wheel", () => (this._userScrollAt = performance.now()), { passive: true });
    }
    if (inner) {
      inner.addEventListener("pointerdown", (e) => this.onTimelinePointerDown(e));
      inner.addEventListener("pointermove", (e) => {
        if (e.pointerType === "mouse") this.updateLaneCursor(e);
      });
      inner.addEventListener("pointerleave", () => this.hideLaneCursor());
    }

    document.addEventListener("keydown", (e) => this.onKeyDown(e));
    // mouse clicks should not leave a button focused (Space then plays)
    $("studio-container")?.addEventListener("click", (e) => {
      if (e.detail === 0) return;
      const b = e.target.closest?.("button");
      if (b && !b.closest(".dock-panel-header") && !b.closest(".modal")) b.blur();
    });

    const studio = $("studio-container");
    if (studio) {
      let depth = 0;
      const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes("Files");
      studio.addEventListener("dragenter", (e) => {
        if (!hasFiles(e)) return;
        depth++;
        studio.classList.add("dragover");
      });
      studio.addEventListener("dragover", (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
      });
      studio.addEventListener("dragleave", (e) => {
        if (!hasFiles(e)) return;
        depth = Math.max(0, depth - 1);
        if (!depth) studio.classList.remove("dragover");
      });
      studio.addEventListener("drop", (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        depth = 0;
        studio.classList.remove("dragover");
        this.importFiles(e.dataTransfer.files);
      });
    }

    window.addEventListener("resize", () => this.relayout());
    window.addEventListener("pagehide", () => {
      if (this._saveProjectTimer) this.saveProject();
      this.dispose();
    });
    window.addEventListener("pageshow", (e) => {
      if (e.persisted) this.startFrameLoop();
    });
    // follow theme and palette changes without a reload
    new MutationObserver(() => {
      this.refreshTokens();
      this.renderTracks();
      this.renderMixer();
      this.drawEQCurve();
      if (!this.isPlaying && !this.isRecording) this.drawEmptyVisualizer();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-palette"] });
  }

  showEffectTab(name) {
    this.fxTabs.forEach((t) => {
      const on = t.dataset.effect === name;
      t.classList.toggle("active", on);
      t.setAttribute("aria-selected", String(on));
    });
    this.fxPanels.forEach((p) => p.classList.toggle("active", p.id === `${name}-panel`));
    this._fxTab = name;
    if (name === "eq") this.drawEQCurve();
  }

  bindEffectsControls() {
    const fx = this.fxSettings;
    EQ_IDS.forEach((id, i) => {
      $(`eq-${id}`)?.addEventListener("input", (e) => {
        const v = parseFloat(e.target.value);
        fx.eq.gains[i] = v;
        this.chain?.setEqGain(i, v);
        this.syncEqPreset();
        this.drawEQCurve();
        this.savePrefsSoon();
      });
    });
    $("eq-preset")?.addEventListener("change", (e) => {
      const vals = EQ_PRESETS[e.target.value];
      if (!vals) return;
      vals.forEach((v, i) => {
        fx.eq.gains[i] = v;
        const s = $(`eq-${EQ_IDS[i]}`);
        if (s) s.value = v;
      });
      this.chain?.mods.eq.apply(fx.eq);
      this.drawEQCurve();
      this.savePrefsSoon();
    });

    for (const [id, name, key, fmt] of FX_CONTROLS) {
      $(id)?.addEventListener("input", (e) => {
        const v = parseFloat(e.target.value);
        fx[name][key] = v;
        const out = $(`${id}-val`);
        if (out) out.textContent = fmt(v);
        this._pendingFx = this._pendingFx || new Set();
        this._pendingFx.add(name);
        if (!this._fxRaf)
          this._fxRaf = requestAnimationFrame(() => {
            this._fxRaf = null;
            for (const n of this._pendingFx) this.chain?.mods[n].apply(fx[n]);
            this._pendingFx.clear();
          });
        this.savePrefsSoon();
      });
    }
    $("fx-reset-btn")?.addEventListener("click", () => {
      const fresh = defaultFx();
      for (const name of FX_ORDER) Object.assign(fx[name], JSON.parse(JSON.stringify(fresh[name])));
      this.chain?.applyAll();
      this.chain?.rewire();
      this.syncFxUi();
      this.drawEQCurve();
      this.updateExportSummary();
      this.savePrefsSoon();
      this.notify("Effects reset", "info");
    });
  }

  setEffectEnabled(name, on) {
    this.fxSettings[name].enabled = on;
    this.chain?.setEnabled(name, on);
    this.syncEffectToggle(name);
    if (name === "eq") this.drawEQCurve();
    this.updateExportSummary();
    this.savePrefsSoon();
  }

  syncEffectToggle(name) {
    const on = this.fxSettings[name].enabled;
    const btn = this.fxToggles?.[name];
    if (btn) {
      btn.setAttribute("aria-pressed", String(on));
      const label = btn.querySelector(".toggle-label");
      if (label) label.textContent = on ? "ON" : "OFF";
    }
    this.fxTabs?.find((t) => t.dataset.effect === name)?.classList.toggle("is-on", on);
  }

  // push stored settings into every control
  syncFxUi() {
    const fx = this.fxSettings;
    for (const [id, name, key, fmt] of FX_CONTROLS) {
      const el = $(id);
      if (el) el.value = fx[name][key];
      const out = $(`${id}-val`);
      if (out) out.textContent = fmt(fx[name][key]);
    }
    EQ_IDS.forEach((id, i) => {
      const el = $(`eq-${id}`);
      if (el) el.value = fx.eq.gains[i];
    });
    this.syncEqPreset();
    for (const name of FX_ORDER) this.syncEffectToggle(name);
  }

  syncEqPreset() {
    const sel = $("eq-preset");
    if (!sel) return;
    const gains = this.fxSettings.eq.gains;
    const match = Object.keys(EQ_PRESETS).find((k) => EQ_PRESETS[k].every((v, i) => v === gains[i]));
    let custom = sel.querySelector('option[value="custom"]');
    if (match) {
      sel.value = match;
      custom?.remove();
    } else {
      if (!custom) {
        custom = new Option("Custom", "custom");
        custom.hidden = true;
        sel.appendChild(custom);
      }
      sel.value = "custom";
    }
  }

  // ═══════════════════════════════════════════
  // TRACK MANAGEMENT
  // ═══════════════════════════════════════════

  get selectedTrack() {
    return this.tracks.find((t) => t.id === this.selectedTrackId) || null;
  }

  get totalDuration() {
    let d = 0;
    for (const t of this.tracks) if (t.buffer.duration > d) d = t.buffer.duration;
    return d;
  }

  effectiveGain(track) {
    const anySolo = this.tracks.some((t) => t.soloed);
    return track.muted || (anySolo && !track.soloed) ? 0 : track.volume;
  }

  applyTrackGains() {
    const now = this.ctx.currentTime;
    for (const t of this.tracks) t.gainNode.gain.setTargetAtTime(this.effectiveGain(t), now, 0.01);
  }

  addTrackFromBuffer(buffer, name, label, { reveal = true } = {}) {
    const id = this.nextTrackId++;
    const track = new AudioTrack(id, name, buffer, this.ctx, this.bus);
    this.tracks.push(track);
    this.selectedTrackId = id;
    this.applyTrackGains();
    this.afterEdit(label, { travel: true });
    if (reveal) this.playLaneFx({ id, type: "reveal" });
    return track;
  }

  addEmptyTrack() {
    if (!this.ctx) return;
    const sr = this.ctx.sampleRate;
    const buf = this.ctx.createBuffer(2, sr * 5, sr);
    const n = this.tracks.length + 1;
    this.addTrackFromBuffer(buf, `Track ${n}`, "Add empty track");
    if (this.tracks.length === 1) this.zoomToFit();
  }

  duplicateTrack(id) {
    const src = this.tracks.find((t) => t.id === id);
    if (!src) return;
    const nid = this.nextTrackId++;
    // buffers are immutable, so the copy can share the audio data
    const track = new AudioTrack(nid, `${src.name} copy`, src.buffer, this.ctx, this.bus);
    Object.assign(track, { volume: src.volume, pan: src.pan, muted: src.muted, soloed: src.soloed, height: src.height });
    track.panNode.pan.value = track.pan;
    this.tracks.splice(this.tracks.indexOf(src) + 1, 0, track);
    this.selectedTrackId = nid;
    this.applyTrackGains();
    this.afterEdit(`Duplicate ${src.name}`, { travel: true });
    this.notify(`Duplicated ${src.name}`, "success");
  }

  removeTrack(id) {
    const idx = this.tracks.findIndex((t) => t.id === id);
    if (idx < 0) return;
    const [gone] = this.tracks.splice(idx, 1);
    gone.dispose();
    if (this.selectedTrackId === id) this.selectedTrackId = this.tracks[Math.min(idx, this.tracks.length - 1)]?.id ?? null;
    this.applyTrackGains();
    this.afterEdit(`Remove ${gone.name}`, { travel: true });
    this.notify(`Removed ${gone.name}. Ctrl+Z brings it back.`, "info");
  }

  selectTrack(id) {
    if (this.selectedTrackId === id) return;
    this.selectedTrackId = id;
    // update classes in place so keyboard focus and drags survive
    $("track-list")?.querySelectorAll(".track-item").forEach((el) => {
      const sel = el.dataset.trackId === String(id);
      el.classList.toggle("selected", sel);
      el.setAttribute("aria-current", sel ? "true" : "false");
      el.tabIndex = sel ? 0 : -1;
    });
    $("track-canvas-container")?.querySelectorAll(".track-canvas-row").forEach((el) => el.classList.toggle("selected-lane", el.dataset.trackId === String(id)));
    if (this._focusTrackId != null) {
      $("track-list")?.querySelector(`.track-item[data-track-id="${this._focusTrackId}"]`)?.focus();
      this._focusTrackId = null;
    }
  }

  reorderTracks(dragId, toIndex) {
    const from = this.tracks.findIndex((t) => t.id === dragId);
    if (from < 0 || from === toIndex) return;
    const [moved] = this.tracks.splice(from, 1);
    this.tracks.splice(toIndex, 0, moved);
    this.afterEdit(`Move ${moved.name}`, { restart: false, travel: true });
  }

  cycleTrackHeight(id) {
    const t = this.tracks.find((x) => x.id === id);
    if (!t) return;
    t.height = t.height === "S" ? "M" : t.height === "M" ? "L" : "S";
    this._focusTrackId = id;
    this.renderTracks();
  }

  toggleMute(id) {
    const t = this.tracks.find((x) => x.id === id);
    if (!t) return;
    t.muted = !t.muted;
    this.applyTrackGains();
    this.syncTrackButtons();
    this.updateExportSummary();
    this.saveProjectSoon();
  }

  toggleSolo(id) {
    const t = this.tracks.find((x) => x.id === id);
    if (!t) return;
    t.soloed = !t.soloed;
    this.applyTrackGains();
    this.syncTrackButtons();
    this.updateExportSummary();
    this.saveProjectSoon();
  }

  syncTrackButtons() {
    for (const t of this.tracks) {
      const item = $("track-list")?.querySelector(`.track-item[data-track-id="${t.id}"]`);
      if (!item) continue;
      const m = item.querySelector(".track-btn.mute");
      const s = item.querySelector(".track-btn.solo");
      m?.classList.toggle("active", t.muted);
      m?.setAttribute("aria-pressed", String(t.muted));
      s?.classList.toggle("active", t.soloed);
      s?.setAttribute("aria-pressed", String(t.soloed));
    }
  }

  setTrackVolume(id, val) {
    const t = this.tracks.find((x) => x.id === id);
    if (!t) return;
    t.volume = clamp(parseFloat(val) / 100, 0, 1.5);
    t.gainNode.gain.setTargetAtTime(this.effectiveGain(t), this.ctx.currentTime, 0.01);
    this.syncTrackControls(t);
    this.saveProjectSoon();
  }

  setTrackPan(id, val) {
    const t = this.tracks.find((x) => x.id === id);
    if (!t) return;
    t.pan = clamp(parseFloat(val) / 100, -1, 1);
    t.panNode.pan.setTargetAtTime(t.pan, this.ctx.currentTime, 0.01);
    this.syncTrackControls(t);
    this.saveProjectSoon();
  }

  // ═══════════════════════════════════════════
  // TRANSPORT
  // ═══════════════════════════════════════════

  // Playhead in project seconds, derived from the audio clock so it stays in
  // step at any playback speed and across loop wraps.
  get position() {
    if (!this.isPlaying) return this.pos;
    let p = this._anchorPos + (this.ctx.currentTime - this._anchorCtx) * this.rate;
    const r = this._playLoop;
    if (r && p >= r[1]) p = r[0] + ((p - r[0]) % (r[1] - r[0]));
    return Math.max(0, p);
  }

  // [start, end] to loop, or null
  _loopRegion() {
    if (!this.isLooping) return null;
    const total = this.totalDuration;
    if (!total) return null;
    let a = 0;
    let b = total;
    if (this.hasSelection) {
      a = Math.min(this.selection.start, this.selection.end);
      b = Math.min(total, Math.max(this.selection.start, this.selection.end));
    }
    return b - a >= 0.02 ? [a, b] : null;
  }

  togglePlay() {
    if (this.isPlaying) this.pause();
    else this.play();
  }

  async play() {
    if (this.isPlaying || this._starting) return;
    await this.ready;
    if (!this.ctx || !this.tracks.length) return;
    this._starting = true;
    try {
      if (this.ctx.state === "suspended") await this.ctx.resume();
    } catch (e) {
      /* the context stays suspended; nothing will sound */
    }
    this._starting = false;
    let from = this.pos;
    if (from >= this.totalDuration - 0.005) from = 0;
    this._playStartPos = from;
    this.playFrom(from);
  }

  playFrom(pos) {
    this._stopVoices();
    if (!this.tracks.length) return;
    const region = this._loopRegion();
    let from = clamp(pos, 0, this.totalDuration);
    if (region && (from < region[0] || from >= region[1])) from = region[0];
    const t0 = this.ctx.currentTime + 0.03;
    this._anchorCtx = t0;
    this._anchorPos = from;
    this._playLoop = region;
    this._scheduleSet(t0, from, region ? region[1] : Infinity);
    if (region) {
      this._nextLoopStart = t0 + (region[1] - from) / this.rate;
      this._loopTimer = setInterval(() => this._pumpLoop(), 25);
      this._pumpLoop();
    }
    this.metroNext = t0;
    this.metroBeat = 0;
    this.isPlaying = true;
    this.updatePlayBtn();
    this.startFrameLoop();
  }

  // Start every track at `when` from `offset`; stop at `endPos` if finite.
  _scheduleSet(when, offset, endPos) {
    for (const track of this.tracks) {
      if (offset >= track.buffer.duration) continue;
      const src = this.ctx.createBufferSource();
      src.buffer = track.buffer;
      src.playbackRate.value = this.rate;
      src.connect(track.gainNode);
      src.start(when, offset);
      if (Number.isFinite(endPos)) src.stop(when + (endPos - offset) / this.rate);
      const voice = { src };
      src.onended = () => {
        try {
          src.disconnect();
        } catch (e) {}
        const i = this._voices.indexOf(voice);
        if (i >= 0) this._voices.splice(i, 1);
      };
      this._voices.push(voice);
    }
  }

  // gapless looping: queue the next pass shortly before the current one ends
  _pumpLoop() {
    const r = this._playLoop;
    if (!this.isPlaying || !r || this._nextLoopStart == null) return;
    const pass = (r[1] - r[0]) / this.rate;
    while (this._nextLoopStart < this.ctx.currentTime + 0.5) {
      this._scheduleSet(this._nextLoopStart, r[0], r[1]);
      this._nextLoopStart += pass;
    }
  }

  _stopVoices() {
    clearInterval(this._loopTimer);
    this._loopTimer = null;
    this._nextLoopStart = null;
    for (const v of this._voices) {
      v.src.onended = null;
      try {
        v.src.stop();
      } catch (e) {}
      try {
        v.src.disconnect();
      } catch (e) {}
    }
    this._voices = [];
  }

  pause() {
    if (!this.isPlaying) return;
    this.pos = this.position;
    this._stopVoices();
    this.isPlaying = false;
    this._playLoop = null;
    this.updatePlayBtn();
    this.afterTransport();
  }

  stop() {
    if (this.isRecording) {
      this.stopRecording();
      return;
    }
    const was = this.isPlaying;
    this._stopVoices();
    this.isPlaying = false;
    this._playLoop = null;
    // first press returns to where playback began, a second one to the start
    this.pos = was ? this._playStartPos : 0;
    this.updatePlayBtn();
    this.afterTransport();
  }

  seek(t) {
    const target = clamp(t, 0, this.totalDuration);
    if (this.isPlaying) this.playFrom(target);
    else this.pos = target;
    this.afterTransport();
    this.ensureVisible(target);
  }

  afterTransport() {
    this.updatePlayhead();
    this.updateTimeDisplay();
    this.updateStatus();
  }

  // Edits that change buffers while playing: restart at the same place.
  _refreshPlayback() {
    this.pos = Math.min(this.pos, this.totalDuration);
    if (this.isPlaying) {
      if (!this.tracks.length) this.stop();
      else this.playFrom(this.position);
    }
  }

  updatePlayBtn() {
    const btn = $("play-btn");
    if (!btn) return;
    btn.classList.toggle("playing", this.isPlaying);
    btn.setAttribute("aria-pressed", String(this.isPlaying));
    btn.setAttribute("aria-label", this.isPlaying ? "Pause" : "Play");
    const icon = btn.querySelector("i, svg");
    if (icon) icon.setAttribute("data-lucide", this.isPlaying ? "pause" : "play");
    if (typeof lucide !== "undefined") lucide.createIcons();
  }

  toggleLoop() {
    this.isLooping = !this.isLooping;
    const btn = $("loop-btn");
    if (btn) {
      btn.classList.toggle("active", this.isLooping);
      btn.setAttribute("aria-pressed", String(this.isLooping));
    }
    this.updateLoopBar();
    if (this.isPlaying) this.playFrom(this.position);
    const r = this._loopRegion();
    this.notify(
      this.isLooping ? (r ? `Looping ${this.hasSelection ? "the selection" : "the project"}` : "Loop on (add audio first)") : "Loop off",
      "info",
    );
  }

  setSpeed(factor) {
    if (!factor || factor <= 0) return;
    // Read the playhead with the OLD rate before switching, or a live change
    // would re-anchor playback at the wrong place.
    const here = this.isPlaying ? this.position : null;
    this.rate = factor;
    const label = $("speed-label");
    if (label) label.textContent = `${factor}×`;
    const btn = $("speed-btn");
    if (btn) btn.setAttribute("aria-label", `Playback speed: ${factor} times. Press to change.`);
    if (here !== null) this.playFrom(here);
    this.updateStatus();
    this.notify(`Playback speed ${factor}×`, "info");
  }

  toggleSnap() {
    this.snapEnabled = !this.snapEnabled;
    const btn = $("snap-btn");
    if (btn) {
      btn.classList.toggle("active", this.snapEnabled);
      btn.setAttribute("aria-pressed", String(this.snapEnabled));
    }
    this.drawTimeRuler();
    this.updateStatus();
    this.savePrefsSoon();
  }

  _snapTime(t) {
    if (!this.snapEnabled) return t;
    const beat = 60 / (this.bpm || 120);
    return Math.round(t / beat) * beat;
  }

  // ── metronome ────────────────────────────────────────────────────────
  toggleMetronome() {
    this.metroOn = !this.metroOn;
    const btn = $("metro-btn");
    if (btn) {
      btn.classList.toggle("active", this.metroOn);
      btn.setAttribute("aria-pressed", String(this.metroOn));
    }
    if (this.metroOn) {
      if (this.ctx.state === "suspended") this.ctx.resume();
      this.metroBeat = 0;
      this.metroNext = this.ctx.currentTime + 0.06;
      this.metroTimer = setInterval(() => this.scheduleMetro(), 25);
      this.notify(`Metronome on at ${this.bpm} BPM. It sounds during playback and recording.`, "info");
    } else {
      this.stopMetroTimer();
    }
  }

  stopMetroTimer() {
    clearInterval(this.metroTimer);
    this.metroTimer = null;
  }

  scheduleMetro() {
    if (!this.metroOn || !(this.isPlaying || this.isRecording)) {
      if (this.ctx) this.metroNext = this.ctx.currentTime + 0.06;
      return;
    }
    // after a stall, resync instead of scheduling beats in the past
    if (this.metroNext < this.ctx.currentTime) this.metroNext = this.ctx.currentTime + 0.03;
    const interval = 60 / (this.bpm || 120) / (this.isPlaying ? this.rate : 1);
    while (this.metroNext < this.ctx.currentTime + 0.12) {
      this.clickMetro(this.metroNext, this.metroBeat % 4 === 0);
      this.metroNext += interval;
      this.metroBeat++;
    }
  }

  clickMetro(when, accent) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = "square";
    o.frequency.value = accent ? 2000 : 1000;
    g.gain.setValueAtTime(accent ? 0.22 : 0.12, when);
    g.gain.exponentialRampToValueAtTime(0.001, when + 0.05);
    o.connect(g);
    g.connect(this.masterGain);
    o.start(when);
    o.stop(when + 0.06);
  }

  // ── one animation loop for playhead, meters and analyser ─────────────
  startFrameLoop() {
    if (this._raf) return;
    this._raf = requestAnimationFrame((t) => this._frame(t));
  }

  _frame() {
    this._raf = null;
    const active = this.isPlaying || this.isRecording;
    if (!active) {
      this.clearMeters();
      this.drawEmptyVisualizer();
      return;
    }
    this._raf = requestAnimationFrame((t) => this._frame(t));

    if (this.isPlaying) {
      const p = this.position;
      if (!this._playLoop && p >= this.totalDuration) {
        this._stopVoices();
        this.isPlaying = false;
        this.pos = this.totalDuration;
        this.updatePlayBtn();
        this.afterTransport();
      } else {
        this.updatePlayhead(p);
        this.updateTimeDisplay(p);
        this.followPlayhead(p);
      }
    }
    if (this.isRecording) {
      this.drawLiveWaveform();
      if (this.inputAnalyser) {
        this.growRecordingLane();
        const { peak } = this._levels(this.inputAnalyser, this._inLevelBuf || (this._inLevelBuf = new Float32Array(this.inputAnalyser.fftSize)));
        const fill = $("rec-meter-fill");
        const db = peak > 0 ? 20 * Math.log10(peak) : -120;
        if (fill) fill.style.width = Math.max(0, Math.min(100, ((db + 60) / 60) * 100)) + "%";
      }
      const el = $("rec-time");
      if (el) el.textContent = this.fmtTime((performance.now() - this.recordingStartTime) / 1000, false) + "." + Math.floor(((performance.now() - this.recordingStartTime) / 100) % 10);
    }
    if (this.isPlaying || this.isRecording) {
      // level history for the waveform view
      const m = this._meter;
      const lvl = this.isRecording && this.inputAnalyser ? Math.max(0, 1 + Math.log10(Math.max(1e-4, this._levels(this.inputAnalyser, this._inLevelBuf).peak)) / 3) : Math.max(m.lvl[0], m.lvl[1]) / 100;
      this._hist.push(clamp(lvl, 0, 1));
      if (this._hist.length > 900) this._hist.splice(0, this._hist.length - 900);
      if (!this.isRecording) this.drawVisualizer();
      this.drawMeters();
      this.chain?.tick();
      const comp = this.chain?.mods.compressor;
      if (comp && this.fxSettings.compressor.enabled && this._fxTab === "compressor") {
        const red = -comp.reduction();
        const fill = $("comp-reduction-fill");
        if (fill) fill.style.width = Math.min(100, (red / 24) * 100) + "%";
        const v = $("comp-reduction-val");
        if (v) v.textContent = `${red.toFixed(1)} dB`;
      }
    }
  }

  // ═══════════════════════════════════════════
  // TIMELINE POINTER
  // ═══════════════════════════════════════════

  onLanesScroll() {
    if (this._scrollRAF) return;
    this._scrollRAF = requestAnimationFrame(() => {
      this._scrollRAF = null;
      const scroll = $("lanes-scroll");
      if (!scroll) return;
      if (this._programmaticScroll) this._programmaticScroll = false;
      else this._userScrollAt = performance.now();
      this.scrollLeft = scroll.scrollLeft;
      this.drawTrackCanvases();
      this.drawTimeRuler();
    });
  }

  ensureVisible(t) {
    const scroll = $("lanes-scroll");
    if (!scroll) return;
    const x = this.timeToX(t);
    const left = scroll.scrollLeft + this.listW;
    const right = scroll.scrollLeft + scroll.clientWidth - 24;
    if (x < left || x > right) {
      this._programmaticScroll = true;
      scroll.scrollLeft = Math.max(0, x - this.listW - (scroll.clientWidth - this.listW) / 2);
    }
  }

  updateLaneCursor(e) {
    const cur = $("lane-cursor");
    const badge = $("lane-cursor-badge");
    if (!cur) return;
    if (e.target.closest(".track-list, .ruler-corner") || !this.tracks.length) {
      cur.style.display = "none";
      return;
    }
    const t = this._snapTime(this.clientXToTime(e.clientX));
    cur.style.display = "block";
    cur.style.left = this.timeToX(t) + "px";
    if (badge) badge.textContent = this.fmtTime(t, true);
  }

  hideLaneCursor() {
    const cur = $("lane-cursor");
    if (cur) cur.style.display = "none";
  }

  onTimelinePointerDown(e) {
    if (this.totalDuration === 0 || e.button !== 0) return;
    if (e.target.closest(".track-list, .ruler-corner, .marker-label")) return;
    if (e.altKey && e.pointerType === "mouse") {
      const row = e.target.closest(".track-canvas-row");
      const track = this.tracks.find((t) => String(t.id) === row?.dataset.trackId);
      if (track) this.dragTrackInTime(e, track);
      return;
    }
    const startX = e.clientX;
    const touch = e.pointerType !== "mouse";
    let moved = false;
    const scroll = $("lanes-scroll");

    if (!touch) {
      const t = this._snapTime(this.clientXToTime(e.clientX));
      if (e.shiftKey && (this.hasSelection || this.pos > 0)) {
        const anchor = this.hasSelection ? this.selection.start : this.position;
        this.selection = { start: Math.min(anchor, t), end: Math.max(anchor, t) };
        this.hasSelection = this.selection.end - this.selection.start > 0.01;
        this._selAnchor = anchor;
      } else {
        this.selection = { start: t, end: t };
        this.hasSelection = false;
        this._selAnchor = t;
        if (this.isPlaying) this.playFrom(t);
        else this.pos = t;
      }
      this._dragging = true;
      this.updatePlayhead();
      this.updateTimeDisplay();
      this.updateSelection();
      e.preventDefault();
    }

    const move = (ev) => {
      if (Math.abs(ev.clientX - startX) > 4) moved = true;
      if (touch) return;
      const rect = scroll.getBoundingClientRect();
      if (ev.clientX > rect.right - 28) scroll.scrollLeft += 14;
      else if (ev.clientX < rect.left + this.listW + 28) scroll.scrollLeft -= 14;
      const t = this._snapTime(this.clientXToTime(ev.clientX));
      const a = this._selAnchor;
      this.selection = { start: Math.min(a, t), end: Math.max(a, t) };
      this.hasSelection = this.selection.end - this.selection.start > 0.01;
      this.updateSelection();
    };
    const up = (ev) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      this._dragging = false;
      if (touch) {
        if (!moved && ev.type === "pointerup") {
          const t = this._snapTime(this.clientXToTime(ev.clientX));
          this.selection = { start: t, end: t };
          this.hasSelection = false;
          this.seek(t);
          this.updateSelection();
        }
        return;
      }
      if (this.hasSelection) {
        this.pos = this.selection.start;
        if (this.isPlaying) this.playFrom(this.selection.start);
        this.updatePlayhead();
        this.updateTimeDisplay();
      }
      this.updateSelection();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  // Alt+drag: the sound follows the pointer and the edit happens on release.
  dragTrackInTime(e, track) {
    e.preventDefault();
    this.selectTrack(track.id);
    const startX = e.clientX;
    const lead = this.leadSeconds(track);
    const shiftAt = (ev) => {
      const start = Math.max(0, this._snapTime(lead + (ev.clientX - startX) / this.pps));
      return start - lead;
    };
    const move = (ev) => {
      track._fx = { type: "shift", dt: 0, k: 1, drag: shiftAt(ev) };
      this.drawLane(track);
    };
    const up = (ev) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      track._fx = null;
      if (ev.type === "pointerup" && Math.abs(ev.clientX - startX) > 3) this.shiftTrack(track, shiftAt(ev), { motion: false });
      this.drawLane(track);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  selectAll() {
    if (this.totalDuration === 0) return;
    this.selection = { start: 0, end: this.totalDuration };
    this.hasSelection = true;
    this.updateSelection();
    if (this.isPlaying && this.isLooping) this.playFrom(this.position);
  }

  setSelectionEdge(which) {
    const p = this.position;
    if (!this.totalDuration) return;
    const s = this.hasSelection ? { ...this.selection } : { start: p, end: this.totalDuration };
    if (which === "start") s.start = p;
    else s.end = p;
    if (s.end < s.start) [s.start, s.end] = [s.end, s.start];
    this.selection = s;
    this.hasSelection = s.end - s.start > 0.01;
    this.updateSelection();
    if (this.hasSelection) flash($("status-selection"));
  }

  // ═══════════════════════════════════════════
  // EDIT OPERATIONS (every edit builds a new AudioBuffer)
  // ═══════════════════════════════════════════

  newBuffer(channels, length, sr) {
    return this.ctx.createBuffer(channels, Math.max(1, length), sr);
  }

  // selection (or the whole track) as sample indices
  _range(track) {
    const sr = track.buffer.sampleRate;
    if (!this.hasSelection) return [0, track.buffer.length];
    const a = Math.min(this.selection.start, this.selection.end);
    const b = Math.max(this.selection.start, this.selection.end);
    const s = clamp(Math.floor(a * sr), 0, track.buffer.length);
    const e = clamp(Math.floor(b * sr), 0, track.buffer.length);
    return [s, Math.max(s, e)];
  }

  cut() {
    if (this.copy()) this.deleteSelection();
  }

  copy() {
    const track = this.selectedTrack;
    if (!track) return false;
    if (!this.hasSelection) {
      this.notify("Select a range on the timeline first", "info");
      return false;
    }
    const [s, e] = this._range(track);
    if (e - s <= 0) return false;
    const clip = this.newBuffer(track.buffer.numberOfChannels, e - s, track.buffer.sampleRate);
    for (let ch = 0; ch < clip.numberOfChannels; ch++) clip.getChannelData(ch).set(track.buffer.getChannelData(ch).subarray(s, e));
    this.clipboard = clip;
    this.notify(`Copied ${this.fmtDuration(clip.duration)}`, "info");
    return true;
  }

  paste() {
    if (!this.clipboard) {
      this.notify("The clipboard is empty", "info");
      return;
    }
    const clip = this.clipboard;
    const track = this.selectedTrack;
    if (!track) {
      this.addTrackFromBuffer(clip, "Pasted audio", "Paste into a new track");
      return;
    }
    const sr = track.buffer.sampleRate;
    const chs = track.buffer.numberOfChannels;
    const at = Math.max(0, Math.floor(this.position * sr));
    const len = Math.max(track.buffer.length, at) + clip.length;
    const out = this.newBuffer(chs, len, sr);
    for (let ch = 0; ch < chs; ch++) {
      const src = track.buffer.getChannelData(ch);
      const dst = out.getChannelData(ch);
      const clipCh = clip.getChannelData(Math.min(ch, clip.numberOfChannels - 1));
      dst.set(src.subarray(0, Math.min(at, src.length)), 0);
      dst.set(clipCh, at);
      if (at < src.length) dst.set(src.subarray(at), at + clip.length);
    }
    track.buffer = out;
    this.pos = (at + clip.length) / sr;
    this.hasSelection = false;
    this.afterEdit("Paste", { fx: { id: track.id, type: "insert", at: at / sr, len: clip.length / sr } });
  }

  deleteSelection() {
    const track = this.selectedTrack;
    if (!this.hasSelection || !track) return;
    const [s, e] = this._range(track);
    const newLen = track.buffer.length - (e - s);
    if (e - s <= 0) return;
    if (newLen <= 0) {
      this.notify("That would remove the whole track. Use the remove button instead.", "info");
      return;
    }
    const out = this.newBuffer(track.buffer.numberOfChannels, newLen, track.buffer.sampleRate);
    for (let ch = 0; ch < out.numberOfChannels; ch++) {
      const src = track.buffer.getChannelData(ch);
      const dst = out.getChannelData(ch);
      dst.set(src.subarray(0, s), 0);
      dst.set(src.subarray(e), s);
    }
    track.buffer = out;
    this.pos = s / track.buffer.sampleRate;
    this.hasSelection = false;
    const sr = track.buffer.sampleRate;
    this.afterEdit("Delete selection", { fx: { id: track.id, type: "gap", at: s / sr, len: (e - s) / sr } });
  }

  trimToSelection() {
    const track = this.selectedTrack;
    if (!this.hasSelection || !track) {
      this.notify("Select the part to keep first", "info");
      return;
    }
    const [s, e] = this._range(track);
    if (e - s <= 0) return;
    const out = this.newBuffer(track.buffer.numberOfChannels, e - s, track.buffer.sampleRate);
    for (let ch = 0; ch < out.numberOfChannels; ch++) out.getChannelData(ch).set(track.buffer.getChannelData(ch).subarray(s, e));
    track.buffer = out;
    this.pos = 0;
    this.hasSelection = false;
    this.afterEdit("Trim to selection", { fx: { id: track.id, type: "gap", at: 0, len: s / out.sampleRate } });
  }

  // Quieten the selection without moving anything after it (a cough, a click).
  silenceSelection() {
    const track = this.selectedTrack;
    if (!this.hasSelection || !track) {
      this.notify("Select the part to silence first", "info");
      return;
    }
    const range = this._range(track);
    if (range[1] - range[0] < 2) {
      this.notify("The selection does not touch this track", "info");
      return;
    }
    const from = track.buffer;
    track.buffer = this._editCopy(
      track,
      (d, a, b) => {
        // 3 ms ramps at both ends, so the cut does not click
        const ramp = Math.min(Math.round(0.003 * from.sampleRate), Math.floor((b - a) / 2));
        for (let i = 0; i < ramp; i++) {
          d[a + i] *= 1 - (i + 1) / ramp;
          d[b - 1 - i] *= 1 - (i + 1) / ramp;
        }
        d.fill(0, a + ramp, b - ramp);
      },
      range,
    );
    this.afterEdit("Silence selection", { fx: { id: track.id, type: "morph", from } });
    this.notify(`Silenced ${((range[1] - range[0]) / from.sampleRate).toFixed(2)} s. The timing is unchanged.`, "success");
  }

  // Seconds before the first audible sample (above about -60 dBFS).
  leadSeconds(track) {
    const b = track.buffer;
    let first = b.length;
    for (let ch = 0; ch < b.numberOfChannels; ch++) {
      const d = b.getChannelData(ch);
      for (let i = 0; i < first; i++) if (d[i] > 0.001 || d[i] < -0.001) first = i;
    }
    return first === b.length ? 0 : first / b.sampleRate;
  }

  // Move a track's sound in time: silence is added before it, or taken away.
  // Sound is never cut: it cannot start before zero.
  shiftTrack(track, seconds, { motion = true } = {}) {
    const b = track.buffer;
    const sr = b.sampleRate;
    const n = Math.max(Math.round(seconds * sr), -Math.round(this.leadSeconds(track) * sr));
    if (n === 0) return false;
    const out = this.newBuffer(b.numberOfChannels, b.length + n, sr);
    for (let ch = 0; ch < out.numberOfChannels; ch++) {
      const src = b.getChannelData(ch);
      if (n > 0) out.getChannelData(ch).set(src, n);
      else out.getChannelData(ch).set(src.subarray(-n));
    }
    track.buffer = out;
    this.afterEdit(`Move ${track.name} in time`, { fx: { id: track.id, type: "shift", dt: n / sr }, quietFx: !motion });
    this.notify(`${track.name} ${n > 0 ? "starts later" : "starts earlier"} by ${(Math.abs(n) / sr).toFixed(2)} s`, "success");
    return true;
  }

  alignToPlayhead() {
    const track = this.selectedTrack;
    if (!track) {
      this.notify("Select a track first", "info");
      return;
    }
    const p = this.position;
    if (!this.shiftTrack(track, p - this.leadSeconds(track))) this.notify(`${track.name} already starts at the playhead`, "info");
  }

  // Copy of the track's buffer with fn(channelData, start, end) applied
  _editCopy(track, fn, [s, e]) {
    const b = track.buffer;
    const out = this.newBuffer(b.numberOfChannels, b.length, b.sampleRate);
    for (let ch = 0; ch < out.numberOfChannels; ch++) {
      const d = out.getChannelData(ch);
      d.set(b.getChannelData(ch));
      fn(d, s, e);
    }
    return out;
  }

  applyFade(dir) {
    const track = this.selectedTrack;
    if (!track) return;
    const sr = track.buffer.sampleRate;
    let [s, e] = this._range(track);
    if (!this.hasSelection) {
      const n = Math.min(track.buffer.length, sr); // one second
      [s, e] = dir === "in" ? [0, n] : [track.buffer.length - n, track.buffer.length];
    }
    const n = e - s;
    if (n < 2) return;
    const from = track.buffer;
    track.buffer = this._editCopy(
      track,
      (d, a, b) => {
        for (let i = 0; i < b - a; i++) d[a + i] *= dir === "in" ? i / (b - a) : 1 - i / (b - a);
      },
      [s, e],
    );
    this.afterEdit(`Fade ${dir}`, { fx: { id: track.id, type: "morph", from } });
    this.notify(`Fade ${dir} over ${(n / sr).toFixed(2)} s`, "success");
  }

  normalize(targetDb = -1) {
    const track = this.selectedTrack;
    if (!track) return;
    const [s, e] = this._range(track);
    let peak = 0;
    for (let ch = 0; ch < track.buffer.numberOfChannels; ch++) {
      const d = track.buffer.getChannelData(ch);
      for (let i = s; i < e; i++) {
        const a = d[i] < 0 ? -d[i] : d[i];
        if (a > peak) peak = a;
      }
    }
    if (peak === 0) {
      this.notify("That part is silent, so there is nothing to normalise", "info");
      return;
    }
    const gain = Math.pow(10, targetDb / 20) / peak;
    const change = 20 * Math.log10(gain);
    if (Math.abs(change) < 0.05) {
      this.notify(`Already peaks at ${targetDb} dBFS`, "info");
      return;
    }
    const from = track.buffer;
    track.buffer = this._editCopy(
      track,
      (d, a, b) => {
        for (let i = a; i < b; i++) d[i] *= gain;
      },
      [s, e],
    );
    this.afterEdit("Normalise", { fx: { id: track.id, type: "morph", from } });
    this.notify(`Normalised ${this.hasSelection ? "the selection" : "the track"}: ${change > 0 ? "+" : ""}${change.toFixed(1)} dB, peak now ${targetDb} dBFS`, "success");
  }

  reverse() {
    const track = this.selectedTrack;
    if (!track) return;
    const range = this._range(track);
    const from = track.buffer;
    track.buffer = this._editCopy(
      track,
      (d, a, b) => {
        for (let i = a, j = b - 1; i < j; i++, j--) {
          const t = d[i];
          d[i] = d[j];
          d[j] = t;
        }
      },
      range,
    );
    this.afterEdit("Reverse", { fx: { id: track.id, type: "morph", from } });
    this.notify(`Reversed ${this.hasSelection ? "the selection" : "the track"}`, "success");
  }

  stripSilence(thresholdDb = -50, minSilenceMs = 300) {
    const track = this.selectedTrack;
    if (!track) return;
    const b = track.buffer;
    const sr = b.sampleRate;
    const threshold = Math.pow(10, thresholdDb / 20);
    const minSilence = Math.floor((minSilenceMs / 1000) * sr);
    const chs = [];
    for (let c = 0; c < b.numberOfChannels; c++) chs.push(b.getChannelData(c));
    const loud = (i) => {
      for (const d of chs) if (Math.abs(d[i]) > threshold) return true;
      return false;
    };
    const ranges = [];
    let start = -1;
    let quiet = 0;
    for (let i = 0; i < b.length; i++) {
      if (loud(i)) {
        if (start === -1) start = i;
        quiet = 0;
      } else if (start !== -1) {
        quiet++;
        if (quiet >= minSilence) {
          ranges.push([start, i - quiet + 1]);
          start = -1;
          quiet = 0;
        }
      }
    }
    if (start !== -1) ranges.push([start, b.length]);
    const keep = ranges.reduce((sum, [x, y]) => sum + (y - x), 0);
    if (!ranges.length) {
      this.notify("No audible content found", "info");
      return;
    }
    if (keep >= b.length - 16) {
      this.notify("No silences of 300 ms or longer to strip", "info");
      return;
    }
    const out = this.newBuffer(b.numberOfChannels, keep, sr);
    for (let c = 0; c < chs.length; c++) {
      const dst = out.getChannelData(c);
      let w = 0;
      for (const [x, y] of ranges) {
        dst.set(chs[c].subarray(x, y), w);
        w += y - x;
      }
    }
    track.buffer = out;
    this.hasSelection = false;
    this.afterEdit("Strip silence", { fx: { id: track.id, type: "reveal" } });
    this.notify(`Removed ${((b.length - keep) / sr).toFixed(1)} s of silence`, "success");
  }

  // ── markers ──────────────────────────────────────────────────────────
  addMarker() {
    const t = this.position;
    let n = this.markers.length + 1;
    while (this.markers.some((m) => m.label === `M${n}`)) n++;
    this.markers.push({ time: t, label: `M${n}` });
    this.markers.sort((a, b) => a.time - b.time);
    this.drawMarkers();
    this.commit("Add marker");
    this.notify(`Marker added at ${this.fmtTime(t, true)}`, "info");
  }

  removeMarker(i) {
    const [m] = this.markers.splice(i, 1);
    if (!m) return;
    this.drawMarkers();
    this.commit("Remove marker");
    this.notify(`Removed marker ${m.label}`, "info");
  }

  jumpMarker(dir) {
    if (!this.markers.length) return;
    const p = this.position;
    const eps = 0.02;
    const target = dir > 0 ? this.markers.find((m) => m.time > p + eps) : [...this.markers].reverse().find((m) => m.time < p - eps);
    if (target) this.seek(target.time);
  }

  // ═══════════════════════════════════════════
  // HISTORY (snapshots share immutable buffers)
  // ═══════════════════════════════════════════

  snapshot(label) {
    return {
      label,
      selectedId: this.selectedTrackId,
      markers: this.markers.map((m) => ({ ...m })),
      tracks: this.tracks.map((t) => ({
        id: t.id,
        name: t.name,
        colorIdx: t.colorIdx,
        height: t.height,
        buffer: t.buffer,
        mix: { volume: t.volume, pan: t.pan, muted: t.muted, soloed: t.soloed },
      })),
    };
  }

  commit(label, fx = null) {
    this.history = this.history.slice(0, this.historyIndex + 1);
    this.history.push({ ...this.snapshot(label), fx });
    // bound memory: count each distinct buffer once, newest snapshots first
    let bytes = 0;
    const seen = new Set();
    let keepFrom = 0;
    for (let i = this.history.length - 1; i >= 0; i--) {
      for (const t of this.history[i].tracks) {
        if (seen.has(t.buffer)) continue;
        seen.add(t.buffer);
        bytes += t.buffer.length * t.buffer.numberOfChannels * 4;
      }
      if ((bytes > MAX_HISTORY_BYTES || this.history.length - i > MAX_HISTORY) && i < this.history.length - 2) {
        keepFrom = i + 1;
        break;
      }
    }
    if (keepFrom > 0) {
      this.history = this.history.slice(keepFrom);
      this.history[0].fx = null; // it may hold a buffer that just left the history
    }
    this.historyIndex = this.history.length - 1;
    this.updateUndoState();
    this.saveProjectSoon();
  }

  // Lanes and headers move to their new rows when tracks come, go or swap.
  travelTracks() {
    const rows = () => [...($("track-list")?.children || []), ...($("track-canvas-container")?.children || [])];
    flip(rows, () => this.renderTracks(), { key: (el) => `${el.className.split(" ")[0]}|${el.dataset.trackId}`, duration: 320 });
  }

  // fx: what the edit did to one lane, so the waveform can show it (see
  // playLaneFx in audio-studio-view.js). travel: rows were added or moved.
  afterEdit(label, { restart = true, fx = null, quietFx = false, travel = false } = {}) {
    this.commit(label, fx);
    if (travel) this.travelTracks();
    else this.renderTracks();
    if (fx && !quietFx) this.playLaneFx(fx);
    this.renderMixer();
    this.drawMarkers();
    this.updateTimeDisplay();
    this.updateSelection();
    this.updateExportSummary();
    if (restart) this._refreshPlayback();
  }

  updateUndoState() {
    const u = $("undo-btn");
    const r = $("redo-btn");
    const canUndo = this.historyIndex > 0;
    const canRedo = this.historyIndex < this.history.length - 1;
    if (u) {
      u.disabled = !canUndo;
      u.title = canUndo ? `Undo ${this.history[this.historyIndex].label} (Ctrl+Z)` : "Nothing to undo";
    }
    if (r) {
      r.disabled = !canRedo;
      r.title = canRedo ? `Redo ${this.history[this.historyIndex + 1].label} (Ctrl+Shift+Z)` : "Nothing to redo";
    }
  }

  undo() {
    if (this.historyIndex <= 0) return;
    const undone = this.history[this.historyIndex];
    this.historyIndex--;
    this.restore(this.history[this.historyIndex]);
    this.playLaneFx(this.invertFx(undone));
    this.notify(`Undid: ${undone.label}`, "info");
  }

  redo() {
    if (this.historyIndex >= this.history.length - 1) return;
    this.historyIndex++;
    this.restore(this.history[this.historyIndex]);
    this.playLaneFx(this.history[this.historyIndex].fx);
    this.notify(`Redid: ${this.history[this.historyIndex].label}`, "info");
  }

  // The same change, backwards.
  invertFx({ fx, tracks }) {
    if (!fx) return null;
    if (fx.type === "gap") return { ...fx, type: "insert" };
    if (fx.type === "insert") return { ...fx, type: "gap" };
    if (fx.type === "shift") return { ...fx, dt: -fx.dt };
    if (fx.type === "morph") return { ...fx, from: tracks.find((t) => t.id === fx.id)?.buffer };
    return fx;
  }

  // Rebuild the track list from a snapshot, reusing live tracks (and their
  // audio nodes) where the id still exists. Mixer settings stay as they are.
  restore(snap) {
    const existing = new Map(this.tracks.map((t) => [t.id, t]));
    const next = [];
    for (const s of snap.tracks) {
      let t = existing.get(s.id);
      if (t) existing.delete(s.id);
      else {
        t = new AudioTrack(s.id, s.name, s.buffer, this.ctx, this.bus);
        Object.assign(t, s.mix);
        t.panNode.pan.value = t.pan;
      }
      t.name = s.name;
      t.buffer = s.buffer;
      t.colorIdx = s.colorIdx;
      t.height = s.height;
      next.push(t);
    }
    existing.forEach((t) => t.dispose());
    this.tracks = next;
    this.markers = snap.markers.map((m) => ({ ...m }));
    this.selectedTrackId = next.some((t) => t.id === snap.selectedId) ? snap.selectedId : (next[0]?.id ?? null);
    const total = this.totalDuration;
    if (this.hasSelection && Math.min(this.selection.start, this.selection.end) >= total) this.hasSelection = false;
    this.applyTrackGains();
    this.travelTracks();
    this.renderMixer();
    this.drawMarkers();
    this.updateTimeDisplay();
    this.updateSelection();
    this.updateExportSummary();
    this.updateUndoState();
    this._refreshPlayback();
    this.updatePlayhead();
    this.saveProjectSoon();
  }

  // ═══════════════════════════════════════════
  // ZOOM
  // ═══════════════════════════════════════════

  sliderToPps(v) {
    return 10 * Math.pow(200, v / 100);
  }

  ppsToSlider(p) {
    return (100 * Math.log(p / 10)) / Math.log(200);
  }

  setZoomSlider() {
    const slider = $("zoom-slider");
    if (slider) {
      slider.value = this.ppsToSlider(this.pps).toFixed(1);
      slider.setAttribute("aria-valuetext", `${Math.round(this.pps)} pixels per second`);
    }
  }

  // Zoom keeping the time under `anchor` (clientX, default the playhead or
  // the middle of the lanes) where it is on screen.
  setZoom(next, { clientX } = {}) {
    const scroll = $("lanes-scroll");
    const maxPps = this.totalDuration > 0 ? Math.min(4000, 2e7 / this.totalDuration) : 4000;
    next = clamp(next, 10, Math.max(10, maxPps));
    if (next === this.pps) return;
    let ax;
    let at;
    if (scroll) {
      const rect = scroll.getBoundingClientRect();
      if (clientX !== undefined) ax = clientX - rect.left;
      else {
        const ph = this.timeToX(this.position) - scroll.scrollLeft;
        ax = ph > this.listW && ph < scroll.clientWidth ? ph : this.listW + (scroll.clientWidth - this.listW) / 2;
      }
      at = (scroll.scrollLeft + ax - this.listW) / this.pps;
    }
    this.pps = next;
    this.updateLanesWidth();
    if (scroll) {
      this._programmaticScroll = true;
      scroll.scrollLeft = Math.max(0, at * this.pps + this.listW - ax);
      this.scrollLeft = scroll.scrollLeft;
    }
    this.setZoomSlider();
    this.drawTrackCanvases();
    this.drawTimeRuler();
    this.updateStatus();
  }

  // whole project, or the selection when there is one
  zoomToFit() {
    const scroll = $("lanes-scroll");
    if (!scroll || !this.totalDuration) return;
    let a = 0;
    let b = this.totalDuration;
    if (this.hasSelection) {
      a = Math.min(this.selection.start, this.selection.end);
      b = Math.max(this.selection.start, this.selection.end);
    }
    const room = scroll.clientWidth - this.listW - 40;
    if (room < 40) return;
    this.pps = 10;
    this.setZoom(clamp(room / Math.max(0.05, b - a), 10, 4000));
    this._programmaticScroll = true;
    scroll.scrollLeft = Math.max(0, a * this.pps);
    this.scrollLeft = scroll.scrollLeft;
    this.drawTrackCanvases();
    this.drawTimeRuler();
  }

  // ═══════════════════════════════════════════
  // KEYBOARD
  // ═══════════════════════════════════════════

  onKeyDown(e) {
    if (e.defaultPrevented || e.isComposing) return;
    if (this._modal) {
      this.onModalKey(e);
      return;
    }
    const t = e.target;
    const tag = t.tagName;
    const type = (t.type || "").toLowerCase();
    const textEntry = t.isContentEditable || tag === "TEXTAREA" || tag === "SELECT" || (tag === "INPUT" && !["range", "checkbox", "radio", "button"].includes(type));
    if (textEntry) return;
    const onRange = tag === "INPUT" && type === "range";
    const onControl = !!t.closest?.("button, a, summary, [role=tab]") || (tag === "INPUT" && ["checkbox", "radio"].includes(type));
    const mod = e.ctrlKey || e.metaKey;

    if (mod) {
      switch (e.key.toLowerCase()) {
        case "z":
          e.preventDefault();
          e.shiftKey ? this.redo() : this.undo();
          break;
        case "y":
          e.preventDefault();
          this.redo();
          break;
        case "x":
          e.preventDefault();
          this.cut();
          break;
        case "c":
          e.preventDefault();
          this.copy();
          break;
        case "v":
          e.preventDefault();
          this.paste();
          break;
        case "a":
          e.preventDefault();
          this.selectAll();
          break;
        case "s":
          e.preventDefault();
          this.exportAudio();
          break;
      }
      return;
    }
    if (e.altKey) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    switch (k) {
      case " ":
        if (onControl) return; // let a focused button activate natively
        e.preventDefault();
        this.togglePlay();
        break;
      case "Escape":
        this.stop();
        break;
      case "Delete":
      case "Backspace":
        if (onControl && tag !== "DIV") return;
        if (this.hasSelection) {
          e.preventDefault();
          if (e.shiftKey) this.silenceSelection();
          else this.deleteSelection();
        }
        break;
      case "Home":
        if (onRange) return;
        e.preventDefault();
        this.seek(0);
        break;
      case "End":
        if (onRange) return;
        e.preventDefault();
        this.seek(this.totalDuration);
        break;
      case "ArrowLeft":
      case "ArrowRight":
        if (onRange || t.closest?.(".track-item")) return;
        e.preventDefault();
        this.seek(this.position + (k === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 1 : 0.1));
        break;
      case "[":
        this.setSelectionEdge("start");
        break;
      case "]":
        this.setSelectionEdge("end");
        break;
      case ",":
        this.jumpMarker(-1);
        break;
      case ".":
        this.jumpMarker(1);
        break;
      case "l":
        this.toggleLoop();
        break;
      case "r":
        this.toggleRecord();
        break;
      case "m":
        this.addMarker();
        break;
      case "p":
        this.alignToPlayhead();
        break;
      case "d":
        if (this.selectedTrackId != null) this.duplicateTrack(this.selectedTrackId);
        break;
      case "t":
        this.toggleMetronome();
        break;
      case "f":
        this.zoomToFit();
        break;
      case "=":
      case "+":
        this.setZoom(this.pps * 1.3);
        break;
      case "-":
        this.setZoom(this.pps / 1.3);
        break;
      case "s":
        this.toggleSnap();
        break;
      case "?":
        e.preventDefault();
        this.openModal("help-modal", document.activeElement);
        break;
    }
  }

  // ═══════════════════════════════════════════
  // DIALOGS, TOASTS, HELPERS
  // ═══════════════════════════════════════════

  openModal(id, opener, onCancel) {
    const modal = $(id);
    if (!modal || this._modal) return;
    this._modal = { id, modal, opener, onCancel, prev: document.activeElement };
    modal.classList.add("show");
    (modal.querySelector("button") || modal.querySelector("[role=dialog]"))?.focus();
    if (!this._modalBackdrop) {
      this._modalBackdrop = (e) => {
        if (e.target === e.currentTarget && this._modal?.id === "help-modal") this.closeModal();
      };
    }
    modal.addEventListener("pointerdown", this._modalBackdrop);
  }

  closeModal() {
    const m = this._modal;
    if (!m) return;
    m.modal.classList.remove("show");
    this._modal = null;
    const back = [m.opener, m.prev].find((el) => el && el.isConnected && el !== document.body);
    back?.focus?.();
  }

  onModalKey(e) {
    const m = this._modal;
    if (e.key === "Escape") {
      e.preventDefault();
      if (m.onCancel) m.onCancel();
      else this.closeModal();
      return;
    }
    if (e.key !== "Tab") return;
    const items = [...m.modal.querySelectorAll("button, [href], input, select, [tabindex]:not([tabindex='-1'])")].filter((el) => !el.disabled && el.offsetParent !== null);
    const dlg = m.modal.querySelector("[role=dialog]");
    if (!items.length) {
      e.preventDefault();
      dlg?.focus();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === dlg)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  fmtTime(sec, ms = false) {
    sec = Math.max(0, sec || 0);
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    const base = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    if (!ms) return base;
    return `${base}.${String(Math.floor((sec % 1) * 1000)).padStart(3, "0")}`;
  }

  fmtDuration(sec) {
    sec = Math.max(0, sec || 0);
    if (sec < 60) return `${sec.toFixed(1)} s`;
    const m = Math.floor(sec / 60);
    return `${m}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
  }

  toDB(val) {
    if (val <= 0) return "-inf dB";
    return (20 * Math.log10(val)).toFixed(1) + " dB";
  }

  notify(msg, type = "info") {
    const host = $("studio-toasts");
    if (!host) return;
    const el = document.createElement("div");
    el.className = `studio-toast ${type}`;
    el.textContent = msg;
    host.appendChild(el);
    while (host.children.length > 4) host.firstChild.remove();
    setTimeout(
      () => {
        el.style.animation = "toast-out 0.3s ease forwards";
        setTimeout(() => el.remove(), 300);
      },
      type === "error" ? 6000 : 3500,
    );
  }

  // Stop everything and release hardware when the page goes away.
  dispose() {
    this._stopVoices();
    this.stopMetroTimer();
    clearInterval(this.metroTimer);
    if (this.isPlaying) {
      this.pos = this.position;
      this.isPlaying = false;
    }
    if (this.isRecording) this.teardownRecording();
    this.recordStream?.getTracks().forEach((t) => t.stop());
    this.ctx?.suspend?.().catch(() => {});
  }
}

Object.assign(AudioStudio.prototype, viewMethods, ioMethods);

// Initialize
document.addEventListener("DOMContentLoaded", () => {
  window.studio = new AudioStudio();

  // ── boot the docking panel system ─────────────────────────────────────
  import("./studio-dock.js").then(() => {
    const root = $("studio-dock-root");
    if (!root || typeof StudioDock === "undefined") return;
    const panels = {};
    root.querySelectorAll(":scope > .dock-panel").forEach((el) => {
      const id = el.dataset.panel;
      const titles = {
        tracks: ["Tracks", "layers"],
        mixer: ["Mixer", "sliders-vertical"],
        effects: ["Effects", "sparkles"],
        export: ["Export", "download"],
        visualizer: ["Analyzer", "activity"],
        "edit-tools": ["Edit tools", "scissors"],
      };
      const [title, icon] = titles[id] || [id, null];
      panels[id] = { title, icon, el };
    });
    try {
      window.studioDock = new StudioDock(root, panels, {
        storageKey: "sbs-audio-studio-layout-v1",
      });
      // panel geometry changed: canvases must re-measure
      root.addEventListener("docklayout", (e) => {
        const studio = window.studio;
        if (!studio) return;
        // a full re-dock (not a splitter drag) can detach panels: refresh their content
        if (e.detail && e.detail.dock) {
          studio.renderMixer();
          studio.renderTracks();
        }
        studio.relayout();
      });
      $("layout-reset-btn")?.addEventListener("click", () => window.studioDock.resetLayout());
    } catch (e) {
      console.error("Dock init failed:", e);
    }
  });
});
