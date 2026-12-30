import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { evaluateTransform } from './evaluate';
import { approach, detour, nearestYaw, planWalk, turnTo, walkTo, yawTowards } from './movement';
import { createCharacter, createPrimitive } from './project';
import type { Scene } from './types';
import { WORLDS, WorldKit, findSpot, findWorld, getWorld, worldBlocks } from './worlds';

describe('facing and turning', () => {
  it('works out headings (characters face +Z at 0°)', () => {
    expect(yawTowards([0, 0, 0], [0, 0, 5])).toBeCloseTo(0);
    expect(yawTowards([0, 0, 0], [3, 0, 0])).toBeCloseTo(90);
    expect(yawTowards([0, 0, 0], [-3, 0, 0])).toBeCloseTo(-90);
    expect(nearestYaw(170, -170)).toBe(190);
    expect(nearestYaw(0, 270)).toBe(-90);
  });

  it('turns over a short time and holds the new heading', () => {
    const c = turnTo(createCharacter({ type: 'look', look: 'ben' }), 2, 90);
    expect(evaluateTransform(c, 1).rotation[1]).toBe(0);
    expect(evaluateTransform(c, 2).rotation[1]).toBe(90);
    expect(evaluateTransform(c, 5).rotation[1]).toBe(90);
  });

  it('stops short of a target', () => {
    expect(approach([0, 0, 0], [4, 0, 0], 1)).toEqual([3, 0, 0]);
  });
});

describe('walkTo', () => {
  it('walks at a steady pace with the walk cycle, facing the way it goes', () => {
    const c = createCharacter({ type: 'look', look: 'ben' });
    c.transform.rotation = [0, 90, 0];
    const { character, end } = walkTo(c, 1, [2.4, 0, 0], { fps: 30 });
    expect(end).toBeCloseTo(3);
    expect(evaluateTransform(character, 0.5).position).toEqual([0, 0, 0]);
    expect(evaluateTransform(character, 2).position[0]).toBeCloseTo(1.2);
    expect(evaluateTransform(character, 4).position).toEqual([2.4, 0, 0]);
    expect(evaluateTransform(character, 2).rotation[1]).toBeCloseTo(90);
    expect(character.motions).toContainEqual(expect.objectContaining({ motion: 'walk', start: 1, duration: 2 }));
  });

  it('runs faster, and small characters take shorter steps', () => {
    const ben = createCharacter({ type: 'look', look: 'ben' });
    const duck = createCharacter({ type: 'look', look: 'duck' });
    for (const c of [ben, duck]) c.transform.rotation = [0, 90, 0];
    const run = walkTo(ben, 0, [6, 0, 0], { fps: 30, run: true });
    expect(run.end).toBeCloseTo(2);
    expect(run.character.motions.at(-1)?.motion).toBe('run');
    expect(walkTo(duck, 0, [6, 0, 0], { fps: 30 }).end).toBeGreaterThan(walkTo(ben, 0, [6, 0, 0], { fps: 30 }).end);
  });

  it('walks up to someone in the editor and turns to them', () => {
    const ben = createCharacter({ type: 'look', look: 'ben' });
    const box = { ...createPrimitive('box'), transform: { position: [0, 0.5, 5] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] } };
    const scene: Scene = { duration: 5, fps: 30, entities: [ben, box], shots: [], narration: [], world: 'park' };
    const walk = planWalk(ben, scene, { kind: 'entity', id: box.id }, 0, false)!;
    const there = evaluateTransform(walk.character, walk.end + 1);
    expect(there.position[2]).toBeCloseTo(4.1);
    expect(there.rotation[1]).toBeCloseTo(0);

    const bench = planWalk(ben, scene, { kind: 'spot', id: 'bench' }, 0, false)!;
    expect(evaluateTransform(bench.character, bench.end + 1).position).toEqual(getWorld('park').spots[0].position);
  });
});

