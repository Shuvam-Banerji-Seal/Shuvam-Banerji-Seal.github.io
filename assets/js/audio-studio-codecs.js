/* ================================================================
   Audio Studio: encoders (WAV, AIFF, FLAC, MP3). No DOM access.
   Every encoder takes an AudioBuffer-like object:
     { numberOfChannels, sampleRate, length, getChannelData(ch) }
   and returns a Blob. FLAC and MP3 are async, report progress in the
   range 0..1 through opts.onProgress and stop when opts.shouldCancel()
   returns true (they then throw an Error named "AbortError").
   ================================================================ */

const clamp1 = (v) => (v > 1 ? 1 : v < -1 ? -1 : v);

function abort() {
  const e = new Error("Cancelled");
  e.name = "AbortError";
  return e;
}

// Let the browser paint and handle input between chunks of heavy work.
const tick = () => new Promise((r) => setTimeout(r, 0));

// ── WAV ───────────────────────────────────────────────────────────────
export function encodeWAV(buffer, bits = 16) {
  const numCh = buffer.numberOfChannels;
  const sr = buffer.sampleRate;
  const bytes = bits / 8;
  const blockAlign = numCh * bytes;
  const dataLen = buffer.length * blockAlign;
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
  v.setUint16(20, bits === 32 ? 3 : 1, true); // 3 = IEEE float
  v.setUint16(22, numCh, true);
  v.setUint32(24, sr, true);
  v.setUint32(28, sr * blockAlign, true);
  v.setUint16(32, blockAlign, true);
  v.setUint16(34, bits, true);
  ws(36, "data");
  v.setUint32(40, dataLen, true);

  const chs = [];
  for (let i = 0; i < numCh; i++) chs.push(buffer.getChannelData(i));
  let off = 44;
  for (let i = 0; i < buffer.length; i++) {
    for (let ch = 0; ch < numCh; ch++) {
      const s = clamp1(chs[ch][i]);
      if (bits === 16) {
        v.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      } else if (bits === 24) {
        const val = Math.round(s * 0x7fffff);
        v.setUint8(off, val & 0xff);
        v.setUint8(off + 1, (val >> 8) & 0xff);
        v.setUint8(off + 2, (val >> 16) & 0xff);
      } else {
        v.setFloat32(off, s, true);
      }
      off += bytes;
    }
  }
  return new Blob([ab], { type: "audio/wav" });
}

// ── AIFF (big-endian PCM, 16 or 24 bit) ───────────────────────────────
// 80-bit IEEE extended precision, the format AIFF uses for the sample rate.
function writeExtended(v, off, value) {
  const exp = Math.floor(Math.log2(value));
  // mantissa = value / 2^exp * 2^63, split into two 32-bit halves
  const mant = value / Math.pow(2, exp); // in [1, 2)
  const hi = Math.floor(mant * Math.pow(2, 31)); // top 32 bits incl. leading 1
  const lo = Math.floor((mant * Math.pow(2, 31) - hi) * Math.pow(2, 32));
  v.setUint16(off, 16383 + exp, false);
  v.setUint32(off + 2, hi >>> 0, false);
  v.setUint32(off + 6, lo >>> 0, false);
}

