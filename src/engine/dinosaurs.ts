import * as THREE from 'three';
import { Figure, addEyes, restOf, type ExtraBone, type PartOptions, type Proportions, type SolidOptions } from './figure';
import type { HumanBone, Vec3 } from './types';

/**
 * Dinosaurs, sculpted on the same humanoid skeleton as everyone else so every motion plays on
 * them. Their spines run forward instead of up, tails are chains of extra bones that sway with
 * each step, long necks bend along their length, four-legged ones trot (each front leg steps with
 * the opposite hind leg), and jaws are hinged pieces that open to show teeth, a tongue and a throat.
 */

export type Mat = THREE.Material;
type Side = 'left' | 'right';
export const SIDES: [Side, number][] = [
  ['left', 1],
  ['right', -1],
];

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => add(a, scale(sub(b, a), t));
export const unit = (a: Vec3): Vec3 => scale(a, 1 / (Math.hypot(...a) || 1));
export const mirror = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1], a[2]];

/** Sculpts a figure in world coordinates at rest (feet on the ground, facing +Z), which is far easier to author. */
export class Sculptor {
  readonly fig: Figure;
  private readonly rests = new Map<string, Vec3>();

  constructor(
    readonly p: Proportions,
    color: string,
  ) {
    this.fig = new Figure(p, color);
    this.fig.mottle = 0.07;
    this.fig.surfaceKind(this.fig.primary, 'scales');
  }

  rest(bone: string): Vec3 {
    let r = this.rests.get(bone);
    if (!r) this.rests.set(bone, (r = restOf(this.p, bone)));
    return r;
  }

  local(bone: string, w: Vec3): Vec3 {
    return sub(w, this.rest(bone));
  }

  ball(bone: string, w: Vec3, radii: Vec3, mat: Mat, o: SolidOptions = {}) {
    this.fig.ellipsoid(bone, this.local(bone, w), radii, mat, this.options(bone, o));
  }

  rod(bone: string, a: Vec3, b: Vec3, r1: number, r2: number, mat: Mat, o: SolidOptions = {}) {
    this.fig.limb(bone, this.local(bone, a), this.local(bone, b), r1, r2, mat, this.options(bone, o));
  }

  /** A smooth tube between two world points whose half-width and half-depth follow `profile`. */
  loft(bone: string, a: Vec3, b: Vec3, profile: [number, number][], mat: Mat, o: SolidOptions & { across?: Vec3 } = {}) {
    this.fig.loft(bone, this.local(bone, a), this.local(bone, b), profile, mat, this.options(bone, o));
  }

  /** Colours the skin inside an ellipsoid (markings, a pale belly) without changing the shape. */
  paint(w: Vec3, radii: Vec3, mat: Mat, soft = 0.03, rotation?: Vec3) {
    this.fig.ellipsoid('hips', this.local('hips', w), radii, mat, { paint: true, blend: soft, rotation });
  }

  paintRod(a: Vec3, b: Vec3, r1: number, r2: number, mat: Mat, soft = 0.03) {
    this.fig.limb('hips', this.local('hips', a), this.local('hips', b), r1, r2, mat, { paint: true, blend: soft });
  }

  part(bone: string, geometry: THREE.BufferGeometry, mat: Mat, w: Vec3, o: PartOptions = {}) {
    return this.fig.part(bone, geometry, mat, this.local(bone, w), o);
  }

  pivot(bone: string, w: Vec3): THREE.Object3D {
    return this.fig.pivot(bone, this.local(bone, w));
  }

  /** Where the body sculpted so far is first met looking from far along `dir` back towards `w`. */
  hit(bone: string, w: Vec3, dir: Vec3): Vec3 | null {
    const h = this.fig.surface(bone, this.local(bone, w), dir);
    return h ? add(h.position, this.rest(bone)) : null;
  }

  private options(bone: string, o: SolidOptions): SolidOptions {
    return o.clip ? { ...o, clip: o.clip.map((c) => ({ n: c.n, p: this.local(bone, c.p) })) } : o;
  }
}

// ─── Shared parts ──────────────────────────────────────────────────────────────────────────

/** A tail of `n` bones hanging back from the hips, drooping by `droop` per segment. */
export function tailBones(lengths: number[], droops: number[]): ExtraBone[] {
  return lengths.map((len, i) => ({ name: `tail${i + 1}`, parent: i ? `tail${i}` : 'hips', offset: [0, droops[i], -len] }));
}

/** Sculpts a tail along its bones: a tapering rod per segment, slightly narrower than tall. */
export function sculptTail(s: Sculptor, count: number, start: Vec3, radii: number[], skin: Mat, tip = 0.02) {
  let from = start;
  for (let i = 1; i <= count; i++) {
    const bone = `tail${i}`;
    const to = i < count ? s.rest(`tail${i + 1}`) : add(s.rest(bone), scale(unit(sub(s.rest(bone), from)), 0.25));
    // Blend no wider than the tail is thick, or the joints bulge like beads.
    s.rod(bone, from, to, radii[i - 1], i < count ? radii[i] : tip, skin, { squash: [0.85, 1, 1], blend: Math.min(0.05, radii[i - 1] * 0.35) });
    from = to;
  }
}

/** Cone pointing along `dir` (world), for claws, teeth and spikes. */
export function cone(s: Sculptor, bone: string, w: Vec3, dir: Vec3, radius: number, length: number, mat: Mat) {
  const geometry = new THREE.ConeGeometry(radius, length, 10);
  geometry.translate(0, length / 2, 0);
  const mesh = s.part(bone, geometry, mat, w);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...unit(dir)));
  return mesh;
}

/**
 * A bird-like hind leg: a thick thigh, a shin running down and back to a raised heel, a long
 * foot bone forward to the toes, and three clawed toes on the ground.
 */
