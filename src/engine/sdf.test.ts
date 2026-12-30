import { describe, expect, it } from 'vitest';
import { fieldAt, meshSolids, traceSurface, type Solid } from './sdf';

const ball: Solid = { kind: 'ellipsoid', at: [0, 0, 0], r: [0.1, 0.1, 0.1], blend: 0.01, colour: 0, bone: 0 };
const stick: Solid = { kind: 'capsule', at: [0, 0, 0], to: [0.3, 0, 0], r: [0.04, 0.03, 0], blend: 0.02, colour: 1, bone: 1 };

describe('sculpted shapes', () => {
  it('measures distance to a ball and a tapered capsule', () => {
    expect(fieldAt([ball], 0.2, 0, 0)).toBeCloseTo(0.1, 3);
    expect(fieldAt([stick], 0.15, 0.1, 0)).toBeCloseTo(0.1 - 0.035, 2);
  });

  it('meshes a closed surface facing outwards, with smooth normals and skin weights', () => {
    const mesh = meshSolids([ball, stick], 0.01, 2);
    const { positions: p, normals: n, index } = mesh;
    expect(index.length).toBeGreaterThan(300);
    let outward = 0;
    for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = [index[t], index[t + 1], index[t + 2]];
      const u = [p[3 * b] - p[3 * a], p[3 * b + 1] - p[3 * a + 1], p[3 * b + 2] - p[3 * a + 2]];
      const v = [p[3 * c] - p[3 * a], p[3 * c + 1] - p[3 * a + 1], p[3 * c + 2] - p[3 * a + 2]];
      const face = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      if (face[0] * n[3 * a] + face[1] * n[3 * a + 1] + face[2] * n[3 * a + 2] > 0) outward++;
    }
    // Triangles wind counter-clockwise seen from outside, the way three.js draws front faces.
    expect(outward / (index.length / 3)).toBeGreaterThan(0.95);
    // The tip of the stick moves with its own bone; the middle of the ball with the other.
    let tip = -1;
    for (let i = 0; i < p.length / 3; i++) if (tip < 0 || p[3 * i] > p[3 * tip]) tip = i;
    expect(mesh.skinIndex[4 * tip]).toBe(1);
    expect(mesh.skinWeight[4 * tip]).toBeGreaterThan(0.9);
    expect(mesh.colour[tip]).toBe(1);
  });

  it('finds the surface along a ray', () => {
    const hit = traceSurface([ball], [0, 0, 0], [0, 0, 1])!;
    expect(hit.point[2]).toBeCloseTo(0.1, 3);
    expect(hit.normal[2]).toBeCloseTo(1, 2);
  });
});

describe('rotated ellipsoids', () => {
  it('turn the way their rotation says', async () => {
    const THREE = await import('three');
    const { ADULT, Figure } = await import('./figure');
    const fig = new Figure(ADULT, '#888888');
    const material = new THREE.MeshStandardMaterial();
    // A long ellipsoid along Y, tipped back by -0.5 rad about X: its top leans towards -Z.
    fig.ellipsoid('head', [0, 0, 0], [0.05, 0.4, 0.05], material, { rotation: [-0.5, 0, 0] });
    const lean = new THREE.Vector3(0, 1, 0).applyEuler(new THREE.Euler(-0.5, 0, 0));
    expect(lean.z).toBeLessThan(0);
    const hit = fig.surface('head', [0, 0, 0], [lean.x, lean.y, lean.z]);
    expect(hit).not.toBeNull();
    expect(Math.hypot(...hit!.position)).toBeGreaterThan(0.35);
  });
});
