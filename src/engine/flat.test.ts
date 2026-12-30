import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FLAT_FOV, flatCamera, frameFlat } from './flat';
import { OUTPUT_ASPECT } from './shots';

const onScreen = (camera: THREE.Camera, p: THREE.Vector3) => p.clone().project(camera);

describe('the 2D camera', () => {
  it('looks at its focus from the front, through a long lens, showing the height asked for', () => {
    const camera = frameFlat(new THREE.PerspectiveCamera(), new THREE.Vector3(2, 1, -1), 6, OUTPUT_ASPECT);
    expect(camera.fov).toBe(FLAT_FOV);
    const centre = onScreen(camera, new THREE.Vector3(2, 1, -1));
    expect(Math.abs(centre.x)).toBeLessThan(1e-6);
    expect(Math.abs(centre.y)).toBeLessThan(1e-6);
    // 3 m above the focus is the top of the picture.
    expect(onScreen(camera, new THREE.Vector3(2, 4, -1)).y).toBeCloseTo(1, 1);
    // From the front: it looks along -Z, a little down.
    const ahead = camera.getWorldDirection(new THREE.Vector3());
    expect(ahead.z).toBeLessThan(-0.99);
    expect(ahead.x).toBeCloseTo(0, 6);
  });

  it('hardly shrinks things further back, as a drawing would', () => {
    const camera = frameFlat(new THREE.PerspectiveCamera(), new THREE.Vector3(0, 1, 0), 6, OUTPUT_ASPECT);
    const tall = (z: number) => onScreen(camera, new THREE.Vector3(0, 1.7, z)).y - onScreen(camera, new THREE.Vector3(0, 0, z)).y;
    expect(tall(-3) / tall(0)).toBeGreaterThan(0.88);
  });

  it('frames what a 3D shot frames: the subject it looks at, as big', () => {
    const shot = new THREE.PerspectiveCamera(45, OUTPUT_ASPECT);
    shot.position.set(4, 1.6, 4);
    shot.lookAt(1, 1, 0);
    shot.updateMatrixWorld(true);
    const subject = new THREE.Vector3(1, 1, 0);
    const flat = flatCamera(shot, [subject], new THREE.PerspectiveCamera());
    const p = onScreen(flat, subject);
    expect(Math.abs(p.x)).toBeLessThan(0.05);
    expect(Math.abs(p.y)).toBeLessThan(0.05);
    const distance = shot.position.distanceTo(subject);
    const shown = 2 * distance * Math.tan((45 * Math.PI) / 360);
    expect(onScreen(flat, subject.clone().setY(1 + shown / 2)).y).toBeCloseTo(1, 1);
  });
});
