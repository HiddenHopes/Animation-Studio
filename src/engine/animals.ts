import * as THREE from 'three';
import { SIDES, Sculptor, add, cone, frontLegOffsets, lerp, sculptTail, shadeOf, tailBones, type Mat } from './dinosaurs';
import { addEyes, addMouth, type Figure, type Proportions } from './figure';
import type { Vec3 } from './types';

/*
 * Four-legged animals, built from one description each. They stand on four legs like real animals:
 * the hips at the back, the spine running forward to the shoulders, the neck and head out in front,
 * and the arm bones used as front legs. The body is centred over the character's position, so a
 * horse turns about its middle rather than its back legs. Faces stay friendly cartoon faces with eyes
 * that blink and a mouth that shows feelings and moves with any sound the animal makes.
 */

type Ears = 'pointy' | 'floppy' | 'round' | 'horse' | 'cow' | 'long' | 'pig' | 'elephant' | 'small';
type Tail = 'thin' | 'wag' | 'bushy' | 'tuft' | 'horse' | 'stub' | 'curly';
type Foot = 'paw' | 'hoof' | 'pad';

export interface MammalSpec {
  /** Height of the hip joints above the ground, in metres. */
  hip: number;
  /** From the hips to the shoulders, along the back. */
  length: number;
  /** Half-width and half-height of the body at its widest. */
  width: number;
  depth: number;
  /** How much higher the shoulders are than the hips (a giraffe's are far higher). */
  rise?: number;
  /** Leg thickness at the top. */
  leg: number;
  foot: Foot;
  neck: { length: number; /** Degrees above horizontal. */ angle: number; r: number };
  /** Skull radius, how far the snout reaches beyond it and how thick it is (in skull radii). */
  head: { r: number; snout: number; snoutR: number };
  ears: Ears;
  earSize?: number;
  tail: Tail;
  /** Tail length in metres. */
  tailLength?: number;
  coat: {
    belly?: string;
    muzzle?: string;
    nose?: string;
    hoof?: string;
    iris?: string;
    ears?: string;
    /** Darker legs and ear tips (a fox's socks). */
    points?: string;
    tailTip?: string;
    spots?: string;
    stripes?: string;
    mane?: string;
    /** Skin of the face and legs when the main colour is wool. */
    skin?: string;
  };
  mane?: 'lion' | 'horse';
  horns?: 'cow' | 'goat';
  trunk?: boolean;
  tusks?: boolean;
  wool?: boolean;
  whiskers?: boolean;
  antlers?: boolean;
  ossicones?: boolean;
  /** Smooth skin instead of fur (pig, elephant). */
  skin?: boolean;
  /** The body's outline from rump to chest: each kind of animal has its own build. */
  build?: Build;
  /** Rings of this colour round the tail (a lemur's). */
  ringTail?: string;
}

/**
 * A body outline sampled at seven evenly spaced points from the rump to the front of the chest:
 * the back line and belly line (in body depths above and below the spine line) and the half-width
 * (in body widths). A dog's belly tucks up behind a deep chest, a cow's sags, a pig is a barrel.
 */
interface BodyOutline {
  top: number[];
  bottom: number[];
  width: number[];
}

type Build = 'plain' | 'hound' | 'cat' | 'bigCat' | 'bear' | 'horse' | 'cow' | 'pig' | 'sheep' | 'goat' | 'deer' | 'rabbit' | 'elephant' | 'giraffe' | 'hippo';

const BUILDS: Record<Build, BodyOutline> = {
  plain: { top: [0.6, 0.98, 0.97, 0.95, 0.97, 1.0, 0.75], bottom: [-0.55, -0.9, -0.95, -0.95, -1.0, -1.02, -0.7], width: [0.55, 0.92, 0.98, 0.97, 0.97, 0.95, 0.6] },
  hound: { top: [0.62, 0.95, 0.9, 0.86, 0.92, 1.0, 0.78], bottom: [-0.45, -0.7, -0.55, -0.48, -0.85, -1.12, -0.78], width: [0.5, 0.85, 0.74, 0.6, 0.82, 0.92, 0.56] },
  cat: { top: [0.65, 0.98, 0.95, 0.9, 0.86, 0.86, 0.64], bottom: [-0.5, -0.82, -0.72, -0.68, -0.76, -0.84, -0.6], width: [0.56, 0.9, 0.8, 0.7, 0.76, 0.8, 0.54] },
  bigCat: { top: [0.62, 0.95, 0.88, 0.85, 0.94, 1.04, 0.8], bottom: [-0.5, -0.76, -0.62, -0.58, -0.9, -1.1, -0.76], width: [0.55, 0.9, 0.78, 0.7, 0.9, 1.0, 0.62] },
  bear: { top: [0.6, 0.95, 0.98, 1.0, 1.1, 1.14, 0.82], bottom: [-0.6, -0.95, -1.0, -1.02, -1.0, -0.98, -0.72], width: [0.62, 0.98, 1.04, 1.04, 1.04, 1.0, 0.7] },
  horse: { top: [0.66, 1.02, 0.96, 0.9, 0.94, 1.04, 0.82], bottom: [-0.55, -0.85, -0.92, -0.96, -1.0, -1.05, -0.76], width: [0.6, 0.98, 0.92, 0.86, 0.88, 0.9, 0.6] },
  cow: { top: [0.72, 1.0, 0.96, 0.94, 0.94, 0.96, 0.74], bottom: [-0.55, -0.88, -1.06, -1.18, -1.12, -1.0, -0.72], width: [0.66, 1.02, 1.1, 1.14, 1.06, 0.9, 0.55] },
  pig: { top: [0.68, 1.02, 1.06, 1.06, 1.03, 0.98, 0.72], bottom: [-0.66, -1.0, -1.12, -1.14, -1.1, -1.0, -0.72], width: [0.72, 1.04, 1.12, 1.14, 1.12, 1.02, 0.72] },
  sheep: { top: [0.72, 1.04, 1.08, 1.08, 1.06, 1.02, 0.76], bottom: [-0.62, -0.96, -1.04, -1.06, -1.04, -0.98, -0.72], width: [0.72, 1.04, 1.1, 1.1, 1.08, 1.0, 0.72] },
  goat: { top: [0.6, 0.95, 0.92, 0.9, 0.92, 0.96, 0.7], bottom: [-0.5, -0.85, -1.0, -1.02, -0.96, -0.92, -0.64], width: [0.5, 0.82, 0.94, 0.94, 0.86, 0.78, 0.5] },
  deer: { top: [0.64, 0.97, 0.92, 0.88, 0.92, 0.98, 0.76], bottom: [-0.5, -0.72, -0.6, -0.56, -0.85, -1.04, -0.74], width: [0.5, 0.84, 0.72, 0.64, 0.78, 0.84, 0.55] },
  rabbit: { top: [0.85, 1.14, 1.02, 0.82, 0.66, 0.56, 0.42], bottom: [-0.8, -1.1, -1.0, -0.86, -0.76, -0.76, -0.56], width: [0.82, 1.12, 1.0, 0.82, 0.7, 0.64, 0.45] },
  elephant: { top: [0.64, 1.0, 1.03, 1.02, 1.03, 1.06, 0.8], bottom: [-0.6, -0.95, -1.06, -1.12, -1.06, -1.0, -0.72], width: [0.66, 1.0, 1.06, 1.08, 1.06, 1.0, 0.7] },
  giraffe: { top: [0.55, 0.9, 0.95, 1.0, 1.06, 1.1, 0.82], bottom: [-0.5, -0.8, -0.85, -0.9, -1.0, -1.08, -0.78], width: [0.5, 0.85, 0.88, 0.88, 0.92, 0.95, 0.62] },
  hippo: { top: [0.7, 1.0, 1.04, 1.05, 1.04, 1.0, 0.76], bottom: [-0.7, -1.02, -1.14, -1.18, -1.14, -1.04, -0.76], width: [0.76, 1.06, 1.14, 1.16, 1.14, 1.06, 0.76] },
};

