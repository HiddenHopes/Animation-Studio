import { ANIMAL_ONLY, animalMotion } from './animalMotions';
import type { HumanBone, Vec3 } from './types';

/*
 * Built-in motion library, authored as key poses on the VRM humanoid skeleton.
 *
 * Conventions (VRM normalized rig): the character faces +Z, its left is +X, and the rest pose is a
 * T-pose where every bone rotation is zero. Rotations are Euler XYZ in degrees, relative to the parent.
 *   - Arms hang down at leftUpperArm z=-75 / rightUpperArm z=+75; X then swings them (negative = forward).
 *   - Legs swing forward with negative X; knees bend with positive X on the lower leg.
 *   - Elbows bend forward with leftLowerArm y<0 / rightLowerArm y>0.
 *   - Spine, chest and head lean forward with positive X.
 */

export type MotionCategory = 'Basic' | 'Locomotion' | 'Gestures' | 'Emotions' | 'Poses';
export const MOTION_CATEGORIES: MotionCategory[] = ['Basic', 'Locomotion', 'Gestures', 'Emotions', 'Poses'];

type Bones = Partial<Record<HumanBone, Vec3>>;

export interface MotionPose {
  time: number;
  bones: Bones;
  /** Hips offset from the rest position, in metres. */
  hips: Vec3;
}

export interface MotionDef {
  id: string;
  name: string;
  category: MotionCategory;
  duration: number;
  /** Loops for as long as the clip lasts. */
  loop: boolean;
  /** Ends in a pose meant to be held (sitting, pointing), so new clips get extra length to hold it. */
  hold: boolean;
  /** Moves only the upper body (a gesture), leaving the legs and hips to what is below: sitting or standing. */
  upper?: boolean;
  poses: MotionPose[];
}

const STAND: Bones = {
  leftUpperArm: [0, 0, -75],
  rightUpperArm: [0, 0, 75],
  leftLowerArm: [0, -10, 0],
  rightLowerArm: [0, 10, 0],
};

const pose = (time: number, bones: Bones = {}, hips: Vec3 = [0, 0, 0]): MotionPose => ({
  time,
  bones: { ...STAND, ...bones },
  hips,
});

/** Swaps left and right. Reflecting across the body's centre plane keeps X rotations and negates Y and Z. */
export function mirror(bones: Bones): Bones {
  const out: Bones = {};
  for (const [name, [x, y, z]] of Object.entries(bones) as [HumanBone, Vec3][]) {
    const swapped = name.startsWith('left')
      ? name.replace('left', 'right')
      : name.startsWith('right')
        ? name.replace('right', 'left')
        : name;
    out[swapped as HumanBone] = [x, -y, -z];
  }
  return out;
}

const WALK_CONTACT: Bones = {
  leftUpperLeg: [-25, 0, 0],
  leftLowerLeg: [5, 0, 0],
  rightUpperLeg: [20, 0, 0],
  rightLowerLeg: [25, 0, 0],
  rightFoot: [10, 0, 0],
  leftUpperArm: [20, 0, -75],
  rightUpperArm: [-20, 0, 75],
  chest: [0, -4, 0],
};
const WALK_PASS: Bones = {
  leftUpperLeg: [5, 0, 0],
  leftLowerLeg: [5, 0, 0],
  rightUpperLeg: [-15, 0, 0],
  rightLowerLeg: [50, 0, 0],
};

const RUN_CONTACT: Bones = {
  spine: [10, 0, 0],
  leftUpperLeg: [-45, 0, 0],
  leftLowerLeg: [20, 0, 0],
  rightUpperLeg: [30, 0, 0],
  rightLowerLeg: [80, 0, 0],
  rightFoot: [20, 0, 0],
  leftUpperArm: [35, 0, -75],
  leftLowerArm: [0, -80, 0],
  rightUpperArm: [-35, 0, 75],
  rightLowerArm: [0, 80, 0],
};
const RUN_PASS: Bones = {
  spine: [10, 0, 0],
  leftUpperLeg: [0, 0, 0],
  leftLowerLeg: [30, 0, 0],
  rightUpperLeg: [-30, 0, 0],
  rightLowerLeg: [100, 0, 0],
  leftLowerArm: [0, -80, 0],
  rightLowerArm: [0, 80, 0],
};

