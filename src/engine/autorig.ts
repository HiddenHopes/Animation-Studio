import * as THREE from 'three';
import { fourLeggedTurn, rigFourLegged } from './autorigAnimal';
import type { RigFix } from './rigFix';

/** Why a model can't be used, in words for the person who imported it. */
export class ModelProblem extends Error {}

/**
 * Gives a skeleton to a model that has none, or one the app doesn't recognise: e.g. a mesh from an AI
 * 3D generator. The model should be a person standing up with the arms held out (T-pose or A-pose).
 * Joints are placed from the mesh's shape, measured in horizontal slices (where the legs part, the
 * narrow neck, the hands at the far ends of the arms...), and each vertex is weighted to the nearby
 * bones of its own body part, so legs and arms move without dragging the body along.
 *
 * Returns a new group, facing +Z, holding the skinned meshes and the skeleton (named like VRM bones),
 * ready for `humanoidFromScene`. The original meshes' materials are reused. `fix` holds the user's
 * corrections (joints moved by hand, softer or sharper bends); the joints as fitted and as used are
 * kept in the group's `userData.layout` (a {@link RigLayout}) for the skeleton editor.
 *
 * The scene itself is not changed, so it can be rigged again with another fix.
 */
export function autoRig(scene: THREE.Object3D, fix?: RigFix): THREE.Group {
  const parts = gather(scene);
  if (!parts.length) throw new ModelProblem('The file has no 3D shape in it.');

  // A dog, cat, horse...: standing on four legs, it gets an animal's skeleton instead.
  const animal = fourLeggedTurn(parts);
  if (animal !== null) {
    turn(parts, animal);
    return rigFourLegged(parts, fix);
  }

  // Arms out along X, facing +Z.
  let shape = new Shape(parts);
  if (shape.size.z > shape.size.x * 1.1) {
    turn(parts, Math.PI / 2);
    shape = new Shape(parts);
  }
  if (shape.facesBackward()) {
    turn(parts, Math.PI);
    shape = new Shape(parts);
  }

  const joints = fitSkeleton(shape);
  const guessed = joints.map((j) => j.head.clone());
  if (fix?.joints) moveJoints(shape, joints, fix.joints);
  const bones = BONES.map(([name, parent], i) => ({ name, parent, at: joints[i].head }));
  const rig = assemble(parts, bones, weigher(shape, joints, fix?.softness));
  rig.userData.layout = {
    body: 'person',
    min: shape.box.min.clone(),
    height: shape.height,
    bones: bones.map((b) => ({ ...b, at: b.at.clone() })),
    guessed: bones.map((b, i) => ({ ...b, at: guessed[i] })),
  } satisfies RigLayout;
  return rig;
}

/**
 * Where an auto-rig's joints are, for the skeleton editor: in the space the rigger worked in (facing
 * +Z, before any change of units), with the corner of the model's box and its height, which a
 * {@link RigFix} measures from.
 */
export interface RigLayout {
  body: 'person' | 'quadruped';
  min: THREE.Vector3;
  height: number;
  /** The joints as used, the user's corrections included. */
  bones: FittedBone[];
  /** The joints as the app placed them. */
  guessed: FittedBone[];
}

/** A fix's joint, in the rigger's space. */
export function fixPoint(min: THREE.Vector3, height: number, [x, y, z]: [number, number, number]): THREE.Vector3 {
  return new THREE.Vector3(min.x + x * height, min.y + y * height, min.z + z * height);
}

/** A point in the rigger's space, as a fix measures it (rounded to a tenth of a millimetre per metre). */
export function fixOf(min: THREE.Vector3, height: number, p: THREE.Vector3): [number, number, number] {
  const r = (n: number) => Math.round(n * 1e4) / 1e4;
  return [r((p.x - min.x) / height), r((p.y - min.y) / height), r((p.z - min.z) / height)];
}

/** A bone of a fitted skeleton: its name, its parent's index and where its joint is. */
export interface FittedBone {
  name: string;
  parent: number | null;
  at: THREE.Vector3;
}

/**
 * Builds the skeleton and skins the meshes to it: `weigh` writes up to four bone indices and weights
 * for a vertex. Returns a group holding the skinned meshes and the armature.
 */
