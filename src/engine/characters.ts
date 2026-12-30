import * as THREE from 'three';
import { ADULT, Figure, SIDES, addEyes, addMouth, headPoint, hipsHeight, shade, type ExtraBone, type Proportions, type ProceduralBody } from './figure';
import { MAMMALS, mammal, mammalFace, mammalMouth, type MammalSpec } from './animals';
import { DINO_FACES, brachiosaurus, pteranodon, stegosaurus, triceratops, tyrannosaurus, velociraptor } from './dinosaurs';
import { Mannequin } from './mannequin';
import type { BeardStyle, CharacterEntity, HatStyle, MustacheStyle, Outfit, Vec3 } from './types';

/** A built-in character anyone can add without importing a model. */
export interface CharacterLook {
  id: string;
  name: string;
  group: 'People' | 'Animals' | 'Dinosaurs' | 'Fantasy' | 'Basic';
  /** What it looks like, in a few words (also tells the AI story writer what it can cast). */
  description: string;
  /** Main colour (clothes or fur); it can be changed per character. */
  color: string;
  /** Default text-to-speech voice. */
  voice: string;
  /** Words in a script name that suggest this look, e.g. "Duck" or "Grandpa Joe". */
  keywords: string[];
  /** Height of the face above the ground at rest, in metres (for framing close-ups). */
  faceHeight: number;
  /** How far in front of its feet the face is, for long-necked or long-snouted creatures (metres). */
  faceForward?: number;
  /** Extra room it needs around it beyond a person's, in metres (big bodies, long tails). */
  bulk?: number;
  /** Builds the body; `outfit` changes a person's clothes and hair. */
  build(color: string, outfit?: Outfit): ProceduralBody;
  /** Voice pitch that suits it (a duck squeaks); 1 if absent. */
  pitch?: number;
  /** Walks on four legs: it plays the animal versions of motions (a wave is a wagging tail, sitting is on its haunches). */
  body?: 'quadruped';
  /** The call it makes when animals do not talk (a sound effect id). */
  sound?: string;
  /** Where it carries things in its mouth, from the head bone (four-legged animals carry that way). */
  mouth?: Vec3;
  /** An animal that always talks, whatever the script says about animals (a toy). */
  talks?: boolean;
}

/** An animal (or dinosaur) that only makes its call unless the script lets animals talk. */
export const isAnimal = (look: CharacterLook) => (look.group === 'Animals' || look.group === 'Dinosaurs') && !look.talks;

/** The face's height: up the skeleton to the head bone, plus the head's own centre. */
const faceAt = (p: Proportions, headCentre: number) => hipsHeight(p) + p.spine + p.chest + p.upperChest + p.neck + headCentre;

/** The built-in look a character shows (a VRM shows the Mannequin until it loads). */
export function lookIdOf(c: CharacterEntity): string {
  return c.source.type === 'look' ? c.source.look : MANNEQUIN_LOOK;
}

const CHILD: Proportions = {
  hip: 0.08,
  upperLeg: 0.28,
  lowerLeg: 0.27,
  ankle: 0.05,
  spine: 0.07,
  chest: 0.11,
  upperChest: 0.15,
  neck: 0.06,
  shoulder: 0.15,
  shoulderY: 0.12,
  upperArm: 0.19,
  lowerArm: 0.17,
};

// ─── People ────────────────────────────────────────────────────────────────────────────────

type HairStyle = NonNullable<Outfit['hairStyle']>;

interface HumanLook {
  child?: boolean;
  /** A woman's or girl's build: narrower waist and shoulders, a softer jaw. */
  female?: boolean;
  skin: string;
  hair: string;
  hairStyle: HairStyle;
  cap?: string;
  hatStyle?: HatStyle;
  pants: string;
  /** The main colour becomes a dress or skirt. */
  skirt?: boolean;
  shorts?: boolean;
  longSleeves?: boolean;
  /** A shirt collar at the neck. */
  collar?: boolean;
  shoes: string;
  beard?: string;
  beardStyle?: BeardStyle;
  mustache?: string;
  mustacheStyle?: MustacheStyle;
  glasses?: boolean;
  boots?: boolean;
  jacket?: string;
  tie?: string;
  tieStyle?: 'tie' | 'bowtie';
  scarf?: string;
  cape?: string;
  gloves?: string;
  belt?: string;
  necklace?: string;
  earrings?: string;
  backpack?: string;
  iris?: string;
  /** Body width; 1 is average. */
  build?: number;
}

/** A person's look with a script's costume over it: other trousers, hair, a cap, glasses. */
function dress(look: HumanLook, outfit: Outfit = {}): HumanLook {
  return {
    ...look,
    ...(outfit.bottom && { pants: outfit.bottom }),
    ...(outfit.hair && { hair: outfit.hair }),
    ...(outfit.hairStyle && { hairStyle: outfit.hairStyle }),
    ...(outfit.skirt !== undefined && { skirt: outfit.skirt, ...(outfit.skirt && { shorts: false }) }),
    ...(outfit.shorts !== undefined && { shorts: outfit.shorts, ...(outfit.shorts && { skirt: false }) }),
    ...(outfit.hat && { cap: outfit.hat }),
    ...(outfit.glasses !== undefined && { glasses: outfit.glasses }),
    ...(outfit.beard && { beard: outfit.beard }),
    ...(outfit.shoes && { shoes: outfit.shoes }),
    ...(outfit.hatStyle && { hatStyle: outfit.hatStyle }),
    ...(outfit.beardStyle && { beardStyle: outfit.beardStyle }),
    ...(outfit.mustache && { mustache: outfit.mustache }),
    ...(outfit.mustacheStyle && { mustacheStyle: outfit.mustacheStyle }),
    ...(outfit.boots !== undefined && { boots: outfit.boots }),
    ...(outfit.sleeves && { longSleeves: outfit.sleeves === 'long' }),
    ...(outfit.collar !== undefined && { collar: outfit.collar }),
    ...(outfit.jacket && { jacket: outfit.jacket }),
    ...(outfit.tie && { tie: outfit.tie }),
    ...(outfit.tieStyle && { tieStyle: outfit.tieStyle }),
    ...(outfit.scarf && { scarf: outfit.scarf }),
    ...(outfit.cape && { cape: outfit.cape }),
    ...(outfit.gloves && { gloves: outfit.gloves }),
    ...(outfit.belt && { belt: outfit.belt }),
    ...(outfit.necklace && { necklace: outfit.necklace }),
    ...(outfit.earrings && { earrings: outfit.earrings }),
    ...(outfit.backpack && { backpack: outfit.backpack }),
  };
}

/** Lips: the skin darkened and warmed towards rose, so the mouth reads on every skin tone. */
function lipColour(skin: string): string {
  const c = new THREE.Color(skin).multiplyScalar(0.72).lerp(new THREE.Color('#9c4048'), 0.32);
  return `#${c.getHexString()}`;
}

type HeadAt = (x: number, y: number, z: number) => Vec3;
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** Hair that swings: a chain of points from the head down (head space), with its thickness at each, in head radii. */
interface HairChain {
  name: string;
  points: Vec3[];
  radii: number[];
  squash?: Vec3;
  /** The bone it hangs from (the head for hair); points are in that bone's space. */
  parent?: string;
  /** What it is made of: hair unless it is a scarf's end or a cape. */
  cloth?: 'scarf' | 'cape';
}

/**
 * Cloth that swings: the ends of a scarf hanging down the chest, and a cape in three strips from the
 * shoulders down the back (linked side by side, so it moves as one sheet). Points are in chest space.
 */
function clothChains(look: HumanLook, upperChest: number, g: number, k: number): HairChain[] {
  const chains: HairChain[] = [];
  if (look.scarf) {
    for (const [i, x] of [0.05, 0.085].entries()) {
      const top: Vec3 = [x * k, upperChest - 0.02 * k, 0.118 * g];
      chains.push({
        name: `scarf${i}`,
        parent: 'chest',
        cloth: 'scarf',
        points: [0, 1, 2, 3].map((j) => [top[0] + j * 0.004, top[1] - j * (i ? 0.07 : 0.085) * k, top[2] + j * 0.008] as Vec3),
        radii: [0.034, 0.034, 0.034, 0.03].map((r) => r * k),
        squash: [1, 1, 0.32],
      });
    }
  }
  if (look.cape) {
    for (const [i, x] of [-1, 0, 1].entries()) {
      chains.push({
        name: `cape${i}`,
        parent: 'chest',
        cloth: 'cape',
        points: [0, 1, 2, 3].map((j) => [x * 0.12 * g * (1 + 0.28 * (j / 3)), upperChest - 0.02 * k - j * 0.26 * k, -0.112 * g - j * 0.022] as Vec3),
        radii: [0.085, 0.09, 0.098, 0.104].map((r) => r * g),
        squash: [1, 1, 0.16],
      });
    }
  }
  return chains;
}

function hairChains(style: HairStyle, at: HeadAt): HairChain[] {
  switch (style) {
    case 'long':
      return [{ name: 'hairBack', points: [at(0, 0.05, -0.9), at(0, -0.6, -1.02), at(0, -1.3, -0.96), at(0, -2.0, -0.95), at(0, -2.65, -0.92)], radii: [0.86, 0.88, 0.84, 0.78, 0.62], squash: [1.05, 1, 0.36] }];
    case 'ponytail':
      return [{ name: 'pony', points: [at(0, 0.36, -1.02), at(0, 0.12, -1.4), at(0, -0.42, -1.5), at(0, -1.05, -1.4)], radii: [0.2, 0.26, 0.22, 0.11] }];
    case 'braid':
      return [{ name: 'braid', points: [at(0, 0.1, -1.0), at(0, -0.45, -1.1), at(0, -1.05, -1.04), at(0, -1.7, -1.0), at(0, -2.25, -0.98)], radii: [0.24, 0.26, 0.23, 0.2, 0.12] }];
    case 'pigtails':
      return SIDES.map(([side, s]) => ({ name: `${side}Tail`, points: [at(s * 1.1, 0.08, -0.28), at(s * 1.17, -0.38, -0.3), at(s * 1.2, -0.95, -0.32)], radii: [0.2, 0.17, 0.11] }));
    default:
      return [];
  }
}

/** A skirt or dress: panels round the hips, each a chain of two bones, so it swings and the legs push it. */
const SKIRT_PANELS = 6;

function skirtShape(g: number, k: number) {
  const top = 0.1 * k;
  const hem = -0.4 * k;
  const end = hem - 0.06;
  const r1 = 0.13 * g;
  const r2 = 0.25 * g;
  const depth = 0.82;
  const mid = (top + hem) / 2;
  const radius = (y: number) => r1 + ((top - y) / (top - end)) * (r2 - r1);
  const on = (angle: number, y: number): Vec3 => [Math.sin(angle) * radius(y), y, Math.cos(angle) * radius(y) * depth];
  const panels = Array.from({ length: SKIRT_PANELS }, (_, i) => {
    const from = (i / SKIRT_PANELS) * Math.PI * 2;
    const to = ((i + 1) / SKIRT_PANELS) * Math.PI * 2;
    const angle = (from + to) / 2;
    return { from, to, angle, top: on(angle, top), mid: on(angle, mid), hem: on(angle, hem) };
  });
  return { top, hem, end, r1, r2, depth, mid, panels };
}

const euler = new THREE.Euler();
/** How far a thigh swings forward (radians; back is negative). */
const swingOf = (thigh: THREE.Object3D) => -euler.setFromQuaternion(thigh.quaternion).x;

/**
 * Lifts a skirt panel with the thighs under it: the front over a thigh that steps or sits forward,
 * the back behind one that swings back. The panel then drapes from there.
 */
function skirtLead(fig: Figure, angle: number) {
  const left = fig.bones.get('leftUpperLeg')!;
  const right = fig.bones.get('rightUpperLeg')!;
  const toLeft = Math.min(1, Math.max(0, 0.5 + 0.6 * Math.sin(angle)));
  const front = Math.cos(angle);
  return (root: THREE.Object3D) => {
    const swing = toLeft * swingOf(left) + (1 - toLeft) * swingOf(right);
    const share = swing > 0 ? Math.max(0, front) : Math.max(0, -front);
    root.rotation.x = -0.8 * share * swing;
  };
}