/** Catmull-Rom through evenly spaced samples, at t from 0 to 1. */
function smoothSample(v: number[], t: number): number {
  const x = Math.min(Math.max(t, 0), 1) * (v.length - 1);
  const i = Math.min(Math.floor(x), v.length - 2);
  const f = x - i;
  const p0 = v[Math.max(i - 1, 0)], p1 = v[i], p2 = v[i + 1], p3 = v[Math.min(i + 2, v.length - 1)];
  return 0.5 * (2 * p1 + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (-p0 + 3 * p1 - 3 * p2 + p3) * f * f * f);
}

const HIP_DROP = 0.06;

/** The skeleton for a description: long and level, front legs hanging from the chest. */
export function mammalProportions(m: MammalSpec): Proportions {
  const rise = m.rise ?? 0;
  const legLen = m.hip - HIP_DROP;
  const upperLeg = legLen * 0.4;
  const lowerLeg = legLen * 0.33;
  const ankle = legLen * 0.27;
  const shoulder: Vec3 = [m.width * 0.62, -m.depth * 0.32, 0];
  const frontTop = m.hip + rise + shoulder[1];
  const front = frontTop - ankle;
  const a = (m.neck.angle * Math.PI) / 180;
  return {
    hip: m.width * 0.58,
    upperLeg,
    lowerLeg,
    ankle,
    spine: 0,
    chest: 0,
    upperChest: 0,
    neck: 0,
    shoulder: 0,
    shoulderY: 0,
    upperArm: front * 0.52,
    lowerArm: front * 0.48,
    frontLegs: true,
    offsets: {
      hips: [0, m.hip, -m.length / 2],
      spine: [0, rise / 2, m.length / 2],
      chest: [0, rise / 2, m.length / 2],
      neck: [0, m.depth * 0.5, m.depth * 0.38],
      head: [0, m.neck.length * Math.sin(a), m.neck.length * Math.cos(a)],
      ...frontLegOffsets(shoulder, front * 0.52, front * 0.48),
    },
    extras: m.tail === 'stub' ? [] : tailBones(...tailShape(m)),
  };
}

/** Where the face is at rest: the middle of the skull. */
export function mammalFace(m: MammalSpec): { height: number; forward: number } {
  const c = skull(m);
  return { height: c[1], forward: c[2] };
}

/** Where it holds things in its mouth: under the snout, from the head bone. */
export function mammalMouth(m: MammalSpec): Vec3 {
  const R = m.head.r;
  return [0, R * (0.2 - 0.36 - m.head.snoutR * 0.75), R * (0.5 + 0.55 + m.head.snout)];
}

function skull(m: MammalSpec): Vec3 {
  const a = (m.neck.angle * Math.PI) / 180;
  const rise = m.rise ?? 0;
  const head: Vec3 = [0, m.hip + rise + m.depth * 0.5 + m.neck.length * Math.sin(a), m.length / 2 + m.depth * 0.38 + m.neck.length * Math.cos(a)];
  return add(head, [0, m.head.r * 0.2, m.head.r * 0.5]);
}

/** Segment lengths and droops for each kind of tail (the first segment reaches the rump's surface). */
function tailShape(m: MammalSpec): [number[], number[]] {
  const L = m.tailLength ?? m.length * 0.8;
  const base = m.depth * 0.85;
  const split = (n: number, droops: number[]): [number[], number[]] => [[base, ...Array(n).fill(L / n)], [m.depth * 0.25, ...droops.map((d) => d * L)]];
  switch (m.tail) {
    case 'thin':
      return split(5, [-0.12, -0.08, 0.05, 0.12, 0.14]);
    case 'wag':
      return split(3, [0.12, 0.16, 0.14]);
    case 'bushy':
      return split(4, [-0.12, -0.1, -0.06, -0.02]);
    case 'tuft':
      return split(4, [-0.22, -0.24, -0.24, -0.2]);
    case 'horse':
      return split(3, [-0.2, -0.32, -0.34]);
    case 'curly':
      return split(3, [0.2, 0.3, -0.2]);
    case 'stub':
      return [[], []];
  }
}

