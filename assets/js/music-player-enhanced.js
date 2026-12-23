/**
 * music-player-enhanced.js: the music player on pages/music.html.
 *
 * What it does
 *   - loads the library manifest (448 tracks) and shows it as a list that can
 *     be searched, sorted, and filtered by show, favorites, recent plays or a
 *     personal playlist
 *   - plays from whatever list you started in (next and previous follow that
 *     list), with shuffle, repeat off/all/one, and a "play next" queue
 *   - remembers volume, shuffle, repeat, the last track and where you were in it
 *   - Media Session (lock screen and media keys), keyboard shortcuts, a
 *     10-band equaliser and a spectrum, as before
 *
 * Everything is client-side. Storage keys (localStorage) are listed in KEY.
 */

import { enter, flash, flip, roll, tween } from "./motion-kit.js";

const ICONS = {
  "arrow-up": "<path d='m5 12 7-7 7 7'/><path d='M12 19V5'/>",
  "music": "<path d='M9 18V5l12-2v13'/><circle cx='6' cy='18' r='3'/><circle cx='18' cy='16' r='3'/>",
  "music-2": "<circle cx='8' cy='18' r='4'/><path d='M12 18V2l7 4'/>",
  "house": "<path d='M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8'/><path d='M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'/>",
  "search": "<path d='m21 21-4.34-4.34'/><circle cx='11' cy='11' r='8'/>",
  "library": "<path d='m16 6 4 14'/><path d='M12 6v14'/><path d='M8 8v12'/><path d='M4 4v16'/>",
  "heart": "<path d='M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5'/>",
  "user": "<path d='M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2'/><circle cx='12' cy='7' r='4'/>",
  "x": "<path d='M18 6 6 18'/><path d='m6 6 12 12'/>",
  "shuffle": "<path d='m18 14 4 4-4 4'/><path d='m18 2 4 4-4 4'/><path d='M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-8.6a4 4 0 0 1 3.3-1.7H22'/><path d='M2 6h1.972a4 4 0 0 1 3.6 2.2'/><path d='M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45'/>",
  "skip-back": "<path d='M17.971 4.285A2 2 0 0 1 21 6v12a2 2 0 0 1-3.029 1.715l-9.997-5.998a2 2 0 0 1-.003-3.432z'/><path d='M3 20V4'/>",
  "skip-forward": "<path d='M21 4v16'/><path d='M6.029 4.285A2 2 0 0 0 3 6v12a2 2 0 0 0 3.029 1.715l9.997-5.998a2 2 0 0 0 .003-3.432z'/>",
  "play": "<path d='M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z'/>",
  "pause": "<rect x='14' y='3' width='5' height='18' rx='1'/><rect x='5' y='3' width='5' height='18' rx='1'/>",
  "repeat": "<path d='m17 2 4 4-4 4'/><path d='M3 11v-1a4 4 0 0 1 4-4h14'/><path d='m7 22-4-4 4-4'/><path d='M21 13v1a4 4 0 0 1-4 4H3'/>",
  "repeat-1": "<path d='m17 2 4 4-4 4'/><path d='M3 11v-1a4 4 0 0 1 4-4h14'/><path d='m7 22-4-4 4-4'/><path d='M21 13v1a4 4 0 0 1-4 4H3'/><path d='M11 10h1v4'/>",
  "sliders-horizontal": "<path d='M10 5H3'/><path d='M12 19H3'/><path d='M14 3v4'/><path d='M16 17v4'/><path d='M21 12h-9'/><path d='M21 19h-5'/><path d='M21 5h-7'/><path d='M8 10v4'/><path d='M8 12H3'/>",
  "chart-column": "<path d='M3 3v16a2 2 0 0 0 2 2h16'/><path d='M18 17V9'/><path d='M13 17V5'/><path d='M8 17v-3'/>",
  "volume-2": "<path d='M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z'/><path d='M16 9a5 5 0 0 1 0 6'/><path d='M19.364 18.364a9 9 0 0 0 0-12.728'/>",
  "volume-x": "<path d='M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z'/><line x1='22' x2='16' y1='9' y2='15'/><line x1='16' x2='22' y1='9' y2='15'/>",
  "list-music": "<path d='M16 5H3'/><path d='M11 12H3'/><path d='M11 19H3'/><path d='M21 16V5'/><circle cx='18' cy='16' r='3'/>",
  "list-plus": "<path d='M16 5H3'/><path d='M11 12H3'/><path d='M16 19H3'/><path d='M18 9v6'/><path d='M21 12h-6'/>",
  "list-x": "<path d='M16 5H3'/><path d='M11 12H3'/><path d='M16 19H3'/><path d='m15.5 9.5 5 5'/><path d='m20.5 9.5-5 5'/>",
  "plus": "<path d='M5 12h14'/><path d='M12 5v14'/>",
  "trash-2": "<path d='M10 11v6'/><path d='M14 11v6'/><path d='M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6'/><path d='M3 6h18'/><path d='M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'/>",
  "history": "<path d='M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8'/><path d='M3 3v5h5'/><path d='M12 7v5l4 2'/>",
  "keyboard": "<path d='M10 8h.01'/><path d='M12 12h.01'/><path d='M14 8h.01'/><path d='M16 12h.01'/><path d='M18 8h.01'/><path d='M6 8h.01'/><path d='M7 16h10'/><path d='M8 12h.01'/><rect width='20' height='16' x='2' y='4' rx='2'/>",
  "lock": "<rect width='18' height='11' x='3' y='11' rx='2' ry='2'/><path d='M7 11V7a5 5 0 0 1 10 0v4'/>",
  "folder-open": "<path d='m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2'/>",
  "folder": "<path d='M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'/>",
  "audio-lines": "<path d='M2 10v3'/><path d='M6 6v11'/><path d='M10 3v18'/><path d='M14 8v7'/><path d='M18 5v13'/><path d='M22 10v3'/>",
  "check": "<path d='M20 6 9 17l-5-5'/>",
  "download": "<path d='M12 15V3'/><path d='M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4'/><path d='m7 10 5 5 5-5'/>",
};

const SVG_ATTRS =
  'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"';
const icon = (name, cls = "") =>
  `<svg class="ico${cls ? " " + cls : ""}" ${SVG_ATTRS}>${ICONS[name] || ""}</svg>`;

function hydrateIcons(root = document) {
  root.querySelectorAll("[data-icon]").forEach((el) => {
    const tpl = document.createElement("template");
    tpl.innerHTML = icon(el.dataset.icon, el.className);
    el.replaceWith(tpl.content.firstChild);
  });
}

/* ---------- Helpers ---------- */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const arr = (v) => (Array.isArray(v) ? v : []);
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Search ignores case and accents, so "pokemon" finds "Pokémon".
const norm = (s) =>
  String(s || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "");

// Track files are named "08 - Title"; the number is the position on the
// original album, which means nothing in this list.
const cleanTitle = (t) => String(t || "").replace(/^\d{1,3}\s*-\s*/, "").trim() || String(t || "");