const CROUCH: Bones = {
  spine: [20, 0, 0],
  leftUpperLeg: [-45, 0, 0],
  rightUpperLeg: [-45, 0, 0],
  leftLowerLeg: [80, 0, 0],
  rightLowerLeg: [80, 0, 0],
  leftFoot: [-35, 0, 0],
  rightFoot: [-35, 0, 0],
  leftUpperArm: [40, 0, -70],
  rightUpperArm: [40, 0, 70],
};

const SIT: Bones = {
  spine: [-5, 0, 0],
  leftUpperLeg: [-90, 0, 0],
  rightUpperLeg: [-90, 0, 0],
  leftLowerLeg: [90, 0, 0],
  rightLowerLeg: [90, 0, 0],
  leftUpperArm: [-35, 0, -75],
  rightUpperArm: [-35, 0, 75],
  leftLowerArm: [0, -50, 0],
  rightLowerArm: [0, 50, 0],
};
const SEATED: Vec3 = [0, -0.42, 0];

const WAVE: Bones = { rightUpperArm: [0, 0, -20], rightLowerArm: [0, 0, -60], head: [0, 0, -5] };
const WAVE_OUT: Bones = { ...WAVE, rightLowerArm: [0, 0, -95] };
const CLAP_OPEN: Bones = {
  leftUpperArm: [0, -60, -30],
  rightUpperArm: [0, 60, 30],
  leftLowerArm: [0, -45, 0],
  rightLowerArm: [0, 45, 0],
};
const CLAP_SHUT: Bones = { ...CLAP_OPEN, leftLowerArm: [0, -80, 0], rightLowerArm: [0, 80, 0] };
const POINT: Bones = { rightUpperArm: [0, 80, 0], rightLowerArm: [0, 5, 0] };
const BOW: Bones = { spine: [25, 0, 0], chest: [15, 0, 0], head: [10, 0, 0] };
const SHRUG: Bones = {
  leftUpperArm: [0, 0, -60],
  rightUpperArm: [0, 0, 60],
  leftLowerArm: [0, -85, 0],
  rightLowerArm: [0, 85, 0],
  head: [0, 0, 8],
};
const ARMS_UP: Bones = { leftUpperArm: [0, 0, 70], rightUpperArm: [0, 0, -70] };
// Gentle: the acting layer adds beats in time with the voice on top of these.
const TALK_A: Bones = { rightUpperArm: [-8, 0, 72], rightLowerArm: [0, 28, 0], head: [-2, 4, 0] };
const TALK_B: Bones = { leftUpperArm: [-8, 0, -72], leftLowerArm: [0, -28, 0], head: [0, -4, 0] };
const DANCE_L: Bones = { leftUpperArm: [0, 0, 30], spine: [0, 0, 8] };
const REACH_DOWN: Bones = {
  spine: [35, 0, 0],
  chest: [15, 0, 0],
  head: [10, 0, 0],
  leftUpperLeg: [-50, 0, 0],
  rightUpperLeg: [-50, 0, 0],
  leftLowerLeg: [85, 0, 0],
  rightLowerLeg: [85, 0, 0],
  leftFoot: [-35, 0, 0],
  rightFoot: [-35, 0, 0],
  rightUpperArm: [0, 55, 60],
  rightLowerArm: [0, 10, 0],
  leftUpperArm: [0, -25, -70],
};
const GIVE: Bones = { rightUpperArm: [0, 65, 35], rightLowerArm: [0, 15, 0], chest: [6, 0, 0] };
const HUG: Bones = {
  chest: [6, 0, 0],
  leftUpperArm: [0, -70, -12],
  rightUpperArm: [0, 70, 12],
  leftLowerArm: [0, -75, 0],
  rightLowerArm: [0, 75, 0],
  head: [5, 0, 0],
};
const SHAKE_UP: Bones = { rightUpperArm: [0, 60, 42], rightLowerArm: [0, 30, 0] };
const SHAKE_DOWN: Bones = { rightUpperArm: [0, 60, 56], rightLowerArm: [0, 30, 0] };
const HIGH_FIVE_UP: Bones = { rightUpperArm: [0, 30, -40], rightLowerArm: [0, 0, -25] };
const HIGH_FIVE_HIT: Bones = { rightUpperArm: [0, 50, -32], rightLowerArm: [0, 0, -10], chest: [4, 8, 0] };
const THROW_BACK: Bones = { rightUpperArm: [0, -40, -30], rightLowerArm: [0, 0, -70], chest: [0, -15, 0], leftUpperArm: [0, -40, -60] };
const THROW_OUT: Bones = { rightUpperArm: [0, 70, -10], rightLowerArm: [0, 10, 0], chest: [6, 15, 0], leftUpperArm: [0, 0, -75] };
const KICK_BACK: Bones = { rightUpperLeg: [25, 0, 0], rightLowerLeg: [60, 0, 0], leftUpperArm: [-20, 0, -72], rightUpperArm: [20, 0, 72] };
const KICK_OUT: Bones = {
  spine: [-8, 0, 0],
  rightUpperLeg: [-75, 0, 0],
  rightLowerLeg: [5, 0, 0],
  rightFoot: [20, 0, 0],
  leftUpperArm: [-30, 0, -70],
  rightUpperArm: [30, 0, 70],
};

