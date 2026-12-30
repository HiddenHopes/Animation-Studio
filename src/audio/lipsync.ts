import type { LipSync, Viseme } from '../engine/types';

const FFT_SIZE = 1024;
/** Frequency bands (Hz) that roughly separate vowel formants. */
const BANDS: [number, number][] = [
  [200, 700],
  [700, 1200],
  [1200, 2200],
  [2200, 4500],
];
/** Fraction of the loud reference level below which the mouth stays closed. */
const NOISE_GATE = 0.15;
const ATTACK = 0.6;
const RELEASE = 0.3;

/** In-place iterative radix-2 FFT. */
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(angle * k);
        const wi = Math.sin(angle * k);
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * wr - im[b] * wi;
        const ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}

/** Picks a mouth shape from how the voice's energy is spread across the vowel bands. */
export function classifyVowel(bands: number[]): Viseme {
  const total = bands.reduce((a, b) => a + b, 0) || 1;
  const [low, lowMid, highMid, high] = bands.map((b) => b / total);
  if (highMid + high > 0.5) return high > highMid ? 'ee' : 'ih';
  if (low > 0.7) return 'ou';
  if (lowMid > 0.3) return 'aa';
  if (low > 0.5) return 'oh';
  return 'aa';
}

/**
 * Works out mouth movement from speech: loudness drives how open the mouth is, and the spectrum
 * picks the shape. Approximate, but it needs no transcript and works for any language.
 */
export function analyzeLipSync(samples: Float32Array, sampleRate: number, rate = 30): LipSync {
  const hop = sampleRate / rate;
  const frames = Math.max(1, Math.ceil(samples.length / hop));
  const binHz = sampleRate / FFT_SIZE;
  const window = Float64Array.from({ length: FFT_SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  const loudness = new Float64Array(frames);
  const rawShapes: Viseme[] = [];

  for (let f = 0; f < frames; f++) {
    const begin = Math.round(f * hop + hop / 2) - FFT_SIZE / 2;
    let energy = 0;
    for (let k = 0; k < FFT_SIZE; k++) {
      const s = begin + k >= 0 && begin + k < samples.length ? samples[begin + k] : 0;
      energy += s * s;
      re[k] = s * window[k];
      im[k] = 0;
    }
    loudness[f] = Math.sqrt(energy / FFT_SIZE);
    fft(re, im);
    const bands = BANDS.map(([lo, hi]) => {
      let sum = 0;
      for (let k = Math.ceil(lo / binHz); k < Math.min(hi / binHz, FFT_SIZE / 2); k++) sum += re[k] * re[k] + im[k] * im[k];
      return sum;
    });
    rawShapes.push(classifyVowel(bands));
  }

  // Normalise against a loud-but-typical level so quiet and loud recordings both animate well.
  const sorted = Array.from(loudness).sort((a, b) => a - b);
  const reference = sorted[Math.floor(0.95 * (sorted.length - 1))];
  const gate = reference * NOISE_GATE;

  const open: number[] = [];
  const shape: Viseme[] = [];
  let current = 0;
  let lastShape: Viseme = 'aa';
  for (let f = 0; f < frames; f++) {
    const target = reference > 1e-4 ? Math.pow(Math.min(Math.max((loudness[f] - gate) / (reference - gate), 0), 1), 0.7) : 0;
    current += (target - current) * (target > current ? ATTACK : RELEASE);
    if (target > 0) lastShape = rawShapes[f];
    open.push(Math.round(current * 100) / 100);
    shape.push(lastShape);
  }
  return { rate, open, shape };
}