export function assemble(parts: Part[], fitted: FittedBone[], weigh: (p: THREE.Vector3, index: Uint16Array, weight: Float32Array, offset: number) => void): THREE.Group {
  const rig = new THREE.Group();
  rig.name = 'AutoRig';
  const armature = new THREE.Group();
  armature.name = 'Armature';
  rig.add(armature);
  const bones = fitted.map(({ name }) => {
    const bone = new THREE.Bone();
    bone.name = name;
    return bone;
  });
  fitted.forEach(({ parent, at }, i) => {
    if (parent === null) {
      bones[i].position.copy(at);
      armature.add(bones[i]);
    } else {
      bones[i].position.copy(at).sub(fitted[parent].at);
      bones[parent].add(bones[i]);
    }
  });
  rig.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);

  for (const part of parts) {
    const position = part.geometry.getAttribute('position');
    const index = new Uint16Array(position.count * 4);
    const weight = new Float32Array(position.count * 4);
    const p = new THREE.Vector3();
    for (let v = 0; v < position.count; v++) {
      p.fromBufferAttribute(position, v);
      weigh(p, index, weight, v * 4);
    }
    part.geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(index, 4));
    part.geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weight, 4));
    const mesh = new THREE.SkinnedMesh(part.geometry, part.material);
    mesh.name = part.name;
    rig.add(mesh);
    mesh.updateMatrixWorld(true);
    mesh.bind(skeleton, new THREE.Matrix4());
  }
  return rig;
}

/* ------------------------------------------------------------------------------------------------ */
/* The meshes, flattened into the model's own space. */

export interface Part {
  name: string;
  /** In the rig's space: the mesh's own transforms (and any pose it was in) are baked in. */
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
}

export function gather(scene: THREE.Object3D): Part[] {
  scene.updateMatrixWorld(true);
  const parts: Part[] = [];
  scene.traverseVisible((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry?.getAttribute('position')) return;
    const geometry = (mesh as THREE.SkinnedMesh).isSkinnedMesh ? bakeSkinnedPose(mesh as THREE.SkinnedMesh) : mesh.geometry.clone();
    geometry.deleteAttribute('skinIndex');
    geometry.deleteAttribute('skinWeight');
    transformGeometry(geometry, mesh.matrixWorld);
    parts.push({ name: mesh.name, geometry, material: mesh.material });
  });
  return parts;
}

/** Turns the meshes about the vertical axis. */
export function turn(parts: Part[], angle: number) {
  const m = new THREE.Matrix4().makeRotationY(angle);
  for (const part of parts) transformGeometry(part.geometry, m);
}

/** Moves a geometry, morph targets included. */
export function transformGeometry(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4) {
  geometry.applyMatrix4(matrix);
  const linear = new THREE.Matrix3().setFromMatrix4(matrix);
  const normal = new THREE.Matrix3().getNormalMatrix(matrix);
  const relative = geometry.morphTargetsRelative;
  for (const target of geometry.morphAttributes.position ?? []) {
    if (relative) applyLinear(target, linear);
    else target.applyMatrix4(matrix);
  }
  for (const target of geometry.morphAttributes.normal ?? []) applyLinear(target, normal);
  if (matrix.determinant() < 0) flipWinding(geometry);
}

function applyLinear(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, m: THREE.Matrix3) {
  const v = new THREE.Vector3();
  for (let i = 0; i < attribute.count; i++) {
    v.fromBufferAttribute(attribute, i).applyMatrix3(m);
    attribute.setXYZ(i, v.x, v.y, v.z);
  }
}

/** A mirroring transform turns faces inside out; this turns them back. */
function flipWinding(geometry: THREE.BufferGeometry) {
  const index = geometry.getIndex();
  if (!index) return;
  for (let i = 0; i + 2 < index.count; i += 3) {
    const b = index.getX(i + 1);
    index.setX(i + 1, index.getX(i + 2));
    index.setX(i + 2, b);
  }
  index.needsUpdate = true;
}

/**
 * The geometry of a skinned mesh as it is posed now, in the mesh's own space and without skinning:
 * positions, normals and morph target offsets.
 */
