/**
 * Sound and motion settings, behind the navbar's speaker button.
 *
 * Music: generated ambient music (ambience.js). Off by default. It only ever
 * starts from a click or key press: after you turn it on, the next page picks
 * it up again on your first click or key press there, never on load.
 * Pages with their own audio (the music player, audio studio, webcam tester)
 * keep it quiet, and it fades out while any audio or video on a page plays.
 *
 * Motion: Vivid (default), Calm or Off. A device set to reduce motion always
 * gets Off.
 */

const MOTION_KEY = "sbs.motion";
const MUSIC_KEY = "sbs.ambient";
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
const OWN_AUDIO = /\/pages\/(music|tools\/audio-studio|tools\/webcam-tester)(\.html)?$/;
const quietPage = () => OWN_AUDIO.test(location.pathname);

const read = (k, fallback) => {
  try {
    return localStorage.getItem(k) ?? fallback;
  } catch (_) {
    return fallback;
  }
};
const write = (k, v) => {
  try {
    localStorage.setItem(k, v);
  } catch (_) {
    /* preference just won't persist */
  }
};

function musicPrefs() {
  try {
    return { on: false, mood: "calm", volume: 0.5, ...JSON.parse(read(MUSIC_KEY, "{}")) };
  } catch (_) {
    return { on: false, mood: "calm", volume: 0.5 };
  }
}
const saveMusic = (p) => write(MUSIC_KEY, JSON.stringify(p));

export const motionChoice = () => {
  const v = read(MOTION_KEY, "vivid");
  return ["vivid", "calm", "off"].includes(v) ? v : "vivid";
};
export const motionLevel = () => (reduce.matches ? "off" : motionChoice());

// ---------------------------------------------------------------------------
// Motion
// ---------------------------------------------------------------------------
let fx = null;
async function applyMotion() {
  const level = motionLevel();
  document.documentElement.dataset.motion = level;
  if (level === "off") return fx?.stop();
  fx = fx || (await import("./motion-fx.js"));
  fx.start(level);
}

// ---------------------------------------------------------------------------
// Music
// ---------------------------------------------------------------------------
let amb = null;
const synth = async () => (amb = amb || (await import("./ambience.js")));

function paintButton(playing) {
  document.querySelectorAll("[data-fx-menu]").forEach((b) => {
    b.dataset.playing = String(!!playing);
    b.setAttribute("aria-label", playing ? "Sound and motion. Ambient music is playing" : "Sound and motion");
  });
  const sw = document.querySelector("[data-fx-music]");
  if (sw) sw.setAttribute("aria-checked", String(!!musicPrefs().on));
  const status = document.getElementById("sn-fx-status");
  if (status) {
    const p = musicPrefs();
    status.textContent = quietPage()
      ? "This page has its own audio, so ambient music waits here."
      : p.on && !playing
        ? "On. It starts with your next click or key press."
        : playing
          ? "Playing. Made live in your browser."
          : "Off. Made live in your browser, nothing to download.";
  }
}

async function playNow() {
  const p = musicPrefs();
  const m = await synth();
  m.setMood(p.mood);
  m.setVolume(p.volume);
  await m.start();
  paintButton(true);
}

/** After opting in, carry on from the first click or key press on a new page. */
function armResume() {
  if (quietPage() || !musicPrefs().on) return;
  const go = (e) => {
    if (e.type === "keydown" && (e.key === "Tab" || e.key === "Shift" || e.key === "Escape")) return;
    off();
    if (musicPrefs().on && !amb?.isPlaying()) playNow().catch(() => {});
  };
  const off = () => {
    removeEventListener("pointerdown", go, true);
    removeEventListener("keydown", go, true);
  };
  addEventListener("pointerdown", go, true);
  addEventListener("keydown", go, true);
}

/** Fade the ambience out while other audio or video on the page plays. */
function watchMedia() {
  const busy = () => [...document.querySelectorAll("audio, video")].some((m) => !m.paused && !m.muted && m.volume > 0);
  const check = () => amb?.duck(busy());
  ["play", "playing", "pause", "ended", "volumechange"].forEach((t) => document.addEventListener(t, check, true));
}

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------
const h = (tag, props = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  el.append(...kids);
  return el;
};

