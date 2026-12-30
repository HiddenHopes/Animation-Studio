import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { clearBackground } from './cutout';
import { isDrawing } from './images2d';
import { standPose } from './pose';
import { BONES, JOINTS, JOINT_INDEX, aimLimbs, boneMotion, buildSkin, guessRig, isRig, poseSkin, type Point } from './rig2d';

const W = 100;
const H = 140;

/** A stick figure like a child's drawing: a ring for a head, lines for the rest. */
function stickFigure(): Uint8Array {
  const mask = new Uint8Array(W * H);
  const dot = (x: number, y: number) => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const px = Math.round(x + dx);
      const py = Math.round(y + dy);
      if (px >= 0 && py >= 0 && px < W && py < H) mask[py * W + px] = 1;
    }
  };
  const line = (a: Point, b: Point) => {
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2);
    for (let i = 0; i <= n; i++) dot(a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n);
  };
  for (let t = 0; t < 360; t += 2) dot(50 + 10 * Math.cos((t * Math.PI) / 180), 18 + 10 * Math.sin((t * Math.PI) / 180));
  line([50, 28], [50, 80]);
  line([50, 42], [30, 58]);
  line([30, 58], [18, 74]);
  line([50, 42], [70, 58]);
  line([70, 58], [82, 74]);
  line([50, 80], [40, 105]);
  line([40, 105], [35, 132]);
  line([50, 80], [60, 105]);
  line([60, 105], [65, 132]);
  return mask;
}

const px = (p: Point): Point => [p[0] * W, p[1] * H];
const near = (p: Point, q: Point, within: number) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= within;

describe('guessing the joints', () => {
  const rig = guessRig(stickFigure(), W, H);
  const j = (name: keyof typeof rig.joints) => px(rig.joints[name]);

  it('finds the head, hips, hands and feet of a stick figure', () => {
    expect(isRig(rig)).toBe(true);
    expect(near(j('head'), [50, 18], 5)).toBe(true);
    expect(near(j('pelvis'), [50, 80], 7)).toBe(true);
    expect(near(j('handA'), [18, 74], 4)).toBe(true);
    expect(near(j('handB'), [82, 74], 4)).toBe(true);
    expect(near(j('footA'), [35, 132], 4)).toBe(true);
    expect(near(j('footB'), [65, 132], 4)).toBe(true);
  });

  it('puts elbows and knees partway along the limbs', () => {
    expect(near(j('elbowA'), [30, 58], 8)).toBe(true);
    expect(near(j('elbowB'), [70, 58], 8)).toBe(true);
    expect(near(j('kneeA'), [40, 105], 8)).toBe(true);
    expect(near(j('kneeB'), [60, 105], 8)).toBe(true);
    expect(j('neck')[1]).toBeGreaterThan(26);
    expect(j('neck')[1]).toBeLessThan(45);
  });

  it('places every joint by proportion on a shape with no limbs', () => {
    const blob = new Uint8Array(W * H);
    for (let y = 20; y < 120; y++) for (let x = 30; x < 70; x++) blob[y * W + x] = 1;
    const guess = guessRig(blob, W, H);
    expect(isRig(guess)).toBe(true);
    for (const name of JOINTS) {
      const [x, y] = px(guess.joints[name]);
      expect(x).toBeGreaterThanOrEqual(10);
      expect(x).toBeLessThanOrEqual(90);
      expect(y).toBeGreaterThanOrEqual(15);
      expect(y).toBeLessThanOrEqual(125);
    }
  });
});

describe('bending the drawing', () => {
  const drawing = { width: W, height: H, bounds: [10, 5, 90, 135] as [number, number, number, number], size: 1.6 };
  const rig = guessRig(stickFigure(), W, H);
  const skin = buildSkin(rig, drawing, 40);
  const positions = new Float32Array((skin.rest.length / 2) * 3);
  const posed = new Float32Array(JOINTS.length * 2);
  const still = () => ({ angles: new Float32Array(BONES.length), lengths: new Float32Array(BONES.length).fill(1) });

  it('leaves the drawing as drawn when no bone turns', () => {
    const { angles, lengths } = still();
    poseSkin(skin, angles, lengths, positions, posed);
    for (let v = 0; v < skin.rest.length / 2; v++) {
      expect(positions[v * 3]).toBeCloseTo(skin.rest[v * 2], 5);
      expect(positions[v * 3 + 1]).toBeCloseTo(skin.rest[v * 2 + 1], 5);
    }
    for (let i = 0; i < posed.length; i++) expect(posed[i]).toBeCloseTo(skin.joints[i], 5);
  });

  it('turns a forearm about its elbow, carrying the hand and leaving the rest', () => {
    const { angles, lengths } = still();
    angles[BONES.findIndex((b) => b.to === 'handA')] = Math.PI / 2;
    poseSkin(skin, angles, lengths, positions, posed);
    const e = JOINT_INDEX.elbowA * 2;
    const h = JOINT_INDEX.handA * 2;
    expect(posed[e]).toBeCloseTo(skin.joints[e], 5);
    expect(Math.hypot(posed[h] - skin.joints[h], posed[h + 1] - skin.joints[h + 1])).toBeGreaterThan(0.1);
    // The forearm keeps its length.
    const before = Math.hypot(skin.joints[h] - skin.joints[e], skin.joints[h + 1] - skin.joints[e + 1]);
    const after = Math.hypot(posed[h] - posed[e], posed[h + 1] - posed[e + 1]);
    expect(after).toBeCloseTo(before, 4);
    const f = JOINT_INDEX.footB * 2;
    expect(posed[f]).toBeCloseTo(skin.joints[f], 5);
  });

  it('aims a limb drawn held out where the body points it on a big move, and sways it on a small one', () => {
    const i = BONES.findIndex((b) => b.to === 'elbowA');
    const s = JOINT_INDEX.shoulderA * 2;
    const e = JOINT_INDEX.elbowA * 2;
    const drawn = Math.atan2(skin.joints[e + 1] - skin.joints[s + 1], skin.joints[e] - skin.joints[s]);
    const targets = new Float32Array(BONES.length).fill(NaN);
    const angles = new Float32Array(BONES.length);
    // A wave: the body's arm turns from hanging down to straight up.
    angles[i] = -Math.PI * 0.9;
    targets[i] = Math.PI / 2;
    aimLimbs(skin, angles, targets, false);
    expect(Math.cos(drawn + angles[i] - Math.PI / 2)).toBeGreaterThan(0.99);
    // A walk's swing keeps the drawn angle, turned a little.
    angles[i] = 0.2;
    aimLimbs(skin, angles, targets, false);
    expect(angles[i]).toBeCloseTo(0.2, 5);
  });

  it('carries the lower leg with the thigh', () => {
    const { angles, lengths } = still();
    angles[BONES.findIndex((b) => b.to === 'kneeB')] = 0.5;
    poseSkin(skin, angles, lengths, positions, posed);
    const f = JOINT_INDEX.footB * 2;
    expect(Math.abs(posed[f] - skin.joints[f])).toBeGreaterThan(0.05);
  });
});