function digitigradeLeg(
  s: Sculptor,
  side: Side,
  sign: number,
  o: { thigh: number; shin: number; toe: number; toeLength: number; skin: Mat; claw: Mat; sickle?: boolean },
) {
  const hip = s.rest(`${side}UpperLeg`);
  const knee = s.rest(`${side}LowerLeg`);
  const ankle = s.rest(`${side}Foot`);
  const L = hip[1] - knee[1];
  const kneeFront = add(knee, [0, 0, o.shin * 0.8]);
  s.ball(`${side}UpperLeg`, add(hip, [sign * o.thigh * 0.2, -L * 0.32, o.thigh * 0.15]), [o.thigh, L * 0.62, o.thigh * 1.35], o.skin, { blend: 0.07 });
  s.rod(`${side}UpperLeg`, add(hip, [0, 0.02, 0]), kneeFront, o.thigh * 0.9, o.shin * 1.05, o.skin, { blend: 0.06 });
  const heel = add(ankle, [0, (knee[1] - ankle[1]) * 0.38, -o.shin * 1.4]);
  s.rod(`${side}LowerLeg`, kneeFront, heel, o.shin, o.shin * 0.72, o.skin, { blend: 0.04 });
  s.rod(`${side}LowerLeg`, heel, add(ankle, [0, 0, o.toe * 0.4]), o.shin * 0.72, o.toe * 1.15, o.skin, { blend: 0.035 });
  const toes: number[] = o.sickle ? [-0.5, 0.5] : [-1, 0, 1];
  for (const t of toes) {
    const spread = t * o.toe * 1.25;
    const base = add(ankle, [sign * spread * 0.35, -ankle[1] * 0.25, o.toe * 0.6]);
    const tip: Vec3 = [ankle[0] + sign * spread * 1.4, o.toe * 0.75, ankle[2] + o.toeLength * (1 - Math.abs(t) * 0.22)];
    s.rod(`${side}Foot`, base, tip, o.toe * 1.15, o.toe * 0.8, o.skin, { squash: [1, 0.8, 1], blend: 0.03 });
    cone(s, `${side}Foot`, add(tip, [0, 0, o.toe * 0.5]), [0, -0.35, 1], o.toe * 0.55, o.toe * 1.7, o.claw);
  }
  if (o.sickle) {
    // The raptor's raised killing claw on the inner toe.
    const base = add(ankle, [-sign * o.toe * 0.6, -ankle[1] * 0.35, o.toe * 0.8]);
    s.rod(`${side}Foot`, base, add(base, [-sign * o.toe * 0.3, o.toe * 0.5, o.toe * 1.6]), o.toe, o.toe * 0.8, o.skin, { blend: 0.02 });
    const claw = cone(s, `${side}Foot`, add(base, [-sign * o.toe * 0.3, o.toe * 1.2, o.toe * 2.2]), [0, 0.6, 1], o.toe * 0.6, o.toe * 2.8, o.claw);
    claw.rotateX(0.5);
  }
}

/** A straight, column-like leg (sauropods, ceratopsians) ending in a round foot with toenails. */
export function columnLeg(s: Sculptor, upper: string, lower: string, foot: string, sign: number, top: Vec3, o: { upper: number; lower: number; skin: Mat; nail: Mat }) {
  const joint = s.rest(lower);
  const ankle = s.rest(foot);
  s.ball(upper, add(top, [sign * 0.01, -(top[1] - joint[1]) * 0.25, 0]), [o.upper * 1.05, (top[1] - joint[1]) * 0.55, o.upper * 1.25], o.skin, { blend: 0.07 });
  s.rod(upper, top, add(joint, [0, 0, 0.01]), o.upper, o.lower * 1.08, o.skin, { blend: 0.05 });
  s.rod(lower, add(joint, [0, 0, 0.01]), add(ankle, [0, 0, 0.01]), o.lower * 1.05, o.lower * 0.95, o.skin, { blend: 0.04 });
  const pad: Vec3 = [ankle[0], ankle[1] * 0.55, ankle[2] + 0.02];
  s.ball(foot, pad, [o.lower * 1.18, ankle[1] * 0.62, o.lower * 1.3], o.skin, { blend: 0.035 });
  for (const t of [-1, 0, 1]) {
    s.ball(foot, [pad[0] + sign * t * o.lower * 0.6, ankle[1] * 0.32, pad[2] + o.lower * 1.05 - Math.abs(t) * o.lower * 0.2], [o.lower * 0.28, o.lower * 0.24, o.lower * 0.22], o.nail, { blend: 0.008 });
  }
}

export interface MouthSpec {
  /** Back and front of the lip line, in world coordinates; the upper jaw must be clipped along it. */
  hinge: Vec3;
  tip: Vec3;
  /** Depth of the lower jaw at the back and at the chin. */
  depth: [number, number];
  /** How wide the lower jaw is, relative to its depth. */
  width: number;
  /** Half-width of the mouth's roof (the inside), which must be narrower than the upper jaw. */
  roof: number;
  /** How far the jaw opens when speaking, in radians. */
  max: number;
  skin: Mat;
  under: Mat;
  inside: Mat;
  teeth?: { count: number; size: number; mat: Mat };
  /** A horny beak at the chin instead of front teeth. */
  beak?: Mat;
}

/** The plane the upper jaw is cut along, so the hinged lower jaw meets it. */
export function lipClip(hinge: Vec3, tip: Vec3): { n: Vec3; p: Vec3 } {
  const d = unit(sub(tip, hinge));
  return { n: [0, d[2], -d[1]], p: hinge };
}

