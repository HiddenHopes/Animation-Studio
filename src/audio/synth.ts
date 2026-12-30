import type { Music } from '../engine/types';

/*
 * Every sound the app makes besides voices — rain, birds, waves, a knock on the door, background
 * music — is synthesized here from simple waves and noise, so it works offline with nothing to
 * download and sounds exactly the same in the editor and in the exported video. Each generator
 * returns mono samples at RATE; loops are seamless, so they can repeat for as long as a scene lasts.
 */

export const RATE = 44100;

/** Repeatable random numbers in [0, 1), so a sound is the same every time it is made. */
export function random(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

export const TAU = Math.PI * 2;
export const midi = (note: number) => 440 * Math.pow(2, (note - 69) / 12);

/** A second-order filter (RBJ cookbook). Coefficients can be changed while it runs, for sweeps. */
export class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;

  constructor(
    private readonly type: 'lowpass' | 'highpass' | 'bandpass',
    frequency: number,
    q = 0.707,
  ) {
    this.set(frequency, q);
  }

  set(frequency: number, q = 0.707) {
    const w = (TAU * Math.min(frequency, RATE * 0.45)) / RATE;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    let b0: number, b1: number, b2: number;
    if (this.type === 'lowpass') [b0, b1, b2] = [(1 - cos) / 2, 1 - cos, (1 - cos) / 2];
    else if (this.type === 'highpass') [b0, b1, b2] = [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2];
    else [b0, b1, b2] = [alpha, 0, -alpha];
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  run(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

export const seconds = (s: number) => Math.round(s * RATE);

/** Scales samples so the loudest is at `peak`. */
export function normalize(samples: Float32Array, peak = 0.9): Float32Array {
  let max = 0;
  for (const v of samples) max = Math.max(max, Math.abs(v));
  if (max > 0) for (let i = 0; i < samples.length; i++) samples[i] *= peak / max;
  return samples;
}

/**
 * Makes a sound that repeats without a click: it is generated a little longer than `length`, and
 * the extra tail is faded into the start.
 */
function seamless(length: number, make: (out: Float32Array) => void): Float32Array {
  const fade = Math.min(seconds(0.5), Math.floor(length / 4));
  const long = new Float32Array(length + fade);
  make(long);
  const out = long.slice(0, length);
  for (let i = 0; i < fade; i++) {
    const k = i / fade;
    out[i] = out[i] * k + long[length + i] * (1 - k);
  }
  return out;
}

/** Adds a short sound at `at` (in samples), wrapping round the end of a loop when `wrap` is set. */
export function mixIn(out: Float32Array, at: number, sound: Float32Array, gain = 1, wrap = false) {
  for (let i = 0; i < sound.length; i++) {
    let j = at + i;
    if (j >= out.length) {
      if (!wrap) break;
      j %= out.length;
    }
    out[j] += sound[i] * gain;
  }
}

/** A shape that rises fast and dies away: attack then exponential decay. */
export const envelope = (t: number, attack: number, decay: number) => (t < attack ? t / attack : Math.exp(-(t - attack) / decay));

// ─── Ambience ─────────────────────────────────────────────────────────────────────────────

function rainLoop(): Float32Array {
  const rng = random(11);
  return seamless(seconds(4), (out) => {
    const hp = new Biquad('highpass', 700);
    const lp = new Biquad('lowpass', 6500);
    for (let i = 0; i < out.length; i++) out[i] = lp.run(hp.run(rng() * 2 - 1)) * 0.6;
    // Single drops hitting things nearby.
    for (let d = 0; d < 90; d++) {
      const at = Math.floor(rng() * out.length);
      const f = 1800 + rng() * 3000;
      const len = seconds(0.03);
      const drop = new Float32Array(len);
      for (let i = 0; i < len; i++) drop[i] = Math.sin((TAU * f * i) / RATE) * Math.exp(-i / (len / 5));
      mixIn(out, at, drop, 0.25 + rng() * 0.3);
    }
    normalize(out, 0.8);
  });
}

function windLoop(): Float32Array {
  const rng = random(23);
  const length = seconds(12);
  return seamless(length, (out) => {
    const band = new Biquad('bandpass', 500, 1.2);
    const low = new Biquad('lowpass', 900);
    for (let i = 0; i < out.length; i++) {
      // Gusts: slow swells whose periods divide the loop length, so the loop joins up.
      const t = i / length;
      const gust = 0.55 + 0.3 * Math.sin(TAU * t * 2 + 1) + 0.15 * Math.sin(TAU * t * 5 + 2);
      if (i % 64 === 0) band.set(320 + gust * 520, 1.2);
      out[i] = (band.run(rng() * 2 - 1) * 1.6 + low.run(rng() * 2 - 1) * 0.35) * gust;
    }
    normalize(out, 0.8);
  });
}

function wavesLoop(): Float32Array {
  const rng = random(31);
  const length = seconds(14);
  return seamless(length, (out) => {
    const low = new Biquad('lowpass', 500);
    const hiss = new Biquad('highpass', 2500);
    const swellAt = [0.05, 0.52];
    for (let i = 0; i < out.length; i++) {
      const t = (i % length) / length;
      let crash = 0;
      let wash = 0;
      for (const s of swellAt) {
        const d = (t - s + 1) % 1;
        crash += d < 0.25 ? Math.sin((d / 0.25) * Math.PI) ** 2 : 0;
        wash += d > 0.1 && d < 0.45 ? Math.sin(((d - 0.1) / 0.35) * Math.PI) : 0;
      }
      const n = rng() * 2 - 1;
      out[i] = low.run(n) * (0.25 + crash * 1.4) + hiss.run(n) * wash * 0.35;
    }
    normalize(out, 0.8);
  });
}

function trafficLoop(): Float32Array {
  const rng = random(41);
  const length = seconds(20);
  return seamless(length, (out) => {
    const rumble = new Biquad('lowpass', 180);
    for (let i = 0; i < out.length; i++) out[i] = rumble.run(rng() * 2 - 1) * 1.5;
    // Cars going past: a swell of engine and tyre noise.
    for (const [start, len, pitch] of [
      [0.6, 3.2, 1],
      [6.5, 2.6, 1.3],
      [11, 3.6, 0.8],
      [15.5, 2.8, 1.1],
    ]) {
      const n = seconds(len);
      const band = new Biquad('bandpass', 400 * pitch, 0.9);
      const car = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const k = i / n;
        if (i % 64 === 0) band.set((300 + 500 * (1 - Math.abs(k - 0.5) * 2)) * pitch, 0.9);
        car[i] = band.run(rng() * 2 - 1) * Math.sin(k * Math.PI) ** 2 * 3;
      }
      mixIn(out, seconds(start), car, 1, true);
    }
    normalize(out, 0.8);
  });
}

function chirp(f0: number, f1: number, length: number, vibrato = 0): Float32Array {
  const n = seconds(length);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const k = i / n;
    const f = f0 + (f1 - f0) * k + vibrato * Math.sin(TAU * 40 * (i / RATE));
    phase += (TAU * f) / RATE;
    out[i] = Math.sin(phase) * Math.sin(k * Math.PI);
  }
  return out;
}

function birdsLoop(): Float32Array {
  const rng = random(53);
  const length = seconds(11);
  return seamless(length, (out) => {
    let t = 0.2;
    while (t < 11) {
      // A bird sings a short phrase of similar notes, then a pause.
      const base = 2200 + rng() * 2400;
      const notes = 2 + Math.floor(rng() * 5);
      const gain = 0.25 + rng() * 0.5;
      for (let n = 0; n < notes; n++) {
        const up = rng() > 0.5;
        const f0 = base * (up ? 0.85 : 1.15);
        const f1 = base * (up ? 1.2 : 0.8);
        mixIn(out, seconds(t), chirp(f0, f1, 0.05 + rng() * 0.09, rng() * 200), gain, true);
        t += 0.09 + rng() * 0.08;
      }
      t += 0.5 + rng() * 1.6;
    }
    normalize(out, 0.7);
  });
}

function cricketsLoop(): Float32Array {
  const rng = random(61);
  const length = seconds(6);
  return seamless(length, (out) => {
    for (const [f, gain, rate] of [
      [4400, 0.6, 0.55],
      [4900, 0.4, 0.75],
      [3900, 0.3, 0.95],
    ]) {
      let t = rng() * 0.4;
      while (t < 6) {
        const n = seconds(0.16);
        const burst = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          const pulse = Math.max(0, Math.sin(TAU * 32 * (i / RATE)));
          burst[i] = Math.sin((TAU * f * i) / RATE) * pulse * Math.sin((i / n) * Math.PI);
        }
        mixIn(out, seconds(t), burst, gain, true);
        t += rate * (0.8 + rng() * 0.4);
      }
    }
    normalize(out, 0.6);
  });
}