/** A four-legged animal. */
export function mammal(m: MammalSpec, color: string): Figure {
  const s = new Sculptor(mammalProportions(m), color);
  const { fig } = s;
  fig.mottle = m.skin ? 0.03 : 0.05;
  // With wool, the main colour is the fleece and the face and legs have their own skin colour.
  const fleece = fig.surfaceKind(fig.primary, m.wool ? 'fur' : m.skin ? 'skin' : 'fur');
  fleece.roughness = m.skin ? 0.6 : 0.85;
  const kind = m.skin ? 'skin' : 'fur';
  const coat = m.wool ? fig.material(m.coat.skin ?? '#3b302b', 0.75, 'fur') : fleece;
  const mat = (c: string | undefined, fallback: Mat, rough = 0.8): Mat => (c ? fig.material(c, rough, kind) : fallback);
  const belly = mat(m.coat.belly, coat);
  const muzzle = mat(m.coat.muzzle, coat);
  const legs = mat(m.coat.points, coat);
  const nose = fig.material(m.coat.nose ?? '#231a1a', 0.3);
  const hoof = fig.material(m.coat.hoof ?? '#3a2e28', 0.45);
  const R = m.head.r;

  // ── Body: rump, barrel and chest flowing into one shape, with a paler belly.
  const H = s.rest('hips');
  const Ch = s.rest('chest');
  const N = s.rest('neck');
  const Hd = s.rest('head');
  const body = fleece;
  const out = BUILDS[m.build ?? 'plain'];
  const D = m.depth;
  const W = m.width;
  // The spine line runs from the rump to the front of the chest, rising with the shoulders.
  const rear = H[2] - D * 1.12;
  const front = Ch[2] + D * 1.08;
  const spineY = (z: number) => H[1] + (Ch[1] - H[1]) * Math.min(1, Math.max(0, (z - H[2]) / (Ch[2] - H[2])));
  const capRear = Math.min(out.width[0] * W, ((out.top[0] - out.bottom[0]) / 2) * D);
  const capFront = Math.min(out.width[6] * W, ((out.top[6] - out.bottom[6]) / 2) * D);
  const z0 = rear + capRear;
  const z1 = front - capFront;
  const outline = (t: number): { p: Vec3; w: number; d: number } => {
    const z = z0 + (z1 - z0) * t;
    const top = smoothSample(out.top, t);
    const bottom = smoothSample(out.bottom, t);
    return { p: [0, spineY(z) + ((top + bottom) / 2) * D, z], w: smoothSample(out.width, t) * W, d: ((top - bottom) / 2) * D };
  };
  const SEGMENTS = 3;
  const SUB = 7;
  for (let k = 0; k < SEGMENTS; k++) {
    const a = outline(k / SEGMENTS);
    const b = outline((k + 1) / SEGMENTS);
    const profile = Array.from({ length: SUB }, (_, i) => {
      const q = outline((k + i / (SUB - 1)) / SEGMENTS);
      return [q.w, q.d] as [number, number];
    });
    s.loft(['hips', 'spine', 'chest'][k], a.p, b.p, profile, body, { blend: Math.min(a.w, a.d) * 0.4 });
  }
  const mid = outline(0.5);
  const chestLow = outline(0.82);
  if (m.coat.belly) s.paint(add(mid.p, [0, -mid.d * 0.95, 0]), [W * 0.75, D * 0.38, m.length * 0.6], belly, D * 0.3);
  if (m.coat.belly) s.paint(add(chestLow.p, [0, -chestLow.d * 0.5, D * 0.6]), [W * 0.6, D * 0.6, D * 0.4], belly, D * 0.3);

  // ── Neck up to the head.
  const neckFoot = add(N, [0, -m.neck.r * 0.3, -m.neck.r * 0.4]);
  // A long neck is deep from front to back and flat at the sides, broadening into the shoulders.
  const nr = m.neck.r;
  const deep = m.neck.angle > 40 && m.neck.length > nr * 3 ? 1.35 : 1.05;
  const neckProfile: [number, number][] = [
    [nr * 1.05, nr * 1.15 * deep],
    [nr * 0.88, nr * deep],
    [nr * 0.8, nr * 0.9 * deep],
    [nr * 0.76, nr * 0.84 * Math.min(deep, 1.15)],
  ];
  s.loft('neck', neckFoot, add(Hd, [0, R * 0.05, R * 0.15]), neckProfile, coat, { across: [1, 0, 0], blend: nr * 0.6 });
  if (m.coat.belly && m.neck.angle > 25) s.paintRod(add(neckFoot, [0, -m.neck.r * 0.6, m.neck.r * 0.5]), add(Hd, [0, -R * 0.45, R * 0.2]), m.neck.r * 0.6, m.neck.r * 0.45, belly, 0.03);

  // ── Legs: hind legs with a forward knee and a hock behind, front legs nearly straight.
  const r = m.leg;
  const column = m.foot === 'pad';
  const footH = m.foot === 'hoof' ? r * 0.75 : r * 0.5;
  for (const [side, sign] of SIDES) {
    const top = s.rest(`${side}UpperLeg`);
    const knee = s.rest(`${side}LowerLeg`);
    const hock = s.rest(`${side}Foot`);
    const kneeF = add(knee, [0, 0, r * (column ? 0.3 : 0.95)]);
    const hockB = add(hock, [0, 0, -r * (column ? 0.15 : 0.85)]);
    const ground: Vec3 = [hock[0], 0, hock[2] + r * 0.15];
    const thighH = top[1] - knee[1];
    s.ball(`${side}UpperLeg`, add(top, [sign * r * 0.08, -thighH * 0.18, -r * 0.1]), [r * 1.05, thighH * 0.55, r * 1.4], body, { blend: r * 1.1 });
    s.rod(`${side}UpperLeg`, add(top, [0, r * 0.3, 0]), kneeF, r, r * 0.74, legs === coat ? body : legs, { blend: r * 0.45 });
    s.rod(`${side}LowerLeg`, kneeF, hockB, r * 0.74, r * 0.52, legs, { blend: r * 0.3 });
    s.rod(`${side}Foot`, hockB, add(ground, [0, footH, 0]), r * 0.52, r * 0.46, legs, { blend: r * 0.25 });
    foot(s, `${side}Foot`, ground, sign, r, m.foot, legs, hoof);

    const sh = s.rest(`${side}UpperArm`);
    const el = s.rest(`${side}LowerArm`);
    const wr = s.rest(`${side}Hand`);
    const elbow = add(el, [0, 0, -r * (column ? 0.1 : 0.45)]);
    const fGround: Vec3 = [wr[0], 0, wr[2] + r * 0.2];
    const upperH = sh[1] - el[1];
    s.ball(`${side}UpperArm`, add(sh, [sign * r * 0.05, -upperH * 0.12, r * 0.05]), [r * 0.95, upperH * 0.5, r * 1.2], body, { blend: r * 1.1 });
    s.rod(`${side}UpperArm`, add(sh, [0, r * 0.5, 0]), elbow, r * 0.95, r * 0.7, legs === coat ? body : legs, { blend: r * 0.4 });
    s.rod(`${side}LowerArm`, elbow, wr, r * 0.68, r * 0.5, legs, { blend: r * 0.3 });
    s.rod(`${side}Hand`, wr, add(fGround, [0, footH, 0]), r * 0.5, r * 0.46, legs, { blend: r * 0.25 });
    foot(s, `${side}Hand`, fGround, sign, r, m.foot, legs, hoof);
  }

  // ── Tail.
  if (m.tail === 'stub') {
    const tuft = add(H, [0, m.depth * 0.35, -m.depth * 1.02]);
    s.ball('hips', tuft, [m.depth * 0.22, m.depth * 0.22, m.depth * 0.2], mat(m.coat.tailTip, body), { blend: m.depth * 0.08 });
  } else {
    const [lengths] = tailShape(m);
    const count = lengths.length;
    const thick = m.tail === 'bushy' ? 0.42 : m.tail === 'horse' ? 0.3 : m.tail === 'wag' ? 0.22 : m.tail === 'curly' ? 0.12 : 0.14;
    const base = m.depth * thick;
    const radii = Array.from({ length: count }, (_, i) => {
      const k = i / (count - 1);
      if (m.tail === 'bushy') return base * (0.55 + 0.55 * Math.sin(Math.PI * Math.min(1, k * 1.1)));
      if (m.tail === 'horse') return base * (0.7 + 0.5 * k);
      return base * (1 - 0.55 * k);
    });
    const tailMat = m.tail === 'horse' ? mat(m.coat.mane, coat, 0.6) : body;
    sculptTail(s, count, s.rest('tail1'), radii, tailMat, m.tail === 'bushy' ? base * 0.3 : base * 0.4);
    const end = s.rest(`tail${count}`);
    if (m.ringTail) {
      // Dark rings painted round the tail, evenly along it.
      const ring = fig.material(m.ringTail, 0.85, kind);
      for (let i = 2; i <= count; i++) {
        const a = s.rest(`tail${i - 1}`);
        const b = s.rest(`tail${i}`);
        for (const t of [0.25, 0.75]) s.paint(lerp(a, b, t), [radii[i - 1] * 1.4, radii[i - 1] * 1.4, radii[i - 1] * 1.4], ring, 0.004);
      }
    }
    if (m.tail === 'tuft') s.ball(`tail${count}`, add(end, [0, -m.depth * 0.08, -m.depth * 0.12]), [base * 1.6, base * 2.6, base * 1.6], mat(m.coat.mane ?? m.coat.tailTip, nose), { blend: base * 0.5 });
    if (m.coat.tailTip && m.tail !== 'tuft') s.ball(`tail${count}`, add(end, [0, 0, -(m.tailLength ?? m.length * 0.8) / (count - 1) * 0.35]), [radii[count - 1] * 1.05, radii[count - 1] * 1.05, radii[count - 1] * 1.6], fig.material(m.coat.tailTip, 0.8, kind), { paint: true, blend: 0.02 });
    fig.tail(Array.from({ length: count }, (_, i) => `tail${i + 1}`), m.tail === 'wag' ? 2.2 : m.tail === 'horse' || m.tail === 'tuft' ? 0.6 : 1);
  }

  // ── Head: a round skull, full cheeks and a snout that suits the animal.
  const C = skull(m);
  const at = (x: number, y: number, z: number): Vec3 => add(C, [x * R, y * R, z * R]);
  s.ball('head', C, [R, R * 0.92, R * 0.98], coat, { blend: R * 0.3 });
  for (const [, sign] of SIDES) s.ball('head', at(sign * 0.42, -0.3, 0.28), [R * 0.5, R * 0.44, R * 0.52], coat, { blend: R * 0.35 });
  const snoutR = R * m.head.snoutR;
  const snA = at(0, -0.26, 0.4);
  const snB = at(0, -0.36, 0.82 + m.head.snout);
  s.rod('head', snA, snB, snoutR, snoutR * 0.88, muzzle, { blend: R * 0.28, squash: [1.08, 0.95, 1] });
  s.ball('head', add(snB, [0, -snoutR * 0.45, -snoutR * 0.35]), [snoutR * 0.72, snoutR * 0.42, snoutR * 0.8], muzzle, { blend: R * 0.15 });
  if (m.coat.muzzle) s.paint(add(snB, [0, -snoutR * 0.1, -snoutR * 0.2]), [snoutR * 1.05, snoutR * 1.0, snoutR * 1.3], muzzle, R * 0.12);
  const tip = add(snB, [0, snoutR * 0.3, snoutR * 0.78]);
  if (!m.trunk) {
    const pig = m.ears === 'pig';
    s.ball('head', tip, pig ? [snoutR * 0.62, snoutR * 0.5, snoutR * 0.18] : [snoutR * 0.42, snoutR * 0.3, snoutR * 0.26], pig ? fig.material(shadeOf(color, -0.12), 0.5, 'skin') : nose, { blend: 0.006 });
    if (pig) for (const [, sign] of SIDES) s.paint(add(tip, [sign * snoutR * 0.22, 0, snoutR * 0.15]), [snoutR * 0.11, snoutR * 0.16, snoutR * 0.1], nose, 0.004);
  }
  // The mouth sits low on the front of the muzzle, a little narrower than it.
  const long = m.head.snout > 0.8;
  const mouthAt = fig.surface('head', s.local('head', add(snB, [0, -snoutR * 0.42, snoutR * 0.15])), [0, -0.3, 1]);
  if (mouthAt) addMouth(fig, 'head', mouthAt.position, mouthAt.normal, snoutR * (long ? 0.5 : 0.7), '#3a1f1f', shadeOf(m.coat.muzzle ?? color, -0.35));
  const side = m.head.snout > 0.8 ? 0.58 : 0.42;
  addEyes(fig, 'head', s.local('head', C), R, {
    x: side,
    y: 0.24,
    size: R * (m.head.snout > 0.8 ? 0.15 : 0.19),
    iris: m.coat.iris ?? '#4a3020',
    lid: m.wool ? (m.coat.skin ?? color) : color,
    brow: shadeOf(m.wool ? (m.coat.skin ?? color) : color, -0.45),
    browGap: 1.35,
    depth: 0.6,
  });

  ears(s, m, at, R, mat(m.coat.ears ?? m.coat.points, coat), fig.material(m.ears === 'pointy' || m.ears === 'long' ? '#e8a7b0' : shadeOf(color, 0.25), 0.7, kind));

  // ── What makes each animal itself.
  if (m.whiskers) whiskers(s, snB, snoutR);
  if (m.mane === 'lion') lionMane(s, m, C, R, fig.material(m.coat.mane ?? shadeOf(color, -0.3), 0.9, 'fur'));
  if (m.mane === 'horse') horseMane(s, m, N, Hd, C, R, fig.material(m.coat.mane ?? shadeOf(color, -0.45), 0.6, 'hair'));
  if (m.horns) {
    const horn = fig.material(m.horns === 'cow' ? '#efe6d2' : '#6b5a48', 0.4);
    for (const [, sign] of SIDES) {
      if (m.horns === 'cow') cone(s, 'head', at(sign * 0.55, 0.72, -0.15), [sign * 0.9, 0.55, 0.05], R * 0.11, R * 0.5, horn);
      else cone(s, 'head', at(sign * 0.3, 0.8, -0.2), [sign * 0.25, 0.7, -0.65], R * 0.1, R * 0.7, horn);
    }
  }
  if (m.trunk) trunk(s, snA, R, coat, m.tusks ? fig.material('#f3ecdc', 0.35) : undefined);
  if (m.antlers) antlers(s, at, R, fig.material('#8a6a48', 0.6));
  if (m.ossicones) {
    for (const [, sign] of SIDES) {
      s.rod('head', at(sign * 0.3, 0.7, -0.2), at(sign * 0.35, 1.35, -0.3), R * 0.09, R * 0.08, coat, { blend: R * 0.06 });
      s.ball('head', at(sign * 0.35, 1.38, -0.3), [R * 0.13, R * 0.12, R * 0.13], fig.material(shadeOf(color, -0.5), 0.8, 'fur'), { blend: R * 0.03 });
    }
  }
  if (m.wool) wool(s, m);
  if (m.coat.stripes) stripes(s, m, fig.material(m.coat.stripes, 0.8, kind));
  if (m.coat.spots) spots(s, m, fig.material(m.coat.spots, 0.8, kind));
  return fig;
}

