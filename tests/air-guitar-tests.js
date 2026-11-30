// Unit tests for the air guitar's pure core (gestures, chords, smoothing,
// MIDI). Run: node tests/air-guitar-tests.js
import {
  OneEuro, buildMidi, chordNotes, classifyPose, midiToFreq, padCell,
  powerShape, rhythmOffsetMs, visualX, CHORD_SHAPES, PROGRESSIONS,
} from "../assets/js/air-guitar-core.js";

let pass = 0;
let fail = 0;
const t = (name, ok, info = "") => {
  if (ok) pass++;
  else {
    fail++;
    console.log("FAIL", name, info);
  }
};
const near = (a, b, e = 0.02) => Math.abs(a - b) <= e;

// Synthetic right hand facing the camera. fingers: which of 0..4 are out.
function hand(out = [], { pinch = false, at = { x: 0.5, y: 0.8 } } = {}) {
  const lm = Array.from({ length: 21 }, () => ({ x: at.x, y: at.y }));
  const P = (x, y) => ({ x: at.x + x, y: at.y + y });
  lm[0] = P(0, 0);
  lm[2] = P(-0.08, -0.06);
  lm[5] = P(-0.06, -0.18);
  lm[9] = P(0, -0.2);
  lm[13] = P(0.06, -0.18);
  lm[17] = P(0.12, -0.14);
  const bases = { 1: 5, 2: 9, 3: 13, 4: 17 };
  const tipIdx = { 0: 4, 1: 8, 2: 12, 3: 16, 4: 20 };
  for (let f = 0; f < 5; f++) {
    const isOut = out.includes(f);
    if (f === 0) lm[4] = isOut ? P(-0.2, -0.16) : P(-0.02, -0.1);
    else {
      const b = lm[bases[f]];
      lm[tipIdx[f]] = isOut
        ? { x: b.x, y: b.y - 0.22 }
        : { x: at.x + 0.01 * f, y: at.y - 0.12 };
    }
  }
  if (pinch) {
    lm[4] = { x: lm[8].x + 0.01, y: lm[8].y + 0.01 };
  }
  return lm;
}

// poses
t("open hand: five out", classifyPose(hand([0, 1, 2, 3, 4])).count === 5);
t("fist mutes", classifyPose(hand([])).fist === true);
t("fist with thumb out still mutes", classifyPose(hand([0])).fist === true);
t("open hand is not a fist", classifyPose(hand([0, 1, 2, 3, 4])).fist === false);
t("pointing hand is not a fist", classifyPose(hand([1])).fist === false);
t("pointing", classifyPose(hand([1])).pointing === true);
t("pointing with thumb out", classifyPose(hand([0, 1])).pointing === true);
t("horns", classifyPose(hand([1, 4])).horns === true);
t("horns with thumb", classifyPose(hand([0, 1, 4])).horns === true);
t("peace sign is not horns", classifyPose(hand([1, 2])).horns === false);
t("three fingers", classifyPose(hand([1, 2, 3])).count === 3);
t("pinch", classifyPose(hand([2, 3, 4], { pinch: true })).pinch === true);
t("no pinch when apart", classifyPose(hand([0, 1, 2, 3, 4])).pinch === false);
t("fist is not a pinch", classifyPose(hand([], { pinch: true })).pinch === false);

// chords
const G = chordNotes("G");
t("G low string is G2 (midi 43)", G[0] === 43);
t("G top string is G4 (midi 67)", G[5] === 67);
t("old G voicing preserved", near(midiToFreq(G[0]), 98.0, 0.1) && near(midiToFreq(G[1]), 123.47, 0.1));
t("Em all six strings sound", chordNotes("Em").every((n) => n !== null));
t("C mutes the low E string", chordNotes("C")[0] === null);
t("capo raises every sounding string by the capo", chordNotes("G", { capo: 2 }).every((n, i) => n === G[i] + 2));
t("capo keeps muted strings muted", chordNotes("C", { capo: 3 })[0] === null);
t("unknown chord", chordNotes("H") === null);
t("shapes have six strings", Object.values(CHORD_SHAPES).every((s) => s.length === 6));
// power chords
t("E5 on open E string", powerShape("E").join() === [0, 2, 2, null, null, null].join());
t("G5 on fret 3", powerShape("G")[0] === 3);
t("D5 moves to the A string", powerShape("D")[0] === null && powerShape("D")[1] === 5);
const e5 = chordNotes("Em", { rock: true });
t("power chord is root, fifth, octave", e5[1] - e5[0] === 7 && e5[2] - e5[0] === 12);
t("power chord mutes upper strings", e5.slice(3).every((n) => n === null));
t("progressions use known chords", Object.values(PROGRESSIONS).flat().every((c) => CHORD_SHAPES[c]));

// smoothing
{
  const f = new OneEuro();
  let v;
  const still = [];
  for (let i = 0; i < 60; i++) still.push(f.filter(0.5 + (i % 2 ? 0.004 : -0.004), i / 30));
  const spread = Math.max(...still.slice(30)) - Math.min(...still.slice(30));
  t("filter damps jitter at rest", spread < 0.004, String(spread));
  const g = new OneEuro();
  let lag = 0;
  for (let i = 0; i < 12; i++) {
    const truth = 0.1 + i * 0.06; // fast sweep, 1.8 units/s
    v = g.filter(truth, i / 30);
    lag = truth - v;
  }
  t("filter follows a fast sweep closely", lag < 0.05, String(lag));
}

// geometry
t("visual x mirrors", near(visualX(0.2, true), 0.8) && visualX(0.2, false) === 0.2);
t("pad cell", padCell(0.01, 8) === 0 && padCell(0.99, 8) === 7 && padCell(1.2, 8) === -1);
t("rhythm offset on the beat", near(rhythmOffsetMs(10.5, 10, 1), 0, 0.01));
t("rhythm offset late", near(rhythmOffsetMs(10.07, 10, 1), 70, 0.5));
t("rhythm offset early to next eighth", near(rhythmOffsetMs(10.46, 10, 1), -40, 0.5));

// MIDI
{
  const bytes = buildMidi(
    [
      { t: 0, note: 64, vel: 100, dur: 0.5 },
      { t: 1, note: 60, vel: 80, dur: 0.5 },
    ],
    120,
  );
  const hdr = String.fromCharCode(...bytes.slice(0, 4));
  t("MIDI header", hdr === "MThd");
  t("MIDI track chunk", String.fromCharCode(...bytes.slice(14, 18)) === "MTrk");
  const len = (bytes[18] << 24) | (bytes[19] << 16) | (bytes[20] << 8) | bytes[21];
  t("MIDI track length matches", bytes.length === 22 + len, `${bytes.length} vs ${22 + len}`);
  t("MIDI ends with end-of-track", bytes.slice(-3).join() === [0xff, 0x2f, 0x00].join());
  t("MIDI has two note-ons", [...bytes].filter((b, i) => b === 0x90 && bytes[i + 1] === 64).length === 1);
}

console.log(`air-guitar core: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