function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  return `${m}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
}

const store = {
  get(key, fallback) {
    try {
      const v = JSON.parse(localStorage.getItem(key));
      return v ?? fallback;
    } catch (_) {
      try {
        localStorage.removeItem(key); // corrupt entry: start clean
      } catch (__) {
        /* ignore */
      }
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (_) {
      /* storage blocked or full */
    }
  },
};

const KEY = {
  fav: "music_favorites",
  playlists: "music_user_playlists",
  stats: "music_listening_stats",
  eq: "music_eq_values",
  eqCustom: "music_eq_custom",
  eqPreset: "music_eq_preset",
  prefs: "music_prefs",
  last: "music_last",
  recent: "music_recent",
};

const REDUCED = matchMedia("(prefers-reduced-motion: reduce)");

/* ---------- State ---------- */

const prefs = { volume: 1, muted: false, shuffle: false, repeat: "off", sort: "library", ...store.get(KEY.prefs, {}) };
prefs.volume = clamp(Number(prefs.volume) || 0, 0, 1);
if (!["off", "all", "one"].includes(prefs.repeat)) prefs.repeat = "off";
if (!["library", "title", "show"].includes(prefs.sort)) prefs.sort = "library";

const app = {
  lib: [],
  byId: new Map(),
  extra: new Map(), // tracks stored in a playlist or favorites that the manifest no longer lists
  favRaw: arr(store.get(KEY.fav, [])).filter((t) => t && t.file),
  recent: arr(store.get(KEY.recent, [])),
  view: { kind: "all", key: "", title: "All songs", tracks: [] },
  query: "",
  current: null,
  loadedId: null, // the track whose file is set on the <audio> element
  ctx: { tracks: [], order: [], pos: -1, title: "" },
  next: [], // "play next" queue, played before the rest of the list
  failures: 0,
  auto: false, // true while moving on by itself after a track ended
  dir: 1, // which way the last track change went, for the slide in the player bar
  pendingSeek: 0,
  countedId: null,
  listenedSince: 0,
  listenedPending: 0,
  loadError: false,
};
let favSet = new Set(app.favRaw.map((t) => t.file));

const els = {};
const audio = $("#audio-player");

const trackById = (id) => app.byId.get(id) || app.extra.get(id) || null;

function normalizeTrack(o) {
  const t = {
    ...o,
    id: o.file,
    artist: o.artist || "Unknown artist",
    folder: o.folder || "Unsorted",
    name: cleanTitle(o.title || ""),
  };
  t.key = norm(`${o.title} ${t.artist} ${t.folder}`);
  return t;
}

/* ---------- Toast ---------- */

function toast(message, kind = "") {
  let el = $(".music-toast");
  if (!el) {
    el = document.createElement("div");
    el.className = "music-toast";
    el.setAttribute("role", "status");
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.className = `music-toast show ${kind}`.trim();
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove("show"), 2600);
}
window.showMusicToast = toast;

/* ---------- Library ---------- */

async function fetchLibrary() {
  const JSDELIVR_URL =
    "https://cdn.jsdelivr.net/gh/Shuvam-Banerji-Seal/Shuvam-Banerji-Seal.github.io@gh-pages/music-library.json";
  const EXPECTED_MIN_TRACKS = 100; // fewer than this means a stale copy
  const bust = `?v=${Date.now()}`;
  let data = null;

  // Same-origin copies first. `public/` is served as-is in local dev but
  // flattened to the site root in builds, so the order depends on where we run.
  const local = ["localhost", "127.0.0.1", ""].includes(location.hostname);
  const candidates = local
    ? [`/public/music-library.json${bust}`, `../public/music-library.json${bust}`, `/music-library.json${bust}`]
    : [`../music-library.json${bust}`, `/music-library.json${bust}`];
  const seen = new Set();
  for (const raw of candidates) {
    const url = new URL(raw, location.href).href;
    if (seen.has(url)) continue;
    seen.add(url);
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) continue;
      const json = await res.json();
      if (Array.isArray(json) && json.length >= EXPECTED_MIN_TRACKS) {
        data = json;
        break;
      }
    } catch (_) {
      /* try the next candidate */
    }
  }
  if (!data) {
    try {
      const res = await fetch(`${JSDELIVR_URL}${bust}`);
      if (res.ok) data = await res.json();
    } catch (_) {
      /* handled below */
    }
  }
  if (!Array.isArray(data) || !data.length) throw new Error("The library could not be loaded.");
  return data;
}

function prepareLibrary(data) {
  const seen = new Set();
  const out = [];
  for (const t of data) {
    if (!t || !t.file || seen.has(t.file)) continue;
    seen.add(t.file);
    const track = normalizeTrack(t);
    track.idx = out.length;
    out.push(track);
  }
  return out;
}

async function loadLibrary() {
  app.loadError = false;
  els.grid.innerHTML = '<div class="loading-spinner" role="status" aria-label="Loading songs"></div>';
  try {
    const data = await fetchLibrary();
    app.lib = prepareLibrary(data);
    app.byId = new Map(app.lib.map((t) => [t.id, t]));
  } catch (err) {
    app.loadError = true;
    console.error("[music]", err);
  }
  afterLibrary();
}

function trackSrc(track) {
  const prod = location.hostname.includes("github.io");
  if (prod) {
    if (track.cdnUrl) return track.cdnUrl;
    const rel = track.file.replace(/^\/assets_for_my_website\//, "");
    return `https://media.githubusercontent.com/media/Shuvam-Banerji-Seal/assets_for_my_website/main/${rel
      .split("/")
      .map(encodeURIComponent)
      .join("/")}`;
  }
  // Encode each segment: titles can contain # and ? which encodeURI leaves alone.
  return track.file.split("/").map(encodeURIComponent).join("/");
}

/* ---------- Audio graph: source -> preamp -> 10 filters -> analyser -> output ---------- */

const EQ_BANDS = [31, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const EQ_LABELS = ["31 Hz", "63 Hz", "125 Hz", "250 Hz", "500 Hz", "1 kHz", "2 kHz", "4 kHz", "8 kHz", "16 kHz"];
const EQ_PRESETS = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  "bass-boost": [8, 7, 6, 4, 2, 0, 0, 0, 0, 0],
  "bass-reduce": [-6, -5, -4, -3, -1, 0, 0, 0, 0, 0],
  "treble-boost": [0, 0, 0, 0, 0, 0, 2, 4, 6, 8],
  rock: [5, 4, 3, -2, -3, 0, 2, 4, 5, 6],
  pop: [2, 3, 4, 2, 0, -2, -1, 2, 3, 4],
  jazz: [4, 3, 2, -2, -2, 0, 2, 3, 4, 5],
  classical: [5, 4, 2, -2, -2, -2, 0, 2, 3, 5],
  electronic: [8, 7, 5, 2, -1, -2, 2, 4, 6, 7],
};

let audioCtx = null;
let preamp = null;
let analyser = null;
let filters = [];
let eqValues = store.get(KEY.eq, null);
if (!Array.isArray(eqValues) || eqValues.length !== EQ_BANDS.length || eqValues.some((v) => !Number.isFinite(v)))
  eqValues = EQ_PRESETS.flat.slice();

function makeEqFilters(ctx) {
  return EQ_BANDS.map((freq, i) => {
    const f = ctx.createBiquadFilter();
    f.type = i === 0 ? "lowshelf" : i === EQ_BANDS.length - 1 ? "highshelf" : "peaking";
    f.frequency.value = freq;
    f.gain.value = eqValues[i] || 0;
    f.Q.value = 1;
    return f;
  });
}

// Songs are mastered up to full scale, so any boost would clip. The preamp
// turns the song down by the highest point of the summed equaliser curve.
const PROBE_FREQS = Float32Array.from({ length: 240 }, (_, i) => 20 * 1000 ** (i / 239));
let probe = null;
function eqBoostDb() {
  if (!eqValues.some((v) => v > 0)) return 0;
  try {
    // A small offline context has the same filters without starting any sound.
    probe ??= makeEqFilters(new OfflineAudioContext(1, 1, 48000));
  } catch (_) {
    return Math.max(...eqValues);
  }
  const total = new Float32Array(PROBE_FREQS.length).fill(1);
  const mag = new Float32Array(PROBE_FREQS.length);
  const phase = new Float32Array(PROBE_FREQS.length);
  probe.forEach((f, i) => {
    f.gain.value = eqValues[i];
    f.getFrequencyResponse(PROBE_FREQS, mag, phase);
    for (let k = 0; k < total.length; k++) total[k] *= mag[k];
  });
  return Math.max(0, 20 * Math.log10(Math.max(...total)));
}

function updatePreamp() {
  const db = eqBoostDb();
  if (preamp) preamp.gain.setTargetAtTime(10 ** (-db / 20), audioCtx.currentTime, 0.02);
  const note = $("#eq-note");
  if (note)
    note.textContent =
      db >= 0.1
        ? `The whole song is turned down by ${db.toFixed(1)} dB, so the boosted parts do not distort.`
        : "Nothing is boosted, so the volume stays as it is.";
}

// Built on first play: browsers only allow an AudioContext after a gesture.
function ensureAudioGraph() {
  if (audioCtx) return audioCtx;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AC();
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    filters = makeEqFilters(audioCtx);
    preamp = audioCtx.createGain();
    preamp.gain.value = 10 ** (-eqBoostDb() / 20);
    const source = audioCtx.createMediaElementSource(audio);
    source.connect(preamp);
    let node = preamp;
    for (const f of filters) {
      node.connect(f);
      node = f;
    }
    node.connect(analyser);
    analyser.connect(audioCtx.destination);
  } catch (err) {
    console.warn("[music] Web Audio unavailable; playing without equaliser and spectrum.", err);
    audioCtx = null;
    preamp = null;
    analyser = null;
  }
  return audioCtx;
}

function resumeAudio() {
  const ctx = ensureAudioGraph();
  if (ctx && ctx.state === "suspended") return ctx.resume().catch(() => {});
  return Promise.resolve();
}

/* ---------- Playback engine ---------- */

function buildOrder(n, first) {
  const order = Array.from({ length: n }, (_, i) => i);
  if (!prefs.shuffle) return order;
  const rest = order.filter((i) => i !== first);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return first >= 0 ? [first, ...rest] : rest;
}

// Start playing a list at one track; next and previous now follow this list.
function startContext(tracks, index, title = app.view.title) {
  if (!tracks.length) return;
  const c = app.ctx;
  c.tracks = tracks.slice();
  c.title = app.query.trim() && title === app.view.title ? `search results for "${app.query.trim()}"` : title;
  c.order = buildOrder(tracks.length, index);
  c.pos = prefs.shuffle ? 0 : index;
  app.dir = 1;
  playTrack(c.tracks[c.order[c.pos]]);
}

function advance(dir, auto = false) {
  const c = app.ctx;
  app.dir = dir;
  if (dir > 0 && app.next.length) {
    const t = app.next.shift();
    refreshQueueUi();
    app.auto = auto;
    playTrack(t);
    return;
  }
  if (!c.tracks.length) return;
  let pos = c.pos + dir;
  if (pos >= c.order.length) {
    if (prefs.repeat === "all") {
      if (prefs.shuffle) c.order = buildOrder(c.tracks.length, -1);
      pos = 0;
    } else {
      stopAtEnd();
      return;
    }
  } else if (pos < 0) {
    if (prefs.repeat === "all") pos = c.order.length - 1;
    else {
      seekTo(0);
      return;
    }
  }
  c.pos = pos;
  app.auto = auto;
  playTrack(c.tracks[c.order[pos]]);
}

function stopAtEnd() {
  audio.pause();
  seekTo(0);
  setPlayingUi(false);
  flushListening();
}

async function playTrack(track, { startAt = 0, autoplay = true } = {}) {
  if (!track) return;
  app.current = track;
  app.countedId = null;
  app.listenedSince = 0;
  updateNowPlaying(true);
  markActive();
  if (app.view.kind === "queue") renderList("flip");

  audio.src = trackSrc(track);
  app.loadedId = track.id;
  app.pendingSeek = 0;
  if (startAt > 0)
    audio.addEventListener(
      "loadedmetadata",
      () => {
        if (audio.duration) audio.currentTime = Math.min(startAt, Math.max(0, audio.duration - 1));
      },
      { once: true },
    );
  audio.load();
  const shownPct = parseFloat(els.fill.style.width) || 0;
  setProgressUi(startAt, NaN);
  stopFill = tween(shownPct, 0, (v) => (els.fill.style.width = `${v}%`), { duration: 260 });
  if (!autoplay) return;
  try {
    await resumeAudio();
    await audio.play();
  } catch (err) {
    if (err && err.name === "AbortError") return; // another track took over
    if (err && err.name === "NotAllowedError") {
      setPlayingUi(false);
      return;
    }
    onPlaybackError(err);
  }
}

function togglePlay(forcePlay) {
  if (!app.current) {
    const list = app.view.tracks.length ? app.view.tracks : app.lib;
    if (list.length) startContext(list, 0, app.view.tracks.length ? app.view.title : "All songs");
    return;
  }
  if (app.loadedId !== app.current.id) {
    playTrack(app.current, { startAt: app.pendingSeek });
    return;
  }
  if (audio.paused || forcePlay === true) {
    if (forcePlay === false) return;
    resumeAudio().then(() => audio.play()).catch((err) => {
      if (err && err.name !== "AbortError") onPlaybackError(err);
    });
  } else {
    audio.pause();
  }
}

function previous() {
  if (audio.currentTime > 3 || !app.ctx.tracks.length) {
    seekTo(0);
    return;
  }
  advance(-1);
}

function seekTo(sec) {
  if (!app.current) return;
  if (app.loadedId !== app.current.id) {
    app.pendingSeek = Math.max(0, sec);
    setProgressUi(app.pendingSeek, NaN);
    return;
  }
  const dur = audio.duration;
  audio.currentTime = clamp(sec, 0, Number.isFinite(dur) ? dur : sec);
}
const seekBy = (delta) => seekTo((app.loadedId === (app.current && app.current.id) ? audio.currentTime : app.pendingSeek) + delta);

function onPlaybackError(err) {
  const name = app.current ? app.current.name : "this track";
  console.error("[music] playback failed", err || audio.error);
  app.failures++;
  setPlayingUi(false);
  els.artist.textContent = "Could not play this track";
  if (app.auto && app.failures < 3 && (app.next.length || app.ctx.pos < app.ctx.order.length - 1)) {
    toast(`Skipped ${name}, it could not be loaded.`);
    setTimeout(() => advance(1, true), 300);
  } else {
    toast(`Could not play ${name}.`);
  }
}

function setShuffle(on) {
  prefs.shuffle = on;
  const c = app.ctx;
  if (c.tracks.length) {
    const cur = c.pos >= 0 ? c.order[c.pos] : -1;
    c.order = buildOrder(c.tracks.length, cur);
    c.pos = on ? (cur >= 0 ? 0 : -1) : cur;
  }
  savePrefs();
  updateModesUi();
  if (app.view.kind === "queue") renderList("flip");
}

function cycleRepeat() {
  prefs.repeat = { off: "all", all: "one", one: "off" }[prefs.repeat];
  savePrefs();
  updateModesUi();
}

const savePrefs = () => store.set(KEY.prefs, prefs);

function setVolume(v, announce = false) {
  prefs.volume = clamp(v, 0, 1);
  if (prefs.volume > 0) prefs.muted = false;
  applyVolume();
  savePrefs();
  if (announce) toast(`Volume ${Math.round(prefs.volume * 100)}%`);
}

function toggleMute() {
  prefs.muted = !prefs.muted;
  applyVolume();
  savePrefs();
}

function applyVolume() {
  audio.volume = prefs.volume;
  audio.muted = prefs.muted;
  const shown = prefs.muted ? 0 : prefs.volume;
  els.volFill.style.width = `${shown * 100}%`;
  const pct = Math.round(shown * 100);
  els.volume.setAttribute("aria-valuenow", String(pct));
  els.volume.setAttribute("aria-valuetext", prefs.muted ? "Muted" : `${pct}%`);
  els.mute.setAttribute("aria-pressed", String(prefs.muted));
  els.mute.setAttribute("aria-label", prefs.muted ? "Unmute" : "Mute");
  els.mute.classList.toggle("is-muted", prefs.muted || prefs.volume === 0);
}

/* ---------- Listening stats, recent plays, resume ---------- */

function getStats() {
  const s = store.get(KEY.stats, null);
  return { tracksPlayed: Number(s && s.tracksPlayed) || 0, totalSeconds: Number(s && s.totalSeconds) || 0 };
}

function flushListening() {
  if (app.listenedPending < 1) return;
  const s = getStats();
  s.totalSeconds += Math.round(app.listenedPending);
  app.listenedPending = 0;
  store.set(KEY.stats, s);
}

function onPlayingStarted() {
  if (!app.current || app.countedId === app.current.id) return;
  app.countedId = app.current.id;
  app.failures = 0;
  const s = getStats();
  s.tracksPlayed++;
  store.set(KEY.stats, s);
  app.recent = [app.current.id, ...app.recent.filter((id) => id !== app.current.id)].slice(0, 40);
  store.set(KEY.recent, app.recent);
  if (app.view.kind === "recent") renderList();
}

let lastSave = 0;
function saveResume(force = false) {
  if (!app.current || app.loadedId !== app.current.id) return;
  const now = Date.now();
  if (!force && now - lastSave < 2000) return;
  lastSave = now;
  store.set(KEY.last, { id: app.current.id, time: Math.floor(audio.currentTime || 0) });
}

/* ---------- Player bar UI ---------- */

function updateNowPlaying(changed = false) {
  const t = app.current;
  els.title.textContent = t ? t.name : "No track selected";
  els.artist.textContent = t ? (t.folder && t.folder !== t.artist ? `${t.artist} · ${t.folder}` : t.artist) : "Select a song to play";
  els.artist.title = els.artist.textContent;
  els.title.title = t ? `${t.name}. Press to show it in the list.` : "";
  els.title.disabled = !t;
  if (changed) {
    enter([els.title, els.artist], { x: 28 * app.dir, y: 0, stagger: 40 });
    enter(els.art, { y: 0, scale: 0.6 });
  }
  document.title = t ? `${t.name} | Music player` : "Music player | Shuvam Banerji Seal";
  updateFavUi();
  updateMediaSession();
}

function setPlayingUi(playing) {
  els.playBtn.classList.toggle("is-playing", playing);
  els.playBtn.setAttribute("aria-label", playing ? "Pause" : "Play");
  els.playBtn.title = playing ? "Pause (Space)" : "Play (Space)";
  els.wrapVis.classList.toggle("visible", playing && !REDUCED.matches);
  els.wrapVis.setAttribute("aria-hidden", playing ? "false" : "true");
  document.body.classList.toggle("is-playing", playing);
  if ("mediaSession" in navigator) navigator.mediaSession.playbackState = playing ? "playing" : "paused";
  if (playing) startVisualizer();
}

let stopFill = null;
function setProgressUi(current, duration) {
  stopFill?.();
  stopFill = null;
  const has = Number.isFinite(duration) && duration > 0;
  els.cur.textContent = fmtTime(current);
  els.tot.textContent = has ? fmtTime(duration) : "0:00";
  const pct = has ? clamp((current / duration) * 100, 0, 100) : 0;
  els.fill.style.width = `${pct}%`;
  els.progress.setAttribute("aria-valuenow", String(Math.round(pct)));
  els.progress.setAttribute("aria-valuetext", has ? `${fmtTime(current)} of ${fmtTime(duration)}` : fmtTime(current));
}

function updateModesUi() {
  els.shuffle.classList.toggle("active", prefs.shuffle);
  els.shuffle.setAttribute("aria-pressed", String(prefs.shuffle));
  els.shuffle.title = `Shuffle: ${prefs.shuffle ? "on" : "off"} (s)`;
  const label = { off: "Repeat: off", all: "Repeat: all tracks", one: "Repeat: this track" }[prefs.repeat];
  els.repeat.classList.toggle("active", prefs.repeat !== "off");
  els.repeat.classList.toggle("repeat-one", prefs.repeat === "one");
  els.repeat.setAttribute("aria-pressed", String(prefs.repeat !== "off"));
  els.repeat.setAttribute("aria-label", label);
  els.repeat.title = `${label} (r)`;
}

function updateFavUi() {
  const fav = !!app.current && favSet.has(app.current.id);
  els.fav.classList.toggle("is-fav", fav);
  els.fav.setAttribute("aria-pressed", String(fav));
  els.fav.setAttribute("aria-label", fav ? "Remove from favorites" : "Add to favorites");
  els.fav.title = `${fav ? "Remove from favorites" : "Add to favorites"} (l)`;
  els.fav.disabled = !app.current;
}

/* ---------- Media Session (media keys, lock screen) ---------- */

function initMediaSession() {
  if (!("mediaSession" in navigator)) return;
  const set = (action, fn) => {
    try {
      navigator.mediaSession.setActionHandler(action, fn);
    } catch (_) {
      /* action not supported here */
    }
  };
  set("play", () => togglePlay(true));
  set("pause", () => audio.pause());
  set("previoustrack", () => previous());
  set("nexttrack", () => advance(1));
  set("seekbackward", (d) => seekBy(-(d.seekOffset || 10)));
  set("seekforward", (d) => seekBy(d.seekOffset || 10));
  set("seekto", (d) => seekTo(d.seekTime));
  set("stop", () => {
    audio.pause();
    seekTo(0);
  });
}

function updateMediaSession() {
  if (!("mediaSession" in navigator) || !app.current || typeof MediaMetadata === "undefined") return;
  const t = app.current;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: t.name,
    artist: t.artist,
    album: t.folder,
    artwork: [{ src: "/favicon.svg", sizes: "any", type: "image/svg+xml" }],
  });
}

function updatePositionState() {
  if (!("mediaSession" in navigator) || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: audio.duration,
      playbackRate: audio.playbackRate || 1,
      position: clamp(audio.currentTime, 0, audio.duration),
    });
  } catch (_) {
    /* ignore */
  }
}

/* ---------- Audio element events ---------- */

function wireAudio() {
  let lastTick = 0;
  audio.addEventListener("play", () => setPlayingUi(true));
  audio.addEventListener("pause", () => {
    setPlayingUi(false);
    flushListening();
    saveResume(true);
  });
  audio.addEventListener("playing", () => {
    onPlayingStarted();
    lastTick = performance.now();
  });
  audio.addEventListener("ended", () => {
    flushListening();
    if (prefs.repeat === "one") {
      audio.currentTime = 0;
      audio.play().catch(() => {});
    } else advance(1, true);
  });
  audio.addEventListener("error", () => {
    if (audio.error && audio.error.code === 1) return; // aborted by us
    onPlaybackError(audio.error);
  });
  audio.addEventListener("timeupdate", () => {
    if (!seeking) setProgressUi(audio.currentTime, audio.duration);
    const now = performance.now();
    if (!audio.paused && lastTick) {
      const dt = (now - lastTick) / 1000;
      if (dt > 0 && dt < 2) app.listenedPending += dt;
    }
    lastTick = now;
    if (app.listenedPending >= 15) flushListening();
    saveResume();
  });
  audio.addEventListener("loadedmetadata", () => {
    setProgressUi(audio.currentTime, audio.duration);
    updatePositionState();
  });
  audio.addEventListener("seeked", updatePositionState);
  audio.addEventListener("durationchange", () => setProgressUi(audio.currentTime, audio.duration));
  audio.addEventListener("waiting", () => els.playBtn.classList.add("is-loading"));
  audio.addEventListener("canplay", () => els.playBtn.classList.remove("is-loading"));
  addEventListener("pagehide", () => {
    flushListening();
    saveResume(true);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      flushListening();
      saveResume(true);
    }
  });
}

/* ---------- Sliders: progress and volume ---------- */

let seeking = false;

function fractionFromPointer(e, el) {
  const r = el.getBoundingClientRect();
  return r.width > 0 ? clamp((e.clientX - r.left) / r.width, 0, 1) : 0;
}

function wireSliders() {
  // Progress: click or drag to seek, arrow keys when focused.
  const bar = els.progress;
  let dragFraction = 0;
  const duration = () => (app.loadedId === (app.current && app.current.id) ? audio.duration : NaN);
  bar.addEventListener("pointerdown", (e) => {
    if (!app.current) return;
    seeking = true;
    bar.setPointerCapture(e.pointerId);
    dragFraction = fractionFromPointer(e, bar);
    if (Number.isFinite(duration())) setProgressUi(dragFraction * duration(), duration());
  });
  bar.addEventListener("pointermove", (e) => {
    if (!seeking) return;
    dragFraction = fractionFromPointer(e, bar);
    if (Number.isFinite(duration())) setProgressUi(dragFraction * duration(), duration());
  });
  const end = (e) => {
    if (!seeking) return;
    seeking = false;
    const d = duration();
    if (Number.isFinite(d)) seekTo(dragFraction * d);
    if (e.type === "pointercancel") setProgressUi(audio.currentTime, audio.duration);
  };
  bar.addEventListener("pointerup", end);
  bar.addEventListener("pointercancel", end);
  bar.addEventListener("keydown", (e) => {
    const step = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5, PageDown: -30, PageUp: 30 }[e.key];
    if (step != null) {
      e.preventDefault();
      e.stopPropagation();
      seekBy(step);
    } else if (e.key === "Home") {
      e.preventDefault();
      seekTo(0);
    } else if (e.key === "End" && Number.isFinite(duration())) {
      e.preventDefault();
      seekTo(duration() - 1);
    }
  });

  // Volume
  const vol = els.volume;
  let dragging = false;
  vol.addEventListener("pointerdown", (e) => {
    dragging = true;
    vol.setPointerCapture(e.pointerId);
    setVolume(fractionFromPointer(e, vol));
  });
  vol.addEventListener("pointermove", (e) => {
    if (dragging) setVolume(fractionFromPointer(e, vol));
  });
  vol.addEventListener("pointerup", () => (dragging = false));
  vol.addEventListener("pointercancel", () => (dragging = false));
  vol.addEventListener("keydown", (e) => {
    const step = { ArrowLeft: -0.05, ArrowDown: -0.05, ArrowRight: 0.05, ArrowUp: 0.05, PageDown: -0.2, PageUp: 0.2 }[e.key];
    if (step != null) {
      e.preventDefault();
      e.stopPropagation();
      setVolume((prefs.muted ? 0 : prefs.volume) + step);
    } else if (e.key === "Home") {
      e.preventDefault();
      setVolume(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setVolume(1);
    }
  });
}

/* ---------- Favorites ---------- */

function toggleFavorite(track) {
  if (!track) return;
  if (favSet.has(track.id)) {
    favSet.delete(track.id);
    app.favRaw = app.favRaw.filter((t) => t.file !== track.id);
    toast("Removed from favorites");
  } else {
    favSet.add(track.id);
    app.favRaw.push({ title: track.title, artist: track.artist, folder: track.folder, file: track.file, cdnUrl: track.cdnUrl });
    toast("Added to favorites", "success");
  }
  store.set(KEY.fav, app.favRaw);
  updateFavUi();
  updateCounts();
  if (app.view.kind === "favorites") renderList("flip");
  else
    $$(`.song-card[data-id="${CSS.escape(track.id)}"] [data-act="fav"]`).forEach((b) => {
      const on = favSet.has(track.id);
      b.setAttribute("aria-pressed", String(on));
      b.setAttribute("aria-label", `${on ? "Remove from" : "Add to"} favorites: ${track.name}`);
    });
}

/* ---------- Playlists (personal, in localStorage) ---------- */

const getPlaylists = () => arr(store.get(KEY.playlists, [])).filter((p) => p && p.id && Array.isArray(p.tracks));
function savePlaylists(list) {
  store.set(KEY.playlists, list);
  renderSidebarPlaylists();
  if ($("#profile-modal").style.display === "block") renderProfile();
}

function createPlaylist(name) {
  name = String(name || "").trim();
  if (!name) return null;
  const list = getPlaylists();
  const pl = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), name, created: Date.now(), tracks: [] };
  list.push(pl);
  savePlaylists(list);
  return pl;
}

function addToPlaylist(id, track) {
  const list = getPlaylists();
  const pl = list.find((p) => p.id === id);
  if (!pl) return false;
  if (pl.tracks.some((t) => t.file === track.file)) return false;
  pl.tracks.push({ title: track.title, artist: track.artist, folder: track.folder, file: track.file, cdnUrl: track.cdnUrl });
  savePlaylists(list);
  return true;
}

function removeFromPlaylist(id, file) {
  const list = getPlaylists();
  const pl = list.find((p) => p.id === id);
  if (!pl) return;
  pl.tracks = pl.tracks.filter((t) => t.file !== file);
  savePlaylists(list);
}

function deletePlaylist(id) {
  savePlaylists(getPlaylists().filter((p) => p.id !== id));
  if (app.view.kind === "playlist" && app.view.key === id) setView("all");
}

function playlistTracks(pl) {
  return pl.tracks.map((o) => {
    let t = app.byId.get(o.file);
    if (!t) {
      t = app.extra.get(o.file) || normalizeTrack(o);
      app.extra.set(t.id, t);
    }
    return t;
  });
}

function favoriteTracks() {
  return app.favRaw.map((o) => {
    let t = app.byId.get(o.file);
    if (!t) {
      t = app.extra.get(o.file) || normalizeTrack(o);
      app.extra.set(t.id, t);
    }
    return t;
  });
}

/* ---------- Views and the song list ---------- */

function viewTitle(kind, key) {
  switch (kind) {
    case "folder":
      return key;
    case "favorites":
      return "Favorites";
    case "recent":
      return "Recently played";
    case "queue":
      return "Queue";
    case "playlist": {
      const pl = getPlaylists().find((p) => p.id === key);
      return pl ? pl.name : "Playlist";
    }
    default:
      return "All songs";
  }
}

function setView(kind, key = "") {
  app.view = { kind, key, title: viewTitle(kind, key), tracks: [] };
  app.query = "";
  els.search.value = "";
  renderList("enter");
  syncNavState();
  closeSidebar();
  els.main.scrollTop = 0;
}

// Bring the playing song into view, in this list or else in the whole library.
function showCurrent() {
  if (!app.current) return;
  const find = () => $(".song-card.playing", els.grid);
  if (!find()) setView(app.byId.has(app.current.id) ? "all" : "queue");
  const row = find();
  if (!row) return;
  row.scrollIntoView({ block: "center" });
  $(".song-index", row).focus({ preventScroll: true });
  flash(row, { duration: 1400 });
}

function baseTracks() {
  const v = app.view;
  switch (v.kind) {
    case "folder":
      return app.lib.filter((t) => t.folder === v.key);
    case "favorites":
      return favoriteTracks();
    case "recent":
      return app.recent.map(trackById).filter(Boolean);
    case "playlist": {
      const pl = getPlaylists().find((p) => p.id === v.key);
      return pl ? playlistTracks(pl) : [];
    }
    default:
      return app.lib;
  }
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
function sortTracks(list) {
  if (prefs.sort === "title") return list.slice().sort((a, b) => collator.compare(a.name, b.name));
  if (prefs.sort === "show")
    return list.slice().sort((a, b) => collator.compare(a.folder, b.folder) || collator.compare(a.name, b.name));
  return list;
}

function rowHtml(t, i, q) {
  const name = esc(t.name);
  const sub = t.folder && t.folder !== t.artist ? `${esc(t.artist)} · ${esc(t.folder)}` : esc(t.artist);
  const fav = favSet.has(t.id);
  const inPlaylist = app.view.kind === "playlist";
  const qattr = q ? ` data-q="${q}"` : "";
  const label = esc(t.name);
  let actions;
  if (q === "next") {
    actions = `<button type="button" class="row-btn" data-act="qup" aria-label="Move up in the queue: ${label}" title="Move up" ${i ? "" : "disabled"}>${icon("arrow-up")}</button>
      <button type="button" class="row-btn" data-act="qremove" aria-label="Remove from queue: ${label}" title="Remove from queue">${icon("x")}</button>`;
  } else {
    actions = `
      <button type="button" class="row-btn" data-act="fav" aria-pressed="${fav}" aria-label="${fav ? "Remove from" : "Add to"} favorites: ${label}" title="Favorite">${icon("heart")}</button>
      <button type="button" class="row-btn" data-act="queue" aria-label="Play next: ${label}" title="Play next">${icon("list-plus")}</button>
      ${
        inPlaylist
          ? `<button type="button" class="row-btn" data-act="remove" aria-label="Remove from this playlist: ${label}" title="Remove from this playlist">${icon("trash-2")}</button>`
          : `<button type="button" class="row-btn" data-act="playlist" aria-label="Add to a playlist: ${label}" title="Add to playlist">${icon("plus")}</button>`
      }`;
  }
  return `<div class="song-card" role="listitem" data-i="${i}" data-id="${esc(t.id)}"${qattr}>
    <button type="button" class="song-index" data-act="play" aria-label="Play ${label}">
      <span class="song-num">${q === "now" ? "" : i + 1}</span>${icon("play", "i-play-row")}${icon("audio-lines", "i-now")}
    </button>
    <div class="song-info">
      <div class="song-title">${name}</div>
      <div class="song-artist">${sub}</div>
    </div>
    <div class="row-actions">${actions}</div>
  </div>`;
}

function emptyHtml() {
  const q = app.query.trim();
  if (app.loadError)
    return `<div class="empty-state"><p>The library could not be loaded. Check your connection.</p><button type="button" class="mini-btn" data-act="retry">Try again</button></div>`;
  if (q) return `<div class="empty-state"><p>No songs match "${esc(q)}" in ${esc(app.view.title)}.</p></div>`;
  const msg = {
    favorites: "No favorites yet. Press the heart on a song, or press l while it plays.",
    recent: "Nothing played yet in this browser.",
    playlist: "This playlist is empty. Use the plus button on a song to add it.",
  }[app.view.kind];
  return `<div class="empty-state"><p>${msg || "No songs here."}</p></div>`;
}

// Write the rows. "flip": songs travel to their new place (sorting, queue
// changes); "enter": another list arrives; nothing while someone types.
function paintGrid(html, motion) {
  const rows = () => $$(".song-card", els.grid);
  const draw = () => {
    els.grid.innerHTML = html;
    const seen = new Map(); // a song can be queued more than once
    for (const row of rows()) {
      const n = (seen.get(row.dataset.id) || 0) + 1;
      seen.set(row.dataset.id, n);
      row.dataset.k = `${row.dataset.id}#${n}`;
    }
    markActive();
  };
  if (motion === "flip") flip(rows, draw, { key: (row) => row.dataset.k });
  else {
    draw();
    if (motion === "enter") enter(rows().slice(0, 14), { y: 10, stagger: 20 });
  }
}