export const MOTIONS: MotionDef[] = [
  // Basic
  { id: 'stand', name: 'Stand', category: 'Basic', duration: 0.5, loop: false, hold: true, poses: [pose(0), pose(0.5)] },
  {
    id: 'idle',
    name: 'Idle (breathing)',
    category: 'Basic',
    duration: 4,
    loop: true,
    hold: false,
    poses: [
      pose(0),
      pose(2, { chest: [2, 0, 0], head: [-2, 3, 0], leftUpperArm: [0, 0, -73], rightUpperArm: [0, 0, 73] }),
      pose(4),
    ],
  },
  {
    id: 'talk',
    name: 'Talking gestures',
    category: 'Basic',
    upper: true,
    duration: 3,
    loop: true,
    hold: false,
    poses: [
      pose(0, { head: [3, 0, 0] }),
      pose(0.75, TALK_A),
      pose(1.5, { head: [4, -3, 0] }),
      pose(2.25, TALK_B),
      pose(3, { head: [3, 0, 0] }),
    ],
  },
  {
    id: 'look-around',
    name: 'Look around',
    category: 'Basic',
    upper: true,
    duration: 4,
    loop: true,
    hold: false,
    poses: [pose(0), pose(1, { head: [0, 40, 0] }), pose(2), pose(3, { head: [0, -40, 0] }), pose(4)],
  },

  // Locomotion
  {
    id: 'walk',
    name: 'Walk (in place)',
    category: 'Locomotion',
    duration: 1,
    loop: true,
    hold: false,
    poses: [
      pose(0, WALK_CONTACT),
      pose(0.25, WALK_PASS, [0, 0.02, 0]),
      pose(0.5, mirror(WALK_CONTACT)),
      pose(0.75, mirror(WALK_PASS), [0, 0.02, 0]),
      pose(1, WALK_CONTACT),
    ],
  },
  {
    id: 'run',
    name: 'Run (in place)',
    category: 'Locomotion',
    duration: 0.7,
    loop: true,
    hold: false,
    poses: [
      pose(0, RUN_CONTACT),
      pose(0.175, RUN_PASS, [0, 0.06, 0]),
      pose(0.35, mirror(RUN_CONTACT)),
      pose(0.525, mirror(RUN_PASS), [0, 0.06, 0]),
      pose(0.7, RUN_CONTACT),
    ],
  },
  {
    id: 'jump',
    name: 'Jump',
    category: 'Locomotion',
    duration: 1.3,
    loop: false,
    hold: false,
    poses: [
      pose(0),
      pose(0.3, CROUCH, [0, -0.2, 0]),
      pose(0.55, { leftUpperLeg: [-10, 0, 0], rightUpperLeg: [-10, 0, 0], leftLowerLeg: [15, 0, 0], rightLowerLeg: [15, 0, 0], leftFoot: [20, 0, 0], rightFoot: [20, 0, 0], ...ARMS_UP }, [0, 0.35, 0]),
      pose(0.8, { leftLowerLeg: [10, 0, 0], rightLowerLeg: [10, 0, 0] }, [0, 0.1, 0]),
      pose(0.95, { ...CROUCH, spine: [10, 0, 0] }, [0, -0.12, 0]),
      pose(1.3),
    ],
  },

  // Gestures
  {
    id: 'wave',
    name: 'Wave',
    category: 'Gestures',
    upper: true,
    duration: 1,
    loop: true,
    hold: false,
    poses: [pose(0, WAVE), pose(0.25, WAVE_OUT), pose(0.5, WAVE), pose(0.75, WAVE_OUT), pose(1, WAVE)],
  },
  {
    id: 'clap',
    name: 'Clap',
    category: 'Gestures',
    upper: true,
    duration: 0.6,
    loop: true,
    hold: false,
    poses: [pose(0, CLAP_OPEN), pose(0.3, CLAP_SHUT), pose(0.6, CLAP_OPEN)],
  },
  {
    id: 'point',
    name: 'Point forward',
    category: 'Gestures',
    upper: true,
    duration: 1,
    loop: false,
    hold: true,
    poses: [pose(0), pose(0.4, POINT), pose(1, POINT)],
  },
  {
    id: 'nod',
    name: 'Nod (yes)',
    category: 'Gestures',
    upper: true,
    duration: 1.2,
    loop: false,
    hold: false,
    poses: [pose(0), pose(0.3, { head: [15, 0, 0] }), pose(0.6), pose(0.9, { head: [15, 0, 0] }), pose(1.2)],
  },
  {
    id: 'shake-head',
    name: 'Shake head (no)',
    category: 'Gestures',
    upper: true,
    duration: 1.2,
    loop: false,
    hold: false,
    poses: [pose(0), pose(0.3, { head: [0, 25, 0] }), pose(0.6, { head: [0, -25, 0] }), pose(0.9, { head: [0, 25, 0] }), pose(1.2)],
  },
  {
    id: 'bow',
    name: 'Bow',
    category: 'Gestures',
    upper: true,
    duration: 2.4,
    loop: false,
    hold: false,
    poses: [pose(0), pose(0.6, BOW), pose(1.6, BOW), pose(2.4)],
  },
  {
    id: 'give',
    name: 'Give / hand over',
    category: 'Gestures',
    upper: true,
    duration: 1.4,
    loop: false,
    hold: false,
    poses: [pose(0), pose(0.5, GIVE), pose(1, GIVE), pose(1.4)],
  },
  {
    id: 'hug',
    name: 'Hug',
    category: 'Gestures',
    upper: true,
    duration: 2.4,
    loop: false,
    hold: false,
    poses: [pose(0), pose(0.5, HUG), pose(1.9, HUG), pose(2.4)],
  },
  {
    id: 'handshake',
    name: 'Shake hands',
    category: 'Gestures',
    upper: true,
    duration: 1.8,
    loop: false,
    hold: false,
    poses: [pose(0), pose(0.45, SHAKE_UP), pose(0.65, SHAKE_DOWN), pose(0.85, SHAKE_UP), pose(1.05, SHAKE_DOWN), pose(1.3, SHAKE_UP), pose(1.8)],
  },
  {
    id: 'high-five',
    name: 'High five',
    category: 'Gestures',
    upper: true,
    duration: 1.3,
    loop: false,
    hold: false,
    poses: [pose(0), pose(0.35, HIGH_FIVE_UP), pose(0.55, HIGH_FIVE_HIT), pose(0.8, HIGH_FIVE_HIT), pose(1.3)],
  },
  {
    id: 'throw',
    name: 'Throw',
    category: 'Gestures',
    upper: true,
    duration: 1,
    loop: false,
    hold: false,
    poses: [pose(0), pose(0.35, THROW_BACK), pose(0.55, THROW_OUT), pose(1)],
  },
  {
    id: 'shrug',
    name: 'Shrug',
    category: 'Gestures',
    upper: true,
    duration: 1.4,
    loop: false,
    hold: false,
    poses: [pose(0), pose(0.4, SHRUG), pose(1, SHRUG), pose(1.4)],
  },

  // Emotions
  {
    id: 'celebrate',
    name: 'Celebrate',
    category: 'Emotions',
    upper: true,
    duration: 1,
    loop: true,
    hold: false,
    poses: [
      pose(0, ARMS_UP),
      pose(0.5, { leftUpperArm: [0, 0, 55], rightUpperArm: [0, 0, -55] }, [0, 0.06, 0]),
      pose(1, ARMS_UP),
    ],
  },
  {
    id: 'sad',
    name: 'Sad slump',
    category: 'Emotions',
    upper: true,
    duration: 1.2,
    loop: false,
    hold: true,
    poses: [pose(0), pose(1.2, { spine: [5, 0, 0], chest: [15, 0, 0], head: [20, 0, 0], leftUpperArm: [0, 0, -82], rightUpperArm: [0, 0, 82] })],
  },
  {
    id: 'angry',
    name: 'Angry (hands on hips)',
    category: 'Emotions',
    upper: true,
    duration: 0.8,
    loop: false,
    hold: true,
    poses: [pose(0), pose(0.8, { chest: [-5, 0, 0], head: [5, 0, 0], leftUpperArm: [10, 0, -55], rightUpperArm: [10, 0, 55], leftLowerArm: [0, 100, 0], rightLowerArm: [0, -100, 0] })],
  },
  {
    id: 'think',
    name: 'Thinking',
    category: 'Emotions',
    upper: true,
    duration: 1.2,
    loop: false,
    hold: true,
    poses: [pose(0), pose(1.2, { rightUpperArm: [-45, 0, 65], rightLowerArm: [0, 130, 0], leftUpperArm: [-20, 0, -70], leftLowerArm: [0, -80, 0], head: [8, 0, -5] })],
  },
  {
    id: 'dance',
    name: 'Dance',
    category: 'Emotions',
    duration: 2,
    loop: true,
    hold: false,
    poses: [
      pose(0, DANCE_L, [0.05, 0, 0]),
      pose(0.5, {}, [0, -0.05, 0]),
      pose(1, mirror(DANCE_L), [-0.05, 0, 0]),
      pose(1.5, {}, [0, -0.05, 0]),
      pose(2, DANCE_L, [0.05, 0, 0]),
    ],
  },

  {
    id: 'kick',
    name: 'Kick',
    category: 'Locomotion',
    duration: 0.9,
    loop: false,
    hold: false,
    poses: [pose(0), pose(0.25, KICK_BACK), pose(0.45, KICK_OUT), pose(0.9)],
  },

  // Poses for interacting with props
  {
    id: 'pick-up',
    name: 'Pick up (bend down)',
    category: 'Poses',
    duration: 1.4,
    loop: false,
    hold: false,
    poses: [pose(0), pose(0.5, REACH_DOWN, [0, -0.22, 0]), pose(0.8, REACH_DOWN, [0, -0.22, 0]), pose(1.4)],
  },
  { id: 'sit', name: 'Sit down', category: 'Poses', duration: 1, loop: false, hold: true, poses: [pose(0), pose(1, SIT, SEATED)] },
  {
    id: 'drive',
    name: 'Drive (seated, hands on wheel)',
    category: 'Poses',
    duration: 1,
    loop: false,
    hold: true,
    poses: [
      pose(0),
      pose(
        1,
        {
          ...SIT,
          spine: [-8, 0, 0],
          leftUpperLeg: [-80, 0, 0],
          rightUpperLeg: [-80, 0, 0],
          leftLowerLeg: [70, 0, 0],
          rightLowerLeg: [70, 0, 0],
          leftUpperArm: [0, -55, -30],
          rightUpperArm: [0, 55, 30],
          leftLowerArm: [0, -35, 0],
          rightLowerArm: [0, 35, 0],
        },
        SEATED,
      ),
    ],
  },
  {
    id: 'hold',
    name: 'Hold object (right hand)',
    category: 'Poses',
    upper: true,
    duration: 0.8,
    loop: false,
    hold: true,
    poses: [pose(0), pose(0.8, { rightUpperArm: [-15, 0, 75], rightLowerArm: [0, 90, 0] })],
  },
  {
    id: 'hold-both',
    name: 'Hold object (both hands)',
    category: 'Poses',
    upper: true,
    duration: 0.8,
    loop: false,
    hold: true,
    poses: [pose(0), pose(0.8, { leftUpperArm: [-15, 0, -75], rightUpperArm: [-15, 0, 75], leftLowerArm: [0, -90, 0], rightLowerArm: [0, 90, 0] })],
  },
  {
    id: 'read',
    name: 'Read (holding a book)',
    category: 'Poses',
    upper: true,
    duration: 0.8,
    loop: false,
    hold: true,
    poses: [
      pose(0),
      pose(0.8, { leftUpperArm: [-20, 0, -72], rightUpperArm: [-20, 0, 72], leftLowerArm: [0, -110, 0], rightLowerArm: [0, 110, 0], head: [22, 0, 0] }),
    ],
  },
];