export function bakeSkinnedPose(mesh: THREE.SkinnedMesh): THREE.BufferGeometry {
  const geometry = mesh.geometry.clone();
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const skinIndex = geometry.getAttribute('skinIndex');
  const skinWeight = geometry.getAttribute('skinWeight');
  geometry.deleteAttribute('tangent');
  if (!skinIndex || !skinWeight) return geometry;
  const { bones, boneInverses } = mesh.skeleton;
  const boneMatrices = bones.map((b, i) => new THREE.Matrix4().multiplyMatrices(b ? b.matrixWorld : new THREE.Matrix4(), boneInverses[i]));
  const morphs = [...(geometry.morphAttributes.position ?? []), ...(geometry.morphAttributes.normal ?? [])];
  const m = new THREE.Matrix4();
  const sum = new THREE.Matrix4();
  const n3 = new THREE.Matrix3();
  const l3 = new THREE.Matrix3();
  const v = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    sum.set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    let total = 0;
    for (let j = 0; j < skinIndex.itemSize; j++) {
      const w = skinWeight.getComponent(i, j);
      if (!w) continue;
      total += w;
      const e = boneMatrices[skinIndex.getComponent(i, j)].elements;
      for (let k = 0; k < 16; k++) sum.elements[k] += e[k] * w;
    }
    if (total === 0) sum.identity();
    // In the mesh's space: bindMatrixInverse · skin · bindMatrix.
    m.multiplyMatrices(mesh.bindMatrixInverse, sum).multiply(mesh.bindMatrix);
    v.fromBufferAttribute(position, i).applyMatrix4(m);
    position.setXYZ(i, v.x, v.y, v.z);
    n3.getNormalMatrix(m);
    if (normal) {
      v.fromBufferAttribute(normal, i).applyMatrix3(n3).normalize();
      normal.setXYZ(i, v.x, v.y, v.z);
    }
    if (morphs.length) {
      l3.setFromMatrix4(m);
      for (const target of geometry.morphAttributes.position ?? []) {
        v.fromBufferAttribute(target, i);
        if (geometry.morphTargetsRelative) v.applyMatrix3(l3);
        else v.applyMatrix4(m);
        target.setXYZ(i, v.x, v.y, v.z);
      }
      for (const target of geometry.morphAttributes.normal ?? []) {
        v.fromBufferAttribute(target, i).applyMatrix3(n3);
        target.setXYZ(i, v.x, v.y, v.z);
      }
    }
  }
  position.needsUpdate = true;
  if (normal) normal.needsUpdate = true;
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/* ------------------------------------------------------------------------------------------------ */
/* The shape, measured in horizontal slices. */

const SLICES = 96;

/** A stretch of solid along X in a slice, with how deep it is. */
interface Span {
  lo: number;
  hi: number;
  zlo: number;
  zhi: number;
}

class Shape {
  readonly box = new THREE.Box3();
  readonly size = new THREE.Vector3();
  /** Every vertex, in the rig's space. */
  readonly points: Float32Array;
  /** Cross-sections at evenly spaced heights. */
  readonly spans: Span[][];
  readonly height: number;
  readonly cx: number;

  constructor(parts: Part[]) {
    let count = 0;
    for (const part of parts) count += part.geometry.getAttribute('position').count;
    this.points = new Float32Array(count * 3);
    let at = 0;
    for (const part of parts) {
      const position = part.geometry.getAttribute('position');
      for (let i = 0; i < position.count; i++, at += 3) {
        this.points[at] = position.getX(i);
        this.points[at + 1] = position.getY(i);
        this.points[at + 2] = position.getZ(i);
      }
    }
    this.box.setFromArray(this.points);
    this.box.getSize(this.size);
    this.height = this.size.y;
    this.cx = (this.box.min.x + this.box.max.x) / 2;
    this.spans = this.slice(parts);
  }

  /** The height of slice k, and the slice nearest a height (as a fraction 0..1 of the model's height). */
  yOf(t: number) {
    return this.box.min.y + t * this.height;
  }
  k(t: number) {
    return THREE.MathUtils.clamp(Math.round(t * SLICES - 0.5), 0, SLICES - 1);
  }