function renderList(motion) {
  const grid = els.grid;
  const v = app.view;
  const queue = v.kind === "queue";
  grid.toggleAttribute("role", !queue);
  if (!queue) grid.setAttribute("role", "list");
  els.playAll.hidden = els.shuffleAll.hidden = queue;
  els.clearQueue.hidden = !queue || (!app.next.length && !upcoming().length);

  if (queue) {
    renderQueue(motion);
    return;
  }

  let tracks = baseTracks();
  const q = norm(app.query.trim());
  if (q) {
    const terms = q.split(/\s+/);
    tracks = tracks.filter((t) => terms.every((w) => (t.key || (t.key = norm(`${t.title} ${t.artist} ${t.folder}`))).includes(w)));
  }
  tracks = sortTracks(tracks);
  v.tracks = tracks;
  paintGrid(tracks.length ? tracks.map((t, i) => rowHtml(t, i)).join("") : emptyHtml(), motion);
  els.sectionTitle.textContent = v.title;
  els.playAll.disabled = els.shuffleAll.disabled = !tracks.length;
  els.note.textContent = q
    ? `${tracks.length.toLocaleString()} ${tracks.length === 1 ? "song matches" : "songs match"} in ${v.title}.`
    : tracks.length
      ? `${tracks.length.toLocaleString()} ${tracks.length === 1 ? "song" : "songs"}`
      : "";
}