/** A hinged lower jaw with a tongue, teeth top and bottom, a pink mouth inside and a dark throat. */
export function mouth(s: Sculptor, m: MouthSpec) {
  const line = sub(m.tip, m.hinge);
  const length = Math.hypot(...line);
  const d = unit(line);
  const up: Vec3 = [0, d[2], -d[1]];
  const down = scale(up, -1);
  const pitch = Math.atan2(-d[1], d[2]);

  // The roof of the mouth and the throat behind it.
  s.paint(add(lerp(m.hinge, m.tip, 0.48), scale(up, 0.004)), [m.roof, 0.018, length * 0.52], m.inside, 0.012, [pitch, 0, 0]);
  const throat = new THREE.MeshStandardMaterial({ color: '#2a1215', roughness: 0.9 });
  s.fig.own(throat);
  s.part('head', new THREE.SphereGeometry(1, 16, 10), throat, add(m.hinge, add(scale(d, length * 0.08), scale(down, m.depth[0] * 0.2))), {
    scale: [m.roof * 0.9, m.depth[0] * 0.55, length * 0.12],
  });

  const pivot = s.pivot('head', m.hinge);
  const [deep, shallow] = m.depth;
  s.fig.sculpt(pivot, (jaw) => {
    const back = add(scale(d, -deep * 0.25), scale(down, deep * 0.35));
    const front = add(scale(line, 0.97), add(scale(d, -shallow * 0.6), scale(down, shallow * 0.45)));
    const cut = { clip: [{ n: down, p: scale(up, 0.006) }] };
    jaw.limb(back, front, deep, shallow, m.skin, { squash: [m.width, 1, 1], blend: 0.03, ...cut });
    jaw.ellipsoid(add(front, scale(d, shallow * 0.25)), [shallow * m.width * 1.05, shallow * 1.05, shallow * 1.1], m.beak ?? m.skin, { blend: 0.02, ...cut });
    // A pale underside and a pink floor of the mouth.
    jaw.limb(add(back, scale(down, deep * 0.9)), add(front, scale(down, shallow * 0.9)), deep * 0.75, shallow * 0.7, m.under, { paint: true, blend: 0.03, squash: [m.width, 1, 1] });
    jaw.ellipsoid(add(scale(line, 0.48), scale(up, 0.004)), [m.roof * 0.92, 0.016, length * 0.5], m.inside, { paint: true, blend: 0.01, rotation: [pitch, 0, 0] });
    if (m.beak) jaw.ellipsoid(add(front, scale(d, shallow * 0.4)), [shallow * m.width * 1.2, shallow * 1.4, shallow * 1.2], m.beak, { paint: true, blend: 0.015 });
  });
  const tongue = new THREE.MeshStandardMaterial({ color: '#c4606d', roughness: 0.45 });
  s.fig.own(tongue);
  s.fig.part(pivot, new THREE.SphereGeometry(1, 16, 10), tongue, add(scale(line, 0.42), scale(up, 0.002)), {
    scale: [m.roof * 0.62, Math.max(0.008, deep * 0.12), length * 0.34],
    rotation: [pitch, 0, 0],
  });

  if (m.teeth) {
    const { count, size, mat } = m.teeth;
    for (let i = 0; i < count; i++) {
      const t = 0.14 + (0.8 * i) / Math.max(1, count - 1);
      const grow = 1 - 0.45 * Math.abs(t - 0.55);
      for (const [, sign] of SIDES) {
        // Upper teeth hang just inside the lip, so a closed mouth still shows a toothy grin.
        const inner = add(lerp(m.hinge, m.tip, t), scale(up, 0.012));
        const edge = s.hit('head', inner, [sign, 0, 0]);
        if (edge) cone(s, 'head', add(add(edge, [-sign * size * 0.35, 0, 0]), scale(up, -0.012 + size * 0.15)), down, size * 0.3 * grow, size * grow, mat);
        // Lower teeth stand on the jaw, hidden until it opens.
        const half = (deep + (shallow - deep) * t) * m.width * 0.78;
        const geometry = new THREE.ConeGeometry(size * 0.22 * grow, size * 0.75 * grow, 8);
        geometry.translate(0, size * 0.37 * grow, 0);
        const tooth = s.fig.part(pivot, geometry, mat, add(add(scale(line, t), [sign * half, 0, 0]), scale(up, 0.004)));
        tooth.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...up));
      }
    }
  }
  s.fig.face.jaws.push({ pivot, max: m.max });
}

/** Ridged brows over the eyes and the eyes themselves, with lids in the skin's colour. */
function dinoEyes(s: Sculptor, centre: Vec3, R: number, o: { x: number; y: number; size: number; iris: string; lid: string; brow: string }) {
  addEyes(s.fig, 'head', s.local('head', centre), R, { x: o.x, y: o.y, size: o.size, iris: o.iris, lid: o.lid, brow: o.brow, browGap: 1.2, depth: 0.55 });
}

export function nostrils(s: Sculptor, at: Vec3, gap: number, r: number, dark: Mat) {
  for (const [, sign] of SIDES) {
    const p = add(at, [sign * gap, 0, 0]);
    s.fig.carve('head', s.local('head', p), r, 0.006);
    s.paint(p, [r * 1.3, r * 1.3, r * 1.3], dark, 0.01);
  }
}

/** Stripes across the back: thin bands of paint that wrap over the top. */
function backStripes(s: Sculptor, bands: [number, number][], width: number, mat: Mat) {
  for (const [z, top] of bands) s.paint([0, top, z], [width, width * 0.42, 0.035], mat, 0.025);
}

/** Rest offsets for a quadruped's front legs hanging straight down from the chest. */
export function frontLegOffsets(shoulder: Vec3, upper: number, lower: number): Partial<Record<HumanBone, Vec3>> {
  return {
    leftUpperArm: shoulder,
    rightUpperArm: mirror(shoulder, -1),
    leftLowerArm: [0, -upper, 0],
    rightLowerArm: [0, -upper, 0],
    leftHand: [0, -lower, 0],
    rightHand: [0, -lower, 0],
  };
}

const COMMON = { spine: 0, chest: 0, upperChest: 0, neck: 0, shoulder: 0, shoulderY: 0 };

// ─── Tyrannosaurus ─────────────────────────────────────────────────────────────────────────

const TREX: Proportions = {
  ...COMMON,
  hip: 0.16,
  upperLeg: 0.48,
  lowerLeg: 0.52,
  ankle: 0.13,
  upperArm: 0.13,
  lowerArm: 0.11,
  offsets: {
    spine: [0, 0.08, 0.3],
    chest: [0, 0.05, 0.28],
    neck: [0, 0.12, 0.22],
    head: [0, 0.15, 0.12],
    leftUpperArm: [0.16, -0.14, 0.1],
    rightUpperArm: [-0.16, -0.14, 0.1],
  },
  extras: tailBones([0.28, 0.32, 0.32, 0.3, 0.26], [0.01, -0.04, -0.06, -0.07, -0.06]),
};

