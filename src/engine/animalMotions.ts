import type { MotionDef, MotionPose } from './motions';
import type { HumanBone, Vec3 } from './types';

/*
 * What four-legged animals do. Every motion of the library has an animal version of the same length,
 * so a script plans the same way for a dog as for a person: "wave" wags the tail and lifts a paw,
 * "handshake" offers a paw, "bow" is a play bow, "sit" sits on the haunches, "pick up" picks things
 * up with the mouth. There are also things only animals do: sniff, lie down, beg, howl and graze.
 *
 * Conventions: at rest all four legs hang straight down with no rotation. The arm bones are the front
 * legs. As for people, X swings a leg forward when negative, and positive X on the lower bone bends it
 * (the foot goes back). Positive X on the spine, neck or head dips the front end or the nose.
 * Hip offsets are in metres for a body with hips at 0.95 m and scale with the animal.
 */

type Bones = Partial<Record<HumanBone, Vec3>>;

const q = (time: number, bones: Bones = {}, hips: Vec3 = [0, 0, 0]): MotionPose => ({ time, bones, hips });

const x = (deg: number): Vec3 => [deg, 0, 0];

/** One leg's angles, from the top down. */
const hind = (side: 'left' | 'right', thigh: number, shin: number, foot: number): Bones => ({
  [`${side}UpperLeg`]: x(thigh),
  [`${side}LowerLeg`]: x(shin),
  [`${side}Foot`]: x(foot),
});
const front = (side: 'left' | 'right', upper: number, lower: number, paw: number): Bones => ({
  [`${side}UpperArm`]: x(upper),
  [`${side}LowerArm`]: x(lower),
  [`${side}Hand`]: x(paw),
});

// Leg phases of a walk.
const H_FWD = [-22, 10, -6] as const;
const H_BACK = [18, 18, 10] as const;
const H_LIFT = [-4, 48, 18] as const;
const H_UNDER = [0, 8, 0] as const;
const F_FWD = [-24, 2, -6] as const;
const F_BACK = [16, 10, 14] as const;
const F_LIFT = [-10, 58, 22] as const;
const F_UNDER = [0, 4, 0] as const;

type Phase = readonly [number, number, number];
/** A diagonal pair (left hind with right front) and the other pair, each in a phase. */
const trot = (a: [Phase, Phase], b: [Phase, Phase]): Bones => ({
  ...hind('left', ...a[0]),
  ...front('right', ...a[1]),
  ...hind('right', ...b[0]),
  ...front('left', ...b[1]),
});

// Sitting on the haunches: the back slopes up, the hind legs fold under, the front legs stay straight.
const SIT_TILT = -32;
const SIT: Bones = {
  hips: x(SIT_TILT),
  ...hind('left', -48, 105, -55),
  ...hind('right', -48, 105, -55),
  ...front('left', -SIT_TILT + 4, 0, 0),
  ...front('right', -SIT_TILT + 4, 0, 0),
  neck: x(-6),
  head: x(16),
};
const SIT_HIPS: Vec3 = [0, -0.36, 0.12];

// Lying down: everything folds, the front paws stretch out in front.
const LIE: Bones = {
  ...hind('left', -62, 128, -60),
  ...hind('right', -62, 128, -60),
  ...front('left', -78, -8, 88),
  ...front('right', -78, -8, 88),
  neck: x(-12),
  head: x(20),
};
const LIE_HIPS: Vec3 = [0, -0.5, 0];

