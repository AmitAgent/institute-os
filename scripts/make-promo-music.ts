import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Makes assets/music/promo.m4a, the music under promo Shorts (ADR-0101). Every sound is calculated here, so nobody
 * else holds rights in it and no licence or credit is needed. Needs ffmpeg for the last step (WAV to AAC).
 *
 *   npx tsx scripts/make-promo-music.ts
 */
const RATE = 44_100;
const BEAT = 60 / 100;
const BARS = 14;
const total = Math.round(BARS * 4 * BEAT * RATE);
const left = new Float64Array(total);
const right = new Float64Array(total);
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

function add(
  start: number,
  seconds: number,
  pan: number,
  sound: (t: number) => number,
) {
  const from = Math.round(start * RATE);
  const n = Math.min(Math.round(seconds * RATE), total - from);
  for (let i = 0; i < n; i += 1) {
    const v = sound(i / RATE);
    left[from + i]! += v * (1 - pan);
    right[from + i]! += v * (1 + pan);
  }
}
const sine = (f: number, t: number) => Math.sin(2 * Math.PI * f * t);

/** A soft plucked note: a few overtones that die away, the higher ones sooner. */
const pluck = (start: number, midi: number, level: number, pan: number) =>
  add(start, 1.4, pan, (t) => {
    const f = hz(midi);
    let v = 0;
    for (let k = 1; k <= 5; k += 1)
      v += (sine(f * k, t) * Math.exp(-t * (2.6 + 1.7 * k))) / k ** 1.4;
    return v * level * Math.min(1, t / 0.004);
  });
/** A held chord note, two slightly different pitches so it moves a little. */
const pad = (start: number, seconds: number, midi: number, pan: number) =>
  add(start, seconds, pan, (t) => {
    const f = hz(midi);
    const shape = Math.min(1, t / 0.35, (seconds - t) / 0.35);
    return (
      (sine(f * 0.998, t) + sine(f * 1.002, t) + 0.3 * sine(f * 2, t)) *
      0.03 *
      Math.max(0, shape)
    );
  });
const kick = (start: number) =>
  add(
    start,
    0.35,
    0,
    (t) =>
      Math.sin(2 * Math.PI * (48 * t + 5 * (1 - Math.exp(-t * 28)))) *
      Math.exp(-t * 13) *
      0.42,
  );
// The same "random" numbers every time, so the file can be made again exactly.
let seed = 7;
const noise = () => {
  seed = (seed * 16_807) % 2_147_483_647;
  return (seed / 2_147_483_647) * 2 - 1;
};
const shaker = (start: number, level: number) => {
  let before = 0;
  add(start, 0.09, 0.25, (t) => {
    const n = noise();
    const high = n - before;
    before = n;
    return high * level * Math.exp(-t * 55);
  });
};

// C, G, A minor, F: a common, cheerful sequence.
const CHORDS = [
  [48, 60, 64, 67],
  [43, 59, 62, 67],
  [45, 60, 64, 69],
  [41, 60, 65, 69],
];
const PATTERN = [1, 2, 3, 2, 1, 3, 2, 3];
for (let bar = 0; bar < BARS; bar += 1) {
  const at = bar * 4 * BEAT;
  const chord = CHORDS[bar % 4]!;
  for (const [i, note] of chord.entries())
    pad(at, 4 * BEAT + 0.3, note, (i - 1.5) / 5);
  PATTERN.forEach((n, i) =>
    pluck(
      at + (i * BEAT) / 2,
      chord[n]! + 12,
      i % 4 ? 0.13 : 0.18,
      i % 2 ? 0.3 : -0.3,
    ),
  );
  pluck(at, chord[0]!, 0.3, 0);
  pluck(at + 2.5 * BEAT, chord[0]!, 0.22, 0);
  if (bar >= 2)
    for (let beat = 0; beat < 4; beat += 1) {
      if (beat % 2 === 0) kick(at + beat * BEAT);
      shaker(at + beat * BEAT, 0.05);
      shaker(at + (beat + 0.5) * BEAT, 0.09);
    }
}

let peak = 0;
for (let i = 0; i < total; i += 1)
  peak = Math.max(peak, Math.abs(left[i]!), Math.abs(right[i]!));
const wav = Buffer.alloc(44 + total * 4);
wav.write("RIFF", 0);
wav.writeUInt32LE(36 + total * 4, 4);
wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(2, 22);
wav.writeUInt32LE(RATE, 24);
wav.writeUInt32LE(RATE * 4, 28);
wav.writeUInt16LE(4, 32);
wav.writeUInt16LE(16, 34);
wav.write("data", 36);
wav.writeUInt32LE(total * 4, 40);
for (let i = 0; i < total; i += 1) {
  wav.writeInt16LE(Math.round((left[i]! / peak) * 0.6 * 32_767), 44 + i * 4);
  wav.writeInt16LE(Math.round((right[i]! / peak) * 0.6 * 32_767), 46 + i * 4);
}
const dir = mkdtempSync(path.join(tmpdir(), "promo-music-"));
try {
  const source = path.join(dir, "promo.wav");
  writeFileSync(source, wav);
  mkdirSync("assets/music", { recursive: true });
  execFileSync("ffmpeg", [
    ...["-hide_banner", "-loglevel", "error", "-y", "-i", source],
    ...["-c:a", "aac", "-b:a", "128k", "-map_metadata", "-1"],
    ...["-movflags", "+faststart", "assets/music/promo.m4a"],
  ]);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(`assets/music/promo.m4a: ${(total / RATE).toFixed(1)} s`);