const upcoming = () => {
  const c = app.ctx;
  return c.pos >= 0 ? c.order.slice(c.pos + 1).map((i) => c.tracks[i]) : [];
};

function renderQueue(motion) {
  const parts = [];
  const group = (title, label, rows) =>
    `<section class="queue-group" aria-label="${esc(label)}"><h3 class="queue-head">${esc(title)}</h3><div role="list">${rows}</div></section>`;
  if (app.current) parts.push(group("Now playing", "Now playing", rowHtml(app.current, 0, "now")));
  if (app.next.length)
    parts.push(group("Next in queue", "Next in queue", app.next.map((t, i) => rowHtml(t, i, "next")).join("")));
  const up = upcoming();
  if (up.length) {
    const shown = up.slice(0, 100);
    parts.push(
      group(
        `Next from ${app.ctx.title || "your list"}`,
        "Next from the playing list",
        shown.map((t, i) => rowHtml(t, i, "up")).join("") +
          (up.length > shown.length ? `<p class="results-note">and ${up.length - shown.length} more</p>` : ""),
      ),
    );
  }
  paintGrid(
    parts.length
      ? parts.join("")
      : `<div class="empty-state"><p>Nothing is queued. Use the list button on a song to play it next.</p></div>`,
    motion,
  );
  els.sectionTitle.textContent = "Queue";
  els.note.textContent = "";
  els.clearQueue.hidden = !app.next.length;
}

