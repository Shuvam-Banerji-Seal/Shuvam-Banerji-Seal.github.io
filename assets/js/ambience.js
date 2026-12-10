/**
 * Ambient music, generated live with the Web Audio API. No audio files.
 *
 * A slow pad walks through a chord cycle, a soft bass holds the root, and
 * sparse bell notes fall from a pentatonic set into a long synthetic reverb.
 * Nothing here starts on its own: start() must be called from a user gesture.
 *
 * Each bell note dispatches "ambience:note" on document with { freq, at, mood }
 * so the visual effects can answer the music.
 */

const MOODS = {
  // root (Hz), chord cycle as semitone stacks over the root, bell scale (semitones), tempo factor
  calm: {
    root: 146.83, // D3
    chords: [
      [0, 7, 14, 16],
      [-2, 5, 12, 17],
      [3, 10, 14, 19],
      [-4, 3, 10, 15],
    ],
    bells: [0, 2, 4, 7, 9, 12, 14, 16, 19, 21],
    pace: 1,
    cutoff: 1400,
    wave: "triangle",
  },
  bright: {
    root: 196.0, // G3
    chords: [
      [0, 4, 7, 14],
      [5, 9, 12, 16],
      [-3, 4, 9, 12],
      [2, 7, 11, 14],
    ],
    bells: [0, 2, 4, 7, 9, 12, 14, 16, 19, 24],
    pace: 0.75,
    cutoff: 2400,
    wave: "triangle",
  },
  deep: {
    root: 110.0, // A2
    chords: [
      [0, 7, 12, 15],
      [-4, 3, 8, 15],
      [-2, 5, 10, 14],
      [-5, 2, 7, 14],
    ],
    bells: [0, 3, 5, 7, 10, 12, 15, 17, 19],
    pace: 1.35,
    cutoff: 900,
    wave: "sine",
  },
};

const semi = (f, n) => f * Math.pow(2, n / 12);
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

let ctx = null;
let master = null;
let bus = null; // dry and wet mix point
let wet = null;
let analyser = null;
let timer = 0;
let nextChord = 0;
let nextBell = 0;
let chordIndex = 0;
let lastBell = 0;
let playing = false;
let mood = "calm";
let volume = 0.5;
let ducked = false;
const voices = new Set();

/** A long, dark reverb tail made from decaying noise. */
function impulse(ac, seconds = 5.5, decay = 2.6) {
  const len = Math.floor(ac.sampleRate * seconds);
  const buf = ac.createBuffer(2, len, ac.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let low = 0;
    for (let i = 0; i < len; i++) {
      low = low * 0.6 + (Math.random() * 2 - 1) * 0.4; // a gentle low-pass keeps it soft
      d[i] = low * Math.pow(1 - i / len, decay);
    }
  }
  return buf;
}

function build() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) throw new Error("This browser cannot play generated audio.");
  ctx = new AC({ latencyHint: "playback" });
  master = ctx.createGain();
  master.gain.value = 0;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -20;
  comp.ratio.value = 3;
  analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0.85;
  bus = ctx.createGain();
  const verb = ctx.createConvolver();
  verb.buffer = impulse(ctx);
  wet = ctx.createGain();
  wet.gain.value = 0.55;
  const delay = ctx.createDelay(2);
  delay.delayTime.value = 0.42;
  const fb = ctx.createGain();
  fb.gain.value = 0.32;
  const dTone = ctx.createBiquadFilter();
  dTone.type = "lowpass";
  dTone.frequency.value = 2200;
  bus.connect(master);
  bus.connect(verb).connect(wet).connect(master);
  bus.connect(delay);
  delay.connect(dTone).connect(fb).connect(delay);
  dTone.connect(wet);
  master.connect(comp).connect(analyser).connect(ctx.destination);
}

const level = () => (ducked ? 0 : 0.22 * volume);

/** Slow pad chord: detuned oscillators through a breathing low-pass. */
function padChord(at, m, notes, dur) {
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.Q.value = 0.7;
  filter.frequency.setValueAtTime(m.cutoff * 0.5, at);
  filter.frequency.linearRampToValueAtTime(m.cutoff, at + dur * 0.5);
  filter.frequency.linearRampToValueAtTime(m.cutoff * 0.6, at + dur + 3);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(0.11, at + 3);
  g.gain.setValueAtTime(0.11, at + dur);
  g.gain.linearRampToValueAtTime(0, at + dur + 4);
  filter.connect(g).connect(bus);
  const oscs = [];
  for (const n of notes) {
    for (const det of [-6, 5]) {
      const o = ctx.createOscillator();
      o.type = m.wave;
      o.frequency.value = semi(m.root, n);
      o.detune.value = det + rand(-2, 2);
      const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      if (pan) {
        pan.pan.value = det < 0 ? -0.35 : 0.35;
        o.connect(pan).connect(filter);
      } else o.connect(filter);
      o.start(at);
      o.stop(at + dur + 4.2);
      oscs.push(o);
    }
  }
  // soft bass on the chord's root
  const b = ctx.createOscillator();
  b.type = "sine";
  b.frequency.value = semi(m.root, notes[0] - 12);
  const bg = ctx.createGain();
  bg.gain.setValueAtTime(0, at);
  bg.gain.linearRampToValueAtTime(0.16, at + 2.5);
  bg.gain.setValueAtTime(0.16, at + dur);
  bg.gain.linearRampToValueAtTime(0, at + dur + 3);
  b.connect(bg).connect(master);
  b.start(at);
  b.stop(at + dur + 3.2);
  oscs.push(b);
  const voice = { oscs };
  voices.add(voice);
  oscs[oscs.length - 1].onended = () => voices.delete(voice);
}