/** Each motion of the library as an animal does it, with times as fractions of the human clip's length. */
const ANIMAL: Record<string, { poses: MotionPose[]; upper?: boolean }> = {
  stand: { poses: [q(0), q(1)] },
  idle: { poses: [q(0), q(0.5, { neck: x(-3), head: [3, 6, 2] }), q(1)] },
  talk: {
    upper: true,
    poses: [
      q(0, { head: x(2) }),
      q(0.25, { neck: [-4, 3, 0], head: [-6, 6, 4] }),
      q(0.5, { head: [4, -3, 0] }),
      q(0.75, { neck: [-3, -3, 0], head: [-5, -6, -4] }),
      q(1, { head: x(2) }),
    ],
  },
  'look-around': {
    upper: true,
    poses: [q(0), q(0.25, { neck: [0, 18, 0], head: [-4, 20, 0] }), q(0.5, { head: x(-6) }), q(0.75, { neck: [0, -18, 0], head: [-4, -20, 0] }), q(1)],
  },
  walk: {
    poses: [
      q(0, { ...trot([H_FWD, F_FWD], [H_BACK, F_BACK]), head: x(-1) }, [0, -0.006, 0]),
      q(0.25, { ...trot([H_UNDER, F_UNDER], [H_LIFT, F_LIFT]), head: x(1) }, [0, 0.008, 0]),
      q(0.5, { ...trot([H_BACK, F_BACK], [H_FWD, F_FWD]), head: x(-1) }, [0, -0.006, 0]),
      q(0.75, { ...trot([H_LIFT, F_LIFT], [H_UNDER, F_UNDER]), head: x(1) }, [0, 0.008, 0]),
      q(1, { ...trot([H_FWD, F_FWD], [H_BACK, F_BACK]), head: x(-1) }, [0, -0.006, 0]),
    ],
  },
  // A bounding gallop: the back legs push together, the body stretches, the front legs reach, then it gathers.
  run: {
    poses: [
      q(0, { ...hind('left', 38, 8, 12), ...hind('right', 32, 12, 14), ...front('left', -48, 0, -12), ...front('right', -40, 4, -8), spine: x(-5), head: x(-6) }, [0, 0.05, 0]),
      q(0.25, { ...hind('left', 0, 30, 10), ...hind('right', 6, 26, 8), ...front('left', -12, 20, 4), ...front('right', -4, 14, 4), spine: x(0), head: x(-2) }, [0, 0.07, 0]),
      q(0.5, { ...hind('left', -42, 36, -18), ...hind('right', -36, 40, -14), ...front('left', 34, 34, 22), ...front('right', 28, 40, 24), spine: x(8), head: x(4) }, [0, -0.02, 0]),
      q(0.75, { ...hind('left', -6, 20, -4), ...hind('right', 0, 24, 0), ...front('left', 10, 50, 26), ...front('right', 16, 44, 24), spine: x(3), head: x(0) }, [0, 0.01, 0]),
      q(1, { ...hind('left', 38, 8, 12), ...hind('right', 32, 12, 14), ...front('left', -48, 0, -12), ...front('right', -40, 4, -8), spine: x(-5), head: x(-6) }, [0, 0.05, 0]),
    ],
  },
  jump: {
    poses: [
      q(0),
      q(0.22, { ...hind('left', -28, 55, -28), ...hind('right', -28, 55, -28), ...front('left', -6, 42, -12), ...front('right', -6, 42, -12), head: x(6) }, [0, -0.1, 0]),
      q(0.42, { ...hind('left', 42, 6, 20), ...hind('right', 42, 6, 20), ...front('left', -55, 0, -14), ...front('right', -55, 0, -14), spine: x(-8), head: x(-12) }, [0, 0.24, 0]),
      q(0.65, { ...hind('left', -30, 55, -10), ...hind('right', -30, 55, -10), ...front('left', -30, 70, 20), ...front('right', -30, 70, 20), head: x(-4) }, [0, 0.3, 0]),
      q(0.85, { ...hind('left', -12, 28, -8), ...hind('right', -12, 28, -8), ...front('left', -6, 18, -4), ...front('right', -6, 18, -4), head: x(8) }, [0, -0.05, 0]),
      q(1),
    ],
  },
  // A lifted paw and a happy tilt of the head (the tail wags by itself).
  wave: {
    upper: true,
    poses: [
      q(0, { ...front('right', -30, 55, 15), head: [-4, 0, 8] }),
      q(0.25, { ...front('right', -42, 75, 25), head: [-6, 0, 2] }),
      q(0.5, { ...front('right', -30, 55, 15), head: [-4, 0, -6] }),
      q(0.75, { ...front('right', -42, 75, 25), head: [-6, 0, 2] }),
      q(1, { ...front('right', -30, 55, 15), head: [-4, 0, 8] }),
    ],
  },
  // An excited little prance on the front paws.
  clap: {
    upper: true,
    poses: [q(0, { ...front('left', -16, 38, 12), head: x(-6) }), q(0.5, { ...front('right', -16, 38, 12), head: x(-8) }), q(1, { ...front('left', -16, 38, 12), head: x(-6) })],
  },
  // A pointer's stance: nose out, one front paw lifted.
  point: { upper: true, poses: [q(0), q(0.5, { neck: x(-4) }), q(1, { neck: x(-8), head: x(-2), ...front('right', -34, 96, 30) })] },
  nod: { upper: true, poses: [q(0), q(0.25, { head: x(16) }), q(0.5, { head: x(-4) }), q(0.75, { head: x(13) }), q(1)] },
  'shake-head': {
    upper: true,
    poses: [q(0), q(0.25, { neck: [0, 6, 0], head: [0, 22, 0] }), q(0.5, { neck: [0, -6, 0], head: [0, -22, 0] }), q(0.75, { neck: [0, 5, 0], head: [0, 18, 0] }), q(1)],
  },
  // A play bow: the chest goes down to the front paws, the rear stays up.
  bow: {
    upper: true,
    poses: [
      q(0),
      q(0.33, { spine: x(16), chest: x(10), ...front('left', -62, -30, 64), ...front('right', -62, -30, 64), neck: x(-18), head: x(-14) }),
      q(0.75, { spine: x(16), chest: x(10), ...front('left', -62, -30, 64), ...front('right', -62, -30, 64), neck: x(-20), head: x(-10) }),
      q(1),
    ],
  },
  // A nudge with the nose.
  give: { upper: true, poses: [q(0), q(0.36, { neck: x(18), head: x(12) }), q(0.64, { neck: x(20), head: x(16) }), q(1)] },
  // Nuzzling: a cheek rubbed one way and then the other.
  hug: {
    upper: true,
    poses: [q(0), q(0.25, { neck: [8, 15, 0], head: [5, 20, 15] }), q(0.58, { neck: [8, 12, 0], head: [8, 15, -10] }), q(1)],
  },
  // Offering a paw to shake.
  handshake: {
    upper: true,
    poses: [
      q(0),
      q(0.22, { ...front('right', -55, 38, -10), head: [-4, 0, 6] }),
      q(0.44, { ...front('right', -62, 40, -10), head: [-4, 0, 6] }),
      q(0.61, { ...front('right', -52, 36, -10), head: [-4, 0, 6] }),
      q(0.78, { ...front('right', -60, 40, -10), head: [-4, 0, 6] }),
      q(1),
    ],
  },
  'high-five': {
    upper: true,
    poses: [q(0), q(0.3, { ...front('right', -95, 22, -20), head: x(-10) }), q(0.46, { ...front('right', -100, 18, -20), head: x(-12) }), q(0.7, { ...front('right', -88, 28, -10) }), q(1)],
  },
  // A toss of the head.
  throw: { upper: true, poses: [q(0), q(0.35, { neck: x(16), head: x(14) }), q(0.6, { neck: x(-16), head: x(-26) }), q(1)] },
  shrug: { upper: true, poses: [q(0), q(0.36, { head: [0, 0, 18], neck: [0, 0, 5] }), q(0.64, { head: [0, 0, 18], neck: [0, 0, 5] }), q(1)] },
  // Bouncing with joy.
  celebrate: {
    poses: [
      q(0, { head: x(-8) }),
      q(0.25, { ...front('left', -34, 46, 18), ...front('right', -34, 46, 18), ...hind('left', -12, 32, -8), ...hind('right', -12, 32, -8), head: x(-14), spine: x(-6) }, [0, 0.12, 0]),
      q(0.5, { head: x(-8) }),
      q(0.75, { ...front('left', -30, 42, 16), ...front('right', -30, 42, 16), ...hind('left', -10, 30, -6), ...hind('right', -10, 30, -6), head: x(-12), spine: x(-5) }, [0, 0.1, 0]),
      q(1, { head: x(-8) }),
    ],
  },
  sad: { upper: true, poses: [q(0), q(1, { neck: x(22), head: x(16) })] },
  angry: {
    upper: true,
    poses: [q(0), q(1, { spine: x(6), neck: x(14), head: x(4), leftUpperArm: [-4, 0, 9], rightUpperArm: [-4, 0, -9] })],
  },
  think: { upper: true, poses: [q(0), q(1, { head: [-5, 0, 20], neck: [0, 0, 6] })] },
  dance: {
    poses: [
      q(0),
      q(0.25, { ...front('left', -40, 52, 18), ...front('right', -40, 52, 18), spine: x(-12), head: [-12, 0, 10] }, [0, 0.08, 0]),
      q(0.5, { hips: [0, 14, 0], head: [0, -10, 0] }),
      q(0.75, { ...front('left', -40, 52, 18), ...front('right', -40, 52, 18), spine: x(-12), head: [-12, 0, -10] }, [0, 0.08, 0]),
      q(1),
    ],
  },
  // A buck: weight forward and a hind leg kicked back.
  kick: {
    poses: [q(0), q(0.4, { spine: x(8), neck: x(10), ...front('left', 8, 10, 0), ...front('right', 8, 10, 0), ...hind('right', 62, -10, 30) }, [0, 0.03, 0]), q(0.6, { spine: x(6), ...hind('right', 50, 0, 20) }), q(1)],
  },
  // Picking something up with the mouth.
  'pick-up': {
    poses: [
      q(0),
      q(0.43, { neck: x(46), head: x(30), ...front('left', 6, 18, -6), ...front('right', 6, 18, -6), ...hind('left', -6, 14, -6), ...hind('right', -6, 14, -6) }, [0, -0.04, 0]),
      q(0.64, { neck: x(44), head: x(26), ...front('left', 6, 18, -6), ...front('right', 6, 18, -6), ...hind('left', -6, 14, -6), ...hind('right', -6, 14, -6) }, [0, -0.04, 0]),
      q(1, { head: x(-4) }),
    ],
  },
  sit: { poses: [q(0), q(1, SIT, SIT_HIPS)] },
  drive: { poses: [q(0), q(1, SIT, SIT_HIPS)] },
  // Carrying something in the mouth: head up a little.
  hold: { upper: true, poses: [q(0), q(1, { head: x(-6) })] },
  'hold-both': { upper: true, poses: [q(0), q(1, { head: x(-6) })] },
  read: { upper: true, poses: [q(0), q(1, { neck: x(14), head: x(12) })] },

  // ── Only animals do these.
  sniff: {
    upper: true,
    poses: [q(0), q(0.3, { neck: x(42), head: x(26) }), q(0.45, { neck: x(42), head: x(32) }), q(0.6, { neck: x(42), head: x(24) }), q(0.75, { neck: x(42), head: x(30) }), q(1)],
  },
  'lie-down': { poses: [q(0), q(0.45, { ...SIT }, [0, -0.25, 0.06]), q(1, LIE, LIE_HIPS)] },
  beg: { poses: [q(0), q(0.5, SIT, SIT_HIPS), q(1, { ...SIT, hips: x(SIT_TILT - 22), ...front('left', -10, 95, 40), ...front('right', -10, 95, 40), head: x(4) }, [0, -0.3, 0.1])] },
  howl: { upper: true, poses: [q(0), q(0.25, { neck: x(-36), head: x(-42) }), q(0.8, { neck: x(-38), head: x(-46) }), q(1)] },
  graze: {
    upper: true,
    poses: [q(0), q(0.3, { neck: x(52), head: x(30) }), q(0.5, { neck: x(52), head: x(36) }), q(0.7, { neck: x(52), head: x(30) }), q(1)],
  },
};