export function encodeAIFF(buffer, bits = 16) {
  const numCh = buffer.numberOfChannels;
  const sr = buffer.sampleRate;
  const bytes = bits / 8;
  const frames = buffer.length;
  const dataLen = frames * numCh * bytes;
  const pad = dataLen % 2;
  // FORM payload: "AIFF" + COMM (8+18) + SSND (8 + 8 + data)
  const formLen = 4 + 26 + 16 + dataLen + pad;
  const ab = new ArrayBuffer(8 + formLen);
  const v = new DataView(ab);
  const ws = (o, s) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  ws(0, "FORM");
  v.setUint32(4, formLen, false);
  ws(8, "AIFF");
  ws(12, "COMM");
  v.setUint32(16, 18, false);
  v.setUint16(20, numCh, false);
  v.setUint32(22, frames, false);
  v.setUint16(26, bits, false);
  writeExtended(v, 28, sr);
  ws(38, "SSND");
  v.setUint32(42, 8 + dataLen, false);
  v.setUint32(46, 0, false); // offset
  v.setUint32(50, 0, false); // block size

  const chs = [];
  for (let i = 0; i < numCh; i++) chs.push(buffer.getChannelData(i));
  let off = 54;
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < numCh; ch++) {
      const s = clamp1(chs[ch][i]);
      if (bits === 16) {
        v.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, false);
      } else {
        const val = Math.round(s * 0x7fffff);
        v.setUint8(off, (val >> 16) & 0xff);
        v.setUint8(off + 1, (val >> 8) & 0xff);
        v.setUint8(off + 2, val & 0xff);
      }
      off += bytes;
    }
  }
  return new Blob([ab], { type: "audio/aiff" });
}

// ── MD5 (FLAC stores the MD5 of the raw PCM so decoders can verify it) ──
class Md5 {
  constructor() {
    this.s = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
    this.buf = new Uint8Array(64);
    this.fill = 0;
    this.total = 0;
    if (!Md5.K) {
      Md5.K = new Uint32Array(64);
      for (let i = 0; i < 64; i++)
        Md5.K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0;
      Md5.R = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14,
        20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16,
        23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10,
        15, 21, 6, 10, 15, 21,
      ];
    }
    this.w = new Uint32Array(16);
  }

  _block(b, o) {
    const w = this.w;
    for (let i = 0; i < 16; i++) {
      const p = o + i * 4;
      w[i] = b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24);
    }
    let [a, bb, c, d] = this.s;
    const K = Md5.K;
    const R = Md5.R;
    for (let i = 0; i < 64; i++) {
      let f, g;
      if (i < 16) {
        f = (bb & c) | (~bb & d);
        g = i;
      } else if (i < 32) {
        f = (d & bb) | (~d & c);
        g = (5 * i + 1) & 15;
      } else if (i < 48) {
        f = bb ^ c ^ d;
        g = (3 * i + 5) & 15;
      } else {
        f = c ^ (bb | ~d);
        g = (7 * i) & 15;
      }
      const tmp = d;
      d = c;
      c = bb;
      const x = (a + f + K[i] + w[g]) | 0;
      bb = (bb + ((x << R[i]) | (x >>> (32 - R[i])))) | 0;
      a = tmp;
    }
    this.s[0] = (this.s[0] + a) | 0;
    this.s[1] = (this.s[1] + bb) | 0;
    this.s[2] = (this.s[2] + c) | 0;
    this.s[3] = (this.s[3] + d) | 0;
  }

  update(data) {
    this.total += data.length;
    let i = 0;
    if (this.fill) {
      const take = Math.min(64 - this.fill, data.length);
      this.buf.set(data.subarray(0, take), this.fill);
      this.fill += take;
      i = take;
      if (this.fill === 64) {
        this._block(this.buf, 0);
        this.fill = 0;
      }
    }
    for (; i + 64 <= data.length; i += 64) this._block(data, i);
    if (i < data.length) {
      this.buf.set(data.subarray(i), 0);
      this.fill = data.length - i;
    }
  }

  digest() {
    const bits = this.total * 8;
    const padLen = (this.fill < 56 ? 56 : 120) - this.fill;
    const tail = new Uint8Array(padLen + 8);
    tail[0] = 0x80;
    const dv = new DataView(tail.buffer);
    dv.setUint32(padLen, bits >>> 0, true);
    dv.setUint32(padLen + 4, Math.floor(bits / 4294967296), true);
    const keep = this.total;
    this.update(tail);
    this.total = keep;
    const out = new Uint8Array(16);
    const od = new DataView(out.buffer);
    for (let i = 0; i < 4; i++) od.setUint32(i * 4, this.s[i] >>> 0, true);
    return out;
  }
}