/** A bell: sine plus a quiet inharmonic partial, fast attack, long fade. */
function bell(at, freq) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(0.07, at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 3.2);
  const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  if (pan) {
    pan.pan.value = rand(-0.6, 0.6);
    g.connect(pan).connect(bus);
  } else g.connect(bus);
  for (const [mult, amp] of [
    [1, 1],
    [2.76, 0.18],
    [5.4, 0.05],
  ]) {
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.value = freq * mult;
    const og = ctx.createGain();
    og.gain.value = amp;
    o.connect(og).connect(g);
    o.start(at);
    o.stop(at + 3.3);
  }
  const delayMs = Math.max(0, (at - ctx.currentTime) * 1000);
  setTimeout(() => {
    if (playing) document.dispatchEvent(new CustomEvent("ambience:note", { detail: { freq, mood } }));
  }, delayMs);
}

function schedule() {
  if (!ctx) return;
  const m = MOODS[mood];
  const now = ctx.currentTime;
  const ahead = now + 0.6;
  const chordLen = 9 * m.pace;
  while (nextChord < ahead) {
    padChord(nextChord, m, m.chords[chordIndex % m.chords.length], chordLen);
    chordIndex++;
    nextChord += chordLen;
  }
  while (nextBell < ahead) {
    // a small walk through the scale, so the bells sound like a melody, not noise
    const steps = m.bells;
    let i = steps.indexOf(lastBell);
    i = i < 0 ? Math.floor(steps.length / 2) : Math.min(steps.length - 1, Math.max(0, i + pick([-2, -1, -1, 1, 1, 2, 0])));
    lastBell = steps[i];
    bell(nextBell, semi(m.root * 2, lastBell));
    nextBell += m.pace * pick([0.9, 1.8, 1.8, 2.7, 3.6, 5.4]);
  }
}

function fadeTo(value, seconds) {
  if (!master) return;
  const t = ctx.currentTime;
  master.gain.cancelScheduledValues(t);
  master.gain.setValueAtTime(master.gain.value, t);
  master.gain.linearRampToValueAtTime(value, t + seconds);
}

/** Start or resume. Call only from a user gesture. */
export async function start() {
  if (!ctx) build();
  if (ctx.state !== "running") await ctx.resume();
  if (playing) return;
  playing = true;
  const t = ctx.currentTime + 0.05;
  nextChord = Math.max(nextChord, t);
  nextBell = Math.max(nextBell, t + 1.5);
  schedule();
  clearInterval(timer);
  timer = setInterval(schedule, 200);
  fadeTo(level(), 2.5);
  document.dispatchEvent(new CustomEvent("ambience:state", { detail: { playing: true } }));
}

/** Fade out and stop scheduling. The context is suspended to save power. */
export function stop() {
  if (!ctx || !playing) return;
  playing = false;
  clearInterval(timer);
  fadeTo(0, 1.2);
  const c = ctx;
  setTimeout(() => {
    if (!playing && c.state === "running") c.suspend();
  }, 1400);
  document.dispatchEvent(new CustomEvent("ambience:state", { detail: { playing: false } }));
}

export const isPlaying = () => playing;

export function setVolume(v) {
  volume = Math.min(1, Math.max(0, v));
  if (playing) fadeTo(level(), 0.3);
}

export function setMood(name) {
  if (!MOODS[name] || name === mood) return;
  mood = name;
  lastBell = 0;
  if (playing && ctx) {
    // let the current chord fade, then move into the new key
    nextChord = ctx.currentTime + 1.5;
  }
}

/** Fade out while other audio or video on the page plays, then come back. */
export function duck(on) {
  ducked = !!on;
  if (playing) fadeTo(level(), on ? 0.6 : 2);
}

/** Overall loudness right now, 0..1, for visuals. */
export function energy() {
  if (!analyser || !playing) return 0;
  const d = new Uint8Array(analyser.frequencyBinCount);
  analyser.getByteFrequencyData(d);
  let sum = 0;
  for (let i = 0; i < d.length; i++) sum += d[i];
  return sum / (d.length * 255);
}

// Save power when the tab is hidden; carry on when it comes back.
document.addEventListener("visibilitychange", () => {
  if (!ctx || !playing) return;
  if (document.hidden) {
    clearInterval(timer);
    ctx.suspend();
  } else {
    ctx.resume().then(() => {
      nextChord = Math.max(nextChord, ctx.currentTime + 0.05);
      nextBell = Math.max(nextBell, ctx.currentTime + 0.5);
      clearInterval(timer);
      timer = setInterval(schedule, 200);
    });
  }
});
