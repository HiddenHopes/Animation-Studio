import * as THREE from 'three';
import { getMotion, type BodyPlan } from './motions';
import { seedOf } from './life';
import { motionWeight, sampleLipSync, type CharacterPose } from './pose';
import type { CharacterEntity, Expression, HumanBone } from './types';

/*
 * The acting layer: what makes a character look alive between and on top of its clips. Laid over the
 * pose from the timeline every frame, it adds
 *  - breathing, and slow shifts of weight from foot to foot;
 *  - a head that is never quite still;
 *  - while speaking: nods and raised brows on stressed words, and hands that move with the rhythm of
 *    the voice (the "beats" speakers make), read from the recording's loudness;
 *  - feelings shown by the whole body, not just the face: sad slumps, angry leans in, surprised pulls
 *    back, happy lifts the chest and bounces a little;
 *  - listening: a slight lean towards the speaker and a tilted head.
 * Everything is a function of time, so the editor and the exported video show exactly the same thing.
 */

export interface ActingCue {
  /** Someone else in the scene is speaking now. */
  listening?: boolean;
}

export interface Acting {
  /** 0–1: how much the brows lift for emphasis right now. */
  brows: number;
}

const DEG = Math.PI / 180;
const euler = new THREE.Euler();
const delta = new THREE.Quaternion();

/** Smooth noise in −1…1, different for each seed. */
function noise(seed: number, t: number): number {
  const i = Math.floor(t);
  const f = t - i;
  const hash = (n: number) => {
    const s = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453;
    return (s - Math.floor(s)) * 2 - 1;
  };
  const u = f * f * (3 - 2 * f);
  return hash(i) * (1 - u) + hash(i + 1) * u;
}

/** Two octaves of noise, for movement that does not look like it repeats. */
const drift = (seed: number, t: number) => 0.7 * noise(seed, t) + 0.3 * noise(seed + 17, t * 2.3);


/**
 * Adds a rotation (degrees) to a bone's pose, about the same axes the motion library uses: those of
 * the parent bone, so "x" swings an arm forward whichever way it already hangs.
 */
function turn(pose: CharacterPose, bone: HumanBone, x: number, y: number, z: number) {
  const q = pose.rotations.get(bone);
  if (!q || (x === 0 && y === 0 && z === 0)) return;
  q.premultiply(delta.setFromEuler(euler.set(x * DEG, y * DEG, z * DEG)));
}

const LOCOMOTION = new Set(['walk', 'run', 'jump', 'dance', 'kick']);
const SEATED = new Set(['sit', 'drive']);
/** Clips that leave the arms free for talking beats. */
const ARMS_FREE = new Set(['stand', 'idle', 'talk', 'nod', 'shake-head', 'look-around', 'sit']);

/** How strongly clips of each kind show at `time`. */
function clipWeights(character: CharacterEntity, time: number, body: BodyPlan = 'person') {
  let moving = 0;
  let seated = 0;
  let talking = 0;
  let busyArms = 0;
  const clips = [...character.motions].sort((a, b) => a.start - b.start);
  const fullBody = clips.filter((c) => !getMotion(c.motion, body)?.upper);
  for (const clip of clips) {
    if (clip.start > time) break;
    const def = getMotion(clip.motion, body);
    if (!def) continue;
    const w = motionWeight(clip, def.upper ? clips : fullBody, time);
    if (w <= 0) continue;
    if (LOCOMOTION.has(def.id)) moving = Math.max(moving, w);
    if (SEATED.has(def.id)) seated = Math.max(seated, w);
    if (def.id === 'talk') talking = Math.max(talking, w);
    else if (!ARMS_FREE.has(def.id)) busyArms = Math.max(busyArms, w);
  }
  return { moving, seated, talking, busyArms };
}

/** Feelings from the expression clips (not lip-sync), with their fades. */
function feelings(character: CharacterEntity, time: number): Partial<Record<Expression, number>> {
  const out: Partial<Record<Expression, number>> = {};
  for (const clip of character.expressions) {
    if (time < clip.start || time > clip.start + clip.duration) continue;
    const edge = Math.min(time - clip.start, clip.start + clip.duration - time);
    const fade = clip.start <= 0 ? 1 : Math.min(1, edge / 0.35);
    const s = fade * fade * (3 - 2 * fade);
    out[clip.expression] = Math.min(1, (out[clip.expression] ?? 0) + clip.weight * s);
  }
  return out;
}

/** How open the mouth is on average around `time` (0 when not speaking). */
function loudness(character: CharacterEntity, time: number, span: number): number {
  let sum = 0;
  const steps = 5;
  for (let i = 0; i < steps; i++) {
    const t = time - span / 2 + (span * i) / (steps - 1);
    let open = 0;
    for (const clip of character.voices) {
      const m = sampleLipSync(clip, t);
      if (m) open = Math.max(open, m.open);
    }
    sum += open;
  }
  return sum / steps;
}