/** Motions that hold something in the hands: later gestures leave those arms alone. */
export const HOLDING: Record<string, HumanBone[]> = {
  hold: ['rightUpperArm', 'rightLowerArm', 'rightHand'],
  'hold-both': ['leftUpperArm', 'leftLowerArm', 'leftHand', 'rightUpperArm', 'rightLowerArm', 'rightHand'],
  read: ['leftUpperArm', 'leftLowerArm', 'leftHand', 'rightUpperArm', 'rightLowerArm', 'rightHand'],
};

const BY_ID = new Map(MOTIONS.map((m) => [m.id, m]));

/** How a body moves: like a person (people, birds, two-legged dinosaurs) or on four legs. */
export type BodyPlan = 'person' | 'quadruped';

/** The animal-only motions (sniff, lie down…) as a person does them: the nearest motion of the library, retimed. */
const PERSON_VERSIONS = new Map(
  ANIMAL_ONLY.map((only): [string, MotionDef] => {
    const near = BY_ID.get(only.person)!;
    const k = only.duration / near.duration;
    return [only.id, { ...near, id: only.id, name: only.name, duration: only.duration, loop: only.loop, hold: only.hold, poses: near.poses.map((p) => ({ ...p, time: p.time * k })) }];
  }),
);
const ANIMAL_VERSIONS = new Map<string, MotionDef | undefined>();