function markActive() {
  const cur = app.current && app.current.id;
  for (const row of $$(".song-card", els.grid)) {
    const on = !!cur && row.dataset.id === cur && row.dataset.q !== "up" && row.dataset.q !== "next";
    row.classList.toggle("playing", on);
    if (on) row.setAttribute("aria-current", "true");
    else row.removeAttribute("aria-current");
  }
}

function refreshQueueUi() {
  updateCounts();
  if (app.view.kind === "queue") renderList("flip");
}

// Queue rows are redrawn on every change: put keyboard focus back.
function focusQueueRow(i, act) {
  const rows = $$('.song-card[data-q="next"]', els.grid);
  const row = rows[Math.min(i, rows.length - 1)];
  if (!row) return;
  const btn = $(`[data-act="${act}"]:not(:disabled)`, row) || $('[data-act="qremove"]', row);
  btn.focus({ preventScroll: true });
}

function updateCounts() {
  els.countAll.textContent = app.lib.length ? app.lib.length.toLocaleString() : "";
  els.countFav.textContent = favSet.size ? String(favSet.size) : "";
  roll(els.countQueue, app.next.length ? String(app.next.length) : "");
}

function syncNavState() {
  const v = app.view;
  $$("[data-view]").forEach((b) => {
    const on = b.dataset.view === v.kind;
    b.classList.toggle("active", on);
    if (on) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  $$("[data-folder]", els.folders).forEach((b) => b.classList.toggle("active", v.kind === "folder" && b.dataset.folder === v.key));
  $$("[data-playlist]", els.sidePlaylists).forEach((b) =>
    b.classList.toggle("active", v.kind === "playlist" && b.dataset.playlist === v.key),
  );
}

/* ---------- Sidebar ---------- */

function renderFolders() {
  const counts = new Map();
  for (const t of app.lib) counts.set(t.folder, (counts.get(t.folder) || 0) + 1);
  const q = norm(els.folderFilter.value.trim());
  const rows = [...counts]
    .filter(([name]) => !q || norm(name).includes(q))
    .sort((a, b) => b[1] - a[1] || collator.compare(a[0], b[0]));
  els.folders.innerHTML = rows.length
    ? rows
        .map(
          ([name, n]) =>
            `<button type="button" class="playlist-item" data-folder="${esc(name)}"><span class="pl-name">${esc(name)}</span><span class="nav-count">${n}</span></button>`,
        )
        .join("")
    : `<p class="side-empty">${app.lib.length ? "No show matches." : "No shows."}</p>`;
  syncNavState();
}

function renderSidebarPlaylists() {
  const lists = getPlaylists();
  els.sidePlaylists.innerHTML = lists.length
    ? lists
        .map(
          (p) =>
            `<button type="button" class="playlist-item" data-playlist="${esc(p.id)}"><span class="pl-name">${esc(p.name)}</span><span class="nav-count">${p.tracks.length}</span></button>`,
        )
        .join("")
    : `<button type="button" class="playlist-item side-new" data-action="profile">${icon("plus")}<span class="pl-name">New playlist</span></button>`;
  syncNavState();
}

function openSidebar() {
  els.sidebar.classList.add("active");
  $$('[data-action="toggle-sidebar"]').forEach((b) => b.setAttribute("aria-expanded", "true"));
}
function closeSidebar() {
  els.sidebar.classList.remove("active");
  $$('[data-action="toggle-sidebar"]').forEach((b) => b.setAttribute("aria-expanded", "false"));
}

/* ---------- Modals ---------- */

const modalManager = (() => {
  const open = new Set();
  const hooks = {};
  let opener = null;
  const backdrop = () => $("#modal-backdrop");
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea, [tabindex]:not([tabindex="-1"])';

  function top() {
    return [...open].pop();
  }

  function onKey(e) {
    if (!open.size) return;
    if (e.key === "Escape") {
      e.preventDefault();
      close(top());
    } else if (e.key === "Tab") {
      const modal = document.getElementById(top());
      const items = $$(FOCUSABLE, modal).filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || !modal.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !modal.contains(document.activeElement))) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  function openModal(id) {
    const modal = document.getElementById(id);
    if (!modal || open.has(id)) return;
    if (!open.size) {
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const bd = backdrop();
      bd.hidden = false;
      void bd.offsetWidth;
      bd.classList.add("visible");
      document.addEventListener("keydown", onKey);
    }
    open.add(id);
    modal.style.display = "block";
    modal.classList.remove("modal-opening");
    void modal.offsetWidth;
    modal.classList.add("modal-opening");
    document.body.style.overflow = "hidden";
    // Everything behind the dialog stays out of the tab order and the reading order.
    $$("#app, .player-bar, .mobile-bottom-nav").forEach((el) => (el.inert = true));
    const target = $("[autofocus], .close-btn", modal) || $(FOCUSABLE, modal) || modal;
    if (!target.hasAttribute("tabindex") && target === modal) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
    if (hooks[id]) hooks[id].open();
  }

  function close(id) {
    const modal = document.getElementById(id);
    if (!modal || !open.has(id)) return;
    open.delete(id);
    modal.style.display = "none";
    modal.classList.remove("modal-opening");
    if (hooks[id] && hooks[id].close) hooks[id].close();
    if (!open.size) {
      const bd = backdrop();
      bd.classList.remove("visible");
      setTimeout(() => {
        if (!open.size) bd.hidden = true;
      }, 220);
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      $$("#app, .player-bar, .mobile-bottom-nav").forEach((el) => (el.inert = false));
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
    }
  }

  return { open: openModal, close, closeTop: () => open.size && close(top()), hooks, get count() { return open.size; } };
})();

/* ---------- Equalizer ---------- */

function buildEqUi() {
  els.eqSliders.innerHTML = EQ_BANDS.map(
    (f, i) => `<div class="eq-band">
      <span class="db-value" id="db-${i}">0 dB</span>
      <div class="slider-wrapper">
        <input type="range" min="-12" max="12" step="1" value="0" data-band="${f}" data-i="${i}" aria-label="${EQ_LABELS[i]} gain" />
      </div>
      <span class="band-label">${EQ_LABELS[i].replace(" ", " ")}</span>
    </div>`,
  ).join("");
  els.eqSliders.addEventListener("input", (e) => {
    const input = e.target.closest("input[data-i]");
    if (!input) return;
    stopGlide?.();
    setEqBand(Number(input.dataset.i), Number(input.value));
    els.eqPreset.value = presetFor(eqValues);
    store.set(KEY.eqPreset, els.eqPreset.value);
  });
  els.eqPreset.addEventListener("change", () => applyPreset(els.eqPreset.value));
  $("#eq-reset").addEventListener("click", () => applyPreset("flat"));
  $("#eq-save").addEventListener("click", () => {
    store.set(KEY.eqCustom, eqValues);
    els.eqPreset.value = "custom";
    store.set(KEY.eqPreset, "custom");
    toast("Saved as My preset", "success");
  });
  syncEqUi();
}

function presetFor(values) {
  for (const [name, v] of Object.entries(EQ_PRESETS)) if (v.every((x, i) => x === values[i])) return name;
  const custom = store.get(KEY.eqCustom, null);
  if (Array.isArray(custom) && custom.every((x, i) => x === values[i])) return "custom";
  return "manual";
}

function setEqBand(i, value) {
  eqValues[i] = value;
  if (filters[i]) filters[i].gain.value = value;
  updatePreamp();
  paintDb(i, value);
  store.set(KEY.eq, eqValues);
}

function paintDb(i, value) {
  const el = $(`#db-${i}`);
  if (!el) return;
  el.textContent = `${value > 0 ? "+" : ""}${value} dB`;
  el.className = `db-value${value > 0 ? " positive" : value < 0 ? " negative" : ""}`;
  const input = $(`input[data-i="${i}"]`, els.eqSliders);
  if (input) input.setAttribute("aria-valuetext", `${value > 0 ? "plus " : value < 0 ? "minus " : ""}${Math.abs(value)} decibels`);
}

let stopGlide = null;
function applyPreset(name) {
  let values = EQ_PRESETS[name];
  if (name === "custom") {
    const saved = store.get(KEY.eqCustom, null);
    values = Array.isArray(saved) && saved.length === EQ_BANDS.length ? saved : EQ_PRESETS.flat;
  }
  if (!values) return;
  const inputs = values.map((_, i) => $(`input[data-i="${i}"]`, els.eqSliders));
  const from = eqValues.slice();
  const to = values.slice();
  to.forEach((v, i) => setEqBand(i, v)); // the sound changes at once
  stopGlide?.();
  stopGlide = tween(0, 1, (k) => {
    inputs.forEach((input, i) => {
      if (input) input.value = from[i] + (to[i] - from[i]) * k;
    });
  }, { duration: 320 });
  els.eqPreset.value = name;
  store.set(KEY.eqPreset, name);
}

function syncEqUi() {
  eqValues.forEach((v, i) => {
    const input = $(`input[data-i="${i}"]`, els.eqSliders);
    if (input) input.value = v;
    paintDb(i, v);
  });
  updatePreamp();
  els.eqPreset.value = presetFor(eqValues);
}

/* ---------- Spectrum ---------- */

let accent = "";
const readAccent = () => (accent = getComputedStyle(document.documentElement).getPropertyValue("--music-accent").trim() || "currentColor");
let visRunning = false;

function startVisualizer() {
  if (visRunning || REDUCED.matches) return;
  visRunning = true;
  const canvas = els.canvas;
  const ctx2d = canvas.getContext("2d");
  const data = new Uint8Array(128);
  readAccent();
  (function frame() {
    if (audio.paused || document.hidden || !analyser) {
      ctx2d.clearRect(0, 0, canvas.width, canvas.height);
      visRunning = false;
      if (!audio.paused && !document.hidden && !analyser) return;
      if (!audio.paused && document.hidden) document.addEventListener("visibilitychange", startVisualizer, { once: true });
      return;
    }
    analyser.getByteFrequencyData(data);
    ctx2d.clearRect(0, 0, canvas.width, canvas.height);
    // The lower ~60% of bins carry the audible energy; each bar is the peak of a group of bins.
    const usable = Math.floor(data.length * 0.6);
    const bars = 28;
    const gap = 3;
    const w = (canvas.width - gap * (bars - 1)) / bars;
    ctx2d.fillStyle = accent;
    for (let b = 0; b < bars; b++) {
      const from = Math.floor((b * usable) / bars);
      const to = Math.max(from + 1, Math.floor(((b + 1) * usable) / bars));
      let v = 0;
      for (let i = from; i < to; i++) if (data[i] > v) v = data[i];
      const h = Math.max(2, (v / 255) * canvas.height);
      ctx2d.fillRect(b * (w + gap), canvas.height - h, w, h);
    }
    requestAnimationFrame(frame);
  })();
}

/* ---------- Stats and profile dialogs ---------- */

let statsTimer = 0;
function paintPlaybackStats() {
  $("#stat-ctx").textContent = audioCtx ? audioCtx.state : "Not started";
  $("#stat-sr").textContent = audioCtx ? audioCtx.sampleRate : "-";
  $("#stat-ch").textContent = analyser ? analyser.channelCount : "-";
  $("#stat-buf").textContent = analyser ? analyser.fftSize : "-";
  $("#stat-time").textContent = (audio.currentTime || 0).toFixed(2);
  $("#stat-vol").textContent = `${Math.round((audio.muted ? 0 : audio.volume) * 100)}%`;
  $("#stat-src").textContent = audio.src ? decodeURIComponent(audio.src.replace(location.origin, "")) : "-";
}

function renderProfile() {
  const lists = getPlaylists();
  const box = $("#user-playlists");
  box.innerHTML = lists.length
    ? lists
        .map(
          (p) => `<div class="playlist-item playlist-row" data-pl="${esc(p.id)}">
            <div class="playlist-item-details">
              <span class="playlist-item-name">${esc(p.name)}</span>
              <span class="playlist-item-count">${p.tracks.length} ${p.tracks.length === 1 ? "track" : "tracks"}</span>
            </div>
            <div class="playlist-item-actions">
              <button type="button" class="mini-btn" data-pl-act="open">Open</button>
              <button type="button" class="mini-btn" data-pl-act="play" ${p.tracks.length ? "" : "disabled"}>Play</button>
              <button type="button" class="playlist-action-btn delete" data-pl-act="delete" aria-label="Delete playlist ${esc(p.name)}" title="Delete playlist">${icon("trash-2")}</button>
            </div>
          </div>`,
        )
        .join("")
    : '<div class="empty-playlists">No playlists yet. Create one above.</div>';
  const s = getStats();
  $("#stat-tracks-played").textContent = s.tracksPlayed.toLocaleString();
  const mins = Math.floor(s.totalSeconds / 60);
  $("#stat-total-time").textContent =
    mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : mins >= 1 ? `${mins}m` : `${s.totalSeconds}s`;
}

let trackToAdd = null;
function openAddToPlaylist(track) {
  trackToAdd = track;
  $("#add-playlist-track").textContent = track.name;
  const lists = getPlaylists();
  $("#playlist-select-list").innerHTML = lists.length
    ? lists
        .map((p) => {
          const has = p.tracks.some((t) => t.file === track.id);
          return `<button type="button" class="playlist-select-item" data-add="${esc(p.id)}" ${has ? "disabled" : ""}>
            ${icon(has ? "check" : "plus")}<span>${esc(p.name)} (${p.tracks.length})${has ? ", already added" : ""}</span>
          </button>`;
        })
        .join("")
    : '<div class="empty-playlists">No playlists yet. Name one below.</div>';
  modalManager.open("add-to-playlist-modal");
}

function queueNext(track) {
  app.next.push(track);
  refreshQueueUi();
  toast(`Playing next: ${track.name}`, "success");
}

/* ---------- Keyboard shortcuts ---------- */

function wireKeys() {
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (modalManager.count) return;
    const t = e.target;
    const typing = t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
    if (typing) return;
    const onControl = t.closest && t.closest("button, a, summary, [role=slider]");
    switch (e.key) {
      case " ":
        if (onControl) return;
        e.preventDefault();
        togglePlay();
        break;
      case "ArrowLeft":
        if (onControl && !e.shiftKey) return;
        e.preventDefault();
        e.shiftKey ? previous() : seekBy(-5);
        break;
      case "ArrowRight":
        if (onControl && !e.shiftKey) return;
        e.preventDefault();
        e.shiftKey ? advance(1) : seekBy(5);
        break;
      case "ArrowUp":
        if (!e.shiftKey) return;
        e.preventDefault();
        setVolume((prefs.muted ? 0 : prefs.volume) + 0.05, true);
        break;
      case "ArrowDown":
        if (!e.shiftKey) return;
        e.preventDefault();
        setVolume((prefs.muted ? 0 : prefs.volume) - 0.05, true);
        break;
      case "n":
        advance(1);
        break;
      case "p":
        previous();
        break;
      case "s":
        setShuffle(!prefs.shuffle);
        toast(`Shuffle ${prefs.shuffle ? "on" : "off"}`);
        break;
      case "r":
        cycleRepeat();
        toast({ off: "Repeat off", all: "Repeat all", one: "Repeat this track" }[prefs.repeat]);
        break;
      case "m":
        toggleMute();
        break;
      case "l":
        toggleFavorite(app.current);
        break;
      case "f":
        e.preventDefault();
        els.search.focus();
        els.search.select();
        break;
      case "q":
        setView("queue");
        break;
      case "e":
        modalManager.open("eq-modal");
        break;
      case "?":
        modalManager.open("shortcuts-modal");
        break;
      default:
    }
  });
}

