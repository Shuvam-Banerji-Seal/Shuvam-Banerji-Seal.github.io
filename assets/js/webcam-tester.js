// ── Webcam tester + Air guitar ──────────────────────────────────────────
// Everything runs locally: a getUserMedia feed with a live report (real
// resolution, measured frame rate, dropped frames, resolution probe), an
// exposure check, camera controls the driver exposes, snapshots, video
// recording, a microphone level test and a left/right speaker test. The
// "Ready for a call?" list sums the tests up as they run. The optional
// air-guitar mode (air-guitar.js) uses MediaPipe hand tracking.

import "./air-guitar.js";
import { EASE, burst, enter, flash, moving, roll } from "./motion-kit.js";

const $ = (id) => document.getElementById(id);

const PROBE_SIZES = [
  [320, 240],
  [640, 360],
  [640, 480],
  [800, 600],
  [1280, 720],
  [1280, 960],
  [1600, 900],
  [1920, 1080],
  [2560, 1440],
  [3840, 2160],
];

// Slider-style controls a driver may expose through MediaStreamTrack.
const CAM_CONTROLS = [
  ["zoom", "Zoom"],
  ["brightness", "Brightness"],
  ["contrast", "Contrast"],
  ["saturation", "Saturation"],
  ["sharpness", "Sharpness"],
  ["exposureCompensation", "Exposure compensation"],
  ["focusDistance", "Focus distance"],
];

const MAX_CAPTURES = 12;
const MAX_RECORD_SECONDS = 300;

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "text") node.textContent = value;
    else if (key === "class") node.className = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) {
    node.append(child);
  }
  return node;
}

function fmtTime(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function fmtBytes(n) {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function isTyping(target) {
  return Boolean(
    target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable),
  );
}

/** Swap a button's lucide icon (lucide replaces <i> with <svg> once). */
function setIcon(button, name) {
  const holder = button.querySelector("i, svg");
  if (!holder || holder.getAttribute("data-lucide") === name) return;
  const i = document.createElement("i");
  i.setAttribute("data-lucide", name);
  i.setAttribute("aria-hidden", "true");
  holder.replaceWith(i);
  if (typeof lucide !== "undefined") lucide.createIcons();
}

function stamp() {
  return new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\..*/, "")
    .replace("T", "-");
}

/* ───────────────────────── Ready for a call? ───────────────────────── */

const CALL_LABEL = { wait: "Not checked", good: "Good", warn: "Look at this" };

/** One verdict per test, filled in while the tests below run. */
class CallCheck {
  constructor() {
    this.rows = new Map();
    for (const li of document.querySelectorAll("#wc-call [data-check]")) {
      this.rows.set(li.dataset.check, {
        li,
        verdict: li.querySelector(".wc-call-verdict"),
        text: li.querySelector(".wc-call-text"),
        state: "wait",
        next: "wait",
        streak: 0,
      });
    }
    this.celebrated = false;
  }

  /** `need`: readings in a row before a changed verdict counts, so it does not flicker. */
  set(id, state, text, need = 1) {
    const row = this.rows.get(id);
    if (!row) return;
    if (state !== row.state) {
      row.streak = state === row.next ? row.streak + 1 : 1;
      row.next = state;
      if (row.streak < need) return;
      row.state = state;
      row.li.dataset.state = state;
      roll(row.verdict, CALL_LABEL[state]);
      flash(row.li, { colour: "var(--surface-2)" });
      this.sum();
    } else {
      row.next = state;
      row.streak = 0;
    }
    if (row.text.textContent !== text) row.text.textContent = text;
  }

  sum() {
    const rows = [...this.rows.values()];
    const warn = rows.filter((r) => r.state === "warn");
    const good = rows.filter((r) => r.state === "good");
    const names = warn.map((r) => r.li.querySelector(".wc-call-name").textContent.toLowerCase());
    let text = `${good.length} of ${rows.length} checked and fine.`;
    if (warn.length) text = `Look at: ${names.join(", ")}. ${good.length} of ${rows.length} are fine.`;
    else if (good.length === rows.length) text = "All five are fine. You are ready for a call.";
    $("wc-call-sum").textContent = text;
    if (good.length === rows.length && !this.celebrated) {
      this.celebrated = true;
      burst($("wc-call-sum"));
    }
  }
}

/* ───────────────────────── Camera ───────────────────────── */

class WebcamTester {
  constructor() {
    this.stream = null;
    this.video = $("cam");
    this.stage = $("stage");
    this.mirrored = true;
    this.gridOn = false;
    this.frozen = false;
    this.startToken = 0;
    this.starting = false;
    this.fpsFrames = 0;
    this.fpsLast = performance.now();
    this.fpsValue = 0;
    this.rafId = null;
    this.vfcId = null;
    this.histTimer = null;
    this.hudTimer = null;
    this.toastTimer = null;
    this.probing = false;
    this.probeResults = [];
    this.requested = { w: 1280, h: 720, fps: 0 };
    this.permission = "unknown";
    this.devices = { cams: [], mics: [], outs: [] };
    this.captures = []; // {node, url}
    this.recorder = null;
    this.recChunks = [];
    this.recStart = 0;
    this.recAudioStream = null;
    this.guitarMode = false;

    this.histCanvas = document.createElement("canvas");
    this.histCanvas.width = 96;
    this.histCanvas.height = 54;
    this.histCtx = this.histCanvas.getContext("2d", {
      willReadFrequently: true,
    });

    this.bind();
    this.watchPermission();
    this.populateDevices();
    this.renderHud();
    this.setState("Camera off");
  }

  // ── wiring ────────────────────────────────────────────────────────────
  bind() {
    $("start-btn").addEventListener("click", () => this.toggleCamera());
    $("stage-start-btn").addEventListener("click", () => this.start());
    $("snapshot-btn").addEventListener("click", () => this.snapshot());
    $("record-btn").addEventListener("click", () => this.toggleRecord());
    $("mirror-btn").addEventListener("click", () => this.toggleMirror());
    $("grid-btn").addEventListener("click", () => this.toggleGrid());
    $("freeze-btn").addEventListener("click", () => this.toggleFreeze());
    $("fs-btn").addEventListener("click", () => this.fullscreen());
    $("probe-btn").addEventListener("click", () => this.probe());
    $("wc-call-btn").addEventListener("click", () => this.checkForCall());
    $("stage-nocam-btn").addEventListener("click", () => this.playWithoutCamera());
    $("copy-report-btn").addEventListener("click", () => this.copyReport());
    for (const id of ["device-select", "res-select", "fps-select"]) {
      $(id).addEventListener("change", () => {
        if (this.stream) this.start();
      });
    }

    this.video.addEventListener("loadedmetadata", () => this.syncRatio());
    this.video.addEventListener("resize", () => {
      this.syncRatio();
      this.readTrackStats();
    });

    // The grid is drawn to the stage's pixel size, so redraw when it changes.
    if (window.ResizeObserver) {
      this.stageObserver = new ResizeObserver(() => {
        if (this.gridOn) this.drawGrid();
      });
      this.stageObserver.observe(this.stage);
    }

    if (navigator.mediaDevices?.addEventListener) {
      navigator.mediaDevices.addEventListener("devicechange", () =>
        this.populateDevices(),
      );
    }

    document.addEventListener("keydown", (e) => this.onKey(e));
    window.addEventListener("pagehide", () => this.dispose());
  }

  onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
    if (this.guitarMode) return;
    switch (e.key.toLowerCase()) {
      case "s":
        this.snapshot();
        break;
      case "r":
        this.toggleRecord();
        break;
      case "m":
        this.toggleMirror();
        break;
      case "g":
        this.toggleGrid();
        break;
      case "p":
        this.toggleFreeze();
        break;
      case "f":
        this.fullscreen();
        break;
      default:
    }
  }

  // ── lifecycle ─────────────────────────────────────────────────────────
  toggleCamera() {
    if (this.stream || this.starting) this.stop();
    else this.start();
  }

  async start() {
    const token = ++this.startToken;
    this.clearError();

    if (!navigator.mediaDevices?.getUserMedia) {
      this.renderError(
        Object.assign(new Error("This browser does not expose camera APIs here."), {
          name: "InsecureContext",
        }),
      );
      return;
    }

    const [w, h] = $("res-select").value.split("x").map(Number);
    const fps = Number($("fps-select").value) || 0;
    const deviceId = $("device-select").value;
    this.requested = { w, h, fps };

    const video = { width: { ideal: w }, height: { ideal: h } };
    if (fps) video.frameRate = { ideal: fps };
    if (deviceId) video.deviceId = { exact: deviceId };

    this.stopStream();
    this.starting = true;
    this.syncButtons();
    this.setState("Starting the camera");

    try {
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video,
        });
      } catch (err) {
        // A size or frame rate the camera cannot do: fall back to its
        // defaults instead of leaving the user with nothing.
        if (
          err.name === "OverconstrainedError" &&
          err.constraint &&
          err.constraint !== "deviceId"
        ) {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: deviceId ? { deviceId: { exact: deviceId } } : true,
          });
          this.toast(
            `This camera cannot do ${w}×${h}${fps ? ` at ${fps} fps` : ""}. Showing its default mode.`,
          );
        } else {
          throw err;
        }
      }
      if (token !== this.startToken) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.stream = stream;
      this.video.srcObject = stream;
      this.frozen = false;
      await this.video.play().catch(() => {});

      const track = stream.getVideoTracks()[0];
      track.addEventListener("ended", () =>
        this.stop("The camera was disconnected or another app took it."),
      );
      track.addEventListener("mute", () =>
        this.toast("The system has paused the camera."),
      );
      track.addEventListener("unmute", () => this.toast("Camera is back."));

      this.setEmpty(false);
      enter(this.video, { y: 0, scale: 0.97 });
      this.starting = false;
      await this.populateDevices();
      this.readTrackStats();
      this.syncRatio();
      this.startFps();
      this.startHistogram();
      this.buildCamControls();
      this.syncButtons();
      this.renderHud();
      this.updatePermission();
      window.AirGuitar?.attach(this.stream);
    } catch (e) {
      if (token === this.startToken) {
        this.starting = false;
        this.stopStream();
        this.renderError(e);
        this.syncButtons();
      }
    }
  }

  /** Camera, then microphone, then a tone, so one press covers a call. */
  async checkForCall() {
    const btn = $("wc-call-btn");
    btn.disabled = true;
    try {
      if (!this.stream) await this.start();
      if (!mic.stream) await mic.start();
      await speakers.tone(0, "both sides");
    } finally {
      btn.disabled = false;
    }
  }

  /** The air guitar can be played with a finger or the mouse alone. */
  playWithoutCamera() {
    this.clearError();
    this.setEmpty(false);
    this.stage.classList.add("no-camera");
    window.AirGuitar?.show();
    window.AirGuitar?.say("Drag across the strings to strum, or press one string. Chords are along the top.");
  }

  /** The panel that covers the stage while there is no picture. */
  setEmpty(on) {
    $("stage-empty").hidden = !on;
    this.stage.classList.toggle("is-empty", on);
    this.stage.classList.remove("no-camera");
  }

  /** Stop the camera. `reason` is shown to the user (unplugged, etc.). */
  stop(reason) {
    this.startToken += 1;
    this.starting = false;
    this.stopStream();
    this.setEmpty(true);
    $("stage-empty-title").textContent = reason
      ? "The camera stopped"
      : "The camera is off";
    $("stage-empty-text").textContent =
      reason ||
      "Start the camera to see the live picture, its real resolution and frame rate. Your browser asks for permission first. The video stays on this device.";
    if (reason) this.toast(reason);
    this.syncButtons();
    this.renderHud();
  }

  /** Release the camera and everything that depends on it. */
  stopStream() {
    if (this.recorder) this.stopRecording();
    this.stopFps();
    this.stopHistogram();
    this.stopProbe = true;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.video.srcObject = null;
    this.frozen = false;
    $("freeze-btn").setAttribute("aria-pressed", "false");
    $("live-dot").classList.remove("live", "rec");
    this.setState("Camera off");
    for (const id of [
      "stat-res",
      "stat-fps",
      "stat-aspect",
      "stat-device",
      "stat-req",
      "stat-drop",
      "stat-facing",
      "stat-caps",
    ]) {
      $(id).textContent = "–";
    }
    $("img-summary").textContent = "Start the camera to measure exposure.";
    $("img-detail").textContent = "";
    this.clearHistogram();
    $("cam-controls").hidden = true;
    $("cam-controls").textContent = "";
  }

  dispose() {
    this.stop();
    mic.stop();
    speakers.dispose();
    for (const c of this.captures) URL.revokeObjectURL(c.url);
    this.captures = [];
    window.AirGuitar?.dispose?.();
  }

  syncButtons() {
    const live = Boolean(this.stream);
    $("start-btn-label").textContent = this.starting
      ? "Starting…"
      : live
        ? "Stop camera"
        : "Start camera";
    $("start-btn").classList.toggle("primary", !live);
    $("stage-start-btn").disabled = this.starting;
    for (const id of ["snapshot-btn", "record-btn", "freeze-btn", "probe-btn"]) {
      $(id).disabled = !live || (id === "probe-btn" && this.probing);
    }
    setIcon($("start-btn"), live ? "square" : "play");
  }

  setState(text) {
    $("wc-state").textContent = text;
  }

  // ── errors ────────────────────────────────────────────────────────────
  clearError() {
    const box = $("err-box");
    box.classList.remove("show");
    box.textContent = "";
  }

  renderError(e) {
    let title;
    let body;
    switch (e.name) {
      case "NotAllowedError":
      case "PermissionDeniedError":
        title = "Camera permission was denied.";
        body =
          "Click the camera or lock icon in the address bar, allow camera access for this site, then press Start camera again.";
        break;
      case "NotFoundError":
      case "DevicesNotFoundError":
        title = "No camera was found.";
        body = "Connect a webcam, check that it is not disabled in system settings, then try again.";
        break;
      case "OverconstrainedError":
        title = "That camera is not available.";
        body =
          "The chosen device is gone. Pick another camera from the list or choose the default.";
        $("device-select").value = "";
        break;
      case "NotReadableError":
      case "TrackStartError":
        title = "The camera is busy.";
        body =
          "Another app or browser tab is using it. Close that app and try again.";
        break;
      case "InsecureContext":
        title = "Camera access needs a secure page.";
        body = "Open this page over HTTPS (or on localhost).";
        break;
      case "NotSupportedError":
      case "AbortError":
        title = "The browser could not open the camera.";
        body =
          "Camera capture is not available in this browser or window. Try a regular browser window over HTTPS.";
        break;
      case "SecurityError":
        title = "The browser blocked camera access.";
        body = "A page policy or a browser setting disables the camera here.";
        break;
      default:
        title = "Camera error.";
        body = e.message || e.name || "Unknown error.";
    }
    const box = $("err-box");
    box.textContent = "";
    box.append(el("strong", { text: title }), document.createElement("br"), body);
    box.classList.add("show");
    calls.set("picture", "warn", `${title} ${body}`);
    this.setEmpty(true);
    $("stage-empty-title").textContent = title.replace(/\.$/, "");
    $("stage-empty-text").textContent = body;
    this.setState("Camera off");
    const gs = $("guitar-status");
    if (gs && this.guitarMode) gs.textContent = `${title} ${body}`;
  }

  async watchPermission() {
    try {
      const status = await navigator.permissions.query({ name: "camera" });
      this.permissionStatus = status;
      status.addEventListener("change", () => this.updatePermission());
    } catch (e) {
      /* Firefox and Safari do not expose camera permission state */
    }
    this.updatePermission();
  }

  updatePermission() {
    const state = this.permissionStatus?.state;
    this.permission = state || (this.stream ? "granted" : "unknown");
    const labels = {
      granted: "Allowed",
      denied: "Blocked in the browser",
      prompt: "Asks when you start",
      unknown: "Not reported by this browser",
    };
    $("stat-perm").textContent = labels[this.permission] || this.permission;
  }

  // ── devices & stats ───────────────────────────────────────────────────
  async populateDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    let devices = [];
    try {
      devices = await navigator.mediaDevices.enumerateDevices();
    } catch (e) {
      return;
    }
    const cams = devices.filter((d) => d.kind === "videoinput");
    const mics = devices.filter((d) => d.kind === "audioinput");
    const outs = devices.filter((d) => d.kind === "audiooutput");
    this.devices = { cams, mics, outs };

    const fill = (id, list, fallback, noun) => {
      const sel = $(id);
      const current = sel.value;
      sel.textContent = "";
      sel.append(el("option", { value: "", text: fallback }));
      list.forEach((d, i) => {
        if (!d.deviceId || d.deviceId === "default") return;
        sel.append(
          el("option", { value: d.deviceId, text: d.label || `${noun} ${i + 1}` }),
        );
      });
      if (current && list.some((d) => d.deviceId === current)) sel.value = current;
    };
    fill("device-select", cams, "Default camera", "Camera");
    fill("mic-select", mics, "Default microphone", "Microphone");
    fill("speaker-select", outs, "Default output", "Output");
    $("speaker-select").hidden = !outs.length;

    const active = this.stream?.getVideoTracks()[0];
    if (active) {
      const id = active.getSettings().deviceId;
      if (id && cams.some((d) => d.deviceId === id)) $("device-select").value = id;
    }
  }

  readTrackStats() {
    const track = this.stream?.getVideoTracks()[0];
    if (!track) return;
    const s = track.getSettings();
    const res = s.width ? `${s.width}×${s.height}` : "\u2013";
    $("stat-res").textContent = res;
    $("stat-aspect").textContent = s.width
      ? this.ratio(s.width / s.height)
      : s.aspectRatio
        ? this.ratio(s.aspectRatio)
        : "\u2013";
    if (s.frameRate && !this.fpsValue) {
      $("stat-fps").textContent = `${Math.round(s.frameRate)} fps (reported)`;
    }
    const label = track.label || "camera";
    $("stat-device").textContent = label;
    $("stat-facing").textContent = s.facingMode || "Not reported";

    const { w, h, fps } = this.requested;
    const asked = `${w}×${h}${fps ? ` at ${fps} fps` : ""}`;
    const same = s.width === w && s.height === h;
    $("stat-req").textContent = same
      ? `${asked} (matched)`
      : `${asked}, got ${res}`;

    const caps = track.getCapabilities ? track.getCapabilities() : null;
    if (caps && caps.width && caps.height) {
      const maxFps = caps.frameRate?.max ? `, up to ${Math.round(caps.frameRate.max)} fps` : "";
      $("stat-caps").textContent = `${caps.width.min}–${caps.width.max} × ${caps.height.min}–${caps.height.max}${maxFps}`;
    } else {
      $("stat-caps").textContent = "Not reported by this browser";
    }
    if (s.width) {
      const lines = Math.min(s.width, s.height);
      if (lines >= 720) calls.set("picture", "good", `${res}. Sharp enough for any call.`);
      else if (lines >= 480) calls.set("picture", "good", `${res}. Fine in a small window; choose 720p for a sharper picture.`);
      else calls.set("picture", "warn", `${res} is small and will look soft. Choose a larger size above.`);
    }
    this.setState(
      `Live, ${res}${this.fpsValue ? `, ${this.fpsValue} fps` : ""}${this.recorder ? ", recording" : ""}`,
    );
    $("live-dot").classList.add("live");
    this.renderHud();
  }

  syncRatio() {
    const { videoWidth: w, videoHeight: h } = this.video;
    if (w && h) this.stage.style.setProperty("--wc-ratio", (w / h).toFixed(4));
  }

  // ── frame rate ────────────────────────────────────────────────────────
  startFps() {
    this.stopFps();
    this.fpsFrames = 0;
    this.fpsValue = 0;
    this.fpsLast = performance.now();
    const useVfc = typeof this.video.requestVideoFrameCallback === "function";
    const tick = () => {
      this.fpsFrames += 1;
      const now = performance.now();
      if (now - this.fpsLast >= 1000) {
        this.fpsValue = Math.round((this.fpsFrames * 1000) / (now - this.fpsLast));
        $("stat-fps").textContent = `${this.fpsValue} fps (measured)`;
        if (!document.hidden && !this.frozen && !this.guitarMode) {
          const slow = this.fpsValue < 15;
          calls.set(
            "motion",
            slow ? "warn" : "good",
            slow
              ? `${this.fpsValue} frames a second looks choppy. More light or a smaller size usually helps.`
              : `${this.fpsValue} frames a second${this.fpsValue < 24 ? ". Good enough for a call" : ""}.`,
            2,
          );
        }
        this.updateDropped();
        this.fpsFrames = 0;
        this.fpsLast = now;
        this.renderHud();
      }
      if (this.stream) schedule();
    };
    const schedule = () => {
      if (useVfc) this.vfcId = this.video.requestVideoFrameCallback(tick);
      else this.rafId = requestAnimationFrame(tick);
    };
    schedule();
  }

  stopFps() {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    if (this.vfcId && this.video.cancelVideoFrameCallback) {
      this.video.cancelVideoFrameCallback(this.vfcId);
    }
    this.rafId = null;
    this.vfcId = null;
    this.fpsValue = 0;
  }

  updateDropped() {
    const q = this.video.getVideoPlaybackQuality?.();
    if (!q || !q.totalVideoFrames) {
      $("stat-drop").textContent = "Not reported by this browser";
      return;
    }
    const pct = (q.droppedVideoFrames / q.totalVideoFrames) * 100;
    $("stat-drop").textContent = `${q.droppedVideoFrames} of ${q.totalVideoFrames} (${pct.toFixed(1)}%)`;
  }

  // ── HUD ───────────────────────────────────────────────────────────────
  renderHud() {
    const hud = $("hud");
    hud.textContent = "";
    if (!this.stream) return;
    const s = this.stream.getVideoTracks()[0]?.getSettings() || {};
    if (s.width) hud.append(el("span", { class: "hud-chip", text: `${s.width}×${s.height}` }));
    if (this.frozen) hud.append(el("span", { class: "hud-chip", text: "Frozen" }));
    else if (this.fpsValue) hud.append(el("span", { class: "hud-chip", text: `${this.fpsValue} fps` }));
    if (this.recorder) {
      hud.append(
        el("span", {
          class: "hud-chip rec",
          text: `Recording ${fmtTime((Date.now() - this.recStart) / 1000)}`,
        }),
      );
    }
  }

  // ── exposure check ────────────────────────────────────────────────────
  startHistogram() {
    this.stopHistogram();
    this.histTimer = window.setInterval(() => this.measureImage(), 350);
  }

  stopHistogram() {
    if (this.histTimer) window.clearInterval(this.histTimer);
    this.histTimer = null;
  }

  measureImage() {
    if (document.hidden || this.guitarMode || !this.stream || this.video.readyState < 2) return;
    const { width: cw, height: ch } = this.histCanvas;
    this.histCtx.drawImage(this.video, 0, 0, cw, ch);
    let data;
    try {
      data = this.histCtx.getImageData(0, 0, cw, ch).data;
    } catch (e) {
      return;
    }
    const bins = new Array(64).fill(0);
    let sum = 0;
    let low = 0;
    let high = 0;
    const n = cw * ch;
    for (let i = 0; i < data.length; i += 4) {
      const y = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      bins[Math.min(63, y >> 2)] += 1;
      sum += y;
      if (y <= 4) low += 1;
      if (y >= 251) high += 1;
    }
    const mean = sum / n / 255;
    const lowPct = (low / n) * 100;
    const highPct = (high / n) * 100;
    this.drawHistogram(bins, n);

    let summary = "Exposure looks balanced.";
    let hint = "";
    if (mean < 0.18) {
      summary = "The picture is dark.";
      hint = "Add light in front of you, or turn off any bright window behind you.";
    } else if (mean > 0.75) {
      summary = "The picture is very bright.";
      hint = "Reduce the light on your face or lower the camera's exposure.";
    } else if (highPct > 5) {
      summary = "Highlights are clipping.";
      hint = "Bright areas are pure white. Move away from the window or lamp.";
    } else if (lowPct > 25) {
      summary = "Large areas are pure black.";
      hint = "Shadow detail is lost. Add a soft light on the dark side.";
    }
    calls.set("light", hint ? "warn" : "good", hint ? `${summary} ${hint}` : summary, 3);
    $("img-summary").textContent = summary;
    $("img-detail").textContent = `Average brightness ${Math.round(mean * 100)}%. Clipped shadows ${lowPct.toFixed(1)}%, clipped highlights ${highPct.toFixed(1)}%. ${hint}`.trim();
  }

  drawHistogram(bins, n) {
    const canvas = $("hist-canvas");
    const ctx = canvas.getContext("2d");
    const cs = getComputedStyle(document.documentElement);
    const ink = cs.getPropertyValue("--graphite").trim() || "#888";
    const rule = cs.getPropertyValue("--rule-strong").trim() || "#aaa";
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = rule;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h - 0.5);
    ctx.lineTo(w, h - 0.5);
    ctx.stroke();
    const max = Math.max(...bins, n * 0.02);
    const bw = w / bins.length;
    ctx.fillStyle = ink;
    bins.forEach((v, i) => {
      const bh = Math.round((v / max) * (h - 4));
      ctx.fillRect(i * bw, h - bh, Math.ceil(bw) - 1, bh);
    });
  }

  clearHistogram() {
    const canvas = $("hist-canvas");
    canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
  }

  // ── camera controls the driver exposes ────────────────────────────────
  buildCamControls() {
    const wrap = $("cam-controls");
    wrap.textContent = "";
    const track = this.stream?.getVideoTracks()[0];
    const caps = track?.getCapabilities ? track.getCapabilities() : null;
    if (!caps) {
      wrap.hidden = true;
      return;
    }
    const settings = track.getSettings();
    let added = 0;
    for (const [key, label] of CAM_CONTROLS) {
      const c = caps[key];
      if (!c || typeof c.min !== "number" || c.max <= c.min) continue;
      const id = `cc-${key}`;
      const out = el("output", { for: id, text: String(settings[key] ?? c.min) });
      const input = el("input", {
        type: "range",
        id,
        min: String(c.min),
        max: String(c.max),
        step: String(c.step || (c.max - c.min) / 100),
      });
      input.value = String(settings[key] ?? c.min);
      input.addEventListener("input", async () => {
        out.textContent = input.value;
        try {
          await track.applyConstraints({ advanced: [{ [key]: Number(input.value) }] });
        } catch (e) {
          out.textContent = "not accepted";
        }
      });
      wrap.append(
        el("div", { class: "wc-slider" }, el("label", { for: id, text: label }), input, out),
      );
      added += 1;
    }
    wrap.hidden = added === 0;
    if (added) {
      const reset = el("button", { type: "button", class: "wc-btn", text: "Reset controls" });
      reset.addEventListener("click", () => this.resetCamControls());
      wrap.append(reset);
    }
  }

  async resetCamControls() {
    const track = this.stream?.getVideoTracks()[0];
    if (!track) return;
    try {
      await track.applyConstraints({
        width: { ideal: this.requested.w },
        height: { ideal: this.requested.h },
      });
    } catch (e) {
      /* ignore */
    }
    this.buildCamControls();
  }

  // ── resolution probe ──────────────────────────────────────────────────
  async probe() {
    const track = this.stream?.getVideoTracks()[0];
    if (!track || this.probing) return;
    this.probing = true;
    this.stopProbe = false;
    this.probeResults = [];
    this.syncButtons();
    const original = track.getSettings();
    const body = $("probe-body");
    body.textContent = "";
    $("probe-table").hidden = false;
    const msg = $("probe-msg");

    for (const [w, h] of PROBE_SIZES) {
      if (this.stopProbe || track.readyState !== "live") break;
      msg.textContent = `Testing ${w}×${h}…`;
      let result;
      try {
        await track.applyConstraints({ width: { exact: w }, height: { exact: h } });
        await new Promise((r) => setTimeout(r, 250));
        const s = track.getSettings();
        const gotSame = s.width === w && s.height === h;
        result = {
          w,
          h,
          ok: gotSame,
          note: gotSame ? "Accepted" : `Gave ${s.width}×${s.height}`,
          got: `${s.width}×${s.height}${s.frameRate ? ` at ${Math.round(s.frameRate)} fps` : ""}`,
        };
      } catch (e) {
        result = { w, h, ok: false, note: "Not supported", got: "–" };
      }
      this.probeResults.push(result);
      body.append(
        el(
          "tr",
          {},
          el("td", { class: "num", text: `${w}×${h}` }),
          el("td", { class: result.ok ? "ok" : "no", text: result.note }),
          el("td", { class: "num", text: result.got }),
        ),
      );
    }

    if (track.readyState === "live") {
      try {
        await track.applyConstraints({
          width: { ideal: original.width || this.requested.w },
          height: { ideal: original.height || this.requested.h },
          ...(original.frameRate ? { frameRate: { ideal: original.frameRate } } : {}),
        });
      } catch (e) {
        /* the camera keeps whatever mode it ended in */
      }
    }
    const accepted = this.probeResults.filter((r) => r.ok).length;
    msg.textContent = this.stopProbe
      ? "Probe cancelled."
      : `Done. The camera accepted ${accepted} of ${this.probeResults.length} sizes. Some browsers scale video in software, so an accepted size is not always the sensor's native mode.`;
    this.probing = false;
    this.syncButtons();
    this.readTrackStats();
  }

  // ── report ────────────────────────────────────────────────────────────
  buildReport() {
    const rows = [
      ["Resolution", "stat-res"],
      ["Frame rate", "stat-fps"],
      ["Aspect", "stat-aspect"],
      ["Device", "stat-device"],
      ["Requested", "stat-req"],
      ["Dropped frames", "stat-drop"],
      ["Camera facing", "stat-facing"],
      ["Permission", "stat-perm"],
      ["Reported range", "stat-caps"],
    ];
    const lines = [
      "Webcam report",
      new Date().toString(),
      `Browser: ${navigator.userAgent}`,
      "",
      ...rows.map(([k, id]) => `${k}: ${$(id).textContent}`),
      `Cameras listed: ${this.devices.cams.length}`,
      `Microphones listed: ${this.devices.mics.length}`,
    ];
    const track = this.stream?.getVideoTracks()[0];
    if (track) {
      const s = track.getSettings();
      lines.push("", "Track settings:");
      for (const [k, v] of Object.entries(s)) lines.push(`  ${k}: ${v}`);
    }
    if (this.probeResults.length) {
      lines.push("", "Resolution probe:");
      for (const r of this.probeResults) {
        lines.push(`  ${r.w}x${r.h}: ${r.note}${r.ok ? ` (${r.got})` : ""}`);
      }
    }
    return lines.join("\n");
  }

  async copyReport() {
    const text = this.buildReport();
    try {
      await navigator.clipboard.writeText(text);
      this.toast("Report copied to the clipboard.");
    } catch (e) {
      // Clipboard API blocked: select a temporary textarea instead.
      const ta = el("textarea", { "aria-hidden": "true" });
      ta.value = text;
      ta.style.cssText = "position:fixed;opacity:0;pointer-events:none";
      document.body.append(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch (err) {
        ok = false;
      }
      ta.remove();
      this.toast(ok ? "Report copied to the clipboard." : "Copying is not allowed here.");
    }
  }

  // ── captures ──────────────────────────────────────────────────────────
  addCapture(node, url) {
    $("snaps").prepend(node);
    $("snaps").hidden = false;
    this.captures.unshift({ node, url });
    while (this.captures.length > MAX_CAPTURES) {
      const old = this.captures.pop();
      old.node.remove();
      URL.revokeObjectURL(old.url);
    }
    $("snaps-empty").hidden = true;
    this.flyFromStage(node);
  }

  /** The new capture travels from the live picture to its place in the list. */
  flyFromStage(node) {
    if (!moving()) return;
    const media = node.firstElementChild;
    const run = () => {
      const a = this.stage.getBoundingClientRect();
      const b = media.getBoundingClientRect();
      if (!b.width || !b.height) return;
      media.animate(
        [
          {
            transformOrigin: "0 0",
            transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width}, ${a.height / b.height})`,
            opacity: 0.9,
          },
          { transformOrigin: "0 0", transform: "none", opacity: 1 },
        ],
        { duration: 480, easing: EASE },
      );
    };
    if (media.decode) media.decode().then(run, () => {});
    else enter(node);
  }

  removeCapture(node) {
    const i = this.captures.findIndex((c) => c.node === node);
    if (i >= 0) {
      URL.revokeObjectURL(this.captures[i].url);
      this.captures.splice(i, 1);
    }
    node.remove();
    $("snaps-empty").hidden = this.captures.length > 0;
  }

  snapshot() {
    const v = this.video;
    if (!this.stream || !v.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const ctx = c.getContext("2d");
    if (this.mirrored) {
      ctx.translate(c.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(v, 0, 0);
    const name = `webcam-${stamp()}.png`;
    $("wc-flash").classList.remove("go");
    void $("wc-flash").offsetWidth;
    $("wc-flash").classList.add("go");

    c.toBlob((blob) => {
      if (!blob) {
        this.toast("The browser could not encode the snapshot.");
        return;
      }
      const url = URL.createObjectURL(blob);
      const img = el("img", { src: url, alt: `Snapshot ${c.width} by ${c.height}` });
      const save = el("a", { href: url, download: name, text: "Save" });
      const copy = el("button", { type: "button", text: "Copy" });
      copy.addEventListener("click", async () => {
        try {
          await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
          this.toast("Image copied.");
        } catch (e) {
          this.toast("Copying images is not allowed here. Use Save.");
        }
      });
      const remove = el("button", { type: "button", text: "Remove" });
      const item = el(
        "div",
        { class: "snap-item" },
        img,
        el(
          "div",
          { class: "snap-meta" },
          el("span", { text: `${c.width}×${c.height} ${fmtBytes(blob.size)}` }),
          save,
          copy,
          remove,
        ),
      );
      remove.addEventListener("click", () => this.removeCapture(item));
      this.addCapture(item, url);
      this.toast(`Snapshot taken (${c.width}×${c.height}). Use Save to download it.`);
    }, "image/png");
  }

  // ── recording ─────────────────────────────────────────────────────────
  pickMime() {
    if (!window.MediaRecorder) return "";
    const list = [
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp8,opus",
      "video/webm",
      "video/mp4",
    ];
    return list.find((m) => MediaRecorder.isTypeSupported(m)) || "";
  }

  async toggleRecord() {
    if (this.recorder) {
      this.stopRecording();
      return;
    }
    if (!this.stream) return;
    if (!window.MediaRecorder) {
      this.toast("This browser cannot record video.");
      return;
    }
    const tracks = [...this.stream.getVideoTracks()];
    this.recAudioStream = null;
    if ($("rec-audio").checked) {
      try {
        const mid = $("mic-select").value;
        this.recAudioStream = await navigator.mediaDevices.getUserMedia({
          audio: mid ? { deviceId: { exact: mid } } : true,
        });
        tracks.push(...this.recAudioStream.getAudioTracks());
      } catch (e) {
        this.toast("Microphone unavailable. Recording video only.");
        this.recAudioStream = null;
      }
    }
    // The camera may have stopped while the microphone prompt was open.
    if (!this.stream) {
      this.recAudioStream?.getTracks().forEach((t) => t.stop());
      return;
    }
    const mime = this.pickMime();
    let rec;
    try {
      rec = new MediaRecorder(new MediaStream(tracks), {
        ...(mime ? { mimeType: mime } : {}),
        videoBitsPerSecond: 2500000,
      });
    } catch (e) {
      this.recAudioStream?.getTracks().forEach((t) => t.stop());
      this.toast("Recording could not start.");
      return;
    }
    this.recChunks = [];
    rec.ondataavailable = (ev) => {
      if (ev.data.size > 0) this.recChunks.push(ev.data);
    };
    rec.onstop = () => this.finishRecording(rec);
    rec.onerror = () => {
      this.toast("Recording failed.");
      this.stopRecording();
    };
    this.recorder = rec;
    this.recStart = Date.now();
    rec.start(1000);
    $("record-btn").classList.add("recording");
    $("record-btn").setAttribute("aria-pressed", "true");
    $("record-btn-label").textContent = "Stop recording";
    $("live-dot").classList.add("rec");
    this.stage.classList.add("is-recording");
    setIcon($("record-btn"), "square");
    enter($("record-btn").querySelector("svg, i"), { y: 0, scale: 0.3 });
    this.setState("Recording");
    this.hudTimer = window.setInterval(() => {
      this.renderHud();
      if ((Date.now() - this.recStart) / 1000 >= MAX_RECORD_SECONDS) {
        this.toast("Reached the five minute limit. Recording stopped.");
        this.stopRecording();
      }
    }, 500);
    this.renderHud();
  }

  stopRecording() {
    const rec = this.recorder;
    if (!rec) return;
    window.clearInterval(this.hudTimer);
    this.hudTimer = null;
    if (rec.state !== "inactive") rec.stop();
    else this.finishRecording(rec);
  }

  finishRecording(rec) {
    if (this.recorder !== rec) return;
    const seconds = (Date.now() - this.recStart) / 1000;
    const chunks = this.recChunks;
    this.recorder = null;
    this.recChunks = [];
    this.recAudioStream?.getTracks().forEach((t) => t.stop());
    this.recAudioStream = null;
    $("record-btn").classList.remove("recording");
    $("record-btn").setAttribute("aria-pressed", "false");
    $("record-btn-label").textContent = "Record video";
    $("live-dot").classList.remove("rec");
    this.stage.classList.remove("is-recording");
    setIcon($("record-btn"), "circle");
    if (this.stream) this.readTrackStats();
    else this.setState("Camera off");
    this.renderHud();
    if (!chunks.length) return;
    const type = rec.mimeType || chunks[0].type || "video/webm";
    const blob = new Blob(chunks, { type });
    const url = URL.createObjectURL(blob);
    const ext = type.includes("mp4") ? "mp4" : "webm";
    const name = `webcam-${stamp()}.${ext}`;
    const player = el("video", { src: url, controls: "", preload: "metadata", playsinline: "" });
    // MediaRecorder leaves the length out of a webm, which breaks the seek
    // bar. Jumping far ahead makes the browser work the length out.
    player.addEventListener(
      "loadedmetadata",
      () => {
        if (Number.isFinite(player.duration)) return;
        player.addEventListener("durationchange", () => (player.currentTime = 0), { once: true });
        player.currentTime = 1e7;
      },
      { once: true },
    );
    const save = el("a", { href: url, download: name, text: "Save" });
    const remove = el("button", { type: "button", text: "Remove" });
    const item = el(
      "div",
      { class: "snap-item" },
      player,
      el(
        "div",
        { class: "snap-meta" },
        el("span", { text: `${fmtTime(seconds)}, ${fmtBytes(blob.size)} ${ext}` }),
        save,
        remove,
      ),
    );
    remove.addEventListener("click", () => this.removeCapture(item));
    this.addCapture(item, url);
    this.toast("Recording saved below. Use Save to download it.");
  }

  // ── view toggles ──────────────────────────────────────────────────────
  toggleFreeze() {
    if (!this.stream) return;
    this.frozen = !this.frozen;
    if (this.frozen) this.video.pause();
    else this.video.play().catch(() => {});
    $("freeze-btn").setAttribute("aria-pressed", String(this.frozen));
    this.renderHud();
  }

  toggleGrid() {
    this.gridOn = !this.gridOn;
    $("grid-btn").setAttribute("aria-pressed", String(this.gridOn));
    this.drawGrid();
  }

  drawGrid() {
    let g = $("grid-canvas");
    if (!this.gridOn) {
      g?.remove();
      return;
    }
    if (!g) {
      g = document.createElement("canvas");
      g.id = "grid-canvas";
      g.className = "overlay";
      g.style.pointerEvents = "none";
      g.setAttribute("aria-hidden", "true");
      this.stage.appendChild(g);
    }
    const r = this.stage.getBoundingClientRect();
    g.width = Math.round(r.width);
    g.height = Math.round(r.height);
    const ctx = g.getContext("2d");
    ctx.clearRect(0, 0, g.width, g.height);
    // Drawn over live video, so white lines with a dark edge read on any picture.
    for (const [style, width] of [["rgba(0,0,0,0.45)", 3], ["rgba(255,255,255,0.8)", 1]]) {
      ctx.strokeStyle = style;
      ctx.lineWidth = width;
      for (let i = 1; i < 3; i++) {
        const x = (g.width / 3) * i;
        const y = (g.height / 3) * i;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, g.height);
        ctx.moveTo(0, y);
        ctx.lineTo(g.width, y);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(g.width / 2, g.height / 2, 12, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  toggleMirror() {
    this.mirrored = !this.mirrored;
    this.stage.classList.toggle("mirrored", this.mirrored);
    $("mirror-btn").classList.toggle("toggled", this.mirrored);
    $("mirror-btn").setAttribute("aria-pressed", String(this.mirrored));
  }

  fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else this.stage.requestFullscreen?.().catch(() => {});
  }

  toast(msg) {
    const t = $("wc-toast");
    t.textContent = msg;
    t.hidden = false;
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      t.hidden = true;
    }, 3200);
  }

  ratio(ar) {
    const known = [
      [16 / 9, "16:9"],
      [4 / 3, "4:3"],
      [21 / 9, "21:9"],
      [3 / 2, "3:2"],
      [1, "1:1"],
      [9 / 16, "9:16"],
    ];
    for (const [v, label] of known) {
      if (Math.abs(ar - v) < 0.02) return label;
    }
    return ar.toFixed(2);
  }
}

/* ───────────────────────── Microphone ───────────────────────── */

class MicTester {
  constructor() {
    this.stream = null;
    this.ctx = null;
    this.analyser = null;
    this.rafId = null;
    this.peak = -80;
    this.peakAt = 0;
    this.level = -80;
    this.lastAria = 0;
    this.lastLoud = 0;
    this.startedAt = 0;
    this.recording = false;
    this.audioUrl = null;
  }

  bind() {
    $("mic-btn").addEventListener("click", () => this.toggle());
    $("mic-rec-btn").addEventListener("click", () => this.recordClip());
    $("mic-select").addEventListener("change", () => {
      if (this.stream) this.start();
    });
    $("mic-processing").addEventListener("change", () => {
      if (this.stream) this.start();
    });
  }

  message(text) {
    $("mic-msg").textContent = text;
  }

  toggle() {
    if (this.stream) this.stop();
    else this.start();
  }

  async start() {
    this.stop(true);
    if (!navigator.mediaDevices?.getUserMedia) {
      this.message("This browser cannot open the microphone here. Use HTTPS or localhost.");
      return;
    }
    const proc = $("mic-processing").checked;
    const id = $("mic-select").value;
    $("mic-btn-label").textContent = "Starting…";
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(id ? { deviceId: { exact: id } } : {}),
          echoCancellation: proc,
          noiseSuppression: proc,
          autoGainControl: proc,
        },
      });
    } catch (e) {
      $("mic-btn-label").textContent = "Start microphone test";
      const msgs = {
        NotAllowedError: "Microphone permission was denied. Allow it in the address bar and try again.",
        NotFoundError: "No microphone was found. Connect one and try again.",
        NotReadableError: "The microphone is busy in another app.",
        OverconstrainedError: "That microphone is not available. Choose another one.",
      };
      const why = msgs[e.name] || `Microphone error: ${e.message || e.name}`;
      this.message(why);
      calls.set("mic", "warn", why);
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    const source = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    // Analyser only: nothing is sent to the speakers, so no feedback.
    source.connect(this.analyser);
    this.stream.getAudioTracks()[0].addEventListener("ended", () => {
      this.stop();
      this.message("The microphone was disconnected.");
    });
    this.startedAt = performance.now();
    this.lastLoud = this.startedAt;
    this.heardMs = 0;
    this.clipMs = 0;
    this.lastDraw = this.startedAt;
    this.peak = -80;
    $("mic-btn-label").textContent = "Stop microphone test";
    $("mic-btn").setAttribute("aria-pressed", "true");
    $("mic-rec-btn").disabled = false;
    this.message("Speak or clap. The bar shows the level in decibels below full scale.");
    webcam.populateDevices();
    this.loop();
  }

  stop(restarting = false) {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.ctx) this.ctx.close().catch(() => {});
    this.ctx = null;
    this.analyser = null;
    if (!restarting) {
      $("mic-btn-label").textContent = "Start microphone test";
      $("mic-btn").setAttribute("aria-pressed", "false");
      $("mic-rec-btn").disabled = true;
      $("mic-fill").style.width = "0";
      $("mic-peak").style.left = "0";
      $("mic-db").textContent = "–";
      $("mic-peak-db").textContent = "–";
      const meter = $("mic-meter");
      meter.setAttribute("aria-valuenow", "-80");
      meter.setAttribute("aria-valuetext", "Microphone off");
    }
  }

  loop() {
    const data = new Float32Array(this.analyser.fftSize);
    const draw = () => {
      if (!this.analyser) return;
      this.rafId = requestAnimationFrame(draw);
      this.analyser.getFloatTimeDomainData(data);
      let sum = 0;
      let pk = 0;
      for (let i = 0; i < data.length; i++) {
        const a = Math.abs(data[i]);
        sum += a * a;
        if (a > pk) pk = a;
      }
      const rms = Math.sqrt(sum / data.length);
      const db = Math.max(-80, 20 * Math.log10(rms || 1e-5));
      const pkDb = Math.max(-80, 20 * Math.log10(pk || 1e-5));
      const now = performance.now();
      const dt = Math.min(250, now - this.lastDraw);
      this.lastDraw = now;
      // Fast attack, slow release (36 dB a second), like a real meter.
      this.level = db > this.level ? db : Math.max(db, this.level - dt * 0.036);
      if (pkDb >= this.peak || now - this.peakAt > 1500) {
        this.peak = pkDb;
        this.peakAt = now;
      }
      if (db > -55) this.lastLoud = now;
      // The tone from the speaker test must not count as the user's voice.
      if (db > -45 && now > speakers.quietAt) this.heardMs += dt;
      // Clipping counts when it lasts: one click is not a wrong input gain.
      this.clipMs = pkDb > -1 ? this.clipMs + dt : Math.max(0, this.clipMs - dt * 0.1);
      const pct = ((Math.max(this.level, -80) + 80) / 80) * 100;
      const fill = $("mic-fill");
      fill.style.width = `${pct}%`;
      fill.classList.toggle("hot", pkDb > -3);
      $("mic-peak").style.left = `calc(${((this.peak + 80) / 80) * 100}% - 2px)`;
      $("mic-db").textContent = `${this.level.toFixed(0)} dB`;
      $("mic-peak-db").textContent = `${this.peak.toFixed(0)} dB`;
      if (now - this.lastAria > 500) {
        this.lastAria = now;
        const meter = $("mic-meter");
        meter.setAttribute("aria-valuenow", String(Math.round(this.level)));
        meter.setAttribute("aria-valuetext", `${Math.round(this.level)} decibels`);
        if (this.clipMs > 150) calls.set("mic", "warn", "Too loud, the sound is clipping. Move back or lower the input gain.");
        else if (this.heardMs > 250) calls.set("mic", "good", `Heard you, with peaks at ${Math.min(0, this.peak).toFixed(0)} dB.`, 2);
        else if (now - this.startedAt > 4000) calls.set("mic", "warn", "Nothing heard yet. Say something, or check the mute switch and the chosen microphone.");
        if (pkDb > -1) {
          this.message("The signal is clipping. Move back from the microphone or lower its input gain.");
        } else if (now - this.lastLoud > 3000 && now - this.startedAt > 3000) {
          this.message("No sound detected. Check the mute switch, the cable, or choose another microphone.");
        }
      }
    };
    draw();
  }

  recordClip() {
    if (!this.stream || this.recording || !window.MediaRecorder) {
      if (!window.MediaRecorder) this.message("This browser cannot record audio.");
      return;
    }
    const rec = new MediaRecorder(this.stream);
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      this.recording = false;
      $("mic-rec-btn").disabled = !this.stream;
      if (!chunks.length) return;
      if (this.audioUrl) URL.revokeObjectURL(this.audioUrl);
      this.audioUrl = URL.createObjectURL(new Blob(chunks, { type: rec.mimeType }));
      const audio = $("mic-audio");
      audio.src = this.audioUrl;
      audio.hidden = false;
      audio.play().then(
        () => this.message("Playing back what the microphone heard."),
        () => this.message("Recorded. Press play to hear it."),
      );
    };
    this.recording = true;
    $("mic-rec-btn").disabled = true;
    this.message("Recording for 5 seconds. Speak normally.");
    rec.start();
    const label = $("mic-rec-label");
    const idle = label.textContent;
    let left = 5;
    roll(label, `Recording, ${left} s left`);
    const timer = window.setInterval(() => {
      left -= 1;
      if (left > 0 && rec.state !== "inactive") {
        roll(label, `Recording, ${left} s left`);
        return;
      }
      window.clearInterval(timer);
      label.textContent = idle;
      if (rec.state !== "inactive") rec.stop();
    }, 1000);
  }
}

/* ───────────────────────── Speakers ───────────────────────── */

class SpeakerTester {
  constructor() {
    this.ctx = null;
    this.quietAt = 0; // when the last test sound has died away
  }

  bind() {
    $("spk-left-btn").addEventListener("click", () => this.tone(-1, "left"));
    $("spk-right-btn").addEventListener("click", () => this.tone(1, "right"));
    $("spk-both-btn").addEventListener("click", () => this.tone(0, "both sides"));
    $("spk-sweep-btn").addEventListener("click", () => this.sweep());
    $("speaker-select").addEventListener("change", () => this.route());
    $("wc-heard-yes").addEventListener("click", () => {
      calls.set("sound", "good", "You heard the test tone.");
      this.ask(false);
    });
    $("wc-heard-no").addEventListener("click", () => {
      calls.set("sound", "warn", "Check the volume, the output device below and any headphones, then play the tone again.");
      this.ask(false);
    });
  }

  message(text) {
    $("spk-msg").textContent = text;
  }

  async ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) {
        this.message("This browser cannot play test sounds.");
        return null;
      }
      this.ctx = new AC();
    }
    if (this.ctx.state === "suspended") await this.ctx.resume().catch(() => {});
    await this.route(true);
    return this.ctx;
  }

  async route(quiet = false) {
    const id = $("speaker-select").value;
    if (!this.ctx) return;
    if (typeof this.ctx.setSinkId === "function") {
      try {
        await this.ctx.setSinkId(id || "");
      } catch (e) {
        this.message("Could not switch to that output. Using the default.");
      }
    } else if (id && !quiet) {
      this.message("This browser cannot pick an output device, so sound uses the system default.");
    }
  }

  /** Only the user can say whether the tone was heard. */
  ask(on) {
    const box = $("wc-heard");
    if (box.hidden === !on) return;
    box.hidden = !on;
    if (on) enter(box, { y: 0, x: 10 });
  }

  async tone(pan, side) {
    const ctx = await this.ensure();
    if (!ctx) return;
    this.quietAt = performance.now() + 1700;
    this.ask(true);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    osc.frequency.value = 440;
    const t = ctx.currentTime;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.25, t + 0.03);
    gain.gain.setValueAtTime(0.25, t + 0.9);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
    osc.connect(gain);
    if (panner) {
      panner.pan.value = pan;
      gain.connect(panner);
      panner.connect(ctx.destination);
    } else {
      gain.connect(ctx.destination);
    }
    osc.start(t);
    osc.stop(t + 1.15);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
      panner?.disconnect();
    };
    this.message(`Playing a 440 Hz tone on ${side}. You should hear it on ${side} only.`);
  }

  async sweep() {
    const ctx = await this.ensure();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const t = ctx.currentTime;
    osc.frequency.setValueAtTime(100, t);
    osc.frequency.exponentialRampToValueAtTime(10000, t + 4);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.18, t + 0.05);
    gain.gain.setValueAtTime(0.18, t + 3.9);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 4.1);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 4.2);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
    this.message("Playing a 4 second sweep from 100 Hz to 10 kHz. Listen for buzzes or gaps.");
  }

  dispose() {
    if (this.ctx) this.ctx.close().catch(() => {});
    this.ctx = null;
  }
}

/* ───────────────────────── Boot ───────────────────────── */

const calls = new CallCheck();
const webcam = new WebcamTester();
const mic = new MicTester();
const speakers = new SpeakerTester();
mic.bind();
speakers.bind();
window.webcamTester = webcam;

// Mode tabs (camera test / air guitar), with roving focus and arrow keys.
const tabs = [...document.querySelectorAll(".wc-mode-btn")];

async function selectMode(btn, focus = false) {
  tabs.forEach((b) => {
    const on = b === btn;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
  });
  if (focus) btn.focus();
  const guitar = btn.dataset.wcmode === "guitar";
  webcam.guitarMode = guitar;
  $("tester-controls").style.display = guitar ? "none" : "";
  $("guitar-controls").style.display = guitar ? "" : "none";
  $("stage-nocam-btn").hidden = !guitar;
  if (!guitar && !webcam.stream) webcam.setEmpty(true);
  if (guitar) {
    if (webcam.recorder) webcam.stopRecording();
    if (!webcam.stream) await webcam.start();
    window.AirGuitar?.show();
  } else {
    window.AirGuitar?.hide();
  }
}

tabs.forEach((btn, i) => {
  btn.addEventListener("click", () => selectMode(btn));
  btn.addEventListener("keydown", (e) => {
    let next = null;
    if (e.key === "ArrowRight") next = tabs[(i + 1) % tabs.length];
    else if (e.key === "ArrowLeft") next = tabs[(i - 1 + tabs.length) % tabs.length];
    else if (e.key === "Home") next = tabs[0];
    else if (e.key === "End") next = tabs[tabs.length - 1];
    if (next) {
      e.preventDefault();
      selectMode(next, true);
    }
  });
});

if (!window.isSecureContext) {
  webcam.renderError(Object.assign(new Error(""), { name: "InsecureContext" }));
}

if (typeof lucide !== "undefined") lucide.createIcons();
