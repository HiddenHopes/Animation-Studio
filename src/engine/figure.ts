import * as THREE from 'three';
import type { CharacterPose } from './pose';
import { Dynamics, type ChainOptions } from './dynamics';
import { extent, meshSolids, traceSurface, type Solid, type SurfaceMesh, type V3 } from './sdf';
import { HUMAN_BONES, type Expression, type HumanBone, type Vec3 } from './types';

/** A character drawn from simple shapes; the Mannequin and every built-in character are one. */
export interface ProceduralBody {
  readonly root: THREE.Object3D;
  readonly bones: Map<HumanBone, THREE.Object3D>;
  applyPose(pose: CharacterPose): void;
  setExpressions(weights: Partial<Record<Expression, number>>): void;
  /** Turns the eyes: x to the character's left, y up, in radians. */
  setGaze?(x: number, y: number): void;
  /** Lifts the brows for emphasis while speaking (0–1), on top of the expression. */
  setAccent?(brows: number): void;
  setColor(color: string): void;
  /** Movement of its own after the pose is applied, such as a swaying tail that wags when happy and droops when sad. */
  animate?(time: number, tail?: { wag: number; droop: number }): void;
  dispose(): void;
}

/** A bone beyond the humanoid set: tail segments, or extra joints in a long neck. */
export interface ExtraBone {
  name: string;
  parent: string;
  offset: Vec3;
  /** Takes an equal share of this humanoid bone's turn, so a long neck bends along its length. */
  follow?: HumanBone;
}

/** Bone lengths in metres. Motions only rotate bones, so any proportions play the whole library. */
export interface Proportions {
  /** Half the distance between the legs. */
  hip: number;
  upperLeg: number;
  lowerLeg: number;
  /** Height of the ankle (foot bone) above the ground. */
  ankle: number;
  spine: number;
  chest: number;
  /** From the chest bone up to the neck. */
  upperChest: number;
  neck: number;
  /** Sideways offset of the shoulders from the chest bone. */
  shoulder: number;
  shoulderY: number;
  upperArm: number;
  lowerArm: number;
  /** Bones that point another way than a person's (a dinosaur's spine runs forward), by bone. */
  offsets?: Partial<Record<HumanBone, Vec3>>;
  /** Extra bones, such as a tail; listed parents first. */
  extras?: ExtraBone[];
  /** Humanoid bones hung on an extra bone instead, such as a head at the end of a long neck. */
  parents?: Partial<Record<HumanBone, string>>;
  /** Four legs: the arm bones are front legs pointing down, stepping with the opposite hind leg. */
  frontLegs?: boolean;
}

/** The Mannequin's proportions; motions were authored for them. */
export const ADULT: Proportions = {
  hip: 0.1,
  upperLeg: 0.42,
  lowerLeg: 0.41,
  ankle: 0.06,
  spine: 0.1,
  chest: 0.15,
  upperChest: 0.2,
  neck: 0.08,
  shoulder: 0.19,
  shoulderY: 0.17,
  upperArm: 0.27,
  lowerArm: 0.25,
};

const HIP_DROP = 0.06;
const ADULT_HIPS = 0.95;

export const hipsHeight = (p: Proportions) => HIP_DROP + p.upperLeg + p.lowerLeg + p.ankle;

export type Side = 'left' | 'right';
/** Each side with its sign along X (the character's left is +X). */
export const SIDES: [Side, number][] = [
  ['left', 1],
  ['right', -1],
];

function skeleton(p: Proportions): [string, string | null, Vec3][] {
  const bones: [HumanBone, HumanBone | null, Vec3][] = [
    ['hips', null, [0, hipsHeight(p), 0]],
    ['spine', 'hips', [0, p.spine, 0]],
    ['chest', 'spine', [0, p.chest, 0]],
    ['neck', 'chest', [0, p.upperChest, 0]],
    ['head', 'neck', [0, p.neck, 0]],
  ];
  for (const [side, s] of SIDES) {
    bones.push(
      [`${side}UpperArm`, 'chest', [s * p.shoulder, p.shoulderY, 0]],
      [`${side}LowerArm`, `${side}UpperArm`, [s * p.upperArm, 0, 0]],
      [`${side}Hand`, `${side}LowerArm`, [s * p.lowerArm, 0, 0]],
      [`${side}UpperLeg`, 'hips', [s * p.hip, -HIP_DROP, 0]],
      [`${side}LowerLeg`, `${side}UpperLeg`, [0, -p.upperLeg, 0]],
      [`${side}Foot`, `${side}LowerLeg`, [0, -p.lowerLeg, 0]],
    );
  }
  const all: [string, string | null, Vec3][] = [
    ...bones.map(([name, parent, offset]): [string, string | null, Vec3] => [name, p.parents?.[name] ?? parent, p.offsets?.[name] ?? offset]),
    ...(p.extras ?? []).map((e): [string, string | null, Vec3] => [e.name, e.parent, e.offset]),
  ];
  // Parents before children (a head may hang on an extra neck bone listed after it).
  const ordered: [string, string | null, Vec3][] = [];
  const placed = new Set<string>();
  while (ordered.length < all.length) {
    const before = ordered.length;
    for (const bone of all) {
      if (placed.has(bone[0]) || (bone[1] !== null && !placed.has(bone[1]))) continue;
      ordered.push(bone);
      placed.add(bone[0]);
    }
    if (ordered.length === before) throw new Error('A bone hangs on a bone that does not exist.');
  }
  return ordered;
}

/** Where a bone sits at rest, in the character's own space. */
export function restOf(p: Proportions, bone: string): Vec3 {
  const at = new Map<string, Vec3>();
  for (const [name, parent, o] of skeleton(p)) {
    const base = parent ? at.get(parent)! : ([0, 0, 0] as Vec3);
    at.set(name, [base[0] + o[0], base[1] + o[1], base[2] + o[2]]);
  }
  return at.get(bone) ?? [0, 0, 0];
}

export type Axis = 'x' | '-x' | 'y' | '-y' | 'z' | '-z';

export interface PartOptions {
  rotation?: Vec3;
  scale?: Vec3;
  /** Turns the part's +Z towards this direction (used for features on a round head). */
  facing?: Vec3;
  /** Keep it a separate rigid shape instead of sculpting it into the body. */
  mesh?: boolean;
  /** How softly a sculpted part blends into the body, in metres. */
  blend?: number;
}