  private slice(parts: Part[]): Span[][] {
    const segments: number[][] = Array.from({ length: SLICES }, () => []);
    const step = this.height / SLICES;
    const min = this.box.min.y;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const cut: number[] = [];
    const edge = (p: THREE.Vector3, q: THREE.Vector3, y: number) => {
      if (p.y <= y === q.y <= y) return;
      const f = (y - p.y) / (q.y - p.y);
      cut.push(p.x + (q.x - p.x) * f, p.z + (q.z - p.z) * f);
    };
    for (const part of parts) {
      const position = part.geometry.getAttribute('position');
      const index = part.geometry.getIndex();
      const triangles = (index ? index.count : position.count) / 3;
      for (let t = 0; t < triangles; t++) {
        const ia = index ? index.getX(t * 3) : t * 3;
        const ib = index ? index.getX(t * 3 + 1) : t * 3 + 1;
        const ic = index ? index.getX(t * 3 + 2) : t * 3 + 2;
        a.fromBufferAttribute(position, ia);
        b.fromBufferAttribute(position, ib);
        c.fromBufferAttribute(position, ic);
        const lo = Math.min(a.y, b.y, c.y);
        const hi = Math.max(a.y, b.y, c.y);
        const k0 = Math.max(0, Math.ceil((lo - min) / step - 0.5));
        const k1 = Math.min(SLICES - 1, Math.floor((hi - min) / step - 0.5));
        for (let k = k0; k <= k1; k++) {
          const y = min + (k + 0.5) * step;
          cut.length = 0;
          edge(a, b, y);
          edge(b, c, y);
          edge(c, a, y);
          if (cut.length === 4) segments[k].push(cut[0], cut[1], cut[2], cut[3]);
        }
      }
    }
    const gap = this.height * 0.012;
    return segments.map((s) => {
      const pieces: Span[] = [];
      for (let i = 0; i < s.length; i += 4) {
        pieces.push({ lo: Math.min(s[i], s[i + 2]), hi: Math.max(s[i], s[i + 2]), zlo: Math.min(s[i + 1], s[i + 3]), zhi: Math.max(s[i + 1], s[i + 3]) });
      }
      pieces.sort((p, q) => p.lo - q.lo);
      const merged: Span[] = [];
      for (const p of pieces) {
        const last = merged[merged.length - 1];
        if (last && p.lo <= last.hi + gap) {
          last.hi = Math.max(last.hi, p.hi);
          last.zlo = Math.min(last.zlo, p.zlo);
          last.zhi = Math.max(last.zhi, p.zhi);
        } else merged.push({ ...p });
      }
      return merged;
    });
  }

  /** The piece of a slice the body's centre line runs through (or the nearest one). */
  central(k: number): Span | undefined {
    let best: Span | undefined;
    let bestDistance = Infinity;
    for (const s of this.spans[k]) {
      const d = this.cx < s.lo ? s.lo - this.cx : this.cx > s.hi ? this.cx - s.hi : 0;
      if (d < bestDistance) {
        best = s;
        bestDistance = d;
      }
    }
    return best;
  }

  width(k: number) {
    const s = this.central(k);
    return s ? s.hi - s.lo : 0;
  }

  /** Whether the slice passes between two legs: nothing on the centre line, something on both sides. */
  legsApart(k: number) {
    const spans = this.spans[k];
    return spans.some((s) => s.hi < this.cx) && spans.some((s) => s.lo > this.cx) && !spans.some((s) => s.lo <= this.cx && s.hi >= this.cx);
  }

  /** Toes point forward: the bottom of the feet reaches further forward than the shins. */
  facesBackward() {
    const mid = (k: number) => {
      const spans = this.spans[k];
      if (!spans.length) return 0;
      return (Math.min(...spans.map((s) => s.zlo)) + Math.max(...spans.map((s) => s.zhi))) / 2;
    };
    return mid(this.k(0.015)) - mid(this.k(0.2)) < -this.height * 0.004;
  }
}

/* ------------------------------------------------------------------------------------------------ */
/* The skeleton. */

/** Bones, each with its parent's index. Named like VRM humanoid bones, so the matcher finds them. */
const BONES: [string, number | null][] = [
  ['Hips', null],
  ['Spine', 0],
  ['Chest', 1],
  ['Neck', 2],
  ['Head', 3],
];
for (const side of ['Left', 'Right']) {
  const at = BONES.length;
  BONES.push(
    [`${side}Shoulder`, 2],
    [`${side}UpperArm`, at],
    [`${side}LowerArm`, at + 1],
    [`${side}Hand`, at + 2],
    [`${side}UpperLeg`, 0],
    [`${side}LowerLeg`, at + 4],
    [`${side}Foot`, at + 5],
    [`${side}Toes`, at + 6],
  );
}
const HIPS = 0, SPINE = 1, CHEST = 2, NECK = 3, HEAD = 4;
const SIDE = { left: 5, right: 13 } as const;
const SHOULDER = 0, UPPER_ARM = 1, LOWER_ARM = 2, HAND = 3, UPPER_LEG = 4, LOWER_LEG = 5, FOOT = 6, TOES = 7;

/**
 * A bone's place, and the line through the part of the body it moves (from `from` to `tail`, usually
 * starting at the bone itself) with how thick that part is.
 */
