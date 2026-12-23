/* ================================================================
   Audio Studio: drawing and DOM rendering.
   These functions are mixed into AudioStudio.prototype (see
   audio-studio.js), so `this` is the studio instance.
   ================================================================ */

import { eqResponseDb } from "./audio-studio-fx.js";
import { enter, tween } from "./motion-kit.js";

// The dock detaches panels that sit in an inactive tab, so getElementById
// cannot find their controls. Static elements are registered once at start
// (before the dock rearranges anything); dynamic ids are looked up live.
const REG = new Map();

export function registerStatic() {
  document.querySelectorAll("[id]").forEach((el) => REG.set(el.id, el));
}

export function $(id) {
  return REG.get(id) || document.getElementById(id);
}

// DOM builder: h("button", { class: "x", onclick: fn }, "text", child)
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") {
      for (const [sk, sv] of Object.entries(v)) {
        if (sk.startsWith("--")) el.style.setProperty(sk, sv);
        else el.style[sk] = sv;
      }
    }
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k.startsWith("on") && typeof v === "function")
      el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

/* data: categorical track colours. Two sets so lanes read on paper and on
   dark grounds. They identify tracks and carry no other meaning. */
const TRACK_PALETTE = {
  light: [
    "#00776F",
    "#C2371F",
    "#9A6A00",
    "#2B5FB4",
    "#2F7D4F",
    "#8A5A3C",
    "#B03A6E",
    "#4C6A7A",
  ],
  dark: [
    "#3CCFC4",
    "#FF7458",
    "#F2C94C",
    "#7FB2FF",
    "#7BD88F",
    "#D9A27E",
    "#F28AB5",
    "#A9B8C2",
  ],
};

const LANE_HEIGHTS = { S: 52, M: 84, L: 122 };

// ── min/max peak cache, one entry per immutable AudioBuffer ───────────
const PEAK_CACHE = new WeakMap();
const PEAK_BASE = 256;

