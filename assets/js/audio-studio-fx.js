/* ================================================================
   Audio Studio: master effects chain.

   One builder serves the live AudioContext and the OfflineAudioContext
   used for export, so the exported mix is the mix you hear.

   Signal order: noise gate, EQ, compressor, reverb, delay, limiter.
   Each effect owns an input and an output GainNode. Bypassing an effect
   only rewires those two nodes; the effect's internal graph is built once.
   ================================================================ */

export const EQ_FREQS = [60, 170, 310, 600, 1000, 3000, 6000, 12000, 16000];
export const FX_ORDER = ["gate", "eq", "compressor", "reverb", "delay", "limiter"];

export const EQ_PRESETS = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0],
  "bass-boost": [8, 6, 4, 2, 0, 0, 0, 0, 0],
  "treble-boost": [0, 0, 0, 0, 0, 2, 4, 6, 8],
  vocal: [-2, -1, 0, 2, 4, 4, 2, 0, -1],
  podcast: [-2, 0, 2, 4, 4, 2, 0, -1, -2],
};

export function defaultFx() {
  return {
    eq: { enabled: false, gains: EQ_FREQS.map(() => 0) },
    compressor: {
      enabled: false,
      threshold: -24,
      ratio: 4,
      attack: 10, // ms
      release: 250, // ms
      makeup: 0, // dB
    },
    reverb: { enabled: false, size: 50, damping: 50, mix: 30 },
    delay: { enabled: false, time: 250, feedback: 30, mix: 25 },
    gate: {
      enabled: false,
      threshold: -40, // dB
      attack: 5, // ms
      release: 100, // ms
      hold: 50, // ms
    },
    limiter: { enabled: false, ceiling: -0.3, release: 100, gain: 0 },
  };
}

// Merge saved settings over the defaults, keeping only known, finite values.
export function sanitizeFx(saved) {
  const out = defaultFx();
  if (!saved || typeof saved !== "object") return out;
  for (const name of Object.keys(out)) {
    const src = saved[name];
    if (!src || typeof src !== "object") continue;
    for (const key of Object.keys(out[name])) {
      if (key === "enabled") out[name].enabled = src.enabled === true;
      else if (key === "gains") {
        if (Array.isArray(src.gains) && src.gains.length === EQ_FREQS.length)
          out.eq.gains = src.gains.map((g) =>
            Number.isFinite(g) ? Math.max(-12, Math.min(12, g)) : 0,
          );
      } else if (Number.isFinite(src[key])) out[name][key] = src[key];
    }
  }
  return out;
}

const dbToLin = (db) => Math.pow(10, db / 20);

function isOffline(ctx) {
  return typeof OfflineAudioContext !== "undefined" && ctx instanceof OfflineAudioContext;
}

function gainNode(ctx, v = 1) {
  const g = ctx.createGain();
  g.gain.value = v;
  return g;
}

// Smooth parameter changes on the live context so sliders do not click.
function setParam(ctx, param, v) {
  if (isOffline(ctx)) param.value = v;
  else param.setTargetAtTime(v, ctx.currentTime, 0.012);
}

// Deterministic noise so the exported reverb tail matches the live one.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Stereo impulse response: exponentially decaying noise whose high
// frequencies die faster as damping rises.
export function makeImpulse(ctx, size, damping) {
  const seconds = (size / 100) * 4 + 0.5;
  const sr = ctx.sampleRate;
  const len = Math.max(1, Math.floor(sr * seconds));
  const buf = ctx.createBuffer(2, len, sr);
  const d = damping / 100;
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    const rand = rng(1337 + ch * 7919);
    let lp = 0;
    const predelay = Math.floor(sr * 0.004);
    for (let i = predelay; i < len; i++) {
      const t = (i - predelay) / (len - predelay);
      const env = Math.exp(-6.9 * t); // about -60 dB at the end
      const coef = 1 - d * 0.92 * Math.min(1, t * 1.5);
      lp += ((rand() * 2 - 1) - lp) * coef;
      data[i] = lp * env;
    }
  }
  return buf;
}

