import * as THREE from 'three';
import type { CharacterPose } from './pose';
import type { HumanBone } from './types';

/**
 * A skeleton for a 2D drawing, so its arms, legs and head bend: joints placed on the picture (guessed
 * from its shape, then moved by the user), a fine mesh over the picture tied to the bones between
 * them, and each bone turned the way the matching bone of a 3D body turns, as the camera sees it.
 * So a drawing plays the whole motion library (walking, waving, sitting, pointing) from one picture.
 */

/** "A" is the limb on the picture's left, "B" the one on its right. */
export const JOINTS = ['head', 'neck', 'pelvis', 'shoulderA', 'elbowA', 'handA', 'shoulderB', 'elbowB', 'handB', 'hipA', 'kneeA', 'footA', 'hipB', 'kneeB', 'footB'] as const;
export type Joint = (typeof JOINTS)[number];
/** A place on the picture, as fractions of its width (from the left) and height (from the top). */
export type Point = [number, number];

export interface Rig2D {
  joints: Record<Joint, Point>;
  /** The joints are kept, but the drawing moves as one piece. */
  off?: boolean;
}

export const JOINT_NAMES: Record<Joint, string> = {
  head: 'Head',
  neck: 'Neck',
  pelvis: 'Hips',
  shoulderA: 'Shoulder (left in the picture)',
  elbowA: 'Elbow (left)',
  handA: 'Hand (left)',
  shoulderB: 'Shoulder (right in the picture)',
  elbowB: 'Elbow (right)',
  handB: 'Hand (right)',
  hipA: 'Hip (left)',
  kneeA: 'Knee (left)',
  footA: 'Foot (left)',
  hipB: 'Hip (right)',
  kneeB: 'Knee (right)',
  footB: 'Foot (right)',
};

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function isRig(r: unknown): r is Rig2D {
  const o = r as Rig2D;
  return (
    !!o &&
    typeof o.joints === 'object' &&
    o.joints !== null &&
    JOINTS.every((j) => Array.isArray(o.joints[j]) && o.joints[j].length === 2 && o.joints[j].every(finite)) &&
    (o.off === undefined || typeof o.off === 'boolean')
  );
}

interface BoneDef {
  from: Joint;
  to: Joint;
  /** Index of the bone it hangs on; -1 for one that hangs on the hips, which do not turn. */
  parent: number;
  /** The 3D bone it follows, and that bone's direction at rest (T-pose, the character's left is +X). */
  follows: HumanBone;
  along: [number, number, number];
}

/** The picture's left limbs follow the character's right ones: a drawing seen from the front. */
export const BONES: BoneDef[] = [
  { from: 'pelvis', to: 'neck', parent: -1, follows: 'chest', along: [0, 1, 0] },
  { from: 'neck', to: 'head', parent: 0, follows: 'head', along: [0, 1, 0] },
  { from: 'shoulderA', to: 'elbowA', parent: 0, follows: 'rightUpperArm', along: [-1, 0, 0] },
  { from: 'elbowA', to: 'handA', parent: 2, follows: 'rightLowerArm', along: [-1, 0, 0] },
  { from: 'shoulderB', to: 'elbowB', parent: 0, follows: 'leftUpperArm', along: [1, 0, 0] },
  { from: 'elbowB', to: 'handB', parent: 4, follows: 'leftLowerArm', along: [1, 0, 0] },
  { from: 'hipA', to: 'kneeA', parent: -1, follows: 'rightUpperLeg', along: [0, -1, 0] },
  { from: 'kneeA', to: 'footA', parent: 6, follows: 'rightLowerLeg', along: [0, -1, 0] },
  { from: 'hipB', to: 'kneeB', parent: -1, follows: 'leftUpperLeg', along: [0, -1, 0] },
  { from: 'kneeB', to: 'footB', parent: 8, follows: 'leftLowerLeg', along: [0, -1, 0] },
];

