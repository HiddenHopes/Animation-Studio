import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { analysePlace, circlesFor, furnitureOf, placeKeywords, resizePlace } from './placeAnalysis';
import { PLACE_PREFIX, findSpot, findWorld, getWorld, setImportedPlaces, worldBlocks, type ImportedPlace } from './worlds';

/** A box-shaped part named `name`, `size` big, standing on y = `floor` at (x, z), in units of `unit` metres. */
function part(name: string, size: [number, number, number], x: number, z: number, unit = 1, floor = 0.05): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size.map((s) => s / unit)), new THREE.MeshStandardMaterial());
  mesh.name = name;
  mesh.position.set(x / unit, (floor + size[1] / 2) / unit, z / unit);
  return mesh;
}

/** A living room 10 × 8 m with a floor slab, a ceiling, a sofa, a table, a door, two chairs and a crate. */
function livingRoom(unit = 1): THREE.Group {
  const room = new THREE.Group();
  room.name = 'living_room';
  room.add(
    part('Floor', [10, 0.05, 8], 0, 0, unit, 0),
    part('Ceiling', [10, 0.05, 8], 0, 0, unit, 2.8),
    part('SM_Sofa_01', [2, 0.85, 0.9], 0, -3, unit),
    part('KitchenTable.001', [1.2, 0.75, 0.8], 2.5, 0, unit),
    part('Door', [1, 2.05, 0.1], -4, -3.9, unit),
    part('Chair', [0.5, 0.9, 0.5], 3.6, 0, unit),
    part('Chair.001', [0.5, 0.9, 0.5], 1.4, 0, unit),
    part('Box012', [0.6, 0.5, 0.6], -2, 1, unit),
  );
  return room;
}

const place = (learnt: ReturnType<typeof analysePlace>, assetId = 'room1'): ImportedPlace => ({ id: `${PLACE_PREFIX}${assetId}`, assetId, fileName: 'living_room.glb', ...learnt });

describe('importing a scene', () => {
  it('reads furniture from the names of parts', () => {
    expect(furnitureOf('SM_KitchenTable.001')?.id).toBe('table');
    expect(furnitureOf('Armchair_02')?.id).toBe('armchair');
    expect(furnitureOf('chairs')?.id).toBe('chair');
    expect(furnitureOf('Object012')).toBeUndefined();
    expect(placeKeywords('Cosy living room v2')).toEqual(['cosy living room', 'cosy', 'living', 'room']);
  });

  it('learns spots, the floor, obstacles and that it is indoors', () => {
    const learnt = analysePlace(livingRoom(), 'Living room');
    expect(learnt.scale).toBe(1);
    // The floor slab's top is the floor.
    expect(learnt.offset[1]).toBeCloseTo(-0.05, 2);
    expect(learnt.indoor).toBe(true);
    const ids = learnt.spots.map((s) => s.id);
    expect(ids).toEqual(expect.arrayContaining(['sofa', 'table', 'door', 'chair', 'second chair']));
    const sofa = learnt.spots.find((s) => s.id === 'sofa')!;
    expect(sofa.seat).toBe(true);
    // In front of the sofa (towards the camera), facing away from it.
    expect(sofa.position[2]).toBeGreaterThan(-3 + 0.45);
    expect(Math.abs(sofa.facing)).toBeLessThan(30);
    const table = learnt.spots.find((s) => s.id === 'table')!;
    expect(table.surface![1]).toBeCloseTo(0.75, 1);
    // A door is faced, not turned away from.
    const door = learnt.spots.find((s) => s.id === 'door')!;
    expect(Math.abs(door.facing)).toBeGreaterThan(120);
    // The sofa, the table and the unnamed crate are in the way; the open door is not.
    const covers = (x: number, z: number) => learnt.blocks.some(([bx, bz, r]) => Math.hypot(bx - x, bz - z) < r);
    expect(covers(0, -3)).toBe(true);
    expect(covers(2.5, 0)).toBe(true);
    expect(covers(-2, 1)).toBe(true);
    expect(covers(-4, -3.9)).toBe(false);
    // No spot is inside something solid.
    for (const s of learnt.spots) expect(covers(s.position[0], s.position[2])).toBe(false);
  });

  it('brings a model made in centimetres to metres by its furniture', () => {
    const learnt = analysePlace(livingRoom(0.01), 'Living room');
    expect(learnt.scale).toBeCloseTo(0.01, 3);
    const table = learnt.spots.find((s) => s.id === 'table')!;
    expect(table.position[0]).toBeCloseTo(analysePlace(livingRoom(), 'x').spots.find((s) => s.id === 'table')!.position[0], 1);
  });

  it('resizes spots and obstacles with the model', () => {
    const p = place(analysePlace(livingRoom(), 'Living room'));
    const big = resizePlace(p, 2);
    expect(big.spots[0].position[0]).toBeCloseTo(p.spots[0].position[0] * 2, 1);
    expect(big.blocks[0][2]).toBeCloseTo(p.blocks[0][2] * 2, 1);
  });

  it('covers a long thing with a row of circles', () => {
    const row = circlesFor(new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(4, 1, 0.5)));
    expect(row.length).toBeGreaterThan(3);
    for (let x = 0.1; x < 4; x += 0.2) expect(row.some(([cx, cz, r]) => Math.hypot(cx - x, cz - 0.25) < r)).toBe(true);
  });

  it('becomes a world that scripts find by name, with its spots and obstacles', () => {
    const p = place(analysePlace(livingRoom(), 'Grandma living room'));
    setImportedPlaces([p]);
    try {
      expect(findWorld('Scene: grandma living room, evening')?.id).toBe(p.id);
      const world = getWorld(p.id);
      expect(world.place).toBe(p);
      expect(findSpot(world, 'the second chair')?.id).toBe('second chair');
      expect(findSpot(world, 'the chair')?.id).toBe('chair');
      expect(worldBlocks(p.id)).toBe(p.blocks);
      // Built-in worlds are unchanged.
      expect(findWorld('a sunny park')?.id).toBe('park');
    } finally {
      setImportedPlaces([]);
    }
  });
});