// Gate as an AudioWorklet (loaded from a Blob URL, so there is no extra file).
const GATE_WORKLET = `
class SbsGate extends AudioWorkletProcessor {
  constructor() {
    super();
    this.p = { threshold: -40, attack: 5, release: 100, hold: 50 };
    this.gain = 1;
    this.holdLeft = 0;
    this.open = true;
    this.port.onmessage = (e) => Object.assign(this.p, e.data);
  }
  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input.length) return true;
    const n = input[0].length;
    const thr = Math.pow(10, this.p.threshold / 20);
    const aC = this.p.attack <= 0 ? 1 : 1 - Math.exp(-1 / ((this.p.attack / 1000) * sampleRate));
    const rC = this.p.release <= 0 ? 1 : 1 - Math.exp(-1 / ((this.p.release / 1000) * sampleRate));
    const hold = (this.p.hold / 1000) * sampleRate;
    for (let i = 0; i < n; i++) {
      let peak = 0;
      for (let c = 0; c < input.length; c++) {
        const v = Math.abs(input[c][i]);
        if (v > peak) peak = v;
      }
      if (peak >= thr) { this.holdLeft = hold; this.open = true; }
      else if (this.holdLeft > 0) this.holdLeft--;
      else this.open = false;
      const target = this.open ? 1 : 0;
      this.gain += (target - this.gain) * (target > this.gain ? aC : rC);
      for (let c = 0; c < output.length; c++)
        output[c][i] = input[Math.min(c, input.length - 1)][i] * this.gain;
    }
    return true;
  }
}
registerProcessor("sbs-gate", SbsGate);
`;

let gateUrl = null;
async function loadGateWorklet(ctx) {
  if (!ctx.audioWorklet || typeof AudioWorkletNode === "undefined") return false;
  try {
    if (!gateUrl)
      gateUrl = URL.createObjectURL(
        new Blob([GATE_WORKLET], { type: "application/javascript" }),
      );
    await ctx.audioWorklet.addModule(gateUrl);
    return true;
  } catch (e) {
    console.warn("Gate worklet unavailable:", e);
    return false;
  }
}

// ── effect modules ────────────────────────────────────────────────────
function makeEq(ctx) {
  const input = gainNode(ctx);
  const output = gainNode(ctx);
  const bands = EQ_FREQS.map((f) => {
    const b = ctx.createBiquadFilter();
    b.type = "peaking";
    b.frequency.value = f;
    b.Q.value = 1.5;
    b.gain.value = 0;
    return b;
  });
  let prev = input;
  bands.forEach((b) => {
    prev.connect(b);
    prev = b;
  });
  prev.connect(output);
  return {
    input,
    output,
    bands,
    apply(s) {
      bands.forEach((b, i) => setParam(ctx, b.gain, s.gains[i] ?? 0));
    },
  };
}

function makeCompressor(ctx) {
  const input = gainNode(ctx);
  const output = gainNode(ctx);
  const comp = ctx.createDynamicsCompressor();
  const makeup = gainNode(ctx);
  input.connect(comp);
  comp.connect(makeup);
  makeup.connect(output);
  return {
    input,
    output,
    reduction: () => comp.reduction, // dB, zero or negative
    apply(s) {
      setParam(ctx, comp.threshold, s.threshold);
      setParam(ctx, comp.ratio, s.ratio);
      setParam(ctx, comp.attack, s.attack / 1000);
      setParam(ctx, comp.release, s.release / 1000);
      setParam(ctx, makeup.gain, dbToLin(s.makeup));
    },
  };
}

function makeReverb(ctx) {
  const input = gainNode(ctx);
  const output = gainNode(ctx);
  const conv = ctx.createConvolver();
  const wet = gainNode(ctx, 0.3);
  const dry = gainNode(ctx, 0.7);
  input.connect(dry);
  dry.connect(output);
  input.connect(conv);
  conv.connect(wet);
  wet.connect(output);
  let key = "";
  return {
    input,
    output,
    apply(s) {
      const k = `${s.size}|${s.damping}`;
      if (k !== key) {
        key = k;
        conv.buffer = makeImpulse(ctx, s.size, s.damping);
      }
      setParam(ctx, wet.gain, s.mix / 100);
      setParam(ctx, dry.gain, 1 - s.mix / 100);
    },
  };
}