/** Which bone carries each joint: the bone ending there, or (shoulders) the body; -1 for the hips. */
const CARRIED_BY: number[] = JOINTS.map((joint) => {
  const ending = BONES.findIndex((b) => b.to === joint);
  if (ending >= 0) return ending;
  const starting = BONES.find((b) => b.from === joint);
  return starting ? starting.parent : -1;
});
const jointIndex = (j: Joint) => JOINTS.indexOf(j);

// ---------------------------------------------------------------------------------------------
// How the 3D pose looks from the camera.

const IDENTITY = new THREE.Quaternion();
const worldOf = new Map<HumanBone, THREE.Quaternion>();
const scratch = new THREE.Vector3();

/** Each bone's turn in the character's space (parents' turns included). */
function worldRotations(pose: CharacterPose, out: Map<HumanBone, THREE.Quaternion>) {
  const local = (b: HumanBone) => pose.rotations.get(b) ?? IDENTITY;
  const set = (b: HumanBone, parent: HumanBone | null) => {
    let q = out.get(b);
    if (!q) out.set(b, (q = new THREE.Quaternion()));
    if (parent) q.copy(out.get(parent)!).multiply(local(b));
    else q.copy(local(b));
  };
  set('hips', null);
  set('spine', 'hips');
  set('chest', 'spine');
  set('neck', 'chest');
  set('head', 'neck');
  for (const side of ['left', 'right'] as const) {
    set(`${side}UpperArm`, 'chest');
    set(`${side}LowerArm`, `${side}UpperArm`);
    set(`${side}UpperLeg`, 'hips');
    set(`${side}LowerLeg`, `${side}UpperLeg`);
  }
}

const restWorld = new Map<HumanBone, THREE.Quaternion>();

/**
 * For each bone of the drawing: how far it turns from the drawn pose (radians, counter-clockwise on
 * screen) and how long it looks (1 = as drawn; shorter when it points at the camera). The drawing is
 * taken to show `rest` (standing); `turn` is the character's facing in the world and `right`/`up`
 * the camera's directions on screen.
 */
export function boneMotion(
  pose: CharacterPose,
  rest: CharacterPose,
  turn: THREE.Quaternion,
  right: THREE.Vector3,
  up: THREE.Vector3,
  angles: Float32Array,
  lengths: Float32Array,
  /** Where each bone points on screen (radians), for big moves: see aimLimbs. */
  targets?: Float32Array,
) {
  worldRotations(pose, worldOf);
  worldRotations(rest, restWorld);
  BONES.forEach((bone, i) => {
    scratch.fromArray(bone.along).applyQuaternion(restWorld.get(bone.follows)!).applyQuaternion(turn);
    const rx = scratch.dot(right);
    const ry = scratch.dot(up);
    scratch.fromArray(bone.along).applyQuaternion(worldOf.get(bone.follows)!).applyQuaternion(turn);
    const px = scratch.dot(right);
    const py = scratch.dot(up);
    const restLength = Math.hypot(rx, ry);
    const length = Math.hypot(px, py);
    if (targets) targets[i] = length > 0.05 ? Math.atan2(py, px) : NaN;
    if (restLength < 0.2) {
      angles[i] = 0;
      lengths[i] = 1;
      return;
    }
    let delta = Math.atan2(py, px) - Math.atan2(ry, rx);
    delta = Math.atan2(Math.sin(delta), Math.cos(delta));
    // Pointing straight at the camera, its direction on screen means little: it mostly gets shorter.
    const sure = Math.min(1, Math.max(0, (length - 0.05) / 0.25));
    angles[i] = delta * sure;
    lengths[i] = Math.min(1.25, Math.max(0.35, length / restLength));
  });
}

// ---------------------------------------------------------------------------------------------
// The mesh over the picture.

export interface Skin {
  /** Rest joint positions, in metres from the bottom middle of the drawn part (x right, y up). */
  joints: Float32Array;
  /** Rest vertex positions (x, y) and picture coordinates (u, v). */
  rest: Float32Array;
  uv: Float32Array;
  index: Uint32Array;
  /** Two bones per vertex and how much each moves it. */
  bone: Uint8Array;
  weight: Float32Array;
}