/** A paw with three toes, a hoof, or a big round elephant's or bear's foot, on the ground at `g`. */
function foot(s: Sculptor, bone: string, g: Vec3, sign: number, r: number, kind: Foot, fur: Mat, hoof: Mat) {
  if (kind === 'hoof') {
    // A capsule's end is round, so it stops one radius above the ground.
    s.rod(bone, add(g, [0, r * 0.95, -r * 0.05]), add(g, [0, r * 0.6, r * 0.06]), r * 0.5, r * 0.6, hoof, { blend: r * 0.12 });
    return;
  }
  const big = kind === 'pad' ? 1.25 : 1;
  s.ball(bone, add(g, [0, r * 0.4 * big, r * 0.3]), [r * 0.66 * big, r * 0.42 * big, r * 0.88 * big], fur, { blend: r * 0.25 });
  for (const t of [-1, 0, 1]) {
    const toe = add(g, [sign * t * r * 0.36 * big, r * 0.2 * big, r * (0.95 - Math.abs(t) * 0.12) * big]);
    if (kind === 'pad') s.ball(bone, toe, [r * 0.2, r * 0.17, r * 0.12], hoof, { blend: r * 0.04 });
    else s.ball(bone, toe, [r * 0.24, r * 0.22, r * 0.24], fur, { blend: r * 0.1 });
  }
}

