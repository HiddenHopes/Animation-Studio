import { describe, expect, it } from 'vitest';
import { sampleKeys } from './evaluate';
import { moveKey, removeKey, upsertKey } from './keyframes';
import { formatTime, snapToFrame } from './time';
import type { Keyframe } from './types';

const keys: Keyframe[] = [
  { time: 0, value: [0, 0, 0], interp: 'linear' },
  { time: 2, value: [10, 0, 0], interp: 'step' },
  { time: 4, value: [20, 0, 0], interp: 'ease' },
];

describe('sampleKeys', () => {
  it('uses the fallback when there are no keys', () => {
    expect(sampleKeys([], 1, [5, 5, 5])).toEqual([5, 5, 5]);
  });

  it('holds the first and last values outside the key range', () => {
    expect(sampleKeys(keys, -1, [9, 9, 9])).toEqual([0, 0, 0]);
    expect(sampleKeys(keys, 10, [9, 9, 9])).toEqual([20, 0, 0]);
  });

  it('interpolates linearly', () => {
    expect(sampleKeys(keys, 1, [0, 0, 0])).toEqual([5, 0, 0]);
  });

  it('holds the value on step segments', () => {
    expect(sampleKeys(keys, 3.9, [0, 0, 0])).toEqual([10, 0, 0]);
  });

  it('lands exactly on a key', () => {
    expect(sampleKeys(keys, 2, [0, 0, 0])).toEqual([10, 0, 0]);
  });
});

describe('keyframe editing', () => {
  it('inserts keys in time order and replaces keys at the same time', () => {
    let k = upsertKey(undefined, 2, [1, 1, 1]);
    k = upsertKey(k, 1, [0, 0, 0]);
    k = upsertKey(k, 2, [2, 2, 2]);
    expect(k.map((x) => x.time)).toEqual([1, 2]);
    expect(k[1].value).toEqual([2, 2, 2]);
  });

  it('removes a key', () => {
    expect(removeKey(keys, 2).map((x) => x.time)).toEqual([0, 4]);
  });

  it('moves a key and overwrites one at the destination', () => {
    const moved = moveKey(keys, 0, 4);
    expect(moved.map((x) => x.time)).toEqual([2, 4]);
    expect(moved[1].value).toEqual([0, 0, 0]);
  });
});

describe('time helpers', () => {
  it('snaps to the nearest frame', () => {
    expect(snapToFrame(1.01, 30)).toBeCloseTo(1);
  });

  it('formats as minutes:seconds:frames', () => {
    expect(formatTime(61.5, 30)).toBe('01:01:15');
  });
});