function fireLoop(): Float32Array {
  const rng = random(71);
  return seamless(seconds(5), (out) => {
    const roar = new Biquad('lowpass', 300);
    for (let i = 0; i < out.length; i++) out[i] = roar.run(rng() * 2 - 1) * 0.8;
    for (let c = 0; c < 140; c++) {
      const len = seconds(0.002 + rng() * 0.012);
      const crack = new Float32Array(len);
      for (let i = 0; i < len; i++) crack[i] = (rng() * 2 - 1) * Math.exp(-i / (len / 3));
      mixIn(out, Math.floor(rng() * out.length), crack, 0.4 + rng() * 0.9);
    }
    normalize(out, 0.7);
  });
}

function roomLoop(): Float32Array {
  const rng = random(83);
  return seamless(seconds(4), (out) => {
    const low = new Biquad('lowpass', 160);
    for (let i = 0; i < out.length; i++) out[i] = low.run(rng() * 2 - 1);
    normalize(out, 0.5);
  });
}

/** Many people talking at once: syllable-like bursts of noise through voice-like filters. */
function chatterLoop(high: boolean): Float32Array {
  const rng = random(high ? 97 : 89);
  const length = seconds(9);
  return seamless(length, (out) => {
    for (let v = 0; v < 7; v++) {
      const formant = new Biquad('bandpass', 600, 3);
      const formant2 = new Biquad('bandpass', 1500, 4);
      const pitch = (high ? 260 : 140) * (0.8 + rng() * 0.5);
      const syllable = 3.5 + rng() * 2.5;
      const gain = 0.3 + rng() * 0.5;
      let phase = 0;
      let talking = rng() > 0.3;
      let switchAt = seconds(1 + rng() * 3);
      for (let i = 0; i < out.length; i++) {
        if (i === switchAt) {
          talking = !talking;
          switchAt += seconds(talking ? 1.5 + rng() * 3 : 0.5 + rng() * 1.5);
        }
        if (!talking) continue;
        if (i % 256 === 0) {
          formant.set(400 + rng() * 600, 3);
          formant2.set(1100 + rng() * 1200, 4);
        }
        phase += (TAU * pitch * (1 + 0.05 * Math.sin((TAU * i) / RATE))) / RATE;
        const buzz = (phase % TAU) / TAU - 0.5 + (rng() - 0.5) * 0.3;
        const env = Math.max(0, Math.sin((TAU * syllable * i) / RATE)) ** 2;
        out[i] += (formant.run(buzz) + formant2.run(buzz) * 0.5) * env * gain;
      }
    }
    normalize(out, 0.6);
  });
}

const LOOPS = {
  rain: rainLoop,
  wind: windLoop,
  waves: wavesLoop,
  traffic: trafficLoop,
  birds: birdsLoop,
  crickets: cricketsLoop,
  fire: fireLoop,
  room: roomLoop,
  chatter: () => chatterLoop(false),
  kids: () => chatterLoop(true),
};

export type LoopId = keyof typeof LOOPS;

const loopCache = new Map<string, Float32Array>();

/** A seamless background loop such as rain or birdsong; made once, then reused. */
export function ambienceLoop(id: LoopId): Float32Array {
  let samples = loopCache.get(id);
  if (!samples) {
    samples = LOOPS[id]();
    loopCache.set(id, samples);
  }
  return samples;
}

// ─── Sound effects ────────────────────────────────────────────────────────────────────────

function knock(): Float32Array {
  const rng = random(5);
  const out = new Float32Array(seconds(1.1));
  for (const at of [0, 0.22, 0.44]) {
    const n = seconds(0.12);
    const hit = new Float32Array(n);
    const lp = new Biquad('lowpass', 900);
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      hit[i] = (Math.sin(TAU * 160 * t) * 0.8 + lp.run(rng() * 2 - 1) * 0.6) * Math.exp(-t / 0.025);
    }
    mixIn(out, seconds(at), hit);
  }
  return normalize(out);
}

export function bellTone(out: Float32Array, at: number, f: number, length: number, gain = 1) {
  const n = Math.min(seconds(length), out.length - at);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const v =
      Math.sin(TAU * f * t) * Math.exp(-t / (length * 0.35)) +
      0.5 * Math.sin(TAU * f * 2.76 * t) * Math.exp(-t / (length * 0.12)) +
      0.25 * Math.sin(TAU * f * 5.4 * t) * Math.exp(-t / (length * 0.06));
    out[at + i] += v * Math.min(1, t / 0.003) * gain;
  }
}

function doorbell(): Float32Array {
  const out = new Float32Array(seconds(2));
  bellTone(out, 0, midi(76), 1.2);
  bellTone(out, seconds(0.5), midi(72), 1.4);
  return normalize(out);
}