function radios(name, legend, options, current, onPick) {
  const fs = h("fieldset", { class: "sn-fx-set" }, h("legend", { text: legend }));
  const row = h("div", { class: "sn-fx-seg" });
  for (const [value, label] of options) {
    const id = `sn-fx-${name}-${value}`;
    const input = h("input", { type: "radio", name: `sn-fx-${name}`, id, value });
    input.checked = value === current;
    input.addEventListener("change", () => input.checked && onPick(value));
    row.append(input, h("label", { for: id, text: label }));
  }
  fs.append(row);
  return fs;
}

let mounted = false;
export function mountPanel(pop) {
  if (mounted) return;
  mounted = true;
  const p = musicPrefs();
  const sw = h(
    "button",
    { type: "button", class: "sn-switch", role: "switch", "aria-checked": String(!!p.on), "aria-labelledby": "sn-fx-music-l", "aria-describedby": "sn-fx-status", "data-fx-music": true, disabled: quietPage() },
    h("span", { class: "sn-switch-knob", "aria-hidden": "true" }),
  );
  sw.addEventListener("click", async () => {
    const now = musicPrefs();
    now.on = !now.on;
    saveMusic(now);
    if (now.on) {
      try {
        await playNow();
      } catch (e) {
        now.on = false;
        saveMusic(now);
        paintButton(false);
        const status = document.getElementById("sn-fx-status");
        if (status) status.textContent = e.message || "Sound could not start in this browser.";
        return;
      }
    } else {
      amb?.stop();
      paintButton(false);
    }
  });

  const vol = h("input", { type: "range", id: "sn-fx-vol", min: "0", max: "100", value: String(Math.round(p.volume * 100)) });
  vol.addEventListener("input", () => {
    const now = musicPrefs();
    now.volume = vol.value / 100;
    saveMusic(now);
    amb?.setVolume(now.volume);
  });

  const reducedNote = h("p", { class: "sn-fx-note", id: "sn-fx-reduced", text: "Your device asks for less motion, so effects stay off." });
  reducedNote.hidden = !reduce.matches;

  const motion = radios(
    "motion",
    "Motion",
    [
      ["vivid", "Vivid"],
      ["calm", "Calm"],
      ["off", "Off"],
    ],
    motionChoice(),
    (v) => {
      write(MOTION_KEY, v);
      applyMotion();
    },
  );
  motion.disabled = reduce.matches;

  pop.replaceChildren(
    h("p", { class: "sn-fx-h", text: "Sound and motion" }),
    h(
      "div",
      { class: "sn-fx-row" },
      h("span", { class: "sn-fx-l", id: "sn-fx-music-l", text: "Ambient music" }),
      sw,
    ),
    h("p", { class: "sn-fx-note", id: "sn-fx-status", "aria-live": "polite" }),
    radios(
      "mood",
      "Mood",
      [
        ["calm", "Calm"],
        ["bright", "Bright"],
        ["deep", "Deep"],
      ],
      p.mood,
      (v) => {
        const now = musicPrefs();
        now.mood = v;
        saveMusic(now);
        amb?.setMood(v);
      },
    ),
    h("label", { class: "sn-fx-vol", for: "sn-fx-vol" }, h("span", { text: "Volume" }), vol),
    motion,
    reducedNote,
  );
  reduce.addEventListener("change", () => {
    reducedNote.hidden = !reduce.matches;
    motion.disabled = reduce.matches;
  });
  paintButton(!!amb?.isPlaying());
}

// ---------------------------------------------------------------------------
// Boot (called by navbar.js when the browser is idle)
// ---------------------------------------------------------------------------
let booted = false;
export function boot() {
  if (booted) return;
  booted = true;
  applyMotion();
  reduce.addEventListener("change", applyMotion);
  // Another tab changed a setting.
  addEventListener("storage", (e) => {
    if (e.key === MOTION_KEY) applyMotion();
  });
  // Honour "Off" for page-to-page transitions too.
  addEventListener("pageswap", (e) => {
    if (motionLevel() === "off") e.viewTransition?.skipTransition();
  });
  armResume();
  watchMedia();
  document.addEventListener("ambience:state", (e) => paintButton(e.detail.playing));
  paintButton(false);
}