function makeDelay(ctx) {
  const input = gainNode(ctx);
  const output = gainNode(ctx);
  const delay = ctx.createDelay(5);
  const fb = gainNode(ctx, 0.3);
  const mix = gainNode(ctx, 0.25);
  const dry = gainNode(ctx);
  input.connect(dry);
  dry.connect(output);
  input.connect(delay);
  delay.connect(fb);
  fb.connect(delay);
  delay.connect(mix);
  mix.connect(output);
  return {
    input,
    output,
    apply(s) {
      setParam(ctx, delay.delayTime, s.time / 1000);
      setParam(ctx, fb.gain, Math.min(0.9, s.feedback / 100));
      setParam(ctx, mix.gain, s.mix / 100);
    },
  };
}

function makeLimiter(ctx) {
  const input = gainNode(ctx);
  const output = gainNode(ctx);
  const pre = gainNode(ctx);
  const comp = ctx.createDynamicsCompressor();
  comp.knee.value = 0;
  comp.ratio.value = 20;
  comp.attack.value = 0.001;
  // hard clip at the ceiling so no sample can exceed it
  const clip = ctx.createWaveShaper();
  clip.oversample = "none"; // exact sample-peak ceiling (oversampling would overshoot it)
  input.connect(pre);
  pre.connect(comp);
  comp.connect(clip);
  clip.connect(output);
  let ceilKey = null;
  return {
    input,
    output,
    apply(s) {
      setParam(ctx, pre.gain, dbToLin(s.gain));
      setParam(ctx, comp.threshold, s.ceiling);
      setParam(ctx, comp.release, s.release / 1000);
      if (ceilKey !== s.ceiling) {
        ceilKey = s.ceiling;
        const c = dbToLin(s.ceiling);
        const curve = new Float32Array(4097);
        for (let i = 0; i < curve.length; i++) {
          const x = (i / 2048) - 1;
          curve[i] = Math.max(-c, Math.min(c, x));
        }
        clip.curve = curve;
      }
    },
  };
}

function makeGate(ctx, hasWorklet) {
  const input = gainNode(ctx);
  const output = gainNode(ctx);
  if (hasWorklet) {
    const node = new AudioWorkletNode(ctx, "sbs-gate", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: "explicit",
    });
    input.connect(node);
    node.connect(output);
    return {
      input,
      output,
      worklet: true,
      apply(s) {
        node.port.postMessage({
          threshold: s.threshold,
          attack: s.attack,
          release: s.release,
          hold: s.hold,
        });
      },
    };
  }
  // Fallback for contexts without AudioWorklet: an analyser drives a gain.
  const an = ctx.createAnalyser();
  an.fftSize = 512;
  const g = gainNode(ctx);
  input.connect(an);
  input.connect(g);
  g.connect(output);
  const data = new Float32Array(an.fftSize);
  let s = { threshold: -40, hold: 50, release: 100 };
  let heldUntil = 0;
  return {
    input,
    output,
    worklet: false,
    apply(next) {
      s = next;
    },
    tick() {
      an.getFloatTimeDomainData(data);
      let peak = 0;
      for (let i = 0; i < data.length; i++) {
        const v = Math.abs(data[i]);
        if (v > peak) peak = v;
      }
      const now = ctx.currentTime;
      if (peak >= dbToLin(s.threshold)) heldUntil = now + s.hold / 1000;
      const open = now < heldUntil;
      g.gain.setTargetAtTime(open ? 1 : 0, now, open ? 0.004 : Math.max(0.005, s.release / 3000));
    },
  };
}

