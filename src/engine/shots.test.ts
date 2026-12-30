import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createCamera, createDefaultProject, lookAtRotation, normalizeProject } from './project';
import { activeCameraId, shotSpans } from './shots';
import type { Scene } from './types';

function sceneWith(shots: Scene['shots'], cameraCount = 2): Scene {
  const cameras = Array.from({ length: cameraCount }, (_, i) => ({ ...createCamera(`C${i}`, [0, 0, 0], [0, 0, 0]), id: `c${i}` }));
  return { duration: 10, fps: 30, entities: cameras, shots, narration: [] };
}

describe('activeCameraId', () => {
  it('follows the cut list', () => {
    const scene = sceneWith([
      { id: 's2', cameraId: 'c1', start: 4 },
      { id: 's1', cameraId: 'c0', start: 0 },
    ]);
    expect(activeCameraId(scene, 0)).toBe('c0');
    expect(activeCameraId(scene, 3.99)).toBe('c0');
    expect(activeCameraId(scene, 4)).toBe('c1');
  });

  it('uses the first shot before the first cut', () => {
    expect(activeCameraId(sceneWith([{ id: 's', cameraId: 'c1', start: 2 }]), 1)).toBe('c1');
  });

  it('falls back to the first camera, then to none', () => {
    expect(activeCameraId(sceneWith([]), 5)).toBe('c0');
    expect(activeCameraId(sceneWith([], 0), 5)).toBeNull();
  });

  it('ignores shots whose camera was deleted', () => {
    expect(activeCameraId(sceneWith([{ id: 's', cameraId: 'gone', start: 0 }]), 1)).toBe('c0');
  });
});

describe('shotSpans', () => {
  it('runs each shot until the next cut or the end', () => {
    const spans = shotSpans(sceneWith([
      { id: 'a', cameraId: 'c0', start: 0 },
      { id: 'b', cameraId: 'c1', start: 6 },
    ]));
    expect(spans.map((s) => [s.shot.id, s.end])).toEqual([
      ['a', 6],
      ['b', 10],
    ]);
  });
});

describe('cameras in projects', () => {
  it('points a camera at its target', () => {
    const [x, y, z] = lookAtRotation([0, 0, 5], [0, 0, 0]);
    const forward = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(...[x, y, z].map(THREE.MathUtils.degToRad)));
    expect(forward.z).toBeCloseTo(-1);

    const [a, b, c] = lookAtRotation([5, 3, 9], [0, 1, 0]);
    const dir = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(...[a, b, c].map(THREE.MathUtils.degToRad)));
    const expected = new THREE.Vector3(-5, -2, -9).normalize();
    expect(dir.distanceTo(expected)).toBeLessThan(1e-3);
  });

  it('gives older projects an empty shot list', () => {
    const project = createDefaultProject();
    const old = { ...project, scene: { ...project.scene, shots: undefined } } as never;
    expect(normalizeProject(old).scene.shots).toEqual([]);
  });

  it('default project cuts between its cameras', () => {
    const { scene } = createDefaultProject();
    expect(activeCameraId(scene, 1)).not.toBe(activeCameraId(scene, 3));
  });
});