interface Joint {
  head: THREE.Vector3;
  from: THREE.Vector3;
  tail: THREE.Vector3;
  radius: number;
}

/** Landmarks used to decide which bones may move a vertex. */
interface Landmarks {
  crotchY: number;
  hipY: number;
  chestY: number;
  neckY: number;
  halfWidth: number;
  legsApart: boolean;
  /** The outer edge of each leg, beyond which a low piece is a hand rather than a leg. */
  legOuter: { left: number; right: number };
}

const landmarksOf = new WeakMap<Joint[], Landmarks>();

function fitSkeleton(shape: Shape): Joint[] {
  const { height: H, size, cx, box } = shape;
  if (!(H > 0) || shape.points.length < 24) throw new ModelProblem('The model is too small or too simple to be a character.');
  if (H < 0.55 * size.x) {
    throw new ModelProblem("It is much wider than it is tall, so it doesn't look like a person standing up. Auto-rigging needs a standing person with the arms held out (a T-pose or A-pose).");
  }
  if (size.z > 0.8 * H) {
    throw new ModelProblem("It is as deep as it is tall, so it doesn't look like a person standing up. Auto-rigging needs a standing person with the arms held out (a T-pose or A-pose).");
  }
  const y = (t: number) => shape.yOf(t);
  const zMid = (s: Span | undefined, fallback: number) => (s ? (s.zlo + s.zhi) / 2 : fallback);
  const zc = (box.min.z + box.max.z) / 2;
  const torsoZ = (t: number) => zMid(shape.central(shape.k(t)), zc);

  // Where the legs part: from the shins up to the crotch.
  let crotchT = 0.45;
  let legsApart = false;
  for (let k = shape.k(0.05); k <= shape.k(0.25); k++) {
    if (!shape.legsApart(k)) continue;
    let top = k;
    while (top + 1 < shape.k(0.68) && shape.legsApart(top + 1)) top++;
    crotchT = THREE.MathUtils.clamp((top + 1) / SLICES, 0.22, 0.62);
    legsApart = true;
    break;
  }

  // The neck: the topmost narrowing that has a wider head above it and wider shoulders below.
  let neckT = 0.84;
  const neckLo = shape.k(Math.max(crotchT + 0.15, 0.5));
  for (let k = shape.k(0.95); k >= neckLo; k--) {
    const w = shape.width(k);
    if (!(w > 0) || w > shape.width(k - 1) || w > shape.width(k + 1)) continue;
    let above = 0;
    let below = 0;
    for (let j = k + 1; j < SLICES; j++) above = Math.max(above, shape.width(j));
    for (let j = shape.k(crotchT); j < k; j++) below = Math.max(below, shape.width(j));
    if (above >= 1.15 * w && below >= 1.4 * w) {
      neckT = (k + 0.5) / SLICES;
      break;
    }
  }
  const torso = neckT - crotchT;

  // The hands: the far ends of the arms.
  const tip = (sign: 1 | -1) => {
    const edge = sign > 0 ? box.max.x : box.min.x;
    const sum = new THREE.Vector3();
    let n = 0;
    const p = shape.points;
    for (let i = 0; i < p.length; i += 3) {
      if (sign * (p[i] - edge) > -0.03 * H) {
        sum.y += p[i + 1];
        sum.z += p[i + 2];
        n++;
      }
    }
    return new THREE.Vector3(edge - sign * 0.012 * H, sum.y / n, sum.z / n);
  };
  const tips = { left: tip(1), right: tip(-1) };
  const tipT = ((tips.left.y + tips.right.y) / 2 - box.min.y) / H;
  const shoulderT = THREE.MathUtils.clamp(tipT, neckT - 0.16 * torso, neckT - 0.06 * torso);

  // The body's width, from its narrowest place between the hips and the chest (arms held away).
  let narrowest = Infinity;
  for (let k = shape.k(crotchT + 0.15 * torso); k <= shape.k(shoulderT - 0.2 * torso); k++) {
    const w = shape.width(k);
    if (w > 0) narrowest = Math.min(narrowest, w);
  }
  if (!Number.isFinite(narrowest)) narrowest = 0.2 * H;
  const bodyHalf = (narrowest / 2) * 1.1;
  for (const s of ['left', 'right'] as const) {
    if (Math.abs(tips[s].x - cx) < bodyHalf + 0.15 * H) {
      throw new ModelProblem(
        "Its arms aren't held out from the body, so the app can't tell them apart. Auto-rigging needs a person standing with the arms held out to the sides (a T-pose or A-pose).",
      );
    }
  }
  const halfWidth = THREE.MathUtils.clamp(bodyHalf, 0.04 * H, 0.16 * H);

  // Legs: the pieces of the low slices on either side of the centre line.
  const legs = { left: { x: 0, z: 0, outer: -Infinity, n: 0 }, right: { x: 0, z: 0, outer: Infinity, n: 0 } };
  if (legsApart) {
    for (let k = shape.k(0.08); k <= shape.k(crotchT * 0.75); k++) {
      const spans = shape.spans[k];
      const left = spans.filter((s) => s.lo > cx).sort((p, q) => p.lo - q.lo)[0];
      const right = spans.filter((s) => s.hi < cx).sort((p, q) => q.hi - p.hi)[0];
      if (!left || !right) continue;
      for (const [leg, s] of [[legs.left, left], [legs.right, right]] as const) {
        leg.x += (s.lo + s.hi) / 2;
        leg.z += zMid(s, zc);
        leg.n++;
      }
      legs.left.outer = Math.max(legs.left.outer, left.hi);
      legs.right.outer = Math.min(legs.right.outer, right.lo);
    }
  }
  for (const [s, sign] of [['left', 1], ['right', -1]] as const) {
    const leg = legs[s];
    if (leg.n) {
      leg.x /= leg.n;
      leg.z /= leg.n;
    } else {
      // Legs hidden in a dress or robe: a quarter of the way out.
      const low = shape.central(shape.k(0.2));
      const w = low ? low.hi - low.lo : 0.2 * H;
      leg.x = cx + sign * Math.max(0.045 * H, w / 4);
      leg.z = torsoZ(0.2);
      leg.outer = cx + sign * Math.max(0.09 * H, w / 2);
    }
  }

  const hipT = crotchT + 0.12 * torso;
  const neckBoneT = (shoulderT + neckT) / 2 + 0.01;
  const headT = neckT + 0.2 * (1 - neckT);
  const v = (x: number, t: number, z: number) => new THREE.Vector3(x, y(t), z);
  const centre = (t: number) => v(cx, t, torsoZ(t));
  const joints: Joint[] = new Array(BONES.length);
  const set = (i: number, head: THREE.Vector3, tail: THREE.Vector3, radius: number) => {
    joints[i] = { head, from: head, tail, radius: radius * H };
  };
  const spineT = hipT + 0.3 * (neckBoneT - hipT);
  const chestT = hipT + 0.65 * (neckBoneT - hipT);
  set(HIPS, centre(hipT), centre(spineT), 0.1);
  set(SPINE, centre(spineT), centre(chestT), 0.1);
  set(CHEST, centre(chestT), centre(neckBoneT), 0.1);
  set(NECK, centre(neckBoneT), centre(headT), 0.05);
  set(HEAD, centre(headT), v(cx, 0.97, torsoZ(headT)), 0.09);
  // The hips bone's part reaches down to the crotch, so the pelvis stays with the hips.
  joints[HIPS].from = centre(crotchT);

  const ankleT = 0.045 * Math.min(1.4, crotchT / 0.45);
  for (const [s, sign] of [['left', 1], ['right', -1]] as const) {
    const at = SIDE[s];
    const zs = torsoZ(shoulderT);
    const shoulder = v(cx + sign * 0.25 * halfWidth, neckBoneT - 0.01, zs);
    const upperArm = v(cx + sign * halfWidth, shoulderT, zs);
    const end = tips[s];
    const elbow = upperArm.clone().lerp(end, 0.42);
    const wrist = upperArm.clone().lerp(end, 0.755);
    set(at + SHOULDER, shoulder, upperArm, 0.05);
    set(at + UPPER_ARM, upperArm, elbow, 0.045);
    set(at + LOWER_ARM, elbow, wrist, 0.04);
    set(at + HAND, wrist, end, 0.035);

    // Legs straight down to the ankles; the foot from the ankle to the front of the toes.
    const leg = legs[s];
    const legZ = (t: number) => {
      const spans = shape.spans[shape.k(t)].filter((p) => (sign > 0 ? p.lo > cx - 0.01 * H : p.hi < cx + 0.01 * H));
      const near = spans.sort((p, q) => Math.abs((p.lo + p.hi) / 2 - leg.x) - Math.abs((q.lo + q.hi) / 2 - leg.x))[0];
      return legsApart ? zMid(near, leg.z) : leg.z;
    };
    const hip = v(leg.x, hipT - 0.02, legZ(Math.min(crotchT * 0.9, hipT)));
    const ankle = v(leg.x, ankleT, legZ(ankleT + 0.05));
    const knee = hip.clone().lerp(ankle, 0.5);
    knee.z = legZ((hipT - 0.02 + ankleT) / 2);
    // The front of the foot: the furthest forward point near the ground on this side.
    let toeZ = -Infinity;
    for (let k = 0; k <= shape.k(ankleT); k++) {
      for (const p of shape.spans[k]) if (sign > 0 ? p.hi > cx : p.lo < cx) toeZ = Math.max(toeZ, p.zhi);
    }
    if (!(toeZ > ankle.z + 0.02 * H)) toeZ = ankle.z + 0.06 * H;
    const toeTip = v(leg.x, 0.012, toeZ);
    const toes = v(leg.x, 0.015, ankle.z + 0.65 * (toeZ - ankle.z));
    set(at + UPPER_LEG, hip, knee, 0.07);
    set(at + LOWER_LEG, knee, ankle, 0.05);
    set(at + FOOT, ankle, toes, 0.04);
    set(at + TOES, toes, toeTip, 0.03);
  }
  landmarksOf.set(joints, {
    crotchY: y(crotchT),
    hipY: y(hipT),
    chestY: y(chestT),
    neckY: y(neckT),
    halfWidth,
    legsApart,
    legOuter: { left: legs.left.outer, right: legs.right.outer },
  });
  return joints;
}