function ding(): Float32Array {
  const out = new Float32Array(seconds(1.8));
  bellTone(out, 0, midi(84), 1.8);
  return normalize(out);
}

function phoneRing(): Float32Array {
  const out = new Float32Array(seconds(2.6));
  for (const start of [0, 1.4]) {
    const n = seconds(1);
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      const trill = Math.sin(TAU * 20 * t) > 0 ? 1 : 0.2;
      out[seconds(start) + i] += (Math.sin(TAU * 1300 * t) + 0.6 * Math.sin(TAU * 1700 * t)) * trill * 0.5;
    }
  }
  return normalize(out, 0.7);
}

function filteredBurst(seed: number, length: number, filter: (k: number) => [number, number], shape: (k: number) => number): Float32Array {
  const rng = random(seed);
  const n = seconds(length);
  const out = new Float32Array(n);
  const band = new Biquad('bandpass', 1000, 1);
  for (let i = 0; i < n; i++) {
    const k = i / n;
    if (i % 32 === 0) band.set(...filter(k));
    out[i] = band.run(rng() * 2 - 1) * shape(k);
  }
  return normalize(out);
}

const splash = () => filteredBurst(7, 1.2, (k) => [2200 - 1400 * k, 0.7], (k) => envelope(k, 0.03, 0.25));
const whoosh = () => filteredBurst(9, 0.8, (k) => [300 + 2400 * Math.sin(k * Math.PI), 1.5], (k) => Math.sin(k * Math.PI) ** 2);

function thud(): Float32Array {
  const rng = random(13);
  const n = seconds(0.6);
  const out = new Float32Array(n);
  const lp = new Biquad('lowpass', 400);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const f = 90 - 40 * Math.min(1, t / 0.2);
    out[i] = (Math.sin(TAU * f * t) + lp.run(rng() * 2 - 1) * 0.7) * Math.exp(-t / 0.09);
  }
  return normalize(out);
}

function crash(): Float32Array {
  const rng = random(17);
  const out = new Float32Array(seconds(1.6));
  const hp = new Biquad('highpass', 2500);
  for (let i = 0; i < out.length; i++) out[i] = hp.run(rng() * 2 - 1) * Math.exp(-i / RATE / 0.25);
  for (let p = 0; p < 14; p++) bellTone(out, seconds(rng() * 0.6), 2500 + rng() * 4000, 0.4, 0.3);
  return normalize(out);
}

function pop(): Float32Array {
  const n = seconds(0.12);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    phase += (TAU * (300 + 1500 * Math.exp(-t / 0.01))) / RATE;
    out[i] = Math.sin(phase) * Math.exp(-t / 0.03);
  }
  return normalize(out);
}

function horn(): Float32Array {
  const n = seconds(0.9);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const env = Math.min(1, t / 0.02) * Math.min(1, (0.9 - t) / 0.05);
    let v = 0;
    for (const f of [392, 494]) for (let h = 1; h <= 6; h++) v += Math.sin(TAU * f * h * t) / h;
    out[i] = Math.tanh(v * 0.8) * env;
  }
  return normalize(out, 0.7);
}

/** A voiced animal call: a buzzy tone through a mouth-like filter, with a pitch curve. */
function call(seed: number, length: number, pitch: (k: number) => number, formant: number, q: number, repeats = 1, gap = 0.1): Float32Array {
  const rng = random(seed);
  const n = seconds(length);
  const out = new Float32Array(seconds((length + gap) * repeats));
  for (let r = 0; r < repeats; r++) {
    const band = new Biquad('bandpass', formant, q);
    const one = new Float32Array(n);
    let phase = 0;
    for (let i = 0; i < n; i++) {
      const k = i / n;
      phase += (TAU * pitch(k)) / RATE;
      const buzz = (phase % TAU) / TAU - 0.5 + (rng() - 0.5) * 0.15;
      one[i] = band.run(buzz) * Math.sin(k * Math.PI) ** 0.6;
    }
    mixIn(out, seconds(r * (length + gap)), one);
  }
  return normalize(out);
}

const bark = () => call(19, 0.16, (k) => 520 - 260 * k, 900, 1.5, 2, 0.18);
const meow = () => call(23, 0.7, (k) => 520 + 320 * Math.sin(k * Math.PI), 1300, 2);
const quack = () => call(29, 0.18, (k) => 260 - 60 * k, 1100, 4, 2, 0.12);

/** A rough, rattling voice that swells and fades: growls and roars. */
function rasp(seed: number, length: number, pitch: (k: number) => number, formant: number, flutter: number, gain = 1.6): Float32Array {
  const rng = random(seed);
  const n = seconds(length);
  const out = new Float32Array(n);
  const mouth = new Biquad('bandpass', formant, 1.2);
  const throat = new Biquad('lowpass', formant * 2.1);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const k = i / n;
    phase += (TAU * (pitch(k) + (rng() - 0.5) * 18)) / RATE;
    const buzz = (phase % TAU) / TAU - 0.5;
    // The rattle: the voice flutters many times a second.
    const rattle = 0.55 + 0.45 * Math.sin(TAU * flutter * t + Math.sin(TAU * 3 * t));
    const v = mouth.run(buzz) * 2.2 + throat.run(rng() * 2 - 1) * 0.35;
    out[i] = Math.tanh(v * gain) * rattle * Math.sin(k * Math.PI) ** 0.7;
  }
  return normalize(out, 0.85);
}

/** A low growl, for bears and hungry tummies. */
const growl = () => rasp(41, 1.4, (k) => 72 + 26 * Math.sin(k * Math.PI), 420, 28);
/** A big cat's or a dinosaur's roar: louder, longer, opening up in the middle. */
const roar = () => rasp(43, 1.9, (k) => 95 + 70 * Math.sin(k * Math.PI) - 30 * k, 620, 34, 2.4);

/** A clean tone with a pitch curve and vibrato, for hoots, hums and squeaks. */
function voiceTone(length: number, pitch: (k: number) => number, vibrato = 0, rate = 6, bright = 0): Float32Array {
  const n = seconds(length);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const k = i / n;
    phase += (TAU * pitch(k) * (1 + vibrato * Math.sin(TAU * rate * t))) / RATE;
    const v = Math.sin(phase) + bright * Math.sin(2 * phase) * 0.5 + bright * Math.sin(3 * phase) * 0.25;
    out[i] = v * Math.min(1, k * 12) * Math.min(1, (1 - k) * 6);
  }
  return normalize(out, 0.8);
}