export function tyrannosaurus(color: string): Figure {
  const s = new Sculptor(TREX, color);
  const { fig } = s;
  const skin = fig.primary;
  const belly = fig.material('#e9dcb4', 0.7);
  const dark = fig.material('#2f4a24', 0.7);
  const claw = fig.material('#3a332d', 0.35);
  const tooth = fig.material('#f6f1e2', 0.3);
  const inside = fig.material('#a8434e', 0.5);

  // Body: hips, belly and chest flow into a thick neck; the tail tapers away behind.
  s.ball('hips', [0, 1.24, -0.04], [0.25, 0.3, 0.36], skin, { blend: 0.08 });
  s.ball('spine', [0, 1.25, 0.32], [0.3, 0.36, 0.4], skin, { blend: 0.1 });
  s.ball('chest', [0, 1.32, 0.62], [0.25, 0.3, 0.28], skin, { blend: 0.08 });
  s.rod('neck', [0, 1.4, 0.72], [0, 1.6, 0.95], 0.21, 0.18, skin, { blend: 0.07 });
  sculptTail(s, 5, [0, 1.22, -0.12], [0.22, 0.17, 0.12, 0.085, 0.055], skin);

  for (const [side, sign] of SIDES) {
    digitigradeLeg(s, side, sign, { thigh: 0.16, shin: 0.085, toe: 0.042, toeLength: 0.24, skin, claw });
    // Famously small arms with two clawed fingers.
    const shoulder = s.rest(`${side}UpperArm`);
    const elbow = s.rest(`${side}LowerArm`);
    const wrist = s.rest(`${side}Hand`);
    s.rod(`${side}UpperArm`, add(shoulder, [-sign * 0.03, 0, 0]), elbow, 0.055, 0.04, skin, { blend: 0.04 });
    s.rod(`${side}LowerArm`, elbow, wrist, 0.04, 0.03, skin, { blend: 0.02 });
    for (const z of [-0.012, 0.014]) {
      const tip = add(wrist, [sign * 0.065, -0.006, z]);
      s.rod(`${side}Hand`, add(wrist, [0, 0, z * 0.5]), tip, 0.022, 0.016, skin, { blend: 0.012 });
      cone(s, `${side}Hand`, tip, [sign, -0.3, 0.2], 0.011, 0.035, claw);
    }
  }

  // Head: a deep skull, a long snout, cheek muscles and heavy brows, cut along the lip line.
  const hinge: Vec3 = [0, 1.625, 0.97];
  const tip: Vec3 = [0, 1.62, 1.5];
  const lip = { clip: [lipClip(hinge, tip)] };
  s.ball('head', [0, 1.73, 1.02], [0.2, 0.2, 0.24], skin, { blend: 0.05, ...lip });
  s.ball('head', [0, 1.69, 1.28], [0.15, 0.13, 0.27], skin, { blend: 0.07, ...lip });
  for (const [, sign] of SIDES) {
    s.ball('head', [sign * 0.13, 1.68, 1.0], [0.09, 0.1, 0.12], skin, { blend: 0.05, ...lip });
    s.ball('head', [sign * 0.115, 1.85, 1.1], [0.07, 0.045, 0.1], skin, { blend: 0.035 });
  }
  nostrils(s, [0, 1.79, 1.47], 0.05, 0.017, dark);
  dinoEyes(s, [0, 1.74, 1.06], 0.2, { x: 0.68, y: 0.27, size: 0.046, iris: '#e3a321', lid: color, brow: '#2d4321' });
  mouth(s, { hinge, tip, depth: [0.11, 0.075], width: 1.22, roof: 0.1, max: 0.5, skin, under: belly, inside, teeth: { count: 7, size: 0.045, mat: tooth } });

  // A pale belly and throat, darker stripes over the back.
  s.paint([0, 0.92, 0.42], [0.19, 0.13, 0.42], belly, 0.08);
  s.paint([0, 1.38, 0.86], [0.15, 0.1, 0.2], belly, 0.06);
  s.paintRod([0, 1.04, -0.2], [0, 0.9, -1.25], 0.13, 0.05, belly, 0.05);
  backStripes(s, [[0.55, 1.6], [0.32, 1.61], [0.1, 1.55], [-0.14, 1.47], [-0.4, 1.38], [-0.66, 1.28], [-0.93, 1.19], [-1.18, 1.11], [-1.42, 1.04]], 0.36, dark);
  fig.tail(['tail1', 'tail2', 'tail3', 'tail4', 'tail5'], 1);
  return fig;
}

// ─── Velociraptor ──────────────────────────────────────────────────────────────────────────

const RAPTOR: Proportions = {
  ...COMMON,
  hip: 0.09,
  upperLeg: 0.26,
  lowerLeg: 0.3,
  ankle: 0.08,
  upperArm: 0.14,
  lowerArm: 0.13,
  offsets: {
    spine: [0, 0.04, 0.17],
    chest: [0, 0.04, 0.16],
    neck: [0, 0.1, 0.1],
    head: [0, 0.14, 0.06],
    leftUpperArm: [0.09, -0.06, 0.05],
    rightUpperArm: [-0.09, -0.06, 0.05],
  },
  extras: tailBones([0.16, 0.2, 0.22, 0.22, 0.2], [0.01, 0, -0.01, -0.01, -0.01]),
};

export function velociraptor(color: string): Figure {
  const s = new Sculptor(RAPTOR, color);
  const { fig } = s;
  const skin = fig.primary;
  const belly = fig.material('#f3e3c6', 0.7);
  const stripe = fig.material('#6a4020', 0.7);
  const feather = fig.material('#2b8a8c', 0.75);
  const claw = fig.material('#2c2622', 0.35);
  const tooth = fig.material('#f6f1e2', 0.3);
  const inside = fig.material('#a8434e', 0.5);

  s.ball('hips', [0, 0.72, -0.03], [0.12, 0.15, 0.19], skin, { blend: 0.05 });
  s.ball('spine', [0, 0.73, 0.17], [0.13, 0.16, 0.2], skin, { blend: 0.06 });
  s.ball('chest', [0, 0.77, 0.33], [0.11, 0.13, 0.13], skin, { blend: 0.05 });
  s.rod('neck', [0, 0.8, 0.37], [0, 0.92, 0.42], 0.075, 0.062, skin, { blend: 0.04 });
  s.rod('neck', [0, 0.92, 0.42], [0, 1.02, 0.5], 0.062, 0.058, skin, { blend: 0.04 });
  sculptTail(s, 5, [0, 0.73, -0.1], [0.11, 0.085, 0.06, 0.042, 0.028], skin, 0.012);

  for (const [side, sign] of SIDES) {
    digitigradeLeg(s, side, sign, { thigh: 0.085, shin: 0.045, toe: 0.024, toeLength: 0.13, skin, claw, sickle: true });
    // Long grasping arms with three clawed fingers and a fan of feathers.
    const shoulder = s.rest(`${side}UpperArm`);
    const elbow = s.rest(`${side}LowerArm`);
    const wrist = s.rest(`${side}Hand`);
    s.rod(`${side}UpperArm`, add(shoulder, [-sign * 0.02, 0, 0]), elbow, 0.036, 0.028, skin, { blend: 0.03 });
    s.rod(`${side}LowerArm`, elbow, wrist, 0.028, 0.021, skin, { blend: 0.02 });
    for (const [i, z] of [-0.016, 0, 0.016].entries()) {
      const tip = add(wrist, [sign * (0.07 - Math.abs(i - 1) * 0.012), -0.005, z]);
      s.rod(`${side}Hand`, wrist, tip, 0.012, 0.009, skin, { blend: 0.008 });
      cone(s, `${side}Hand`, tip, [sign, -0.5, 0], 0.007, 0.03, claw);
    }
    // A short fan of feathers trailing back from the forearm.
    for (let i = 0; i < 4; i++) {
      const x = elbow[0] + sign * (0.03 + i * 0.028);
      const f = cone(s, `${side}LowerArm`, [x, elbow[1] + 0.005, elbow[2] - 0.015], [sign * 0.35, 0.05, -1], 0.014, 0.06 - i * 0.006, feather);
      f.scale.set(1, 0.4, 1);
    }
  }

  // A long, low snout full of small teeth.
  const hinge: Vec3 = [0, 1.032, 0.5];
  const tip: Vec3 = [0, 1.03, 0.75];
  const lip = { clip: [lipClip(hinge, tip)] };
  s.ball('head', [0, 1.075, 0.52], [0.08, 0.08, 0.09], skin, { blend: 0.03, ...lip });
  s.ball('head', [0, 1.06, 0.64], [0.055, 0.055, 0.13], skin, { blend: 0.04, ...lip });
  for (const [, sign] of SIDES) s.ball('head', [sign * 0.05, 1.14, 0.55], [0.035, 0.022, 0.05], skin, { blend: 0.02 });
  nostrils(s, [0, 1.09, 0.73], 0.02, 0.008, stripe);
  dinoEyes(s, [0, 1.08, 0.54], 0.08, { x: 0.62, y: 0.38, size: 0.023, iris: '#e6d02c', lid: color, brow: '#4a2c16' });
  mouth(s, { hinge, tip, depth: [0.045, 0.028], width: 1.12, roof: 0.035, max: 0.55, skin, under: belly, inside, teeth: { count: 8, size: 0.02, mat: tooth } });

  // A crest of feathers on the head and a fringe on the tail.
  for (const [i, z] of [0.5, 0.46, 0.42].entries()) {
    cone(s, 'head', [0, 1.13 - i * 0.012, z], [0, 0.5, -1], 0.014, 0.07 - i * 0.01, feather);
  }
  for (let i = 0; i < 4; i++) {
    const tail = s.rest(`tail${i + 2}`);
    cone(s, `tail${i + 2}`, add(tail, [0, 0.04 - i * 0.008, 0]), [0, 0.6, -1], 0.016, 0.09 - i * 0.012, feather);
  }

  s.paint([0, 0.58, 0.17], [0.08, 0.07, 0.2], belly, 0.05);
  s.paintRod([0, 0.79, 0.41], [0, 0.98, 0.53], 0.045, 0.035, belly, 0.035);
  backStripes(s, [[0.36, 0.88], [0.24, 0.89], [0.12, 0.89], [0, 0.87], [-0.12, 0.85], [-0.3, 0.82], [-0.52, 0.8], [-0.74, 0.77], [-0.94, 0.74]], 0.16, stripe);
  fig.tail(['tail1', 'tail2', 'tail3', 'tail4', 'tail5'], 0.6);
  return fig;
}