// Magnitude response (dB) of the nine peaking bands (Q 1.5), computed from
// the RBJ biquad formulas so the curve follows the sliders immediately.
export function eqResponseDb(gains, freqs, sr) {
  const out = new Float32Array(freqs.length);
  EQ_FREQS.forEach((f0, i) => {
    const g = gains[i] || 0;
    if (g === 0) return;
    const A = Math.pow(10, g / 40);
    const w0 = (2 * Math.PI * f0) / sr;
    const alpha = Math.sin(w0) / (2 * 1.5);
    const cw = Math.cos(w0);
    const b = [1 + alpha * A, -2 * cw, 1 - alpha * A];
    const a = [1 + alpha / A, -2 * cw, 1 - alpha / A];
    for (let k = 0; k < freqs.length; k++) {
      const w = (2 * Math.PI * freqs[k]) / sr;
      const c1 = Math.cos(w);
      const s1 = Math.sin(w);
      const c2 = Math.cos(2 * w);
      const s2 = Math.sin(2 * w);
      const nr = b[0] + b[1] * c1 + b[2] * c2;
      const ni = -(b[1] * s1 + b[2] * s2);
      const dr = a[0] + a[1] * c1 + a[2] * c2;
      const di = -(a[1] * s1 + a[2] * s2);
      out[k] += 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
    }
  });
  return out;
}

// Seconds of reverb and delay tail to add after the last sample of a mix.
export function tailSeconds(s) {
  let tail = 0;
  if (s.reverb.enabled) tail = Math.max(tail, (s.reverb.size / 100) * 4 + 0.5);
  if (s.delay.enabled) {
    const fb = Math.min(0.9, s.delay.feedback / 100);
    const repeats = fb < 0.05 ? 1 : Math.ceil(Math.log(0.001) / Math.log(fb));
    tail = Math.max(tail, Math.min(8, (s.delay.time / 1000) * repeats));
  }
  return Math.min(8, tail);
}

export class FxChain {
  // ctx: AudioContext or OfflineAudioContext; settings: see defaultFx()
  static async create(ctx, settings) {
    const hasWorklet = await loadGateWorklet(ctx);
    return new FxChain(ctx, settings, hasWorklet);
  }

  constructor(ctx, settings, hasWorklet) {
    this.ctx = ctx;
    this.settings = settings;
    this.input = gainNode(ctx);
    this.output = gainNode(ctx);
    this.gateIsWorklet = hasWorklet;
    this.mods = {
      gate: makeGate(ctx, hasWorklet),
      eq: makeEq(ctx),
      compressor: makeCompressor(ctx),
      reverb: makeReverb(ctx),
      delay: makeDelay(ctx),
      limiter: makeLimiter(ctx),
    };
    this.applyAll();
    this.rewire();
  }

  applyAll() {
    for (const name of FX_ORDER) this.mods[name].apply(this.settings[name]);
  }

  // Reconnect input -> enabled effects -> output. Safe to call while audio
  // plays: only the glue connections between effects change.
  rewire() {
    this.input.disconnect();
    for (const name of FX_ORDER) this.mods[name].output.disconnect();
    let prev = this.input;
    for (const name of FX_ORDER) {
      if (!this.settings[name].enabled) continue;
      prev.connect(this.mods[name].input);
      prev = this.mods[name].output;
    }
    prev.connect(this.output);
  }

  setEnabled(name, on) {
    this.settings[name].enabled = !!on;
    this.rewire();
  }

  set(name, key, value) {
    this.settings[name][key] = value;
    this.mods[name].apply(this.settings[name]);
  }

  setEqGain(index, db) {
    this.settings.eq.gains[index] = db;
    this.mods.eq.apply(this.settings.eq);
  }

  // Gate fallback (no AudioWorklet): call from the animation frame loop.
  tick() {
    if (this.settings.gate.enabled && this.mods.gate.tick) this.mods.gate.tick();
  }

  // Combined EQ magnitude response in dB at the given frequencies.
  eqResponse(freqs) {
    return eqResponseDb(this.settings.eq.gains, freqs, this.ctx.sampleRate);
  }

  // Extra seconds an exported mix needs so reverb and delay tails ring out.
  tailSeconds() {
    return tailSeconds(this.settings);
  }

  dispose() {
    try {
      this.input.disconnect();
      this.output.disconnect();
      for (const name of FX_ORDER) this.mods[name].output.disconnect();
    } catch (e) {
      /* already disconnected */
    }
  }
}