/** Several copies of a sound one after another. */
function repeat(sound: () => Float32Array, times: number, gap: number): Float32Array {
  const one = sound();
  const out = new Float32Array(one.length * times + seconds(gap) * (times - 1));
  for (let i = 0; i < times; i++) mixIn(out, i * (one.length + seconds(gap)), one);
  return out;
}

const yip = () => call(47, 0.09, (k) => 900 - 300 * k, 1500, 2, 3, 0.09);
const howl = () => call(53, 2.2, (k) => 330 + 250 * Math.sin(Math.min(1, k * 1.4) * Math.PI * 0.5) - 120 * Math.max(0, k - 0.7), 800, 3);
const neigh = () => call(59, 1.2, (k) => 950 - 520 * k + 110 * Math.sin(TAU * 16 * k * 1.2), 1300, 1.6);
const moo = () => call(61, 1.5, (k) => 120 + 45 * Math.sin(k * Math.PI) - 25 * k, 480, 2);
const oink = () => call(67, 0.16, (k) => 230 - 70 * k, 760, 3, 2, 0.12);
const baa = () => call(71, 0.85, (k) => 420 + 35 * Math.sin(TAU * 11 * k * 0.85), 1050, 2);
const bleat = () => call(73, 0.5, (k) => 640 + 45 * Math.sin(TAU * 10 * k * 0.5), 1450, 2);
const squeak = () => repeat(() => chirp(2300, 3200, 0.12, 60), 2, 0.07);
const tweet = () => repeat(() => chirp(3000, 4300, 0.09, 120), 3, 0.06);
const hum = () => voiceTone(1.6, (k) => 92 + 10 * Math.sin(k * Math.PI), 0.02, 5, 0.6);
const hoot = () => {
  const out = new Float32Array(seconds(1.1));
  mixIn(out, 0, voiceTone(0.32, () => 390, 0.01, 6));
  mixIn(out, seconds(0.45), voiceTone(0.55, (k) => 370 - 20 * k, 0.015, 6));
  return normalize(out, 0.7);
};
const squawk = () => call(79, 0.35, (k) => 700 - 250 * k, 1200, 1.5, 2, 0.1);
const screech = () => call(83, 0.7, (k) => 1800 - 700 * k, 2600, 1.5);
const bellow = () => rasp(89, 1.4, (k) => 85 + 25 * Math.sin(k * Math.PI), 360, 18, 1.2);
const grunt = () => repeat(() => rasp(97, 0.28, (k) => 90 - 20 * k, 400, 22, 1.4), 2, 0.18);
const cluck = () => call(101, 0.07, (k) => 520 - 150 * k, 1100, 3, 4, 0.08);
const ribbit = () => repeat(() => call(103, 0.12, (k) => 180 + 40 * k, 900, 4), 2, 0.1);
const trumpet = () => {
  const n = seconds(1.2);
  const out = new Float32Array(n);
  const brass = new Biquad('bandpass', 1400, 0.9);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const k = i / n;
    phase += (TAU * (480 + 260 * Math.sin(Math.min(1, k * 1.6) * Math.PI * 0.5) + 30 * Math.sin(TAU * 7 * k))) / RATE;
    const saw = (phase % TAU) / TAU - 0.5;
    out[i] = Math.tanh(brass.run(saw) * 6) * Math.min(1, k * 20) * Math.min(1, (1 - k) * 5);
  }
  return normalize(out, 0.75);
};

function applause(): Float32Array {
  const rng = random(31);
  const out = new Float32Array(seconds(3));
  for (let c = 0; c < 900; c++) {
    const at = Math.floor(rng() * (out.length - seconds(0.03)));
    const len = seconds(0.006 + rng() * 0.01);
    const band = new Biquad('bandpass', 1200 + rng() * 2000, 1.4);
    const fade = Math.min(1, (1 - at / out.length) * 2.5);
    for (let i = 0; i < len; i++) out[at + i] += band.run(rng() * 2 - 1) * Math.exp(-i / (len / 3)) * fade;
  }
  return normalize(out, 0.75);
}

function magic(): Float32Array {
  const out = new Float32Array(seconds(1.8));
  const notes = [72, 76, 79, 84, 88, 91, 96];
  notes.forEach((n, i) => bellTone(out, seconds(i * 0.07), midi(n), 0.9, 0.6));
  return normalize(out, 0.7);
}

function boing(): Float32Array {
  const n = seconds(0.8);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    phase += (TAU * (180 + 120 * Math.sin(TAU * 9 * t) * Math.exp(-t / 0.3) + 80 * t)) / RATE;
    out[i] = Math.sin(phase) * Math.exp(-t / 0.3);
  }
  return normalize(out);
}

function footsteps(): Float32Array {
  const rng = random(37);
  const out = new Float32Array(seconds(2.2));
  for (let s = 0; s < 5; s++) {
    const n = seconds(0.09);
    const lp = new Biquad('lowpass', 700);
    const step = new Float32Array(n);
    for (let i = 0; i < n; i++) step[i] = lp.run(rng() * 2 - 1) * Math.exp(-i / (n / 4));
    mixIn(out, seconds(s * 0.42), step, s % 2 ? 0.8 : 1);
  }
  return normalize(out, 0.7);
}

/** Thunder: a crack, then a long uneven rumble. `seed` varies it. */
export function thunder(seed = 43): Float32Array {
  const rng = random(seed);
  const n = seconds(4.5);
  const out = new Float32Array(n);
  const low = new Biquad('lowpass', 220);
  const crackBand = new Biquad('lowpass', 2500);
  let roll = 1;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    if (i % 2048 === 0) roll = 0.5 + rng();
    const crackPart = crackBand.run(rng() * 2 - 1) * Math.exp(-t / 0.12) * 0.8;
    out[i] = (low.run(rng() * 2 - 1) * 2.5 * roll * envelope(t, 0.15, 1.2) + crackPart) * Math.min(1, (4.5 - t) / 0.5);
  }
  return normalize(out);
}

function clockTick(): Float32Array {
  const out = new Float32Array(seconds(2));
  for (let s = 0; s < 4; s++) {
    const n = seconds(0.02);
    for (let i = 0; i < n; i++) out[seconds(s * 0.5) + i] += Math.sin((TAU * (s % 2 ? 2400 : 2000) * i) / RATE) * Math.exp(-i / (n / 4));
  }
  return normalize(out, 0.6);
}

function alarm(): Float32Array {
  const out = new Float32Array(seconds(1.6));
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE;
    const on = (t * 8) % 1 < 0.5 ? 1 : 0;
    out[i] = Math.sign(Math.sin(TAU * 2000 * t)) * 0.4 * on;
  }
  return normalize(out, 0.5);
}