export interface SolidOptions {
  rotation?: Vec3;
  blend?: number;
  /** Keeps only the side of each plane its normal points to; normal and point in bone space. */
  clip?: { n: Vec3; p: Vec3 }[];
  /** Cross-section squash of a limb, in the bone's axes. */
  squash?: Vec3;
  /** Only colours the body where it overlaps (markings, a pale belly); adds no shape. */
  paint?: boolean;
  /** Meshed apart from the body (hair, a skirt): it doesn't blend in, and the body near it doesn't move with it. */
  layer?: string;
}

type Parent = string | THREE.Object3D;
const IS_HUMAN_BONE = new Set<string>(HUMAN_BONES);

/** Builds sculpted solids for a rigid piece, in its parent's space. */
export interface SculptPart {
  ellipsoid(centre: Vec3, radii: Vec3, material: THREE.Material, o?: SolidOptions): void;
  limb(from: Vec3, to: Vec3, r1: number, r2: number, material: THREE.Material, o?: SolidOptions): void;
}
type Weights = Partial<Record<Expression, number>>;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** The moving parts of a face, driven by expression weights (emotions, blinks and visemes). */
export class Face {
  /** Simple eyes that squash to blink (kept for shapes without lids). */
  readonly eyes: THREE.Object3D[] = [];
  /** Eyelids: upper lids close for blinks and squints, lower lids rise for smiles. */
  readonly lids: { pivot: THREE.Object3D; upper: boolean }[] = [];
  /** Eyeballs that turn to look around. */
  readonly balls: THREE.Object3D[] = [];
  readonly brows: { mesh: THREE.Object3D; side: number; y: number; lift: number }[] = [];
  /** Half-tori; flipping scale.y turns a smile into a frown. */
  readonly smiles: THREE.Mesh[] = [];
  /** Dark ellipsoids that grow as the mouth opens. */
  readonly mouths: THREE.Mesh[] = [];
  /** Mouths with shapes to blend: smile, frown, aa, oh, ou, ee (in that order). */
  readonly shapedMouths: THREE.Mesh[] = [];
  /** Hinged lower beaks or jaws. */
  readonly jaws: { pivot: THREE.Object3D; max: number }[] = [];

  set(w: Weights) {
    const v = (e: Expression) => w[e] ?? 0;

    const curve = v('happy') + 0.4 * v('relaxed') - 1.1 * v('sad') - 0.8 * v('angry');
    for (const smile of this.smiles) {
      smile.scale.set(1 + 0.3 * v('happy') + 0.3 * v('ee'), Math.sign(curve || 1) * Math.max(Math.abs(curve), 0.15), 1);
    }

    const open = Math.min(1, v('aa') + 0.8 * v('oh') + 0.5 * v('ou') + 0.3 * v('ee') + 0.35 * v('ih') + 0.8 * v('surprised'));
    const narrow = 1 - 0.4 * Math.min(1, v('ou') + v('oh'));
    for (const mouth of this.mouths) {
      mouth.visible = open > 0.05;
      mouth.scale.set(narrow * (1 + 0.4 * v('ee')), open * 0.9, 0.4);
    }
    for (const jaw of this.jaws) jaw.pivot.rotation.x = open * jaw.max;

    // Speech shapes share what is left of one "open" budget so they never add up to a gaping mouth.
    let aa = v('aa');
    let oh = v('oh') + 0.75 * v('surprised');
    let ou = v('ou');
    let ee = v('ee') + 0.6 * v('ih');
    const spoken = aa + oh + ou + ee;
    if (spoken > 1) [aa, oh, ou, ee] = [aa, oh, ou, ee].map((x) => x / spoken);
    const smile = Math.max(0, curve) * (1 - 0.5 * Math.min(1, spoken));
    const frown = Math.max(0, -curve);
    for (const mouth of this.shapedMouths) {
      const influences = mouth.morphTargetInfluences!;
      [smile, frown, aa, oh, ou, ee].forEach((x, i) => (influences[i] = clamp01(x)));
    }

    const eyeScale = Math.max(0.08, 1 - 0.92 * v('blink') - 0.45 * v('happy')) * (1 + 0.25 * v('surprised'));
    for (const eye of this.eyes) eye.scale.set(1 + 0.2 * v('surprised'), eyeScale, 1);

    // The upper lid rests a little over the iris; it drops for blinks and squints and lifts in surprise.
    const closure = clamp01(v('blink') + 0.1 * v('happy') + 0.3 * v('angry') + 0.24 * v('sad'));
    const upper = -0.6 - 0.6 * v('surprised') * (1 - closure) + 2.15 * closure;
    // Lower lids rise in a smile and in a hard stare.
    const lower = 0.8 - 0.3 * v('happy') - 0.25 * v('angry');
    for (const lid of this.lids) lid.pivot.rotation.x = lid.upper ? upper : lower;

    // Positive roll drops a brow's inner end (angry); negative raises it (sad). Mirrored per side.
    const tilt = 0.7 * v('angry') - 0.65 * v('sad');
    const lift = 1.6 * v('surprised') - 0.8 * v('angry') + 0.35 * v('sad') + 0.25 * v('happy');
    for (const brow of this.brows) {
      brow.mesh.rotation.z = brow.side * tilt;
      brow.mesh.position.y = brow.y + lift * brow.lift;
    }
  }

  gaze(x: number, y: number) {
    for (const ball of this.balls) ball.rotation.set(-y, x, 0);
  }

  /** Raises the brows a little for a stressed word; call after set(), which places them. */
  accent(amount: number) {
    if (amount <= 0) return;
    for (const brow of this.brows) brow.mesh.position.y += 0.6 * amount * brow.lift;
  }
}

/** Sculpted bodies, by what they are made of, so the same look is only meshed once. */
const MESH_CACHE = new Map<string, SurfaceMesh>();

/**
 * Builds a character on the humanoid skeleton. Round parts on bones are sculpted into one smooth,
 * skinned body; features that move on their own (eyes, mouth, beaks) and thin details stay separate.
 * Bones use VRM names and a zero-rotation T-pose, so the motion library plays on it exactly as on the
 * Mannequin or a VRM.
 */