describe('worlds', () => {
  for (const world of WORLDS) {
    it(`${world.name} builds, and its spots are within reach of the camera`, () => {
      const kit = new WorldKit();
      world.build(kit);
      kit.root.updateMatrixWorld(true);
      for (const s of world.spots) {
        expect(Math.abs(s.position[0]), s.id).toBeLessThan(7);
        expect(s.position[2], s.id).toBeGreaterThan(-6);
        expect(s.position[2], s.id).toBeLessThan(4);
      }
      // Nothing solid stands right in the middle, where characters start.
      const middle = new THREE.Box3(new THREE.Vector3(-2, 0.2, -0.6), new THREE.Vector3(2, 2, 0.8));
      const blocking = kit.root.children.filter((o) => o instanceof THREE.Mesh && o.castShadow && new THREE.Box3().setFromObject(o).intersectsBox(middle));
      expect(blocking).toHaveLength(0);
      kit.dispose();
    });
  }

  it('finds places and spots from words', () => {
    expect(findWorld('a sunny park')?.id).toBe('park');
    expect(findWorld('The living room at home')?.id).toBe('home');
    expect(findWorld('Atlantis')).toBeUndefined();
    expect(findSpot(getWorld('home'), 'the couch')?.id).toBe('sofa');
  });
});

describe('walking round things', () => {
  it('turns on the spot before setting off the other way', () => {
    const c = createCharacter({ type: 'look', look: 'ben' });
    c.transform.rotation = [0, -90, 0];
    const walk = walkTo(c, 0, [3, 0, 0], { fps: 30 });
    expect(evaluateTransform(walk.character, 0.2).position[0]).toBeCloseTo(0);
    expect(walk.end).toBeCloseTo(2.5 + 0.233, 1);
  });

  const clearance = (c: ReturnType<typeof createCharacter>, start: number, end: number, x: number, z: number) => {
    let least = Infinity;
    for (let t = start; t <= end; t += 1 / 30) {
      const p = evaluateTransform(c, t).position;
      least = Math.min(least, Math.hypot(p[0] - x, p[2] - z));
    }
    return least;
  };

  it('goes straight when nothing is in the way', () => {
    expect(detour([-3, 0, 0], [3, 0, 0], [{ at: [0, 0, 3], radius: 0.3 }])).toEqual([]);
  });

  it('steps round someone standing in the way and turns into each leg', () => {
    const c = createCharacter({ type: 'look', look: 'ben' });
    c.transform.position = [-3, 0, 0];
    const walk = walkTo(c, 0, [3, 0, 0.1], { fps: 30, avoid: [{ at: [0, 0, 0], radius: 0.3 }] });
    expect(clearance(walk.character, 0, walk.end, 0, 0)).toBeGreaterThan(0.55);
    expect(evaluateTransform(walk.character, walk.end).position[0]).toBeCloseTo(3);
    // It bends out to the side the line already leaned to (+Z), and faces the way it goes.
    const mid = evaluateTransform(walk.character, walk.end / 2);
    expect(mid.position[2]).toBeGreaterThan(0.4);
    expect(Math.abs(mid.rotation[1] - 90)).toBeLessThan(45);
  });

  it('can still walk up to the one it is going to and sit on a bench', () => {
    // A friend 1.1 m from where the walk ends: only their middle is out of bounds.
    expect(detour([-4, 0, 0], [-1.1, 0, 0], [{ at: [0, 0, 0], radius: 0.3 }])).toEqual([]);
    const bench = worldBlocks('park')[1];
    const seat = findSpot(getWorld('park'), 'bench')!.position;
    const path = detour([2.6, 0, 2], seat, [{ at: [bench[0], 0, bench[1]], radius: bench[2] }]);
    expect(path).toEqual([]);
  });

  it('goes round the park pond rather than through the water', () => {
    const c = createCharacter({ type: 'look', look: 'ben' });
    c.transform.position = [-10, 0, 2.2];
    const avoid = worldBlocks('park').map(([x, z, radius]) => ({ at: [x, 0, z] as [number, number, number], radius }));
    const walk = walkTo(c, 0, [-2.5, 0, 2.2], { fps: 30, avoid });
    expect(clearance(walk.character, 0, walk.end, -6.4, 2.2)).toBeGreaterThan(2.2);
  });
});