/* ------------------------------------------------------------------------------------------------ */
/* Skin weights. */

/** Which side's bones may move a point: by the centre line. */
const sideOf = (x: number, cx: number) => (x >= cx ? 'left' : 'right');

/** The next bone along each chain: a bone's body part reaches to it (the others reach past their own joint). */
const CHAIN_CHILD = new Map<number, number>([
  [HIPS, SPINE],
  [SPINE, CHEST],
  [CHEST, NECK],
  [NECK, HEAD],
  ...(['left', 'right'] as const).flatMap((s): [number, number][] => [
    [SIDE[s] + SHOULDER, SIDE[s] + UPPER_ARM],
    [SIDE[s] + UPPER_ARM, SIDE[s] + LOWER_ARM],
    [SIDE[s] + LOWER_ARM, SIDE[s] + HAND],
    [SIDE[s] + UPPER_LEG, SIDE[s] + LOWER_LEG],
    [SIDE[s] + LOWER_LEG, SIDE[s] + FOOT],
    [SIDE[s] + FOOT, SIDE[s] + TOES],
  ]),
]);

/**
 * Puts joints where the user moved them. Each moved joint goes alone (its children stay put, as in
 * other auto-riggers' marker steps); the body parts between joints, and the lines the weights use to
 * tell arms, legs, neck and body apart, follow.
 */