export class Figure implements ProceduralBody {
  readonly root = new THREE.Group();
  readonly bones = new Map<HumanBone, THREE.Object3D>();
  readonly face = new Face();
  /** The material that follows the character's colour (clothes or fur). */
  readonly primary: THREE.MeshStandardMaterial;
  /** Where the eyes sit on the head (head-bone space), for glasses and the like. */
  readonly eyeSpots: { position: Vec3; normal: Vec3; size: number }[] = [];
  /** How strongly the skin is blotched (0 = flat colour), for scaly or leathery hides. */
  mottle = 0;
  /**
   * When set, everything sculpted on the head bone is meshed on its own at this finer cell size (metres)
   * and rides rigidly on the head, so a face can have a real nose, lips, cheekbones and ears. The neck
   * runs up inside it.
   */
  headDetail = 0;
  private readonly hipsRest: THREE.Vector3;
  private readonly hipsScale: number;
  private readonly rest = new Map<string, Vec3>();
  private readonly boneOrder: string[] = [];
  private readonly allBones = new Map<string, THREE.Bone>();
  /** Extra bones that share a humanoid bone's turn, and how many share each. */
  private readonly followers: { bone: THREE.Object3D; follow: HumanBone }[] = [];
  private readonly shares = new Map<HumanBone, number>();
  private readonly tails: { bones: THREE.Object3D[]; amount: number }[] = [];
  private readonly dynamics = new Dynamics();
  private readonly solids: Solid[] = [];
  /** Rigid sculpted pieces (jaws), meshed on their own. */
  private readonly pieces: { parent: THREE.Object3D; solids: Solid[] }[] = [];
  /** Materials used by sculpted parts, in palette order. */
  private readonly palette: THREE.MeshStandardMaterial[] = [];
  private readonly surfaces: { mesh: THREE.Mesh; surface: SurfaceMesh }[] = [];
  // Owned explicitly: props attached to the hands are children of the bones and must not be disposed with them.
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  constructor(
    readonly proportions: Proportions,
    color: string,
  ) {
    this.primary = this.material(color);
    for (const [name, parent, offset] of skeleton(proportions)) {
      const bone = new THREE.Bone();
      bone.name = name;
      bone.position.set(...offset);
      (parent ? this.allBones.get(parent)! : this.root).add(bone);
      this.allBones.set(name, bone);
      if (IS_HUMAN_BONE.has(name)) this.bones.set(name as HumanBone, bone);
      this.boneOrder.push(name);
      const base = parent ? this.rest.get(parent)! : ([0, 0, 0] as Vec3);
      this.rest.set(name, [base[0] + offset[0], base[1] + offset[1], base[2] + offset[2]]);
    }
    for (const extra of proportions.extras ?? []) {
      if (!extra.follow) continue;
      this.followers.push({ bone: this.allBones.get(extra.name)!, follow: extra.follow });
      this.shares.set(extra.follow, (this.shares.get(extra.follow) ?? 1) + 1);
    }
    const hips = hipsHeight(proportions);
    // A long body may set its hips back from the centre (a quadruped stands centred over its position).
    this.hipsRest = new THREE.Vector3(...this.rest.get('hips')!);
    // Motions move the hips in metres for an adult; shorter characters move proportionally less.
    this.hipsScale = hips / ADULT_HIPS;
  }

  bone(name: string): THREE.Object3D {
    const bone = this.allBones.get(name);
    if (!bone) throw new Error(`No bone called ${name}.`);
    return bone;
  }