// ─── Triceratops ───────────────────────────────────────────────────────────────────────────

const TRICERA_SHOULDER: Vec3 = [0.2, -0.12, 0.05];
const TRICERATOPS: Proportions = {
  ...COMMON,
  hip: 0.2,
  upperLeg: 0.3,
  lowerLeg: 0.3,
  ankle: 0.08,
  upperArm: 0.29,
  lowerArm: 0.28,
  frontLegs: true,
  offsets: {
    spine: [0, 0.05, 0.35],
    chest: [0, -0.02, 0.35],
    neck: [0, 0, 0.25],
    head: [0, 0.02, 0.18],
    ...frontLegOffsets(TRICERA_SHOULDER, 0.29, 0.28),
  },
  extras: tailBones([0.3, 0.28, 0.24, 0.2], [0, -0.04, -0.05, -0.05]),
};

export function triceratops(color: string): Figure {
  const s = new Sculptor(TRICERATOPS, color);
  const { fig } = s;
  const skin = fig.primary;
  const belly = fig.material('#e6dcc0', 0.7);
  const frill = fig.material('#e8893a', 0.6);
  const frillEdge = fig.material('#f3dfae', 0.55);
  const horn = fig.material('#f1e7cf', 0.35);
  const beak = fig.material('#3b332e', 0.4);
  const dark = fig.material(shadeOf(color, -0.35), 0.7);
  const inside = fig.material('#a8434e', 0.5);

  s.ball('hips', [0, 0.82, -0.05], [0.3, 0.3, 0.38], skin, { blend: 0.08 });
  s.ball('spine', [0, 0.85, 0.35], [0.36, 0.36, 0.45], skin, { blend: 0.1 });
  s.ball('chest', [0, 0.78, 0.7], [0.3, 0.32, 0.3], skin, { blend: 0.08 });
  s.rod('neck', [0, 0.8, 0.8], [0, 0.83, 1.06], 0.22, 0.2, skin, { blend: 0.07 });
  sculptTail(s, 4, [0, 0.8, -0.3], [0.2, 0.14, 0.09, 0.055], skin);

  for (const [side, sign] of SIDES) {
    columnLeg(s, `${side}UpperLeg`, `${side}LowerLeg`, `${side}Foot`, sign, add(s.rest(`${side}UpperLeg`), [sign * 0.03, 0.05, 0]), { upper: 0.15, lower: 0.095, skin, nail: horn });
    columnLeg(s, `${side}UpperArm`, `${side}LowerArm`, `${side}Hand`, sign, add(s.rest(`${side}UpperArm`), [0, 0.04, 0]), { upper: 0.12, lower: 0.085, skin, nail: horn });
  }

  // Head: skull and a parrot-like beak, three horns and the great frill.
  const hinge: Vec3 = [0, 0.735, 1.16];
  const tip: Vec3 = [0, 0.71, 1.58];
  const lip = { clip: [lipClip(hinge, tip)] };
  s.ball('head', [0, 0.88, 1.2], [0.2, 0.2, 0.22], skin, { blend: 0.06, ...lip });
  s.ball('head', [0, 0.82, 1.42], [0.13, 0.15, 0.2], skin, { blend: 0.06, ...lip });
  s.rod('head', [0, 0.86, 1.5], [0, 0.73, 1.65], 0.07, 0.022, beak, { blend: 0.03, squash: [1.25, 1, 1] });
  s.rod('head', [0, 0.95, 1.48], [0, 1.08, 1.57], 0.042, 0.008, horn, { blend: 0.02 });
  for (const [, sign] of SIDES) {
    s.rod('head', [sign * 0.11, 1.0, 1.21], [sign * 0.15, 1.15, 1.38], 0.045, 0.03, horn, { blend: 0.025 });
    s.rod('head', [sign * 0.15, 1.15, 1.38], [sign * 0.17, 1.23, 1.58], 0.03, 0.006, horn, { blend: 0.015 });
    s.rod('head', [sign * 0.17, 0.8, 1.16], [sign * 0.27, 0.72, 1.2], 0.04, 0.008, horn, { blend: 0.02 });
  }
  const frillCentre: Vec3 = [0, 1.06, 0.98];
  const tilt = -0.55;
  s.ball('head', frillCentre, [0.42, 0.36, 0.05], skin, { rotation: [tilt, 0, 0], blend: 0.05 });
  s.paint(add(frillCentre, [0, 0.02, 0.03]), [0.33, 0.27, 0.07], frill, 0.05, [tilt, 0, 0]);
  for (const [, sign] of SIDES) s.paint(add(frillCentre, [sign * 0.16, 0.12, 0.0]), [0.07, 0.06, 0.08], dark, 0.02, [tilt, 0, 0]);
  for (let i = 0; i <= 12; i++) {
    const a = ((i / 12) * 2 - 1) * 1.95;
    const rim: Vec3 = [0.42 * Math.sin(a), 0.36 * Math.cos(a), 0];
    const p: Vec3 = add(frillCentre, [rim[0] * 0.94, rim[1] * Math.cos(tilt) * 0.94, rim[1] * Math.sin(tilt) * 0.94]);
    s.ball('head', p, [0.042, 0.042, 0.04], frillEdge, { blend: 0.03 });
  }
  dinoEyes(s, [0, 0.92, 1.25], 0.2, { x: 0.62, y: 0.28, size: 0.04, iris: '#8a5526', lid: color, brow: shadeOf(color, -0.5) });
  nostrils(s, [0, 0.88, 1.56], 0.045, 0.014, dark);
  mouth(s, { hinge, tip, depth: [0.1, 0.05], width: 1.05, roof: 0.075, max: 0.4, skin, under: belly, inside, beak });

  s.paint([0, 0.48, 0.35], [0.2, 0.1, 0.38], belly, 0.08);
  s.paint([0, 0.7, 0.98], [0.16, 0.1, 0.16], belly, 0.06);
  backStripes(s, [[0.75, 1.08], [0.52, 1.2], [0.3, 1.21], [0.08, 1.16], [-0.14, 1.1], [-0.36, 1.0]], 0.4, dark);
  fig.tail(['tail1', 'tail2', 'tail3', 'tail4'], 0.7);
  return fig;
}

