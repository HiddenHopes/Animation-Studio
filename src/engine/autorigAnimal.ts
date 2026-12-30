import * as THREE from 'three';
import { assemble, fixPoint, ModelProblem, transformGeometry, type FittedBone, type Part, type RigLayout } from './autorig';
import type { RigFix } from './rigFix';

/*
 * Skeletons for four-legged animals that come without one: a dog, a cat, a horse from a 3D site or
 * an AI generator. The skeleton is laid out like the app's own animals (see animalMotions.ts), using
 * the humanoid bone names: the spine runs from the hips at the back to the chest at the front, the
 * neck and head reach forward, the arm bones are the front legs and the leg bones the hind legs, all
 * hanging straight down. So every animal motion (walk, sit, wag, sniff, lie down...) plays on it.
 */

/** How deep the slice is, as a fraction of the height, where the feet stand on the ground. */
const GROUND = 0.06;

function pointsOf(parts: Part[]): Float32Array {
  let count = 0;
  for (const part of parts) count += part.geometry.getAttribute('position').count;
  const points = new Float32Array(count * 3);
  let at = 0;
  for (const part of parts) {
    const position = part.geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++, at += 3) {
      points[at] = position.getX(i);
      points[at + 1] = position.getY(i);
      points[at + 2] = position.getZ(i);
    }
  }
  return points;
}

/**
 * Points spread evenly over the surface (by area, the same every time), so a big flat face counts
 * as much as a finely divided one: a box's bottom is solid ground contact, not four corners.
 */
function surfacePoints(parts: Part[], count = 30000): Float32Array {
  const triangles: [THREE.Vector3, THREE.Vector3, THREE.Vector3][] = [];
  const areas: number[] = [];
  let total = 0;
  for (const part of parts) {
    const position = part.geometry.getAttribute('position');
    const index = part.geometry.getIndex();
    const n = (index ? index.count : position.count) / 3;
    for (let t = 0; t < n; t++) {
      const v = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(position, index ? index.getX(t * 3 + k) : t * 3 + k)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
      const area = new THREE.Triangle(...v).getArea();
      if (!(area > 0)) continue;
      triangles.push(v);
      total += area;
      areas.push(total);
    }
  }
  if (!triangles.length) return pointsOf(parts);
  let seed = 12345;
  const random = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const r = random() * total;
    let lo = 0;
    let hi = areas.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (areas[mid] < r) lo = mid + 1;
      else hi = mid;
    }
    const [a, b, c] = triangles[lo];
    let u = random();
    let v = random();
    if (u + v > 1) {
      u = 1 - u;
      v = 1 - v;
    }
    out[i * 3] = a.x + (b.x - a.x) * u + (c.x - a.x) * v;
    out[i * 3 + 1] = a.y + (b.y - a.y) * u + (c.y - a.y) * v;
    out[i * 3 + 2] = a.z + (b.z - a.z) * u + (c.z - a.z) * v;
  }
  return out;
}

/** The widest empty stretch between sorted values, and where its middle is. */
function widestGap(sorted: number[]): { size: number; at: number } {
  let size = 0;
  let at = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] - sorted[i - 1] > size) {
      size = sorted[i] - sorted[i - 1];
      at = (sorted[i] + sorted[i - 1]) / 2;
    }
  }
  return { size, at };
}

/**
 * Whether the meshes look like an animal standing on four legs: longer than it is tall, with feet
 * on the ground in a pair at the front and a pair at the back. Returns how far to turn it about the
 * vertical (radians) so it faces +Z, head first; null when it doesn't look like one. A person in a
 * T-pose has both feet close together under the middle, so it isn't taken for one.
 */