function human(base: HumanLook, color: string, outfit?: Outfit): Figure {
  const look = dress(base, outfit);
  const child = !!look.child;
  const body = child ? CHILD : ADULT;
  const k = child ? 0.8 : 1;
  const g = (look.build ?? 1) * k;
  const f = look.female ? 1 : 0;
  const R = child ? 0.13 : 0.115;
  const c: Vec3 = [0, R * 0.9, 0];
  const at: HeadAt = (x, y, z) => [c[0] + x * R, c[1] + y * R, c[2] + z * R];

  // Extra bones for hair that swings and for a skirt's panels.
  const chains = [...hairChains(look.hairStyle, at), ...clothChains(look, body.upperChest, g, k)];
  const skirt = look.skirt ? skirtShape(g, k) : null;
  const extras: ExtraBone[] = [];
  for (const chain of chains) {
    chain.points.slice(0, -1).forEach((point, i) => {
      extras.push({ name: `${chain.name}${i}`, parent: i ? `${chain.name}${i - 1}` : (chain.parent ?? 'head'), offset: i ? sub(point, chain.points[i - 1]) : point });
    });
  }
  skirt?.panels.forEach((panel, i) => {
    extras.push({ name: `skirt${i}a`, parent: 'hips', offset: panel.top }, { name: `skirt${i}b`, parent: `skirt${i}a`, offset: sub(panel.mid, panel.top) });
  });
  const p: Proportions = { ...body, extras };
  const fig = new Figure(p, color);
  // The face is meshed finer than the body, so it can have a real nose, lips and ears.
  fig.headDetail = child ? 0.0042 : 0.0045;

  const top = fig.surfaceKind(fig.primary, 'cloth');
  top.roughness = 0.82;
  const skin = fig.material(look.skin, 0.55, 'skin');
  const pantsMat = fig.material(look.pants, 0.8, 'cloth');
  const lower = look.skirt ? top : pantsMat;
  const hair = fig.material(look.hair, 0.5, 'hair');
  const shoes = fig.material(look.shoes, 0.42);
  const sole = fig.material(shade(look.shoes, -0.55), 0.7);
  const handSkin = look.gloves ? fig.material(look.gloves, 0.7, 'cloth') : fig.material(look.skin, 0.55);
  const palmMat = look.gloves ? handSkin : skin;
  // An open jacket brings its own long sleeves over the shirt's.
  const jacket = look.jacket ? fig.material(look.jacket, 0.75, 'cloth') : null;
  const longSleeves = look.longSleeves || !!jacket;
  const sleeve = jacket ?? top;

  // The torso is three smooth lofts (pelvis, waist, chest), one per bone, whose cross-sections meet
  // where they overlap, so it bends at the waist without any bulges. Each profile point is a
  // half-width and half-depth, from the bottom up.
  type Profile = [number, number][];
  const size = (profile: Profile, w = g, d = g): Profile => profile.map(([a, b]) => [a * w, b * d]);
  const hipsWide = look.skirt ? 0.86 : 1;
  const pelvis: Profile = f
    ? [[0.128, 0.086], [0.18, 0.112], [0.178, 0.11], [0.15, 0.098], [0.126, 0.092]]
    : [[0.13, 0.088], [0.172, 0.11], [0.168, 0.108], [0.152, 0.1], [0.142, 0.097]];
  fig.loft('hips', [0, -0.11 * k, -0.008], [0, 0.11 * k, 0], size(pelvis, g * hipsWide, g * hipsWide), lower, { blend: 0.03 });
  const waist: Profile = f
    ? [[0.128, 0.092], [0.122, 0.088], [0.13, 0.094], [0.142, 0.103]]
    : [[0.143, 0.098], [0.14, 0.097], [0.148, 0.103], [0.158, 0.11]];
  fig.loft('spine', [0, -0.02 * k, 0.004], [0, p.chest + 0.02 * k, 0.006], size(waist), top, { blend: 0.03 });
  const chest: Profile = f
    ? [[0.142, 0.103], [0.148, 0.108], [0.15, 0.104], [0.138, 0.094], [0.085, 0.068]]
    : [[0.158, 0.11], [0.168, 0.118], [0.172, 0.114], [0.158, 0.1], [0.09, 0.072]];
  fig.loft('chest', [0, -0.01 * k, 0.006], [0, p.upperChest + 0.005 * k, -0.01 * k], size(chest), top, {
    blend: 0.03,
    clip: [{ n: [0, -1, 0], p: [0, p.upperChest, 0] }],
  });
  if (f && !child) for (const [, s] of SIDES) fig.ellipsoid('chest', [s * 0.05 * g, 0.085, 0.07 * g], [0.055 * g, 0.05, 0.042 * g], top, { blend: 0.05 });
  if (jacket) {
    // An open jacket: a looser shell over the torso in three pieces (left front, right front and back),
    // so it opens down the front in a V that widens towards the collar and shows the shirt.
    const grown = (profile: Profile, by: number): Profile => profile.map(([a, b]) => [a + by, b + by]);
    const shell = (bone: string, from: Vec3, to: Vec3, profile: Profile, flare: number, extra: { n: Vec3; p: Vec3 }[] = []) => {
      const pieces: { n: Vec3; p: Vec3 }[] = [
        { n: [1, -flare, 0], p: [0.022 * k, 0, 0] },
        { n: [-1, -flare, 0], p: [-0.022 * k, 0, 0] },
        { n: [0, 0, -1], p: [0, 0, 0] },
      ];
      for (const piece of pieces) fig.loft(bone, from, to, grown(profile, 0.014 * g), jacket, { blend: 0.004, clip: [piece, ...extra] });
    };
    shell('hips', [0, -0.05 * k, -0.008], [0, 0.11 * k, 0], size(pelvis, g * hipsWide, g * hipsWide).slice(1), 0, [{ n: [0, 1, 0], p: [0, -0.04 * k, 0] }]);
    shell('spine', [0, -0.02 * k, 0.004], [0, p.chest + 0.02 * k, 0.006], size(waist), 0);
    shell('chest', [0, -0.01 * k, 0.006], [0, p.upperChest + 0.005 * k, -0.01 * k], size(chest), 0.3, [{ n: [0, -1, 0], p: [0, p.upperChest, 0] }]);
    // Lapels folded back either side of the opening.
    for (const [, s] of SIDES) {
      fig.ellipsoid('chest', [s * 0.07 * k, p.upperChest * 0.68, 0.118 * g], [0.026 * k, 0.075 * k, 0.012], jacket, { rotation: [0.15, 0, s * 0.38], blend: 0.006 });
    }
  }
  // The neck runs up inside the head, which is meshed apart from the body.
  fig.loft('neck', [0, -0.04 * k, -0.006], [0, p.neck + 0.045 * k, 0.004], size([[0.064, 0.06], [0.056, 0.055], [0.052, 0.053]], k, k), skin, { blend: 0.02 });
  fig.part('neck', new THREE.TorusGeometry(0.062 * k, 0.009 * k, 10, 32), top, [0, -0.014 * k, 0.004], { rotation: [Math.PI / 2 + 0.3, 0, 0], scale: [1.1 * g, 0.92, 1] });
  if (look.collar) {
    // A shirt collar: two points folded down either side of the neck.
    for (const [, s] of SIDES) {
      fig.ellipsoid('neck', [s * 0.036 * k, -0.014 * k, 0.046 * k], [0.038 * k, 0.01 * k, 0.03 * k], top, { rotation: [0.6, s * 0.35, s * 0.5], blend: 0.004 });
    }
  }
  if (!look.skirt && !jacket) {
    // A belt with a buckle at the waist of trousers and shorts.
    const belt = fig.material(look.belt ?? '#3a2a20', 0.45);
    fig.ellipsoid('hips', [0, 0.075 * k, 0], [0.18 * g, 0.018 * k, 0.14 * g], belt, { paint: true, blend: 0.004 });
    const front = fig.surface('hips', [0, 0.075 * k, 0], [0, 0, 1]);
    if (front) fig.part('hips', new THREE.BoxGeometry(0.04 * k, 0.03 * k, 0.008), fig.material('#c9b37a', 0.3), [0, front.position[1], front.position[2] + 0.003]);
  }
  if (skirt) {
    // An A-line skirt cut into panels round the hips; each panel swings on its own two bones.
    skirt.panels.forEach((panel, i) => {
      const sector = (o: Vec3) => [
        { n: [Math.cos(panel.from), 0, -Math.sin(panel.from)] as Vec3, p: o },
        { n: [-Math.cos(panel.to), 0, Math.sin(panel.to)] as Vec3, p: o },
      ];
      for (const [bone, origin, keep] of [
        [`skirt${i}a`, panel.top, [{ n: [0, -1, 0] as Vec3, y: skirt.top }, { n: [0, 1, 0] as Vec3, y: skirt.mid }]],
        [`skirt${i}b`, panel.mid, [{ n: [0, -1, 0] as Vec3, y: skirt.mid }, { n: [0, 1, 0] as Vec3, y: skirt.hem }]],
      ] as const) {
        const local = (q: Vec3) => sub(q, origin);
        fig.limb(bone, local([0, skirt.top, 0]), local([0, skirt.end, 0]), skirt.r1, skirt.r2, top, {
          squash: [1, 1, skirt.depth],
          blend: 0.003,
          layer: 'skirt',
          clip: [...sector(local([0, 0, 0])), ...keep.map((c) => ({ n: c.n, p: local([0, c.y, 0]) }))],
        });
      }
      const chain = fig.swing([`skirt${i}a`, `skirt${i}b`], sub(panel.hem, panel.mid), { stiffness: 0.12, damping: 0.12, radius: 0.012, lead: skirtLead(fig, panel.angle) });
      if (i) fig.linkSwings(chain - 1, chain);
      if (i === SKIRT_PANELS - 1) fig.linkSwings(chain, chain - i);
    });
  }

  // Arms and legs are lofts too: round at the shoulder, slimmer at the elbow, a forearm that swells
  // below it and flattens at the wrist; thighs that taper to the knee and calves that taper to the ankle.
  const upperArm: Profile = [[0.048, 0.05], [0.05, 0.049], [0.044, 0.042], [0.04, 0.038], [0.036, 0.035]];
  const foreArm: Profile = [[0.036, 0.034], [0.041, 0.037], [0.037, 0.033], [0.03, 0.025], [0.026, 0.02]];
  const palm: Profile = [[0.026, 0.017], [0.037, 0.018], [0.042, 0.017], [0.04, 0.014]];
  const bareThigh: Profile = [[0.08, 0.084], [0.076, 0.08], [0.066, 0.07], [0.058, 0.061], [0.051, 0.054]];
  const trouserLeg: Profile = [[0.084, 0.088], [0.08, 0.084], [0.072, 0.075], [0.064, 0.066], [0.058, 0.06]];
  const calf: Profile = [[0.049, 0.05], [0.052, 0.058], [0.047, 0.052], [0.036, 0.038], [0.029, 0.031]];
  const trouserShin: Profile = [[0.057, 0.059], [0.056, 0.058], [0.053, 0.055], [0.05, 0.052], [0.049, 0.051]];
  const grow = (profile: Profile, by: number): Profile => profile.map(([a, b]) => [a + by, b + by]);
  for (const [side, s] of SIDES) {
    const upper = `${side}UpperArm`;
    const elbow: Vec3 = [s * p.upperArm, 0, 0];
    const armFrom: Vec3 = [s * -0.045 * k, 0, 0];
    // Under a short sleeve the bare arm starts inside it, so the sleeve keeps its own colour.
    fig.loft(upper, armFrom, elbow, size(jacket ? grow(upperArm, 0.006) : upperArm), longSleeves ? sleeve : skin, {
      across: [0, 0, 1],
      blend: 0.035,
      ...(!longSleeves && { clip: [{ n: [s, 0, 0] as Vec3, p: [s * p.upperArm * 0.3, 0, 0] as Vec3 }] }),
    });
    if (!longSleeves) {
      // A short sleeve, a little looser than the arm, cut off with a hem halfway down.
      fig.loft(upper, armFrom, elbow, size(grow(upperArm, 0.004)), top, {
        across: [0, 0, 1],
        blend: 0.004,
        clip: [{ n: [-s, 0, 0], p: [s * p.upperArm * 0.48, 0, 0] }],
      });
    }
    const fore = longSleeves ? sleeve : skin;
    fig.loft(`${side}LowerArm`, [0, 0, 0], [s * (p.lowerArm - 0.006), 0, 0], size(jacket ? grow(foreArm, 0.004) : foreArm, k, k), fore, { across: [0, 0, 1], blend: 0.02 });
    fig.loft(`${side}Hand`, [s * -0.004 * k, -0.002 * k, 0], [s * 0.084 * k, -0.003 * k, 0], size(look.gloves ? grow(palm, 0.003) : palm, k, k), palmMat, { across: [0, 0, 1], blend: 0.012 });
    fingers(fig, side, s, k, handSkin);
    if (longSleeves) fig.part(`${side}Hand`, new THREE.TorusGeometry((jacket ? 0.035 : 0.031) * k, 0.006 * k, 8, 24), sleeve, [s * 0.002, 0, 0], { rotation: [0, Math.PI / 2, 0] });
    if (look.gloves) fig.part(`${side}Hand`, new THREE.TorusGeometry(0.03 * k, 0.007 * k, 8, 24), handSkin, [s * 0.008, 0, 0], { rotation: [0, Math.PI / 2, 0] });

    const thigh = `${side}UpperLeg`;
    const shin = `${side}LowerLeg`;
    const knee: Vec3 = [0, -p.upperLeg, 0];
    if (look.skirt) {
      // Under a skirt the hidden top of the thigh takes the skirt's colour, so none of it shows through.
      fig.loft(thigh, [0, -0.03 * k, 0], knee, size(bareThigh, g * 0.86, g * 0.9), skin, { blend: 0.03 });
      fig.loft(thigh, [0, -0.03 * k, 0], knee, size(grow(bareThigh, 0.002), g * 0.86, g * 0.9), top, { blend: 0.004, clip: [{ n: [0, 1, 0], p: [0, -p.upperLeg * 0.42, 0] }] });
    } else if (look.shorts) {
      fig.loft(thigh, [0, 0, 0], knee, size(bareThigh), skin, { blend: 0.03 });
      fig.loft(thigh, [0, 0.01, 0], knee, size(grow(trouserLeg, 0.006)), pantsMat, { blend: 0.004, clip: [{ n: [0, 1, 0], p: [0, -p.upperLeg * 0.6, 0] }] });
    } else {
      fig.loft(thigh, [0, 0, 0], knee, size(trouserLeg), pantsMat, { blend: 0.03 });
    }
    const ankle: Vec3 = [0, -p.lowerLeg + 0.015 * k, 0];
    if (look.shorts || look.skirt) fig.loft(shin, [0, 0, -0.004], ankle, size(calf, k, k), skin, { blend: 0.025 });
    else fig.loft(shin, [0, 0, 0], ankle, size(trouserShin, k, k), pantsMat, { blend: 0.025 });
    if (look.boots) {
      // Boots come up the shin, a little wider than the leg, with a turned-down top.
      const leg = look.shorts || look.skirt ? calf : trouserShin;
      fig.loft(shin, [0, 0, 0], ankle, size(grow(leg, 0.008), k, k), shoes, { blend: 0.004, clip: [{ n: [0, -1, 0], p: [0, -p.lowerLeg * 0.42, 0] }] });
      fig.part(shin, new THREE.TorusGeometry(0.06 * k, 0.008 * k, 8, 24), shoes, [0, -p.lowerLeg * 0.42, 0.002], { rotation: [Math.PI / 2, 0, 0] });
    }
    const toe = 0.15 * k;
    fig.limb(`${side}Foot`, [0, -p.ankle * 0.4, -0.035 * k], [0, -p.ankle * 0.5, toe], 0.046 * k, 0.043 * k, shoes, { squash: [1, 0.72, 1], blend: 0.015 });
    // A darker rubber sole round the bottom of the shoe.
    fig.limb(`${side}Foot`, [0, -p.ankle * 0.4 - 0.026 * k, -0.035 * k], [0, -p.ankle * 0.5 - 0.026 * k, toe], 0.05 * k, 0.047 * k, sole, { squash: [1, 0.72, 1], blend: 0.004, paint: true });
    if (skirt) {
      fig.collider(thigh, [0, -0.04 * k, 0], shin, [0, 0, 0], 0.066 * g);
      fig.collider(shin, [0, 0, 0], `${side}Foot`, [0, 0, 0], 0.05 * k);
    }
  }

  humanHead(fig, look, at, R, skin);
  addHair(fig, look.hairStyle, hair, at, R);
  const capeChains: number[] = [];
  for (const chain of chains) {
    const bones = chain.points.slice(0, -1).map((_, i) => `${chain.name}${i}`);
    const scale = chain.cloth ? 1 : R;
    const mat = chain.cloth === 'scarf' ? fig.material(look.scarf!, 0.9, 'cloth') : chain.cloth === 'cape' ? fig.material(look.cape!, 0.75, 'cloth') : hair;
    bones.forEach((bone, i) => {
      fig.limb(bone, [0, 0, 0], sub(chain.points[i + 1], chain.points[i]), chain.radii[i] * scale, chain.radii[i + 1] * scale, mat, {
        squash: chain.squash,
        blend: chain.cloth ? 0.01 : 0.02,
        layer: chain.cloth ?? 'hair',
      });
    });
    const n = chain.points.length;
    const stiffness = chain.cloth === 'cape' ? 0.04 : chain.cloth === 'scarf' ? 0.06 : chain.name === 'hairBack' ? 0.05 : 0.035;
    const index = fig.swing(bones, sub(chain.points[n - 1], chain.points[n - 2]), { stiffness, damping: 0.1, radius: chain.cloth === 'cape' ? 0.02 : 0.012 });
    if (chain.cloth === 'cape') capeChains.push(index);
  }
  for (let i = 1; i < capeChains.length; i++) fig.linkSwings(capeChains[i - 1], capeChains[i]);
  if (look.cape && !skirt) {
    // A cape slides over the backs of the legs as they stride.
    for (const [side] of SIDES) fig.collider(`${side}UpperLeg`, [0, -0.04 * k, 0], `${side}LowerLeg`, [0, 0, 0], 0.07 * g);
  }
  if (chains.length) {
    // What swinging hair slides over: the back of the head, the neck, shoulders and back.
    fig.collider('head', at(0, 0.2, -0.12), 'head', at(0, -0.25, -0.1), 0.88 * R);
    fig.collider('neck', [0, 0, 0], 'head', [0, 0, 0], 0.056 * k);
    fig.collider('spine', [0, 0, -0.01], 'neck', [0, 0, -0.01], 0.1 * g);
    fig.collider('leftUpperArm', [0, 0, 0], 'rightUpperArm', [0, 0, 0], 0.06 * g);
  }
  if (look.cap) addHat(fig, look.hatStyle ?? 'cap', look.cap, at, R);
  if (look.beard) addBeard(fig, look.beardStyle ?? 'full', fig.material(look.beard, 0.9), at, R, look.skin);
  if (look.mustache) addMustache(fig, look.mustacheStyle ?? 'classic', fig.material(look.mustache, 0.85), at, R);
  if (look.glasses) addGlasses(fig);
  if (look.earrings) for (const [, s] of SIDES) fig.part('head', new THREE.SphereGeometry(0.075 * R, 12, 10), metal(fig, look.earrings), at(s * 0.88, -0.44, -0.05));
  wear(fig, look, p, g, k);
  return fig;
}