// ─── Stegosaurus ───────────────────────────────────────────────────────────────────────────

const STEGO_SHOULDER: Vec3 = [0.17, -0.1, 0.03];
const STEGOSAURUS: Proportions = {
  ...COMMON,
  hip: 0.18,
  upperLeg: 0.36,
  lowerLeg: 0.34,
  ankle: 0.08,
  upperArm: 0.27,
  lowerArm: 0.27,
  frontLegs: true,
  offsets: {
    spine: [0, -0.02, 0.35],
    chest: [0, -0.1, 0.32],
    neck: [0, -0.06, 0.22],
    head: [0, -0.04, 0.16],
    ...frontLegOffsets(STEGO_SHOULDER, 0.27, 0.27),
  },
  extras: tailBones([0.3, 0.3, 0.28, 0.26, 0.22], [0.04, 0, -0.04, -0.05, -0.05]),
};

export function stegosaurus(color: string): Figure {
  const s = new Sculptor(STEGOSAURUS, color);
  const { fig } = s;
  const skin = fig.primary;
  const belly = fig.material('#e4ddb9', 0.7);
  const plate = fig.material('#d9683a', 0.55);
  const plateBase = fig.material('#8e3b22', 0.6);
  const spike = fig.material('#efe6cf', 0.35);
  const dark = fig.material(shadeOf(color, -0.32), 0.7);
  const inside = fig.material('#a8434e', 0.5);

  // A high arched back that slopes down to a small, low head.
  s.ball('hips', [0, 0.95, -0.05], [0.3, 0.36, 0.42], skin, { blend: 0.08 });
  s.ball('spine', [0, 0.88, 0.35], [0.32, 0.34, 0.42], skin, { blend: 0.1 });
  s.ball('chest', [0, 0.74, 0.66], [0.25, 0.26, 0.26], skin, { blend: 0.08 });
  s.rod('neck', [0, 0.72, 0.76], [0, 0.63, 1.0], 0.15, 0.1, skin, { blend: 0.06 });
  sculptTail(s, 5, [0, 0.98, -0.3], [0.2, 0.15, 0.1, 0.065, 0.04], skin);

  for (const [side, sign] of SIDES) {
    columnLeg(s, `${side}UpperLeg`, `${side}LowerLeg`, `${side}Foot`, sign, add(s.rest(`${side}UpperLeg`), [sign * 0.03, 0.06, 0]), { upper: 0.14, lower: 0.085, skin, nail: spike });
    columnLeg(s, `${side}UpperArm`, `${side}LowerArm`, `${side}Hand`, sign, add(s.rest(`${side}UpperArm`), [0, 0.03, 0]), { upper: 0.1, lower: 0.07, skin, nail: spike });
  }

  const hinge: Vec3 = [0, 0.585, 1.06];
  const tip: Vec3 = [0, 0.565, 1.29];
  const lip = { clip: [lipClip(hinge, tip)] };
  s.ball('head', [0, 0.645, 1.08], [0.09, 0.08, 0.1], skin, { blend: 0.03, ...lip });
  s.ball('head', [0, 0.605, 1.2], [0.062, 0.06, 0.1], skin, { blend: 0.035, ...lip });
  dinoEyes(s, [0, 0.66, 1.1], 0.09, { x: 0.56, y: 0.4, size: 0.026, iris: '#6b4a22', lid: color, brow: shadeOf(color, -0.5) });
  nostrils(s, [0, 0.63, 1.29], 0.022, 0.008, dark);
  mouth(s, { hinge, tip, depth: [0.045, 0.03], width: 1.1, roof: 0.035, max: 0.42, skin, under: belly, inside, beak: dark });

  // Two staggered rows of plates following the curve of the back, biggest over the hips.
  const plates: [number, number, string][] = [
    [0.92, 0.45, 'neck'], [0.78, 0.6, 'chest'], [0.6, 0.78, 'chest'], [0.4, 0.92, 'spine'], [0.19, 1, 'spine'],
    [-0.03, 1, 'hips'], [-0.26, 0.9, 'tail1'], [-0.5, 0.75, 'tail1'], [-0.72, 0.6, 'tail2'], [-0.92, 0.45, 'tail3'],
  ];
  plates.forEach(([z, size, bone], i) => {
    const sign = i % 2 ? 1 : -1;
    const top = s.hit(bone, [0, 0.8, z], [0, 1, 0]);
    if (!top) return;
    const h = 0.16 * size;
    const base: Vec3 = [sign * 0.045, top[1] - 0.02, z + sign * 0.03];
    s.ball(bone, add(base, [sign * 0.012, h * 0.8, 0]), [0.026, h, 0.13 * size], plate, { rotation: [0, 0, -sign * 0.16], blend: 0.03 });
    s.paint(add(base, [0, 0.01, 0]), [0.06, h * 0.55, 0.14 * size], plateBase, 0.05);
  });
  // The spiked tail.
  for (const [bone, back] of [['tail4', 0], ['tail5', 0.18]] as const) {
    const at = add(s.rest(bone), [0, 0.03, -back]);
    for (const [, sign] of SIDES) s.rod(bone, add(at, [sign * 0.03, 0, 0]), add(at, [sign * 0.24, 0.19, -0.12]), 0.032, 0.004, spike, { blend: 0.015 });
  }

  s.paint([0, 0.53, 0.33], [0.2, 0.1, 0.36], belly, 0.08);
  s.paint([0, 0.55, 0.88], [0.08, 0.06, 0.14], belly, 0.05);
  for (let i = 0; i < 9; i++) {
    const z = 0.75 - i * 0.25;
    for (const [, sign] of SIDES) s.paint([sign * 0.25, 0.95 - Math.abs(z - 0.1) * 0.12, z], [0.06, 0.08, 0.05], dark, 0.03);
  }
  fig.tail(['tail1', 'tail2', 'tail3', 'tail4', 'tail5'], 0.6);
  return fig;
}