function moveJoints(shape: Shape, joints: Joint[], moved: Record<string, [number, number, number]>) {
  const mark = landmarksOf.get(joints)!;
  const { cx, height: H } = shape;
  const delta = joints.map(() => new THREE.Vector3());
  BONES.forEach(([name], i) => {
    const at = moved[name];
    if (at) delta[i].copy(fixPoint(shape.box.min, H, at)).sub(joints[i].head);
  });
  const neckShare = (mark.neckY - joints[NECK].head.y) / (joints[HEAD].head.y - joints[NECK].head.y || 1);
  for (let i = 0; i < joints.length; i++) {
    const j = joints[i];
    const isFrom = j.from === j.head;
    j.head = j.head.clone().add(delta[i]);
    j.from = isFrom ? j.head : j.from.clone().add(delta[i]);
  }
  for (let i = 0; i < joints.length; i++) {
    const child = CHAIN_CHILD.get(i);
    joints[i].tail = child !== undefined ? joints[child].head : joints[i].tail.clone().add(delta[i]);
  }
  const mean = (bones: number[], axis: 'x' | 'y') => bones.reduce((s, b) => s + delta[b][axis], 0) / bones.length;
  mark.hipY = joints[HIPS].head.y;
  mark.chestY = joints[CHEST].head.y;
  mark.neckY = THREE.MathUtils.lerp(joints[NECK].head.y, joints[HEAD].head.y, neckShare);
  mark.crotchY += mean([SIDE.left + UPPER_LEG, SIDE.right + UPPER_LEG], 'y');
  const arms = (['left', 'right'] as const).map((s) => Math.abs(joints[SIDE[s] + UPPER_ARM].head.x - cx));
  mark.halfWidth = THREE.MathUtils.clamp((arms[0] + arms[1]) / 2, 0.03 * H, 0.2 * H);
  for (const s of ['left', 'right'] as const) mark.legOuter[s] += mean([UPPER_LEG, LOWER_LEG, FOOT].map((b) => SIDE[s] + b), 'x');
}

