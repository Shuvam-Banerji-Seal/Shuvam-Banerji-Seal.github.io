/* ================================================================
   Audio Studio: import, recording and export.
   Mixed into AudioStudio.prototype (see audio-studio.js), so `this`
   is the studio instance.
   ================================================================ */

import { encodeWAV, encodeAIFF, encodeFLAC, encodeMP3 } from "./audio-studio-codecs.js";
import { FxChain, tailSeconds } from "./audio-studio-fx.js";
import { $ } from "./audio-studio-view.js";
import { burst, enter } from "./motion-kit.js";

const MAX_KEPT_BYTES = 400 * 1024 * 1024;
const AUDIO_EXT = /\.(wav|wave|flac|ogg|oga|opus|mp3|m4a|aac|aif|aiff|webm|mp4|caf)$/i;

// Recorder: captures raw 32-bit float PCM, so a take is lossless and its
// length is exact (MediaRecorder is only the fallback).
const REC_WORKLET = `
class SbsRec extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.chans = (options.processorOptions && options.processorOptions.channels) || 1;
    this.parts = [];
    this.n = 0;
    this.t0 = null;
    this.port.onmessage = (e) => { if (e.data === "flush") this.flush(true); };
  }
  process(inputs) {
    if (this.t0 === null) this.t0 = currentTime; // when the first sample was taken
    const inp = inputs[0];
    const have = inp && inp.length ? inp.length : 0;
    const frames = have ? inp[0].length : 128;
    const block = [];
    for (let c = 0; c < this.chans; c++) {
      block.push(have ? new Float32Array(inp[Math.min(c, have - 1)]) : new Float32Array(frames));
    }
    this.parts.push(block);
    this.n += frames;
    if (this.n >= 8192) this.flush(false);
    return true;
  }
  flush(final) {
    const out = [];
    for (let c = 0; c < this.chans; c++) {
      const f = new Float32Array(this.n);
      let o = 0;
      for (const b of this.parts) { f.set(b[c], o); o += b[c].length; }
      out.push(f);
    }
    const had = this.n;
    this.parts = [];
    this.n = 0;
    if (had || final) this.port.postMessage({ chunk: out, final, t0: this.t0 }, out.map((f) => f.buffer));
  }
}
registerProcessor("sbs-rec", SbsRec);
`;

let recUrl = null;

const MEDIA_TYPES = {
  webm: ["audio/webm;codecs=opus", "audio/webm"],
  ogg: ["audio/ogg;codecs=opus", "audio/ogg;codecs=vorbis", "audio/ogg"],
};

function supportedMedia(kind) {
  if (typeof MediaRecorder === "undefined") return null;
  return MEDIA_TYPES[kind].find((m) => MediaRecorder.isTypeSupported(m)) || null;
}

// Sample rate stored in a WAV header (decodeAudioData hides the original).
function sniffWavRate(ab) {
  try {
    const v = new DataView(ab);
    if (v.getUint32(0) !== 0x52494646 || v.getUint32(8) !== 0x57415645) return 0;
    let off = 12;
    while (off + 8 < v.byteLength) {
      const id = v.getUint32(off);
      const size = v.getUint32(off + 4, true);
      if (id === 0x666d7420) return v.getUint32(off + 12, true);
      off += 8 + size + (size % 2);
    }
  } catch (e) {
    /* not a RIFF file */
  }
  return 0;
}

