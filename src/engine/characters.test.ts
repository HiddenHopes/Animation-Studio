import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CHARACTER_LOOKS, getLook, guessLook } from './characters';
import { Figure } from './figure';
import { evaluatePose } from './pose';
import { changeLook, createCharacter } from './project';
import { HUMAN_BONES } from './types';

const bounds = (root: THREE.Object3D) => {
  root.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(root);
};

describe('character looks', () => {
  for (const look of CHARACTER_LOOKS) {
    describe(look.name, () => {
      const body = look.build(look.color);

      it('has every humanoid bone, so all motions play on it', () => {
        for (const bone of HUMAN_BONES) expect(body.bones.has(bone), bone).toBe(true);
      });

      it('stands on the ground at a sensible height', () => {
        const box = bounds(body.root);
        expect(box.min.y).toBeGreaterThan(-0.02);
        expect(box.min.y).toBeLessThan(0.02);
        // Four-legged animals can be small (a rabbit) or very tall (a giraffe), like dinosaurs.
        const fours = look.body === 'quadruped';
        expect(box.max.y).toBeGreaterThan(fours ? 0.25 : 0.9);
        // Dinosaurs may be taller than a person (a long neck) or carry their heads low (a stegosaurus).
        const dino = look.group === 'Dinosaurs';
        expect(box.max.y).toBeLessThan(dino || fours ? 3.3 : 2);
        expect(look.faceHeight).toBeGreaterThan(dino ? 0.5 : fours ? 0.2 : 0.7);
        expect(look.faceHeight).toBeLessThan(box.max.y);
      });

      it('keeps its feet on the ground through a motion', () => {
        const c = createCharacter({ type: 'look', look: look.id });
        c.motions = [{ id: 'm', motion: 'idle', start: 0, duration: 4, speed: 1 }];
        body.applyPose(evaluatePose(c, 1));
        expect(Math.abs(bounds(body.root).min.y)).toBeLessThan(0.05);
      });

      it('reacts to expressions and speech without errors', () => {
        expect(() => body.setExpressions({ happy: 1, aa: 1, blink: 0.5, angry: 0.3 })).not.toThrow();
        body.setColor('#123456');
        expect(() => body.dispose()).not.toThrow();
      });
    });
  }

  it('opens a beak or mouth when speaking', () => {
    for (const id of ['duck', 'pelican', 'ben', 'cat', 'trex', 'raptor', 'triceratops', 'stegosaurus', 'brachiosaurus', 'pteranodon']) {
      const fig = getLook(id).build('#fff') as Figure;
      fig.setExpressions({ aa: 1 });
      const moving =
        fig.face.jaws.some((j) => j.pivot.rotation.x > 0.2) ||
        fig.face.mouths.some((m) => m.visible) ||
        fig.face.shapedMouths.some((m) => m.morphTargetInfluences![2] > 0.5);
      expect(moving, id).toBe(true);
    }
  });
});

describe('guessLook', () => {
  it('matches animals and roles in names', () => {
    expect(guessLook('Duck')).toBe('duck');
    expect(guessLook('Pelican Pete')).toBe('pelican');
    expect(guessLook('Grandpa Joe')).toBe('grandpa');
    expect(guessLook('Little Kitty')).toBe('cat');
    expect(guessLook('Mr. Bear')).toBe('bear');
    expect(guessLook('Rexy the T-Rex')).toBe('trex');
    expect(guessLook('Dino')).toBe('trex');
    expect(guessLook('Steggy Stegosaurus')).toBe('stegosaurus');
  });

  it('does not match words inside other words', () => {
    expect(guessLook('Ducky')).not.toBe('duck');
    expect(guessLook('Catherine')).not.toBe('cat');
  });

  it('gives different people to unmatched names', () => {
    expect(guessLook('Alex')).toBe('ben');
    expect(guessLook('Sam', ['ben'])).toBe('maya');
  });
});

describe('changeLook', () => {
  it('brings the new look’s name, colour and voice unless they were changed by hand', () => {
    const c = createCharacter({ type: 'look', look: 'ben' });
    c.motions = [{ id: 'm', motion: 'wave', start: 0, duration: 2, speed: 1 }];
    const duck = changeLook(c, 'duck');
    expect(duck).toMatchObject({ name: 'Duck', color: getLook('duck').color, ttsVoice: getLook('duck').voice, motions: c.motions });

    const renamed = changeLook({ ...c, name: 'Alex', color: '#000000' }, 'duck');
    expect(renamed).toMatchObject({ name: 'Alex', color: '#000000' });
  });
});

describe('hair and skirts that move', () => {
  it('lets a skirt and long hair swing while running, without ever breaking apart', () => {
    const figure = getLook('maya').build('#d0546e') as Figure;
    const c = createCharacter({ type: 'look', look: 'maya' });
    c.motions = [{ id: 'm', motion: 'run', start: 0, duration: 3, speed: 1 }];
    const hem = figure.bone('skirt0b');
    const hair = figure.bone('hairBack2');
    const turns: number[] = [];
    for (let t = 0; t <= 1.5; t += 1 / 30) {
      figure.applyPose(evaluatePose(c, t));
      figure.animate(t);
      for (const bone of [hem, hair]) expect(Number.isFinite(bone.quaternion.w)).toBe(true);
      turns.push(hem.parent!.quaternion.angleTo(new THREE.Quaternion()));
    }
    // The skirt moves with the legs, and comes back to hang down when the run is scrubbed away.
    expect(Math.max(...turns)).toBeGreaterThan(0.05);
    figure.applyPose(evaluatePose({ ...c, motions: [] }, 0));
    figure.animate(10);
    expect(hem.parent!.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(0.15);
    figure.dispose();
  });

  it('gives every person their own look, and hands out new faces to a big cast', () => {
    const people = CHARACTER_LOOKS.filter((l) => l.group === 'People');
    expect(people.length).toBeGreaterThanOrEqual(14);
    const taken: string[] = [];
    for (let i = 0; i < 14; i++) taken.push(guessLook(`Person ${i}`, taken));
    expect(new Set(taken).size).toBe(14);
  });
});