/** Whether a voice clip of this character is playing at `time`. */
export function isSpeaking(character: CharacterEntity, time: number): boolean {
  return character.voices.some((c) => time >= c.start && time <= c.start + c.duration);
}

/** Lays the acting layer over `pose` (changed in place). Returns what the face should add. */
export function act(pose: CharacterPose, character: CharacterEntity, time: number, cue: ActingCue = {}, body: BodyPlan = 'person'): Acting {
  if (body === 'quadruped') return actAnimal(pose, character, time, cue);
  // A small number per character, so no two move in step.
  const seed = (seedOf(character.id) % 1000) / 10;
  const { moving, seated, talking, busyArms } = clipWeights(character, time);
  const still = 1 - moving;
  const standing = still * (1 - seated);
  const f = feelings(character, time);
  const sad = f.sad ?? 0;
  const angry = f.angry ?? 0;
  const happy = f.happy ?? 0;
  const surprised = f.surprised ?? 0;
  const relaxed = f.relaxed ?? 0;

  // Speech: the voice's loudness now, and how much louder than the phrase around it (a stressed word).
  const speaking = isSpeaking(character, time);
  const energy = speaking ? loudness(character, time, 0.24) : 0;
  const phrase = speaking ? loudness(character, time, 1.2) : 0;
  const stress = Math.max(0, energy - phrase * 0.9);
  const lively = speaking ? 1 : 0;

  // Breathing: slower and deeper when sad, quicker when angry or excited.
  const period = 3.8 + (seed % 7) * 0.12 + 1.2 * sad - 1.1 * angry - 0.6 * surprised;
  const breath = Math.sin((2 * Math.PI * time) / period + seed);
  const deep = (1 + 0.6 * sad + 0.5 * angry) * still;
  turn(pose, 'spine', -0.5 * breath * deep, 0, 0);
  turn(pose, 'chest', -1.4 * breath * deep, 0, 0);
  turn(pose, 'head', 0.9 * breath * deep, 0, 0);
  turn(pose, 'leftUpperArm', 0, 0, -0.8 * breath * deep);
  turn(pose, 'rightUpperArm', 0, 0, 0.8 * breath * deep);

  // Weight shifts: the hips drift over one foot and back, the upper body balances it.
  const shift = drift(seed + 3, time * 0.11 + seed) * standing;
  pose.hips.x += 0.014 * shift;
  turn(pose, 'hips', 0, 0, 1.8 * shift);
  turn(pose, 'spine', 0, 0, -1.2 * shift);
  turn(pose, 'chest', 0, 0, -0.6 * shift);
  turn(pose, 'leftUpperLeg', 0, 0, -1.8 * shift);
  turn(pose, 'rightUpperLeg', 0, 0, -1.8 * shift);
  turn(pose, 'leftLowerLeg', Math.max(0, -shift) * 4, 0, 0);
  turn(pose, 'rightLowerLeg', Math.max(0, shift) * 4, 0, 0);

  // The head: small, slow movements always; bigger and quicker while talking, nodding on stressed words.
  const headRate = speaking ? 0.75 : 0.28;
  const headSize = speaking ? 3.2 : 1.6;
  turn(
    pose,
    'head',
    headSize * 0.6 * drift(seed + 5, time * headRate) + 9 * stress * lively,
    headSize * drift(seed + 7, time * headRate * 0.8),
    headSize * 0.7 * drift(seed + 9, time * headRate * 0.6),
  );
  turn(pose, 'neck', 3 * stress * lively, 0, 0);

  // Relaxed arms: a soft bend at the elbow and a little space from the body, never hanging dead straight.
  const relaxedArms = (1 - busyArms) * (1 - moving);
  turn(pose, 'leftUpperArm', -3 * relaxedArms, 0, 3 * relaxedArms);
  turn(pose, 'rightUpperArm', -3 * relaxedArms, 0, -3 * relaxedArms);
  turn(pose, 'leftLowerArm', 0, -9 * relaxedArms, 0);
  turn(pose, 'rightLowerArm', 0, 9 * relaxedArms, 0);

  // Hands keep time with the voice when they are free.
  const free = Math.min(1, talking) * (1 - busyArms) * lively;
  if (free > 0) {
    const sideBias = drift(seed + 11, time * 0.35);
    const right = free * energy * (0.55 + 0.45 * sideBias) + free * stress * 1.2 * Math.max(0, sideBias);
    const left = free * energy * (0.55 - 0.45 * sideBias) + free * stress * 1.2 * Math.max(0, -sideBias);
    const lift = 1 + 0.5 * happy + 0.6 * angry - 0.5 * sad;
    turn(pose, 'rightUpperArm', -16 * right * lift, -6 * right, -6 * right);
    turn(pose, 'rightLowerArm', 0, 38 * right * lift, 0);
    turn(pose, 'rightHand', 10 * right, 0, -12 * right);
    turn(pose, 'leftUpperArm', -16 * left * lift, 6 * left, 6 * left);
    turn(pose, 'leftLowerArm', 0, -38 * left * lift, 0);
    turn(pose, 'leftHand', 10 * left, 0, 12 * left);
    // Speakers move a little from the chest as they talk.
    turn(pose, 'chest', 2 * stress, 3 * drift(seed + 13, time * 0.6) * energy, 0);
  }

  // Feelings in the body.
  // (Kept moderate: a head dropped much further hides the face from a close-up.)
  turn(pose, 'spine', 4 * sad + 4 * angry - 2 * happy - 4 * surprised, 0, 0);
  turn(pose, 'chest', 4 * sad + 4 * angry - 4 * happy - 6 * surprised, 0, 0);
  turn(pose, 'neck', 3 * sad + 3 * angry - 3 * surprised, 0, 0);
  turn(pose, 'head', 7 * sad + 3 * angry - 4 * happy - 6 * surprised, 0, 5 * relaxed);
  // Sad arms hang close and heavy; angry ones are held away from the body; surprise brings the hands up.
  const freeArms = 1 - busyArms;
  turn(pose, 'leftUpperArm', -14 * surprised * freeArms, 0, (-5 * sad + 9 * angry) * freeArms);
  turn(pose, 'rightUpperArm', -14 * surprised * freeArms, 0, (5 * sad - 9 * angry) * freeArms);
  turn(pose, 'leftLowerArm', 0, (-22 * surprised - 18 * angry) * freeArms, 0);
  turn(pose, 'rightLowerArm', 0, (22 * surprised + 18 * angry) * freeArms, 0);
  // Happy speakers bounce a little with their words.
  pose.hips.y += 0.012 * happy * energy * standing;

  // Listening: a slight lean in and a tilt of the head, with the odd small nod.
  if (cue.listening && !speaking) {
    const tilt = drift(seed + 21, time * 0.2);
    turn(pose, 'chest', 2.5 * still, 0, 0);
    turn(pose, 'head', 2 + 2.5 * Math.max(0, noise(seed + 23, time * 0.9)), 0, 5 * tilt);
  }

  return { brows: Math.min(1, 2.2 * stress + 0.25 * energy) * lively };
}