function ears(s: Sculptor, m: MammalSpec, at: (x: number, y: number, z: number) => Vec3, R: number, outer: Mat, inner: Mat) {
  const k = m.earSize ?? 1;
  for (const [, sign] of SIDES) {
    switch (m.ears) {
      case 'pointy':
        s.rod('head', at(sign * 0.5, 0.62, -0.12), at(sign * 0.68, 0.62 + 0.8 * k, -0.15), R * 0.3 * k, R * 0.04, outer, { squash: [1, 1, 0.38], blend: R * 0.12 });
        s.rod('head', at(sign * 0.51, 0.7, -0.04), at(sign * 0.66, 0.6 + 0.66 * k, -0.08), R * 0.19 * k, R * 0.02, inner, { squash: [1, 1, 0.45], paint: true, blend: R * 0.05 });
        break;
      case 'round':
        s.ball('head', at(sign * 0.62, 0.74, -0.12), [R * 0.28 * k, R * 0.28 * k, R * 0.13 * k], outer, { blend: R * 0.12 });
        s.ball('head', at(sign * 0.62, 0.72, -0.02), [R * 0.17 * k, R * 0.17 * k, R * 0.09 * k], inner, { paint: true, blend: R * 0.04 });
        break;
      case 'floppy':
        s.ball('head', at(sign * 0.84, 0.32, -0.14), [R * 0.16, R * 0.24 * k, R * 0.26 * k], outer, { blend: R * 0.12 });
        s.rod('head', at(sign * 0.92, 0.34, -0.12), at(sign * 1.05, -0.5 * k, -0.06), R * 0.2 * k, R * 0.25 * k, outer, { squash: [0.42, 1, 1], blend: R * 0.08 });
        break;
      case 'horse':
        s.rod('head', at(sign * 0.36, 0.72, -0.22), at(sign * 0.5, 0.72 + 0.7 * k, -0.3), R * 0.2 * k, R * 0.04, outer, { squash: [1, 1, 0.55], blend: R * 0.08 });
        break;
      case 'cow':
        s.rod('head', at(sign * 0.78, 0.36, -0.15), at(sign * (0.78 + 0.62 * k), 0.3, -0.06), R * 0.15 * k, R * 0.12 * k, outer, { squash: [1, 1, 0.42], blend: R * 0.06 });
        s.rod('head', at(sign * 0.85, 0.36, -0.1), at(sign * (0.78 + 0.55 * k), 0.3, -0.02), R * 0.1 * k, R * 0.08 * k, inner, { squash: [1, 1, 0.5], paint: true, blend: R * 0.03 });
        break;
      case 'long':
        s.rod('head', at(sign * 0.28, 0.72, -0.18), at(sign * 0.45, 0.72 + 1.6 * k, -0.34), R * 0.22 * k, R * 0.15 * k, outer, { squash: [1, 1, 0.42], blend: R * 0.08 });
        s.rod('head', at(sign * 0.29, 0.85, -0.12), at(sign * 0.44, 0.72 + 1.45 * k, -0.27), R * 0.13 * k, R * 0.08 * k, inner, { squash: [1, 1, 0.5], paint: true, blend: R * 0.03 });
        break;
      case 'pig':
        s.rod('head', at(sign * 0.46, 0.66, -0.08), at(sign * 0.72, 0.88 * k, 0.35 * k), R * 0.28 * k, R * 0.05, outer, { squash: [1, 0.45, 1], blend: R * 0.08 });
        break;
      case 'elephant':
        s.ball('head', at(sign * 0.98, 0.0, -0.38), [R * 0.12, R * 0.92 * k, R * 0.78 * k], outer, { blend: R * 0.15, rotation: [0, sign * 0.35, 0] });
        s.ball('head', at(sign * 1.02, 0.0, -0.3), [R * 0.08, R * 0.68 * k, R * 0.56 * k], inner, { paint: true, blend: R * 0.06, rotation: [0, sign * 0.35, 0] });
        break;
      case 'small':
        s.ball('head', at(sign * 0.86, 0.3, -0.12), [R * 0.32 * k, R * 0.12 * k, R * 0.16 * k], outer, { blend: R * 0.08, rotation: [0, 0, sign * -0.25] });
        break;
    }
  }
}

