import * as THREE from 'three';
import { HOLDING, getMotion, sampleMotion, type BodyPlan, type MotionSample } from './motions';
import { HUMAN_BONES, type CharacterEntity, type Expression, type HumanBone, type Viseme, type VoiceClip } from './types';

/** Crossfade length between motion clips, in seconds. */
export const MOTION_FADE = 0.3;
/** Fade in/out length of expression clips, in seconds. */
export const EXPRESSION_FADE = 0.15;

export interface CharacterPose {
  rotations: Map<HumanBone, THREE.Quaternion>;
  hips: THREE.Vector3;
}

const DEG = Math.PI / 180;
const euler = new THREE.Euler();

const smooth = (x: number) => {
  const t = Math.min(Math.max(x, 0), 1);
  return t * t * (3 - 2 * t);
};

function toPose(sample: MotionSample): CharacterPose {
  const rotations = new Map<HumanBone, THREE.Quaternion>();
  for (const bone of HUMAN_BONES) {
    const [x, y, z] = sample.bones.get(bone) ?? [0, 0, 0];
    rotations.set(bone, new THREE.Quaternion().setFromEuler(euler.set(x * DEG, y * DEG, z * DEG)));
  }
  return { rotations, hips: new THREE.Vector3(...sample.hips) };
}

export function standPose(body: BodyPlan): CharacterPose {
  return toPose(sampleMotion(getMotion('stand', body)!, 0));
}

interface TimedClip {
  start: number;
  duration: number;
}

/**
 * How strongly a motion clip shows at `time`. A clip fades in from whatever came before. Once it
 * ends it holds its last frame while another clip that took over within the fade window plays (that
 * clip blends in over it), and fades back to standing when that one ends too.
 */
export function motionWeight<T extends TimedClip>(clip: T, clips: T[], time: number): number {
  if (time < clip.start) return 0;
  const fadeIn = clip.start <= 0 ? 1 : smooth((time - clip.start) / MOTION_FADE);
  const end = clip.start + clip.duration;
  if (time <= end) return fadeIn;
  let held = end;
  for (const c of clips) {
    if (c !== clip && c.start > clip.start && c.start <= end + MOTION_FADE && c.start + c.duration > end) {
      held = Math.max(held, c.start + c.duration);
    }
  }
  if (time <= held) return fadeIn;
  return fadeIn * (1 - smooth((time - held) / MOTION_FADE));
}

/** Pose of a character at `time`. Later-starting clips blend on top of earlier ones. */
export function evaluatePose(character: CharacterEntity, time: number, body: BodyPlan = 'person'): CharacterPose {
  const pose = standPose(body);
  const clips = [...character.motions].sort((a, b) => a.start - b.start);
  // A gesture does not take over the legs, so a walk or sit before it still settles or holds on its own.
  const fullBody = clips.filter((c) => !getMotion(c.motion, body)?.upper);
  // Arms that are holding something keep holding it through later gestures (talking, nodding).
  const holding = new Map<HumanBone, number>();
  for (const clip of clips) {
    if (time < clip.start) break;
    const def = getMotion(clip.motion, body);
    if (!def) continue;
    const weight = motionWeight(clip, def.upper ? clips : fullBody, time);
    if (weight <= 0) continue;

    const local = (Math.min(time, clip.start + clip.duration) - clip.start) * clip.speed;
    const layer = toPose(sampleMotion(def, local));
    const holds = HOLDING[def.id];
    for (const [bone, q] of pose.rotations) {
      if (def.upper && LOWER_BODY.has(bone)) continue;
      const kept = holds ? 0 : (holding.get(bone) ?? 0);
      q.slerp(layer.rotations.get(bone)!, weight * (1 - kept));
    }
    if (!def.upper) pose.hips.lerp(layer.hips, weight);
    // Only while the hold lasts: once it ends, the next clip (giving it away, say) takes the arm.
    if (holds && time <= clip.start + clip.duration) for (const bone of holds) holding.set(bone, Math.max(holding.get(bone) ?? 0, weight));
  }
  return pose;
}

/** Bones a gesture leaves alone. */
const LOWER_BODY = new Set<HumanBone>(['hips', 'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot']);

/** Mouth shape and openness from a voice clip's lip-sync data, or null when the clip is not speaking. */
export function sampleLipSync(clip: VoiceClip, time: number): { shape: Viseme; open: number } | null {
  if (!clip.lipSyncEnabled || time < clip.start || time > clip.start + clip.duration) return null;
  const { rate, open, shape } = clip.lipSync;
  const position = (time - clip.start) * rate;
  const i = Math.min(Math.floor(position), open.length - 1);
  if (i < 0) return null;
  const next = open[Math.min(i + 1, open.length - 1)];
  const frac = position - i;
  return { shape: shape[i], open: open[i] + (next - open[i]) * Math.min(frac, 1) };
}

/** Expression weights (0–1) at `time`: expression clips plus lip-sync, summed and capped at 1. */
export function evaluateExpressions(character: CharacterEntity, time: number): Partial<Record<Expression, number>> {
  const weights: Partial<Record<Expression, number>> = {};
  const add = (name: Expression, amount: number) => {
    weights[name] = Math.min(1, (weights[name] ?? 0) + amount);
  };
  for (const clip of character.expressions) {
    const end = clip.start + clip.duration;
    if (time < clip.start || time > end) continue;
    const fadeIn = clip.start <= 0 ? 1 : smooth((time - clip.start) / EXPRESSION_FADE);
    add(clip.expression, clip.weight * Math.min(fadeIn, smooth((end - time) / EXPRESSION_FADE)));
  }
  for (const clip of character.voices) {
    const mouth = sampleLipSync(clip, time);
    if (mouth && mouth.open > 0) add(mouth.shape, mouth.open);
  }
  return weights;
}
