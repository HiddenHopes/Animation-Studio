import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { textLipSync } from '../audio/voiceSource';
import { act } from './acting';
import { evaluatePose } from './pose';
import { createCharacter } from './project';
import type { CharacterEntity, HumanBone } from './types';

const DEG = 180 / Math.PI;

function character(patch: Partial<CharacterEntity> = {}): CharacterEntity {
  return { ...createCharacter({ type: 'look', look: 'leo' }), id: 'leo-1', ...patch } as CharacterEntity;
}

function posed(c: CharacterEntity, time: number, listening = false) {
  const pose = evaluatePose(c, time);
  const acting = act(pose, c, time, { listening });
  return { pose, acting };
}

/** How far a bone points forward (x rotation of its pose, degrees). */
const pitch = (pose: ReturnType<typeof evaluatePose>, bone: HumanBone) => new THREE.Euler().setFromQuaternion(pose.rotations.get(bone)!, 'XYZ').x * DEG;
const angle = (a: THREE.Quaternion, b: THREE.Quaternion) => a.angleTo(b) * DEG;

const speech = (start: number, text = 'Well, I really think we should go there today, right now!') => {
  const duration = 3;
  return { id: 'v', assetId: 'draft:x', label: text, start, duration, volume: 1, lipSyncEnabled: true, lipSync: textLipSync(text, duration) };
};

describe('acting layer', () => {
  it('is the same every time for the same moment, so the export matches the preview', () => {
    const c = character();
    const a = posed(c, 3.21).pose;
    const b = posed(c, 3.21).pose;
    for (const [bone, q] of a.rotations) expect(angle(q, b.rotations.get(bone)!)).toBeLessThan(1e-3);
    expect(a.hips.distanceTo(b.hips)).toBeCloseTo(0, 6);
  });

  it('never freezes: someone standing still breathes and shifts their weight', () => {
    const c = character();
    const chest = [0, 0.7, 1.4, 2.1, 2.8].map((t) => posed(c, t).pose.rotations.get('chest')!.clone());
    const moves = chest.slice(1).map((q, i) => angle(q, chest[i]));
    expect(Math.max(...moves)).toBeGreaterThan(0.3);
    const hips = [0, 3, 6, 9].map((t) => posed(c, t).pose.hips.x);
    expect(Math.max(...hips) - Math.min(...hips)).toBeGreaterThan(0.004);
  });

  it('shows sadness in the body: the head drops', () => {
    const calm = posed(character(), 2).pose;
    const sad = posed(character({ expressions: [{ id: 'e', expression: 'sad', start: 0, duration: 5, weight: 1 }] }), 2).pose;
    expect(pitch(sad, 'head') - pitch(calm, 'head')).toBeGreaterThan(4);
  });

  it('moves the hands with the voice while talking, and lifts the brows on stressed words', () => {
    const talking = character({ voices: [speech(1)], motions: [{ id: 'm', motion: 'talk', start: 1, duration: 3, speed: 1 }] });
    const quiet = character({ motions: [{ id: 'm', motion: 'talk', start: 1, duration: 3, speed: 1 }] });
    let most = 0;
    let brows = 0;
    for (let t = 1.2; t < 3.8; t += 0.05) {
      const a = posed(talking, t);
      most = Math.max(most, angle(a.pose.rotations.get('rightLowerArm')!, posed(quiet, t).pose.rotations.get('rightLowerArm')!));
      brows = Math.max(brows, a.acting.brows);
    }
    expect(most).toBeGreaterThan(6);
    expect(brows).toBeGreaterThan(0.3);
    expect(posed(talking, 0.5).acting.brows).toBe(0);
  });

  it('leaves hands alone while they are busy with a gesture', () => {
    const waving = character({ voices: [speech(1)], motions: [{ id: 'm', motion: 'wave', start: 1, duration: 3, speed: 1 }] });
    const silent = character({ motions: [{ id: 'm', motion: 'wave', start: 1, duration: 3, speed: 1 }] });
    for (let t = 1.5; t < 3.8; t += 0.25) {
      expect(angle(posed(waving, t).pose.rotations.get('rightLowerArm')!, posed(silent, t).pose.rotations.get('rightLowerArm')!)).toBeLessThan(3);
    }
  });

  it('leans in to listen when someone else talks', () => {
    const c = character();
    const alone = posed(c, 2).pose;
    const listening = posed(c, 2, true).pose;
    expect(pitch(listening, 'head') - pitch(alone, 'head')).toBeGreaterThan(1);
  });
});