/* ---------- Wiring ---------- */

function wireUi() {
  // Library lists
  els.grid.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-act]");
    if (btn && btn.dataset.act === "retry") return loadLibrary();
    const row = e.target.closest(".song-card");
    if (!row) return;
    const t = trackById(row.dataset.id);
    if (!t) return;
    const act = btn ? btn.dataset.act : "play";
    const i = Number(row.dataset.i);
    switch (act) {
      case "fav":
        toggleFavorite(t);
        break;
      case "queue":
        queueNext(t);
        break;
      case "playlist":
        openAddToPlaylist(t);
        break;
      case "remove":
        removeFromPlaylist(app.view.key, t.id);
        renderList("flip");
        break;
      case "qremove":
        app.next.splice(i, 1);
        refreshQueueUi();
        focusQueueRow(i, "qremove");
        break;
      case "qup":
        if (i > 0) {
          app.next.splice(i - 1, 0, ...app.next.splice(i, 1));
          refreshQueueUi();
          focusQueueRow(i - 1, "qup");
        }
        break;
      default: {
        // play
        if (app.view.kind === "queue") {
          const q = row.dataset.q;
          if (q === "now") togglePlay();
          else if (q === "next") {
            const [picked] = app.next.splice(i, 1);
            app.auto = false;
            app.dir = 1;
            playTrack(picked);
            updateCounts();
          } else if (q === "up") {
            app.ctx.pos += 1 + i;
            app.auto = false;
            app.dir = 1;
            playTrack(app.ctx.tracks[app.ctx.order[app.ctx.pos]]);
          }
        } else if (app.current && t.id === app.current.id && app.loadedId === t.id) togglePlay();
        else {
          app.auto = false;
          startContext(app.view.tracks, i, app.view.title);
        }
      }
    }
  });

  // Sidebar and bottom navigation
  document.addEventListener("click", (e) => {
    const nav = e.target.closest("[data-view]");
    if (nav) return setView(nav.dataset.view);
    const folder = e.target.closest("[data-folder]");
    if (folder) return setView("folder", folder.dataset.folder);
    const pl = e.target.closest("[data-playlist]");
    if (pl) return setView("playlist", pl.dataset.playlist);
    const action = e.target.closest("[data-action]");
    if (action) {
      switch (action.dataset.action) {
        case "focus-search":
          closeSidebar();
          els.main.scrollTop = 0;
          els.search.focus();
          break;
        case "profile":
          closeSidebar();
          renderProfile();
          modalManager.open("profile-modal");
          break;
        case "toggle-sidebar":
          els.sidebar.classList.contains("active") ? closeSidebar() : openSidebar();
          break;
        default:
      }
      return;
    }
    const close = e.target.closest("[data-close]");
    if (close) modalManager.close(close.dataset.close);
  });
  $("#sidebar-close-btn").addEventListener("click", closeSidebar);
  els.backdrop.addEventListener("click", closeSidebar);
  $("#modal-backdrop").addEventListener("click", () => modalManager.closeTop());
  els.folderFilter.addEventListener("input", renderFolders);

  // Search and sort
  let t = 0;
  els.search.addEventListener("input", () => {
    clearTimeout(t);
    t = setTimeout(() => {
      app.query = els.search.value;
      renderList();
    }, 100);
  });
  els.search.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && els.search.value) {
      els.search.value = "";
      app.query = "";
      renderList();
    }
  });
  els.sort.value = prefs.sort;
  els.sort.addEventListener("change", () => {
    prefs.sort = els.sort.value;
    savePrefs();
    renderList("flip");
  });

  // Section actions
  els.playAll.addEventListener("click", () => {
    if (app.view.tracks.length) startContext(app.view.tracks, 0, app.view.title);
  });
  els.shuffleAll.addEventListener("click", () => {
    const list = app.view.tracks;
    if (!list.length) return;
    if (!prefs.shuffle) setShuffle(true);
    startContext(list, Math.floor(Math.random() * list.length), app.view.title);
  });
  els.clearQueue.addEventListener("click", () => {
    app.next = [];
    refreshQueueUi();
  });

  // Player bar
  els.playBtn.addEventListener("click", () => togglePlay());
  els.title.addEventListener("click", showCurrent);
  $("#next-btn").addEventListener("click", () => advance(1));
  $("#prev-btn").addEventListener("click", previous);
  els.shuffle.addEventListener("click", () => setShuffle(!prefs.shuffle));
  els.repeat.addEventListener("click", cycleRepeat);
  els.fav.addEventListener("click", () => toggleFavorite(app.current));
  els.mute.addEventListener("click", toggleMute);
  $("#queue-btn").addEventListener("click", () => setView("queue"));
  $("#eq-btn").addEventListener("click", () => modalManager.open("eq-modal"));
  $("#eq-btn-mobile").addEventListener("click", () => modalManager.open("eq-modal"));
  $("#stats-btn").addEventListener("click", () => modalManager.open("stats-modal"));
  $("#keys-btn").addEventListener("click", () => modalManager.open("shortcuts-modal"));

  // Dialogs
  modalManager.hooks["stats-modal"] = {
    open() {
      paintPlaybackStats();
      statsTimer = setInterval(paintPlaybackStats, 500);
    },
    close() {
      clearInterval(statsTimer);
    },
  };
  modalManager.hooks["eq-modal"] = { open: syncEqUi };
  modalManager.hooks["profile-modal"] = { open: renderProfile };

  $("#create-playlist-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $("#new-playlist-name");
    if (createPlaylist(input.value)) input.value = "";
  });
  $("#user-playlists").addEventListener("click", (e) => {
    const b = e.target.closest("[data-pl-act]");
    if (!b) return;
    const id = b.closest("[data-pl]").dataset.pl;
    const pl = getPlaylists().find((p) => p.id === id);
    if (!pl) return;
    if (b.dataset.plAct === "delete") {
      if (confirm(`Delete the playlist "${pl.name}"? The songs stay in the library.`)) deletePlaylist(id);
    } else {
      modalManager.close("profile-modal");
      setView("playlist", id);
      if (b.dataset.plAct === "play" && app.view.tracks.length) startContext(app.view.tracks, 0, pl.name);
    }
  });
  $("#reset-stats-btn").addEventListener("click", () => {
    store.set(KEY.stats, { tracksPlayed: 0, totalSeconds: 0 });
    renderProfile();
  });
  $("#playlist-select-list").addEventListener("click", (e) => {
    const b = e.target.closest("[data-add]");
    if (!b || !trackToAdd) return;
    const added = addToPlaylist(b.dataset.add, trackToAdd);
    toast(added ? `Added to the playlist` : "Already in that playlist", added ? "success" : "");
    modalManager.close("add-to-playlist-modal");
  });
  $("#play-next-btn").addEventListener("click", () => {
    modalManager.close("add-to-playlist-modal");
    if (trackToAdd) queueNext(trackToAdd);
  });
  $("#quick-playlist-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $("#quick-playlist-name");
    const pl = createPlaylist(input.value);
    if (!pl || !trackToAdd) return;
    input.value = "";
    addToPlaylist(pl.id, trackToAdd);
    toast(`Added to ${pl.name}`, "success");
    modalManager.close("add-to-playlist-modal");
  });

  // Browsers keep an AudioContext suspended until a gesture.
  document.addEventListener("pointerdown", () => resumeAudio(), { once: true });

  const onTheme = () => readAccent();
  document.addEventListener("themechange", onTheme);
  REDUCED.addEventListener("change", () => {
    if (REDUCED.matches) els.wrapVis.classList.remove("visible");
    else if (!audio.paused) setPlayingUi(true);
  });
}