function getPeaks(buf) {
  let entry = PEAK_CACHE.get(buf);
  if (entry) return entry;
  const n = Math.max(1, Math.ceil(buf.length / PEAK_BASE));
  const min = new Float32Array(n);
  const max = new Float32Array(n);
  const chs = [];
  for (let c = 0; c < buf.numberOfChannels; c++) chs.push(buf.getChannelData(c));
  for (let b = 0; b < n; b++) {
    const s0 = b * PEAK_BASE;
    const s1 = Math.min(buf.length, s0 + PEAK_BASE);
    let lo = 1;
    let hi = -1;
    for (let c = 0; c < chs.length; c++) {
      const d = chs[c];
      for (let i = s0; i < s1; i++) {
        const v = d[i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    min[b] = lo > hi ? 0 : lo;
    max[b] = hi < lo ? 0 : hi;
  }
  const levels = [{ block: PEAK_BASE, min, max }];
  while (levels[levels.length - 1].min.length > 32) {
    const prev = levels[levels.length - 1];
    const m = Math.ceil(prev.min.length / 4);
    const nmin = new Float32Array(m);
    const nmax = new Float32Array(m);
    for (let i = 0; i < m; i++) {
      let lo = 1;
      let hi = -1;
      for (let k = i * 4; k < Math.min(prev.min.length, i * 4 + 4); k++) {
        if (prev.min[k] < lo) lo = prev.min[k];
        if (prev.max[k] > hi) hi = prev.max[k];
      }
      nmin[i] = lo;
      nmax[i] = hi;
    }
    levels.push({ block: prev.block * 4, min: nmin, max: nmax });
  }
  entry = { levels, chs };
  PEAK_CACHE.set(buf, entry);
  return entry;
}

// Highest and lowest sample in [s0, s1) using the coarsest level that still
// has several blocks per pixel; raw samples when zoomed far in.
function peakRange(entry, s0, s1) {
  const span = s1 - s0;
  let level = null;
  for (const lv of entry.levels) if (lv.block <= span) level = lv;
  let lo = 1;
  let hi = -1;
  if (!level) {
    for (const d of entry.chs) {
      for (let i = s0; i < s1; i++) {
        const v = d[i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
  } else {
    const b0 = Math.floor(s0 / level.block);
    const b1 = Math.min(level.min.length, Math.ceil(s1 / level.block));
    for (let b = b0; b < b1; b++) {
      if (level.min[b] < lo) lo = level.min[b];
      if (level.max[b] > hi) hi = level.max[b];
    }
  }
  return lo > hi ? [0, 0] : [lo, hi];
}

const dbToPct = (db, floor = -60) => Math.max(0, Math.min(100, ((db - floor) / -floor) * 100));

export const viewMethods = {
  // ── tokens and colours ───────────────────────────────────────────────
  refreshTokens() {
    const cs = getComputedStyle(document.documentElement);
    const t = (n, f) => cs.getPropertyValue(n).trim() || f;
    this.tok = {
      nitrogen: t("--nitrogen", "#00776f"),
      oxygen: t("--oxygen", "#e0432a"),
      sulfur: t("--sulfur", "#ffc93c"),
      ink: t("--ink", "#0f1b18"),
      graphite: t("--graphite", "#4d5f58"),
      rule: t("--rule", "#d2dbd3"),
      ruleStrong: t("--rule-strong", "#a9b8ae"),
      surface: t("--surface", "#fbfcf9"),
      surface2: t("--surface-2", "#e4eae2"),
      dark: document.documentElement.getAttribute("data-theme") === "dark",
    };
    this.tokenFont = getComputedStyle(document.body).fontFamily || "sans-serif";
  },

  trackColor(track) {
    const set = this.tok?.dark ? TRACK_PALETTE.dark : TRACK_PALETTE.light;
    return set[track.colorIdx % set.length];
  },

  // ── geometry ─────────────────────────────────────────────────────────
  getListW() {
    const list = $("track-list");
    const w = list ? list.offsetWidth : 0;
    return w > 0 ? w : this.listW || 280;
  },

  timeToX(t) {
    return this.listW + t * this.pps;
  },

  // clientX -> project seconds (>= 0)
  clientXToTime(clientX) {
    const scroll = $("lanes-scroll");
    if (!scroll) return 0;
    const r = scroll.getBoundingClientRect();
    return Math.max(0, (clientX - r.left - this.listW + scroll.scrollLeft) / this.pps);
  },

  contentWidth() {
    const scroll = $("lanes-scroll");
    const vw = scroll ? scroll.clientWidth : 900;
    const end = Math.max(this.totalDuration, this._recEnd || 0);
    return Math.max(Math.ceil(this.listW + end * this.pps) + 160, vw);
  },

  updateLanesWidth() {
    const inner = $("lanes-inner");
    const container = $("track-canvas-container");
    if (!inner) return;
    this.listW = this.getListW();
    inner.style.width = this.contentWidth() + "px";
    if (container) {
      const scroll = $("lanes-scroll");
      const visible = (scroll ? scroll.clientWidth : 900) - this.listW;
      container.style.width = Math.max(0, visible) + "px";
    }
    this.drawTimeRuler();
    this.updatePlayhead();
    this.updateSelection();
    this.drawMarkers();
  },

  // ── tracks list and lanes ────────────────────────────────────────────
  renderTracks() {
    const list = $("track-list");
    const canvasContainer = $("track-canvas-container");
    if (!list || !canvasContainer) return;
    list.replaceChildren();
    canvasContainer.replaceChildren();
    this.updateEmptyState();

    // small header button; `pressed` undefined means it is not a toggle
    const smallBtn = (cls, label, onClick, { icon, text, pressed } = {}) =>
      h(
        "button",
        {
          class: `track-btn ${cls}`,
          type: "button",
          title: label,
          "aria-label": label,
          "aria-pressed": pressed === undefined ? undefined : String(pressed),
          onclick: (e) => {
            e.stopPropagation();
            onClick();
          },
        },
        icon ? h("i", { "data-lucide": icon }) : text,
      );

    this.tracks.forEach((track, index) => {
      const hh = LANE_HEIGHTS[track.height] || LANE_HEIGHTS.M;
      const selected = track.id === this.selectedTrackId;
      const color = this.trackColor(track);
      const channels = track.buffer.numberOfChannels === 1 ? "mono" : "stereo";
      const metaText = `${this.fmtDuration(track.buffer.duration)} · ${channels} · ${(track.buffer.sampleRate / 1000).toFixed(1)} kHz`;

      const mute = smallBtn("mute" + (track.muted ? " active" : ""), `Mute ${track.name}`, () => this.toggleMute(track.id), { text: "M", pressed: track.muted });
      const solo = smallBtn("solo" + (track.soloed ? " active" : ""), `Solo ${track.name}`, () => this.toggleSolo(track.id), { text: "S", pressed: track.soloed });
      const dup = smallBtn("dup", `Duplicate ${track.name}`, () => this.duplicateTrack(track.id), { icon: "copy" });
      const del = smallBtn("delete", `Remove ${track.name}`, () => this.removeTrack(track.id), { icon: "x" });
      const heightName = { S: "small", M: "medium", L: "large" }[track.height];
      const height = smallBtn("height-btn", `Lane height: ${heightName}. Press to change.`, () => this.cycleTrackHeight(track.id), { icon: "chevrons-up-down" });

      const nameEl = h("div", { class: "track-name", title: `${track.name} (double-click or press Enter to rename)` }, track.name);
      nameEl.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        this._beginRename(track.id, nameEl);
      });

      const volume = h("input", {
        type: "range",
        class: "track-volume",
        min: "0",
        max: "150",
        value: String(Math.round(track.volume * 100)),
        title: "Volume",
        "aria-label": `Volume for ${track.name}`,
        oninput: (e) => this.setTrackVolume(track.id, e.target.value),
        onclick: (e) => e.stopPropagation(),
      });

      const item = h(
        "div",
        {
          class: `track-item h-${track.height}${selected ? " selected" : ""}`,
          role: "group",
          "aria-current": selected ? "true" : "false",
          "aria-label": `${track.name}, ${metaText}`,
          tabindex: selected || (!this.selectedTrackId && index === 0) ? "0" : "-1",
          draggable: "true",
          style: { height: hh + "px", "--track-color": color },
          dataset: { trackId: String(track.id) },
        },
        h("span", { class: "track-drag-handle", title: "Drag to reorder", "aria-hidden": "true" }, "⋮⋮"),
        h("div", { class: "track-color" }),
        h(
          "div",
          { class: "track-main" },
          h(
            "div",
            { class: "track-head-top" },
            h("div", { class: "track-info" }, nameEl),
            h("div", { class: "track-controls" }, mute, solo, dup, del),
          ),
          h("div", { class: "track-head-sub" }, volume, height),
          h("div", { class: "track-meta" }, metaText),
        ),
      );

      item.addEventListener("click", () => this.selectTrack(track.id));
      item.addEventListener("keydown", (e) => this._onTrackKey(e, track, index));
      item.addEventListener("dragstart", (e) => {
        e.dataTransfer.setData("text/studio-track", String(track.id));
        e.dataTransfer.effectAllowed = "move";
        item.style.opacity = "0.4";
      });
      item.addEventListener("dragend", () => (item.style.opacity = ""));
      item.addEventListener("dragover", (e) => {
        if (e.dataTransfer.types.includes("text/studio-track")) {
          e.preventDefault();
          item.classList.add("drag-over");
        }
      });
      item.addEventListener("dragleave", () => item.classList.remove("drag-over"));
      item.addEventListener("drop", (e) => {
        e.preventDefault();
        e.stopPropagation();
        item.classList.remove("drag-over");
        const dragId = parseInt(e.dataTransfer.getData("text/studio-track"), 10);
        if (!Number.isNaN(dragId) && dragId !== track.id) this.reorderTracks(dragId, index);
      });
      list.appendChild(item);

      const row = h("div", {
        class: `track-canvas-row${selected ? " selected-lane" : ""}`,
        style: { height: hh + "px" },
        dataset: { trackId: String(track.id) },
      });
      track._canvas = h("canvas", { id: `track-canvas-${track.id}`, "aria-hidden": "true" });
      row.appendChild(track._canvas);
      canvasContainer.appendChild(row);
    });
    this.appendRecordingLane();

    if (typeof lucide !== "undefined") lucide.createIcons();
    this.updateLanesWidth();
    this.drawTrackCanvases();
    this.updateStatus();
    if (this._focusTrackId != null) {
      list.querySelector(`[data-track-id="${this._focusTrackId}"]`)?.focus();
      this._focusTrackId = null;
    }
  },

  updateEmptyState() {
    const empty = $("lanes-empty");
    if (empty) empty.hidden = this.tracks.length > 0 || !!this.isRecording;
  },

  renderMixer() {
    const container = $("mixer-channels");
    if (!container) return;
    container.replaceChildren();
    for (const track of this.tracks) {
      const label = h("div", { class: "channel-label", title: track.name, style: { color: "var(--ink)" } }, track.name);
      const dot = h("span", { class: "channel-swatch", style: { background: this.trackColor(track) }, "aria-hidden": "true" });
      label.prepend(dot);
      const ch = h(
        "div",
        { class: "mixer-channel", dataset: { trackId: String(track.id) } },
        label,
        h(
          "div",
          { class: "channel-meter", "aria-hidden": "true" },
          h("div", { class: "meter-track" }, (track._meterL = h("div", { class: "meter-cover" }))),
          h("div", { class: "meter-track" }, (track._meterR = h("div", { class: "meter-cover" }))),
        ),
        h("input", {
          type: "range",
          min: "0",
          max: "150",
          value: String(Math.round(track.volume * 100)),
          class: "volume-fader",
          "aria-label": `Volume for ${track.name}`,
          oninput: (e) => this.setTrackVolume(track.id, e.target.value),
        }),
        h("input", {
          type: "range",
          min: "-100",
          max: "100",
          value: String(Math.round(track.pan * 100)),
          class: "channel-pan",
          title: "Pan",
          "aria-label": `Pan for ${track.name}`,
          oninput: (e) => this.setTrackPan(track.id, e.target.value),
        }),
        h("div", { class: "volume-db pan-readout" }, this.panLabel(track.pan)),
        h("div", { class: "volume-db vol-readout" }, this.toDB(track.volume)),
      );
      container.appendChild(ch);
    }
  },

  panLabel(p) {
    const v = Math.round(Math.abs(p) * 100);
    return v === 0 ? "C" : `${p < 0 ? "L" : "R"}${v}`;
  },

  // Update sliders and readouts in place (re-rendering would drop a drag).
  syncTrackControls(track) {
    const vol = Math.round(track.volume * 100);
    $("track-list")?.querySelectorAll(`.track-item[data-track-id="${track.id}"] .track-volume`).forEach((el) => {
      if (+el.value !== vol) el.value = vol;
    });
    const ch = $("mixer-channels")?.querySelector(`.mixer-channel[data-track-id="${track.id}"]`);
    if (ch) {
      const fader = ch.querySelector(".volume-fader");
      if (fader && +fader.value !== vol) fader.value = vol;
      const pan = ch.querySelector(".channel-pan");
      const pv = Math.round(track.pan * 100);
      if (pan && +pan.value !== pv) pan.value = pv;
      const vr = ch.querySelector(".vol-readout");
      if (vr) vr.textContent = this.toDB(track.volume);
      const pr = ch.querySelector(".pan-readout");
      if (pr) pr.textContent = this.panLabel(track.pan);
    }
  },

  _beginRename(trackId, nameEl) {
    const track = this.tracks.find((t) => t.id === trackId);
    if (!track) return;
    const input = h("input", { class: "track-name-input", value: track.name, "aria-label": "Track name", maxLength: 48 });
    nameEl.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      const v = input.value.trim();
      if (save && v && v !== track.name) {
        track.name = v.slice(0, 48);
        this.commit(`Rename track to ${track.name}`);
      }
      this._focusTrackId = trackId;
      this.renderTracks();
      this.renderMixer();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") finish(true);
      if (e.key === "Escape") finish(false);
      e.stopPropagation();
    });
    input.addEventListener("blur", () => finish(true));
    input.addEventListener("click", (e) => e.stopPropagation());
  },

  _onTrackKey(e, track, index) {
    const go = (i) => {
      const t = this.tracks[Math.max(0, Math.min(this.tracks.length - 1, i))];
      if (!t) return;
      this._focusTrackId = t.id;
      this.selectTrack(t.id);
    };
    if (e.target !== e.currentTarget) return; // keys inside buttons and sliders
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      const to = index + (e.key === "ArrowUp" ? -1 : 1);
      if (to >= 0 && to < this.tracks.length) {
        this._focusTrackId = track.id;
        this.reorderTracks(track.id, to);
      }
      return;
    }
    if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      e.stopPropagation();
      this._focusTrackId = track.id;
      const step = this.snapEnabled ? 60 / (this.bpm || 120) : 0.01;
      this.selectTrack(track.id);
      this._focusTrackId = track.id;
      if (!this.shiftTrack(track, e.key === "ArrowLeft" ? -step : step)) this._focusTrackId = null;
      return;
    }
    switch (e.key) {
      case "ArrowUp":
        e.preventDefault();
        go(index - 1);
        break;
      case "ArrowDown":
        e.preventDefault();
        go(index + 1);
        break;
      case "Home":
        e.preventDefault();
        go(0);
        break;
      case "End":
        e.preventDefault();
        go(this.tracks.length - 1);
        break;
      case "Enter":
      case "F2":
        e.preventDefault();
        this._beginRename(track.id, e.currentTarget.querySelector(".track-name"));
        break;
      default:
        return;
    }
    e.stopPropagation();
  },

  // ── waveform lanes ───────────────────────────────────────────────────
  drawTrackCanvases() {
    for (const track of this.tracks) this.drawLane(track);
    this.drawRecordingLane();
  },

  // Size a lane's canvas to its row; returns its context and size in CSS px.
  laneContext(canvas) {
    if (!canvas || !canvas.isConnected) return null;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.parentElement.clientWidth;
    const hgt = canvas.parentElement.clientHeight;
    if (w === 0 || hgt === 0) return null;
    const bw = Math.round(w * dpr);
    const bh = Math.round(hgt * dpr);
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return [ctx, w, hgt];
  },

  drawLane(track) {
    const lane = this.laneContext(track._canvas);
    if (lane) this.drawTrackWaveform(lane[0], track, lane[1], lane[2]);
  },

  /**
   * Show in a lane what an edit did. The audio has already changed; only the
   * drawing catches up.
   *   gap     `len` seconds were removed at `at`: the rest closes up
   *   insert  `len` seconds were added at `at`: the rest makes room
   *   shift   the whole sound moved by `dt` seconds
   *   morph   same length, new samples: the old shape turns into the new one
   *   reveal  a new waveform is drawn from left to right
   */
  playLaneFx(fx) {
    const track = fx && this.tracks.find((t) => t.id === fx.id);
    if (!track) return;
    if (fx.type === "morph" && (!fx.from || fx.from.length !== track.buffer.length)) return;
    track._stopFx?.();
    const state = { ...fx, k: 0 };
    track._fx = state;
    track._stopFx = tween(
      0,
      1,
      (k) => {
        if (track._fx !== state) return;
        state.k = k;
        this.drawLane(track);
      },
      {
        duration: { reveal: 700, morph: 420 }[fx.type] || 340,
        done: () => {
          if (track._fx === state) track._fx = null;
          this.drawLane(track);
        },
      },
    );
  },

  // One min/max column per pixel from the peak cache, so zooming out on long
  // audio costs the same as zooming in.
  drawTrackWaveform(ctx, track, w, hgt) {
    ctx.clearRect(0, 0, w, hgt);
    const t = this.tok || {};
    ctx.fillStyle = t.ruleStrong;
    ctx.globalAlpha = 0.6;
    ctx.fillRect(0, Math.floor(hgt / 2), w, 1);
    ctx.globalAlpha = 1;

    const buf = track.buffer;
    const sr = buf.sampleRate;
    const entry = getPeaks(buf);
    const scrollT = this.scrollLeft / this.pps;
    const half = hgt / 2;

    // While an edit is being shown, a column's time maps to another time in
    // the new buffer (null: nothing there yet).
    const fx = track._fx;
    let map = (time) => time;
    let end = buf.duration;
    let limit = w;
    let old = null;
    if (fx?.type === "gap") {
      const open = fx.len * (1 - fx.k);
      map = (time) => (time < fx.at ? time : time < fx.at + open ? null : time - open);
      end += open;
    } else if (fx?.type === "insert") {
      const open = fx.len * fx.k;
      map = (time) => (time < fx.at + open ? time : time - open + fx.len);
      end += open - fx.len;
    } else if (fx?.type === "shift") {
      const off = fx.drag ?? -fx.dt * (1 - fx.k);
      map = (time) => (time - off < 0 ? null : time - off);
      end += off;
    } else if (fx?.type === "morph") old = getPeaks(fx.from);
    else if (fx?.type === "reveal") limit = Math.min(w, end * this.pps - this.scrollLeft) * fx.k;

    const range = (peaks, time) => {
      const s0 = Math.floor(time * sr);
      if (s0 >= buf.length) return null;
      return peakRange(peaks, s0, Math.min(buf.length, Math.max(s0 + 1, Math.floor((time + 1 / this.pps) * sr))));
    };
    ctx.fillStyle = this.trackColor(track);
    for (let x = 0; x < limit; x++) {
      const time = map(scrollT + x / this.pps);
      if (time === null) continue;
      const now = range(entry, time);
      if (!now) break;
      let [lo, hi] = now;
      if (old) {
        const was = range(old, time);
        lo = was[0] + (lo - was[0]) * fx.k;
        hi = was[1] + (hi - was[1]) * fx.k;
      }
      const yTop = half - hi * half * 0.96;
      const yBot = half - lo * half * 0.96;
      ctx.fillRect(x, yTop, 1, Math.max(1, yBot - yTop));
    }
    // end-of-track edge
    const endX = end * this.pps - this.scrollLeft;
    if (endX >= 0 && endX < w) {
      ctx.fillStyle = t.ruleStrong;
      ctx.fillRect(endX, 0, 1, hgt);
    }
  },

  // ── the take being recorded ──────────────────────────────────────────
  // A lane of its own, drawn from the input level while the take grows.
  appendRecordingLane() {
    const list = $("track-list");
    const lanes = $("track-canvas-container");
    this._recLane = null;
    if (!this.isRecording || !list || !lanes) return;
    const style = { height: LANE_HEIGHTS.M + "px", "--track-color": "var(--oxygen)" };
    const head = h("div", { class: "track-item rec-item", style }, h("div", { class: "track-color" }), h("div", { class: "track-main" }, h("div", { class: "track-name" }, "Recording"), h("div", { class: "track-meta" }, "becomes a track when you stop")));
    this._recLane = h("canvas", { "aria-hidden": "true" });
    list.appendChild(head);
    lanes.appendChild(h("div", { class: "track-canvas-row", style: { height: LANE_HEIGHTS.M + "px" } }, this._recLane));
    return head;
  },

  startRecordingLane() {
    this._recPeaks = [];
    this._recEnd = this._recStartPos || 0;
    this.updateEmptyState();
    const head = this.appendRecordingLane();
    if (head) enter([head, this._recLane.parentElement], { y: 0, x: -24, stagger: 40 });
    this.updateLanesWidth();
    // A take that starts out of view would be invisible.
    this.ensureVisible(this._recEnd);
  },

  // One more reading; called every frame while recording.
  growRecordingLane() {
    if (!this._recPeaks) return;
    const { peak } = this._levels(this.inputAnalyser, this._inLevelBuf || (this._inLevelBuf = new Float32Array(this.inputAnalyser.fftSize)));
    const t = (this._recStartPos || 0) + (performance.now() - this.recordingStartTime) / 1000;
    this._recPeaks.push([t, Math.min(1, peak)]);
    this._recEnd = t;
    const inner = $("lanes-inner");
    if (inner && this.timeToX(t) + 60 > inner.offsetWidth) this.updateLanesWidth();
    if (!this.isPlaying) {
      this.updatePlayhead(t);
      this.updateTimeDisplay(t);
      this.followPlayhead(t);
    }
    this.drawRecordingLane();
  },

  drawRecordingLane() {
    const lane = this._recPeaks && this.laneContext(this._recLane);
    if (!lane) return;
    const [ctx, w, hgt] = lane;
    ctx.clearRect(0, 0, w, hgt);
    ctx.fillStyle = this.tok.ruleStrong;
    ctx.globalAlpha = 0.6;
    ctx.fillRect(0, Math.floor(hgt / 2), w, 1);
    ctx.globalAlpha = 1;
    ctx.fillStyle = this.tok.oxygen;
    let x0 = (this._recStartPos || 0) * this.pps - this.scrollLeft;
    for (const [t, peak] of this._recPeaks) {
      const x1 = t * this.pps - this.scrollLeft;
      if (x1 >= 0 && x0 <= w) {
        const bar = Math.max(1, peak * hgt * 0.96);
        ctx.fillRect(x0, (hgt - bar) / 2, Math.max(1, x1 - x0), bar);
      }
      x0 = x1;
    }
  },

  stopRecordingLane() {
    this._recPeaks = null;
    this._recEnd = 0;
    this._recLane = null;
    $("track-list")?.querySelector(".rec-item")?.remove();
    const lanes = $("track-canvas-container");
    if (lanes && lanes.children.length > this.tracks.length) lanes.lastElementChild.remove();
    this.updateEmptyState();
    this.updateLanesWidth();
  },

  // ── ruler (only the visible window is built) ─────────────────────────
  drawTimeRuler() {
    const ruler = $("time-ruler");
    const ticks = $("ruler-ticks");
    if (!ruler || !ticks) return;
    ruler.style.width = this.contentWidth() + "px";
    ticks.replaceChildren();
    if (this.totalDuration === 0 && !this.isRecording) return;
    const scroll = $("lanes-scroll");
    const vw = scroll ? scroll.clientWidth : 900;
    const t0 = Math.max(0, (this.scrollLeft - 80) / this.pps);
    const t1 = (this.scrollLeft + vw + 80) / this.pps;

    const steps = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];
    const interval = steps.find((s) => s * this.pps >= 80) || 3600;
    const frag = document.createDocumentFragment();

    // beat grid while snap is on
    const beat = 60 / (this.bpm || 120);
    if (this.snapEnabled && beat * this.pps >= 12 && (t1 - t0) / beat < 700) {
      for (let b = Math.floor(t0 / beat); b * beat <= t1; b++) {
        frag.appendChild(h("div", { class: "ruler-tick minor", style: { left: this.timeToX(b * beat) + "px" } }));
      }
    }
    for (let k = Math.floor(t0 / interval); k * interval <= t1; k++) {
      const t = k * interval;
      frag.appendChild(
        h("div", { class: "ruler-tick", style: { left: this.timeToX(t) + "px" } }, this.fmtTime(t, interval < 1)),
      );
    }
    ticks.appendChild(frag);
  },

  // ── playhead, selection, markers ─────────────────────────────────────
  updatePlayhead(p) {
    const ph = $("playhead");
    if (!ph) return;
    const pos = p === undefined ? this.position : p;
    ph.style.display = this.tracks.length || this.isRecording ? "" : "none";
    ph.style.transform = `translateX(${this.timeToX(pos)}px)`;
  },

  // keep the playhead in view while playing (unless the user is scrolling)
  followPlayhead(p) {
    const scroll = $("lanes-scroll");
    if (!scroll || !(this.isPlaying || this.isRecording) || this._dragging) return;
    if (performance.now() - (this._userScrollAt || 0) < 1800) return;
    const x = this.timeToX(p);
    const left = scroll.scrollLeft + this.listW;
    const right = scroll.scrollLeft + scroll.clientWidth - 40;
    if (x > right || x < left) {
      this._programmaticScroll = true;
      scroll.scrollLeft = Math.max(0, x - this.listW - (scroll.clientWidth - this.listW) * 0.15);
    }
  },

  updateSelection() {
    const overlay = $("selection-overlay");
    if (overlay) {
      if (this.hasSelection && this.totalDuration > 0) {
        const a = Math.min(this.selection.start, this.selection.end);
        const b = Math.max(this.selection.start, this.selection.end);
        overlay.style.display = "block";
        overlay.style.left = this.timeToX(a) + "px";
        overlay.style.width = (b - a) * this.pps + "px";
      } else {
        overlay.style.display = "none";
      }
    }
    this.updateLoopBar();
    this.updateStatus();
  },

  updateLoopBar() {
    const bar = $("loop-bar");
    if (!bar) return;
    const r = this._loopRegion();
    bar.hidden = !r;
    if (r) {
      bar.style.left = this.timeToX(r[0]) + "px";
      bar.style.width = (r[1] - r[0]) * this.pps + "px";
    }
  },

  drawMarkers() {
    const layer = $("markers-layer");
    if (!layer) return;
    layer.replaceChildren();
    this.markers.forEach((m, i) => {
      layer.appendChild(
        h(
          "div",
          { class: "marker", style: { left: this.timeToX(m.time) + "px" } },
          h(
            "button",
            {
              class: "marker-label",
              type: "button",
              title: `${m.label} at ${this.fmtTime(m.time, true)}. Click to jump here, Shift+click to remove.`,
              "aria-label": `Marker ${m.label} at ${this.fmtTime(m.time, true)}`,
              onclick: (e) => {
                if (e.shiftKey) this.removeMarker(i);
                else this.seek(m.time);
              },
            },
            m.label,
          ),
        ),
      );
    });
  },

  // ── readouts ─────────────────────────────────────────────────────────
  updateTimeDisplay(p) {
    const pos = p === undefined ? this.position : p;
    const cur = $("current-time");
    const tot = $("total-time");
    const a = this.fmtTime(pos, true);
    if (cur && cur.textContent !== a) cur.textContent = a;
    const b = this.fmtTime(this.totalDuration, true);
    if (tot && tot.textContent !== b) tot.textContent = b;
  },

  updateStatus() {
    const set = (id, text) => {
      const el = $(id);
      if (el && el.textContent !== text) el.textContent = text;
    };
    if (this.hasSelection) {
      const a = Math.min(this.selection.start, this.selection.end);
      const b = Math.max(this.selection.start, this.selection.end);
      set("status-selection", `selection ${this.fmtTime(a, true)} to ${this.fmtTime(b, true)} (${(b - a).toFixed(2)} s)`);
    } else {
      set("status-selection", `playhead ${this.fmtTime(this.position, true)}${this.snapEnabled ? " · snap on" : ""}`);
    }
    set("status-zoom", `${Math.round(this.pps)} px/s`);
    set("status-speed", `${this.rate}× speed`);
    set("status-sr", this.ctx ? `${(this.ctx.sampleRate / 1000).toFixed(1)} kHz` : "no audio");
    set("status-tracks", this.tracks.length + (this.tracks.length === 1 ? " track" : " tracks"));
    set("status-duration", this.fmtDuration(this.totalDuration));
  },

  updateExportSummary() {
    const el = $("export-summary");
    const btn = $("export-btn");
    if (btn) btn.disabled = this.tracks.length === 0;
    if (!el) return;
    if (!this.tracks.length) {
      el.textContent = "No tracks to export yet. Import or record some audio first.";
      return;
    }
    const names = { gate: "gate", eq: "EQ", compressor: "compressor", reverb: "reverb", delay: "delay", limiter: "limiter" };
    const on = Object.keys(names).filter((k) => this.fxSettings[k].enabled).map((k) => names[k]);
    const audible = this.tracks.filter((t) => this.effectiveGain(t) > 0).length;
    el.textContent = `${audible} of ${this.tracks.length} tracks audible, ${this.fmtDuration(this.totalDuration)}. Effects: ${on.length ? on.join(", ") : "none"}.`;
  },

  // ── canvases ─────────────────────────────────────────────────────────
  initCanvases() {
    this.vizCanvas = $("visualizer-canvas");
    this.vizCtx = this.vizCanvas?.getContext("2d");
    this.eqCanvas = $("eq-canvas");
    this.eqCtx = this.eqCanvas?.getContext("2d");
    this.relayoutCanvases();
    if (window.ResizeObserver && !this._canvasRO) {
      const ro = new ResizeObserver(() => this.relayout());
      for (const el of [this.vizCanvas?.parentElement, this.eqCanvas?.parentElement, $("lanes-scroll")])
        if (el) ro.observe(el);
      this._canvasRO = ro;
    }
  },

  relayoutCanvases() {
    if (this.vizCanvas) this.resizeCanvas(this.vizCanvas);
    if (this.eqCanvas) this.resizeCanvas(this.eqCanvas);
  },

  relayout() {
    this.relayoutCanvases();
    this.updateLanesWidth();
    this.drawTrackCanvases();
    this.drawEQCurve();
    if (!this.isPlaying && !this.isRecording) this.drawEmptyVisualizer();
  },

  resizeCanvas(canvas) {
    const parent = canvas.parentElement;
    if (!parent) return;
    const dpr = window.devicePixelRatio || 1;
    const w = parent.clientWidth;
    const hgt = parent.clientHeight;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(hgt * dpr));
    canvas.style.width = w + "px";
    canvas.style.height = hgt + "px";
    canvas.getContext("2d").setTransform(dpr, 0, 0, dpr, 0, 0);
  },

  _vizSize() {
    const dpr = window.devicePixelRatio || 1;
    return [this.vizCanvas.width / dpr, this.vizCanvas.height / dpr];
  },

  drawEmptyVisualizer() {
    if (!this.vizCtx || !this.vizCanvas) return;
    const ctx = this.vizCtx;
    const [w, hgt] = this._vizSize();
    const t = this.tok;
    ctx.clearRect(0, 0, w, hgt);
    ctx.strokeStyle = t.rule;
    ctx.lineWidth = 1;
    for (let i = 1; i < 5; i++) {
      ctx.beginPath();
      ctx.moveTo(0, Math.round((hgt * i) / 5) + 0.5);
      ctx.lineTo(w, Math.round((hgt * i) / 5) + 0.5);
      ctx.stroke();
    }
    ctx.fillStyle = t.graphite;
    ctx.font = `500 13px ${this.tokenFont}`;
    ctx.textAlign = "center";
    ctx.fillText("Play or record to see the analyser", w / 2, hgt / 2 + 4);
    ctx.textAlign = "start";
  },

  drawVisualizer() {
    if (!this.vizCtx || !this.vizCanvas || !this.analyser) return;
    const ctx = this.vizCtx;
    const [w, hgt] = this._vizSize();
    const t = this.tok;
    ctx.clearRect(0, 0, w, hgt);

    if (this.visMode === "spectrum") {
      const an = this.analyser;
      const bins = an.frequencyBinCount;
      const data = this._freq || (this._freq = new Float32Array(bins));
      an.getFloatFrequencyData(data);
      const nyquist = this.ctx.sampleRate / 2;
      const bars = Math.max(16, Math.min(110, Math.floor(w / 5)));
      const gap = 1;
      const bw = w / bars - gap;
      const minDb = -90;
      const maxDb = -10;
      ctx.fillStyle = t.nitrogen;
      for (let i = 0; i < bars; i++) {
        const f0 = 20 * Math.pow(1000, i / bars);
        const f1 = 20 * Math.pow(1000, (i + 1) / bars);
        const b0 = Math.max(0, Math.floor((f0 / nyquist) * bins));
        const b1 = Math.min(bins - 1, Math.max(b0, Math.ceil((f1 / nyquist) * bins)));
        let peak = -Infinity;
        for (let b = b0; b <= b1; b++) if (data[b] > peak) peak = data[b];
        const norm = Math.max(0, Math.min(1, (peak - minDb) / (maxDb - minDb)));
        const bh = norm * (hgt - 16);
        ctx.globalAlpha = 0.35 + norm * 0.65;
        ctx.fillRect(i * (bw + gap), hgt - 16 - bh, bw, bh);
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = t.graphite;
      ctx.font = `500 11px ${this.tokenFont}`;
      for (const f of [100, 1000, 10000]) {
        const x = (Math.log(f / 20) / Math.log(1000)) * w;
        ctx.fillText(f >= 1000 ? `${f / 1000}k` : String(f), Math.min(w - 20, x), hgt - 3);
      }
    } else if (this.visMode === "waveform") {
      // rolling level history: one column per frame, loudest peak of L and R
      const hist = this._hist;
      const cols = Math.min(hist.length, Math.floor(w / 2));
      const mid = hgt / 2;
      ctx.fillStyle = t.nitrogen;
      for (let i = 0; i < cols; i++) {
        const v = hist[hist.length - 1 - i];
        const bh = Math.max(1, v * (hgt - 8));
        ctx.fillRect(w - (i + 1) * 2, mid - bh / 2, 1.5, bh);
      }
      ctx.fillStyle = t.ruleStrong;
      ctx.fillRect(0, Math.floor(mid), w, 1);
    } else {
      // oscilloscope, triggered on a rising zero crossing so the trace holds still
      const an = this.analyser;
      const n = an.fftSize;
      const data = this._time || (this._time = new Float32Array(n));
      an.getFloatTimeDomainData(data);
      let start = 0;
      for (let i = 1; i < n / 2; i++) {
        if (data[i - 1] < 0 && data[i] >= 0) {
          start = i;
          break;
        }
      }
      const len = n / 2;
      ctx.strokeStyle = t.ruleStrong;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, Math.floor(hgt / 2) + 0.5);
      ctx.lineTo(w, Math.floor(hgt / 2) + 0.5);
      ctx.stroke();
      ctx.strokeStyle = t.nitrogen;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < len; i++) {
        const x = (i / (len - 1)) * w;
        const y = (0.5 - data[start + i] * 0.45) * hgt;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  },

  // Live input trace while recording
  drawLiveWaveform() {
    if (!this.vizCtx || !this.vizCanvas || !this.inputAnalyser) return;
    const ctx = this.vizCtx;
    const [w, hgt] = this._vizSize();
    const t = this.tok;
    const data = this._inTime || (this._inTime = new Float32Array(this.inputAnalyser.fftSize));
    this.inputAnalyser.getFloatTimeDomainData(data);
    ctx.clearRect(0, 0, w, hgt);
    ctx.strokeStyle = t.ruleStrong;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, Math.floor(hgt / 2) + 0.5);
    ctx.lineTo(w, Math.floor(hgt / 2) + 0.5);
    ctx.stroke();
    ctx.strokeStyle = t.oxygen;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < data.length; i++) {
      const x = (i / (data.length - 1)) * w;
      const y = (0.5 - data[i] * 0.5) * hgt;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  },

  // EQ: summed response of the nine peaking filters on a log frequency axis
  drawEQCurve() {
    if (!this.eqCtx || !this.eqCanvas) return;
    const ctx = this.eqCtx;
    const dpr = window.devicePixelRatio || 1;
    const w = this.eqCanvas.width / dpr;
    const hgt = this.eqCanvas.height / dpr;
    const t = this.tok;
    if (!t) return;
    ctx.clearRect(0, 0, w, hgt);
    const xOf = (f) => (Math.log(f / 20) / Math.log(1000)) * w;
    const yOf = (db) => hgt / 2 - (db / 12) * (hgt / 2 - 6);

    ctx.lineWidth = 1;
    ctx.strokeStyle = t.rule;
    for (const db of [-12, -6, 6, 12]) {
      ctx.beginPath();
      ctx.moveTo(0, Math.round(yOf(db)) + 0.5);
      ctx.lineTo(w, Math.round(yOf(db)) + 0.5);
      ctx.stroke();
    }
    for (const f of [100, 1000, 10000]) {
      ctx.beginPath();
      ctx.moveTo(Math.round(xOf(f)) + 0.5, 0);
      ctx.lineTo(Math.round(xOf(f)) + 0.5, hgt);
      ctx.stroke();
    }
    ctx.strokeStyle = t.ruleStrong;
    ctx.beginPath();
    ctx.moveTo(0, Math.round(yOf(0)) + 0.5);
    ctx.lineTo(w, Math.round(yOf(0)) + 0.5);
    ctx.stroke();

    ctx.fillStyle = t.graphite;
    ctx.font = `500 10px ${this.tokenFont}`;
    [[100, "100"], [1000, "1k"], [10000, "10k"]].forEach(([f, label]) => ctx.fillText(label, xOf(f) + 3, hgt - 3));
    ctx.fillText("+12 dB", 4, 11);

    const on = this.fxSettings.eq.enabled;
    const N = Math.max(32, Math.floor(w / 3));
    const freqs = new Float32Array(N);
    for (let i = 0; i < N; i++) freqs[i] = 20 * Math.pow(1000, i / (N - 1));
    const resp = eqResponseDb(this.fxSettings.eq.gains, freqs, this.ctx ? this.ctx.sampleRate : 48000);
    ctx.globalAlpha = on ? 1 : 0.45;
    ctx.strokeStyle = t.nitrogen;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < N; i++) {
      const x = (i / (N - 1)) * w;
      const y = yOf(Math.max(-14, Math.min(14, resp[i])));
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.fillStyle = t.nitrogen;
    this.fxSettings.eq.gains.forEach((g, i) => {
      ctx.beginPath();
      ctx.arc(xOf(this.eqFreqs[i]), yOf(g), 3.5, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  },

  // ── meters (true peak / RMS from time-domain data) ───────────────────
  _levels(analyser, buf) {
    analyser.getFloatTimeDomainData(buf);
    let peak = 0;
    let sum = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = buf[i];
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
      sum += v * v;
    }
    return { peak, rms: Math.sqrt(sum / buf.length) };
  },

  drawMeters() {
    const m = this._meter;
    if (this.anL && this.anR) {
      const L = this._levels(this.anL, m.bufL);
      const R = this._levels(this.anR, m.bufR);
      const peaks = [L.peak, R.peak];
      const ids = ["l", "r"];
      const now = performance.now();
      peaks.forEach((p, i) => {
        const db = p > 0 ? 20 * Math.log10(p) : -120;
        const target = dbToPct(db);
        m.lvl[i] = Math.max(target, m.lvl[i] - 3.2); // fast attack, slow fall
        if (target >= m.hold[i]) {
          m.hold[i] = target;
          m.holdAt[i] = now;
        } else if (now - m.holdAt[i] > 1300) {
          m.hold[i] = Math.max(target, m.hold[i] - 1.2);
        }
        const cover = $(`master-meter-${ids[i]}`);
        if (cover) cover.style.height = 100 - m.lvl[i] + "%";
        const pk = $(`master-peak-${ids[i]}`);
        if (pk) pk.style.bottom = Math.min(98, m.hold[i]) + "%";
      });
      const top = Math.max(L.peak, R.peak);
      if (top > m.maxPeak) {
        m.maxPeak = top;
        const el = $("master-peak-db");
        if (el) el.textContent = `peak ${top > 0 ? (20 * Math.log10(top)).toFixed(1) : "-inf"} dB`;
      }
      if (top >= 0.999 && !m.clipped) {
        m.clipped = true;
        this.setClipLed(true);
      }
    }

    for (const track of this.tracks) {
      const l = track._meterL;
      if (!l || !l.isConnected) continue;
      const { peak } = this._levels(track.analyser, m.bufT);
      const db = peak > 0 ? 20 * Math.log10(peak) : -120;
      const pct = dbToPct(db);
      const prev = track._lvl || 0;
      const next = Math.max(pct, prev - 3.2);
      track._lvl = next;
      l.style.height = 100 - next + "%";
      if (track._meterR) track._meterR.style.height = 100 - next + "%";
    }
  },

  setClipLed(on) {
    const led = $("master-clip");
    if (!led) return;
    led.classList.toggle("on", on);
    led.setAttribute("aria-label", on ? "Clip indicator, clipped. Press to clear." : "Clip indicator, off. Press to clear.");
  },

  resetMeters() {
    const m = this._meter;
    m.lvl = [0, 0];
    m.hold = [0, 0];
    m.holdAt = [0, 0];
    m.maxPeak = 0;
    m.clipped = false;
    this.setClipLed(false);
    const el = $("master-peak-db");
    if (el) el.textContent = "peak -inf";
    this.clearMeters();
  },

  clearMeters() {
    for (const id of ["master-meter-l", "master-meter-r"]) {
      const el = $(id);
      if (el) el.style.height = "100%";
    }
    for (const id of ["master-peak-l", "master-peak-r"]) {
      const el = $(id);
      if (el) el.style.bottom = "0%";
    }
    this._meter.lvl = [0, 0];
    this._meter.hold = [0, 0];
    for (const track of this.tracks) {
      track._lvl = 0;
      if (track._meterL) track._meterL.style.height = "100%";
      if (track._meterR) track._meterR.style.height = "100%";
    }
  },
};