/** Joints in metres, from the drawing's size and drawn part. */
export function jointsInMetres(rig: Rig2D, d: { width: number; height: number; bounds: [number, number, number, number]; size: number }): Float32Array {
  const [x0, y0, x1, y1] = d.bounds;
  const tall = Math.max(1, y1 - y0);
  const out = new Float32Array(JOINTS.length * 2);
  JOINTS.forEach((j, i) => {
    const [fx, fy] = rig.joints[j];
    out[i * 2] = ((fx * d.width - (x0 + x1) / 2) / tall) * d.size;
    out[i * 2 + 1] = ((y1 - fy * d.height) / tall) * d.size;
  });
  return out;
}

function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len > 0 ? Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/** A grid over the drawn part, each point tied to the two nearest bones. */
export function buildSkin(rig: Rig2D, d: { width: number; height: number; bounds: [number, number, number, number]; size: number }, rows = 72): Skin {
  const joints = jointsInMetres(rig, d);
  const [x0, y0, x1, y1] = d.bounds;
  const tall = Math.max(1, y1 - y0);
  // A little past the drawn part, so nothing at its edge is cut.
  const pad = tall * 0.02;
  const left = Math.max(0, x0 - pad);
  const right = Math.min(d.width, x1 + pad);
  const top = Math.max(0, y0 - pad);
  const bottom = Math.min(d.height, y1 + pad);
  const cols = Math.max(4, Math.round((rows * (right - left)) / Math.max(1, bottom - top)));
  const count = (cols + 1) * (rows + 1);
  const rest = new Float32Array(count * 2);
  const uv = new Float32Array(count * 2);
  const bone = new Uint8Array(count * 2);
  const weight = new Float32Array(count * 2);
  const soft = (0.015 * d.size) ** 2;
  const segments = BONES.map((b) => [jointIndex(b.from), jointIndex(b.to)]);
  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c <= cols; c++) {
      const v = r * (cols + 1) + c;
      const px = left + ((right - left) * c) / cols;
      const py = top + ((bottom - top) * r) / rows;
      const x = ((px - (x0 + x1) / 2) / tall) * d.size;
      const y = ((y1 - py) / tall) * d.size;
      rest[v * 2] = x;
      rest[v * 2 + 1] = y;
      uv[v * 2] = px / d.width;
      uv[v * 2 + 1] = 1 - py / d.height;
      let best = -1;
      let bestW = 0;
      let next = -1;
      let nextW = 0;
      segments.forEach(([a, b], i) => {
        const dist = segmentDistance(x, y, joints[a * 2], joints[a * 2 + 1], joints[b * 2], joints[b * 2 + 1]);
        const w = 1 / (dist * dist + soft) ** 2;
        if (w > bestW) {
          next = best;
          nextW = bestW;
          best = i;
          bestW = w;
        } else if (w > nextW) {
          next = i;
          nextW = w;
        }
      });
      const total = bestW + nextW;
      bone[v * 2] = best;
      bone[v * 2 + 1] = Math.max(0, next);
      weight[v * 2] = bestW / total;
      weight[v * 2 + 1] = nextW / total;
    }
  }
  const index = new Uint32Array(rows * cols * 6);
  let k = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = r * (cols + 1) + c;
      const b = a + 1;
      const e = a + cols + 1;
      const f = e + 1;
      index.set([a, e, b, b, e, f], k);
      k += 6;
    }
  }
  return { joints, rest, uv, index, bone, weight };
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * A drawing need not be drawn standing straight: an arm may be drawn held out. Small moves (a walk's
 * swing) sway each limb about the way it was drawn; big moves (a wave, sitting, pointing) aim it
 * where the body's limb points, so a raised arm ends up raised however it was drawn. `angles` are
 * changed in place; `targets` from boneMotion, on screen; `mirrored` when the drawing is flipped.
 */