/** A motion of the library, as a body of that kind plays it (a dog's "wave" wags and lifts a paw). */
export function getMotion(id: string, body: BodyPlan = 'person'): MotionDef | undefined {
  const own = BY_ID.get(id) ?? PERSON_VERSIONS.get(id);
  if (body !== 'quadruped') return own;
  if (!ANIMAL_VERSIONS.has(id)) ANIMAL_VERSIONS.set(id, animalMotion(id, own));
  return ANIMAL_VERSIONS.get(id);
}

/** Default clip length: loops play for 4 s, held poses get 2 s of hold after they settle. */
export function defaultClipLength(def: MotionDef): number {
  if (def.loop) return Math.max(4, def.duration);
  return def.hold ? def.duration + 2 : def.duration;
}

const ZERO: Vec3 = [0, 0, 0];

function catmullRom(p0: number, p1: number, p2: number, p3: number, u: number): number {
  return (
    0.5 *
    (2 * p1 + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u)
  );
}

function curve(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, u: number): Vec3 {
  return [0, 1, 2].map((i) => catmullRom(p0[i], p1[i], p2[i], p3[i], u)) as Vec3;
}

export interface MotionSample {
  bones: Map<HumanBone, Vec3>;
  hips: Vec3;
}

/** Samples a motion at a time in seconds, with smooth (Catmull-Rom) curves through the key poses. */
export function sampleMotion(def: MotionDef, t: number): MotionSample {
  const { poses, duration, loop } = def;
  const time = loop ? ((t % duration) + duration) % duration : Math.min(Math.max(t, 0), duration);

  let i = 0;
  while (i < poses.length - 2 && poses[i + 1].time <= time) i++;
  const a = poses[i];
  const b = poses[i + 1] ?? a;
  const span = b.time - a.time;
  const u = span > 0 ? Math.min(Math.max((time - a.time) / span, 0), 1) : 0;

  // In a loop the last pose repeats the first, so neighbours wrap around the unique poses.
  const unique = loop ? poses.length - 1 : poses.length;
  const at = (k: number) => (loop ? poses[((k % unique) + unique) % unique] : poses[Math.min(Math.max(k, 0), unique - 1)]);
  const before = at(i - 1);
  const after = at(i + 2);

  const bones = new Map<HumanBone, Vec3>();
  const names = new Set([...Object.keys(a.bones), ...Object.keys(b.bones)] as HumanBone[]);
  for (const name of names) {
    const v1 = a.bones[name] ?? ZERO;
    const v2 = b.bones[name] ?? ZERO;
    bones.set(name, curve(before.bones[name] ?? v1, v1, v2, after.bones[name] ?? v2, u));
  }
  return { bones, hips: curve(before.hips, a.hips, b.hips, after.hips, u) };
}
