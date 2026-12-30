import type { Entity, Keyframe, Transform, Vec3 } from './types';

const smoothstep = (t: number) => t * t * (3 - 2 * t);

export function sampleKeys(keys: Keyframe[] | undefined, time: number, fallback: Vec3): Vec3 {
  if (!keys || keys.length === 0) return fallback;
  const first = keys[0];
  const last = keys[keys.length - 1];
  if (time <= first.time) return first.value;
  if (time >= last.time) return last.value;

  let i = 0;
  while (keys[i + 1].time <= time) i++;
  const a = keys[i];
  const b = keys[i + 1];
  if (a.interp === 'step') return a.value;

  const linear = (time - a.time) / (b.time - a.time);
  const t = a.interp === 'ease' ? smoothstep(linear) : linear;
  return [
    a.value[0] + (b.value[0] - a.value[0]) * t,
    a.value[1] + (b.value[1] - a.value[1]) * t,
    a.value[2] + (b.value[2] - a.value[2]) * t,
  ];
}

export function evaluateTransform(entity: Entity, time: number): Transform {
  const { transform, tracks } = entity;
  return {
    position: sampleKeys(tracks.position, time, transform.position),
    rotation: sampleKeys(tracks.rotation, time, transform.rotation),
    scale: sampleKeys(tracks.scale, time, transform.scale),
  };
}
