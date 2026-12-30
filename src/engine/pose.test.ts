import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MOTIONS, getMotion, mirror, sampleMotion } from './motions';
import { evaluateExpressions, evaluatePose, motionWeight } from './pose';
import { createCharacter } from './project';
import { HUMAN_BONES } from './types';

describe('motion library', () => {
  it.each(MOTIONS.map((m) => [m.id, m] as const))('%s is well formed', (_, m) => {
    expect(m.poses[0].time).toBe(0);
    expect(m.poses.at(-1)!.time).toBeCloseTo(m.duration);
    for (let i = 1; i < m.poses.length; i++) expect(m.poses[i].time).toBeGreaterThan(m.poses[i - 1].time);
    for (const p of m.poses) for (const bone of Object.keys(p.bones)) expect(HUMAN_BONES).toContain(bone);
    if (m.loop) {
      expect(m.poses.at(-1)!.bones).toEqual(m.poses[0].bones);
      expect(m.poses.at(-1)!.hips).toEqual(m.poses[0].hips);
    }
  });

  it('has unique ids', () => {
    expect(new Set(MOTIONS.map((m) => m.id)).size).toBe(MOTIONS.length);
  });
});

const expectClose = (actual: number[], expected: number[]) =>
  actual.forEach((v, i) => expect(v).toBeCloseTo(expected[i]));

describe('sampleMotion', () => {
  const walk = getMotion('walk')!;

  it('passes through key poses', () => {
    expectClose(sampleMotion(walk, 0.5).bones.get('leftUpperLeg')!, walk.poses[2].bones.leftUpperLeg!);
  });

  it('wraps looping motions', () => {
    expectClose(sampleMotion(walk, 0.3).bones.get('leftUpperLeg')!, sampleMotion(walk, 2.3).bones.get('leftUpperLeg')!);
  });

  it('holds the last pose of non-looping motions', () => {
    const sit = getMotion('sit')!;
    expectClose(sampleMotion(sit, 99).hips, sit.poses.at(-1)!.hips);
  });
});

describe('mirror', () => {
  it('swaps sides and flips Y/Z rotation', () => {
    expect(mirror({ leftUpperArm: [10, 20, -75], head: [5, 30, 0] })).toEqual({
      rightUpperArm: [10, -20, 75],
      head: [5, -30, -0],
    });
  });
});

describe('motionWeight', () => {
  const a = { start: 0, duration: 2 };
  const b = { start: 2, duration: 2 };

  it('shows a clip starting at 0 at full weight immediately', () => {
    expect(motionWeight(a, [a], 0)).toBe(1);
  });

  it('fades a later clip in', () => {
    expect(motionWeight(b, [a, b], 2)).toBe(0);
    expect(motionWeight(b, [a, b], 2.15)).toBeCloseTo(0.5);
    expect(motionWeight(b, [a, b], 2.5)).toBe(1);
  });

  it('holds a clip that another one takes over from', () => {
    expect(motionWeight(a, [a, b], 2.15)).toBe(1);
  });

  it('fades back to standing when nothing follows', () => {
    expect(motionWeight(b, [a, b], 4.15)).toBeCloseTo(0.5);
    expect(motionWeight(b, [a, b], 5)).toBe(0);
  });

  it('lets a held clip go once the clip that took over from it ends too', () => {
    // A wave handed over to talking must not show through again when the talking stops.
    expect(motionWeight(a, [a, b], 3.9)).toBe(1);
    expect(motionWeight(a, [a, b], 4.15)).toBeCloseTo(0.5);
    expect(motionWeight(a, [a, b], 6)).toBe(0);
  });

  it('does not count a clip that finished earlier as a follower', () => {
    const long = { start: 0, duration: 10 };
    const short = { start: 2, duration: 1 };
    expect(motionWeight(long, [long, short], 10.15)).toBeCloseTo(0.5);
  });
});

describe('evaluatePose / evaluateExpressions', () => {
  it('stands with arms down when there are no clips', () => {
    const pose = evaluatePose(createCharacter({ type: 'mannequin' }), 1);
    expect(pose.rotations.get('leftUpperArm')!.angleTo(pose.rotations.get('hips')!)).toBeCloseTo((75 * Math.PI) / 180);
  });

  it('lowers the hips when sitting', () => {
    const c = createCharacter({ type: 'mannequin' });
    c.motions = [{ id: '1', motion: 'sit', start: 0, duration: 3, speed: 1 }];
    expect(evaluatePose(c, 2).hips.y).toBeCloseTo(-0.42);
  });

  it('fades expressions in and out', () => {
    const c = createCharacter({ type: 'mannequin' });
    c.expressions = [{ id: '1', expression: 'happy', start: 1, duration: 2, weight: 0.8 }];
    expect(evaluateExpressions(c, 0.5).happy).toBeUndefined();
    expect(evaluateExpressions(c, 2).happy).toBeCloseTo(0.8);
    expect(evaluateExpressions(c, 3).happy).toBe(0);
  });
});

describe('gestures on top of sitting', () => {
  it('keep the legs seated while the arms and head move', () => {
    const c = createCharacter({ type: 'mannequin' }, 'Sam');
    c.motions = [
      { id: 'a', motion: 'sit', start: 0, duration: 10, speed: 1 },
      { id: 'b', motion: 'talk', start: 2, duration: 3, speed: 1 },
    ];
    const seated = evaluatePose(c, 1.5);
    const talking = evaluatePose(c, 3.5);
    expect(talking.hips.y).toBeCloseTo(seated.hips.y);
    expect(talking.rotations.get('leftUpperLeg')!.angleTo(seated.rotations.get('leftUpperLeg')!)).toBeLessThan(1e-6);
    expect(talking.rotations.get('rightUpperArm')!.angleTo(seated.rotations.get('rightUpperArm')!)).toBeGreaterThan(0.05);
  });

  it('let a walk settle back to standing when a gesture follows it', () => {
    const c = createCharacter({ type: 'mannequin' }, 'Sam');
    c.motions = [
      { id: 'a', motion: 'walk', start: 0, duration: 2.1, speed: 1 },
      { id: 'b', motion: 'talk', start: 2.2, duration: 3, speed: 1 },
    ];
    const leg = evaluatePose(c, 3).rotations.get('leftUpperLeg')!;
    expect(leg.angleTo(new THREE.Quaternion())).toBeLessThan(1e-6);
  });
});