export function aimLimbs(skin: Skin, angles: Float32Array, targets: Float32Array, mirrored: boolean) {
  const j = skin.joints;
  BONES.forEach((bone, i) => {
    // The body and head only lean and nod as drawn.
    if (bone.parent === 0 && bone.to === 'head') return;
    if (i === 0 || Number.isNaN(targets[i])) return;
    const s = jointIndex(bone.from);
    const e = jointIndex(bone.to);
    const drawn = Math.atan2(j[e * 2 + 1] - j[s * 2 + 1], j[e * 2] - j[s * 2]);
    const target = mirrored ? Math.PI - targets[i] : targets[i];
    const aimed = wrap(target - drawn);
    const sway = angles[i];
    const big = Math.min(1, Math.max(0, (Math.abs(sway) - 0.35) / 0.7));
    angles[i] = sway + wrap(aimed - sway) * big;
  });
}

/** Each bone's move as a 2×3 matrix [a, b, c, d, tx, ty]: x' = a·x + c·y + tx, y' = b·x + d·y + ty. */
const moves = new Float32Array(BONES.length * 6);

function apply(m: number, x: number, y: number, out: Float32Array, at: number) {
  const o = m * 6;
  out[at] = moves[o] * x + moves[o + 2] * y + moves[o + 4];
  out[at + 1] = moves[o + 1] * x + moves[o + 3] * y + moves[o + 5];
}

/**
 * Bends the mesh: `angles` and `lengths` from boneMotion. Writes vertex positions (x, y, 0) into
 * `positions` and where each joint went into `posed` (x, y per joint).
 */
export function poseSkin(skin: Skin, angles: Float32Array, lengths: Float32Array, positions: Float32Array, posed: Float32Array) {
  const j = skin.joints;
  const start = new Float32Array(2);
  BONES.forEach((bone, i) => {
    const s = jointIndex(bone.from);
    const e = jointIndex(bone.to);
    const sx = j[s * 2];
    const sy = j[s * 2 + 1];
    const a0 = Math.atan2(j[e * 2 + 1] - sy, j[e * 2] - sx);
    const a1 = a0 + angles[i];
    const k = lengths[i];
    // Turn to lie along x, stretch along it, turn to the new direction.
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);
    // R(a1)·S(k, 1)·R(−a0)
    const m00 = k * c1 * c0 + s1 * s0;
    const m01 = k * c1 * s0 - s1 * c0;
    const m10 = k * s1 * c0 - c1 * s0;
    const m11 = k * s1 * s0 + c1 * c0;
    if (bone.parent < 0) {
      start[0] = sx;
      start[1] = sy;
    } else apply(bone.parent, sx, sy, start, 0);
    const o = i * 6;
    moves[o] = m00;
    moves[o + 1] = m10;
    moves[o + 2] = m01;
    moves[o + 3] = m11;
    moves[o + 4] = start[0] - (m00 * sx + m01 * sy);
    moves[o + 5] = start[1] - (m10 * sx + m11 * sy);
  });
  JOINTS.forEach((_, i) => {
    const by = CARRIED_BY[i];
    if (by < 0) {
      posed[i * 2] = j[i * 2];
      posed[i * 2 + 1] = j[i * 2 + 1];
    } else apply(by, j[i * 2], j[i * 2 + 1], posed, i * 2);
  });
  const count = skin.rest.length / 2;
  for (let v = 0; v < count; v++) {
    const x = skin.rest[v * 2];
    const y = skin.rest[v * 2 + 1];
    let px = 0;
    let py = 0;
    for (let n = 0; n < 2; n++) {
      const w = skin.weight[v * 2 + n];
      if (w === 0) continue;
      const o = skin.bone[v * 2 + n] * 6;
      px += w * (moves[o] * x + moves[o + 2] * y + moves[o + 4]);
      py += w * (moves[o + 1] * x + moves[o + 3] * y + moves[o + 5]);
    }
    positions[v * 3] = px;
    positions[v * 3 + 1] = py;
    positions[v * 3 + 2] = 0;
  }
}

/** Where a point of the picture (in metres, at rest) goes with the bone carrying `joint`. */
export function movedWith(joint: Joint, x: number, y: number): [number, number] {
  const by = CARRIED_BY[jointIndex(joint)];
  if (by < 0) return [x, y];
  const out = new Float32Array(2);
  apply(by, x, y, out, 0);
  return [out[0], out[1]];
}