export function fourLeggedTurn(parts: Part[]): number | null {
  if (pointsOf(parts).length < 3 * 24) return null;
  const points = surfacePoints(parts);
  const box = new THREE.Box3().setFromArray(points);
  const size = box.getSize(new THREE.Vector3());
  const H = size.y;
  if (!(H > 0)) return null;
  const alongZ = size.z >= size.x;
  const L = alongZ ? size.z : size.x;
  if (L < 0.8 * H) return null;
  const u = (i: number) => (alongZ ? points[i + 2] : points[i]);

  const feet: number[] = [];
  for (let i = 0; i < points.length; i += 3) if (points[i + 1] < box.min.y + GROUND * H) feet.push(u(i));
  if (feet.length < 8) return null;
  feet.sort((a, b) => a - b);
  // The feet reach a good way along the body, with daylight between the front and back pairs.
  if (feet[feet.length - 1] - feet[0] < 0.35 * L) return null;
  if (widestGap(feet).size < 0.08 * L) return null;

  // The head end stands higher than the rump.
  const lo = alongZ ? box.min.z : box.min.x;
  const hi = alongZ ? box.max.z : box.max.x;
  let topLo = -Infinity;
  let topHi = -Infinity;
  for (let i = 0; i < points.length; i += 3) {
    if (u(i) < lo + 0.3 * L) topLo = Math.max(topLo, points[i + 1]);
    if (u(i) > hi - 0.3 * L) topHi = Math.max(topHi, points[i + 1]);
  }
  const headAhead = topHi >= topLo;
  if (alongZ) return headAhead ? 0 : Math.PI;
  return headAhead ? -Math.PI / 2 : Math.PI / 2;
}

/** Moves the meshes so the animal stands centred over its position, as the built-in animals do. */
function centreOverFeet(parts: Part[]) {
  const points = surfacePoints(parts);
  const box = new THREE.Box3().setFromArray(points);
  const H = box.max.y - box.min.y;
  const feet = new THREE.Box3();
  for (let i = 0; i < points.length; i += 3) {
    if (points[i + 1] < box.min.y + GROUND * H) feet.expandByPoint(new THREE.Vector3(points[i], points[i + 1], points[i + 2]));
  }
  const x = (box.min.x + box.max.x) / 2;
  const z = (feet.min.z + feet.max.z) / 2;
  const move = new THREE.Matrix4().makeTranslation(-x, 0, -z);
  for (const part of parts) transformGeometry(part.geometry, move);
}

const HIPS = 0, SPINE = 1, CHEST = 2, NECK = 3, HEAD = 4;
/** Each leg's three bones, from the top: front legs on the arm bones, hind legs on the leg bones. */
const LEGS = [
  { side: 'Left', front: true, bones: ['LeftUpperArm', 'LeftLowerArm', 'LeftHand'] },
  { side: 'Right', front: true, bones: ['RightUpperArm', 'RightLowerArm', 'RightHand'] },
  { side: 'Left', front: false, bones: ['LeftUpperLeg', 'LeftLowerLeg', 'LeftFoot'] },
  { side: 'Right', front: false, bones: ['RightUpperLeg', 'RightLowerLeg', 'RightFoot'] },
] as const;

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const lerp = THREE.MathUtils.lerp;

/**
 * Fits an animal skeleton to meshes standing on four legs and facing +Z (see `fourLeggedTurn`);
 * `fix` holds joints the user moved and how softly it bends.
 */