// ── FLAC ──────────────────────────────────────────────────────────────
// Fixed-predictor (order 0..4) subframes with partitioned Rice residuals,
// per-frame stereo decorrelation (L/R, L/S, R/S, M/S), verbatim fallback and
// a real STREAMINFO with MD5, so `flac -t` verifies the file.
const CRC8 = (() => {
  const t = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff;
    t[i] = c;
  }
  return t;
})();
const CRC16 = (() => {
  const t = new Uint16Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i << 8;
    for (let k = 0; k < 8; k++) c = c & 0x8000 ? ((c << 1) ^ 0x8005) & 0xffff : (c << 1) & 0xffff;
    t[i] = c;
  }
  return t;
})();

class BitWriter {
  constructor(cap = 1 << 15) {
    this.buf = new Uint8Array(cap);
    this.len = 0;
    this.acc = 0;
    this.bits = 0;
  }
  _grow() {
    const nb = new Uint8Array(this.buf.length * 2);
    nb.set(this.buf);
    this.buf = nb;
  }
  // value must be a non-negative integer < 2^n, n <= 32
  write(value, n) {
    if (n > 16) {
      const hi = Math.floor(value / 65536);
      this.write(hi, n - 16);
      this.write(value - hi * 65536, 16);
      return;
    }
    if (n === 0) return;
    this.acc = (this.acc << n) | value;
    this.bits += n;
    while (this.bits >= 8) {
      this.bits -= 8;
      if (this.len >= this.buf.length) this._grow();
      this.buf[this.len++] = (this.acc >>> this.bits) & 0xff;
    }
    this.acc &= (1 << this.bits) - 1;
  }
  // signed value in n bits (two's complement)
  writeSigned(value, n) {
    this.write(value < 0 ? value + Math.pow(2, n) : value, n);
  }
  // q zeros then a one
  unary(q) {
    while (q >= 15) {
      this.write(0, 15);
      q -= 15;
    }
    this.write(1, q + 1);
  }
  align() {
    if (this.bits) this.write(0, 8 - this.bits);
  }
  bytes() {
    return this.buf.subarray(0, this.len);
  }
}

function utf8Number(n) {
  if (n < 0x80) return [n];
  const out = [];
  let bytes;
  let first;
  if (n < 0x800) {
    bytes = 2;
    first = 0xc0;
  } else if (n < 0x10000) {
    bytes = 3;
    first = 0xe0;
  } else if (n < 0x200000) {
    bytes = 4;
    first = 0xf0;
  } else if (n < 0x4000000) {
    bytes = 5;
    first = 0xf8;
  } else {
    bytes = 6;
    first = 0xfc;
  }
  for (let i = bytes - 1; i > 0; i--) {
    out[i] = 0x80 | (n & 0x3f);
    n = Math.floor(n / 64);
  }
  out[0] = first | n;
  return out;
}

const RATE_CODES = {
  88200: 1,
  176400: 2,
  192000: 3,
  8000: 4,
  16000: 5,
  22050: 6,
  24000: 7,
  32000: 8,
  44100: 9,
  48000: 10,
  96000: 11,
};

const MAX_FIXED = 4;
const MAX_PART_ORDER = 8;

// residual of a fixed predictor of the given order (writes into res, returns count)
function fixedResidual(x, n, order, res) {
  switch (order) {
    case 0:
      for (let i = 0; i < n; i++) res[i] = x[i];
      return n;
    case 1:
      for (let i = 1; i < n; i++) res[i - 1] = x[i] - x[i - 1];
      return n - 1;
    case 2:
      for (let i = 2; i < n; i++) res[i - 2] = x[i] - 2 * x[i - 1] + x[i - 2];
      return n - 2;
    case 3:
      for (let i = 3; i < n; i++)
        res[i - 3] = x[i] - 3 * x[i - 1] + 3 * x[i - 2] - x[i - 3];
      return n - 3;
    default:
      for (let i = 4; i < n; i++)
        res[i - 4] =
          x[i] - 4 * x[i - 1] + 6 * x[i - 2] - 4 * x[i - 3] + x[i - 4];
      return n - 4;
  }
}

