import * as THREE from 'three';
import { OUTPUT_ASPECT } from './shots';

/**
 * The 2D style's stage, seen from the front through a long lens far away: hardly any perspective
 * (things further back are only a little smaller, as in a drawn cartoon), a horizon with the sky above
 * it, and the ground as a strip along the bottom on which characters further back stand higher up.
 */
export const FLAT_FOV = 14;
/** How far it looks down. */
export const FLAT_TILT = (4 * Math.PI) / 180;
/** Lighting of the 2D style, relative to 3D: mostly even light and a weak sun. */
export const FLAT_LIGHT = { ambient: 1.9, sun: 0.4 };

/** The way the flat camera looks: forward (towards -Z) and a little down. */
export const flatDirection = (): THREE.Vector3 => new THREE.Vector3(0, -Math.sin(FLAT_TILT), -Math.cos(FLAT_TILT));

/**
 * Sets `out` to frame what `shot` frames, flat and from the front: it looks at the same point, at the
 * distance of the nearest subject in view (else 6 m), and shows as much height as the shot does there.
 */
export function flatCamera(shot: THREE.PerspectiveCamera, subjects: THREE.Vector3[], out: THREE.PerspectiveCamera): THREE.PerspectiveCamera {
  const { focus, height } = shotFraming(shot, subjects);
  return frameFlat(out, focus, height, OUTPUT_ASPECT);
}

/** What a 3D shot frames: the point it looks at (at the nearest subject in view, else 6 m) and how many metres tall the picture is there. */
export function shotFraming(shot: THREE.PerspectiveCamera, subjects: THREE.Vector3[]): { focus: THREE.Vector3; height: number } {
  const from = shot.getWorldPosition(new THREE.Vector3());
  const ahead = shot.getWorldDirection(new THREE.Vector3());
  const halfFov = (shot.fov * Math.PI) / 360;
  let distance = Infinity;
  for (const s of subjects) {
    const to = s.clone().sub(from);
    const along = to.dot(ahead);
    if (along < 0.5) continue;
    // Within the picture (a little beyond, so someone at the edge still counts).
    if (to.clone().sub(ahead.clone().multiplyScalar(along)).length() > along * Math.tan(halfFov) * OUTPUT_ASPECT * 1.1) continue;
    distance = Math.min(distance, along);
  }
  if (!Number.isFinite(distance)) distance = 6;
  const focus = from.clone().add(ahead.multiplyScalar(distance));
  // The ground under the subject stays in the picture.
  focus.y = Math.max(focus.y, 0.6);
  return { focus, height: Math.max(1.2, 2 * distance * Math.tan(halfFov)) };
}

/** How far back the flat camera stands to show `height` metres at its focus. */
export const flatDistance = (height: number) => height / 2 / Math.tan((FLAT_FOV * Math.PI) / 360);

/** Points `camera` at `focus`, flat and from the front, showing `height` metres there, at `aspect`. */
export function frameFlat(camera: THREE.PerspectiveCamera, focus: THREE.Vector3, height: number, aspect: number): THREE.PerspectiveCamera {
  const distance = flatDistance(height);
  camera.fov = FLAT_FOV;
  camera.aspect = aspect;
  camera.near = Math.max(0.1, distance * 0.2);
  camera.far = distance + 400;
  camera.position.copy(focus).addScaledVector(flatDirection(), -distance);
  camera.rotation.set(-FLAT_TILT, 0, 0);
  // What it looks at, for leaving out scenery in front of it and fading far ink lines.
  camera.userData.focusZ = focus.z;
  camera.userData.focusDistance = distance;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return camera;
}