// ─── Brachiosaurus ─────────────────────────────────────────────────────────────────────────

const BRACHIO_SHOULDER: Vec3 = [0.2, -0.1, 0.05];
const BRACHIOSAURUS: Proportions = {
  ...COMMON,
  hip: 0.2,
  upperLeg: 0.4,
  lowerLeg: 0.38,
  ankle: 0.09,
  upperArm: 0.5,
  lowerArm: 0.48,
  frontLegs: true,
  offsets: {
    spine: [0, 0.12, 0.35],
    chest: [0, 0.12, 0.3],
    neck: [0, 0.25, 0.12],
    head: [0, 0.22, 0.05],
    ...frontLegOffsets(BRACHIO_SHOULDER, 0.5, 0.48),
  },
  parents: { head: 'neck4' },
  extras: [
    { name: 'neck2', parent: 'neck', offset: [0, 0.38, 0.1], follow: 'neck' },
    { name: 'neck3', parent: 'neck2', offset: [0, 0.38, 0.08], follow: 'neck' },
    { name: 'neck4', parent: 'neck3', offset: [0, 0.36, 0.06], follow: 'neck' },
    ...tailBones([0.3, 0.3, 0.28, 0.26, 0.24], [-0.02, -0.06, -0.08, -0.08, -0.07]),
  ],
};

export function brachiosaurus(color: string): Figure {
  const s = new Sculptor(BRACHIOSAURUS, color);
  const { fig } = s;
  const skin = fig.primary;
  const belly = fig.material('#ebe5cf', 0.7);
  const spots = fig.material(shadeOf(color, -0.25), 0.7);
  const nail = fig.material('#e9e0c8', 0.4);
  const tooth = fig.material('#f6f1e2', 0.3);
  const inside = fig.material('#a8434e', 0.5);

  // A body that rises towards the shoulders, and a neck reaching high.
  s.ball('hips', [0, 1.0, -0.05], [0.32, 0.32, 0.4], skin, { blend: 0.08 });
  s.ball('spine', [0, 1.1, 0.33], [0.36, 0.38, 0.45], skin, { blend: 0.1 });
  s.ball('chest', [0, 1.2, 0.65], [0.3, 0.34, 0.3], skin, { blend: 0.08 });
  s.rod('neck', [0, 1.25, 0.68], [0, 1.62, 0.83], 0.2, 0.15, skin, { blend: 0.07 });
  s.rod('neck2', [0, 1.62, 0.83], [0, 2.0, 0.92], 0.15, 0.12, skin, { blend: 0.05 });
  s.rod('neck3', [0, 2.0, 0.92], [0, 2.37, 0.99], 0.12, 0.1, skin, { blend: 0.05 });
  s.rod('neck4', [0, 2.37, 0.99], [0, 2.72, 1.04], 0.1, 0.085, skin, { blend: 0.04 });
  sculptTail(s, 5, [0, 1.0, -0.3], [0.2, 0.15, 0.11, 0.075, 0.045], skin, 0.015);

  for (const [side, sign] of SIDES) {
    columnLeg(s, `${side}UpperLeg`, `${side}LowerLeg`, `${side}Foot`, sign, add(s.rest(`${side}UpperLeg`), [sign * 0.03, 0.06, 0]), { upper: 0.15, lower: 0.1, skin, nail });
    columnLeg(s, `${side}UpperArm`, `${side}LowerArm`, `${side}Hand`, sign, add(s.rest(`${side}UpperArm`), [0, 0.06, 0]), { upper: 0.14, lower: 0.095, skin, nail });
  }

  const hinge: Vec3 = [0, 2.77, 1.08];
  const tip: Vec3 = [0, 2.755, 1.33];
  const lip = { clip: [lipClip(hinge, tip)] };
  s.ball('head', [0, 2.84, 1.1], [0.1, 0.1, 0.12], skin, { blend: 0.04, ...lip });
  s.ball('head', [0, 2.8, 1.23], [0.08, 0.075, 0.12], skin, { blend: 0.04, ...lip });
  s.ball('head', [0, 2.94, 1.1], [0.07, 0.07, 0.08], skin, { blend: 0.04 });
  nostrils(s, [0, 3.0, 1.12], 0.025, 0.011, spots);
  dinoEyes(s, [0, 2.86, 1.13], 0.1, { x: 0.6, y: 0.34, size: 0.03, iris: '#5c3d1f', lid: color, brow: shadeOf(color, -0.5) });
  mouth(s, { hinge, tip, depth: [0.05, 0.035], width: 1.08, roof: 0.045, max: 0.4, skin, under: belly, inside, teeth: { count: 5, size: 0.017, mat: tooth } });

  s.paint([0, 0.74, 0.33], [0.21, 0.1, 0.4], belly, 0.08);
  s.paintRod([0, 1.2, 0.92], [0, 2.6, 1.12], 0.1, 0.06, belly, 0.05);
  // Soft blotches scattered over the back and neck.
  const blotches: Vec3[] = [
    [0.18, 1.38, 0.5], [-0.2, 1.36, 0.3], [0.05, 1.42, 0.12], [-0.12, 1.3, -0.1], [0.22, 1.22, -0.2], [-0.25, 1.15, 0.6],
    [0.08, 1.65, 0.76], [-0.08, 1.95, 0.85], [0.07, 2.25, 0.9], [-0.06, 2.5, 0.95], [0.1, 1.05, -0.5], [-0.08, 0.95, -0.8],
  ];
  for (const p of blotches) s.paint(p, [0.09, 0.07, 0.09], spots, 0.04);
  fig.tail(['tail1', 'tail2', 'tail3', 'tail4', 'tail5'], 0.8);
  return fig;
}

// ─── Pteranodon ────────────────────────────────────────────────────────────────────────────