// cheap cost proxy used to compare channels (sum of |order-2 residual|)
function costProxy(x, n) {
  let sum = 0;
  for (let i = 2; i < n; i++) {
    const e = x[i] - 2 * x[i - 1] + x[i - 2];
    sum += e < 0 ? -e : e;
  }
  return sum;
}

// scratch arrays reused between frames
const scratch = {
  res: new Int32Array(4096 + 8),
  u: new Uint32Array(4096 + 8),
};

// Encode one subframe. Returns { bits, write(bw) } for the cheaper of
// verbatim and fixed-predictor coding.
function planSubframe(x, n, bps) {
  if (scratch.res.length < n) {
    scratch.res = new Int32Array(n);
    scratch.u = new Uint32Array(n);
  }
  const res = scratch.res;
  const u = scratch.u;

  // pick the order with the smallest sum of |residual|
  let bestOrder = 0;
  let bestSum = Infinity;
  const maxOrder = Math.min(MAX_FIXED, n - 1);
  for (let order = 0; order <= maxOrder; order++) {
    const cnt = fixedResidual(x, n, order, res);
    let sum = 0;
    for (let i = 0; i < cnt; i++) sum += res[i] < 0 ? -res[i] : res[i];
    if (sum < bestSum) {
      bestSum = sum;
      bestOrder = order;
    }
  }
  const order = bestOrder;
  const cnt = fixedResidual(x, n, order, res);
  for (let i = 0; i < cnt; i++) {
    const r = res[i];
    u[i] = r >= 0 ? r * 2 : -r * 2 - 1;
  }

  // choose the partition order and the Rice parameter per partition
  let best = null;
  for (let po = 0; po <= MAX_PART_ORDER; po++) {
    const parts = 1 << po;
    if (n % parts !== 0) break;
    const per = n / parts;
    if (per <= order) break;
    let total = 0;
    const ks = new Array(parts);
    let idx = 0;
    for (let p = 0; p < parts; p++) {
      const count = p === 0 ? per - order : per;
      let sum = 0;
      for (let i = 0; i < count; i++) sum += u[idx + i];
      idx += count;
      let k = 0;
      if (count > 0 && sum > count) k = Math.max(0, Math.floor(Math.log2(sum / count)));
      if (k > 30) k = 30;
      ks[p] = k;
      total += 5 + count * (k + 1) + Math.floor(sum / Math.pow(2, k));
    }
    if (!best || total < best.bits) best = { po, ks, bits: total };
  }

  // 8 header bits + warm-up + 2 method + 4 partition order + partitions
  const fixedBits = 8 + order * bps + 2 + 4 + (best ? best.bits : Infinity);
  const verbatimBits = 8 + n * bps;
  if (!best || verbatimBits <= fixedBits) {
    return {
      bits: verbatimBits,
      write(bw) {
        bw.write(0, 1);
        bw.write(1, 6); // verbatim
        bw.write(0, 1);
        for (let i = 0; i < n; i++) bw.writeSigned(x[i], bps);
      },
    };
  }
  // copy u so it survives later subframe planning
  const uCopy = u.slice(0, cnt);
  return {
    bits: fixedBits,
    write(bw) {
      bw.write(0, 1);
      bw.write(8 + order, 6); // fixed predictor
      bw.write(0, 1);
      for (let i = 0; i < order; i++) bw.writeSigned(x[i], bps);
      bw.write(1, 2); // Rice coding with 5-bit parameters
      bw.write(best.po, 4);
      const parts = 1 << best.po;
      const per = n / parts;
      let idx = 0;
      for (let p = 0; p < parts; p++) {
        const count = p === 0 ? per - order : per;
        const k = best.ks[p];
        bw.write(k, 5);
        const mask = Math.pow(2, k);
        for (let i = 0; i < count; i++) {
          const val = uCopy[idx + i];
          const q = Math.floor(val / mask);
          bw.unary(q);
          if (k) bw.write(val - q * mask, k);
        }
        idx += count;
      }
    },
  };
}

