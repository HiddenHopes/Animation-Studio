import type { Interpolation, Keyframe, Vec3 } from './types';

const EPSILON = 1e-4;
const sameTime = (a: number, b: number) => Math.abs(a - b) < EPSILON;
const byTime = (a: Keyframe, b: Keyframe) => a.time - b.time;

export function keyAt(keys: Keyframe[] | undefined, time: number): Keyframe | undefined {
  return keys?.find((k) => sameTime(k.time, time));
}

export function upsertKey(
  keys: Keyframe[] | undefined,
  time: number,
  value: Vec3,
  interp: Interpolation = 'ease',
): Keyframe[] {
  const existing = keyAt(keys, time);
  const rest = (keys ?? []).filter((k) => k !== existing);
  return [...rest, { time, value, interp: existing?.interp ?? interp }].sort(byTime);
}

export function removeKey(keys: Keyframe[] | undefined, time: number): Keyframe[] {
  return (keys ?? []).filter((k) => !sameTime(k.time, time));
}

/** Moves the key at `from` to `to`, replacing any key already at `to`. */
export function moveKey(keys: Keyframe[] | undefined, from: number, to: number): Keyframe[] {
  const moving = keyAt(keys, from);
  if (!moving) return keys ?? [];
  const rest = (keys ?? []).filter((k) => k !== moving && !sameTime(k.time, to));
  return [...rest, { ...moving, time: to }].sort(byTime);
}