function greet() {
  const h = new Date().getHours();
  els.greeting.textContent = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

function afterLibrary() {
  const shows = new Set(app.lib.map((t) => t.folder)).size;
  els.summary.textContent = app.lib.length
    ? `${app.lib.length.toLocaleString()} songs from ${shows.toLocaleString()} shows.${matchMedia("(pointer: coarse)").matches ? "" : " Press ? for keyboard shortcuts."}`
    : "";
  renderFolders();
  renderSidebarPlaylists();
  updateCounts();
  renderList();

  // Bring back the last track, paused at the place you stopped. Nothing is
  // downloaded until you press play.
  const last = store.get(KEY.last, null);
  const t = last && app.byId.get(last.id);
  if (t && !app.current) {
    app.current = t;
    app.pendingSeek = Math.max(0, Number(last.time) || 0);
    app.ctx = { tracks: app.lib.slice(), order: app.lib.map((_, i) => i), pos: t.idx, title: "All songs" };
    updateNowPlaying();
    setProgressUi(app.pendingSeek, NaN);
    markActive();
  }
}

function init() {
  hydrateIcons();
  Object.assign(els, {
    sidebar: $("#sidebar"),
    backdrop: $("#sidebar-backdrop"),
    main: $("#main"),
    greeting: $("#greeting"),
    summary: $("#library-summary"),
    search: $("#search-input"),
    sort: $("#sort-select"),
    sectionTitle: $("#section-title"),
    note: $("#results-note"),
    grid: $("#song-grid"),
    playAll: $("#play-all-btn"),
    shuffleAll: $("#shuffle-all-btn"),
    clearQueue: $("#clear-queue-btn"),
    folders: $("#folder-list"),
    folderFilter: $("#folder-filter"),
    sidePlaylists: $("#sidebar-playlists"),
    countAll: $("#count-all"),
    countFav: $("#count-favorites"),
    countQueue: $("#count-queue"),
    title: $("#current-track-title"),
    artist: $("#current-track-artist"),
    art: $(".now-playing-art"),
    fav: $("#favorite-btn"),
    shuffle: $("#shuffle-btn"),
    repeat: $("#repeat-btn"),
    playBtn: $("#play-pause-btn"),
    mute: $("#mute-btn"),
    cur: $("#current-time"),
    tot: $("#total-time"),
    progress: $("#progress-bar"),
    fill: $("#progress-fill"),
    volume: $("#volume-slider"),
    volFill: $("#volume-fill"),
    wrapVis: $("#visualizer-wrap"),
    canvas: $("#visualizer"),
    eqSliders: $("#eq-sliders"),
    eqPreset: $("#eq-preset"),
  });

  greet();
  buildEqUi();
  wireAudio();
  wireSliders();
  wireUi();
  wireKeys();
  initMediaSession();
  applyVolume();
  updateModesUi();
  updateFavUi();
  setProgressUi(0, NaN);
  loadLibrary();
}

// Same global names as the earlier page scripts, for anything that still calls them.
window.musicPlayer = {
  audio,
  state: app,
  play: togglePlay,
  next: () => advance(1),
  previous,
  toggleShuffle: () => setShuffle(!prefs.shuffle),
  toggleRepeat: cycleRepeat,
  toggleFavorite: () => toggleFavorite(app.current),
  setVolume,
};
window.togglePlayPause = () => togglePlay();
window.nextTrack = () => advance(1);
window.previousTrack = previous;
window.openModal = (id) => modalManager.open(id);
window.closeModal = (id) => modalManager.close(id);

init();