export async function encodeFLAC(buffer, opts = {}) {
  const bits = opts.bits === 24 ? 24 : 16;
  const onProgress = opts.onProgress || (() => {});
  const shouldCancel = opts.shouldCancel || (() => false);
  const BLOCK = 4096;
  const sr = buffer.sampleRate;
  const nch = Math.min(2, buffer.numberOfChannels);
  const total = buffer.length;
  const scale = bits === 24 ? 0x7fffff : 0x7fff;
  const chData = [];
  for (let c = 0; c < nch; c++) chData.push(buffer.getChannelData(c));

  const md5 = new Md5();
  const bytesPer = bits / 8;
  const chunks = [];
  let minFrame = Infinity;
  let maxFrame = 0;
  const L = new Int32Array(BLOCK);
  const R = new Int32Array(BLOCK);
  const M = new Int32Array(BLOCK);
  const S = new Int32Array(BLOCK);
  const raw = new Uint8Array(BLOCK * nch * bytesPer);

  let frameNo = 0;
  for (let start = 0; start < total; start += BLOCK, frameNo++) {
    const n = Math.min(BLOCK, total - start);

    // quantise this block and feed the PCM digest
    let o = 0;
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < nch; c++) {
        const f = clamp1(chData[c][start + i]);
        const q = Math.round(f * scale);
        (c === 0 ? L : R)[i] = q;
        raw[o++] = q & 0xff;
        raw[o++] = (q >> 8) & 0xff;
        if (bytesPer === 3) raw[o++] = (q >> 16) & 0xff;
      }
    }
    md5.update(raw.subarray(0, o));

    // channel assignment
    let assignment = 0;
    let subs;
    let sbps;
    if (nch === 1) {
      assignment = 0;
      subs = [L];
      sbps = [bits];
    } else {
      for (let i = 0; i < n; i++) {
        M[i] = (L[i] + R[i]) >> 1;
        S[i] = L[i] - R[i];
      }
      const cL = costProxy(L, n);
      const cR = costProxy(R, n);
      const cM = costProxy(M, n);
      const cS = costProxy(S, n);
      // codes: 1 = two independent channels, 8 = left/side, 9 = side/right,
      // 10 = mid/side
      const options = [
        [cL + cR, 1],
        [cL + cS, 8],
        [cR + cS, 9],
        [cM + cS, 10],
      ];
      options.sort((a, b) => a[0] - b[0]);
      assignment = options[0][1];
      switch (assignment) {
        case 1:
          subs = [L, R];
          sbps = [bits, bits];
          break;
        case 8:
          subs = [L, S];
          sbps = [bits, bits + 1];
          break;
        case 9:
          subs = [S, R];
          sbps = [bits + 1, bits];
          break;
        default:
          subs = [M, S];
          sbps = [bits, bits + 1];
      }
    }

    // frame header
    const hdr = [];
    hdr.push(0xff, 0xf8);
    const bsCode = n === 4096 ? 12 : n <= 256 ? 6 : 7;
    const rateCode = RATE_CODES[sr] || 0;
    const sizeCode = bits === 16 ? 4 : 6;
    const chCode = nch === 1 ? 0 : assignment;
    hdr.push((bsCode << 4) | rateCode);
    hdr.push((chCode << 4) | (sizeCode << 1));
    hdr.push(...utf8Number(frameNo));
    if (bsCode === 6) hdr.push(n - 1);
    else if (bsCode === 7) hdr.push((n - 1) >> 8, (n - 1) & 0xff);
    let crc8 = 0;
    for (const b of hdr) crc8 = CRC8[crc8 ^ b];
    hdr.push(crc8);

    const bw = new BitWriter(n * nch * bytesPer + 64);
    for (const b of hdr) bw.write(b, 8);
    subs.forEach((x, i) => planSubframe(x, n, sbps[i]).write(bw));
    bw.align();
    const body = bw.bytes();
    let crc16 = 0;
    for (let i = 0; i < body.length; i++)
      crc16 = ((crc16 << 8) & 0xffff) ^ CRC16[(crc16 >> 8) ^ body[i]];
    const frame = new Uint8Array(body.length + 2);
    frame.set(body, 0);
    frame[body.length] = crc16 >> 8;
    frame[body.length + 1] = crc16 & 0xff;
    chunks.push(frame);
    if (frame.length < minFrame) minFrame = frame.length;
    if (frame.length > maxFrame) maxFrame = frame.length;

    if (frameNo % 64 === 63) {
      onProgress(Math.min(1, (start + n) / total));
      await tick();
      if (shouldCancel()) throw abort();
    }
  }
  if (!chunks.length) {
    minFrame = 0;
    maxFrame = 0;
  }

  // STREAMINFO
  const si = new BitWriter(64);
  si.write(total === 0 ? 0 : Math.min(BLOCK, total), 16);
  si.write(total === 0 ? 0 : BLOCK, 16);
  si.write(minFrame, 24);
  si.write(maxFrame, 24);
  si.write(sr, 20);
  si.write(nch - 1, 3);
  si.write(bits - 1, 5);
  si.write(Math.floor(total / 4294967296), 4);
  si.write(total % 4294967296, 32);
  const digest = md5.digest();
  for (let i = 0; i < 16; i++) si.write(digest[i], 8);
  const head = new Uint8Array(4 + 4 + 34);
  head.set([0x66, 0x4c, 0x61, 0x43], 0); // "fLaC"
  head[4] = 0x80; // last metadata block, type 0 (STREAMINFO)
  head[5] = 0;
  head[6] = 0;
  head[7] = 34;
  head.set(si.bytes(), 8);
  onProgress(1);
  return new Blob([head, ...chunks], { type: "audio/flac" });
}