  /**
   * A material for sculpting or parts. `kind` says what the surface is made of, which gives the
   * sculpted body its fine detail up close: pores on skin, a knit on cloth, strands in hair, fuzz on fur.
   */
  material(color: string, roughness = 0.6, kind: SurfaceKind = 'plain'): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial({ color, roughness });
    m.userData.surface = kind;
    this.materials.push(m);
    return m;
  }

  /** Marks what an existing material is made of (e.g. the primary colour as cloth or fur). */
  surfaceKind<T extends THREE.Material>(material: T, kind: SurfaceKind): T {
    material.userData.surface = kind;
    return material;
  }

  /** Takes ownership of a material made elsewhere, so it is disposed with the figure. */
  own<T extends THREE.Material>(material: T): T {
    this.materials.push(material);
    return material;
  }

  part(parent: Parent, geometry: THREE.BufferGeometry, material: THREE.Material, position: Vec3, options: PartOptions = {}) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...position);
    place(mesh, options);
    this.resolve(parent).add(mesh);
    this.geometries.push(geometry);
    return mesh;
  }

  /** A ball (or, scaled, an ellipsoid): sculpted into the body when on a bone, else its own mesh. */
  sphere(parent: Parent, radius: number, material: THREE.Material, position: Vec3, options: PartOptions = {}) {
    if (typeof parent === 'string' && !options.mesh) {
      const s = options.scale ?? [1, 1, 1];
      this.ellipsoid(parent, position, [radius * s[0], radius * s[1], radius * s[2]], material, { rotation: options.rotation, blend: options.blend });
      return undefined;
    }
    return this.part(parent, new THREE.SphereGeometry(radius, 24, 16), material, position, options);
  }

  /** A capsule running `length` from `start` along `axis`; `scale` is in the parent's axes. */
  capsule(parent: Parent, axis: Axis, length: number, radius: number, material: THREE.Material, start: Vec3 = [0, 0, 0], scale?: Vec3) {
    const sign = axis.startsWith('-') ? -1 : 1;
    const dir = axis.replace('-', '') as 'x' | 'y' | 'z';
    const index = { x: 0, y: 1, z: 2 }[dir];
    if (typeof parent === 'string') {
      const from: Vec3 = [...start];
      const to: Vec3 = [...start];
      from[index] += sign * Math.min(radius, length / 2);
      to[index] += sign * Math.max(length - radius, length / 2);
      this.limb(parent, from, to, radius, radius, material, { squash: scale });
      return undefined;
    }
    const geometry = new THREE.CapsuleGeometry(radius, Math.max(length - 2 * radius, 0.001), 6, 16);
    const centre: Vec3 = [...start];
    centre[index] += (sign * length) / 2;
    const mesh = this.part(parent, geometry, material, centre);
    const [sx, sy, sz] = scale ?? [1, 1, 1];
    if (dir === 'x') {
      mesh.rotation.z = Math.PI / 2; // local Y lies along X, so X and Y scales swap
      mesh.scale.set(sy, sx, sz);
    } else if (dir === 'z') {
      mesh.rotation.x = Math.PI / 2; // local Y lies along Z and local Z along -Y
      mesh.scale.set(sx, sz, sy);
    } else {
      mesh.scale.set(sx, sy, sz);
    }
    return mesh;
  }

  /** A sculpted ellipsoid on a bone (centre and radii in the bone's space). */
  ellipsoid(bone: string, centre: Vec3, radii: Vec3, material: THREE.Material, o: SolidOptions = {}) {
    this.addSolid(bone, material, o, ellipsoidShape(this.toModel(bone, centre), radii, o));
  }

  /** A sculpted capsule from `from` to `to`, tapering from radius `r1` to `r2`. */
  limb(bone: string, from: Vec3, to: Vec3, r1: number, r2: number, material: THREE.Material, o: SolidOptions = {}) {
    this.addSolid(bone, material, o, limbShape(this.toModel(bone, from), this.toModel(bone, to), r1, r2, o));
  }

  /**
   * A smooth tube from `from` to `to` (bone space) whose half-width and half-depth follow `profile`,
   * evenly spaced along it: a torso, a limb or an animal's barrel without lumps where shapes meet.
   * `across` is the direction the width runs (default: sideways, or forwards for a sideways tube).
   */
  loft(bone: string, from: Vec3, to: Vec3, profile: [number, number][], material: THREE.Material, o: SolidOptions & { across?: Vec3 } = {}) {
    this.addSolid(bone, material, o, loftShape(this.toModel(bone, from), this.toModel(bone, to), profile, o));
  }

  /**
   * A rigid sculpted piece meshed on its own and hung on `parent`, such as a lower jaw that opens:
   * it can't stretch into the body, so opening it shows a real mouth. Coordinates are in the parent's space.
   */
  sculpt(parent: THREE.Object3D, build: (part: SculptPart) => void) {
    const solids: Solid[] = [];
    const add = (material: THREE.Material, o: SolidOptions, shape: Omit<Solid, 'colour' | 'bone'>) => {
      const clip = o.clip?.map((c) => ({ n: c.n as V3, p: c.p as V3 }));
      solids.push({ ...shape, ...(clip && { clip }), ...(o.paint && { paint: true }), colour: this.paletteIndex(material), bone: 0 });
    };
    build({
      ellipsoid: (centre, radii, material, o = {}) => add(material, o, ellipsoidShape(centre as V3, radii, o)),
      limb: (from, to, r1, r2, material, o = {}) => add(material, o, limbShape(from as V3, to as V3, r1, r2, o)),
    });
    this.pieces.push({ parent, solids });
  }

  /** Makes a chain of extra bones sway like a tail: gently at rest, and swinging with each step. */
  tail(bones: string[], amount = 1) {
    this.tails.push({ bones: bones.map((b) => this.bone(b)), amount });
  }

  /**
   * Makes a chain of extra bones hang and swing like hair or cloth. `tip` is where the last segment
   * ends, in the last bone's space. Returns the chain's number, for `linkSwings`.
   */
  swing(bones: string[], tip: Vec3, o?: ChainOptions): number {
    return this.dynamics.addChain(bones.map((b) => this.bone(b)), new THREE.Vector3(...tip), o);
  }

  /** Keeps two swinging chains side by side, like neighbouring panels of a skirt. */
  linkSwings(a: number, b: number) {
    this.dynamics.link(a, b);
  }

  /** Part of the body that swinging chains slide over: a capsule between a point on each of two bones. */
  collider(boneA: string, a: Vec3, boneB: string, b: Vec3, radius: number) {
    this.dynamics.addCollider(this.bone(boneA), new THREE.Vector3(...a), this.bone(boneB), new THREE.Vector3(...b), radius);
  }

  /** Hollows out a ball, e.g. an eye socket. */
  carve(bone: string, centre: Vec3, radius: number, blend = 0.008) {
    this.solids.push({ kind: 'ellipsoid', at: this.toModel(bone, centre), r: [radius, radius, radius], blend, subtract: true, colour: 0, bone: this.boneOrder.indexOf(bone) });
  }

  /** Where a ray from `from` towards `dir` (bone space) leaves the body sculpted so far. */
  surface(bone: string, from: Vec3, dir: Vec3): { position: Vec3; normal: Vec3 } | null {
    const hit = traceSurface(this.solids, this.toModel(bone, from), dir as V3, 1);
    if (!hit) return null;
    const base = this.rest.get(bone)!;
    return { position: [hit.point[0] - base[0], hit.point[1] - base[1], hit.point[2] - base[2]], normal: hit.normal };
  }

  /** An empty node to hang parts on, such as a hinged jaw. */
  pivot(parent: Parent, position: Vec3, options?: PartOptions): THREE.Object3D {
    const node = new THREE.Object3D();
    node.position.set(...position);
    place(node, options ?? {});
    this.resolve(parent).add(node);
    return node;
  }

  /** Call once every part is added: meshes and skins the sculpted body. */
  finish(): this {
    if (this.solids.length) this.buildBody();
    for (const piece of this.pieces) this.buildPiece(piece.parent, piece.solids);
    this.root.traverse((o) => {
      o.castShadow = true;
    });
    this.face.set({});
    return this;
  }

  applyPose(pose: CharacterPose) {
    for (const [name, q] of pose.rotations) {
      const bone = this.bones.get(name);
      if (!bone) continue;
      const share = this.shares.get(name);
      if (share) bone.quaternion.identity().slerp(q, 1 / share);
      else bone.quaternion.copy(q);
    }
    for (const { bone, follow } of this.followers) {
      const q = pose.rotations.get(follow);
      if (q) bone.quaternion.identity().slerp(q, 1 / this.shares.get(follow)!);
      else bone.quaternion.identity();
    }
    this.bones.get('hips')!.position.copy(this.hipsRest).addScaledVector(pose.hips, this.hipsScale);
  }

  animate(time: number, tail = { wag: 0, droop: 0 }) {
    this.dynamics.update(this.root, time);
    if (!this.tails.length) return;
    // The left thigh's swing (radians, forward positive) sets the rhythm of a walk.
    const thigh = this.bones.get('leftUpperLeg')!.quaternion;
    const stride = -2 * Math.asin(Math.max(-1, Math.min(1, thigh.x)));
    for (const { bones, amount } of this.tails) {
      bones.forEach((bone, i) => {
        const k = (i + 1) / bones.length;
        // A happy wag is quick and wide, from the base; a sad tail hangs low and barely moves.
        const wag = tail.wag * 0.32 * Math.sin(time * 13 - i * 0.5) * (i === 0 ? 1 : 0.55);
        const calm = 1 - 0.7 * tail.droop;
        const sway = (0.06 * Math.sin(time * 1.3 - i * 0.65) * (0.5 + k) + 0.3 * stride * k) * calm + wag;
        const lift = 0.025 * Math.sin(time * 0.8 - i * 0.5) + (i === 0 ? 0.35 * tail.droop - 0.15 * tail.wag : 0);
        bone.rotation.set(lift * amount, sway * amount, 0);
      });
    }
  }

  setExpressions(weights: Weights) {
    this.face.set(weights);
  }

  setGaze(x: number, y: number) {
    this.face.gaze(x, y);
  }

  setAccent(brows: number) {
    this.face.accent(brows);
  }

  setColor(color: string) {
    if (`#${this.primary.color.getHexString()}` === color.toLowerCase()) return;
    this.primary.color.set(color);
    this.paintBody();
  }

  dispose() {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }

  private toModel(bone: string, p: Vec3): V3 {
    const base = this.rest.get(bone);
    if (!base) throw new Error(`No bone called ${bone}.`);
    return [base[0] + p[0], base[1] + p[1], base[2] + p[2]];
  }

  private paletteIndex(material: THREE.Material): number {
    const m = material as THREE.MeshStandardMaterial;
    const i = this.palette.indexOf(m);
    return i >= 0 ? i : this.palette.push(m) - 1;
  }

  private addSolid(bone: string, material: THREE.Material, o: SolidOptions, solid: Omit<Solid, 'colour' | 'bone'>) {
    const clip = o.clip?.map((c) => ({ n: c.n as V3, p: this.toModel(bone, c.p) }));
    this.solids.push({ ...solid, ...(clip && { clip }), ...(o.paint && { paint: true }), ...(o.layer && { layer: o.layer }), colour: this.paletteIndex(material), bone: this.boneOrder.indexOf(bone) });
  }

  /** The grid cell for meshing: fine for small characters, coarser for big ones so meshing stays quick. */
  private cellFor(solids: Solid[]): number {
    // Finer cells for small characters, so a duck's face is as detailed as a man's.
    const base = Math.max(0.0075, Math.min(0.0105, hipsHeight(this.proportions) * 0.011));
    const budget = Math.cbrt(extent(solids).volume / MAX_CELLS);
    return Math.min(0.03, Math.max(base, Math.ceil(budget * 2000) / 2000));
  }

  private surfaceOf(solids: Solid[], cell: number, bones: number): SurfaceMesh {
    const key = `${cell}|${bones}|${JSON.stringify(solids)}`;
    let surface = MESH_CACHE.get(key);
    if (!surface) {
      surface = meshSolids(solids, cell, bones);
      MESH_CACHE.set(key, surface);
    }
    return surface;
  }

  private bodyMaterial(): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62 });
    material.onBeforeCompile = surfaceShader;
    material.customProgramCacheKey = () => 'figure-surface';
    this.materials.push(material);
    return material;
  }

  private buildPiece(parent: THREE.Object3D, solids: Solid[], cell = Math.min(this.cellFor(solids), 0.009)) {
    const surface = this.surfaceOf(solids, cell, 1);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(surface.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(surface.normals, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(surface.positions.length), 3));
    geometry.setAttribute('surface', new THREE.BufferAttribute(new Float32Array((surface.positions.length / 3) * 2), 2));
    geometry.setIndex(new THREE.BufferAttribute(surface.index, 1));
    this.geometries.push(geometry);
    const mesh = new THREE.Mesh(geometry, this.bodyMaterial());
    mesh.receiveShadow = true;
    parent.add(mesh);
    this.surfaces.push({ mesh, surface });
    this.paintBody();
  }

  private buildBody() {
    let solids = this.solids;
    if (this.headDetail) {
      // The head on its own, finer, in the head bone's space; the rest of the body as usual.
      const head = this.boneOrder.indexOf('head');
      const [hx, hy, hz] = this.rest.get('head')!;
      const local = (p: V3): V3 => [p[0] - hx, p[1] - hy, p[2] - hz];
      const own = solids
        .filter((s) => s.bone === head)
        .map((s) => ({ ...s, at: local(s.at), ...(s.to && { to: local(s.to) }), ...(s.clip && { clip: s.clip.map((c) => ({ n: c.n, p: local(c.p) })) }), bone: 0 }));
      solids = solids.filter((s) => s.bone !== head);
      if (own.some((s) => !s.subtract && !s.paint)) this.buildPiece(this.bone('head'), own, this.headDetail);
    }
    // Hair and loose clothes each get their own skinned mesh.
    const layers = [...new Set(solids.map((s) => s.layer).filter((l): l is string => !!l))];
    for (const layer of layers) this.buildSkinned(solids.filter((s) => s.layer === layer));
    this.buildSkinned(solids.filter((s) => !s.layer));
  }

  private buildSkinned(solids: Solid[]) {
    if (!solids.some((s) => !s.subtract && !s.paint)) return;
    const surface = this.surfaceOf(solids, this.cellFor(solids), this.boneOrder.length);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(surface.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(surface.normals, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(surface.positions.length), 3));
    geometry.setAttribute('surface', new THREE.BufferAttribute(new Float32Array((surface.positions.length / 3) * 2), 2));
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(surface.skinIndex, 4));
    geometry.setAttribute('skinWeight', new THREE.BufferAttribute(surface.skinWeight, 4));
    geometry.setIndex(new THREE.BufferAttribute(surface.index, 1));
    this.geometries.push(geometry);
    const mesh = new THREE.SkinnedMesh(geometry, this.bodyMaterial());
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    this.root.add(mesh);
    this.root.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton(this.boneOrder.map((b) => this.allBones.get(b)!)));
    this.surfaces.push({ mesh, surface });
    this.paintBody();
  }

  private paintBody() {
    const colours = this.palette.map((m) => m.color.clone());
    const rough = this.palette.map((m) => m.roughness);
    const kinds = this.palette.map((m) => SURFACE_CODE[(m.userData.surface as SurfaceKind | undefined) ?? 'plain']);
    const c = new THREE.Color();
    for (const { mesh, surface } of this.surfaces) {
      const attr = mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
      const finish = mesh.geometry.getAttribute('surface') as THREE.BufferAttribute;
      const { colour, colour2, mix, positions } = surface;
      for (let i = 0; i < colour.length; i++) {
        c.copy(colours[colour[i]]).lerp(colours[colour2[i]], mix[i]);
        if (this.mottle) c.multiplyScalar(1 + this.mottle * blotch(positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]));
        attr.setXYZ(i, c.r, c.g, c.b);
        const main = mix[i] < 0.5 ? colour[i] : colour2[i];
        finish.setXY(i, rough[colour[i]] + (rough[colour2[i]] - rough[colour[i]]) * mix[i], kinds[main]);
      }
      attr.needsUpdate = true;
      finish.needsUpdate = true;
    }
  }

  private resolve(parent: Parent): THREE.Object3D {
    return typeof parent === 'string' ? this.bone(parent) : parent;
  }
}