/**
 * A head built like a real one: a long cranium, forehead and brow, cheekbones, the jaw down to a
 * chin, lips set forward, a nose with a bridge, tip and nostrils, and ears with a hollow.
 */
function humanHead(fig: Figure, look: HumanLook, at: HeadAt, R: number, skin: THREE.Material) {
  const child = !!look.child;
  const f = look.female ? 1 : 0;
  const jaw = child ? 0.86 : 1 - 0.1 * f;
  const low = child ? 0.86 : 1; // children's faces are short below the eyes
  const nose = child ? 0.72 : 1 - 0.12 * f;
  const o = { blend: 0.04 };
  fig.ellipsoid('head', at(0, 0.14, -0.14), [0.84 * R, 0.9 * R, 1.0 * R], skin, { blend: 0.03 });
  fig.ellipsoid('head', at(0, 0.3, 0.32), [0.7 * R, 0.56 * R, 0.56 * R], skin, o);
  fig.limb('head', at(-0.38, 0.26, 0.76), at(0.38, 0.26, 0.76), 0.1 * R * (1 - 0.4 * f) * (child ? 0.6 : 1), 0.1 * R * (1 - 0.4 * f) * (child ? 0.6 : 1), skin, { squash: [1, 0.7, 0.8], blend: 0.04 });
  for (const [, s] of SIDES) fig.ellipsoid('head', at(s * 0.5, -0.17 * low, 0.5), [0.26 * R, 0.2 * R, 0.28 * R], skin, o);
  if (child) for (const [, s] of SIDES) fig.ellipsoid('head', at(s * 0.44, -0.32, 0.5), [0.3 * R, 0.28 * R, 0.3 * R], skin, o);
  fig.ellipsoid('head', at(0, -0.33 * low, 0.42), [0.56 * R, 0.42 * R, 0.5 * R], skin, o);
  for (const [, s] of SIDES) fig.limb('head', at(s * 0.68 * jaw, -0.25, -0.18), at(s * 0.3 * jaw, -0.84 * low, 0.45), 0.2 * R, 0.18 * R, skin, { blend: 0.05 });
  fig.ellipsoid('head', at(0, -0.86 * low, 0.55), [0.3 * jaw * R, 0.2 * R, 0.22 * R], skin, o);
  fig.ellipsoid('head', at(0, -0.62 * low, 0.05), [0.58 * jaw * R, 0.36 * R, 0.55 * R], skin, { blend: 0.05 });
  fig.ellipsoid('head', at(0, -0.6 * low, 0.7), [0.34 * R, 0.26 * R, 0.24 * R], skin, { blend: 0.03 });
  // The nose: bridge, a rounded tip, the wings either side and the nostrils under them.
  const n = (x: number, y: number, z: number) => at(x * nose, 0.1 + (y - 0.1) * (0.6 + 0.4 * nose) * low, 0.88 + (z - 0.88) * nose);
  fig.limb('head', n(0, 0.12, 0.86), n(0, -0.24, 1.05), 0.075 * R * nose, 0.1 * R * nose, skin, { blend: 0.02 });
  fig.ellipsoid('head', n(0, -0.27, 1.04), [0.13 * R * nose, 0.11 * R * nose, 0.12 * R * nose], skin, { blend: 0.015 });
  for (const [, s] of SIDES) {
    fig.ellipsoid('head', n(s * 0.13, -0.33, 0.95), [0.085 * R * nose, 0.075 * R * nose, 0.08 * R * nose], skin, { blend: 0.012 });
  }
  // Ears with a rim and a lobe.
  for (const [, s] of SIDES) {
    fig.ellipsoid('head', at(s * 0.86, -0.08, -0.12), [0.08 * R, 0.25 * R, 0.16 * R], skin, { rotation: [0, s * -0.35, 0], blend: 0.012 });
    fig.ellipsoid('head', at(s * 0.86, -0.3, -0.06), [0.07 * R, 0.08 * R, 0.07 * R], skin, { blend: 0.01 });
    fig.ellipsoid('head', at(s * 0.9, -0.02, -0.16), [0.05 * R, 0.16 * R, 0.07 * R], skin, { rotation: [0, s * -0.35, 0], blend: 0.006 });
  }

  addEyes(fig, 'head', [0, R * 0.9, 0], R, {
    x: 0.3,
    y: 0.04,
    size: R * (child ? 0.14 : 0.118),
    depth: 0.8,
    iris: look.iris ?? '#5a3b25',
    // White hair would make white brows that vanish on light skin: a soft grey reads as brows.
    brow: look.hair === '#d9d9d9' || look.hair === '#e6e6e6' ? '#8c8682' : look.hair,
    lid: look.skin,
    // Under a cap the brows sit a little lower, where the brim does not hide them.
    browGap: look.cap ? 1.35 : 1.75,
  });
  const mouth = headPoint(fig, 'head', [0, R * 0.9, 0], R, 0, -0.57 * low, 0.003);
  addMouth(fig, 'head', mouth.position, mouth.normal, R * 0.28, '#3a1414', lipColour(look.skin));
}

/**
 * Four fingers and a thumb in a relaxed curl. They are smooth meshes on the hand bone rather than
 * sculpted, because they are thinner than the sculpting grid can show cleanly.
 */
function fingers(fig: Figure, side: string, s: number, k: number, skin: THREE.Material) {
  const bone = `${side}Hand`;
  const segment = (from: Vec3, length: number, radius: number, curl: number, spread: number): Vec3 => {
    const dir: Vec3 = [s * Math.cos(curl) * Math.cos(spread), -Math.sin(curl), Math.cos(curl) * Math.sin(spread)];
    const geometry = new THREE.CapsuleGeometry(radius, length, 4, 10);
    const centre: Vec3 = [from[0] + (dir[0] * length) / 2, from[1] + (dir[1] * length) / 2, from[2] + (dir[2] * length) / 2];
    const mesh = fig.part(bone, geometry, skin, centre);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...dir).normalize());
    return [from[0] + dir[0] * length, from[1] + dir[1] * length, from[2] + dir[2] * length];
  };
  const lengths = [0.074, 0.083, 0.078, 0.062];
  const across = [0.028, 0.0095, -0.0095, -0.027];
  lengths.forEach((length, i) => {
    const L = length * k;
    const r = (i === 3 ? 0.0082 : 0.0092) * k;
    const spread = (i - 1.5) * -0.05;
    const knuckle = segment([s * 0.08 * k, -0.002 * k, across[i] * k], L * 0.5, r, 0.12 + i * 0.03, spread);
    segment(knuckle, L * 0.42, r * 0.9, 0.5 + i * 0.05, spread);
  });
  const base = segment([s * 0.028 * k, -0.008 * k, 0.032 * k], 0.037 * k, 0.012 * k, 0.35, 0.75);
  segment(base, 0.032 * k, 0.0098 * k, 0.45, 0.45);
}

/** Hair over the crown, cut along a hairline that runs from the forehead down to the nape. */
function hairCap(fig: Figure, hair: THREE.Material, at: HeadAt, R: number, size = 1) {
  fig.ellipsoid('head', at(0, 0.17, -0.14), [0.92 * R * size, 0.98 * R * size, 1.08 * R * size], hair, {
    blend: 0.006,
    clip: [{ n: [0, 0.85, -0.53], p: at(0, 0.6, 0.72) }],
  });
}

function addHair(fig: Figure, style: HairStyle, hair: THREE.Material, at: HeadAt, R: number) {
  const fringe = (side = 1) =>
    // A soft fringe swept to one side over the forehead.
    fig.ellipsoid('head', at(side * 0.12, 0.6, 0.66), [0.62 * R, 0.2 * R, 0.3 * R], hair, { rotation: [0.35, 0, side * -0.18], blend: 0.02 });
  switch (style) {
    case 'short':
      hairCap(fig, hair, at, R, 1.02);
      // Volume on top, lifted at the front.
      fig.ellipsoid('head', at(0.05, 0.74, 0.25), [0.7 * R, 0.3 * R, 0.66 * R], hair, { rotation: [0.25, 0, 0], blend: 0.03 });
      for (const [, s] of SIDES) fig.ellipsoid('head', at(s * 0.8, 0.12, 0.14), [0.05 * R, 0.17 * R, 0.07 * R], hair, { blend: 0.01 });
      break;
    case 'curly':
      hairCap(fig, hair, at, R, 1.05);
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        const ring = i % 2 ? 0.5 : 0.75;
        fig.ellipsoid('head', at(Math.sin(a) * ring * 0.95, 0.66 + 0.14 * Math.cos(a * 3) - (i % 2) * 0.05, Math.cos(a) * ring - 0.2), [0.3 * R, 0.28 * R, 0.3 * R], hair, { blend: 0.02 });
      }
      for (let i = 0; i < 7; i++) {
        const a = Math.PI * 0.55 + (i / 6) * Math.PI * 0.9;
        fig.ellipsoid('head', at(Math.sin(a) * 0.86, 0.05 - 0.1 * (i % 2), Math.cos(a) * 0.9 - 0.15), [0.26 * R, 0.26 * R, 0.26 * R], hair, { blend: 0.02 });
      }
      break;
    case 'long':
      hairCap(fig, hair, at, R, 1.04);
      fig.ellipsoid('head', at(0, 0.7, 0.0), [0.74 * R, 0.3 * R, 0.86 * R], hair, { blend: 0.03 });
      fringe(-1);
      // Locks either side of the face, down past the jaw; the back falls and swings on its own bones.
      for (const [, s] of SIDES) fig.limb('head', at(s * 0.84, 0.3, -0.05), at(s * 0.9, -1.15, -0.25), 0.24 * R, 0.17 * R, hair, { squash: [0.7, 1, 1], blend: 0.03 });
      break;
    case 'ponytail':
      hairCap(fig, hair, at, R, 1.0);
      fig.part('head', new THREE.TorusGeometry(0.17 * R, 0.05 * R, 8, 20), fig.material('#c8423f', 0.5), at(0, 0.34, -1.08), { rotation: [1.1, 0, 0] });
      break;
    case 'bob':
      hairCap(fig, hair, at, R, 1.05);
      fig.ellipsoid('head', at(0, -0.1, -0.2), [1.0 * R, 0.95 * R, 1.06 * R], hair, {
        blend: 0.02,
        clip: [
          { n: [0, 0, -1], p: at(0, 0, 0.42) },
          { n: [0, 1, 0], p: at(0, -0.78, 0) },
        ],
      });
      fringe();
      break;
    case 'bun':
      hairCap(fig, hair, at, R, 1.02);
      fig.ellipsoid('head', at(0, 0.8, -0.62), [0.42 * R, 0.4 * R, 0.42 * R], hair, { blend: 0.012 });
      break;
    case 'pigtails':
      hairCap(fig, hair, at, R, 1.02);
      fringe();
      for (const [, s] of SIDES) fig.ellipsoid('head', at(s * 1.0, 0.2, -0.25), [0.24 * R, 0.24 * R, 0.24 * R], hair, { blend: 0.015 });
      break;
    case 'buzz':
      hairCap(fig, hair, at, R, 0.96);
      break;
    case 'afro':
      hairCap(fig, hair, at, R, 1.05);
      fig.ellipsoid('head', at(0, 0.5, -0.2), [1.42 * R, 1.24 * R, 1.38 * R], hair, { blend: 0.03, clip: [{ n: [0, 0.6, -0.8], p: at(0, 0.32, 0.78) }] });
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2;
        const y = 0.35 + 0.65 * ((i * 7) % 5) / 4;
        fig.ellipsoid('head', at(Math.sin(a) * 1.22, y, Math.cos(a) * 1.2 - 0.25), [0.32 * R, 0.32 * R, 0.32 * R], hair, { blend: 0.04, clip: [{ n: [0, 0.6, -0.8], p: at(0, 0.32, 0.78) }] });
      }
      break;
    case 'spiky': {
      hairCap(fig, hair, at, R, 1.0);
      for (let i = 0; i < 11; i++) {
        const a = (i / 11) * Math.PI * 2;
        const ring = i % 2 ? 0.35 : 0.7;
        const dir: Vec3 = [Math.sin(a) * ring, 1, Math.cos(a) * ring * 0.9 - 0.15];
        const base = at(dir[0] * 0.75, 0.78 + (1 - ring) * 0.15, dir[2] * 0.75 - 0.05);
        aim(fig.part('head', new THREE.ConeGeometry(0.2 * R, 0.7 * R, 8), hair, [base[0] + dir[0] * 0.2 * R, base[1] + 0.2 * R, base[2] + dir[2] * 0.2 * R]), dir);
      }
      break;
    }
    case 'mohawk':
      hairCap(fig, hair, at, R, 0.95);
      for (let i = 0; i < 9; i++) {
        const t = -0.15 + (i / 8) * 1.75;
        fig.ellipsoid('head', at(0, Math.cos(t) * 1.02 - 0.1, Math.sin(t) * 1.08 * -1 + 0.6 * Math.max(0, 0.5 - t) - 0.05), [0.12 * R, 0.34 * R, 0.22 * R], hair, { rotation: [-t, 0, 0], blend: 0.03 });
      }
      break;
    case 'braid':
      hairCap(fig, hair, at, R, 1.02);
      fringe();
      fig.part('head', new THREE.TorusGeometry(0.18 * R, 0.05 * R, 8, 20), fig.material('#4a7bd1', 0.5), at(0, 0.02, -1.02), { rotation: [1.3, 0, 0] });
      break;
    case 'balding':
      // A band of hair around the back of the head, from ear to ear.
      fig.ellipsoid('head', at(0, 0.08, -0.14), [0.9 * R, 0.96 * R, 1.07 * R], hair, {
        blend: 0.006,
        clip: [
          { n: [0, -1, 0], p: at(0, 0.32, 0) },
          { n: [0, 1, 0], p: at(0, -0.4, 0) },
          { n: [0, 0, -1], p: at(0, 0, 0.3) },
        ],
      });
      break;
  }
}