function whiskers(s: Sculptor, snout: Vec3, r: number) {
  const white = s.fig.material('#f5f5f5', 0.4);
  for (const [, sign] of SIDES) {
    for (const tilt of [-0.16, 0, 0.14]) {
      const w = new THREE.CylinderGeometry(0.0012, 0.0006, r * 3.2, 4);
      w.rotateZ(Math.PI / 2);
      s.part('head', w, white, add(snout, [sign * r * 1.25, -r * 0.05 + tilt * r * 0.8, r * 0.1]), { rotation: [0, -sign * 0.3, sign * tilt] });
    }
  }
}

/** A great shaggy ring of hair framing the face and covering the neck. */
function lionMane(s: Sculptor, m: MammalSpec, C: Vec3, R: number, hair: Mat) {
  s.ball('head', add(C, [0, -R * 0.05, -R * 0.45]), [R * 1.45, R * 1.45, R * 0.8], hair, { blend: R * 0.25 });
  const n = 14;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    s.ball('head', add(C, [Math.sin(a) * R * 1.4, Math.cos(a) * R * 1.35 - R * 0.05, -R * 0.35]), [R * 0.42, R * 0.42, R * 0.5], hair, { blend: R * 0.2 });
  }
  const N = s.rest('neck');
  s.ball('neck', add(N, [0, m.depth * 0.1, m.depth * 0.1]), [m.width * 0.95, m.depth * 0.95, m.depth * 0.75], hair, { blend: R * 0.3 });
}

/** A crest of hair along the top of the neck, and a forelock between the ears. */
function horseMane(s: Sculptor, m: MammalSpec, N: Vec3, Hd: Vec3, C: Vec3, R: number, hair: Mat) {
  const lift = m.neck.r * 0.9;
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    const p = add(lerp(add(N, [0, m.neck.r * 0.2, -m.neck.r * 0.3]), Hd, t), [0, lift * Math.max(0.4, 1 - t * 0.3), -lift * 0.35]);
    s.ball('neck', p, [m.neck.r * 0.22, m.neck.r * 0.55, m.neck.r * 0.42], hair, { blend: m.neck.r * 0.2 });
  }
  s.ball('head', add(C, [0, R * 0.78, R * 0.25]), [R * 0.22, R * 0.3, R * 0.32], hair, { blend: R * 0.1 });
}

/** An elephant's trunk hanging from the face, curling forward at the tip, with tusks either side. */
function trunk(s: Sculptor, from: Vec3, R: number, skin: Mat, tusk?: Mat) {
  const pts: Vec3[] = [from, add(from, [0, -R * 0.15, R * 0.75]), add(from, [0, -R * 0.85, R * 1.05]), add(from, [0, -R * 1.55, R * 1.0]), add(from, [0, -R * 2.0, R * 1.2])];
  const radii = [R * 0.45, R * 0.36, R * 0.27, R * 0.2, R * 0.17];
  for (let i = 0; i < pts.length - 1; i++) s.rod('head', pts[i], pts[i + 1], radii[i], radii[i + 1], skin, { blend: R * 0.12 });
  if (!tusk) return;
  for (const [, sign] of SIDES) cone(s, 'head', add(from, [sign * R * 0.4, -R * 0.35, R * 0.35]), [sign * 0.12, -0.35, 1], R * 0.08, R * 0.8, tusk);
}

function antlers(s: Sculptor, at: (x: number, y: number, z: number) => Vec3, R: number, horn: Mat) {
  for (const [, sign] of SIDES) {
    const base = at(sign * 0.35, 0.75, -0.15);
    const mid = add(base, [sign * R * 0.35, R * 0.75, -R * 0.2]);
    const top = add(mid, [sign * R * 0.1, R * 0.7, -R * 0.15]);
    s.rod('head', base, mid, R * 0.07, R * 0.06, horn, { blend: R * 0.04 });
    s.rod('head', mid, top, R * 0.06, R * 0.03, horn, { blend: R * 0.03 });
    s.rod('head', lerp(base, mid, 0.55), add(lerp(base, mid, 0.55), [sign * R * 0.05, R * 0.45, R * 0.25]), R * 0.05, R * 0.025, horn, { blend: R * 0.03 });
    s.rod('head', mid, add(mid, [sign * R * 0.45, R * 0.35, R * 0.05]), R * 0.05, R * 0.025, horn, { blend: R * 0.03 });
  }
}

/** A fleece of soft, uneven lumps over the body (a sheep's main colour). */
function wool(s: Sculptor, m: MammalSpec) {
  const fleece = s.fig.primary;
  const H = s.rest('hips');
  const Ch = s.rest('chest');
  let seed = 11;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < 70; i++) {
    const t = rnd();
    const p = lerp(add(H, [0, 0, -m.depth * 0.55]), add(Ch, [0, 0, m.depth * 0.45]), t);
    // Round the barrel, from low on one side over the back to low on the other.
    const a = (rnd() * 1.35 - 0.175) * Math.PI;
    const bone = t < 0.3 ? 'hips' : t < 0.75 ? 'spine' : 'chest';
    const size = m.depth * (0.22 + rnd() * 0.14);
    s.ball(bone, add(p, [Math.cos(a) * m.width * 0.95, Math.sin(a) * m.depth * 0.95, 0]), [size, size, size], fleece, { blend: m.depth * 0.14 });
  }
  const C = skull(m);
  for (let i = 0; i < 5; i++) {
    const a = (i / 4 - 0.5) * 1.6;
    s.ball('head', add(C, [Math.sin(a) * m.head.r * 0.55, m.head.r * (0.75 + Math.cos(a) * 0.1), -m.head.r * 0.2]), [m.head.r * 0.32, m.head.r * 0.3, m.head.r * 0.32], fleece, { blend: m.head.r * 0.12 });
  }
}

/** Bands across the back and down the sides (a tiger's or a zebra's). */
function stripes(s: Sculptor, m: MammalSpec, dark: Mat) {
  const H = s.rest('hips');
  const Ch = s.rest('chest');
  const n = 9;
  for (let i = 0; i < n; i++) {
    const p = lerp(add(H, [0, 0, -m.depth * 0.6]), add(Ch, [0, 0, m.depth * 0.2]), i / (n - 1));
    for (const [, sign] of SIDES) {
      s.paint(add(p, [sign * m.width * 0.55, m.depth * 0.35, 0]), [m.width * 0.6, m.depth * 0.65, m.length * 0.025], dark, 0.012, [0, 0, sign * 0.35]);
    }
  }
  for (const [side] of SIDES) {
    for (const bone of [`${side}UpperLeg`, `${side}UpperArm`]) {
      const top = s.rest(bone);
      for (let k = 1; k <= 3; k++) s.paint(add(top, [0, -k * m.leg * 0.9, 0]), [m.leg * 1.3, m.leg * 0.12, m.leg * 1.6], dark, 0.01);
    }
  }
}