export function rigFourLegged(parts: Part[], fix?: RigFix): THREE.Group {
  centreOverFeet(parts);
  const points = pointsOf(parts);
  const box = new THREE.Box3().setFromArray(points);
  const size = box.getSize(new THREE.Vector3());
  const H = size.y;
  const L = size.z;
  const W = size.x;
  const ground = box.min.y;
  const cx = (box.min.x + box.max.x) / 2;
  const n = points.length / 3;
  const P = (i: number) => v3(points[i * 3], points[i * 3 + 1], points[i * 3 + 2]);

  // ── The four feet: the ground slice split at its widest gap into front and back, then into sides.
  const surface = surfacePoints(parts, 20000);
  const slice: THREE.Vector3[] = [];
  for (let i = 0; i < surface.length; i += 3) if (surface[i + 1] < ground + GROUND * H) slice.push(v3(surface[i], surface[i + 1], surface[i + 2]));
  const split = widestGap(slice.map((p) => p.z).sort((a, b) => a - b)).at;
  const cluster = (front: boolean, left: boolean) => slice.filter((p) => p.z >= split === front && p.x >= cx === left);
  const centre = (ps: THREE.Vector3[]) => ps.reduce((s, p) => s.add(p), v3(0, 0, 0)).divideScalar(ps.length);
  const feet = LEGS.map(({ front, side }) => {
    const own = cluster(front, side === 'Left');
    const other = cluster(front, side !== 'Left');
    if (own.length) {
      const c = centre(own);
      return { at: c, reach: own.reduce((m, p) => Math.max(m, Math.hypot(p.x - c.x, p.z - c.z)), 0) };
    }
    if (!other.length) throw new ModelProblem("The app couldn't find all four feet on the ground. Auto-rigging an animal needs it standing on all four legs.");
    // Legs together (or one hidden): mirror the other side's.
    const c = centre(other);
    return { at: v3(2 * cx - c.x, c.y, c.z), reach: 0.08 * W };
  });
  const frontZ = (feet[0].at.z + feet[1].at.z) / 2;
  const rearZ = (feet[2].at.z + feet[3].at.z) / 2;
  const legReach = Math.max(...feet.map((f) => f.reach)) * 1.5 + 0.03 * L;

  // ── The outline seen from the side: the top of the body along its length.
  const BINS = 40;
  const binOf = (z: number) => THREE.MathUtils.clamp(Math.floor(((z - box.min.z) / L) * BINS), 0, BINS - 1);
  const top = new Array<number>(BINS).fill(-Infinity);
  for (let i = 0; i < n; i++) {
    if (Math.abs(points[i * 3] - cx) > 0.25 * W) continue;
    const b = binOf(points[i * 3 + 2]);
    top[b] = Math.max(top[b], points[i * 3 + 1]);
  }
  const topAt = (z: number) => {
    const b = binOf(z);
    for (let d = 0; d < BINS; d++) {
      if (b - d >= 0 && Number.isFinite(top[b - d])) return top[b - d];
      if (b + d < BINS && Number.isFinite(top[b + d])) return top[b + d];
    }
    return box.max.y;
  };

  // ── The body: its back over the hips (a big head may hang over the middle), its belly between the legs.
  const midZ = (frontZ + rearZ) / 2;
  const band = Math.max(0.08 * L, 0.15 * (frontZ - rearZ));
  let back = topAt(rearZ);
  let belly = Infinity;
  for (let i = 0; i < n; i++) {
    const p = P(i);
    if (Math.abs(p.z - midZ) > band || Math.abs(p.x - cx) > 0.3 * W) continue;
    if (p.y > ground + GROUND * H) belly = Math.min(belly, p.y);
  }
  if (!Number.isFinite(belly) || back - belly < 0.05 * H) {
    belly = ground + 0.4 * H;
    back = ground + 0.75 * H;
  }
  const spineY = (belly + back) / 2;

  // ── The head: from the highest point of the front half back to where the outline drops to the back line.
  let crown = binOf(box.max.z);
  for (let b = binOf(midZ); b < BINS; b++) if (top[b] > top[crown]) crown = b;
  const headTop = top[crown];
  let headBack: number;
  if (headTop - back > 0.1 * H) {
    const half = lerp(back, headTop, 0.5);
    let b = crown;
    while (b > 0 && !(top[b - 1] < half)) b--;
    headBack = box.min.z + (b / BINS) * L;
  } else {
    // A head held low, level with the back.
    headBack = lerp(frontZ, box.max.z, 0.3);
  }
  let headLow = Infinity;
  for (let i = 0; i < n; i++) if (points[i * 3 + 2] > lerp(headBack, box.max.z, 0.6)) headLow = Math.min(headLow, points[i * 3 + 1]);
  headLow = Math.min(headLow, headTop - 0.05 * H);

  const hips = v3(cx, spineY, rearZ);
  const chest = v3(cx, spineY, frontZ);
  const spine = hips.clone().lerp(chest, 0.5);
  // The head turns about a point low at the back of the skull; the neck reaches up to it from the chest.
  const head = v3(cx, lerp(headLow, headTop, 0.25), lerp(headBack, box.max.z, 0.35));
  const neck = chest.clone().lerp(head, 0.5);
  const snout = v3(cx, lerp(headLow, headTop, 0.4), box.max.z);
  const rump = v3(cx, spineY, lerp(rearZ, box.min.z, 0.7));

  const fitted: FittedBone[] = [
    { name: 'Hips', parent: null, at: hips },
    { name: 'Spine', parent: HIPS, at: spine },
    { name: 'Chest', parent: SPINE, at: chest },
    { name: 'Neck', parent: CHEST, at: neck },
    { name: 'Head', parent: NECK, at: head },
  ];
  /** Each bone's stretch of body, from its joint to where the next part begins. */
  const reaches: [THREE.Vector3, THREE.Vector3][] = [
    [rump, spine],
    [spine, chest],
    [chest, neck],
    [neck, head],
    [head, snout],
  ];
  const legChains: number[][] = [];
  const soles: THREE.Vector3[] = [];
  const upperY = lerp(Math.min(belly, spineY), spineY, 0.5);
  LEGS.forEach(({ front, bones }, k) => {
    const { x, z } = feet[k].at;
    const top = v3(x, upperY, z);
    const knee = v3(x, lerp(ground, upperY, 0.5), z);
    const ankle = v3(x, lerp(ground, upperY, 0.15), z);
    const sole = v3(x, ground, z);
    const first = fitted.length;
    fitted.push(
      { name: bones[0], parent: front ? CHEST : HIPS, at: top },
      { name: bones[1], parent: first, at: knee },
      { name: bones[2], parent: first + 1, at: ankle },
    );
    reaches.push([top, knee], [knee, ankle], [ankle, sole]);
    legChains.push([first, first + 1, first + 2]);
    soles.push(sole);
  });
  const torso = [HIPS, SPINE, CHEST, NECK, HEAD, ...legChains.map((c) => c[0])];
  const guessed = fitted.map((b) => ({ ...b, at: b.at.clone() }));

  // Joints the user moved. The joint points are shared with the body parts' lines, so moving one in
  // place moves the lines that start or end there; the ends that are no joint (the rump, the snout,
  // the soles) and the head's and legs' regions go along with their bone.
  if (fix?.joints) {
    const delta = fitted.map(({ name, at }) => {
      const to = fix.joints![name];
      return to ? fixPoint(box.min, H, to).sub(at) : new THREE.Vector3();
    });
    fitted.forEach((b, i) => b.at.add(delta[i]));
    rump.add(delta[HIPS]);
    snout.add(delta[HEAD]);
    headBack += delta[HEAD].z;
    headLow += delta[HEAD].y;
    legChains.forEach((chain, k) => {
      const ankle = delta[chain[2]];
      soles[k].add(ankle);
      feet[k].at.x += ankle.x;
      feet[k].at.z += ankle.z;
    });
  }

  const segment = new THREE.Line3();
  const closest = new THREE.Vector3();
  // Softness 0.5 is the app's own spread; each step of 0.25 doubles or halves it.
  const soft = (0.03 * L * 2 ** (((fix?.softness ?? 0.5) - 0.5) * 4)) ** 2;
  const weigh = (p: THREE.Vector3, index: Uint16Array, weight: Float32Array, offset: number) => {
    // Below the belly and inside a leg's column it is that leg; anything else is the body, head or a leg's top.
    let allowed = torso;
    // The whole skull goes with the head, however big it is; only its underside bends with the neck.
    if (p.z >= headBack && p.y >= headLow - 0.03 * H) allowed = p.y < head.y ? [HEAD, NECK] : [HEAD];
    else if (p.y < belly) {
      let best = -1;
      let nearest = Infinity;
      feet.forEach((f, k) => {
        const d = Math.hypot(p.x - f.at.x, p.z - f.at.z);
        if (d < nearest) {
          nearest = d;
          best = k;
        }
      });
      if (nearest < legReach) allowed = legChains[best];
    }
    const scored = allowed
      .map((bone) => {
        segment.set(reaches[bone][0], reaches[bone][1]);
        segment.closestPointToPoint(p, true, closest);
        return { bone, w: 1 / (closest.distanceToSquared(p) + soft) ** 2 };
      })
      .sort((a, b) => b.w - a.w)
      .slice(0, 3);
    const total = scored.reduce((s, x) => s + x.w, 0);
    scored.forEach(({ bone, w }, j) => {
      index[offset + j] = bone;
      weight[offset + j] = w / total;
    });
  };

  const rig = assemble(parts, fitted, weigh);
  rig.userData.body = 'quadruped';
  rig.userData.layout = { body: 'quadruped', min: box.min.clone(), height: H, bones: fitted.map((b) => ({ ...b, at: b.at.clone() })), guessed } satisfies RigLayout;
  return rig;
}