/** What a sculpted surface is made of: it sets the fine detail and sheen the body shader adds. */
export type SurfaceKind = 'plain' | 'skin' | 'cloth' | 'hair' | 'fur' | 'scales';
const SURFACE_CODE: Record<SurfaceKind, number> = { plain: 0, skin: 1, cloth: 2, hair: 3, fur: 4, scales: 5 };

/**
 * The sculpted body's shader: each vertex carries its roughness and what it is made of. Close up,
 * a tiny bump pattern in the body's own rest space (so it moves with the skin) adds pores, knit,
 * hair strands, fur or scales, and skin, fur and cloth get a soft bright rim like real light scatter.
 */
function surfaceShader(shader: { vertexShader: string; fragmentShader: string }) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec2 surface;\nvarying vec2 vSurface;\nvarying vec3 vRest;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurface = surface;\nvRest = position;');
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
      varying vec2 vSurface;
      varying vec3 vRest;
      float sHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float sNoise(vec3 x) {
        vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(sHash(i), sHash(i + vec3(1, 0, 0)), f.x), mix(sHash(i + vec3(0, 1, 0)), sHash(i + vec3(1, 1, 0)), f.x), f.y),
                   mix(mix(sHash(i + vec3(0, 0, 1)), sHash(i + vec3(1, 0, 1)), f.x), mix(sHash(i + vec3(0, 1, 1)), sHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
      }
      float surfaceHeight(vec3 p, float kind) {
        if (kind < 1.5) return sNoise(p * 420.0) * 0.6 + sNoise(p * 140.0) * 0.4;
        if (kind < 2.5) return sNoise(p * 900.0) * 0.5 + sNoise(vec3(p.x, p.y * 3.0, p.z) * 260.0) * 0.5;
        if (kind < 3.5) {
          // Strands running down from the crown: fine along the way round the head, long downwards.
          vec2 around = normalize(p.xz + vec2(0.0, 0.02) + 1e-4);
          return sNoise(vec3(around * 160.0, p.y * 14.0)) * 0.7 + sNoise(vec3(around * 55.0, p.y * 5.0)) * 0.3;
        }
        if (kind < 4.5) return sNoise(p * 330.0) * 0.65 + sNoise(p * 90.0) * 0.35;
        // Pebbly scales: each bump is a cell around a jittered point, with grooves between.
        vec3 q = p * 85.0 + sNoise(p * 9.0) * 1.5;
        vec3 i = floor(q);
        float near = 9.0;
        for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
          vec3 cell = i + vec3(x, y, z);
          vec3 centre = cell + 0.2 + 0.6 * vec3(sHash(cell), sHash(cell + 7.1), sHash(cell + 3.7));
          near = min(near, length(q - centre));
        }
        return 1.0 - smoothstep(0.15, 0.75, near);
      }`,
    )
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurface.x;')
    .replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
      {
        float kind = vSurface.y;
        float amp = kind < 0.5 ? 0.0 : kind < 1.5 ? 0.00018 : kind < 2.5 ? 0.00014 : kind < 3.5 ? 0.0012 : kind < 4.5 ? 0.0008 : 0.0016;
        amp *= smoothstep(7.0, 1.2, length(vViewPosition));
        if (amp > 0.0) {
          float h = surfaceHeight(vRest, kind) * amp;
          vec3 sx = dFdx(-vViewPosition);
          vec3 sy = dFdy(-vViewPosition);
          vec3 r1 = cross(sy, normal);
          vec3 r2 = cross(normal, sx);
          float det = dot(sx, r1);
          vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
          normal = normalize(abs(det) * normal - grad);
        }
      }`,
    )
    .replace(
      '#include <opaque_fragment>',
      `{
        float kind = vSurface.y;
        float rimWeight = kind > 0.5 && kind < 1.5 ? 0.35 : kind > 1.5 && kind < 2.5 ? 0.18 : kind > 3.5 && kind < 4.5 ? 0.6 : 0.0;
        float rim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
        vec3 tint = kind < 1.5 ? vec3(1.0, 0.72, 0.62) : vec3(1.0);
        outgoingLight += outgoingLight * rim * rimWeight * tint;
      }
      #include <opaque_fragment>`,
    );
}