// ── MP3 via lamejs (loaded lazily by the caller) ──────────────────────
export async function encodeMP3(buffer, opts = {}) {
  const lib = opts.lib;
  if (!lib || !lib.Mp3Encoder) throw new Error("MP3 encoder failed to initialise");
  const onProgress = opts.onProgress || (() => {});
  const shouldCancel = opts.shouldCancel || (() => false);
  const kbps = opts.kbps || 192;
  const channels = Math.min(2, buffer.numberOfChannels);
  const enc = new lib.Mp3Encoder(channels, buffer.sampleRate, kbps);
  const toInt16 = (data) => {
    const out = new Int16Array(data.length);
    for (let i = 0; i < data.length; i++) {
      const v = clamp1(data[i]);
      out[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
    }
    return out;
  };
  const left = toInt16(buffer.getChannelData(0));
  const right = channels > 1 ? toInt16(buffer.getChannelData(1)) : null;
  const block = 1152;
  const chunks = [];
  for (let i = 0, n = 0; i < left.length; i += block, n++) {
    const l = left.subarray(i, i + block);
    const r = right ? right.subarray(i, i + block) : null;
    const out = channels > 1 ? enc.encodeBuffer(l, r) : enc.encodeBuffer(l);
    if (out.length > 0) chunks.push(new Int8Array(out));
    if (n % 400 === 399) {
      onProgress(i / left.length);
      await tick();
      if (shouldCancel()) throw abort();
    }
  }
  const end = enc.flush();
  if (end.length > 0) chunks.push(new Int8Array(end));
  onProgress(1);
  return new Blob(chunks, { type: "audio/mpeg" });
}
