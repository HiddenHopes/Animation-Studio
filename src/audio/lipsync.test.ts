import { describe, expect, it } from 'vitest';
import { analyzeLipSync } from './lipsync';

const RATE = 24000;

function tone(seconds: number, ...freqs: number[]): Float32Array {
  return Float32Array.from({ length: seconds * RATE }, (_, i) =>
    freqs.reduce((sum, f) => sum + 0.3 * Math.sin((2 * Math.PI * f * i) / RATE), 0),
  );
}

const silence = (seconds: number) => new Float32Array(seconds * RATE);

function concat(...parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

const middleShape = (samples: Float32Array) => {
  const { shape } = analyzeLipSync(samples, RATE);
  return shape[Math.floor(shape.length / 2)];
};

describe('analyzeLipSync', () => {
  it('keeps the mouth closed for silence', () => {
    const result = analyzeLipSync(silence(1), RATE);
    expect(result.open.length).toBe(30);
    expect(result.open.every((v) => v === 0)).toBe(true);
  });

  it('opens the mouth while sound plays and closes it after', () => {
    const { open } = analyzeLipSync(concat(silence(0.5), tone(1, 950), silence(1)), RATE);
    expect(open[5]).toBe(0);
    expect(open[30]).toBeGreaterThan(0.8);
    expect(open.at(-1)).toBeLessThan(0.05);
  });

  it('maps low energy to a rounded mouth and high energy to a wide one', () => {
    expect(middleShape(tone(1, 300))).toBe('ou');
    expect(middleShape(tone(1, 950))).toBe('aa');
    expect(middleShape(tone(1, 1600))).toBe('ih');
    expect(middleShape(tone(1, 3000))).toBe('ee');
  });
});
