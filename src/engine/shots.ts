import type { Scene, Shot } from './types';

/** The finished video is 16:9; shot views and exports use this frame. */
export const OUTPUT_ASPECT = 16 / 9;

/** Shots whose camera still exists, in time order. */
export function orderedShots(scene: Scene): Shot[] {
  const cameraIds = new Set(scene.entities.filter((e) => e.kind === 'camera').map((e) => e.id));
  return scene.shots.filter((s) => cameraIds.has(s.cameraId)).sort((a, b) => a.start - b.start);
}

/**
 * The camera that is filming at `time`. Before the first cut the first shot's camera is used; with
 * no shots at all, the first camera in the scene; with no cameras, null.
 */
export function activeCameraId(scene: Scene, time: number): string | null {
  const shots = orderedShots(scene);
  let current = shots[0];
  for (const shot of shots) if (shot.start <= time) current = shot;
  return current?.cameraId ?? scene.entities.find((e) => e.kind === 'camera')?.id ?? null;
}

/** Each shot with the time it ends, for drawing the shot lane. */
export function shotSpans(scene: Scene): { shot: Shot; end: number }[] {
  const shots = orderedShots(scene);
  return shots.map((shot, i) => ({ shot, end: shots[i + 1]?.start ?? scene.duration }));
}