/** How sharply weights fall off with distance: 0.5 (the app's own) gives the power 6 it was tuned with. */
export const sharpness = (softness = 0.5) => 10 - 8 * THREE.MathUtils.clamp(softness, 0, 1);

function weigher(shape: Shape, joints: Joint[], softness?: number) {
  const power = sharpness(softness);
  const mark = landmarksOf.get(joints)!;
  const { cx, height: H } = shape;
  const tolerance = 0.006 * H;
  const torsoBones = [HIPS, SPINE, CHEST, NECK, HEAD, SIDE.left + SHOULDER, SIDE.right + SHOULDER];
  const armBones = (s: 'left' | 'right') => [SHOULDER, UPPER_ARM, LOWER_ARM, HAND].map((b) => SIDE[s] + b);
  const legBones = (s: 'left' | 'right') => [UPPER_LEG, LOWER_LEG, FOOT, TOES].map((b) => SIDE[s] + b);

  /** Whether a point lies in a piece of its slice that is an arm held away from the body. */
  const inLooseArm = (p: THREE.Vector3) => {
    const k = shape.k((p.y - shape.box.min.y) / H);
    for (const j of [k, k - 1, k + 1]) {
      if (j < 0 || j >= SLICES) continue;
      const span = shape.spans[j].find((s) => p.x >= s.lo - tolerance && p.x <= s.hi + tolerance);
      if (!span) continue;
      if (span.lo <= cx && span.hi >= cx) return false;
      if (p.y > mark.crotchY) return true;
      // Below the crotch: only a piece beyond the legs is a hand.
      return span.lo > mark.legOuter.left + tolerance || span.hi < mark.legOuter.right - tolerance;
    }
    return false;
  };

  const a = new THREE.Vector3();
  const closest = new THREE.Vector3();
  const line = new THREE.Line3();
  const candidates: number[] = [];
  const scores: [number, number][] = [];
  return (p: THREE.Vector3, index: Uint16Array, weight: Float32Array, at: number) => {
    const s = sideOf(p.x, cx);
    candidates.length = 0;
    if (inLooseArm(p)) candidates.push(...armBones(s));
    else if (p.y > mark.chestY && Math.abs(p.x - cx) > mark.halfWidth * 1.05) candidates.push(...armBones(s), CHEST);
    else if (p.y < mark.crotchY) {
      candidates.push(...legBones(s));
      if (!mark.legsApart) candidates.push(...legBones(s === 'left' ? 'right' : 'left').slice(0, 1));
      if (p.y > mark.crotchY - 0.1 * H || !mark.legsApart) candidates.push(HIPS);
    } else if (p.y > mark.neckY + 0.02 * H) candidates.push(NECK, HEAD);
    else {
      candidates.push(...torsoBones);
      if (p.y < mark.hipY + 0.06 * H) candidates.push(SIDE.left + UPPER_LEG, SIDE.right + UPPER_LEG);
      if (p.y > mark.chestY) candidates.push(SIDE[s] + UPPER_ARM);
    }
    scores.length = 0;
    let total = 0;
    for (const b of candidates) {
      const part = joints[b];
      line.set(part.from, part.tail);
      line.closestPointToPoint(p, true, closest);
      const d = Math.max(a.copy(p).sub(closest).length() / part.radius, 0.05);
      const w = 1 / d ** power;
      scores.push([b, w]);
      total += w;
    }
    scores.sort((x, y) => y[1] - x[1]);
    // Up to four bones; tiny shares are dropped so parts don't drag each other along.
    let kept = 0;
    for (let i = 0; i < 4 && i < scores.length; i++) if (scores[i][1] >= total * 0.04) kept += scores[i][1];
    for (let i = 0; i < 4; i++) {
      const score = scores[i];
      const keep = score && score[1] >= total * 0.04;
      index[at + i] = keep ? score[0] : 0;
      weight[at + i] = keep ? score[1] / kept : 0;
    }
  };
}