/** Patches scattered over the body and legs (a cow's, a giraffe's or a spotted dog's). */
function spots(s: Sculptor, m: MammalSpec, dark: Mat) {
  const H = s.rest('hips');
  const Ch = s.rest('chest');
  let seed = 7;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  const count = m.ossicones ? 26 : 9;
  const size = m.ossicones ? 0.16 : 0.42;
  for (let i = 0; i < count; i++) {
    const p = lerp(add(H, [0, 0, -m.depth * 0.5]), add(Ch, [0, 0, m.depth * 0.3]), rnd());
    const a = rnd() * Math.PI * 2;
    const at = add(p, [Math.cos(a) * m.width, Math.sin(a) * m.depth * 0.9, 0]);
    const k = size * (0.7 + rnd() * 0.6);
    s.paint(at, [m.width * k, m.depth * k, m.length * k * 0.4], dark, 0.008);
  }
  if (m.ossicones) {
    const N = s.rest('neck');
    const Hd = s.rest('head');
    for (let i = 0; i < 8; i++) {
      const p = lerp(N, Hd, (i + 0.5) / 8);
      for (const [, sign] of SIDES) s.paint(add(p, [sign * m.neck.r * 0.7, (rnd() - 0.5) * m.neck.r, (rnd() - 0.5) * m.neck.r * 0.6]), [m.neck.r * 0.35, m.neck.r * 0.35, m.neck.r * 0.35], dark, 0.008);
    }
  }
}

// ─── The animals ───────────────────────────────────────────────────────────────────────────