export const ioMethods = {
  // ── alerts shown inside the tracks panel ─────────────────────────────
  showAlert(msg) {
    const box = $("studio-alert");
    const text = $("studio-alert-text");
    if (!box || !text) return;
    text.textContent = msg;
    box.hidden = false;
  },

  hideAlert() {
    const box = $("studio-alert");
    if (box) box.hidden = true;
  },

  // ── import ───────────────────────────────────────────────────────────
  isAudioFile(file) {
    return file.type.startsWith("audio/") || file.type === "video/mp4" || AUDIO_EXT.test(file.name);
  },

  async importFiles(fileList) {
    const files = [...fileList];
    const audio = files.filter((f) => this.isAudioFile(f));
    if (files.length && !audio.length) {
      this.showAlert("Those files are not audio. Choose WAV, FLAC, MP3, OGG, M4A or AIFF files.");
      return;
    }
    if (audio.length < files.length) this.notify(`Skipped ${files.length - audio.length} file(s) that are not audio`, "info");
    this.hideAlert();
    for (const file of audio) await this.importFile(file);
  },

  async importFile(file) {
    if (!this.ctx) return null;
    try {
      const arrayBuf = await file.arrayBuffer();
      const fileRate = sniffWavRate(arrayBuf);
      const audioBuf = await this.ctx.decodeAudioData(arrayBuf);
      const name = file.name.replace(/\.[^.]+$/, "") || "Audio";
      const first = this.tracks.length === 0;
      const track = this.addTrackFromBuffer(audioBuf, name, `Import ${name}`);
      if (first) this.zoomToFit();
      this.notify(`Imported ${name}`, "success");
      if (fileRate && fileRate !== this.ctx.sampleRate && !this._rateWarned) {
        this._rateWarned = true;
        this.notify(`Files are resampled to the project rate of ${(this.ctx.sampleRate / 1000).toFixed(1)} kHz (${name} was ${(fileRate / 1000).toFixed(1)} kHz)`, "info");
      }
      return track;
    } catch (e) {
      console.error("Import error:", e);
      this.showAlert(`Could not read "${file.name}". It may be damaged, or this browser cannot decode that format.`);
      this.notify("Import failed", "error");
      return null;
    }
  },

  // ── microphone list ──────────────────────────────────────────────────
  async populateInputDevices() {
    const sel = $("input-device-select");
    if (!sel || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter(
        (d) => d.kind === "audioinput" && d.deviceId !== "default" && d.deviceId !== "communications",
      );
      const current = sel.value;
      sel.replaceChildren(new Option("Default microphone", ""));
      devices.forEach((d, i) => sel.appendChild(new Option(d.label || `Microphone ${i + 1}`, d.deviceId)));
      if ([...sel.options].some((o) => o.value === current)) sel.value = current;
    } catch (e) {
      /* list stays as it was */
    }
  },

  // ── recording ────────────────────────────────────────────────────────
  micErrorMessage(e) {
    switch (e && e.name) {
      case "NotAllowedError":
      case "SecurityError":
        return "Microphone access was blocked. Allow it from the address bar or site settings, then press Record again.";
      case "NotFoundError":
      case "DevicesNotFoundError":
        return "No microphone was found. Connect one and press Record again.";
      case "NotReadableError":
      case "TrackStartError":
        return "The microphone is busy or unavailable. Close any other app that is using it and try again.";
      case "OverconstrainedError":
        return "The selected microphone is no longer available. Pick another input and try again.";
      default:
        return `Recording failed: ${(e && e.message) || "unknown error"}.`;
    }
  },

  async toggleRecord() {
    if (this.isRecording) await this.stopRecording();
    else await this.startRecording();
  },

  async startRecording() {
    if (this.isRecording || this._recStarting) return;
    if (!this.ctx) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.showAlert("Recording needs a secure page (HTTPS or localhost) and a browser that allows microphone access.");
      return;
    }
    this._recStarting = true;
    this.hideAlert();
    try {
      const raw = $("raw-input-toggle")?.checked !== false;
      const deviceId = $("input-device-select")?.value;
      const audio = {
        echoCancellation: !raw,
        noiseSuppression: !raw,
        autoGainControl: !raw,
        channelCount: { ideal: 2 },
      };
      if (deviceId) audio.deviceId = { exact: deviceId };
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio });
      } catch (e) {
        if (e.name === "OverconstrainedError" && deviceId) {
          const sel = $("input-device-select");
          if (sel) sel.value = "";
          delete audio.deviceId;
          stream = await navigator.mediaDevices.getUserMedia({ audio });
        } else throw e;
      }
      this.recordStream = stream;
      this.populateInputDevices();
      if (this.ctx.state === "suspended") await this.ctx.resume().catch(() => {});

      const source = this.ctx.createMediaStreamSource(stream);
      this._recSource = source;
      this.inputAnalyser = this.ctx.createAnalyser();
      this.inputAnalyser.fftSize = 2048;
      source.connect(this.inputAnalyser);

      const settings = stream.getAudioTracks()[0]?.getSettings?.() || {};
      const channels = settings.channelCount >= 2 ? 2 : 1;
      this._recStartPos = this.position;
      this._recT0 = null;
      this._recAnchor = null;
      this._recLatency = this.roundTripLatency(settings);
      this._recChunks = [];
      this._recChannels = channels;

      let usedWorklet = false;
      if (this.ctx.audioWorklet && typeof AudioWorkletNode !== "undefined") {
        try {
          if (!recUrl) recUrl = URL.createObjectURL(new Blob([REC_WORKLET], { type: "application/javascript" }));
          if (!this._recModule) this._recModule = this.ctx.audioWorklet.addModule(recUrl);
          await this._recModule;
          const node = new AudioWorkletNode(this.ctx, "sbs-rec", {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [1],
            channelCount: 2,
            channelCountMode: "explicit",
            processorOptions: { channels },
          });
          const mute = this.ctx.createGain();
          mute.gain.value = 0;
          node.connect(mute);
          mute.connect(this.ctx.destination);
          source.connect(node);
          this._recNode = node;
          this._recMute = mute;
          this._recDone = new Promise((resolve) => {
            node.port.onmessage = (e) => {
              this._recChunks.push(e.data.chunk);
              this._recT0 = e.data.t0;
              if (e.data.final) resolve();
            };
          });
          usedWorklet = true;
        } catch (e) {
          console.warn("PCM recorder unavailable, using MediaRecorder:", e);
        }
      }
      if (!usedWorklet) {
        if (typeof MediaRecorder === "undefined") throw new Error("This browser cannot record audio");
        const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((m) => MediaRecorder.isTypeSupported(m));
        const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
        this.mediaRecorder = rec;
        this.recordedChunks = [];
        rec.ondataavailable = (e) => {
          if (e.data.size > 0) this.recordedChunks.push(e.data);
        };
        this._recDone = new Promise((resolve) => (rec.onstop = resolve));
        rec.start(200);
      }

      this._recMode = usedWorklet ? "pcm" : "media";
      this.isRecording = true;
      this.recordingStartTime = performance.now();
      this._overdub = false;
      this.startRecordingLane();
      if ($("overdub-toggle")?.checked && this.tracks.length && !this.isPlaying) {
        this._overdub = true;
        await this.play();
      }
      if (this.isPlaying && !this._playLoop && this.rate === 1) this._recAnchor = { ctx: this._anchorCtx, pos: this._anchorPos };
      this.updateRecordUi(true);
      this.startFrameLoop();
      this.notify("Recording started", "info");
    } catch (e) {
      console.error("Record error:", e);
      this.teardownRecording();
      this.showAlert(this.micErrorMessage(e));
      this.notify("Recording did not start", "error");
    } finally {
      this._recStarting = false;
    }
  },

  updateRecordUi(on) {
    const btn = $("record-btn");
    if (btn) {
      btn.classList.toggle("recording", on);
      btn.setAttribute("aria-pressed", String(on));
      btn.setAttribute("aria-label", on ? "Stop recording" : "Record");
    }
    const banner = $("rec-banner");
    if (banner && banner.hidden === on) {
      banner.hidden = !on;
      if (on) enter(banner, { y: -10, duration: 260 });
    }
    const empty = $("empty-record-btn");
    if (on && document.activeElement === empty) $("rec-stop-btn")?.focus();
    if (empty) empty.disabled = on;
  },

  async stopRecording() {
    if (!this.isRecording) return;
    this.isRecording = false;
    this.updateRecordUi(false);
    const startPos = this._recStartPos || 0;
    const mode = this._recMode;
    try {
      if (mode === "pcm" && this._recNode) {
        this._recNode.port.postMessage("flush");
      } else if (this.mediaRecorder && this.mediaRecorder.state !== "inactive") {
        this.mediaRecorder.stop();
      }
      await this._recDone;
      let buffer = null;
      if (mode === "pcm") buffer = this.pcmToBuffer(this._recChunks, this._recChannels);
      else {
        const blob = new Blob(this.recordedChunks, { type: this.mediaRecorder?.mimeType || "audio/webm" });
        buffer = await this.ctx.decodeAudioData(await blob.arrayBuffer());
      }
      if (this._overdub && this.isPlaying) this.pause();
      if (!buffer || buffer.length < 16) {
        this.notify("Nothing was recorded", "info");
      } else {
        const placed = this.placeTake(buffer, this.takeStart(startPos));
        const now = new Date();
        const stamp = [now.getHours(), now.getMinutes(), now.getSeconds()].map((n) => String(n).padStart(2, "0")).join(":");
        const first = this.tracks.length === 0;
        this.stopRecordingLane();
        this.addTrackFromBuffer(placed, `Take ${stamp}`, "Record a take", { reveal: false });
        if (first) this.zoomToFit();
        this.notify(`Take added (${this.fmtDuration(buffer.duration)})`, "success");
      }
    } catch (e) {
      console.error("Recording finish error:", e);
      this.showAlert("The recording could not be turned into a track. Try again, or use the raw input option.");
      this.notify("Recording failed", "error");
    } finally {
      this.teardownRecording();
    }
  },

  pcmToBuffer(chunks, channels) {
    let frames = 0;
    for (const c of chunks) frames += c[0].length;
    if (!frames) return null;
    const buf = this.ctx.createBuffer(channels, frames, this.ctx.sampleRate);
    for (let ch = 0; ch < channels; ch++) {
      const out = buf.getChannelData(ch);
      let o = 0;
      for (const c of chunks) {
        out.set(c[ch], o);
        o += c[ch].length;
      }
    }
    return buf;
  },

  // Delay between the studio playing a sample and hearing it back through the
  // microphone, as far as the browser reports it.
  roundTripLatency(settings) {
    const s = (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0) + (Number(settings.latency) || 0);
    return Math.min(0.5, s);
  },

  // Project time of a take's first sample. When playing along, recording
  // starts a little before the music does and what the player heard was
  // already late, so both are taken out.
  takeStart(startPos) {
    const a = this._recAnchor;
    if (!a || this._recT0 === null || this._recMode !== "pcm") return startPos > 0.02 ? startPos : 0;
    return a.pos + (this._recT0 - a.ctx) - this._recLatency;
  },

  // Silence before a take that starts later than 0 s; samples from before 0 s
  // are dropped.
  placeTake(buffer, seconds) {
    const pad = Math.max(Math.round(seconds * buffer.sampleRate), 16 - buffer.length);
    if (pad === 0) return buffer;
    const out = this.ctx.createBuffer(buffer.numberOfChannels, buffer.length + pad, buffer.sampleRate);
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      const src = buffer.getChannelData(ch);
      if (pad > 0) out.getChannelData(ch).set(src, pad);
      else out.getChannelData(ch).set(src.subarray(-pad));
    }
    return out;
  },

  // Runs on every path: stops the stream and frees every node.
  teardownRecording() {
    this.isRecording = false;
    try {
      this._recSource?.disconnect();
    } catch (e) {}
    try {
      this._recNode?.disconnect();
      this._recMute?.disconnect();
    } catch (e) {}
    if (this._recNode) this._recNode.port.onmessage = null;
    this.recordStream?.getTracks().forEach((t) => t.stop());
    if (this.mediaRecorder && this.mediaRecorder.state !== "inactive") {
      try {
        this.mediaRecorder.stop();
      } catch (e) {}
    }
    this._recSource = this._recNode = this._recMute = null;
    this.recordStream = null;
    this.mediaRecorder = null;
    this.inputAnalyser = null;
    this._recChunks = [];
    this.recordedChunks = [];
    this.updateRecordUi(false);
    this.stopRecordingLane();
    if (!this.isPlaying) {
      this.afterTransport();
      this.startFrameLoop();
    }
  },

  // ── the project kept in this browser ─────────────────────────────────
  // One project, in IndexedDB: a list of tracks plus the audio they use.
  // Buffers never change after creation, so each one is written once.
  projectDb() {
    this._db ??= new Promise((resolve, reject) => {
      const req = indexedDB.open("sbs-audio-studio", 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore("audio");
        req.result.createObjectStore("project");
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this._db;
  },

  setSaveNote(text) {
    const el = $("status-saved");
    if (el) el.textContent = text;
  },

  saveProjectSoon() {
    if (!this._projectTouched && !this.tracks.length) return;
    this._projectTouched = true; // from now on this project replaces the kept one
    clearTimeout(this._saveProjectTimer);
    this._saveProjectTimer = setTimeout(() => this.saveProject(), 250);
  },

  async saveProject() {
    clearTimeout(this._saveProjectTimer);
    this._saveProjectTimer = null;
    this._audioIds ??= new WeakMap();
    const audio = new Map();
    let bytes = 0;
    const tracks = this.tracks.map((t) => {
      let key = this._audioIds.get(t.buffer);
      if (!key) {
        key = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
        this._audioIds.set(t.buffer, key);
      }
      if (!audio.has(key)) bytes += t.buffer.length * t.buffer.numberOfChannels * 4;
      audio.set(key, t.buffer);
      return { id: t.id, name: t.name, colorIdx: t.colorIdx, height: t.height, volume: t.volume, pan: t.pan, muted: t.muted, soloed: t.soloed, audio: key };
    });
    if (bytes > MAX_KEPT_BYTES) {
      this.setSaveNote("too long to keep, export it");
      return;
    }
    try {
      const db = await this.projectDb();
      const tx = db.transaction(["audio", "project"], "readwrite");
      const store = tx.objectStore("audio");
      // Look at what is there now: another tab may have replaced it.
      const keysReq = store.getAllKeys();
      keysReq.onsuccess = () => {
        const have = new Set(keysReq.result);
        for (const key of have) if (!audio.has(key)) store.delete(key);
        for (const [key, b] of audio) {
          if (have.has(key)) continue;
          store.put({ rate: b.sampleRate, channels: Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c)) }, key);
        }
      };
      const project = tx.objectStore("project");
      if (tracks.length) project.put({ savedAt: Date.now(), tracks, markers: this.markers, selectedId: this.selectedTrackId, seconds: this.totalDuration }, "last");
      else project.delete("last");
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
      this.setSaveNote(tracks.length ? "kept in this browser" : "new project");
    } catch (e) {
      console.warn("Project not kept:", e);
      this.setSaveNote("not kept, export it");
    }
  },

  async readSavedProject() {
    const db = await this.projectDb();
    const get = (store, key) =>
      new Promise((resolve, reject) => {
        const req = db.transaction(store).objectStore(store).get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    const project = await get("project", "last");
    return project?.tracks?.length ? { project, get } : null;
  },

  // Say so when there is something to go back to. Nothing opens by itself.
  async offerSavedProject() {
    const box = $("restore-box");
    if (!box) return;
    try {
      const saved = await this.readSavedProject();
      if (!saved || this.tracks.length) return;
      const { tracks, seconds, savedAt } = saved.project;
      const when = new Date(savedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
      $("restore-text").textContent = `Your last project is still in this browser: ${tracks.length} ${tracks.length === 1 ? "track" : "tracks"}, ${this.fmtDuration(seconds)}, from ${when}. Starting a new one replaces it.`;
      box.hidden = false;
      enter(box);
    } catch (e) {
      /* storage blocked: the studio works without it */
    }
  },

  async openSavedProject() {
    const btn = $("restore-btn");
    if (btn) btn.disabled = true;
    try {
      const saved = await this.readSavedProject();
      if (!saved) throw new Error("nothing saved");
      const { project, get } = saved;
      const audio = new Map();
      this._audioIds ??= new WeakMap();
      for (const t of project.tracks) {
        if (audio.has(t.audio)) continue;
        const a = await get("audio", t.audio);
        if (!a?.channels?.length || !a.channels[0].length) throw new Error("audio missing");
        const buffer = this.ctx.createBuffer(a.channels.length, a.channels[0].length, a.rate);
        a.channels.forEach((data, c) => buffer.getChannelData(c).set(data));
        this._audioIds.set(buffer, t.audio);
        audio.set(t.audio, buffer);
      }
      const snap = {
        selectedId: project.selectedId,
        markers: Array.isArray(project.markers) ? project.markers : [],
        tracks: project.tracks.map((t) => ({
          id: t.id,
          name: String(t.name).slice(0, 48),
          colorIdx: t.colorIdx,
          height: t.height,
          buffer: audio.get(t.audio),
          mix: { volume: t.volume, pan: t.pan, muted: t.muted, soloed: t.soloed },
        })),
      };
      this.nextTrackId = Math.max(this.nextTrackId, ...snap.tracks.map((t) => t.id + 1));
      this.restore(snap);
      this.commit("Open the last project");
      this.zoomToFit();
      for (const t of this.tracks) this.playLaneFx({ id: t.id, type: "reveal" });
      $("restore-box").hidden = true;
      this.notify("Opened your last project", "success");
    } catch (e) {
      console.warn("Project could not be opened:", e);
      this.showAlert("The last project could not be opened. Its audio is no longer in this browser.");
      $("restore-box").hidden = true;
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  async discardSavedProject() {
    $("restore-box").hidden = true;
    $("empty-import-btn")?.focus();
    this._projectTouched = true;
    await this.saveProject(); // an empty project clears the store
    this.notify("The last project was deleted from this browser", "info");
  },

  // ── processing dialog ────────────────────────────────────────────────
  setProgress(pct, text) {
    const fill = $("processing-progress");
    const bar = $("processing-bar");
    const p = Math.max(0, Math.min(100, Math.round(pct)));
    if (fill) fill.style.width = p + "%";
    if (bar) bar.setAttribute("aria-valuenow", String(p));
    if (text) {
      const t = $("processing-status");
      if (t) t.textContent = text;
    }
  },

  // ── export ───────────────────────────────────────────────────────────
  // Hide formats this browser cannot produce.
  annotateExportFormats() {
    const sel = $("export-format");
    if (!sel) return;
    for (const opt of sel.options) {
      if ((opt.value === "webm" || opt.value === "ogg") && !supportedMedia(opt.value)) {
        opt.disabled = true;
        opt.textContent += " (not supported here)";
      }
    }
    const sync = () => {
      const f = $("export-bitrate-field");
      if (f) f.hidden = sel.value !== "mp3";
    };
    sel.addEventListener("change", sync);
    sync();
  },

  loadLame() {
    if (window.lamejs) return Promise.resolve(window.lamejs);
    if (!this._lamePromise) {
      this._lamePromise = new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "https://cdn.jsdelivr.net/npm/lamejs@1.2.1/lame.min.js";
        s.onload = () => (window.lamejs ? resolve(window.lamejs) : reject(new Error("MP3 encoder failed to start")));
        s.onerror = () => {
          this._lamePromise = null;
          reject(new Error("The MP3 encoder could not be loaded. Check your connection, or export WAV or FLAC instead."));
        };
        document.head.appendChild(s);
      });
    }
    return this._lamePromise;
  },

  async exportAudio() {
    if (this._exporting) return;
    if (!this.tracks.length) {
      this.showAlert("There is nothing to export yet. Import or record some audio first.");
      return;
    }
    const format = $("export-format")?.value || "wav16";
    const sr = parseInt($("sample-rate")?.value || "44100", 10);
    const scope = $("export-range")?.value || "mix";
    const normalize = !!$("export-normalize")?.checked;
    const kbps = parseInt($("export-bitrate")?.value || "192", 10);
    let from = 0;
    let to = this.totalDuration;
    if (scope === "selection") {
      if (!this.hasSelection) {
        this.showAlert("Select a range on the timeline first, or set Range to Whole project.");
        return;
      }
      from = Math.min(this.selection.start, this.selection.end);
      to = Math.max(this.selection.start, this.selection.end);
    }
    if (to - from < 0.01) {
      this.notify("The range to export is empty", "error");
      return;
    }
    this.hideAlert();
    this._exporting = true;
    this._cancelExport = false;
    const cancelled = () => this._cancelExport;
    this.openModal("processing-modal", $("export-btn"), () => {
      this._cancelExport = true;
      this.setProgress(0, "Cancelling");
    });
    $("processing-title").textContent = "Exporting";
    try {
      this.setProgress(3, "Rendering the mix");
      const settings = JSON.parse(JSON.stringify(this.fxSettings));
      const tail = tailSeconds(settings);
      const frames = Math.max(1, Math.ceil((to - from + tail) * sr));
      const offline = new OfflineAudioContext(2, frames, sr);
      const chain = await FxChain.create(offline, settings);
      if (settings.gate.enabled && !chain.gateIsWorklet) this.notify("The noise gate is not applied to this export because this browser lacks AudioWorklet", "info");
      const bus = offline.createGain();
      const master = offline.createGain();
      master.gain.value = this.masterVolume;
      bus.connect(chain.input);
      chain.output.connect(master);
      master.connect(offline.destination);
      for (const track of this.tracks) {
        const g = this.effectiveGain(track);
        if (g <= 0 || from >= track.buffer.duration) continue;
        const src = offline.createBufferSource();
        src.buffer = track.buffer;
        const gain = offline.createGain();
        gain.gain.value = g;
        const pan = offline.createStereoPanner();
        pan.pan.value = track.pan;
        src.connect(gain);
        gain.connect(pan);
        pan.connect(bus);
        src.start(0, from);
      }
      const rendered = await offline.startRendering();
      if (cancelled()) throw Object.assign(new Error("Cancelled"), { name: "AbortError" });

      let peak = 0;
      for (let c = 0; c < rendered.numberOfChannels; c++) {
        const d = rendered.getChannelData(c);
        for (let i = 0; i < d.length; i++) {
          const a = d[i] < 0 ? -d[i] : d[i];
          if (a > peak) peak = a;
        }
      }
      let note = "";
      if (normalize && peak > 0) {
        const gain = Math.pow(10, -1 / 20) / peak;
        for (let c = 0; c < rendered.numberOfChannels; c++) {
          const d = rendered.getChannelData(c);
          for (let i = 0; i < d.length; i++) d[i] *= gain;
        }
        note = ` Normalised by ${(20 * Math.log10(gain)).toFixed(1)} dB.`;
        peak = Math.pow(10, -1 / 20);
      }
      const peakDb = peak > 0 ? (20 * Math.log10(peak)).toFixed(1) : "-inf";

      this.setProgress(20, "Encoding");
      const onProgress = (p) => this.setProgress(20 + p * 78, `Encoding ${Math.round(p * 100)}%`);
      let blob;
      let ext;
      if (format.startsWith("wav")) {
        blob = encodeWAV(rendered, parseInt(format.slice(3), 10));
        ext = "wav";
      } else if (format.startsWith("aiff")) {
        blob = encodeAIFF(rendered, format === "aiff24" ? 24 : 16);
        ext = "aiff";
      } else if (format.startsWith("flac")) {
        blob = await encodeFLAC(rendered, { bits: format === "flac24" ? 24 : 16, onProgress, shouldCancel: cancelled });
        ext = "flac";
      } else if (format === "mp3") {
        this.setProgress(20, "Loading the MP3 encoder");
        const lib = await this.loadLame();
        blob = await encodeMP3(rendered, { lib, kbps, onProgress, shouldCancel: cancelled });
        ext = "mp3";
      } else {
        blob = await this.encodeMedia(rendered, format, onProgress, cancelled);
        ext = format;
      }
      if (cancelled()) throw Object.assign(new Error("Cancelled"), { name: "AbortError" });

      const audible = this.tracks.find((t) => this.effectiveGain(t) > 0) || this.tracks[0];
      const baseName = (audible?.name || "export").replace(/[\\/:*?"<>|]/g, "_").slice(0, 60).trim() || "export";
      const fileName = `${baseName}-${scope === "selection" ? "selection" : "mix"}.${ext}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      const mb = blob.size / (1024 * 1024);
      this.notify(`Exported ${fileName} (${mb >= 1 ? mb.toFixed(1) + " MB" : Math.round(blob.size / 1024) + " KB"}, peak ${peakDb} dBFS).${note}`, "success");
      burst($("export-btn"));
    } catch (e) {
      if (e && e.name === "AbortError") this.notify("Export cancelled", "info");
      else {
        console.error("Export error:", e);
        this.showAlert(`Export failed: ${e.message || e}`);
        this.notify("Export failed", "error");
      }
    } finally {
      this._exporting = false;
      this.closeModal();
    }
  },

  // OGG and WebM go through MediaRecorder, so they render in real time.
  encodeMedia(buffer, kind, onProgress, shouldCancel) {
    return new Promise((resolve, reject) => {
      const mime = supportedMedia(kind);
      if (!mime) {
        reject(new Error(`${kind.toUpperCase()} is not supported by this browser. Choose WAV, FLAC or MP3.`));
        return;
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      const ctx = new AC();
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const dest = ctx.createMediaStreamDestination();
      source.connect(dest);
      const rec = new MediaRecorder(dest.stream, { mimeType: mime });
      const chunks = [];
      const t0 = ctx.currentTime;
      const timer = setInterval(() => {
        onProgress(Math.min(1, (ctx.currentTime - t0) / buffer.duration));
        if (shouldCancel() && rec.state !== "inactive") rec.stop();
      }, 200);
      const done = () => {
        clearInterval(timer);
        ctx.close().catch(() => {});
      };
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onerror = (e) => {
        done();
        reject(e.error || new Error("MediaRecorder failed"));
      };
      rec.onstop = () => {
        done();
        if (shouldCancel()) reject(Object.assign(new Error("Cancelled"), { name: "AbortError" }));
        else resolve(new Blob(chunks, { type: mime }));
      };
      source.onended = () => setTimeout(() => rec.state !== "inactive" && rec.stop(), 150);
      rec.start();
      source.start();
    });
  },
};
