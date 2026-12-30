import { beforeEach, describe, expect, it } from 'vitest';
import { isRigFix, jointLabel, mirrorBone, rigFixKey, tidyRigFix } from './rigFix';
import { STAND_STILL, testCharacter, testMotions } from './rigTest';
import { createCharacter, createDefaultProject, projectProblem } from './project';
import { getMotion, defaultClipLength } from './motions';
import { useEditor } from '../store';
import type { CharacterEntity } from './types';

describe('skeleton fixes', () => {
  it('accepts only sensible fixes', () => {
    expect(isRigFix({})).toBe(true);
    expect(isRigFix({ joints: { LeftHand: [0.5, 0.8, 0.1] }, softness: 0.3 })).toBe(true);
    expect(isRigFix({ joints: { LeftHand: [0.5, 0.8] } })).toBe(false);
    expect(isRigFix({ joints: { LeftHand: [0.5, Number.NaN, 0] } })).toBe(false);
    expect(isRigFix({ joints: { LeftHand: [0.5, 1e6, 0] } })).toBe(false);
    expect(isRigFix({ softness: 2 })).toBe(false);
    expect(isRigFix([])).toBe(false);
    expect(isRigFix(null)).toBe(false);
  });

  it('drops a fix that changes nothing', () => {
    expect(tidyRigFix(undefined)).toBeUndefined();
    expect(tidyRigFix({ joints: {}, softness: 0.5 })).toBeUndefined();
    expect(tidyRigFix({ joints: {}, softness: 0.2 })).toEqual({ softness: 0.2 });
    expect(tidyRigFix({ joints: { Head: [0.5, 0.9, 0.5] } })).toEqual({ joints: { Head: [0.5, 0.9, 0.5] } });
    expect(rigFixKey(undefined)).toBe('');
  });

  it('pairs and names joints', () => {
    expect(mirrorBone('LeftLowerArm')).toBe('RightLowerArm');
    expect(mirrorBone('RightFoot')).toBe('LeftFoot');
    expect(mirrorBone('Neck')).toBeNull();
    expect(jointLabel('LeftLowerArm', 'person')).toBe('left elbow');
    expect(jointLabel('RightLowerLeg', 'person')).toBe('right knee');
    expect(jointLabel('LeftLowerArm', 'quadruped')).toBe('left front knee');
  });

  it('turns away a project with a damaged fix', () => {
    const project = createDefaultProject();
    const c = createCharacter({ type: 'vrm', assetId: 'a', fileName: 'kid.glb' }, 'Kid');
    project.scene.entities.push({ ...c, source: { type: 'vrm', assetId: 'a', fileName: 'kid.glb', rig: { joints: { Head: [1, 2] } } } } as unknown as CharacterEntity);
    expect(projectProblem(JSON.parse(JSON.stringify(project)))).toMatch(/skeleton fix/);
  });
});

describe('trying moves', () => {
  const kid = { ...createCharacter({ type: 'look', look: 'boy' }, 'Kid'), motions: [{ id: 'm', motion: 'sit', start: 0, duration: 3, speed: 1 }] } as CharacterEntity;

  it('offers moves that suit the body', () => {
    const person = testMotions('person').map((m) => m.id);
    const animal = testMotions('quadruped').map((m) => m.id);
    expect(person[0]).toBe(STAND_STILL);
    expect(person).toContain('wave');
    expect(animal).toContain('lie-down');
    expect(animal).not.toContain('clap');
  });

  it('plays only the move, looping, whatever the timeline holds', () => {
    const walk = testCharacter(kid, 'walk', 37.5, 'person');
    expect(walk.entity.motions).toHaveLength(1);
    expect(walk.entity.motions[0]).toMatchObject({ motion: 'walk', start: 0 });
    expect(walk.entity.motions[0].duration).toBeGreaterThan(walk.time);
    expect(walk.entity.voices).toEqual([]);

    // A move that ends starts again after a short pause.
    const length = defaultClipLength(getMotion('jump')!);
    const jump = testCharacter(kid, 'jump', length + 0.8 + 0.25, 'person');
    expect(jump.time).toBeCloseTo(0.25, 5);

    const still = testCharacter(kid, STAND_STILL, 5, 'person');
    expect(still.entity.motions).toEqual([]);
  });
});

describe('keeping a fix in the project', () => {
  beforeEach(() => useEditor.getState().newProject());

  it('fixes every character made from the model, and forgets an empty fix', () => {
    const { addCharacter } = useEditor.getState();
    addCharacter({ type: 'vrm', assetId: 'robot', fileName: 'robot.glb' }, 'Robo');
    addCharacter({ type: 'vrm', assetId: 'robot', fileName: 'robot.glb' }, 'Robo 2');
    addCharacter({ type: 'vrm', assetId: 'other', fileName: 'other.glb' }, 'Other');
    const sources = () =>
      useEditor
        .getState()
        .project.scene.entities.filter((e): e is CharacterEntity => e.kind === 'character' && e.source.type === 'vrm')
        .map((e) => e.source as Extract<CharacterEntity['source'], { type: 'vrm' }>);

    useEditor.getState().setModelRig('robot', { joints: { Head: [0.5, 0.9, 0.5] } });
    expect(sources().map((s) => s.rig)).toEqual([{ joints: { Head: [0.5, 0.9, 0.5] } }, { joints: { Head: [0.5, 0.9, 0.5] } }, undefined]);

    useEditor.getState().setModelRig('robot', { joints: {}, softness: 0.5 });
    expect(sources().every((s) => !('rig' in s))).toBe(true);
  });

  it('stops trying a move when the film plays', () => {
    useEditor.getState().setRigTest({ entityId: 'x', motion: 'walk', bones: true, since: 0 });
    expect(useEditor.getState().rigTest).not.toBeNull();
    useEditor.getState().setPlaying(true);
    expect(useEditor.getState().rigTest).toBeNull();
    useEditor.getState().setPlaying(false);
  });
});
