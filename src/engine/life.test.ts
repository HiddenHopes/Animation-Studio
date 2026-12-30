import { describe, expect, it } from 'vitest';
import { blinkAt, gazeAt, seedOf } from './life';

const sample = (f: (t: number) => number, seconds: number, step = 1 / 120) =>
  Array.from({ length: Math.floor(seconds / step) }, (_, i) => f(i * step));

describe('blinks', () => {
  it('blink every few seconds, fully closing each time', () => {
    const seed = seedOf('ben');
    const values = sample((t) => blinkAt(seed, t), 60);
    let blinks = 0;
    for (let i = 1; i < values.length; i++) if (values[i] >= 0.9 && values[i - 1] < 0.9) blinks++;
    expect(blinks).toBeGreaterThanOrEqual(12);
    expect(blinks).toBeLessThanOrEqual(25);
  });

  it('keeps the eyes open most of the time', () => {
    const seed = seedOf('maya');
    const values = sample((t) => blinkAt(seed, t), 60);
    expect(values.filter((v) => v > 0.1).length / values.length).toBeLessThan(0.1);
  });

  it('are the same every time, and differ between characters', () => {
    const a = sample((t) => blinkAt(seedOf('a'), t), 20);
    expect(sample((t) => blinkAt(seedOf('a'), t), 20)).toEqual(a);
    expect(sample((t) => blinkAt(seedOf('b'), t), 20)).not.toEqual(a);
  });
});

describe('gaze', () => {
  it('stays small and moves in quick darts', () => {
    const seed = seedOf('zoe');
    const values = sample((t) => gazeAt(seed, t)[0], 30);
    expect(Math.max(...values.map(Math.abs))).toBeLessThanOrEqual(0.18);
    let moving = 0;
    for (let i = 1; i < values.length; i++) if (Math.abs(values[i] - values[i - 1]) > 1e-6) moving++;
    expect(moving / values.length).toBeLessThan(0.1);
    expect(moving).toBeGreaterThan(0);
  });
});