export const MAMMALS = {
  dog: {
    build: 'hound',
    hip: 0.42, length: 0.42, width: 0.13, depth: 0.15, rise: 0.02, leg: 0.045, foot: 'paw',
    neck: { length: 0.16, angle: 50, r: 0.075 }, head: { r: 0.1, snout: 0.75, snoutR: 0.42 },
    ears: 'floppy', tail: 'wag', tailLength: 0.28,
    coat: { belly: '#f1dcc0', muzzle: '#f1dcc0', ears: '#6b4a2c', iris: '#6b4423', tailTip: '#f1dcc0' },
  },
  cat: {
    build: 'cat',
    hip: 0.27, length: 0.3, width: 0.085, depth: 0.095, leg: 0.03, foot: 'paw',
    neck: { length: 0.1, angle: 48, r: 0.05 }, head: { r: 0.075, snout: 0.25, snoutR: 0.42 },
    ears: 'pointy', earSize: 0.9, tail: 'thin', tailLength: 0.34, whiskers: true,
    coat: { belly: '#fbe3c8', muzzle: '#fbe3c8', iris: '#7bc043', nose: '#e48a9a', stripes: '#b86a2a' },
  },
  bear: {
    build: 'bear',
    hip: 0.62, length: 0.62, width: 0.28, depth: 0.3, rise: 0.06, leg: 0.1, foot: 'pad',
    neck: { length: 0.18, angle: 25, r: 0.17 }, head: { r: 0.17, snout: 0.45, snoutR: 0.42 },
    ears: 'round', tail: 'stub', coat: { muzzle: '#d9b48f', iris: '#2b1b12', hoof: '#2b2420' },
  },
  fox: {
    build: 'hound',
    hip: 0.33, length: 0.38, width: 0.095, depth: 0.11, leg: 0.032, foot: 'paw',
    neck: { length: 0.12, angle: 45, r: 0.055 }, head: { r: 0.08, snout: 0.95, snoutR: 0.36 },
    ears: 'pointy', earSize: 1.25, tail: 'bushy', tailLength: 0.42,
    coat: { belly: '#f6efe6', muzzle: '#f6efe6', points: '#2f2622', ears: '#2f2622', tailTip: '#f6efe6', iris: '#c9871f' },
  },
  wolf: {
    build: 'hound',
    hip: 0.55, length: 0.58, width: 0.15, depth: 0.18, rise: 0.04, leg: 0.05, foot: 'paw',
    neck: { length: 0.18, angle: 40, r: 0.09 }, head: { r: 0.115, snout: 0.85, snoutR: 0.4 },
    ears: 'pointy', earSize: 0.95, tail: 'bushy', tailLength: 0.42,
    coat: { belly: '#d8d4cc', muzzle: '#d8d4cc', iris: '#d8a632' },
  },
  lion: {
    build: 'bigCat',
    hip: 0.68, length: 0.75, width: 0.2, depth: 0.22, rise: 0.04, leg: 0.075, foot: 'paw',
    neck: { length: 0.2, angle: 30, r: 0.13 }, head: { r: 0.15, snout: 0.5, snoutR: 0.45 },
    ears: 'round', earSize: 0.8, tail: 'tuft', tailLength: 0.7, mane: 'lion', whiskers: true,
    coat: { belly: '#efd6a4', muzzle: '#f1dcb2', mane: '#8a4f1f', iris: '#c38a2a' },
  },
  tiger: {
    build: 'bigCat',
    hip: 0.68, length: 0.8, width: 0.19, depth: 0.21, rise: 0.02, leg: 0.075, foot: 'paw',
    neck: { length: 0.18, angle: 30, r: 0.12 }, head: { r: 0.15, snout: 0.5, snoutR: 0.45 },
    ears: 'round', earSize: 0.75, tail: 'thin', tailLength: 0.8, whiskers: true,
    coat: { belly: '#f6efe2', muzzle: '#f6efe2', stripes: '#26201c', iris: '#d2a43a' },
  },
  horse: {
    build: 'horse',
    hip: 1.0, length: 0.95, width: 0.24, depth: 0.3, rise: 0.06, leg: 0.065, foot: 'hoof',
    neck: { length: 0.55, angle: 55, r: 0.13 }, head: { r: 0.15, snout: 1.25, snoutR: 0.7 },
    ears: 'horse', tail: 'horse', tailLength: 0.7, mane: 'horse', skin: true,
    coat: { muzzle: '#4a3324', mane: '#2e2019', hoof: '#2b2420', iris: '#2b1b12' },
  },
  zebra: {
    build: 'horse',
    hip: 0.95, length: 0.9, width: 0.23, depth: 0.28, rise: 0.05, leg: 0.06, foot: 'hoof',
    neck: { length: 0.5, angle: 52, r: 0.12 }, head: { r: 0.14, snout: 1.2, snoutR: 0.7 },
    ears: 'horse', earSize: 1.2, tail: 'tuft', tailLength: 0.55, mane: 'horse', skin: true,
    coat: { muzzle: '#2a2624', mane: '#1f1b19', stripes: '#1f1b19', hoof: '#2b2420', iris: '#2b1b12' },
  },
  cow: {
    build: 'cow',
    hip: 0.95, length: 1.0, width: 0.3, depth: 0.34, rise: 0.02, leg: 0.075, foot: 'hoof',
    neck: { length: 0.3, angle: 22, r: 0.18 }, head: { r: 0.2, snout: 0.75, snoutR: 0.72 },
    ears: 'cow', tail: 'tuft', tailLength: 0.75, horns: 'cow', skin: true,
    coat: { muzzle: '#e9a9a9', spots: '#2a2422', nose: '#c97f86', hoof: '#3a2e28', ears: '#2a2422', mane: '#2a2422', iris: '#2b1b12' },
  },
  pig: {
    build: 'pig',
    hip: 0.4, length: 0.5, width: 0.2, depth: 0.2, leg: 0.05, foot: 'hoof',
    neck: { length: 0.08, angle: 15, r: 0.15 }, head: { r: 0.14, snout: 0.45, snoutR: 0.45 },
    ears: 'pig', tail: 'curly', tailLength: 0.14, skin: true,
    coat: { hoof: '#8a5a55', nose: '#a8545e', iris: '#3a2a22' },
  },
  sheep: {
    build: 'sheep',
    hip: 0.5, length: 0.5, width: 0.2, depth: 0.22, leg: 0.035, foot: 'hoof', wool: true,
    neck: { length: 0.14, angle: 35, r: 0.08 }, head: { r: 0.1, snout: 0.75, snoutR: 0.5 },
    ears: 'small', tail: 'stub', coat: { skin: '#3b302b', hoof: '#2b2420', iris: '#c9a23a', tailTip: '#f4f0e6' },
  },
  goat: {
    build: 'goat',
    hip: 0.55, length: 0.55, width: 0.15, depth: 0.19, rise: 0.03, leg: 0.035, foot: 'hoof',
    neck: { length: 0.22, angle: 50, r: 0.07 }, head: { r: 0.1, snout: 0.95, snoutR: 0.5 },
    ears: 'small', earSize: 1.2, tail: 'stub', horns: 'goat',
    coat: { belly: '#efe9df', muzzle: '#efe9df', hoof: '#2b2420', iris: '#c9a23a' },
  },
  deer: {
    build: 'deer',
    hip: 0.8, length: 0.7, width: 0.16, depth: 0.22, rise: 0.05, leg: 0.04, foot: 'hoof', antlers: true,
    neck: { length: 0.4, angle: 58, r: 0.08 }, head: { r: 0.11, snout: 1.1, snoutR: 0.5 },
    ears: 'horse', earSize: 1.15, tail: 'stub',
    coat: { belly: '#f2e6d6', muzzle: '#3a2a22', hoof: '#2b2420', tailTip: '#f6f0e8', iris: '#2b1b12' },
  },
  rabbit: {
    build: 'rabbit',
    hip: 0.2, length: 0.2, width: 0.09, depth: 0.1, rise: -0.02, leg: 0.028, foot: 'paw',
    neck: { length: 0.06, angle: 55, r: 0.055 }, head: { r: 0.07, snout: 0.25, snoutR: 0.5 },
    ears: 'long', tail: 'stub', coat: { belly: '#ffffff', muzzle: '#ffffff', nose: '#e48a9a', tailTip: '#ffffff', iris: '#3a2a22' },
  },
  elephant: {
    build: 'elephant',
    hip: 1.25, length: 1.15, width: 0.48, depth: 0.55, rise: 0.08, leg: 0.17, foot: 'pad', skin: true,
    neck: { length: 0.22, angle: 20, r: 0.35 }, head: { r: 0.34, snout: 0.05, snoutR: 0.5 },
    ears: 'elephant', tail: 'tuft', tailLength: 0.6, trunk: true, tusks: true,
    coat: { hoof: '#e8e2d4', iris: '#2b1b12', mane: '#3a3532' },
  },
  giraffe: {
    build: 'giraffe',
    hip: 1.35, length: 0.85, width: 0.22, depth: 0.28, rise: 0.3, leg: 0.06, foot: 'hoof', ossicones: true,
    neck: { length: 1.2, angle: 68, r: 0.1 }, head: { r: 0.13, snout: 1.0, snoutR: 0.6 },
    ears: 'horse', earSize: 0.9, tail: 'tuft', tailLength: 0.7,
    coat: { spots: '#8a4f22', muzzle: '#e8d3b0', hoof: '#2b2420', mane: '#5a3417', iris: '#2b1b12' },
  },
  reindeer: {
    build: 'deer',
    hip: 0.82, length: 0.76, width: 0.2, depth: 0.25, rise: 0.06, leg: 0.05, foot: 'hoof', antlers: true,
    neck: { length: 0.36, angle: 48, r: 0.12 }, head: { r: 0.12, snout: 1.0, snoutR: 0.56 },
    ears: 'horse', earSize: 1.0, tail: 'stub',
    coat: { belly: '#efe6d6', muzzle: '#3a2a22', hoof: '#2b2420', tailTip: '#f6f0e8', iris: '#2b1b12', points: '#4a3424' },
  },
  hippo: {
    build: 'hippo',
    hip: 0.46, length: 0.82, width: 0.36, depth: 0.36, leg: 0.11, foot: 'pad', skin: true,
    neck: { length: 0.12, angle: 15, r: 0.26 }, head: { r: 0.25, snout: 0.85, snoutR: 0.9 },
    ears: 'small', earSize: 0.7, tail: 'thin', tailLength: 0.2,
    coat: { muzzle: '#c9a0a8', belly: '#b7a0a8', nose: '#4a3a3e', iris: '#2b1b12', hoof: '#5a4a4e' },
  },
  lemur: {
    build: 'cat',
    hip: 0.28, length: 0.34, width: 0.09, depth: 0.1, leg: 0.032, foot: 'paw',
    neck: { length: 0.1, angle: 42, r: 0.055 }, head: { r: 0.08, snout: 0.7, snoutR: 0.36 },
    ears: 'pointy', earSize: 0.85, tail: 'thin', tailLength: 0.62, ringTail: '#1f1d1c',
    coat: { belly: '#f2efe8', muzzle: '#2a2624', iris: '#f0a020', tailTip: '#1f1d1c' },
  },
} satisfies Record<string, MammalSpec>;