/** Small parts blend less, so a nose or a finger keeps its shape. */
const defaultBlend = (size: number) => Math.max(0.004, Math.min(0.03, size * 0.3));

/** Smooth organic blotches in about -1..1: large patches with finer speckle on top. */
function blotch(x: number, y: number, z: number): number {
  const large = Math.sin(x * 13.1 + Math.sin(y * 11.3) * 2.1) * Math.sin(z * 12.7 + Math.sin(x * 9.7) * 1.9);
  const fine = Math.sin(y * 47.3 + z * 31.9 + Math.sin(x * 41.7) * 1.7) * Math.sin(x * 37.1 - z * 43.3);
  return 0.65 * large + 0.35 * fine;
}

/** Most grid cells a body is meshed with (about 1.8 million keeps a big dinosaur near a second). */
const MAX_CELLS = 1.8e6;

function ellipsoidShape(at: V3, radii: Vec3, o: SolidOptions): Omit<Solid, 'colour' | 'bone'> {
  // Matrix3 stores columns first, so read as rows its elements are the inverse rotation: model → local.
  const basis = o.rotation ? new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...o.rotation))) : null;
  return { kind: 'ellipsoid', at, r: radii, ...(basis && { basis: [...basis.elements] }), blend: o.blend ?? defaultBlend(Math.min(...radii)) };
}