/** A shiny metal (gold, silver) for jewellery and crowns. */
function metal(fig: Figure, color: string): THREE.MeshStandardMaterial {
  const m = fig.material(color, 0.25);
  m.metalness = 0.85;
  return m;
}

/** Points a rigid part's +Y along `dir` (head space). */
function aim(mesh: THREE.Object3D, dir: Vec3) {
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...dir).normalize());
}

/**
 * Hats and things worn on the head. Soft ones (cap, beanie, beret) are sculpted over the skull; stiff
 * ones (top hat, cowboy hat, crown, hard hat) are rigid shapes on the head bone. Either way they move
 * with the head in every motion.
 */
function addHat(fig: Figure, style: HatStyle, color: string, at: HeadAt, R: number) {
  const cloth = fig.material(color, 0.75, 'cloth');
  const band = fig.material(shade(color, -0.35), 0.6);
  const tilt = [-0.08, 0, 0] as Vec3;
  switch (style) {
    case 'cap':
      fig.ellipsoid('head', at(0, 0.22, -0.12), [0.98 * R, 1.0 * R, 1.13 * R], cloth, { blend: 0.005, clip: [{ n: [0, 1, -0.12], p: at(0, 0.3, 0) }] });
      fig.ellipsoid('head', at(0, 0.36, 0.9), [0.62 * R, 0.06 * R, 0.5 * R], cloth, { rotation: [0.12, 0, 0], blend: 0.006 });
      fig.ellipsoid('head', at(0, 1.18, -0.1), [0.12 * R, 0.06 * R, 0.12 * R], cloth, { blend: 0.006 });
      break;
    case 'beanie': {
      fig.ellipsoid('head', at(0, 0.28, -0.12), [1.02 * R, 1.06 * R, 1.15 * R], cloth, { blend: 0.005, clip: [{ n: [0, 1, -0.18], p: at(0, 0.3, 0) }] });
      fig.part('head', new THREE.TorusGeometry(1.0 * R, 0.13 * R, 10, 40), band, at(0, 0.36, -0.14), { rotation: [Math.PI / 2 + 0.18, 0, 0], scale: [1.02, 1.12, 1] });
      fig.part('head', new THREE.SphereGeometry(0.24 * R, 14, 10), band, at(0, 1.34, -0.2));
      break;
    }
    case 'tophat':
      fig.part('head', new THREE.CylinderGeometry(1.45 * R, 1.45 * R, 0.06 * R, 40), cloth, at(0, 0.8, -0.1), { rotation: tilt, scale: [1, 1, 0.9] });
      fig.part('head', new THREE.CylinderGeometry(0.86 * R, 0.8 * R, 1.25 * R, 32), cloth, at(0, 1.44, -0.12), { rotation: tilt });
      fig.part('head', new THREE.CylinderGeometry(0.83 * R, 0.82 * R, 0.24 * R, 32), band, at(0, 0.96, -0.1), { rotation: tilt });
      break;
    case 'cowboy': {
      // A wide brim that curls up at the sides, and a creased crown.
      const brim = new THREE.CylinderGeometry(1.85 * R, 1.85 * R, 0.06 * R, 48, 1);
      const pos = brim.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        pos.setY(i, pos.getY(i) + Math.max(0, Math.abs(x) - 0.9 * R) ** 2 * (0.55 / R));
      }
      brim.computeVertexNormals();
      fig.part('head', brim, cloth, at(0, 0.74, -0.1), { rotation: tilt, scale: [1, 1, 0.88] });
      fig.part('head', new THREE.SphereGeometry(0.95 * R, 28, 16, 0, Math.PI * 2, 0, Math.PI / 2), cloth, at(0, 0.78, -0.12), { rotation: tilt, scale: [0.92, 0.95, 1.05] });
      fig.part('head', new THREE.CylinderGeometry(0.9 * R, 0.92 * R, 0.16 * R, 32), band, at(0, 0.86, -0.12), { rotation: tilt, scale: [1, 1, 1.12] });
      break;
    }
    case 'sunhat':
      fig.part('head', new THREE.CylinderGeometry(2.1 * R, 2.1 * R, 0.05 * R, 48), cloth, at(0, 0.66, -0.08), { rotation: [-0.12, 0, 0] });
      fig.part('head', new THREE.SphereGeometry(1.0 * R, 28, 16, 0, Math.PI * 2, 0, Math.PI / 2), cloth, at(0, 0.62, -0.12), { rotation: [-0.12, 0, 0], scale: [1, 0.85, 1.1] });
      fig.part('head', new THREE.CylinderGeometry(1.0 * R, 1.0 * R, 0.2 * R, 32), fig.material('#e8556b', 0.6), at(0, 0.74, -0.12), { rotation: [-0.12, 0, 0], scale: [1.02, 1, 1.12] });
      break;
    case 'crown': {
      const gold = metal(fig, color);
      gold.side = THREE.DoubleSide;
      const ring = fig.part('head', new THREE.CylinderGeometry(0.72 * R, 0.66 * R, 0.4 * R, 32, 1, true), gold, at(0, 1.02, -0.14), { rotation: tilt });
      void ring;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        fig.part('head', new THREE.ConeGeometry(0.11 * R, 0.32 * R, 8), gold, at(Math.sin(a) * 0.7, 1.36 - 0.07 * Math.cos(a), Math.cos(a) * 0.7 - 0.2));
        fig.part('head', new THREE.SphereGeometry(0.05 * R, 10, 8), fig.material(i % 2 ? '#d1344a' : '#2f7fd1', 0.2), at(Math.sin(a) * 0.73, 1.0, Math.cos(a) * 0.73 - 0.16));
      }
      break;
    }
    case 'beret':
      fig.part('head', new THREE.SphereGeometry(1, 28, 16), cloth, at(0.18, 0.84, -0.12), { rotation: [-0.1, 0, -0.28], scale: [1.12 * R, 0.34 * R, 1.16 * R] });
      fig.part('head', new THREE.CylinderGeometry(0.03 * R, 0.05 * R, 0.16 * R, 8), cloth, at(0.1, 1.2, -0.1));
      break;
    case 'headband':
      fig.part('head', new THREE.TorusGeometry(1.0 * R, 0.07 * R, 8, 48), cloth, at(0, 0.48, -0.12), { rotation: [Math.PI / 2 + 0.32, 0, 0], scale: [0.95, 1.1, 1.6] });
      break;
    case 'bow':
      for (const [, sd] of SIDES) fig.part('head', new THREE.SphereGeometry(1, 16, 12), cloth, at(0.5 + sd * 0.28, 0.82, -0.32), { rotation: [0, 0, sd * 0.5], scale: [0.3 * R, 0.2 * R, 0.1 * R] });
      fig.part('head', new THREE.SphereGeometry(0.1 * R, 12, 10), band, at(0.5, 0.82, -0.3));
      break;
    case 'hardhat': {
      const shell = fig.material(color, 0.35);
      fig.part('head', new THREE.SphereGeometry(1.07 * R, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), shell, at(0, 0.42, -0.12), { scale: [1, 0.95, 1.1] });
      fig.part('head', new THREE.CylinderGeometry(1.2 * R, 1.2 * R, 0.05 * R, 40), shell, at(0, 0.44, -0.06), { scale: [1, 1, 1.18] });
      fig.part('head', new THREE.BoxGeometry(0.16 * R, 0.14 * R, 2.2 * R), shell, at(0, 1.42, -0.12), { rotation: [0, 0, 0] });
      break;
    }
  }
}

/** A beard: full round the jaw and up to the sideburns, a goatee on the chin, or stubble painted on. */
function addBeard(fig: Figure, style: BeardStyle, beard: THREE.Material, at: HeadAt, R: number, skin: string) {
  switch (style) {
    case 'full':
      fig.ellipsoid('head', at(0, -0.74, 0.32), [0.74 * R, 0.5 * R, 0.66 * R], beard, { blend: 0.01, clip: [{ n: [0, -1, -0.25], p: at(0, -0.56, 0.9) }] });
      for (const [, s] of SIDES) fig.limb('head', at(s * 0.72, -0.1, -0.1), at(s * 0.55, -0.6, 0.3), 0.14 * R, 0.2 * R, beard, { blend: 0.015 });
      addMustache(fig, 'classic', beard, at, R);
      break;
    case 'goatee':
      fig.ellipsoid('head', at(0, -0.88, 0.6), [0.3 * R, 0.26 * R, 0.22 * R], beard, { blend: 0.012 });
      for (const [, s] of SIDES) fig.limb('head', at(s * 0.3, -0.48, 0.86), at(s * 0.18, -0.8, 0.72), 0.06 * R, 0.07 * R, beard, { blend: 0.01 });
      addMustache(fig, 'classic', beard, at, R);
      break;
    case 'stubble': {
      // Shadow on the jaw and upper lip: colour only, so the face keeps its shape.
      const shadow = fig.material(`#${new THREE.Color(skin).lerp(new THREE.Color((beard as THREE.MeshStandardMaterial).color), 0.45).getHexString()}`, 0.8);
      fig.ellipsoid('head', at(0, -0.66, 0.36), [0.8 * R, 0.5 * R, 0.72 * R], shadow, { paint: true, blend: 0.02, clip: [{ n: [0, -1, -0.2], p: at(0, -0.4, 0.9) }] });
      fig.ellipsoid('head', at(0, -0.44, 0.88), [0.32 * R, 0.08 * R, 0.12 * R], shadow, { paint: true, blend: 0.01 });
      break;
    }
  }
}

function addMustache(fig: Figure, style: MustacheStyle, hair: THREE.Material, at: HeadAt, R: number) {
  switch (style) {
    case 'classic':
      fig.limb('head', at(-0.28, -0.44, 0.9), at(0.28, -0.44, 0.9), 0.075 * R, 0.075 * R, hair, { blend: 0.012 });
      for (const [, s] of SIDES) fig.ellipsoid('head', at(s * 0.3, -0.48, 0.84), [0.1 * R, 0.09 * R, 0.09 * R], hair, { blend: 0.012 });
      break;
    case 'handlebar':
      for (const [, s] of SIDES) {
        fig.limb('head', at(s * 0.03, -0.43, 0.94), at(s * 0.38, -0.47, 0.84), 0.08 * R, 0.06 * R, hair, { blend: 0.01 });
        fig.limb('head', at(s * 0.38, -0.47, 0.84), at(s * 0.56, -0.3, 0.72), 0.06 * R, 0.035 * R, hair, { blend: 0.008 });
      }
      break;
    case 'pencil':
      fig.limb('head', at(-0.26, -0.43, 0.9), at(0.26, -0.43, 0.9), 0.035 * R, 0.035 * R, hair, { squash: [1, 0.7, 1], blend: 0.006 });
      break;
  }
}

/**
 * Things worn on the body: a tie or bow tie and a scarf at the neck, a necklace, a backpack, the clasp
 * of a cape. They are placed on the sculpted body found so far, so they sit on its surface.
 */