export const JOINT_INDEX = Object.fromEntries(JOINTS.map((j, i) => [j, i])) as Record<Joint, number>;

// ---------------------------------------------------------------------------------------------
// Guessing the joints from the drawing's shape.

/**
 * Places the joints on a drawing from its shape: `mask` is 1 where something is drawn (see-through
 * 0), `w`×`h` pixels, a small copy of the picture. Works best on a figure standing with its arms and
 * legs apart; anything it cannot find is placed by usual proportions, for the user to move.
 */
export function guessRig(mask: Uint8Array, w: number, h: number): Rig2D {
  const solid = fillHoles(mask, w, h);
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (solid[y * w + x]) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
  if (x1 < 0) return proportionsRig([0, 0, w, h], w, h);
  const W = x1 - x0 + 1;
  const H = y1 - y0 + 1;
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && solid[y * w + x] === 1;
  const runs = (y: number): [number, number][] => {
    const out: [number, number][] = [];
    let s = -1;
    for (let x = x0; x <= x1 + 1; x++) {
      if (at(x, y)) {
        if (s < 0) s = x;
      } else if (s >= 0) {
        out.push([s, x - 1]);
        s = -1;
      }
    }
    return out;
  };
  const nearestRun = (y: number, x: number) => {
    let best: [number, number] | null = null;
    let bestD = Infinity;
    for (const r of runs(y)) {
      const d = x < r[0] ? r[0] - x : x > r[1] ? x - r[1] : 0;
      if (d < bestD) {
        bestD = d;
        best = r;
      }
    }
    return best;
  };
  const J: Partial<Record<Joint, Point>> = {};

  // Feet: what is drawn along the bottom, in one or two groups.
  const band = Math.max(1, Math.round(H * 0.06));
  const xs: number[] = [];
  for (let y = y1 - band; y <= y1; y++) for (let x = x0; x <= x1; x++) if (at(x, y)) xs.push(x);
  xs.sort((a, b) => a - b);
  let gapAt = -1;
  let gap = 0;
  for (let i = 1; i < xs.length; i++)
    if (xs[i] - xs[i - 1] > gap) {
      gap = xs[i] - xs[i - 1];
      gapAt = i;
    }
  const twoFeet = gap > Math.max(2, W * 0.05);
  const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
  const footAx = twoFeet ? mean(xs.slice(0, gapAt)) : mean(xs) - W * 0.06;
  const footBx = twoFeet ? mean(xs.slice(gapAt)) : mean(xs) + W * 0.06;

  // Hips: going up from the feet, where the legs join.
  let crotchY = -1;
  let pelvisX = (footAx + footBx) / 2;
  if (twoFeet) {
    const pad = W * 0.06;
    let apart = false;
    for (let y = y1; y > y0 + H * 0.3; y--) {
      const legs = runs(y).filter((r) => r[1] >= footAx - pad && r[0] <= footBx + pad);
      if (legs.length >= 2) apart = true;
      else if (apart && legs.length === 1) {
        crotchY = y;
        pelvisX = (legs[0][0] + legs[0][1]) / 2;
        break;
      }
    }
  }
  if (crotchY < 0) crotchY = Math.round(y0 + H * 0.55);

  // Neck: the narrowest place under the head.
  const topRows: number[] = [];
  for (let y = y0; y < y0 + Math.max(1, H * 0.08); y++) for (let x = x0; x <= x1; x++) if (at(x, y)) topRows.push(x);
  const headTopX = mean(topRows);
  let neckY = Math.round(y0 + (crotchY - y0) * 0.35);
  let neckX = headTopX;
  let narrowest = Infinity;
  for (let y = Math.round(y0 + H * 0.08); y <= Math.round(y0 + (crotchY - y0) * 0.6); y++) {
    const r = nearestRun(y, headTopX);
    if (!r) continue;
    const width = r[1] - r[0] + 1;
    if (width < narrowest) {
      narrowest = width;
      neckY = y;
      neckX = (r[0] + r[1]) / 2;
    }
  }
  const headPixels: [number, number][] = [];
  for (let y = y0; y < neckY; y++) for (let x = x0; x <= x1; x++) if (at(x, y)) headPixels.push([x, y]);
  const head: Point = headPixels.length ? [mean(headPixels.map((p) => p[0])), mean(headPixels.map((p) => p[1]))] : [headTopX, y0 + (neckY - y0) / 2];
  J.head = head;
  J.neck = [neckX, neckY];
  J.pelvis = [pelvisX, crotchY];
  const midY = Math.round((neckY + crotchY) / 2);
  const axisX = (y: number) => neckX + ((pelvisX - neckX) * (y - neckY)) / Math.max(1, crotchY - neckY);
  const body = nearestRun(midY, axisX(midY));
  const half = Math.max(1, body ? (body[1] - body[0] + 1) / 2 : W * 0.08);

  // Arms: from the body, the farthest drawn points on each side, above the legs.
  const legLeft = Math.min(footAx, pelvisX) - Math.max(half, W * 0.04);
  const legRight = Math.max(footBx, pelvisX) + Math.max(half, W * 0.04);
  const seeds: number[] = [];
  for (let t = 0; t <= 1; t += 0.02) {
    const y = Math.round(neckY + (crotchY - neckY) * t);
    const x = Math.round(axisX(y));
    if (at(x, y)) seeds.push(y * w + x);
  }
  const armBlocked = (x: number, y: number) => y < neckY || (y >= crotchY && x >= legLeft && x <= legRight);
  const arms = geodesic(solid, w, h, seeds, armBlocked);
  for (const [side, outside] of [
    ['A', (x: number, y: number) => x < axisX(y) - half],
    ['B', (x: number, y: number) => x > axisX(y) + half],
  ] as const) {
    let hand = -1;
    for (let i = 0; i < w * h; i++) {
      const x = i % w;
      const y = (i - x) / w;
      if (arms.dist[i] >= 0 && outside(x, y) && (hand < 0 || arms.dist[i] > arms.dist[hand])) hand = i;
    }
    if (hand < 0 || arms.dist[hand] < half * 1.5) continue;
    const path = pathTo(arms.from, hand);
    const shoulder = pointAt(path, arms.dist, Math.min(half, arms.dist[hand] * 0.3), w);
    const elbow = pointAt(path, arms.dist, (arms.dist[hand] + distOf(path, arms.dist, shoulder, w)) / 2, w);
    J[`shoulder${side}`] = shoulder;
    J[`elbow${side}`] = elbow;
    J[`hand${side}`] = [hand % w, Math.floor(hand / w)];
  }

  // Legs: from the hips, the farthest drawn points on each side, below them.
  let pelvisCell = Math.round(crotchY) * w + Math.round(pelvisX);
  if (!solid[pelvisCell]) {
    const r = nearestRun(Math.round(crotchY), pelvisX);
    if (r) pelvisCell = Math.round(crotchY) * w + Math.round((r[0] + r[1]) / 2);
  }
  if (solid[pelvisCell]) {
    const legs = geodesic(solid, w, h, [pelvisCell], (_x, y) => y < crotchY);
    for (const [side, onSide] of [
      ['A', (x: number) => x < pelvisX],
      ['B', (x: number) => x >= pelvisX],
    ] as const) {
      let foot = -1;
      for (let i = 0; i < w * h; i++) {
        const x = i % w;
        if (legs.dist[i] >= 0 && onSide(x) && (foot < 0 || legs.dist[i] > legs.dist[foot])) foot = i;
      }
      if (foot < 0 || legs.dist[foot] < H * 0.15) continue;
      const path = pathTo(legs.from, foot);
      const length = legs.dist[foot];
      J[`hip${side}`] = pointAt(path, legs.dist, Math.min(half * 0.5, length * 0.1), w);
      J[`knee${side}`] = pointAt(path, legs.dist, length * 0.5, w);
      J[`foot${side}`] = [foot % w, Math.floor(foot / w)];
    }
  }

  const fallback = proportionsRig([x0, y0, x1 + 1, y1 + 1], w, h, { head, neck: [neckX, neckY], pelvis: [pelvisX, crotchY], footA: [footAx, y1], footB: [footBx, y1] });
  const joints = {} as Record<Joint, Point>;
  for (const j of JOINTS) {
    const p = J[j];
    joints[j] = p ? [round((p[0] + 0.5) / w), round((p[1] + 0.5) / h)] : fallback.joints[j];
  }
  return { joints };
}