function drumroll(): Float32Array {
  const rng = random(47);
  const out = new Float32Array(seconds(2.2));
  const band = new Biquad('bandpass', 1800, 0.8);
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE;
    const hit = 1 - ((t * 22) % 1);
    out[i] = band.run(rng() * 2 - 1) * hit ** 3 * (0.4 + 0.6 * Math.min(1, t / 1.8));
  }
  // The final crash.
  const n = seconds(0.4);
  for (let i = 0; i < n && seconds(1.8) + i < out.length; i++) out[seconds(1.8) + i] += (rng() * 2 - 1) * Math.exp(-i / (n / 3));
  return normalize(out, 0.8);
}

export interface SoundEffect {
  id: string;
  name: string;
  /** Words a script may use for it: "(sound: knock)" or "(knocks on the door)". */
  words: string[];
  make(): Float32Array;
}

export const SOUND_EFFECTS: SoundEffect[] = [
  { id: 'knock', name: 'Knock on a door', words: ['knock', 'knocks', 'knocking', 'door knock', 'knock on the door', 'knocks on the door'], make: knock },
  { id: 'doorbell', name: 'Doorbell', words: ['doorbell', 'door bell', 'bell rings', 'ding dong'], make: doorbell },
  { id: 'phone', name: 'Phone ringing', words: ['phone', 'phone rings', 'phone ringing', 'ring', 'ringing', 'telephone'], make: phoneRing },
  { id: 'ding', name: 'Ding (idea, success)', words: ['ding', 'chime', 'bell', 'idea', 'ting'], make: ding },
  { id: 'splash', name: 'Splash', words: ['splash', 'splashes', 'water splash', 'plop'], make: splash },
  { id: 'thud', name: 'Thud (falling, bump)', words: ['thud', 'bump', 'fall', 'falls', 'falling', 'drop', 'drops', 'bang', 'bangs', 'slam', 'slams', 'door slams', 'stomp', 'stomps'], make: thud },
  { id: 'crash', name: 'Crash (glass breaking)', words: ['crash', 'smash', 'glass breaks', 'breaking glass', 'break'], make: crash },
  { id: 'whoosh', name: 'Whoosh', words: ['whoosh', 'swoosh', 'swish', 'rush'], make: whoosh },
  { id: 'pop', name: 'Pop', words: ['pop', 'pops', 'popping', 'cork', 'bubble', 'bubbles'], make: pop },
  { id: 'horn', name: 'Car horn', words: ['horn', 'car horn', 'honk', 'honks', 'beep beep'], make: horn },
  { id: 'bark', name: 'Dog bark', words: ['bark', 'barks', 'barking', 'woof'], make: bark },
  { id: 'meow', name: 'Cat meow', words: ['meow', 'meows', 'miaow', 'purr'], make: meow },
  { id: 'quack', name: 'Duck quack', words: ['quack', 'quacks', 'quacking'], make: quack },
  {
    id: 'growl',
    name: 'Growl',
    words: ['growl', 'growls', 'growling', 'grr', 'grrr', 'snarl', 'snarls', 'stomach growls', 'tummy growls', 'tummy rumbles', 'stomach rumbles', 'belly rumbles'],
    make: growl,
  },
  { id: 'roar', name: 'Roar (lion, tiger, dinosaur)', words: ['roar', 'roars', 'roaring'], make: roar },
  { id: 'howl', name: 'Howl (wolf)', words: ['howl', 'howls', 'howling', 'awoo'], make: howl },
  { id: 'yip', name: 'Yip (fox, puppy)', words: ['yip', 'yips', 'yelp', 'yelps', 'whimper'], make: yip },
  { id: 'neigh', name: 'Neigh (horse)', words: ['neigh', 'neighs', 'whinny', 'whinnies', 'neighing'], make: neigh },
  { id: 'moo', name: 'Moo (cow)', words: ['moo', 'moos', 'mooing'], make: moo },
  { id: 'oink', name: 'Oink (pig)', words: ['oink', 'oinks', 'snort', 'snorts', 'grunts happily'], make: oink },
  { id: 'baa', name: 'Baa (sheep, goat)', words: ['baa', 'baas', 'bleats', 'maa'], make: baa },
  { id: 'bleat', name: 'Bleat (deer)', words: ['bleat', 'fawn call'], make: bleat },
  { id: 'squeak', name: 'Squeak (mouse, rabbit, toy)', words: ['squeak', 'squeaks', 'squeaking', 'eek'], make: squeak },
  { id: 'trumpet', name: 'Trumpet (elephant)', words: ['trumpet', 'trumpets', 'elephant call'], make: trumpet },
  { id: 'hum', name: 'Low hum (giraffe, long-neck dinosaur)', words: ['hum', 'hums', 'humming', 'low call'], make: hum },
  { id: 'hoot', name: 'Hoot (owl)', words: ['hoot', 'hoots', 'hooting', 'twit twoo'], make: hoot },
  { id: 'tweet', name: 'Tweet (small bird)', words: ['tweet', 'tweets', 'chirp', 'chirps', 'chirping', 'cheep', 'birdsong'], make: tweet },
  { id: 'cluck', name: 'Cluck (chicken)', words: ['cluck', 'clucks', 'clucking', 'bawk'], make: cluck },
  { id: 'squawk', name: 'Squawk (big bird)', words: ['squawk', 'squawks', 'caw', 'caws'], make: squawk },
  { id: 'screech', name: 'Screech (raptor, flying reptile)', words: ['screech', 'screeches', 'shriek', 'shrieks'], make: screech },
  { id: 'bellow', name: 'Bellow (big beast)', words: ['bellow', 'bellows', 'bellowing'], make: bellow },
  { id: 'grunt', name: 'Grunt', words: ['grunt', 'grunts', 'grunting'], make: grunt },
  { id: 'ribbit', name: 'Ribbit (frog)', words: ['ribbit', 'croak', 'croaks'], make: ribbit },
  { id: 'applause', name: 'Applause', words: ['applause', 'clapping crowd', 'crowd claps', 'audience claps', 'cheering crowd', 'cheers', 'crowd cheers', 'clapping'], make: applause },
  { id: 'magic', name: 'Magic sparkle', words: ['magic', 'sparkle', 'sparkles', 'twinkle', 'spell', 'poof', 'zap', 'shimmer'], make: magic },
  { id: 'boing', name: 'Boing (cartoon bounce)', words: ['boing', 'boings', 'bounce', 'bounces', 'spring'], make: boing },
  { id: 'footsteps', name: 'Footsteps', words: ['footsteps', 'steps', 'footstep'], make: footsteps },
  { id: 'thunder', name: 'Thunder', words: ['thunder', 'thunderclap', 'rumble'], make: () => thunder() },
  { id: 'clock', name: 'Clock ticking', words: ['clock', 'tick', 'ticking', 'tick tock'], make: clockTick },
  { id: 'alarm', name: 'Alarm beeping', words: ['alarm', 'beeping', 'alarm clock', 'siren'], make: alarm },
  { id: 'drumroll', name: 'Drum roll', words: ['drum roll', 'drumroll', 'drums'], make: drumroll },
];