function wear(fig: Figure, look: HumanLook, p: Proportions, g: number, k: number) {
  const front = (x: number, y: number, out = 0.004): Vec3 | null => {
    const hit = fig.surface('chest', [x, y, 0], [0, 0, 1]);
    return hit ? [hit.position[0], hit.position[1], hit.position[2] + out] : null;
  };
  if (look.tie) {
    const tie = fig.material(look.tie, 0.45, 'cloth');
    const knotY = p.upperChest - 0.03 * k;
    if (look.tieStyle === 'bowtie') {
      const at = front(0, knotY + 0.01 * k, 0.012);
      if (at) {
        for (const [, s] of SIDES) fig.part('chest', new THREE.ConeGeometry(0.024 * k, 0.05 * k, 12), tie, [at[0] + s * 0.024 * k, at[1], at[2]], { rotation: [0, 0, s * Math.PI / 2], scale: [1, 1, 0.55] });
        fig.part('chest', new THREE.SphereGeometry(0.012 * k, 10, 8), tie, at);
      }
    } else {
      // A flat tie hanging from a knot, leaning with the chest it lies on.
      const topAt = front(0, knotY, 0.008);
      const lowAt = front(0, knotY - 0.13 * k, 0.012);
      if (topAt && lowAt) {
        const outline = new THREE.Shape();
        const L = 0.27 * k;
        outline.moveTo(-0.011 * k, 0);
        outline.lineTo(0.011 * k, 0);
        outline.lineTo(0.025 * k, -L + 0.03 * k);
        outline.lineTo(0, -L);
        outline.lineTo(-0.025 * k, -L + 0.03 * k);
        outline.closePath();
        const blade = new THREE.ExtrudeGeometry(outline, { depth: 0.004, bevelEnabled: true, bevelThickness: 0.0015, bevelSize: 0.0015, bevelSegments: 2 });
        const lean = Math.atan2(lowAt[2] - topAt[2], topAt[1] - lowAt[1]);
        // Positive x-rotation swings the hanging end back into the chest, so lean the other way.
        fig.part('chest', blade, tie, [topAt[0], topAt[1], topAt[2]], { rotation: [-lean, 0, 0] });
        fig.part('chest', new THREE.SphereGeometry(0.016 * k, 12, 10), tie, [topAt[0], topAt[1] + 0.004, topAt[2] + 0.002], { scale: [1.1, 0.95, 0.6] });
      }
    }
  }
  if (look.scarf) {
    // Wrapped twice round the neck; the two ends hang down the chest on their own swinging bones.
    const scarf = fig.material(look.scarf, 0.9, 'cloth');
    fig.part('neck', new THREE.TorusGeometry(0.066 * k, 0.026 * k, 12, 32), scarf, [0, -0.004 * k, 0.006], { rotation: [Math.PI / 2 + 0.25, 0, 0], scale: [1.12 * g, 1, 1] });
    fig.part('neck', new THREE.TorusGeometry(0.07 * k, 0.024 * k, 12, 32), scarf, [0, -0.03 * k, 0.012], { rotation: [Math.PI / 2 + 0.4, 0, 0.1], scale: [1.18 * g, 1, 1] });
  }
  if (look.necklace) {
    // A chain of beads lying on the collarbones, dipping to a pendant.
    const gold = metal(fig, look.necklace);
    const bead = new THREE.SphereGeometry(0.0045 * k, 8, 6);
    for (let i = 0; i <= 14; i++) {
      const t = i / 7 - 1;
      const q = front(t * 0.062 * k, p.upperChest - 0.012 * k - (1 - t * t) * 0.05 * k, 0.003);
      if (q) fig.part('chest', bead, gold, q);
    }
    const pendant = front(0, p.upperChest - 0.072 * k, 0.006);
    if (pendant) fig.part('chest', new THREE.SphereGeometry(0.011 * k, 12, 10), fig.material('#3a9bd6', 0.15), pendant, { scale: [1, 1.2, 0.6] });
  }
  if (look.backpack) {
    const pack = fig.material(look.backpack, 0.7, 'cloth');
    const dark = fig.material(shade(look.backpack, -0.3), 0.7, 'cloth');
    fig.ellipsoid('chest', [0, 0.07 * k, -0.17 * g], [0.12 * g, 0.15 * k, 0.07 * g], pack, { blend: 0.012 });
    fig.ellipsoid('chest', [0, 0.01 * k, -0.235 * g], [0.08 * g, 0.06 * k, 0.03 * g], dark, { blend: 0.008 });
    for (const [, s] of SIDES) {
      const a = front(s * 0.075 * g, p.upperChest - 0.04 * k, 0.006);
      const b = front(s * 0.085 * g, 0.03 * k, 0.006);
      if (a && b) {
        fig.limb('chest', a, b, 0.012 * k, 0.012 * k, dark, { squash: [1, 1, 0.35], blend: 0.003 });
        fig.limb('chest', a, [s * 0.075 * g, p.upperChest + 0.01 * k, -0.08 * g], 0.012 * k, 0.012 * k, dark, { squash: [1, 1, 0.5], blend: 0.003 });
      }
    }
  }
  if (look.cape) {
    // A clasp at the collar holds the cape.
    const clasp = front(0, p.upperChest - 0.015 * k, 0.008);
    if (clasp) for (const [, s] of SIDES) fig.part('chest', new THREE.SphereGeometry(0.012 * k, 12, 10), metal(fig, '#e3b341'), [clasp[0] + s * 0.05 * k, clasp[1], clasp[2] - 0.01]);
  }
}

function addGlasses(fig: Figure) {
  const frame = fig.material('#2b2b30', 0.4);
  for (const spot of fig.eyeSpots) {
    const [nx, ny, nz] = spot.normal;
    const e = spot.size;
    const front: Vec3 = [spot.position[0] + nx * 1.15 * e, spot.position[1] + ny * 1.15 * e, spot.position[2] + nz * 1.15 * e];
    fig.part('head', new THREE.TorusGeometry(e * 1.45, e * 0.13, 8, 28), frame, front, { facing: [nx * 0.3, ny * 0.3, 1] });
  }
  if (fig.eyeSpots.length === 2) {
    const [a, b] = fig.eyeSpots;
    const mid: Vec3 = [(a.position[0] + b.position[0]) / 2, (a.position[1] + b.position[1]) / 2 + a.size * 0.25, Math.max(a.position[2], b.position[2]) + 1.35 * a.size];
    fig.part('head', new THREE.BoxGeometry(Math.abs(a.position[0] - b.position[0]) - 2.7 * a.size, a.size * 0.18, a.size * 0.18), frame, mid);
  }
}

// ─── Birds ─────────────────────────────────────────────────────────────────────────────────

interface BirdLook {
  p: Proportions;
  belly: string;
  beak: string;
  legs: string;
  wing?: string;
  wingTip?: string;
  headR: number;
  long?: { length: number; pouch: string; crest: string };
  /** Upright and tall, with a short pointed beak and a white front (a penguin). */
  upright?: boolean;
}

function webbedFeet(fig: Figure, p: Proportions, legs: THREE.Material, size: number) {
  for (const [side] of SIDES) {
    fig.capsule(`${side}UpperLeg`, '-y', p.upperLeg, 0.035, legs);
    fig.capsule(`${side}LowerLeg`, '-y', p.lowerLeg, 0.025, legs);
    // A flat cone: wide toes in front, narrow heel behind.
    const foot = new THREE.ConeGeometry(size * 0.55, size, 16);
    fig.part(`${side}Foot`, foot, legs, [0, -p.ankle + 0.016, size * 0.3], { rotation: [-Math.PI / 2, 0, 0], scale: [1, 1, 0.18] });
  }
}

function wings(fig: Figure, p: Proportions, wing: THREE.Material, tip: THREE.Material) {
  for (const [side, s] of SIDES) {
    const out = s > 0 ? 'x' : '-x';
    fig.capsule(`${side}UpperArm`, out, p.upperArm, 0.06, wing, [0, 0, 0], [1, 1.5, 0.45]);
    fig.capsule(`${side}LowerArm`, out, p.lowerArm, 0.05, wing, [0, -0.01, 0], [1, 1.6, 0.4]);
    const feathers = new THREE.ConeGeometry(0.06, 0.18, 12);
    fig.part(`${side}Hand`, feathers, tip, [s * 0.08, -0.01, 0], { rotation: [0, 0, -s * Math.PI / 2], scale: [1, 1, 0.4] });
  }
}

function bird(look: BirdLook, color: string): Figure {
  const { p } = look;
  const fig = new Figure(p, color);
  const body = fig.surfaceKind(fig.primary, 'fur');
  body.roughness = 0.75;
  const belly = fig.material(look.belly, 0.75, 'fur');
  const beak = fig.material(look.beak, 0.45);
  const legs = fig.material(look.legs, 0.5);
  const wing = look.wing ? fig.material(look.wing, 0.7) : body;
  const tip = look.wingTip ? fig.material(look.wingTip, 0.7) : wing;
  const big = look.long ? 1.15 : 1;

  // A round body that carries the motions through its spine.
  const tall = look.upright ? 1.3 : 1;
  fig.sphere('hips', 0.2 * big, body, [0, 0.06, -0.02], { scale: [1, 0.9 * tall, 1] });
  fig.sphere('spine', 0.23 * big, body, [0, 0.07, 0], { scale: [1, 1.15 * tall, 0.95] });
  fig.sphere('spine', 0.19 * big, belly, [0, 0.05, 0.07], { scale: look.upright ? [0.82, 1.5, 0.8] : [0.85, 1.05, 0.75] });
  fig.sphere('chest', 0.17 * big, body, [0, 0.06, 0.02], { scale: [1, tall, 1] });
  if (look.upright) fig.sphere('chest', 0.14, belly, [0, 0.05, 0.07], { scale: [0.82, 1.2, 0.7] });
  const tail = new THREE.ConeGeometry(0.07 * big, 0.16 * big, 12);
  fig.part('hips', tail, wing, [0, 0.12, -0.21 * big], { rotation: [-1.05, 0, 0], scale: [1.4, 1, 0.5] });
  wings(fig, p, wing, tip);
  webbedFeet(fig, p, legs, look.long ? 0.2 : 0.17);

  const R = look.headR;
  const c: Vec3 = [0, R * 0.85, 0];
  if (look.long) {
    fig.capsule('chest', 'y', p.upperChest + 0.04, 0.07, body, [0, 0.02, 0.01]);
    fig.capsule('neck', 'y', p.neck + 0.04, 0.055, body);
  } else {
    fig.capsule('neck', 'y', p.neck + 0.05, 0.08, body);
  }
  fig.sphere('head', R, body, c);
  addEyes(fig, 'head', c, R, { x: look.long ? 0.5 : 0.38, y: 0.22, size: R * (look.long ? 0.2 : 0.22), brow: shade(look.beak, -0.55), lid: color, depth: 0.6 });

  if (look.long) {
    // Pelican: a long bill whose lower half carries the throat pouch.
    const { length, pouch, crest } = look.long;
    const hingeY = c[1] - 0.32 * R;
    fig.capsule('head', 'z', length, 0.032, beak, [0, hingeY + 0.035, R * 0.55], [1.3, 0.65, 1]);
    fig.sphere('head', 0.03, fig.material(shade(look.beak, -0.25), 0.45), [0, hingeY + 0.02, R * 0.55 + length - 0.02]);
    const jaw = fig.pivot('head', [0, hingeY, R * 0.55]);
    fig.capsule(jaw, 'z', length * 0.96, 0.026, beak, [0, 0, 0], [1.25, 0.6, 1]);
    fig.sphere(jaw, 0.07, fig.material(pouch, 0.55), [0, -0.045, length * 0.42], { scale: [0.85, 0.85, 2.6] });
    fig.face.jaws.push({ pivot: jaw, max: 0.35 });
    const tuft = fig.material(crest, 0.85);
    for (const [i, tilt] of [-0.5, -0.9, -1.25].entries()) {
      fig.part('head', new THREE.ConeGeometry(0.02, 0.09 - i * 0.01, 8), tuft, [0, c[1] + R * 0.7, -R * 0.35], { rotation: [tilt, 0, 0] });
    }
  } else if (look.upright) {
    // Penguin: a short pointed beak with a hinged lower half, and a white face below the eyes.
    fig.sphere('head', R * 0.62, belly, [0, c[1] - 0.3 * R, R * 0.42], { scale: [1, 0.7, 0.8] });
    fig.part('head', new THREE.ConeGeometry(R * 0.2, R * 0.6, 14), beak, [0, c[1] - 0.12 * R, R * 1.12], { rotation: [Math.PI / 2, 0, 0], scale: [1, 1, 0.6] });
    const jaw = fig.pivot('head', [0, c[1] - 0.22 * R, R * 0.85]);
    fig.part(jaw, new THREE.ConeGeometry(R * 0.15, R * 0.45, 12), beak, [0, 0, R * 0.22], { rotation: [Math.PI / 2, 0, 0], scale: [1, 1, 0.45] });
    fig.face.jaws.push({ pivot: jaw, max: 0.4 });
  } else {
    // Duck: a wide, flat bill with a hinged lower half.
    fig.sphere('head', R * 0.5, beak, [0, c[1] - 0.16 * R, R * 0.92], { scale: [1.15, 0.32, 1] });
    const jaw = fig.pivot('head', [0, c[1] - 0.24 * R, R * 0.62]);
    fig.sphere(jaw, R * 0.44, beak, [0, -0.01, R * 0.32], { scale: [1.05, 0.22, 1] });
    fig.face.jaws.push({ pivot: jaw, max: 0.45 });
    for (const [i, x] of [-0.05, 0, 0.05].entries()) {
      fig.part('head', new THREE.ConeGeometry(0.018, 0.08, 8), body, [x * R * 4, c[1] + R * 0.96, -0.01], {
        rotation: [-0.3, 0, (1 - i) * 0.45],
      });
    }
  }
  return fig;
}

// ─── A snowman ──────────────────────────────────────────────────────────────────────────────

const SNOW: Proportions = {
  hip: 0.09,
  upperLeg: 0.17,
  lowerLeg: 0.12,
  ankle: 0.03,
  spine: 0.12,
  chest: 0.14,
  upperChest: 0.12,
  neck: 0.05,
  shoulder: 0.15,
  shoulderY: 0.05,
  upperArm: 0.2,
  lowerArm: 0.18,
};

/**
 * Three balls of snow, twig arms, coal buttons, a carrot nose, a woolly hat and a scarf. Its legs stay
 * hidden inside the bottom ball, so it shuffles along as it walks.
 */