const PTERANODON: Proportions = {
  hip: 0.08,
  upperLeg: 0.2,
  lowerLeg: 0.2,
  ankle: 0.05,
  spine: 0.12,
  chest: 0.14,
  upperChest: 0.14,
  neck: 0.16,
  shoulder: 0.09,
  shoulderY: 0.06,
  upperArm: 0.18,
  lowerArm: 0.24,
  offsets: { head: [0, 0.16, 0.04] },
};

/** A wing membrane along one arm segment: straight along the bone, scalloped at the trailing edge. */
function membrane(length: number, sign: number, depth: (t: number) => number): THREE.BufferGeometry {
  const steps = 10;
  const positions: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = sign * length * t;
    const scallop = 1 - 0.12 * Math.sin(t * Math.PI * 3) ** 2;
    positions.push(x, 0, -0.005, x, -0.004, -depth(t) * scallop);
  }
  for (let i = 0; i < steps; i++) {
    const a = 2 * i;
    index.push(a, a + 1, a + 3, a, a + 3, a + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

export function pteranodon(color: string): Figure {
  const s = new Sculptor(PTERANODON, color);
  const { fig } = s;
  const skin = fig.primary;
  const belly = fig.material(shadeOf(color, 0.45), 0.7);
  const crest = fig.material('#e2b23a', 0.5);
  const beak = fig.material('#e8d6a2', 0.45);
  const claw = fig.material('#2c2622', 0.35);
  const inside = fig.material('#a8434e', 0.5);
  const wing = fig.own(new THREE.MeshStandardMaterial({ color: shadeOf(color, -0.12), roughness: 0.75, side: THREE.DoubleSide }));

  s.ball('hips', [0, 0.56, -0.02], [0.1, 0.11, 0.1], skin, { blend: 0.04 });
  s.ball('spine', [0, 0.68, 0], [0.11, 0.13, 0.1], skin, { blend: 0.05 });
  s.ball('chest', [0, 0.8, 0.01], [0.105, 0.11, 0.095], skin, { blend: 0.04 });
  s.rod('neck', [0, 0.86, 0.02], [0, 1.08, 0.05], 0.055, 0.045, skin, { blend: 0.03 });
  s.rod('hips', [0, 0.53, -0.08], [0, 0.48, -0.2], 0.035, 0.01, skin, { blend: 0.02 });

  for (const [side, sign] of SIDES) {
    const hip = s.rest(`${side}UpperLeg`);
    const knee = s.rest(`${side}LowerLeg`);
    const ankle = s.rest(`${side}Foot`);
    s.rod(`${side}UpperLeg`, hip, knee, 0.045, 0.026, skin, { blend: 0.03 });
    s.rod(`${side}LowerLeg`, knee, ankle, 0.025, 0.018, skin, { blend: 0.015 });
    for (const t of [-1, 0, 1]) {
      const tip: Vec3 = [ankle[0] + sign * t * 0.03, 0.012, ankle[2] + 0.07];
      s.rod(`${side}Foot`, ankle, tip, 0.014, 0.01, skin, { blend: 0.01 });
      cone(s, `${side}Foot`, tip, [0, -0.4, 1], 0.007, 0.022, claw);
    }
    // Wings: arm bones carry the membrane; a long fourth finger reaches out to the tip.
    const shoulder = s.rest(`${side}UpperArm`);
    const elbow = s.rest(`${side}LowerArm`);
    const wrist = s.rest(`${side}Hand`);
    s.rod(`${side}UpperArm`, add(shoulder, [-sign * 0.02, 0, 0]), elbow, 0.04, 0.03, skin, { blend: 0.03 });
    s.rod(`${side}LowerArm`, elbow, wrist, 0.028, 0.022, skin, { blend: 0.02 });
    const fingerTip = add(wrist, [sign * 0.3, 0, -0.03]);
    s.rod(`${side}Hand`, wrist, fingerTip, 0.02, 0.006, skin, { blend: 0.01 });
    for (const z of [0.012, 0.028, 0.044]) cone(s, `${side}Hand`, add(wrist, [sign * 0.01, 0, z]), [sign * 0.3, -0.2, 1], 0.006, 0.03, claw);
    fig.part(`${side}UpperArm`, membrane(0.18, sign, (t) => 0.24 - 0.04 * t), wing, [0, 0, 0]);
    fig.part(`${side}LowerArm`, membrane(0.24, sign, (t) => 0.2 - 0.05 * t), wing, [0, 0, 0]);
    fig.part(`${side}Hand`, membrane(0.3, sign, (t) => 0.15 * (1 - t) ** 1.3), wing, [0, 0, 0]);
  }

  // A long toothless beak and a swept-back crest.
  const hinge: Vec3 = [0, 1.088, 0.07];
  const tip: Vec3 = [0, 1.075, 0.4];
  const lip = { clip: [lipClip(hinge, tip)] };
  s.ball('head', [0, 1.12, 0.06], [0.07, 0.07, 0.08], skin, { blend: 0.03, ...lip });
  s.rod('head', [0, 1.11, 0.12], [0, 1.085, 0.44], 0.038, 0.008, beak, { blend: 0.025, squash: [0.85, 1, 1], ...lip });
  s.rod('head', [0, 1.16, 0.03], [0, 1.22, -0.2], 0.035, 0.008, crest, { blend: 0.03, squash: [0.35, 1, 1] });
  dinoEyes(s, [0, 1.13, 0.07], 0.07, { x: 0.55, y: 0.32, size: 0.024, iris: '#c9502a', lid: color, brow: shadeOf(color, -0.5) });
  mouth(s, { hinge, tip, depth: [0.03, 0.012], width: 0.95, roof: 0.022, max: 0.45, skin: beak, under: beak, inside });

  s.paint([0, 0.66, 0.08], [0.07, 0.12, 0.05], belly, 0.06);
  s.paint([0, 0.92, 0.05], [0.04, 0.08, 0.04], belly, 0.03);
  return fig;
}

/** Lightens (amount > 0) or darkens (amount < 0) a colour. */
export function shadeOf(color: string, amount: number): string {
  const c = new THREE.Color(color);
  return amount >= 0 ? `#${c.lerp(new THREE.Color('#ffffff'), amount).getHexString()}` : `#${c.multiplyScalar(1 + amount).getHexString()}`;
}

/** Where each one's face is at rest (for framing close-ups): height and how far forward. */
export const DINO_FACES = {
  trex: { height: 1.75, forward: 1.1 },
  raptor: { height: 1.08, forward: 0.56 },
  triceratops: { height: 0.92, forward: 1.3 },
  stegosaurus: { height: 0.66, forward: 1.12 },
  brachiosaurus: { height: 2.86, forward: 1.15 },
  pteranodon: { height: 1.13, forward: 0.1 },
};