const BY_ID = new Map(SOUND_EFFECTS.map((s) => [s.id, s]));
export const getSoundEffect = (id: string) => BY_ID.get(id);

/** The effect a phrase names, e.g. "door knock", "the phone rings" → phone. Longest match wins. */
export function findSoundEffect(phrase: string): SoundEffect | undefined {
  const text = ` ${phrase.toLowerCase().replace(/[^a-z]+/g, ' ').trim()} `;
  let best: { effect: SoundEffect; length: number } | undefined;
  for (const effect of SOUND_EFFECTS) {
    for (const word of [effect.id, ...effect.words]) {
      if (text.includes(` ${word} `) && (!best || word.length > best.length)) best = { effect, length: word.length };
    }
  }
  return best?.effect;
}

const effectCache = new Map<string, Float32Array>();

export function soundEffectSamples(id: string): Float32Array | undefined {
  let samples = effectCache.get(id);
  if (!samples) {
    const effect = getSoundEffect(id);
    if (!effect) return undefined;
    samples = effect.make();
    effectCache.set(id, samples);
  }
  return samples;
}

// ─── Music ────────────────────────────────────────────────────────────────────────────────

/** A plucked string (Karplus–Strong): a burst of noise ringing in a short delay line. */
export function pluck(out: Float32Array, at: number, f: number, length: number, gain: number, rng: () => number, bright = 0.5) {
  const period = Math.max(2, Math.round(RATE / f));
  const line = new Float32Array(period);
  for (let i = 0; i < period; i++) line[i] = rng() * 2 - 1;
  const n = seconds(length);
  const damp = 0.996 - (1 - bright) * 0.01;
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const j = i % period;
    const v = line[j];
    const next = (v + prev) * 0.5 * damp;
    prev = v;
    line[j] = next;
    const tail = Math.min(1, (n - i) / seconds(0.05));
    out[(at + i) % out.length] += v * gain * tail;
  }
}

export function tone(
  out: Float32Array,
  at: number,
  f: number,
  length: number,
  gain: number,
  harmonics: number[],
  attack: number,
  release: number,
  decay = 0,
) {
  const n = seconds(length + release);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    let env = Math.min(1, t / attack);
    if (decay) env *= Math.exp(-t / decay);
    if (t > length) env *= Math.max(0, 1 - (t - length) / release);
    let v = 0;
    for (let h = 0; h < harmonics.length; h++) if (harmonics[h]) v += harmonics[h] * Math.sin(TAU * f * (h + 1) * t);
    out[(at + i) % out.length] += v * env * gain;
  }
}

export const PAD = [1, 0.35, 0.18, 0.08];
const PIANO = [1, 0.45, 0.25, 0.12, 0.06];
const BASS = [1, 0.4, 0.1];
export const STRINGS = [1, 0.5, 0.33, 0.25, 0.2, 0.16, 0.14];
export const HORN = [1, 0.7, 0.45, 0.3, 0.18];

function kick(out: Float32Array, at: number, gain: number) {
  const n = seconds(0.3);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    phase += (TAU * (50 + 90 * Math.exp(-t / 0.04))) / RATE;
    out[(at + i) % out.length] += Math.sin(phase) * Math.exp(-t / 0.12) * gain;
  }
}

function tick(out: Float32Array, at: number, gain: number, rng: () => number, f = 7000, length = 0.04) {
  const n = seconds(length);
  const hp = new Biquad('highpass', f);
  for (let i = 0; i < n; i++) out[(at + i) % out.length] += hp.run(rng() * 2 - 1) * Math.exp(-i / (n / 4)) * gain;
}

function woodblock(out: Float32Array, at: number, gain: number) {
  const n = seconds(0.08);
  for (let i = 0; i < n; i++) out[(at + i) % out.length] += Math.sin((TAU * 1100 * i) / RATE) * Math.exp(-i / (n / 6)) * gain;
}

/** A chord: its root as a MIDI note and the notes above it in semitones. */
type Chord = [number, number[]];
const MAJ = [0, 4, 7];
const MIN = [0, 3, 7];
const MAJ7 = [0, 4, 7, 11];
const MIN7 = [0, 3, 7, 10];
const ADD9 = [0, 3, 7, 14];

interface Style {
  bpm: number;
  chords: Chord[];
  /** Bars each chord lasts. */
  bars: number;
  play(out: Float32Array, chord: Chord, at: (beat: number) => number, beat: number, bar: number, rng: () => number): void;
}

const notes = (c: Chord) => c[1].map((n) => c[0] + n);