function snowman(color: string): Figure {
  const p = SNOW;
  const fig = new Figure(p, color);
  const snow = fig.surfaceKind(fig.primary, 'skin');
  snow.roughness = 0.95;
  const twig = fig.material('#5b3a22', 0.9);
  const coal = fig.material('#1d1c1f', 0.6);
  // Three separate balls of snow, each slightly squashed by the one above, resting on the ground.
  const base = hipsHeight(p);
  const ball = (bone: string, r: number, y: number) => fig.part(bone, new THREE.SphereGeometry(r, 40, 28), snow, [0, y, 0], { scale: [1, 0.92, 1] });
  ball('hips', 0.3, 0.3 * 0.92 - base);
  ball('spine', 0.22, 0.18);
  for (const [i, y] of [0.27, 0.18, 0.09].entries()) fig.part('spine', new THREE.SphereGeometry(0.021 - i * 0.002, 10, 8), coal, [0, y, Math.sqrt(Math.max(0, 0.22 ** 2 - ((y - 0.18) / 0.92) ** 2)) + 0.004]);
  for (const [side] of SIDES) {
    // Little snowy feet, and twig arms with three twig fingers.
    fig.capsule(`${side}UpperLeg`, '-y', p.upperLeg, 0.05, snow);
    fig.capsule(`${side}LowerLeg`, '-y', p.lowerLeg, 0.05, snow);
    fig.sphere(`${side}Foot`, 0.06, snow, [0, 0.008, 0.03], { scale: [1, 0.6, 1.3] });
    fig.capsule(`${side}UpperArm`, side === 'left' ? 'x' : '-x', p.upperArm, 0.014, twig);
    fig.capsule(`${side}LowerArm`, side === 'left' ? 'x' : '-x', p.lowerArm, 0.012, twig);
    const s = side === 'left' ? 1 : -1;
    for (const a of [-0.5, 0, 0.5]) fig.part(`${side}Hand`, new THREE.CylinderGeometry(0.006, 0.009, 0.08, 6), twig, [s * 0.035, Math.sin(a) * 0.03, 0], { rotation: [0, 0, s * (Math.PI / 2 - a)] });
  }
  const R = 0.17;
  const c: Vec3 = [0, R * 0.85, 0];
  fig.part('head', new THREE.SphereGeometry(R, 36, 24), snow, c);
  addEyes(fig, 'head', c, R, { x: 0.34, y: 0.18, size: R * 0.2, brow: '#2b2b30', lid: '#f4f7fb', depth: 0.62, iris: '#1d1c1f' });
  fig.part('head', new THREE.ConeGeometry(0.028, 0.16, 14), fig.material('#ef7d22', 0.6), [0, c[1] - 0.02, R * 1.05], { rotation: [Math.PI / 2, 0, 0] });
  const mouth = headPoint(fig, 'head', c, R, 0, -0.45, 0.003);
  addMouth(fig, 'head', mouth.position, mouth.normal, R * 0.3, '#2a1a1a', '#c9d3de');
  // A woolly hat with a bobble, and a scarf whose ends hang down.
  const wool = fig.material('#2f7fd1', 0.9, 'cloth');
  fig.sphere('head', R * 0.98, wool, [c[0], c[1] + R * 0.6, c[2] - R * 0.08], { scale: [1, 0.62, 1] });
  fig.part('head', new THREE.TorusGeometry(R * 0.98, R * 0.14, 10, 32), fig.material('#f4f7fb', 0.9), [c[0], c[1] + R * 0.42, c[2] - R * 0.06], { rotation: [Math.PI / 2 + 0.12, 0, 0], scale: [0.95, 0.95, 1] });
  fig.sphere('head', R * 0.22, fig.material('#f4f7fb', 0.9), [c[0], c[1] + R * 1.25, c[2] - R * 0.12]);
  const scarf = fig.material('#d6334a', 0.9, 'cloth');
  fig.part('neck', new THREE.TorusGeometry(0.1, 0.035, 12, 32), scarf, [0, -0.02, 0], { rotation: [Math.PI / 2 + 0.2, 0, 0] });
  fig.capsule('chest', '-y', 0.16, 0.035, scarf, [0.07, p.upperChest - 0.06, 0.13], [1, 1, 0.35]);
  return fig;
}

// ─── Furry animals ─────────────────────────────────────────────────────────────────────────

interface CritterLook {
  light: string;
  ears: 'cat' | 'dog' | 'bear';
  earColor?: string;
  iris: string;
  build: number;
  headR: number;
  whiskers?: boolean;
}

const CRITTER: Proportions = {
  hip: 0.09,
  upperLeg: 0.24,
  lowerLeg: 0.23,
  ankle: 0.05,
  spine: 0.09,
  chest: 0.12,
  upperChest: 0.16,
  neck: 0.06,
  shoulder: 0.16,
  shoulderY: 0.12,
  upperArm: 0.2,
  lowerArm: 0.18,
};

function critter(look: CritterLook, color: string): Figure {
  const species = look.ears;
  // Tails are chains of bones that sway as the animal moves (and a dog's wags).
  const tail: [number, number][] =
    species === 'cat'
      ? [
          [0.09, 0.02],
          [0.09, 0.05],
          [0.08, 0.08],
          [0.07, 0.09],
          [0.06, 0.07],
        ]
      : species === 'dog'
        ? [
            [0.07, 0.05],
            [0.07, 0.06],
            [0.06, 0.05],
          ]
        : [];
  const p: Proportions = {
    ...CRITTER,
    extras: tail.map(([len, rise], i) => ({ name: `tail${i + 1}`, parent: i ? `tail${i}` : 'hips', offset: [0, i ? rise : -0.02, -len] as Vec3 })),
  };
  const fig = new Figure(p, color);
  fig.mottle = 0.035;
  const fur = fig.surfaceKind(fig.primary, 'fur');
  fur.roughness = 0.8;
  const light = fig.material(look.light, 0.8, 'fur');
  const dark = fig.material(shade(color, -0.32), 0.8, 'fur');
  const pad = fig.material(species === 'cat' ? '#e59aa6' : '#3a2a26', 0.55);
  const g = look.build;
  const R = look.headR;

  // Body: one soft, pear-shaped trunk with a fluffy chest.
  fig.ellipsoid('hips', [0, -0.01, -0.01], [0.155 * g, 0.13, 0.13 * g], fur, { blend: 0.06 });
  fig.ellipsoid('spine', [0, 0.07, 0.01], [0.15 * g, 0.15, 0.128 * g], fur, { blend: 0.07 });
  fig.ellipsoid('chest', [0, 0.09, 0], [0.14 * g, 0.15, 0.115 * g], fur, { blend: 0.06 });
  fig.limb('chest', [-p.shoulder * 0.72, p.shoulderY - 0.01, 0], [p.shoulder * 0.72, p.shoulderY - 0.01, 0], 0.065 * g, 0.065 * g, fur, { squash: [1, 1, 0.85], blend: 0.04 });
  fig.ellipsoid('chest', [0, 0.06, 0.07 * g], [0.095 * g, 0.13, 0.07 * g], light, { blend: 0.045 });
  fig.ellipsoid('spine', [0, 0.02, 0.1 * g], [0.1 * g, 0.16, 0.06], light, { paint: true, blend: 0.05 });
  fig.limb('neck', [0, -0.03, 0], [0, p.neck + 0.04, 0.01], 0.075 * g, 0.07 * g, fur, { blend: 0.045 });

  for (const [side, s] of SIDES) {
    // Arms ending in round paws with three toes and pads underneath.
    fig.limb(`${side}UpperArm`, [0, 0, 0], [s * p.upperArm, 0, 0], 0.058 * g, 0.047 * g, fur, { blend: 0.035 });
    fig.limb(`${side}LowerArm`, [0, 0, 0], [s * p.lowerArm, 0, 0], 0.047 * g, 0.042 * g, fur, { blend: 0.03 });
    const paw = Math.sqrt(g);
    fig.ellipsoid(`${side}Hand`, [s * 0.04 * paw, -0.004, 0], [0.052 * paw, 0.036 * paw, 0.048 * paw], species === 'bear' ? fur : light, { blend: 0.025 });
    for (const t of [-1, 0, 1]) {
      fig.ellipsoid(`${side}Hand`, [s * 0.082 * paw, -0.008, t * 0.027 * paw], [0.022 * paw, 0.02 * paw, 0.019 * paw], species === 'bear' ? fur : light, { blend: 0.012 });
      fig.ellipsoid(`${side}Hand`, [s * 0.082 * paw, -0.026 * paw, t * 0.027 * paw], [0.012 * paw, 0.01, 0.011 * paw], pad, { paint: true, blend: 0.004 });
    }
    fig.ellipsoid(`${side}Hand`, [s * 0.04 * paw, -0.036 * paw, 0], [0.026 * paw, 0.012, 0.026 * paw], pad, { paint: true, blend: 0.005 });

    // Strong thighs, then shins down to big padded feet.
    fig.ellipsoid(`${side}UpperLeg`, [s * 0.01, -0.09, 0.005], [0.085 * g, 0.13, 0.09 * g], fur, { blend: 0.05 });
    fig.limb(`${side}UpperLeg`, [0, 0.02, 0], [0, -p.upperLeg, 0], 0.075 * g, 0.058 * g, fur, { blend: 0.04 });
    fig.limb(`${side}LowerLeg`, [0, 0, 0], [0, -p.lowerLeg, 0.01], 0.056 * g, 0.045 * g, fur, { blend: 0.03 });
    const foot = 0.07 * paw;
    fig.ellipsoid(`${side}Foot`, [0, -p.ankle + foot * 0.5, 0.045], [foot * 0.82, foot * 0.52, foot * 1.3], species === 'bear' ? fur : light, { blend: 0.03 });
    for (const t of [-1, 0, 1]) {
      fig.ellipsoid(`${side}Foot`, [t * foot * 0.42, -p.ankle + foot * 0.42, 0.045 + foot * 1.08], [foot * 0.28, foot * 0.36, foot * 0.3], species === 'bear' ? fur : light, { blend: 0.014 });
    }
  }

  if (tail.length) {
    const names = tail.map((_, i) => `tail${i + 1}`);
    let from: Vec3 = [0, 0.02, -0.1 * g];
    names.forEach((bone, i) => {
      const r = species === 'cat' ? 0.032 - i * 0.003 : 0.042 - i * 0.008;
      const next: Vec3 = i < names.length - 1 ? [0, tail[i + 1][1], -tail[i + 1][0]] : [0, tail[i][1] * 0.8, -tail[i][0] * 0.9];
      const start: Vec3 = i ? [0, 0, 0] : [0, from[1] + 0.02, 0.02];
      fig.limb(bone, start, next, r, r * (species === 'dog' && i === names.length - 1 ? 0.55 : 0.88), i === names.length - 1 && species === 'dog' ? light : fur, { blend: Math.min(0.02, r * 0.4) });
      from = next;
    });
    if (species === 'cat') fig.ellipsoid(names[names.length - 1], [0, tail[tail.length - 1][1] * 0.5, -0.05], [0.03, 0.03, 0.06], dark, { paint: true, blend: 0.02 });
    fig.tail(names, species === 'dog' ? 2.2 : 1.1);
  } else {
    fig.ellipsoid('hips', [0, 0.02, -0.13 * g], [0.055, 0.05, 0.05], fur, { blend: 0.03 });
  }

  // Head: a round skull with full cheeks and a muzzle that suits the animal.
  const c: Vec3 = [0, R * 0.9, 0];
  const at = (x: number, y: number, z: number): Vec3 => [x * R, c[1] + y * R, z * R];
  fig.ellipsoid('head', at(0, 0.05, -0.02), [1.02 * R, 0.94 * R, 0.96 * R], fur, { blend: 0.03 });
  for (const [, s] of SIDES) fig.ellipsoid('head', at(s * 0.5, -0.32, 0.28), [0.5 * R, 0.42 * R, 0.5 * R], species === 'cat' ? fur : fur, { blend: 0.05 });
  let nose: Vec3;
  let mouthAt: Vec3;
  if (species === 'cat') {
    for (const [, s] of SIDES) fig.ellipsoid('head', at(s * 0.17, -0.32, 0.8), [0.25 * R, 0.21 * R, 0.21 * R], light, { blend: 0.03 });
    fig.ellipsoid('head', at(0, -0.53, 0.68), [0.2 * R, 0.14 * R, 0.16 * R], light, { blend: 0.03 });
    fig.ellipsoid('head', at(0, -0.12, 0.62), [0.4 * R, 0.5 * R, 0.4 * R], light, { paint: true, blend: 0.06 });
    nose = at(0, -0.14, 0.98);
    fig.ellipsoid('head', nose, [0.1 * R, 0.065 * R, 0.07 * R], fig.material('#e48a9a', 0.4), { blend: 0.008 });
    mouthAt = [0, c[1] - 0.42 * R, 0.4 * R];
    // Tabby stripes over the forehead.
    for (const x of [-0.22, 0, 0.22]) fig.ellipsoid('head', at(x, 0.6, 0.55), [0.06 * R, 0.3 * R, 0.4 * R], dark, { paint: true, blend: 0.02, rotation: [0.5, 0, x * 1.5] });
  } else {
    const long = species === 'dog' ? 1.18 : 0.95;
    fig.limb('head', at(0, -0.18, 0.5), at(0, -0.3, long), 0.4 * R, 0.31 * R, light, { blend: 0.05, squash: [1.1, 0.95, 1] });
    fig.ellipsoid('head', at(0, -0.52, long * 0.72), [0.24 * R, 0.15 * R, 0.25 * R], light, { blend: 0.03 });
    nose = at(0, -0.13, long + 0.25);
    fig.ellipsoid('head', nose, [0.16 * R, 0.11 * R, 0.1 * R], fig.material('#1c1416', 0.25), { blend: 0.012 });
    mouthAt = [0, c[1] - 0.45 * R, 0.4 * R];
    if (species === 'dog') fig.ellipsoid('head', at(0.48, 0.32, 0.6), [0.32 * R, 0.3 * R, 0.25 * R], dark, { paint: true, blend: 0.05 });
  }
  const m = fig.surface('head', mouthAt, [0, -0.25, 1]);
  if (m) addMouth(fig, 'head', m.position, m.normal, R * (species === 'cat' ? 0.15 : 0.2), '#3a1f1f', shade(look.light, -0.4));
  addEyes(fig, 'head', c, R, { x: 0.36, y: 0.16, size: R * (species === 'cat' ? 0.21 : 0.18), iris: look.iris, brow: shade(color, -0.45), lid: color, depth: 0.62 });

  const earMat = look.earColor ? fig.material(look.earColor, 0.8, 'fur') : fur;
  const inner = fig.material(species === 'cat' ? '#f2a7b6' : look.light, 0.7);
  for (const [, s] of SIDES) {
    if (species === 'cat') {
      fig.limb('head', at(s * 0.55, 0.62, -0.05), at(s * 0.78, 1.38, -0.08), 0.3 * R, 0.035 * R, earMat, { squash: [1, 1, 0.38], blend: 0.025 });
      fig.limb('head', at(s * 0.56, 0.68, 0.05), at(s * 0.76, 1.24, 0.02), 0.19 * R, 0.02 * R, inner, { squash: [1, 1, 0.45], paint: true, blend: 0.01 });
    } else if (species === 'dog') {
      fig.ellipsoid('head', at(s * 0.88, 0.25, -0.12), [0.16 * R, 0.24 * R, 0.24 * R], earMat, { blend: 0.03 });
      fig.limb('head', at(s * 0.95, 0.3, -0.1), at(s * 1.1, -0.55, -0.05), 0.2 * R, 0.24 * R, earMat, { squash: [0.42, 1, 1], blend: 0.02 });
    } else {
      fig.ellipsoid('head', at(s * 0.66, 0.78, -0.12), [0.28 * R, 0.28 * R, 0.15 * R], earMat, { blend: 0.03 });
      fig.ellipsoid('head', at(s * 0.66, 0.76, 0.0), [0.17 * R, 0.17 * R, 0.1 * R], inner, { paint: true, blend: 0.01 });
    }
  }
  if (look.whiskers) {
    const white = fig.material('#f5f5f5', 0.4);
    for (const [, s] of SIDES) {
      for (const tilt of [-0.16, 0, 0.14]) {
        const w = new THREE.CylinderGeometry(0.0012, 0.0006, R * 0.75, 4);
        w.rotateZ(Math.PI / 2);
        fig.part('head', w, white, at(s * 0.52, -0.33 + tilt * 0.4, 0.86), { rotation: [0, -s * 0.3, s * tilt] });
      }
    }
  }
  return fig;
}