const round = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000;

/** Usual proportions inside a box (pixels), for joints the shape did not show; some may be given. */
export function proportionsRig(box: [number, number, number, number], w: number, h: number, known: Partial<Record<Joint, Point>> = {}): Rig2D {
  const [x0, y0, x1, y1] = box;
  const W = x1 - x0;
  const H = y1 - y0;
  const cx = (x0 + x1) / 2;
  const p = (fx: number, fy: number): Point => [cx + fx * W, y0 + fy * H];
  const base: Record<Joint, Point> = {
    head: p(0, 0.1),
    neck: p(0, 0.2),
    pelvis: p(0, 0.52),
    shoulderA: p(-0.15, 0.24),
    elbowA: p(-0.22, 0.38),
    handA: p(-0.26, 0.5),
    shoulderB: p(0.15, 0.24),
    elbowB: p(0.22, 0.38),
    handB: p(0.26, 0.5),
    hipA: p(-0.08, 0.54),
    kneeA: p(-0.1, 0.76),
    footA: p(-0.12, 0.97),
    hipB: p(0.08, 0.54),
    kneeB: p(0.1, 0.76),
    footB: p(0.12, 0.97),
  };
  const joints = {} as Record<Joint, Point>;
  for (const j of JOINTS) {
    const [x, y] = known[j] ?? base[j];
    joints[j] = [round((x + 0.5) / w), round((y + 0.5) / h)];
  }
  // Knees halfway down legs whose feet are known.
  return { joints };
}