/**
 * The acting layer for four-legged animals: breathing in the chest, a head that is never quite still,
 * feelings shown by the head and neck (low and slow when sad, low and forward when angry, up when
 * happy or startled) and a tilted head while someone else talks.
 */
function actAnimal(pose: CharacterPose, character: CharacterEntity, time: number, cue: ActingCue): Acting {
  const seed = (seedOf(character.id) % 1000) / 10;
  const { moving } = clipWeights(character, time, 'quadruped');
  const still = 1 - moving;
  const f = feelings(character, time);
  const sad = f.sad ?? 0;
  const angry = f.angry ?? 0;
  const happy = f.happy ?? 0;
  const surprised = f.surprised ?? 0;
  const speaking = isSpeaking(character, time);
  const energy = speaking ? loudness(character, time, 0.24) : 0;

  const period = 3 + (seed % 5) * 0.15 + sad - 0.8 * angry;
  const breath = Math.sin((2 * Math.PI * time) / period + seed);
  turn(pose, 'chest', -1.2 * breath * still, 0, 0);
  turn(pose, 'spine', -0.5 * breath * still, 0, 0);

  const rate = speaking ? 0.8 : 0.3;
  const size = speaking ? 4 : 2.2;
  turn(pose, 'head', size * 0.6 * drift(seed + 5, time * rate) - 10 * energy, size * drift(seed + 7, time * rate * 0.8), size * 0.8 * drift(seed + 9, time * rate * 0.6));
  turn(pose, 'neck', -4 * energy, 0, 0);

  turn(pose, 'neck', 14 * sad + 8 * angry - 4 * happy - 8 * surprised, 0, 0);
  turn(pose, 'head', 8 * sad + 2 * angry - 6 * happy - 10 * surprised, 0, 0);
  turn(pose, 'spine', 3 * angry, 0, 0);

  if (cue.listening && !speaking) {
    const tilt = drift(seed + 21, time * 0.2);
    turn(pose, 'head', -2, 4 * tilt, 10 * tilt);
  }
  return { brows: Math.min(1, 1.5 * energy) };
}

/** Motions that make a tail wag. */
const WAGGING = new Set(['wave', 'celebrate', 'dance', 'clap', 'beg', 'high-five', 'handshake', 'jump']);

/** How hard an animal's tail wags (happy, playing) and how low it hangs (sad, scared), each 0–1. */
export function tailMood(character: CharacterEntity, time: number): { wag: number; droop: number } {
  const f = feelings(character, time);
  let wag = 0.7 * (f.happy ?? 0);
  for (const clip of character.motions) {
    if (!WAGGING.has(clip.motion) || time < clip.start) continue;
    wag = Math.max(wag, motionWeight(clip, character.motions, time));
  }
  return { wag: Math.min(1, wag), droop: Math.min(1, (f.sad ?? 0) + 0.6 * (f.surprised ?? 0) + 0.3 * (f.angry ?? 0)) };
}