// ─── The cast ──────────────────────────────────────────────────────────────────────────────

const DUCK: Proportions = {
  hip: 0.09,
  upperLeg: 0.16,
  lowerLeg: 0.15,
  ankle: 0.03,
  spine: 0.1,
  chest: 0.13,
  upperChest: 0.14,
  neck: 0.05,
  shoulder: 0.17,
  shoulderY: 0.08,
  upperArm: 0.2,
  lowerArm: 0.18,
};

const PELICAN: Proportions = {
  hip: 0.1,
  upperLeg: 0.2,
  lowerLeg: 0.2,
  ankle: 0.03,
  spine: 0.12,
  chest: 0.16,
  upperChest: 0.2,
  neck: 0.22,
  shoulder: 0.19,
  shoulderY: 0.1,
  upperArm: 0.28,
  lowerArm: 0.26,
};

/** A four-legged animal of the library: built from its description, framed by where its face is. */
function fourLegged(id: keyof typeof MAMMALS, name: string, description: string, color: string, keywords: string[], sound: string, voice: string, pitch = 1): CharacterLook {
  const spec: MammalSpec = MAMMALS[id];
  const face = mammalFace(spec);
  return {
    id,
    name,
    description: `${description}, walks on four legs`,
    group: 'Animals',
    color,
    voice,
    pitch,
    faceHeight: face.height,
    faceForward: face.forward,
    // Room beyond a person's: half the body's length past a person's depth.
    bulk: Math.max(0, (spec.length + spec.head.r * 2 + spec.depth) / 2 - 0.3),
    keywords,
    body: 'quadruped',
    sound,
    mouth: mammalMouth(spec),
    build: (c) => mammal(spec, c).finish(),
  };
}

export const MANNEQUIN_LOOK = 'mannequin';

export const CHARACTER_LOOKS: CharacterLook[] = [
  {
    id: MANNEQUIN_LOOK,
    name: 'Mannequin',
    description: 'a plain jointed figure with no face details; good as a robot or a stand-in',
    group: 'Basic',
    color: '#d9b48f',
    voice: 'af_heart',
    faceHeight: faceAt(ADULT, 0.1),
    keywords: ['mannequin', 'robot', 'dummy'],
    build: (color) => new Mannequin(color),
  },
  {
    id: 'ben',
    name: 'Ben',
    description: 'adult man with short dark hair, a blue shirt and dark trousers',
    group: 'People',
    color: '#3f7cc4',
    voice: 'am_michael',
    faceHeight: faceAt(ADULT, 0.115 * 0.9),
    keywords: ['man', 'dad', 'father', 'boss', 'teacher', 'doctor'],
    build: (color, outfit) =>
      human({ skin: '#c68863', hair: '#2b1d14', hairStyle: 'short', collar: true, pants: '#2f3a4d', shoes: '#3a2a22' }, color, outfit).finish(),
  },
  {
    id: 'maya',
    name: 'Maya',
    description: 'adult woman with long black hair, a pink top and a skirt',
    group: 'People',
    color: '#d0546e',
    voice: 'af_bella',
    faceHeight: faceAt(ADULT, 0.115 * 0.9),
    keywords: ['woman', 'mom', 'mother', 'lady', 'girlfriend'],
    build: (color, outfit) =>
      human({ female: true, skin: '#8d5a3b', hair: '#1b1310', hairStyle: 'long', pants: '#000', skirt: true, shoes: '#5b2333' }, color, outfit).finish(),
  },
  {
    id: 'leo',
    name: 'Leo',
    description: 'young boy with a red cap, a green shirt and shorts',
    group: 'People',
    color: '#46a36b',
    voice: 'am_puck',
    faceHeight: faceAt(CHILD, 0.13 * 0.9),
    keywords: ['boy', 'son', 'kid', 'brother'],
    build: (color, outfit) =>
      human(
        { child: true, skin: '#f0c8a0', hair: '#8a5a2b', hairStyle: 'short', cap: '#d9453b', pants: '#3d5a8a', shorts: true, shoes: '#eeeeee', iris: '#3d6fa8' },
        color,
        outfit,
      ).finish(),
  },
  {
    id: 'zoe',
    name: 'Zoe',
    description: 'young girl with pigtails, an orange top and a skirt',
    group: 'People',
    color: '#f2a93b',
    voice: 'af_sky',
    faceHeight: faceAt(CHILD, 0.13 * 0.9),
    keywords: ['girl', 'daughter', 'sister'],
    build: (color, outfit) =>
      human({ child: true, female: true, skin: '#a8704a', hair: '#24160e', hairStyle: 'pigtails', pants: '#000', skirt: true, shoes: '#d14e7d' }, color, outfit).finish(),
  },
  {
    id: 'grandpa',
    name: 'Grandpa',
    description: 'old man, bald with a white beard and glasses',
    group: 'People',
    color: '#7a5a3a',
    voice: 'bm_george',
    faceHeight: faceAt(ADULT, 0.115 * 0.9),
    keywords: ['grandpa', 'grandfather', 'old man', 'grandad', 'granddad', 'professor', 'king'],
    build: (color, outfit) =>
      human(
        {
          skin: '#e3b897',
          hair: '#d9d9d9',
          hairStyle: 'balding',
          beard: '#ececec',
          glasses: true,
          longSleeves: true,
          pants: '#5b5b5b',
          shoes: '#2a2a2a',
          build: 1.12,
          iris: '#4b6b8a',
        },
        color,
        outfit,
      ).finish(),
  },
  {
    id: 'grandma',
    name: 'Grandma',
    description: 'old woman with white hair in a bun and glasses',
    group: 'People',
    color: '#8a6bb8',
    voice: 'bf_alice',
    faceHeight: faceAt(ADULT, 0.115 * 0.9),
    keywords: ['grandma', 'grandmother', 'granny', 'old woman', 'nana', 'queen'],
    build: (color, outfit) =>
      human(
        { female: true, skin: '#f0cfb4', hair: '#e6e6e6', hairStyle: 'bun', glasses: true, longSleeves: true, pants: '#000', skirt: true, shoes: '#5a4a6a' },
        color,
        outfit,
      ).finish(),
  },
  {
    id: 'omar',
    name: 'Omar',
    description: 'adult man with curly black hair, a short beard, an olive shirt and jeans',
    group: 'People',
    color: '#6b7a3a',
    voice: 'am_adam',
    faceHeight: faceAt(ADULT, 0.115 * 0.9),
    keywords: ['uncle', 'farmer', 'baker', 'shopkeeper'],
    build: (color, outfit) => human({ skin: '#9a6a48', hair: '#17110d', hairStyle: 'curly', beard: '#17110d', pants: '#3b5578', shoes: '#4a3526', build: 1.05 }, color, outfit).finish(),
  },
  {
    id: 'priya',
    name: 'Priya',
    description: 'adult woman with a black ponytail, a teal top and trousers',
    group: 'People',
    color: '#2a9d8f',
    voice: 'af_sarah',
    faceHeight: faceAt(ADULT, 0.115 * 0.9),
    keywords: ['aunt', 'auntie', 'scientist', 'nurse'],
    build: (color, outfit) => human({ female: true, skin: '#b07a52', hair: '#120c0a', hairStyle: 'ponytail', pants: '#2d2d3a', shoes: '#2a2a2a', longSleeves: true }, color, outfit).finish(),
  },
  {
    id: 'kenji',
    name: 'Kenji',
    description: 'adult man with neat black hair, glasses, a grey collared shirt and khaki trousers',
    group: 'People',
    color: '#8a9099',
    voice: 'am_eric',
    faceHeight: faceAt(ADULT, 0.115 * 0.9),
    keywords: ['engineer', 'reporter', 'driver', 'waiter'],
    build: (color, outfit) => human({ skin: '#e0b48e', hair: '#141414', hairStyle: 'short', glasses: true, collar: true, pants: '#a8916a', shoes: '#3a2a1e', build: 0.96 }, color, outfit).finish(),
  },
  {
    id: 'sofia',
    name: 'Sofia',
    description: 'adult woman with a brown bob haircut and a red dress',
    group: 'People',
    color: '#c43a3a',
    voice: 'bf_emma',
    faceHeight: faceAt(ADULT, 0.115 * 0.9),
    keywords: ['singer', 'artist', 'dancer', 'princess'],
    build: (color, outfit) => human({ female: true, skin: '#e8bf9e', hair: '#5a3520', hairStyle: 'bob', pants: '#000', skirt: true, shoes: '#3a1c1c', iris: '#4f7a4a' }, color, outfit).finish(),
  },
  {
    id: 'amara',
    name: 'Amara',
    description: 'adult woman with curly black hair, a yellow top and blue jeans',
    group: 'People',
    color: '#e0b030',
    voice: 'af_nova',
    faceHeight: faceAt(ADULT, 0.115 * 0.9),
    keywords: ['coach', 'neighbour', 'neighbor', 'friend'],
    build: (color, outfit) => human({ female: true, skin: '#6b4430', hair: '#120c09', hairStyle: 'curly', pants: '#35507e', shoes: '#f2f2f2' }, color, outfit).finish(),
  },
  {
    id: 'dan',
    name: 'Dan',
    description: 'adult man in a navy uniform and cap, like a police officer or pilot',
    group: 'People',
    color: '#2c3e66',
    voice: 'am_onyx',
    faceHeight: faceAt(ADULT, 0.115 * 0.9),
    keywords: ['police', 'policeman', 'officer', 'guard', 'pilot', 'captain', 'postman', 'mailman'],
    build: (color, outfit) => human({ skin: '#d9a47c', hair: '#3a2716', hairStyle: 'short', cap: '#1f2b47', collar: true, longSleeves: true, pants: '#1f2b47', shoes: '#151515', build: 1.08 }, color, outfit).finish(),
  },
  {
    id: 'max',
    name: 'Max',
    description: 'young boy with curly ginger hair, an orange T-shirt and jeans',
    group: 'People',
    color: '#e8742c',
    voice: 'am_echo',
    faceHeight: faceAt(CHILD, 0.13 * 0.9),
    keywords: ['nephew', 'student', 'pupil', 'teen', 'teenager'],
    build: (color, outfit) => human({ child: true, skin: '#f2cdb0', hair: '#b5582a', hairStyle: 'curly', pants: '#3a5788', shoes: '#2f6fd6', iris: '#4f7a4a' }, color, outfit).finish(),
  },
  {
    id: 'lily',
    name: 'Lily',
    description: 'young girl with a blonde ponytail, a purple top and a skirt',
    group: 'People',
    color: '#8e5cc2',
    voice: 'af_river',
    faceHeight: faceAt(CHILD, 0.13 * 0.9),
    keywords: ['niece', 'granddaughter', 'little girl'],
    build: (color, outfit) => human({ child: true, female: true, skin: '#f5d6bd', hair: '#e0b45c', hairStyle: 'ponytail', pants: '#000', skirt: true, shoes: '#f2f2f2', iris: '#3d6fa8' }, color, outfit).finish(),
  },
  {
    id: 'isla',
    name: 'Isla',
    description: 'young woman with a long platinum braid, an icy blue gown, a pale blue cape and a silver necklace: a snow princess',
    group: 'People',
    color: '#8fd0f0',
    voice: 'af_bella',
    faceHeight: faceAt(ADULT, 0.115 * 0.9),
    keywords: ['princess', 'queen', 'ice princess', 'snow queen', 'snow princess'],
    build: (color, outfit) =>
      human({ female: true, skin: '#f3d9c8', hair: '#ecd79a', hairStyle: 'braid', pants: '#000', skirt: true, longSleeves: true, shoes: '#bfe6ff', iris: '#4a8fd1', cape: '#cdeefe', necklace: '#d9e2ea', earrings: '#d9e2ea' }, color, outfit).finish(),
  },
  {
    id: 'wren',
    name: 'Wren',
    description: 'cheerful girl with red pigtails, a green top, brown trousers, boots and a striped scarf: an adventurer',
    group: 'People',
    color: '#3f8f5a',
    voice: 'af_sky',
    faceHeight: faceAt(CHILD, 0.13 * 0.9),
    keywords: ['adventurer', 'explorer', 'sister', 'tomboy'],
    build: (color, outfit) =>
      human({ child: true, female: true, skin: '#f5d6bd', hair: '#b8442a', hairStyle: 'pigtails', pants: '#6b4a2c', shoes: '#4a3424', boots: true, scarf: '#e8a33a', iris: '#3d7a4a', longSleeves: true }, color, outfit).finish(),
  },
  {
    id: 'duck',
    sound: 'quack',
    name: 'Duck',
    description: 'small yellow cartoon duck that walks on two feet',
    group: 'Animals',
    color: '#f6d23c',
    voice: 'af_nicole',
    pitch: 1.18,
    faceHeight: faceAt(DUCK, 0.16 * 0.85),
    keywords: ['duck', 'duckling'],
    build: (color) => bird({ p: DUCK, belly: '#fbe58a', beak: '#f39a2b', legs: '#f39a2b', headR: 0.16 }, color).finish(),
  },
  {
    id: 'pelican',
    sound: 'squawk',
    name: 'Pelican',
    description: 'white cartoon pelican with a long beak and a throat pouch',
    group: 'Animals',
    color: '#eeeae0',
    voice: 'bm_lewis',
    pitch: 1.06,
    faceHeight: faceAt(PELICAN, 0.11 * 0.85),
    keywords: ['pelican'],
    build: (color) =>
      bird(
        {
          p: PELICAN,
          belly: '#f7f5ef',
          beak: '#f0b04a',
          legs: '#c99a72',
          wing: '#a3a9b0',
          wingTip: '#3b3f45',
          headR: 0.11,
          long: { length: 0.4, pouch: '#e8894a', crest: '#f3e2a8' },
        },
        color,
      ).finish(),
  },
  {
    id: 'teddy',
    name: 'Teddy bear',
    description: 'cuddly brown toy teddy bear that walks upright like a person',
    group: 'Animals',
    color: '#a8743f',
    voice: 'af_bella',
    pitch: 1.12,
    sound: 'squeak',
    talks: true,
    faceHeight: faceAt(CRITTER, 0.17 * 0.9),
    keywords: ['teddy bear', 'teddy', 'toy bear'],
    build: (color) => critter({ light: '#e6c89c', ears: 'bear', iris: '#2b1b12', build: 1.25, headR: 0.17 }, color).finish(),
  },
  {
    id: 'penguin',
    sound: 'squawk',
    name: 'Penguin',
    description: 'small black-and-white penguin that waddles upright on orange feet',
    group: 'Animals',
    color: '#24272e',
    voice: 'am_puck',
    pitch: 1.12,
    faceHeight: faceAt(DUCK, 0.14 * 0.85) + 0.08,
    keywords: ['penguin'],
    build: (color) => bird({ p: DUCK, belly: '#f4f4f0', beak: '#f39a2b', legs: '#f39a2b', wing: '#1c1e24', headR: 0.14, upright: true }, color).finish(),
  },
  {
    id: 'snowman',
    name: 'Snowman',
    description: 'friendly talking snowman with twig arms, a carrot nose, a blue woolly hat and a red scarf',
    group: 'Fantasy',
    color: '#f4f7fb',
    voice: 'am_puck',
    pitch: 1.08,
    talks: true,
    faceHeight: faceAt(SNOW, 0.17 * 0.85),
    keywords: ['snowman', 'snow man', 'frosty'],
    build: (color) => snowman(color).finish(),
  },
  fourLegged('dog', 'Dog', 'brown dog with floppy ears and a wagging tail', '#b5824f', ['dog', 'puppy', 'doggy', 'pup', 'hound'], 'bark', 'am_adam'),
  fourLegged('cat', 'Cat', 'small orange tabby cat with whiskers', '#e8964a', ['cat', 'kitty', 'kitten'], 'meow', 'af_nova', 1.12),
  fourLegged('bear', 'Bear', 'big brown bear', '#8a5a3c', ['bear', 'grizzly'], 'growl', 'bm_daniel', 0.88),
  fourLegged('fox', 'Fox', 'orange fox with a bushy white-tipped tail and dark socks', '#d9702c', ['fox'], 'yip', 'af_sky', 1.08),
  fourLegged('wolf', 'Wolf', 'grey wolf with a bushy tail', '#8c8a86', ['wolf'], 'howl', 'am_michael', 0.92),
  fourLegged('lion', 'Lion', 'golden lion with a big shaggy mane', '#d4a15a', ['lion', 'king of the jungle'], 'roar', 'am_onyx', 0.85),
  fourLegged('tiger', 'Tiger', 'orange tiger with black stripes', '#e08a34', ['tiger'], 'roar', 'bm_george', 0.9),
  fourLegged('horse', 'Horse', 'tall brown horse with a dark mane and tail', '#8a5634', ['horse', 'pony', 'stallion', 'mare'], 'neigh', 'bm_lewis', 0.95),
  fourLegged('zebra', 'Zebra', 'striped black-and-white zebra', '#f2efe8', ['zebra'], 'neigh', 'am_eric', 1),
  fourLegged('cow', 'Cow', 'black-and-white spotted cow with small horns', '#d6d1c6', ['cow', 'bull', 'calf', 'cattle'], 'moo', 'bf_emma', 0.88),
  fourLegged('pig', 'Pig', 'round pink pig with a curly tail', '#f0a9a9', ['pig', 'piglet', 'hog'], 'oink', 'af_bella', 1.05),
  fourLegged('sheep', 'Sheep', 'fluffy white sheep with a dark face', '#f4f0e6', ['sheep', 'lamb', 'ewe', 'ram'], 'baa', 'af_nicole', 1.1),
  fourLegged('goat', 'Goat', 'brown goat with curved horns', '#9a7350', ['goat', 'billy goat'], 'baa', 'am_echo', 1.05),
  fourLegged('deer', 'Deer', 'slim brown deer with antlers', '#a8744a', ['deer', 'stag', 'fawn'], 'bleat', 'af_heart', 1.05),
  fourLegged('reindeer', 'Reindeer', 'sturdy brown reindeer with big antlers and a pale ruff', '#7a5638', ['reindeer', 'caribou'], 'bleat', 'am_fenrir', 0.95),
  fourLegged('hippo', 'Hippo', 'big round grey-pink hippo with a huge muzzle', '#8f7f86', ['hippo', 'hippopotamus'], 'grunt', 'bf_alice', 0.9),
  fourLegged('lemur', 'Lemur', 'grey ring-tailed lemur with big orange eyes and a long striped tail', '#9a9894', ['lemur'], 'yip', 'am_puck', 1.15),
  fourLegged('rabbit', 'Rabbit', 'small white rabbit with long ears', '#f2ede6', ['rabbit', 'bunny', 'hare'], 'squeak', 'af_sky', 1.2),
  fourLegged('elephant', 'Elephant', 'big grey elephant with a long trunk, big ears and tusks', '#9c9a98', ['elephant'], 'trumpet', 'bm_daniel', 0.8),
  fourLegged('giraffe', 'Giraffe', 'very tall spotted giraffe with a long neck', '#e8b45c', ['giraffe'], 'hum', 'bf_isabella', 0.95),
  {
    id: 'trex',
    sound: 'roar',
    name: 'T. rex',
    description: 'big green Tyrannosaurus rex with a huge toothy jaw and tiny arms, walks on two legs',
    group: 'Dinosaurs',
    color: '#5f8f3e',
    voice: 'am_onyx',
    pitch: 0.8,
    faceHeight: DINO_FACES.trex.height,
    faceForward: DINO_FACES.trex.forward,
    bulk: 0.9,
    keywords: ['t rex', 'trex', 'tyrannosaurus', 'dinosaur', 'dino'],
    build: (color) => tyrannosaurus(color).finish(),
  },
  {
    id: 'raptor',
    sound: 'screech',
    name: 'Raptor',
    description: 'quick orange Velociraptor with feathers and sickle claws, walks on two legs',
    group: 'Dinosaurs',
    color: '#c98a3c',
    voice: 'am_echo',
    pitch: 1.06,
    faceHeight: DINO_FACES.raptor.height,
    faceForward: DINO_FACES.raptor.forward,
    bulk: 0.35,
    keywords: ['raptor', 'velociraptor'],
    build: (color) => velociraptor(color).finish(),
  },
  {
    id: 'triceratops',
    sound: 'bellow',
    name: 'Triceratops',
    description: 'blue Triceratops with three horns and a big frill, walks on four legs',
    group: 'Dinosaurs',
    color: '#5f84a8',
    voice: 'am_eric',
    pitch: 0.9,
    faceHeight: DINO_FACES.triceratops.height,
    faceForward: DINO_FACES.triceratops.forward,
    bulk: 0.7,
    body: 'quadruped',
    keywords: ['triceratops', 'trike'],
    build: (color) => triceratops(color).finish(),
  },
  {
    id: 'stegosaurus',
    sound: 'grunt',
    name: 'Stegosaurus',
    description: 'olive Stegosaurus with plates along its back and a spiked tail, walks on four legs',
    group: 'Dinosaurs',
    color: '#7f9a46',
    voice: 'am_liam',
    pitch: 0.92,
    faceHeight: DINO_FACES.stegosaurus.height,
    faceForward: DINO_FACES.stegosaurus.forward,
    bulk: 0.8,
    body: 'quadruped',
    keywords: ['stegosaurus', 'stego'],
    build: (color) => stegosaurus(color).finish(),
  },
  {
    id: 'brachiosaurus',
    sound: 'hum',
    name: 'Brachiosaurus',
    description: 'very tall, gentle long-necked Brachiosaurus, walks on four legs',
    group: 'Dinosaurs',
    color: '#7aa095',
    voice: 'bf_emma',
    pitch: 0.86,
    faceHeight: DINO_FACES.brachiosaurus.height,
    faceForward: DINO_FACES.brachiosaurus.forward,
    bulk: 1.0,
    body: 'quadruped',
    keywords: ['brachiosaurus', 'long neck', 'longneck', 'sauropod', 'brontosaurus', 'diplodocus'],
    build: (color) => brachiosaurus(color).finish(),
  },
  {
    id: 'pteranodon',
    sound: 'screech',
    name: 'Pteranodon',
    description: 'rust-red flying reptile with leathery wings and a crested beak, stands on two legs',
    group: 'Dinosaurs',
    color: '#b4643f',
    voice: 'af_nova',
    pitch: 1.12,
    faceHeight: DINO_FACES.pteranodon.height,
    faceForward: DINO_FACES.pteranodon.forward,
    bulk: 0.4,
    keywords: ['pteranodon', 'pterodactyl', 'pterosaur'],
    build: (color) => pteranodon(color).finish(),
  },
];