describe('reading the 3D pose', () => {
  const rest = standPose('person');
  const turn = new THREE.Quaternion();
  const right = new THREE.Vector3(1, 0, 0);
  const up = new THREE.Vector3(0, 1, 0);
  const angles = new Float32Array(BONES.length);
  const lengths = new Float32Array(BONES.length);

  it('does not move a drawing that stands as drawn', () => {
    boneMotion(rest, rest, turn, right, up, angles, lengths);
    for (let i = 0; i < BONES.length; i++) {
      expect(angles[i]).toBeCloseTo(0, 5);
      expect(lengths[i]).toBeCloseTo(1, 5);
    }
  });

  it('lifts the drawn arm when the body raises its arm sideways, seen from the front', () => {
    const pose = { rotations: new Map(rest.rotations), hips: rest.hips.clone() };
    // The left arm straight out to the side: the T-pose.
    pose.rotations.set('leftUpperArm', new THREE.Quaternion());
    boneMotion(pose, rest, turn, right, up, angles, lengths);
    const upperB = BONES.findIndex((b) => b.to === 'elbowB');
    // On the picture's right, an arm hanging down turns counter-clockwise to point right.
    expect(angles[upperB]).toBeGreaterThan(0.8);
    expect(lengths[upperB]).toBeGreaterThan(0.9);
  });

  it('swings the legs across the screen when walking past the camera', () => {
    const pose = { rotations: new Map(rest.rotations), hips: rest.hips.clone() };
    pose.rotations.set('rightUpperLeg', new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.5, 0, 0)));
    // Facing right on screen: turned a quarter about up.
    const side = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    boneMotion(pose, rest, side, right, up, angles, lengths);
    expect(Math.abs(angles[BONES.findIndex((b) => b.to === 'kneeA')])).toBeGreaterThan(0.3);
  });
});

describe('keeping a skeleton in a file', () => {
  it('accepts a drawing with a skeleton and refuses a damaged one', () => {
    const rig = guessRig(stickFigure(), W, H);
    const drawing = { width: W, height: H, bounds: [0, 0, W, H], facing: 'front', size: 1.6, rig };
    expect(isDrawing(JSON.parse(JSON.stringify(drawing)))).toBe(true);
    expect(isDrawing({ ...drawing, rig: { joints: { ...rig.joints, head: ['x', 1] } } })).toBe(false);
    expect(isDrawing({ ...drawing, rig: { joints: {} } })).toBe(false);
  });
});

describe('cutting out a drawing', () => {
  const picture = (w: number, h: number, paint: (x: number, y: number) => [number, number, number, number]) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(paint(x, y), (y * w + x) * 4);
    return data;
  };

  it('clears white paper but keeps white inside an outline', () => {
    // A black ring on white: outside clears, inside stays.
    const data = picture(40, 40, (x, y) => {
      const r = Math.hypot(x - 20, y - 20);
      return r > 10 && r < 13 ? [0, 0, 0, 255] : [255, 255, 255, 255];
    });
    expect(clearBackground(data, 40, 40)).toBe(true);
    expect(data[(1 * 40 + 1) * 4 + 3]).toBe(0);
    expect(data[(20 * 40 + 20) * 4 + 3]).toBe(255);
    expect(data[(20 * 40 + 8) * 4 + 3]).toBe(255);
  });

  it('leaves a picture that is already see-through, or a photo', () => {
    const clear = picture(20, 20, () => [0, 0, 0, 0]);
    expect(clearBackground(clear, 20, 20)).toBe(false);
    let seed = 1;
    const noise = () => (seed = (seed * 16807) % 2147483647) % 256;
    const photo = picture(20, 20, () => [noise(), noise(), noise(), 255]);
    expect(clearBackground(photo, 20, 20)).toBe(false);
  });
});