function limbShape(at: V3, to: V3, r1: number, r2: number, o: SolidOptions): Omit<Solid, 'colour' | 'bone'> {
  return {
    kind: 'capsule',
    at,
    to,
    r: [r1, r2, 0],
    ...(o.squash && { squash: o.squash }),
    blend: o.blend ?? defaultBlend(Math.min(r1, r2) * Math.min(...(o.squash ?? [1, 1, 1]))),
  };
}

function loftShape(at: V3, to: V3, profile: [number, number][], o: SolidOptions & { across?: Vec3 }): Omit<Solid, 'colour' | 'bone'> {
  const widest = Math.max(...profile.flat());
  const narrow = Math.min(...profile.flat());
  return {
    kind: 'loft',
    at,
    to,
    r: [widest, 0, 0],
    profile: profile.map(([w, d]) => [w, d] as [number, number]),
    ...(o.across && { across: o.across as V3 }),
    blend: o.blend ?? defaultBlend(narrow),
  };
}

function place(object: THREE.Object3D, { rotation, scale, facing }: PartOptions) {
  if (facing) {
    // Yaw towards the direction, then pitch; any roll in `rotation` is applied in the part's own plane.
    const [nx, ny, nz] = facing;
    object.rotation.order = 'YXZ';
    object.rotation.set(-Math.asin(Math.max(-1, Math.min(1, ny))), Math.atan2(nx, nz), rotation?.[2] ?? 0);
  } else if (rotation) {
    object.rotation.set(...rotation);
  }
  if (scale) object.scale.set(...scale);
}

/** A point on a round head; x and y are fractions of the radius, `out` pushes it off the surface (metres). */
export function onHead(centre: Vec3, radius: number, x: number, y: number, out = 0): { position: Vec3; normal: Vec3 } {
  const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
  const normal: Vec3 = [x, y, z];
  const d = radius + out;
  return { position: [centre[0] + x * d, centre[1] + y * d, centre[2] + z * d], normal };
}

/** A point on the sculpted head in the direction (x, y, forward) from its centre, else on a round head. */
function headPoint(fig: Figure, head: Parent, centre: Vec3, radius: number, x: number, y: number, out = 0): { position: Vec3; normal: Vec3 } {
  if (typeof head === 'string') {
    const z = Math.sqrt(Math.max(0.05, 1 - x * x - y * y));
    const hit = fig.surface(head, centre, [x, y, z]);
    if (hit) {
      const [px, py, pz] = hit.position;
      const [nx, ny, nz] = hit.normal;
      return { position: [px + nx * out, py + ny * out, pz + nz * out], normal: hit.normal };
    }
  }
  return onHead(centre, radius, x, y, out);
}

export interface EyeOptions {
  /** Sideways and upward position of each eye, as fractions of the head radius. */
  x: number;
  y: number;
  /** Eye radius in metres. */
  size: number;
  iris?: string;
  brow?: string;
  /** How far above the eye the brow sits, in eye radii. */
  browGap?: number;
  /** Eyelid colour (skin or fur). */
  lid?: string;
  /** How far the eyeball sits inside the face, in eye radii (0 = centre on the surface). */
  depth?: number;
}

/** An iris and pupil painted on a cap of the eyeball, facing +Z, with a soft darker rim. */
function irisCap(radius: number, iris: string): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(radius, 28, 10, 0, Math.PI * 2, 0, 0.62);
  geometry.rotateX(Math.PI / 2);
  const pos = geometry.attributes.position;
  const colours: number[] = [];
  const base = new THREE.Color(iris);
  const light = base.clone().lerp(new THREE.Color('#ffffff'), 0.25);
  const rim = base.clone().multiplyScalar(0.45);
  const pupil = new THREE.Color('#0d0d12');
  for (let i = 0; i < pos.count; i++) {
    const angle = Math.acos(Math.max(-1, Math.min(1, pos.getZ(i) / radius)));
    const t = angle / 0.62;
    const c = t < 0.42 ? pupil : t < 0.55 ? base.clone().lerp(light, (t - 0.42) / 0.13) : t < 0.85 ? light.clone().lerp(base, (t - 0.55) / 0.3) : base.clone().lerp(rim, (t - 0.85) / 0.15);
    colours.push(c.r, c.g, c.b);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  return geometry;
}

/**
 * Eyes set into the face: a white eyeball with a painted iris that can look around, a catch-light,
 * upper and lower lids that blink and squint, and eyebrows. On a sculpted head the eyes sit in
 * sockets carved into it.
 */
export function addEyes(fig: Figure, head: Parent, centre: Vec3, radius: number, o: EyeOptions) {
  const white = fig.material('#f7f5f0', 0.25);
  const shine = fig.own(new THREE.MeshBasicMaterial({ color: '#ffffff' }));
  const lidMat = fig.material(o.lid ?? '#d9a07a', 0.65);
  const iris = fig.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.2 }));
  const brow = fig.material(o.brow ?? '#2a2018', 0.8);
  const e = o.size;
  const depth = o.depth ?? 0.72;
  const spots = SIDES.map(([, s]) => headPoint(fig, head, centre, radius, s * o.x, o.y));
  const browSpots = SIDES.map(([, s]) => headPoint(fig, head, centre, radius, s * o.x * 1.02, o.y + ((o.browGap ?? 1.55) * e) / radius, 0.004));

  spots.forEach((spot, i) => {
    const s = SIDES[i][1];
    const [px, py, pz] = spot.position;
    const [nx, ny, nz] = spot.normal;
    const middle: Vec3 = [px - nx * depth * e, py - ny * depth * e, pz - nz * depth * e];
    if (typeof head === 'string') fig.carve(head, middle, e * 1.06, 0.01);
    // Eyes look straight ahead, not along the curve of the face.
    const forward: Vec3 = [nx * 0.35, ny * 0.35, 1];
    const eye = fig.pivot(head, middle, { facing: normalise(forward) });
    const ball = fig.pivot(eye, [0, 0, 0]);
    fig.part(ball, new THREE.SphereGeometry(e, 28, 18), white, [0, 0, 0]);
    fig.part(ball, irisCap(e * 1.006, o.iris ?? '#5a3b25'), iris, [0, 0, 0]);
    fig.part(eye, new THREE.SphereGeometry(0.13 * e, 10, 8), shine, [0.28 * e, 0.32 * e, 0.93 * e]);
    fig.face.balls.push(ball);

    const upper = fig.pivot(eye, [0, 0, 0]);
    fig.part(upper, new THREE.SphereGeometry(e * 1.08, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2), lidMat, [0, 0, 0]);
    const lower = fig.pivot(eye, [0, 0, 0]);
    fig.part(lower, new THREE.SphereGeometry(e * 1.06, 28, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), lidMat, [0, 0, 0]);
    fig.face.lids.push({ pivot: upper, upper: true }, { pivot: lower, upper: false });
    fig.eyeSpots.push({ position: middle, normal: spot.normal, size: e });

    const b = browSpots[i];
    const mesh = fig.part(head, new THREE.CapsuleGeometry(0.17 * e, 1.25 * e, 4, 10), brow, b.position, { facing: b.normal });
    mesh.geometry.rotateZ(Math.PI / 2);
    mesh.geometry.scale(1, 1, 0.55);
    fig.face.brows.push({ mesh, side: s, y: b.position[1], lift: 0.5 * e });
  });
}