/**
 * What a character is, for planning, cameras, sounds and stories: its built-in look, or for an
 * imported model the look it stands in for (an animal it was rigged as, else the Mannequin, a
 * person), measured to the model's own face.
 */
export function characterLook(c: CharacterEntity): CharacterLook {
  if (c.source.type !== 'vrm') return getLook(lookIdOf(c));
  const { like, face } = c.source;
  const base = getLook(like ?? MANNEQUIN_LOOK);
  if (!face) return base;
  return { ...base, faceHeight: face[0], faceForward: face[1] > 0.05 ? face[1] : undefined, bulk: base.body === 'quadruped' ? Math.max(0, face[1] - 0.3) : base.bulk };
}

/** The built-in animals that walk on four legs, which an imported four-legged model can stand in for. */
export const FOUR_LEGGED_LOOKS = (): CharacterLook[] => CHARACTER_LOOKS.filter((l) => l.body === 'quadruped' && l.group === 'Animals');

/** The four-legged animal a model's file name suggests ("shiba.glb" is a dog), a dog if none. */
export function animalForName(fileName: string): string {
  const words = fileName.replace(/\.[a-z0-9]+$/i, '').replace(/[^a-zA-Z]+/g, ' ');
  const found = matchLook(words);
  return found && getLook(found).body === 'quadruped' ? found : 'dog';
}

export function getLook(id: string): CharacterLook {
  const drawn = drawnLooks.get(id);
  if (drawn) return drawn;
  if (id.startsWith(MODEL_LOOK)) {
    const model = modelLooks.get(id.slice(MODEL_LOOK.length));
    return getLook(model?.like ?? (model?.body === 'quadruped' ? 'dog' : MANNEQUIN_LOOK));
  }
  return CHARACTER_LOOKS.find((l) => l.id === id) ?? CHARACTER_LOOKS[0];
}

/**
 * A script can cast one of the user's own imported models: its look id is "model:" and the file's id.
 * Planning and sound treat it as the built-in look it stands in for (an animal for a four-legged
 * model, a plain figure for a person), as for an imported character already in the scene.
 */
export const MODEL_LOOK = 'model:';
/** The user's drawn (2D) characters, as looks with ids "image:<file id>". */
const drawnLooks = new Map<string, CharacterLook>();

export function setDrawnLooks(looks: CharacterLook[]) {
  drawnLooks.clear();
  for (const look of looks) drawnLooks.set(look.id, look);
}
const modelLooks = new Map<string, { like?: string; body?: 'person' | 'quadruped' }>();

/** What is known about the user's imported models, so "model:<id>" looks resolve. */
export function setModelLooks(models: { assetId: string; like?: string; body?: 'person' | 'quadruped' }[]) {
  modelLooks.clear();
  for (const m of models) modelLooks.set(m.assetId, { like: m.like, body: m.body });
}

/** The file id of a "model:<id>" look, if it is one. */
export const modelAssetOf = (lookId: string | undefined): string | undefined =>
  lookId?.startsWith(MODEL_LOOK) ? lookId.slice(MODEL_LOOK.length) : undefined;

/**
 * The look a description asks for, such as "a duck", "old man" or "girl"; with `byName`, a look's
 * own name ("Zoe", "Bear") counts too. Undefined if nothing fits.
 */
export function matchLook(description: string, byName = true): string | undefined {
  const words = ` ${description.toLowerCase().replace(/[^a-z]+/g, ' ')} `;
  const has = (k: string) => words.includes(` ${k} `);
  // Longer phrases first, so "old man" means Grandpa rather than "man".
  const all = CHARACTER_LOOKS.flatMap((l) => [...l.keywords, ...(byName ? [l.name.toLowerCase()] : [])].map((k) => ({ k, id: l.id })));
  return all.sort((a, b) => b.k.length - a.k.length).find(({ k }) => has(k))?.id;
}

/** People in the order Script mode hands them out, so a cast gets varied, distinct looks. */
const PEOPLE_ORDER = ['ben', 'maya', 'leo', 'zoe', 'omar', 'priya', 'grandpa', 'grandma', 'kenji', 'sofia', 'max', 'lily', 'amara', 'dan', 'wren', 'isla'];

/**
 * A look for a character named in a script: one whose keywords appear in the name ("Duck",
 * "Grandpa Joe", "Pelican Pete"), else the next person not already taken.
 */
export function guessLook(name: string, taken: Iterable<string> = []): string {
  const match = matchLook(name, false);
  if (match) return match;
  const used = new Set(taken);
  return PEOPLE_ORDER.find((id) => !used.has(id)) ?? PEOPLE_ORDER[used.size % PEOPLE_ORDER.length];
}