/** The mask with enclosed see-through parts (inside a drawn outline) filled. */
export function fillHoles(mask: Uint8Array, w: number, h: number): Uint8Array {
  const outside = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  const push = (i: number) => {
    if (!mask[i] && !outside[i]) {
      outside[i] = 1;
      queue[tail++] = i;
    }
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    push(y * w);
    push(y * w + w - 1);
  }
  while (head < tail) {
    const i = queue[head++];
    const x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < w * (h - 1)) push(i + w);
  }
  const solid = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) solid[i] = outside[i] ? 0 : 1;
  return solid;
}

/** Steps through drawn pixels (8 ways) from the seeds: distance and the step it came from, -1 where not reached. */
function geodesic(solid: Uint8Array, w: number, h: number, seeds: number[], blocked: (x: number, y: number) => boolean) {
  const dist = new Float32Array(w * h).fill(-1);
  const from = new Int32Array(w * h).fill(-1);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  for (const s of seeds) {
    if (dist[s] >= 0) continue;
    dist[s] = 0;
    queue[tail++] = s;
  }
  while (head < tail) {
    const i = queue[head++];
    const x = i % w;
    const y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const n = ny * w + nx;
        if (!solid[n] || dist[n] >= 0 || blocked(nx, ny)) continue;
        dist[n] = dist[i] + 1;
        from[n] = i;
        queue[tail++] = n;
      }
  }
  return { dist, from };
}

/** The steps from a seed to `end`, seed first. */
function pathTo(from: Int32Array, end: number): number[] {
  const path: number[] = [];
  for (let i = end; i >= 0; i = from[i]) path.push(i);
  return path.reverse();
}

/** The point on a path at about `d` steps from its start. */
function pointAt(path: number[], dist: Float32Array, d: number, w: number): Point {
  let best = path[0];
  for (const i of path) if (Math.abs(dist[i] - d) < Math.abs(dist[best] - d)) best = i;
  return [best % w, Math.floor(best / w)];
}

function distOf(path: number[], dist: Float32Array, p: Point, w: number): number {
  const i = Math.round(p[1]) * w + Math.round(p[0]);
  return path.includes(i) ? dist[i] : 0;
}