const normalise = (v: Vec3): Vec3 => {
  const l = Math.hypot(...v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

/** Mouth outlines: half-width, how high the corners sit, how far the lips part and how much upper teeth show. */
const MOUTH_SHAPES = {
  rest: { w: 1, corner: 0.04, upper: 0.012, lower: 0.012, teeth: 0 },
  smile: { w: 1.2, corner: 0.38, upper: 0.07, lower: 0.34, teeth: 0.16 },
  frown: { w: 0.92, corner: -0.44, upper: 0.01, lower: 0.03, teeth: 0 },
  aa: { w: 0.92, corner: 0.02, upper: 0.2, lower: 0.62, teeth: 0.14 },
  oh: { w: 0.6, corner: 0, upper: 0.34, lower: 0.44, teeth: 0.08 },
  ou: { w: 0.45, corner: 0, upper: 0.17, lower: 0.2, teeth: 0 },
  ee: { w: 1.28, corner: 0.1, upper: 0.08, lower: 0.22, teeth: 0.16 },
};
type MouthShape = (typeof MOUTH_SHAPES)['rest'];
const MOUTH_POINTS = 14;

/**
 * Builds the mouth surface for one shape: a dark opening, upper teeth just inside the top lip, and
 * the lips around it. Every shape has the same vertices, so the shapes blend as morph targets.
 */
function mouthPositions(m: MouthShape, width: number, bend: number): number[] {
  const out: number[] = [];
  const lip = 0.12;
  const point = (t: number, y: number, z: number) => {
    const x = t * m.w;
    out.push(x * width, y * width, z * width - (x * width) ** 2 * bend);
  };
  const ts = Array.from({ length: MOUTH_POINTS + 1 }, (_, i) => -1 + (2 * i) / MOUTH_POINTS);
  const up = (t: number) => m.corner * t * t + m.upper * (1 - t * t);
  const down = (t: number) => m.corner * t * t - m.lower * (1 - t * t);
  // Opening: a strip between the lips.
  for (const t of ts) {
    point(t, up(t), -0.03);
    point(t, down(t), -0.03);
  }
  // Teeth: a strip hanging from the upper lip, hidden behind the lower lip when closed.
  for (const t of ts) {
    point(t, up(t), -0.01);
    point(t, up(t) - m.teeth * (1 - t * t), -0.01);
  }
  // Upper and lower lips: strips from the opening's edge outwards.
  for (const t of ts) {
    point(t * 1.04, up(t), 0.02);
    point(t * 1.07, up(t) + lip * (1 - 0.7 * t * t), 0.0);
  }
  for (const t of ts) {
    point(t * 1.04, down(t), 0.02);
    point(t * 1.07, down(t) - lip * 1.25 * (1 - 0.7 * t * t), 0.0);
  }
  return out;
}

/** A mouth that smiles, frowns and shapes speech (aa, oh, ou, ee) by blending morph targets. */
export function addMouth(fig: Figure, head: Parent, position: Vec3, normal: Vec3, width: number, color = '#3a1f1f', lips?: string) {
  const bend = 1.2 / Math.max(width * 4, 0.05);
  const base = mouthPositions(MOUTH_SHAPES.rest, width, bend);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(base, 3));
  const strips = 4;
  const perStrip = (MOUTH_POINTS + 1) * 2;
  const index: number[] = [];
  for (let s = 0; s < strips; s++) {
    for (let i = 0; i < MOUTH_POINTS; i++) {
      const a = s * perStrip + i * 2;
      index.push(a, a + 1, a + 3, a, a + 3, a + 2); // drawn double-sided
    }
  }
  geometry.setIndex(index);
  const dark = new THREE.Color(color);
  const tooth = new THREE.Color('#f4f1ea');
  const lip = new THREE.Color(lips ?? '#b05a5a');
  const colours: number[] = [];
  for (let s = 0; s < strips; s++) {
    const c = s === 0 ? dark : s === 1 ? tooth : lip;
    for (let i = 0; i < perStrip; i++) colours.push(c.r, c.g, c.b);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  geometry.morphTargetsRelative = true;
  geometry.morphAttributes.position = (['smile', 'frown', 'aa', 'oh', 'ou', 'ee'] as const).map((name) => {
    const shape = mouthPositions(MOUTH_SHAPES[name], width, bend);
    return new THREE.Float32BufferAttribute(
      shape.map((v, i) => v - base[i]),
      3,
    );
  });
  // The mouth is a near-flat sheet on the face: every normal points straight out.
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(base.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  const material = fig.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 }));
  const mesh = fig.part(head, geometry, material, position, { facing: normal });
  mesh.morphTargetInfluences = [0, 0, 0, 0, 0, 0];
  fig.face.shapedMouths.push(mesh);
  return mesh;
}

/** Lightens (amount > 0) or darkens (amount < 0) a colour. */
export function shade(color: string, amount: number): string {
  const c = new THREE.Color(color);
  return amount >= 0 ? `#${c.lerp(new THREE.Color('#ffffff'), amount).getHexString()}` : `#${c.multiplyScalar(1 + amount).getHexString()}`;
}

export { headPoint };