const STYLES: Record<Exclude<Music, 'none'>, Style> = {
  happy: {
    bpm: 112,
    bars: 1,
    chords: [
      [60, MAJ],
      [67, MAJ],
      [69, MIN],
      [65, MAJ],
    ],
    play(out, chord, at, beat, bar, rng) {
      const b = 60 / 112;
      const [r, t, f] = notes(chord);
      tone(out, at(0), midi(r - 24), b * 1.6, 0.3, BASS, 0.01, 0.1, 0.5);
      tone(out, at(2), midi(r - 24), b * 1.6, 0.25, BASS, 0.01, 0.1, 0.5);
      for (const n of [r, t, f]) tone(out, at(0), midi(n - 12), b * 3.8, 0.05, PAD, 0.3, 0.3);
      const arp = [r, t, f, r + 12, f, t, r + 12, f];
      arp.forEach((n, i) => pluck(out, at(i / 2), midi(n), b * 0.9, 0.22, rng, 0.7));
      for (let i = 0; i < 4; i++) tick(out, at(i + 0.5), 0.08, rng);
      if (bar % 2 === 1) [f + 12, t + 12, r + 12].forEach((n, i) => tone(out, at(1 + i), midi(n), 0.3, 0.07, [1, 0, 0.3], 0.005, 0.4, 0.25));
      void beat;
    },
  },
  calm: {
    bpm: 72,
    bars: 1,
    chords: [
      [65, MAJ7],
      [70, MAJ7],
      [62, MIN7],
      [67, [0, 5, 7, 10]],
    ],
    play(out, chord, at, _beat, bar, rng) {
      const b = 60 / 72;
      const ns = notes(chord);
      tone(out, at(0), midi(ns[0] - 24), b * 3.8, 0.22, BASS, 0.05, 0.6);
      for (const n of ns) tone(out, at(0), midi(n - 12), b * 3.9, 0.045, PAD, 0.9, 0.9);
      const order = bar % 2 ? [3, 1, 2, 0] : [0, 2, 1, 3];
      order.forEach((k, i) => tone(out, at(i), midi(ns[k] + 12), 0.2, 0.08, PIANO, 0.004, 1.6, 0.9));
      void rng;
    },
  },
  sad: {
    bpm: 64,
    bars: 1,
    chords: [
      [57, MIN],
      [65, MAJ],
      [60, MAJ],
      [67, MAJ],
    ],
    play(out, chord, at, _beat, bar, rng) {
      const b = 60 / 64;
      const ns = notes(chord);
      tone(out, at(0), midi(ns[0] - 24), b * 3.8, 0.22, BASS, 0.1, 0.8);
      for (const n of ns) tone(out, at(0), midi(n - 12), b * 3.9, 0.05, PAD, 1.2, 1);
      const melody = bar % 2 ? [ns[2] + 12, ns[1] + 12] : [ns[1] + 12, ns[0] + 12];
      melody.forEach((n, i) => tone(out, at(i * 2), midi(n), b * 1.5, 0.09, PIANO, 0.005, 1.5, 1.4));
      void rng;
    },
  },
  tense: {
    bpm: 96,
    bars: 1,
    chords: [
      [50, MIN],
      [50, MIN],
      [51, MAJ],
      [49, [0, 3, 6]],
    ],
    play(out, chord, at, _beat, bar, rng) {
      const b = 60 / 96;
      const ns = notes(chord);
      for (let i = 0; i < 8; i++) tone(out, at(i / 2), midi(ns[0] - 12), b * 0.3, 0.12, STRINGS, 0.01, 0.06);
      for (const n of [ns[0], ns[0] + 1 + 12]) tone(out, at(0), midi(n), b * 3.8, 0.035, STRINGS, 0.8, 0.5);
      kick(out, at(0), 0.5);
      if (bar % 2) kick(out, at(2.5), 0.35);
      tone(out, at(3), midi(ns[2] + 24), b * 0.9, 0.03, [1, 0, 0.2], 0.3, 0.4);
      void rng;
    },
  },
  mysterious: {
    bpm: 60,
    bars: 2,
    chords: [
      [52, ADD9],
      [48, [0, 4, 7, 11, 18]],
    ],
    play(out, chord, at, beat, _bar, rng) {
      const b = 60 / 60;
      const ns = notes(chord);
      if (beat === 0) {
        tone(out, at(0), midi(ns[0] - 12), b * 7.8, 0.12, BASS, 1.5, 1.5);
        for (const n of ns) tone(out, at(0), midi(n), b * 7.8, 0.03, PAD, 2, 1.5);
      }
      // Bells with echoes.
      const picks = [3, 1, 4, 2];
      picks.forEach((k, i) => {
        const n = ns[k % ns.length] + 24;
        for (let e = 0; e < 3; e++) {
          const len = Math.round(seconds(1.6));
          const bell = new Float32Array(len);
          bellTone(bell, 0, midi(n), 1.6, 0.12 * Math.pow(0.45, e));
          mixIn(out, (at(i) + seconds(e * 0.375)) % out.length, bell, 1, true);
        }
      });
      void rng;
    },
  },
  adventure: {
    bpm: 120,
    bars: 1,
    chords: [
      [50, MIN],
      [46, MAJ],
      [48, MAJ],
      [50, MIN],
    ],
    play(out, chord, at, _beat, bar, rng) {
      const b = 60 / 120;
      const ns = notes(chord);
      for (let i = 0; i < 8; i++) {
        const n = i % 4 === 3 ? ns[1] : ns[0];
        tone(out, at(i / 2), midi(n - 12), b * 0.35, 0.11, STRINGS, 0.01, 0.05);
      }
      for (const n of ns) tone(out, at(0), midi(n + 12), b * 3.8, 0.03, STRINGS, 0.15, 0.2);
      kick(out, at(0), 0.55);
      kick(out, at(2), 0.45);
      tick(out, at(1), 0.25, rng, 1800, 0.12);
      tick(out, at(3), 0.25, rng, 1800, 0.12);
      if (bar % 2 === 0) {
        tone(out, at(0), midi(ns[0] + 12), b * 1.8, 0.08, HORN, 0.06, 0.2);
      } else {
        tone(out, at(0), midi(ns[2] + 12), b * 1, 0.08, HORN, 0.06, 0.2);
        tone(out, at(2), midi(ns[1] + 12), b * 1.8, 0.08, HORN, 0.06, 0.2);
      }
    },
  },
  funny: {
    bpm: 128,
    bars: 1,
    chords: [
      [60, MAJ],
      [57, MIN],
      [62, MIN],
      [67, MAJ],
    ],
    play(out, chord, at, _beat, bar, rng) {
      const b = 60 / 128;
      const ns = notes(chord);
      [ns[0] - 24, ns[2] - 24, ns[0] - 12, ns[2] - 24].forEach((n, i) => pluck(out, at(i), midi(n), b * 0.5, 0.35, rng, 0.3));
      for (let i = 0; i < 4; i++) woodblock(out, at(i + 0.5), 0.12);
      const melody = bar % 2 ? [ns[2] + 12, ns[1] + 12, ns[0] + 12, ns[1] + 12] : [ns[0] + 12, ns[1] + 12, ns[2] + 12, ns[0] + 24];
      melody.forEach((n, i) => pluck(out, at(i * 0.75), midi(n), b * 0.4, 0.2, rng, 0.9));
    },
  },
  romantic: {
    bpm: 76,
    bars: 1,
    chords: [
      [65, MAJ7],
      [64, MIN7],
      [62, MIN7],
      [67, [0, 4, 7, 10]],
    ],
    play(out, chord, at, _beat, bar, rng) {
      const b = 60 / 76;
      const ns = notes(chord);
      tone(out, at(0), midi(ns[0] - 24), b * 3.8, 0.2, BASS, 0.08, 0.8);
      for (const n of ns) tone(out, at(0), midi(n), b * 3.9, 0.03, STRINGS, 0.9, 1);
      // Rolling broken chords on the piano, and a slow singing line above.
      [0, 2, 1, 3, 2, 1, 3, 2].forEach((k, i) => tone(out, at(i / 2), midi(ns[k % ns.length] + 12), 0.15, 0.05, PIANO, 0.004, 1.1, 0.8));
      const line = bar % 2 ? [ns[3] + 12, ns[2] + 12] : [ns[2] + 12, ns[1] + 12];
      line.forEach((n, i) => tone(out, at(i * 2), midi(n), b * 1.8, 0.06, [1, 0.3, 0.12], 0.25, 0.6));
      void rng;
    },
  },
  spooky: {
    bpm: 100,
    bars: 1,
    chords: [
      [57, MIN],
      [53, MAJ],
      [52, MAJ],
      [57, [0, 3, 6]],
    ],
    play(out, chord, at, _beat, bar, rng) {
      const b = 60 / 100;
      const ns = notes(chord);
      // A wheezy organ, plucked low strings and a creeping chromatic bell line.
      for (const n of ns) tone(out, at(0), midi(n - 12), b * 3.8, 0.035, [1, 0, 0.6, 0, 0.4, 0, 0.25], 0.2, 0.5);
      [0, 1, 2, 1].forEach((k, i) => pluck(out, at(i), midi(ns[k] - 24), b * 0.6, 0.3, rng, 0.2));
      const creep = bar % 2 ? [ns[2] + 12, ns[2] + 11, ns[2] + 10, ns[2] + 9] : [ns[0] + 12, ns[0] + 13, ns[0] + 12, ns[0] + 18];
      creep.forEach((n, i) => bellTone(out, at(i + 0.5), midi(n + 12), 0.9, 0.05));
    },
  },
  lullaby: {
    bpm: 66,
    bars: 1,
    chords: [
      [60, MAJ],
      [65, MAJ],
      [60, MAJ],
      [67, MAJ],
    ],
    play(out, chord, at, _beat, bar, rng) {
      const b = 60 / 66;
      const ns = notes(chord);
      tone(out, at(0), midi(ns[0] - 12), b * 3.8, 0.12, PAD, 0.6, 1);
      for (const n of ns) tone(out, at(0), midi(n), b * 3.9, 0.025, PAD, 1, 1);
      // A music box: high, bell-like and gentle.
      const tune = bar % 2 ? [ns[2], ns[1], ns[0], ns[1], ns[2], ns[2]] : [ns[0], ns[1], ns[2], ns[0] + 12, ns[2], ns[1]];
      tune.forEach((n, i) => bellTone(out, at(i * (4 / 6)), midi(n + 24), 1.2, 0.05));
      void rng;
    },
  },
  triumphant: {
    bpm: 116,
    bars: 1,
    chords: [
      [60, MAJ],
      [65, MAJ],
      [67, MAJ],
      [60, MAJ],
    ],
    play(out, chord, at, _beat, bar, rng) {
      const b = 60 / 116;
      const ns = notes(chord);
      for (let i = 0; i < 4; i++) tone(out, at(i), midi(ns[0] - 24), b * 0.8, 0.16, BASS, 0.01, 0.1);
      for (const n of ns) tone(out, at(0), midi(n), b * 3.8, 0.035, STRINGS, 0.08, 0.3);
      // Timpani on the beat, cymbal swells and a brass fanfare.
      kick(out, at(0), 0.55);
      kick(out, at(2), 0.4);
      if (bar % 2) kick(out, at(3.5), 0.3);
      tick(out, at(0), 0.18, rng, 4000, 0.5);
      const fanfare = bar % 2 ? [[0, ns[2] + 12, 1.4], [1.5, ns[1] + 12, 0.4], [2, ns[2] + 12, 1.8]] : [[0, ns[0] + 12, 0.4], [0.5, ns[0] + 12, 0.4], [1, ns[1] + 12, 0.9], [2, ns[2] + 12, 1.8]];
      for (const [t, n, len] of fanfare) tone(out, at(t), midi(n), b * len, 0.08, HORN, 0.03, 0.15);
    },
  },
  festive: {
    bpm: 132,
    bars: 1,
    chords: [
      [60, MAJ],
      [65, MAJ],
      [67, MAJ],
      [60, MAJ],
    ],
    play(out, chord, at, _beat, bar, rng) {
      const b = 60 / 132;
      const ns = notes(chord);
      // Oom-pah bass, sleigh bells on every eighth, and a bright bell tune.
      [ns[0] - 24, ns[2] - 24, ns[0] - 24, ns[2] - 24].forEach((n, i) => tone(out, at(i), midi(n), b * 0.5, 0.18, BASS, 0.005, 0.08));
      for (let i = 0; i < 4; i++) tone(out, at(i + 0.5), midi(ns[1]), b * 0.3, 0.035, PIANO, 0.004, 0.2, 0.3);
      for (let i = 0; i < 8; i++) tick(out, at(i / 2), i % 2 ? 0.06 : 0.1, rng, 6000, 0.09);
      const tune = bar % 2 ? [ns[2], ns[2], ns[2] + 0, ns[1], ns[0], ns[1], ns[2]] : [ns[0], ns[1], ns[2], ns[2], ns[1], ns[0], ns[1]];
      tune.forEach((n, i) => bellTone(out, at(i * 0.5), midi(n + 12), 0.5, 0.06));
    },
  },
  jazzy: {
    bpm: 118,
    bars: 1,
    chords: [
      [62, MIN7],
      [67, [0, 4, 7, 10]],
      [60, MAJ7],
      [57, MIN7],
    ],
    play(out, chord, at, _beat, bar, rng) {
      const b = 60 / 118;
      const ns = notes(chord);
      // A walking bass, a swung ride cymbal and soft piano chords off the beat.
      [ns[0], ns[1], ns[2], ns[1] + 1].forEach((n, i) => tone(out, at(i), midi(n - 24), b * 0.85, 0.2, BASS, 0.01, 0.08));
      for (let i = 0; i < 4; i++) {
        tick(out, at(i), 0.07, rng, 5000, 0.18);
        if (i % 2) tick(out, at(i + 0.66), 0.05, rng, 5000, 0.1);
      }
      const comp = bar % 2 ? [1.66, 3] : [0.66, 2.66];
      for (const t of comp) for (const n of ns.slice(1)) tone(out, at(t), midi(n), b * 0.4, 0.04, PIANO, 0.004, 0.4, 0.5);
      tone(out, at(0), midi(ns[3] + 12), b * 0.9, 0.04, [1, 0.5, 0.2], 0.02, 0.3);
    },
  },
};

const musicCache = new Map<string, Float32Array>();

/** A seamless loop of background music in a mood: a few bars of chords, bass and melody. */
export function musicLoop(mood: Exclude<Music, 'none'>): Float32Array {
  let samples = musicCache.get(mood);
  if (samples) return samples;
  const style = STYLES[mood];
  const beat = 60 / style.bpm;
  const barCount = style.chords.length * style.bars;
  const out = new Float32Array(seconds(barCount * 4 * beat));
  const rng = random(mood.length * 101 + style.bpm);
  for (let bar = 0; bar < barCount; bar++) {
    const chord = style.chords[Math.floor(bar / style.bars)];
    const barStart = bar * 4 * beat;
    style.play(out, chord, (b) => seconds(barStart + b * beat), (bar % style.bars) * 4, bar, rng);
  }
  samples = normalize(out, 0.8);
  musicCache.set(mood, samples);
  return samples;
}