/** Motions only animals have, with how long they take, and the human motion a person plays instead. */
export const ANIMAL_ONLY: { id: string; name: string; duration: number; loop: boolean; hold: boolean; person: string }[] = [
  { id: 'sniff', name: 'Sniff the ground', duration: 2, loop: true, hold: false, person: 'look-around' },
  { id: 'lie-down', name: 'Lie down', duration: 1.4, loop: false, hold: true, person: 'sit' },
  { id: 'beg', name: 'Beg (sit up)', duration: 1.2, loop: false, hold: true, person: 'clap' },
  { id: 'howl', name: 'Howl (nose up)', duration: 2.2, loop: false, hold: false, person: 'celebrate' },
  { id: 'graze', name: 'Graze (eat grass)', duration: 3, loop: true, hold: false, person: 'pick-up' },
];

/** The animal version of a motion, with the same length and looping as the person's. */
export function animalMotion(id: string, person: MotionDef | undefined): MotionDef | undefined {
  const own = ANIMAL[id];
  const only = ANIMAL_ONLY.find((m) => m.id === id);
  const base = person ?? (only && { id, name: only.name, category: 'Poses' as const, duration: only.duration, loop: only.loop, hold: only.hold, poses: [] });
  if (!base) return undefined;
  const clip = own ?? ANIMAL.idle;
  return {
    ...base,
    upper: clip.upper,
    poses: clip.poses.map((p) => ({ ...p, time: p.time * base.duration })),
  };
}
