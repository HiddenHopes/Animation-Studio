import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import * as S from './scenery';
import { loadedPlaceModel } from './placeModel';
import type { PlacePicture } from './pictureStage';
import { buildSurround } from './surround';
import type { Vec3 } from './types';

/** A named place in a world that characters can walk to, such as a bench or a door. */
export interface WorldSpot {
  id: string;
  /** Other words a script may use for it. */
  aliases: string[];
  position: Vec3;
  /** Which way a character standing there faces, in degrees (0 faces the camera side, +Z). */
  facing: number;
  /** Characters can sit here. */
  seat?: boolean;
  /** Where things put down here rest, such as the top of a table. */
  surface?: Vec3;
}

export interface WorldDef {
  id: string;
  name: string;
  /** Words in a script's "Place:" line that pick this world. */
  keywords: string[];
  sky: string;
  horizon: string;
  ground: string;
  /** Distance where fog starts and where it hides everything; none if absent. */
  fog?: [number, number];
  sun: number;
  ambient: number;
  /** The editor grid suits the plain studio; real places look better without it. */
  grid: boolean;
  /** Rooms (and the studio) keep weather out. */
  indoor?: boolean;
  /** Stars show all the time (out in space). */
  stars?: boolean;
  spots: WorldSpot[];
  build(kit: WorldKit): void;
  /** For a scene the user imported: its file and what was learnt about it. */
  place?: ImportedPlace;
}

/**
 * A scene the user imported as a 3D model (a room, a street), with what the app knows about it, as
 * a built-in world has: the words that pick it, its spots and the things characters walk round.
 * Spots and obstacles are in stage metres, after the model is scaled and moved into place.
 */
export interface ImportedPlace {
  /** The world id: "place:" and the file's id. */
  id: string;
  assetId: string;
  fileName: string;
  name: string;
  /** Words in a script's Scene line that pick it; the whole name always does. */
  keywords: string[];
  indoor: boolean;
  /** The model's size factor, then where its origin goes, so its floor is at 0 and its middle at the centre. */
  scale: number;
  offset: Vec3;
  spots: WorldSpot[];
  /** Solid things on the ground, as circles [x, z, radius]. */
  blocks: [number, number, number][];
  /** A background picture rather than a 3D model: the picture and how its camera is matched. */
  picture?: PlacePicture;
}

export const PLACE_PREFIX = 'place:';

type Rotation = Vec3;
/** A colour, or a ready-made material such as a glowing one. */
type Paint = string | THREE.Material;

/** Builds a world's scenery from simple shapes and keeps track of what to dispose. */
export class WorldKit {
  readonly root = new THREE.Group();
  /** Things that bend in the wind (trees), with how far they bend. */
  readonly swaying: { object: THREE.Object3D; amount: number; phase: number }[] = [];
  /** Lamps and fires that light up their surroundings in the evening and at night. */
  readonly glows: { position: Vec3; color: string }[] = [];
  /** Glowing surfaces (bulbs, flames, windows), with their colours, to brighten when the lamps are on. */
  readonly glowing: { material: THREE.MeshBasicMaterial; color: THREE.Color }[] = [];
  /** Shader inputs that follow the clock and the wind: grass, leaves and water read them. */
  readonly uniforms = { uTime: { value: 0 }, uWind: { value: 0 } };
  /** Things that move on their own (birds, traffic, flames), posed for a time and wind strength. */
  readonly movers: ((time: number, wind: number) => void)[] = [];
  /** Materials coloured like the ground (grass), recoloured with the light and the weather. */
  readonly groundTinted: THREE.MeshStandardMaterial[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials = new Map<string, THREE.Material>();
  private readonly owned: { dispose(): void }[] = [];
  private readonly shared = new Map<string, unknown>();
  private parent: THREE.Object3D = this.root;

  /**
   * Builds something in its own group standing at (x, z), so it can move as one piece; while
   * `build` runs, positions are relative to that spot. With `sway`, it bends in the wind.
   */
  within(x: number, z: number, build: () => void, sway = 0) {
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    this.into(group, build);
    if (sway) this.swaying.push({ object: group, amount: sway, phase: (x * 1.7 + z * 2.3) % (Math.PI * 2) });
    return group;
  }

  /** Builds inside `object`: whatever is added while `build` runs becomes its child. */
  into<T extends THREE.Object3D>(object: T, build: () => void): T {
    const outer = this.parent;
    outer.add(object);
    this.parent = object;
    try {
      build();
    } finally {
      this.parent = outer;
    }
    return object;
  }

  /** Adds a ready-made object (e.g. an instanced mesh) where things are being built. */
  place<T extends THREE.Object3D>(object: T): T {
    this.parent.add(object);
    return object;
  }

  /** Moves something every frame from the scene time, so playback and export agree. */
  animate(move: (time: number, wind: number) => void) {
    this.movers.push(move);
  }

  /** Disposes `thing` with the world. */
  own<T extends { dispose(): void }>(thing: T): T {
    this.owned.push(thing);
    return thing;
  }

  /** One shared instance per world of something costly, such as a shader material. */
  cached<T extends { dispose(): void }>(key: string, make: () => T): T {
    let value = this.shared.get(key) as T | undefined;
    if (!value) {
      value = this.own(make());
      this.shared.set(key, value);
    }
    return value;
  }

  glow(position: Vec3, color = '#ffd9a0') {
    this.glows.push({ position, color });
  }

  material(color: string, roughness = 0.85, glow = false): THREE.Material {
    const key = `${color}|${roughness}|${glow}`;
    let m = this.materials.get(key);
    if (!m) {
      if (glow) {
        const basic = new THREE.MeshBasicMaterial({ color, fog: false });
        this.glowing.push({ material: basic, color: basic.color.clone() });
        m = basic;
      } else {
        m = new THREE.MeshStandardMaterial({ color, roughness });
      }
      this.materials.set(key, m);
    }
    return m;
  }

  add(geometry: THREE.BufferGeometry, color: Paint, position: Vec3, rotation?: Rotation, scale?: Vec3) {
    const mesh = new THREE.Mesh(geometry, typeof color === 'string' ? this.material(color) : color);
    mesh.position.set(...position);
    if (rotation) mesh.rotation.set(...rotation);
    if (scale) mesh.scale.set(...scale);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.parent.add(mesh);
    this.geometries.push(geometry);
    return mesh;
  }

  /**
   * A box whose `position` is the centre of its bottom face, so it stands on what is below. Its
   * edges are slightly rounded, as real furniture and buildings are, so they catch the light.
   */
  box(size: Vec3, position: Vec3, color: Paint, rotationY = 0) {
    const radius = Math.min(0.03, Math.min(...size) * 0.25);
    const geometry = radius > 0.004 ? new RoundedBoxGeometry(size[0], size[1], size[2], 2, radius) : new THREE.BoxGeometry(...size);
    return this.add(geometry, color, [position[0], position[1] + size[1] / 2, position[2]], [0, rotationY, 0]);
  }

  /** An upright cylinder standing on `position`. */
  cylinder(radius: number, height: number, position: Vec3, color: Paint, top = radius) {
    return this.add(new THREE.CylinderGeometry(top, radius, height, 20), color, [position[0], position[1] + height / 2, position[2]]);
  }

  sphere(radius: number, position: Vec3, color: Paint, scale?: Vec3) {
    return this.add(new THREE.SphereGeometry(radius, 20, 14), color, position, undefined, scale);
  }

  cone(radius: number, height: number, position: Vec3, color: Paint, sides = 20) {
    return this.add(new THREE.ConeGeometry(radius, height, sides), color, [position[0], position[1] + height / 2, position[2]]);
  }

  /** A flat shape lying on the ground (paths, rugs, water), slightly raised to avoid flicker. */
  patch(geometry: THREE.BufferGeometry, position: Vec3, color: Paint, lift = 0.004) {
    const mesh = this.add(geometry, color, [position[0], position[1] + lift, position[2]], [-Math.PI / 2, 0, 0]);
    mesh.castShadow = false;
    return mesh;
  }

  /** A wall: a thin box from `a` to `b` on the ground. */
  wall(a: [number, number], b: [number, number], height: number, color: string, thickness = 0.15) {
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    const mesh = this.box([length, height, thickness], [(a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2], color, -Math.atan2(dz, dx));
    mesh.castShadow = false;
    return mesh;
  }

  /** Keeps a geometry made elsewhere, to dispose with the world. */
  keep(geometry: THREE.BufferGeometry) {
    this.geometries.push(geometry);
    return geometry;
  }

  dispose() {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials.values()) m.dispose();
    for (const o of this.owned) o.dispose();
  }
}

/** Repeatable pseudo-random numbers, so a world looks the same every time it is built. */
function random(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

// ─── Shared scenery pieces ─────────────────────────────────────────────────────────────────

function roundTree(kit: WorldKit, x: number, z: number, size = 1, leaves = '#4f9a3a') {
  S.leafyTree(kit, x, z, size, leaves);
}

function pineTree(kit: WorldKit, x: number, z: number, size = 1) {
  S.pine(kit, x, z, size);
}

function bench(kit: WorldKit, x: number, z: number, rotationY = 0) {
  S.bench(kit, x, z, rotationY);
}

function lampPost(kit: WorldKit, x: number, z: number) {
  S.lampPost(kit, x, z);
}

function building(kit: WorldKit, x: number, z: number, width: number, height: number, color: string, rng: () => number) {
  S.building(kit, x, z, width, height, color, rng);
}

function car(kit: WorldKit, x: number, z: number, color: string, rotationY = 0) {
  S.car(kit, x, z, color, rotationY);
}

function palm(kit: WorldKit, x: number, z: number, lean = 0.25) {
  S.palmTree(kit, x, z, lean);
}

/** A room's back and side walls, a skirting board and a ceiling light. */
function room(kit: WorldKit, wall: string, side: string, floorTrim = '#d9c6a6') {
  kit.wall([-7, -4], [7, -4], 3.4, wall);
  kit.wall([-7, -4], [-7, 9], 3.4, side);
  kit.wall([7, -4], [7, 9], 3.4, side);
  kit.box([14, 0.2, 0.08], [0, 0, -3.92], floorTrim);
  kit.glow([0, 3.2, -0.5], '#fff0d8');
}

function chair(kit: WorldKit, x: number, z: number, rotationY: number, color: string) {
  const group = kit.within(x, z, () => {
    kit.box([0.45, 0.06, 0.45], [0, 0.45, 0], color);
    kit.box([0.45, 0.5, 0.06], [0, 0.48, -0.2], color);
    for (const dx of [-0.19, 0.19]) for (const dz of [-0.19, 0.19]) kit.box([0.04, 0.45, 0.04], [dx, 0, dz], '#4a3a2a');
  });
  group.rotation.y = rotationY;
}

function fence(kit: WorldKit, from: number, to: number, z: number, color = '#efe9dc') {
  kit.box([to - from, 0.08, 0.05], [(from + to) / 2, 0.75, z], color);
  kit.box([to - from, 0.08, 0.05], [(from + to) / 2, 0.4, z], color);
  for (let x = from; x <= to; x += 0.6) kit.box([0.08, 1, 0.06], [x, 0, z], color);
}

function hills(kit: WorldKit, color: string, z: number) {
  for (const [x, r, h] of [
    [-30, 16, 6],
    [-8, 20, 8],
    [18, 18, 7],
    [40, 15, 5],
  ] as const) {
    kit.sphere(r, [x, -r + h, z], color, [1.6, 1, 1]);
  }
}

// ─── The worlds ────────────────────────────────────────────────────────────────────────────

const spot = (id: string, position: Vec3, facing: number, aliases: string[] = [], seat = false, surface?: Vec3): WorldSpot => ({
  id,
  aliases,
  position,
  facing,
  ...(seat && { seat }),
  ...(surface && { surface }),
});

export const STUDIO = 'studio';

export const WORLDS: WorldDef[] = [
  {
    id: STUDIO,
    name: 'Studio (plain)',
    keywords: ['studio', 'stage', 'nowhere', 'blank'],
    sky: '#1d2026',
    horizon: '#1d2026',
    ground: '#2a2e36',
    sun: 2,
    ambient: 1.2,
    grid: true,
    indoor: true,
    spots: [],
    build() {},
  },
  {
    id: 'park',
    name: 'Park',
    keywords: ['park', 'garden', 'meadow', 'outside', 'outdoors'],
    sky: '#6fb3f2',
    horizon: '#dcefff',
    ground: '#6fae4f',
    fog: [30, 90],
    sun: 2.6,
    ambient: 1.1,
    grid: false,
    spots: [
      spot('bench', [2.6, 0, -1.35], 0, ['seat'], true, [2.2, 0.49, -1.8]),
      spot('tree', [-3.6, 0, -2.6], 20, ['big tree']),
      spot('pond', [-4.4, 0, 1.4], -70, ['lake', 'water']),
      spot('lamp', [-1.6, 0, -1.7], 0, ['lamp post', 'light']),
    ],
    build(kit) {
      kit.patch(new THREE.PlaneGeometry(40, 2.6), [0, 0, 0.2], '#d8c49a');
      kit.patch(new THREE.CircleGeometry(2.35, 48), [-6.4, 0, 2.2], '#7d6a4c', 0.005);
      kit.patch(new THREE.CircleGeometry(2.1, 48), [-6.4, 0, 2.2], S.waterMaterial(kit, '#2c6a86'), 0.007);
      S.pondEdge(kit, [-6.4, 2.2], 2.1);
      S.ducks(kit, [-6.4, 2.2], 1.2, 2);
      bench(kit, 2.6, -1.8);
      lampPost(kit, -1.6, -2.3);
      for (const [x, z, s] of [
        [-5, -4.2, 1.1],
        [4.8, -5.2, 1.3],
        [-8.5, -1.2, 1],
        [8, -2.5, 1.2],
        [0.5, -9, 1.4],
        [-3.5, -8.5, 1.2],
        [9.5, -8, 1.3],
        [-11, -6, 1.4],
        [12, 1, 1.1],
        [-12, 3, 1.2],
      ] as const) {
        roundTree(kit, x, z, s);
      }
      const offPath = (x: number, z: number) => Math.abs(z - 0.2) < 1.45 || Math.hypot(x + 6.4, z - 2.2) < 2.5 || (Math.abs(x - 2.6) < 1.1 && Math.abs(z + 1.8) < 0.5);
      S.grass(kit, { area: [-24, 24, -18, 10], count: 9000, avoid: offPath });
      S.flowers(kit, { area: [-11, 11, -6, -2.2], count: 260, avoid: (x, z) => Math.abs(x - 2.6) < 1.2 && z > -2.6 });
      for (const [x, z, size] of [
        [-6, -2, 1.1],
        [6.5, -1.5, 1],
        [3.5, -3.5, 0.9],
        [-9.5, -3.5, 1.2],
      ] as const) {
        S.bush(kit, x, z, size);
      }
      S.rock(kit, -8.6, 0.9, 0.35);
      S.rock(kit, 5.6, -3.9, 0.45);
      S.butterflies(kit, [-6, 6, -5, -2.8], 4);
      S.flock(kit, { centre: [0, 11, -24], radius: [26, 9], count: 7, speed: 0.11 });
    },
  },
  {
    id: 'street',
    name: 'City street',
    keywords: ['street', 'city', 'town', 'sidewalk', 'downtown', 'pavement'],
    sky: '#8fb4d9',
    horizon: '#e7eef5',
    ground: '#b8b6ae',
    fog: [35, 100],
    sun: 2.4,
    ambient: 1.1,
    grid: false,
    spots: [
      spot('door', [1.6, 0, -2.6], 180, ['shop', 'store', 'shop door']),
      spot('bus stop', [-5.4, 0, -1.4], 0, ['bus', 'stop']),
      spot('car', [4.6, 0, 3.3], 180, ['taxi']),
      spot('lamp', [-2.6, 0, 1.1], 0, ['street lamp', 'corner']),
    ],
    build(kit) {
      kit.patch(new THREE.PlaneGeometry(60, 4.2), [0, 0, 5.3], '#3a3b40');
      for (let x = -28; x < 28; x += 3) kit.patch(new THREE.PlaneGeometry(1.4, 0.15), [x, 0, 5.3], '#f1f1e9', 0.008);
      kit.box([60, 0.12, 0.3], [0, 0, 3.1], '#9a9890');
      kit.patch(new THREE.PlaneGeometry(60, 6.6), [0, 0, -0.2], S.pavingMaterial(kit, '#bdbab2', [40, 4.4]), 0.002);
      const rng = random(3);
      const colours = ['#c9806a', '#d9c39a', '#8fa3b8', '#b7a28d', '#9db59a', '#d4a373'];
      let x = -16;
      let i = 0;
      while (x < 16) {
        const width = 3 + Math.floor(rng() * 3);
        building(kit, x + width / 2, -3.5, width - 0.1, 4 + rng() * 6, colours[i++ % colours.length], rng);
        x += width;
      }
      kit.box([1.1, 2.2, 0.08], [1.6, 0, -3.45], '#5b3a24');
      kit.box([3, 0.12, 1.2], [1.6, 2.8, -2.95], '#c8423b');
      kit.box([2.4, 0.08, 1.2], [-5.4, 2.4, -2], '#4a5866');
      kit.box([2.4, 2.4, 0.05], [-5.4, 0, -2.55], '#bcd8e8');
      for (const dx of [-1.15, 1.15]) kit.cylinder(0.04, 2.4, [-5.4 + dx, 0, -1.45], '#4a5866');
      lampPost(kit, -2.6, 2.4);
      lampPost(kit, 7.5, 2.4);
      car(kit, 4.6, 4.6, '#d9493b');
      car(kit, -9, 4.5, '#3b6fd9');
      for (const x of [-11, 11.5]) {
        kit.box([1, 0.45, 1], [x, 0, 2.2], '#8d8a82');
        roundTree(kit, x, 2.2, 0.75);
      }
      S.pigeons(kit, [
        [-7.6, 2.1],
        [-6.9, 2.6],
        [9, 1.9],
        [9.6, 2.5],
      ]);
      S.flock(kit, { centre: [0, 13, -16], radius: [22, 7], count: 6, speed: -0.13, colour: '#7d8290', wing: '#666b78', seed: 37 });
    },
  },
  {
    id: 'home',
    name: 'Living room',
    keywords: ['home', 'house', 'living room', 'room', 'apartment', 'flat', 'indoors', 'inside', 'lounge'],
    sky: '#e9dcc8',
    horizon: '#e9dcc8',
    ground: '#b88a5a',
    sun: 1.5,
    ambient: 1.6,
    grid: false,
    indoor: true,
    spots: [
      spot('sofa', [-2.5, 0, -2.35], 0, ['couch', 'settee'], true),
      spot('tv', [3.1, 0, -2.4], 180, ['television']),
      spot('window', [1.6, 0, -3.3], 180),
      spot('door', [-6.1, 0, -0.5], -90, ['exit']),
      spot('table', [-2.5, 0, -0.55], 180, ['coffee table'], false, [-2.5, 0.44, -1.25]),
    ],
    build(kit) {
      kit.wall([-7, -4], [7, -4], 3.4, '#efe3cf');
      kit.wall([-7, -4], [-7, 9], 3.4, '#e6d6bd');
      kit.wall([7, -4], [7, 9], 3.4, '#e6d6bd');
      kit.box([14, 0.2, 0.08], [0, 0, -3.92], '#d9c6a6');
      kit.patch(new THREE.PlaneGeometry(14, 13), [0, 0, 2.5], S.woodFloorMaterial(kit, '#b88a5a', [7, 7]), 0.002);
      kit.patch(new THREE.CircleGeometry(2.2, 40), [-1, 0, -0.6], '#b5525a');
      kit.box([1.05, 0.6, 0.42], [0.4, 0, -3.7], '#5b3e24');
      S.aquarium(kit, [0.4, 0.6, -3.7]);
      S.wallClock(kit, [5.2, 2.5, -3.9]);
      // Sofa
      kit.box([2.4, 0.45, 0.9], [-2.5, 0, -3], '#4f6d8a');
      kit.box([2.4, 0.55, 0.22], [-2.5, 0.45, -3.38], '#4f6d8a');
      for (const dx of [-1.15, 1.15]) kit.box([0.22, 0.65, 0.9], [-2.5 + dx, 0, -3], '#45627d');
      // Coffee table
      kit.box([1.2, 0.06, 0.6], [-2.5, 0.38, -1.25], '#7a5432');
      for (const dx of [-0.5, 0.5]) for (const dz of [-0.22, 0.22]) kit.box([0.05, 0.38, 0.05], [-2.5 + dx, 0, -1.25 + dz], '#5b3e24');
      // TV
      kit.box([1.8, 0.5, 0.45], [3.1, 0, -3.6], '#5b3e24');
      kit.box([1.6, 0.9, 0.07], [3.1, 0.55, -3.6], '#111114');
      kit.box([1.5, 0.8, 0.02], [3.1, 0.6, -3.56], '#253447');
      // Window
      kit.box([2.2, 1.5, 0.06], [1.2, 1.2, -3.95], '#f4f1ea');
      kit.box([2, 1.3, 0.04], [1.2, 1.3, -3.92], '#a8d4f0');
      // Door
      kit.box([0.08, 2.2, 1.1], [-6.95, 0, -0.5], '#8a5a34');
      // Lamp and plant
      kit.cylinder(0.04, 1.6, [5.6, 0, -3.3], '#2e2e33');
      kit.cone(0.35, 0.45, [5.6, 1.55, -3.3], '#f2e2b8', 24);
      kit.glow([5.6, 1.5, -3], '#ffd9a0');
      kit.glow([0, 3.2, 0], '#fff0d8');
      kit.cylinder(0.25, 0.45, [-5.6, 0, -3.3], '#b86b46', 0.3);
      kit.sphere(0.55, [-5.6, 0.95, -3.3], '#4c8f37');
      // Pictures
      kit.box([0.9, 0.7, 0.04], [-2.5, 1.7, -3.95], '#d9a441');
      kit.box([0.75, 0.55, 0.03], [-2.5, 1.77, -3.92], '#6fa3c9');
    },
  },
  {
    id: 'classroom',
    name: 'Classroom',
    keywords: ['classroom', 'school', 'class', 'lesson', 'college', 'school room'],
    sky: '#e8ecef',
    horizon: '#e8ecef',
    ground: '#c9b38f',
    sun: 1.6,
    ambient: 1.6,
    grid: false,
    indoor: true,
    spots: [
      spot('board', [-1.8, 0, -3.3], 180, ['blackboard', 'chalkboard', 'whiteboard']),
      spot('desk', [1.6, 0, -3.05], 0, ['teacher desk', "teacher's desk"], false, [1.6, 0.75, -2.4]),
      spot('door', [6.3, 0, 0], 90, ['exit']),
      spot('window', [-6.3, 0, 0], -90),
    ],
    build(kit) {
      kit.wall([-7, -4], [7, -4], 3.4, '#f1ece0');
      kit.wall([-7, -4], [-7, 9], 3.4, '#e9e2d2');
      kit.wall([7, -4], [7, 9], 3.4, '#e9e2d2');
      kit.box([4.2, 1.5, 0.08], [-1.2, 0.95, -3.92], '#2e4d3a');
      kit.box([4.4, 0.08, 0.15], [-1.2, 0.9, -3.86], '#8a6a46');
      kit.box([1.6, 0.75, 0.7], [1.6, 0, -2.4], '#8a6040');
      kit.patch(new THREE.PlaneGeometry(14, 13), [0, 0, 2.5], S.woodFloorMaterial(kit, '#c9b38f', [7, 7]), 0.002);
      S.wallClock(kit, [5, 2.45, -3.9], 0.24);
      for (const z of [-0.8, 1.2]) {
        for (const x of [-5, -3.4, 3.4, 5]) {
          kit.box([1, 0.06, 0.6], [x, 0.7, z], '#b98b5a');
          for (const dx of [-0.42, 0.42]) kit.box([0.05, 0.7, 0.5], [x + dx, 0, z], '#6b6f78');
          kit.box([0.45, 0.45, 0.45], [x, 0, z + 0.65], '#c0542f');
        }
      }
      for (const z of [-2, 1, 4]) kit.box([0.05, 1.3, 1.6], [-6.95, 1, z], '#a8d4f0');
      kit.box([0.08, 2.2, 1.1], [6.95, 0, 0], '#7a4f2c');
      kit.glow([0, 3.2, -1], '#f4f6ff');
    },
  },
  {
    id: 'beach',
    name: 'Beach',
    keywords: ['beach', 'sea', 'seaside', 'ocean', 'shore', 'island', 'coast'],
    sky: '#56b3ec',
    horizon: '#d8f0ff',
    ground: '#ecd9a6',
    fog: [40, 120],
    sun: 2.8,
    ambient: 1.2,
    grid: false,
    spots: [
      spot('sea', [0.5, 0, -5], 180, ['water', 'waves', 'ocean']),
      spot('umbrella', [3.6, 0, -0.4], 0, ['towel', 'parasol']),
      spot('palm', [-4.2, 0, -2.2], 30, ['palm tree', 'tree']),
      spot('sandcastle', [-1.8, 0, 1.6], 0, ['castle']),
    ],
    build(kit) {
      kit.patch(new THREE.PlaneGeometry(200, 90), [0, 0, -51], S.waterMaterial(kit, '#1f78b0', 1.6), 0.01);
      S.surf(kit, -6.2);
      S.sailboat(kit, -6, -32);
      S.flock(kit, { centre: [0, 8, -14], radius: [18, 6], count: 5, speed: 0.15, colour: '#f4f4f2', wing: '#d5d9de', seed: 43 });
      kit.sphere(4, [-40, 26, -90], kit.material('#fff1a8', 0.5, true));
      palm(kit, -5, -3);
      palm(kit, 6.5, -2.5, -0.3);
      palm(kit, -9, 1, 0.35);
      kit.cylinder(0.035, 2.2, [3.8, 0, -1.3], '#e9e9e9');
      kit.add(new THREE.ConeGeometry(1.3, 0.6, 16, 1, true), '#e8473c', [3.8, 2.2, -1.3]);
      kit.patch(new THREE.PlaneGeometry(0.9, 1.8), [4.5, 0, -1.4], '#3b8fd9');
      kit.sphere(0.2, [1.6, 0.2, 2], '#f5d33f');
      kit.cone(0.3, 0.5, [-1.8, 0, 2.3], '#d9bf86', 12);
      kit.cone(0.18, 0.4, [-2.2, 0, 2.2], '#d9bf86', 12);
      kit.cone(0.18, 0.4, [-1.4, 0, 2.2], '#d9bf86', 12);
    },
  },
  {
    id: 'forest',
    name: 'Forest',
    keywords: ['forest', 'woods', 'wood', 'jungle', 'camp', 'camping', 'wild', 'mountain'],
    sky: '#8fc2b8',
    horizon: '#cfe6dd',
    ground: '#4f7a3a',
    fog: [12, 55],
    sun: 2.2,
    ambient: 1.1,
    grid: false,
    spots: [
      spot('campfire', [0.4, 0, -1.2], 180, ['fire', 'camp fire']),
      spot('log', [2.8, 0, -0.95], 0, ['seat', 'tree trunk'], true, [3.4, 0.44, -1.35]),
      spot('rock', [-3.4, 0, -1.6], 30, ['stone', 'boulder']),
      spot('tent', [-4.2, 0, 1.2], -60),
    ],
    build(kit) {
      const rng = random(11);
      for (let i = 0; i < 46; i++) {
        const x = (rng() - 0.5) * 36;
        const z = -3.5 - rng() * 22;
        pineTree(kit, x, z, 1 + rng() * 0.9);
      }
      for (const [x, z] of [
        [-9, 1],
        [9, 0.5],
        [-12, 4],
        [11, 4],
      ] as const) {
        pineTree(kit, x, z, 1.4);
      }
      S.campfire(kit, 0.4, -2);
      kit.add(new THREE.CylinderGeometry(0.22, 0.22, 1.8, 14), '#7a5434', [2.8, 0.22, -1.35], [0, 0, Math.PI / 2]);
      for (const dx of [-0.9, 0.9]) kit.add(new THREE.CircleGeometry(0.21, 14), '#c9a06a', [2.8 + dx + Math.sign(dx) * 0.005, 0.22, -1.35], [0, Math.sign(dx) * Math.PI / 2, 0]);
      S.rock(kit, -3.4, -2.4, 0.75);
      S.rock(kit, 5.5, -4.5, 0.5);
      S.rock(kit, -7, -1.5, 0.4);
      S.grass(kit, { area: [-20, 20, -16, 9], count: 6000, avoid: (x, z) => Math.hypot(x - 0.4, z + 2) < 1 || Math.hypot(x + 5, z - 1.2) < 1.3, height: 0.26, seed: 13 });
      for (const [x, z] of [
        [-7.5, -3.5],
        [7, -3],
        [-2, -5.5],
      ] as const) {
        S.bush(kit, x, z, 0.9, '#3f7a35');
      }
      S.flock(kit, { centre: [0, 14, -20], radius: [20, 8], count: 5, speed: 0.1, seed: 47 });
      kit.add(new THREE.ConeGeometry(1.1, 1.5, 4), '#d9843b', [-5, 0.75, 1.2], [0, Math.PI / 4, 0]);
      for (const [x, z] of [
        [-1.5, -3],
        [1.6, -3.4],
        [4, -2],
      ] as const) {
        kit.cylinder(0.04, 0.15, [x, 0, z], '#f2eadb');
        kit.sphere(0.12, [x, 0.17, z], '#d9392f', [1, 0.6, 1]);
      }
    },
  },

  {
    id: 'kitchen',
    name: 'Kitchen',
    keywords: ['kitchen', 'cooking', 'dining room', 'dinner table', 'breakfast table'],
    sky: '#f1e7d6',
    horizon: '#f1e7d6',
    ground: '#c8b8a0',
    sun: 1.5,
    ambient: 1.6,
    grid: false,
    indoor: true,
    spots: [
      spot('stove', [2.4, 0, -2.5], 180, ['cooker', 'oven', 'pot'], false, [2.1, 0.92, -3.3]),
      spot('fridge', [5.0, 0, -2.3], 180, ['refrigerator']),
      spot('sink', [-0.2, 0, -2.5], 180, ['counter', 'worktop'], false, [0.6, 0.92, -3.3]),
      spot('table', [-3.2, 0, 0.2], 180, ['dining table', 'kitchen table'], false, [-3.2, 0.76, -0.75]),
      spot('chair', [-4.25, 0, -0.75], 90, ['seat', 'stool'], true),
      spot('door', [-6.1, 0, 1.2], -90, ['exit']),
      spot('window', [-0.6, 0, -3.0], 180),
    ],
    build(kit) {
      room(kit, '#f4ead8', '#ece0c8');
      for (let x = -6.5; x < 7; x += 0.5) for (let z = -3.9; z < 9; z += 0.5) if ((Math.round(x * 2) + Math.round(z * 2)) % 2 === 0) kit.patch(new THREE.PlaneGeometry(0.5, 0.5), [x + 0.25, 0, z + 0.25], '#d9ccb6', 0.002);
      // Counter with cupboards, sink and stove along the back wall
      kit.box([6.4, 0.88, 0.65], [0.6, 0, -3.55], '#6f8fa8');
      kit.box([6.5, 0.05, 0.7], [0.6, 0.88, -3.55], '#e9e4da');
      for (let x = -2.2; x <= 3.4; x += 0.8) kit.box([0.03, 0.6, 0.02], [x, 0.15, -3.2], '#9fb6c8');
      kit.box([0.7, 0.04, 0.45], [-0.6, 0.9, -3.55], '#b9c2c9');
      kit.cylinder(0.02, 0.3, [-0.6, 0.92, -3.75], '#b9c2c9');
      kit.box([0.8, 0.02, 0.6], [2.1, 0.93, -3.55], '#2b2b30');
      for (const dx of [-0.2, 0.2]) kit.cylinder(0.12, 0.01, [2.1 + dx, 0.95, -3.55], '#55555c');
      kit.cylinder(0.14, 0.18, [1.9, 0.95, -3.55], '#c0c4cc');
      S.steam(kit, [1.9, 1.15, -3.55]);
      S.wallClock(kit, [-3.2, 2.3, -3.9]);
      kit.box([2.6, 0.7, 0.35], [0.4, 1.7, -3.7], '#6f8fa8');
      // Fridge
      kit.box([0.9, 1.9, 0.7], [5.0, 0, -3.5], '#e9edf0');
      kit.box([0.04, 0.5, 0.04], [4.65, 1.1, -3.13], '#9aa0a8');
      // Window over the sink
      kit.box([1.6, 1.0, 0.05], [-0.6, 1.25, -3.93], '#f4f1ea');
      kit.box([1.45, 0.85, 0.04], [-0.6, 1.32, -3.9], '#a8d4f0');
      // Table and chairs
      kit.box([1.6, 0.05, 0.9], [-3.2, 0.72, -0.75], '#9b6a3c');
      for (const dx of [-0.72, 0.72]) for (const dz of [-0.38, 0.38]) kit.box([0.06, 0.72, 0.06], [-3.2 + dx, 0, -0.75 + dz], '#7a5432');
      chair(kit, -4.25, -0.75, Math.PI / 2, '#c0542f');
      chair(kit, -2.15, -0.75, -Math.PI / 2, '#c0542f');
      kit.sphere(0.12, [-3.2, 0.86, -0.75], '#e8964a', [1, 0.6, 1]);
      kit.box([0.08, 2.2, 1.1], [-6.95, 0, 1.2], '#8a5a34');
      kit.glow([0.6, 1.4, -3.3], '#fff3d8');
    },
  },
  {
    id: 'bedroom',
    name: 'Bedroom',
    keywords: ['bedroom', 'bed', 'bedtime', 'nursery', 'kids room', "kid's room"],
    sky: '#e3dcef',
    horizon: '#e3dcef',
    ground: '#b88a5a',
    sun: 1.4,
    ambient: 1.5,
    grid: false,
    indoor: true,
    spots: [
      spot('bed', [-3.0, 0, -1.35], 0, ['bedside'], true, [-3.0, 0.52, -2.4]),
      spot('desk', [3.0, 0, -2.3], 180, ['table'], false, [3.0, 0.76, -3.3]),
      spot('window', [0.5, 0, -3.1], 180),
      spot('wardrobe', [5.6, 0, -2.4], 180, ['closet', 'cupboard']),
      spot('toy box', [-0.9, 0, -1.6], 180, ['toys', 'toybox'], false, [-0.9, 0.5, -2.4]),
      spot('door', [6.1, 0, 0.8], 90, ['exit']),
    ],
    build(kit) {
      room(kit, '#d9e4f2', '#cddaea', '#c9d4e2');
      kit.patch(new THREE.PlaneGeometry(14, 13), [0, 0, 2.5], S.woodFloorMaterial(kit, '#b88a5a', [7, 7]), 0.002);
      kit.patch(new THREE.CircleGeometry(1.8, 40), [0.4, 0, -0.6], '#e3a6b8');
      // Bed with pillow and blanket
      kit.box([1.4, 0.35, 2.2], [-3.0, 0, -2.75], '#8a6040');
      kit.box([1.35, 0.15, 2.1], [-3.0, 0.35, -2.75], '#f4f1ea');
      kit.box([1.38, 0.08, 1.4], [-3.0, 0.5, -2.4], '#5d7fc4');
      kit.box([0.9, 0.14, 0.4], [-3.0, 0.5, -3.55], '#ffffff');
      kit.box([1.4, 0.9, 0.08], [-3.0, 0, -3.88], '#8a6040');
      // Bedside lamp
      kit.box([0.45, 0.5, 0.4], [-1.9, 0, -3.6], '#a87a50');
      kit.cylinder(0.03, 0.3, [-1.9, 0.5, -3.6], '#333');
      kit.cone(0.16, 0.2, [-1.9, 0.75, -3.6], '#f2e2b8', 20);
      kit.glow([-1.9, 0.8, -3.3], '#ffd9a0');
      // Desk and chair
      kit.box([1.4, 0.05, 0.6], [3.0, 0.72, -3.4], '#c99a6a');
      for (const dx of [-0.65, 0.65]) kit.box([0.05, 0.72, 0.55], [3.0 + dx, 0, -3.4], '#a87a50');
      chair(kit, 3.0, -2.6, Math.PI, '#5d7fc4');
      kit.box([0.35, 0.25, 0.25], [2.7, 0.77, -3.45], '#3b6fd9');
      // Wardrobe
      kit.box([1.2, 2.2, 0.6], [5.6, 0, -3.6], '#a87a50');
      kit.box([0.02, 2.0, 0.02], [5.6, 0.1, -3.29], '#7a5432');
      // Window with curtains
      kit.box([1.8, 1.3, 0.05], [0.5, 1.2, -3.93], '#f4f1ea');
      kit.box([1.6, 1.1, 0.04], [0.5, 1.3, -3.9], '#a8d4f0');
      for (const dx of [-1.0, 1.0]) kit.box([0.35, 1.7, 0.05], [0.5 + dx, 1.0, -3.86], '#e3a6b8');
      // Toy box with toys
      kit.box([0.8, 0.45, 0.5], [-0.9, 0, -2.4], '#e8b84a');
      kit.sphere(0.12, [-1.1, 0.57, -2.4], '#e8473c');
      kit.box([0.15, 0.15, 0.15], [-0.7, 0.45, -2.35], '#46a36b');
      kit.box([0.08, 2.2, 1.1], [6.95, 0, 0.8], '#8a5a34');
    },
  },
  {
    id: 'shop',
    name: 'Shop',
    keywords: ['shop', 'store', 'supermarket', 'grocery', 'market', 'toy shop', 'corner shop'],
    sky: '#eef0ea',
    horizon: '#eef0ea',
    ground: '#d6d2c8',
    sun: 1.6,
    ambient: 1.7,
    grid: false,
    indoor: true,
    spots: [
      spot('counter', [0.6, 0, -0.85], 180, ['till', 'checkout', 'cash register', 'register'], false, [0.2, 1.0, -1.8]),
      spot('behind the counter', [0.6, 0, -2.75], 0, ['shopkeeper', 'behind counter']),
      spot('shelf', [-3.8, 0, -2.2], 180, ['shelves', 'aisle']),
      spot('fridge', [4.8, 0, -2.4], 180, ['drinks', 'freezer']),
      spot('door', [-6.1, 0, 0.6], -90, ['exit', 'entrance']),
    ],
    build(kit) {
      room(kit, '#f2efe4', '#e6e2d6');
      // Counter with a till
      kit.box([2.6, 0.95, 0.8], [0.6, 0, -1.8], '#7a5a3a');
      kit.box([2.7, 0.05, 0.9], [0.6, 0.95, -1.8], '#e9e4da');
      kit.box([0.45, 0.3, 0.35], [1.4, 1.0, -1.8], '#3a3a40');
      kit.box([0.35, 0.18, 0.02], [1.4, 1.2, -1.95], '#7fd1a8');
      // Shelves of goods
      const colours = ['#e8473c', '#3b6fd9', '#f2cf3a', '#46a36b', '#ef8a2c', '#8a4fc0'];
      for (const x of [-4.8, -3.0]) {
        kit.box([1.6, 2.0, 0.5], [x, 0, -3.6], '#c9b38f');
        for (let row = 0; row < 4; row++) {
          for (let i = 0; i < 5; i++) kit.box([0.22, 0.3, 0.2], [x - 0.6 + i * 0.3, 0.15 + row * 0.48, -3.4], colours[(i + row + Math.round(x)) % colours.length]);
        }
      }
      // Drinks fridge
      kit.box([1.4, 2.0, 0.7], [4.8, 0, -3.6], '#d9dde2');
      kit.box([1.25, 1.75, 0.02], [4.8, 0.12, -3.24], '#bfe3f2');
      for (let row = 0; row < 4; row++) for (let i = 0; i < 4; i++) kit.cylinder(0.06, 0.25, [4.35 + i * 0.3, 0.2 + row * 0.42, -3.45], colours[(i + row) % colours.length]);
      // Sign and door
      kit.box([2.4, 0.5, 0.05], [0.6, 2.5, -3.93], '#c8423b');
      kit.box([0.08, 2.2, 1.1], [-6.95, 0, 0.6], '#5b3a24');
      kit.glow([0.6, 3.2, -1.5], '#f4f6ff');
    },
  },
  {
    id: 'schoolyard',
    name: 'School yard',
    keywords: ['school yard', 'schoolyard', 'school gate', 'outside school', 'basketball court', 'yard', 'recess', 'break time'],
    sky: '#7fbcef',
    horizon: '#e2f0fb',
    ground: '#9a9890',
    fog: [35, 100],
    sun: 2.5,
    ambient: 1.1,
    grid: false,
    spots: [
      spot('door', [-1.8, 0, -3.7], 180, ['school', 'school door', 'entrance', 'building']),
      spot('hoop', [4.2, 0, -1.8], 180, ['basketball', 'basketball hoop', 'net']),
      spot('bench', [-4.6, 0, -1.4], 0, ['seat'], true, [-4.6, 0.49, -1.85]),
      spot('tree', [6.4, 0, 0.6], -90, ['big tree']),
      spot('gate', [-6.6, 0, -4.4], -90, ['fence', 'exit']),
    ],
    build(kit) {
      kit.patch(new THREE.PlaneGeometry(9, 6), [3, 0, -0.5], '#b06a4a', 0.004);
      kit.patch(new THREE.RingGeometry(1.3, 1.38, 40), [3, 0, -0.5], '#f2f2ee', 0.008);
      kit.patch(new THREE.PlaneGeometry(60, 30), [0, 0, 14], '#6fae4f', 0.002);
      // School building
      kit.box([16, 5, 4], [-1, 0, -8], '#d9a27a');
      kit.box([16.4, 0.4, 4.4], [-1, 5, -8], '#8a4a3a');
      for (let x = -8; x <= 6; x += 2) for (const y of [1.2, 3.2]) if (Math.abs(x + 1.8) > 0.8) kit.box([1.1, 1, 0.05], [x, y, -5.98], '#9fc3dd');
      kit.box([1.4, 2.4, 0.06], [-1.8, 0, -5.97], '#5b3a24');
      kit.box([3, 0.5, 0.05], [-1.8, 2.8, -5.96], '#2f5f8a');
      // Basketball hoop
      kit.cylinder(0.06, 3, [4.2, 0, -3], '#444');
      kit.box([1.2, 0.8, 0.05], [4.2, 2.9, -2.9], '#ffffff');
      kit.add(new THREE.TorusGeometry(0.23, 0.02, 8, 20), '#e8642c', [4.2, 3.0, -2.6], [Math.PI / 2, 0, 0]);
      bench(kit, -4.6, -1.85);
      S.flag(kit, 2.6, -5.4);
      S.flock(kit, { centre: [0, 12, -18], radius: [22, 7], count: 6, speed: 0.12, seed: 53 });
      roundTree(kit, 7.6, 0.2, 1.3);
      roundTree(kit, -9, -3, 1.2);
      fence(kit, -16, -10.2, -5.4);
      fence(kit, 7.4, 16, -5.4);
      kit.box([1.2, 0.1, 0.1], [-9.6, 1.2, -5.4], '#efe9dc');
    },
  },
  {
    id: 'playground',
    name: 'Playground',
    keywords: ['playground', 'swings', 'slide', 'sandpit', 'sandbox', 'seesaw', 'play park'],
    sky: '#6fb3f2',
    horizon: '#dcefff',
    ground: '#6fae4f',
    fog: [30, 90],
    sun: 2.6,
    ambient: 1.1,
    grid: false,
    spots: [
      spot('slide', [-3.2, 0, -1.2], 180, ['ladder']),
      spot('swings', [2.5, 0, -2.2], 0, ['swing'], true),
      spot('sandbox', [1.7, 0, 2.4], -90, ['sandpit', 'sand'], false, [0.4, 0.15, 2.4]),
      spot('seesaw', [5.4, 0, -0.2], -90, ['see-saw', 'teeter']),
      spot('bench', [-5.8, 0, 0.6], 90, ['seat'], true),
    ],
    build(kit) {
      kit.patch(new THREE.CircleGeometry(7, 48), [0, 0, -1], '#d9b98a', 0.004);
      // Slide
      kit.box([0.9, 1.8, 0.9], [-3.2, 0, -2.6], '#e8473c');
      kit.box([0.9, 0.08, 0.9], [-3.2, 1.8, -2.6], '#f6d54a');
      kit.add(new THREE.BoxGeometry(0.7, 0.06, 2.6), '#3b8fd9', [-3.2, 0.95, -1.2], [-0.62, 0, 0]);
      for (let y = 0.3; y < 1.8; y += 0.4) kit.box([0.9, 0.05, 0.08], [-3.2, y, -3.1], '#f6d54a');
      // Swings
      for (const dx of [-1.6, 1.6]) {
        kit.add(new THREE.CylinderGeometry(0.06, 0.06, 2.6, 10), '#3b6fd9', [2.5 + dx, 1.25, -2.65], [0.25, 0, 0]);
        kit.add(new THREE.CylinderGeometry(0.06, 0.06, 2.6, 10), '#3b6fd9', [2.5 + dx, 1.25, -3.25], [-0.25, 0, 0]);
      }
      kit.add(new THREE.CylinderGeometry(0.06, 0.06, 3.4, 10), '#3b6fd9', [2.5, 2.5, -2.95], [0, 0, Math.PI / 2]);
      for (const dx of [-0.7, 0.7]) {
        for (const dz of [-0.2, 0.2]) kit.cylinder(0.01, 2.0, [2.5 + dx + dz * 0.3, 0.48, -2.95], '#777');
        kit.box([0.5, 0.05, 0.25], [2.5 + dx, 0.45, -2.95], '#2b2b30');
      }
      // Sandbox
      kit.box([2.4, 0.15, 1.6], [0, 0, 2.4], '#a87a50');
      kit.box([2.2, 0.16, 1.4], [0, 0, 2.4], '#ecd9a6');
      kit.cone(0.15, 0.2, [-0.5, 0.15, 2.3], '#d9453b', 12);
      // Seesaw
      kit.box([0.25, 0.4, 0.25], [5.4, 0, -1.2], '#46a36b');
      kit.add(new THREE.BoxGeometry(3, 0.08, 0.3), '#f2a93b', [5.4, 0.45, -1.2], [0, 0, 0.18]);
      bench(kit, -6.3, 0.6, Math.PI / 2);
      S.grass(kit, { area: [-24, 24, -18, 10], count: 7000, avoid: (x, z) => Math.hypot(x, z + 1) < 7.2, seed: 17 });
      S.butterflies(kit, [-9, 9, -6, -3], 3, 57);
      S.flock(kit, { centre: [0, 11, -22], radius: [24, 8], count: 6, speed: 0.11, seed: 59 });
      roundTree(kit, -7, -4, 1.3);
      roundTree(kit, 7.5, -4.5, 1.2);
      roundTree(kit, 0, -8, 1.4);
      fence(kit, -10, 10, -6, '#d9cbb0');
    },
  },
  {
    id: 'road',
    name: 'Country road',
    keywords: ['road', 'highway', 'roadside', 'country road', 'driving', 'car', 'bus', 'journey', 'trip', 'countryside'],
    sky: '#79b8ee',
    horizon: '#e4f1fb',
    ground: '#7db35a',
    fog: [40, 140],
    sun: 2.7,
    ambient: 1.1,
    grid: false,
    spots: [
      spot('car', [2.4, 0, -2.3], 180, ['car door', 'taxi']),
      spot('road', [-0.5, 0, -3.2], 180, ['middle of the road', 'lane']),
      spot('sign', [-4.4, 0, -1.6], 0, ['bus stop', 'signpost', 'road sign']),
      spot('tree', [-6.4, 0, 0.6], 60, ['big tree']),
      spot('fence', [6.6, 0, -0.4], 180, ['field', 'gate']),
    ],
    build(kit) {
      kit.patch(new THREE.PlaneGeometry(240, 5), [0, 0, -5], '#3c3d42');
      for (let x = -60; x < 60; x += 4) kit.patch(new THREE.PlaneGeometry(2, 0.14), [x, 0, -5], '#f1e7b0', 0.008);
      kit.patch(new THREE.PlaneGeometry(240, 0.12), [0, 0, -2.6], '#e9e9e2', 0.008);
      car(kit, 3.6, -3.6, '#d9493b');
      S.traffic(kit, { z: -6.25, direction: -1, speed: 9, colours: ['#3b6fd9', '#e9e9e6', '#2f8f5a'], span: 45 });
      // Signpost
      kit.cylinder(0.05, 2.4, [-4.4, 0, -2.2], '#8a8d93');
      kit.add(new THREE.CircleGeometry(0.35, 24), '#2f6fbf', [-4.4, 2.3, -2.16]);
      // Fields, fences, trees and hills
      kit.patch(new THREE.PlaneGeometry(240, 60), [0, 0, -38], '#8fbf5f', 0.003);
      for (let i = 0; i < 8; i++) kit.patch(new THREE.PlaneGeometry(240, 1.2), [0, 0, -12 - i * 3], i % 2 ? '#9fcc6a' : '#86b552', 0.005);
      fence(kit, 6.2, 16, -1.2, '#9a7449');
      roundTree(kit, -6.4, -0.6, 1.3);
      roundTree(kit, 9, -1, 1.1);
      for (let i = 0; i < 9; i++) roundTree(kit, -36 + i * 9, -16 - (i % 3) * 4, 1.2 + (i % 2) * 0.3);
      hills(kit, '#6c9c50', -70);
      S.grass(kit, { area: [-26, 26, -1.8, 9], count: 7000, avoid: (x, z) => z > -1.6 && z < -1 && x > 6, seed: 19 });
      S.flock(kit, { centre: [0, 12, -24], radius: [26, 9], count: 7, speed: 0.1, seed: 61 });
    },
  },
  {
    id: 'farm',
    name: 'Farm',
    keywords: ['farm', 'farmyard', 'barn', 'ranch', 'field', 'fields', 'countryside farm', 'cottage'],
    sky: '#74b6ee',
    horizon: '#e6f2fb',
    ground: '#86b552',
    fog: [35, 120],
    sun: 2.6,
    ambient: 1.1,
    grid: false,
    spots: [
      spot('barn', [-4.2, 0, -3.9], 180, ['barn door', 'stable', 'shed']),
      spot('haystack', [2.6, 0, -1.4], 0, ['hay', 'hay bale', 'bale', 'straw'], true),
      spot('fence', [5.6, 0, -3.4], 180, ['gate']),
      spot('tractor', [-0.4, 0, -3.3], 180, ['truck']),
      spot('scarecrow', [6.4, 0, -3.5], 180, ['field', 'crops']),
    ],
    build(kit) {
      // A red barn with a pitched roof, white trim and big doors.
      kit.box([5, 3.2, 4], [-4.2, 0, -7], '#b8432f');
      // The roof: a square beam turned on its edge and flattened, its lower half hidden in the barn.
      kit.within(-4.2, -7, () => kit.add(new THREE.BoxGeometry(3.6, 3.6, 4.3), '#5a4a42', [0, 3.2 / 0.55, 0], [0, 0, Math.PI / 4])).scale.y = 0.55;
      kit.box([2.2, 2.4, 0.06], [-4.2, 0, -4.97], '#8c2f22');
      for (const s of [-1, 1]) kit.add(new THREE.BoxGeometry(0.08, 3.2, 0.06), '#f2efe6', [-4.2 + s * 1.05, 1.2, -4.93], [0, 0, s * 0.72]);
      kit.box([2.3, 0.1, 0.08], [-4.2, 2.4, -4.93], '#f2efe6');
      // Hay bales to sit on.
      for (const [x, y, z] of [
        [2.2, 0, -2.1],
        [3.3, 0, -2.1],
        [2.75, 0.62, -2.1],
      ] as const) {
        kit.add(new THREE.CylinderGeometry(0.42, 0.42, 1, 18), '#d9b65a', [x, y + 0.42, z], [0, 0, Math.PI / 2]);
      }
      // A little tractor.
      kit.within(-0.4, -4.6, () => {
        kit.box([1.6, 0.7, 1], [0, 0.45, 0], '#3f8f3a');
        kit.box([0.8, 0.9, 0.9], [-0.35, 1.15, 0], '#3f8f3a');
        kit.box([0.7, 0.55, 0.8], [-0.35, 1.25, 0.02], '#bfe3f2');
        kit.cylinder(0.06, 0.6, [0.55, 1.15, 0], '#333');
        for (const s of [-1, 1]) {
          kit.add(new THREE.CylinderGeometry(0.55, 0.55, 0.3, 20), '#2b2b2b', [-0.45, 0.55, s * 0.62], [Math.PI / 2, 0, 0]);
          kit.add(new THREE.CylinderGeometry(0.32, 0.32, 0.25, 18), '#2b2b2b', [0.6, 0.32, s * 0.55], [Math.PI / 2, 0, 0]);
          kit.add(new THREE.CylinderGeometry(0.2, 0.2, 0.32, 14), '#e8c33a', [-0.45, 0.55, s * 0.62], [Math.PI / 2, 0, 0]);
        }
      });
      // A scarecrow in the field.
      kit.within(6.6, -5.6, () => {
        kit.cylinder(0.05, 1.9, [0, 0, 0], '#7a5434');
        kit.add(new THREE.CylinderGeometry(0.04, 0.04, 1.4, 8), '#7a5434', [0, 1.45, 0], [0, 0, Math.PI / 2]);
        kit.box([0.55, 0.65, 0.3], [0, 1.0, 0], '#4f7fb8');
        kit.sphere(0.2, [0, 1.85, 0], '#e2c58a');
        kit.cone(0.32, 0.35, [0, 1.98, 0], '#8a6a3a', 16);
      });
      fence(kit, 4, 14, -4.2, '#9a7449');
      fence(kit, -14, -7.2, -4.2, '#9a7449');
      // Rows of crops, then hills.
      for (let i = 0; i < 7; i++) kit.patch(new THREE.PlaneGeometry(10, 0.5), [9, 0, -6 - i * 1], i % 2 ? '#6f9a3a' : '#8a6a44', 0.005);
      for (let i = 0; i < 10; i++) kit.patch(new THREE.PlaneGeometry(240, 2), [0, 0, -16 - i * 4], i % 2 ? '#a4c766' : '#8fb85a', 0.003);
      hills(kit, '#79a656', -70);
      roundTree(kit, -9.5, -2.5, 1.3);
      roundTree(kit, 11, -1.2, 1.1);
      roundTree(kit, -1, -12, 1.4);
      S.grass(kit, { area: [-24, 24, -4, 10], count: 6000, avoid: (x, z) => Math.abs(x - 2.75) < 1.3 && Math.abs(z + 2.1) < 0.7, seed: 23 });
      S.flowers(kit, { area: [-12, 12, 2, 6], count: 120, seed: 29 });
      S.flock(kit, { centre: [0, 12, -24], radius: [26, 9], count: 6, speed: 0.1, seed: 67 });
    },
  },
  {
    id: 'snow',
    name: 'Snowy village',
    keywords: ['snow', 'snowy', 'winter', 'christmas', 'north pole', 'arctic', 'ice', 'icy', 'frozen', 'ski', 'igloo', 'snowman'],
    sky: '#9fbcd8',
    horizon: '#dfe7ef',
    ground: '#d5dde6',
    fog: [30, 100],
    sun: 1.8,
    ambient: 1.0,
    grid: false,
    spots: [
      spot('snowman', [1.9, 0, -1.4], 0, ['snow man']),
      spot('cabin', [-4.2, 0, -3.2], 180, ['door', 'house', 'hut', 'cottage']),
      spot('pond', [4.6, 0, 1.2], -90, ['ice', 'frozen pond', 'lake', 'ice rink']),
      spot('tree', [-5.6, 0, 0.9], 60, ['christmas tree', 'pine']),
      spot('sled', [-1.6, 0, 1.6], 0, ['sledge', 'sleigh']),
    ],
    build(kit) {
      // Snow-covered pines.
      const rng = random(71);
      const snowyPine = (x: number, z: number, size: number) => {
        pineTree(kit, x, z, size);
        for (let k = 0; k < 5; k++) {
          const t = k / 4;
          kit.cone((1.25 - 0.85 * t) * size * 0.72, (1.15 - 0.3 * t) * size * 0.5, [x, (0.75 + t * 2.3) * size + (1.15 - 0.3 * t) * size * 0.42, z], '#dfe6ee', 14);
        }
      };
      for (let i = 0; i < 22; i++) snowyPine((rng() - 0.5) * 34, -5 - rng() * 18, 0.9 + rng() * 0.8);
      snowyPine(-6.8, -0.4, 1.2);
      snowyPine(9.5, -2, 1.3);
      // A log cabin with a glowing window and a smoking chimney.
      kit.within(-4.2, -5.6, () => {
        kit.box([4, 2.4, 3.2], [0, 0, 0], '#6b4a2e');
        for (let y = 0.3; y < 2.4; y += 0.3) kit.box([4.02, 0.03, 0.02], [0, y, 1.61], '#4a3220');
        for (const s of [-1, 1]) kit.add(new THREE.BoxGeometry(4.6, 0.25, 2.3), '#dfe6ee', [0, 2.95, s * 0.95], [s * 0.6, 0, 0]);
        kit.box([1, 1.9, 0.06], [0, 0, 1.63], '#4a2f1c');
        kit.box([0.8, 0.7, 0.05], [1.3, 1, 1.63], kit.material('#ffcf7a', 0.5, true));
        kit.box([0.5, 1.2, 0.5], [1.2, 2.6, -0.5], '#7d7a76');
        kit.glow([1.3, 1.3, 2.2], '#ffcf7a');
      });
      S.steam(kit, [-3, 4.1, -6.1]);
      // A snowman with a carrot nose and a scarf.
      kit.within(1.9, -2.2, () => {
        kit.sphere(0.45, [0, 0.4, 0], '#e2e8ee');
        kit.sphere(0.33, [0, 1.05, 0], '#e2e8ee');
        kit.sphere(0.23, [0, 1.55, 0], '#e2e8ee');
        kit.add(new THREE.ConeGeometry(0.045, 0.25, 10), '#ef8a2c', [0, 1.55, 0.32], [Math.PI / 2, 0, 0]);
        for (const s of [-1, 1]) kit.sphere(0.03, [s * 0.08, 1.63, 0.2], '#1d1d1f');
        for (let i = 0; i < 3; i++) kit.sphere(0.035, [0, 0.95 + i * 0.12, 0.32 - Math.abs(i - 1) * 0.01], '#1d1d1f');
        kit.add(new THREE.TorusGeometry(0.22, 0.05, 8, 20), '#c8423b', [0, 1.33, 0], [Math.PI / 2, 0, 0]);
        kit.cylinder(0.17, 0.25, [0, 1.73, 0], '#222');
        kit.cylinder(0.26, 0.03, [0, 1.72, 0], '#222');
      });
      // A frozen pond and a wooden sled.
      kit.patch(new THREE.CircleGeometry(2.4, 40), [6.6, 0, 1.4], '#bcd9ea', 0.006);
      kit.within(-1.6, 2.4, () => {
        kit.box([0.5, 0.06, 1.1], [0, 0.18, 0], '#a0522d');
        for (const s of [-1, 1]) kit.box([0.04, 0.18, 1.2], [s * 0.22, 0, 0], '#c8423b');
      });
      for (const [x, z, s] of [
        [-10, 3, 0.4],
        [6, -3.5, 0.5],
        [-2.5, -4, 0.35],
      ] as const) {
        kit.sphere(s, [x, 0, z], '#dfe6ee', [1.6, 0.7, 1.2]);
      }
      hills(kit, '#d3dce6', -60);
    },
  },
  {
    id: 'desert',
    name: 'Desert',
    keywords: ['desert', 'dunes', 'sand dunes', 'sahara', 'cactus', 'oasis', 'wild west', 'canyon', 'egypt', 'pyramid'],
    sky: '#6fb0e8',
    horizon: '#f6e3c4',
    ground: '#e2c28a',
    fog: [40, 150],
    sun: 3,
    ambient: 1.15,
    grid: false,
    spots: [
      spot('cactus', [-2.6, 0, -1.6], 30, ['cacti']),
      spot('rock', [3.6, 0, -2], -20, ['rocks', 'boulder', 'stone'], true),
      spot('oasis', [6.6, 0, 1.4], -90, ['water', 'pool', 'well', 'palm', 'palm tree']),
      spot('pyramid', [-1, 0, -5], 180, ['pyramids', 'tomb']),
    ],
    build(kit) {
      // Rolling dunes and far-off pyramids.
      for (const [x, z, r, h] of [
        [-18, -22, 10, 2.2],
        [6, -26, 13, 3],
        [26, -20, 9, 2],
        [-34, -30, 12, 3.4],
      ] as const) {
        kit.sphere(r, [x, -r + h, z], '#dcb878', [1.8, 1, 1]);
      }
      kit.add(new THREE.ConeGeometry(7, 6.5, 4), '#d8b56e', [-12, 3.25, -40], [0, Math.PI / 4, 0]);
      kit.add(new THREE.ConeGeometry(4.5, 4.2, 4), '#d3ae66', [-2, 2.1, -46], [0, Math.PI / 4, 0]);
      const cactus = (x: number, z: number, size: number) =>
        kit.within(x, z, () => {
          kit.cylinder(0.18 * size, 2.2 * size, [0, 0, 0], '#4f8a3a', 0.16 * size);
          kit.sphere(0.16 * size, [0, 2.2 * size, 0], '#4f8a3a');
          for (const [s, y, h] of [
            [1, 0.9, 0.7],
            [-1, 1.25, 0.55],
          ] as const) {
            kit.add(new THREE.CylinderGeometry(0.11 * size, 0.11 * size, 0.45 * size, 12), '#4f8a3a', [s * 0.3 * size, y * size, 0], [0, 0, Math.PI / 2]);
            kit.cylinder(0.11 * size, h * size, [s * 0.5 * size, y * size, 0], '#4f8a3a');
            kit.sphere(0.11 * size, [s * 0.5 * size, (y + h) * size, 0], '#4f8a3a');
          }
        });
      cactus(-2.6, -2.4, 1);
      cactus(-7, -4, 1.3);
      cactus(9, -5, 0.9);
      cactus(-11, 1, 0.8);
      S.rock(kit, 3.6, -2.6, 0.7, false);
      S.rock(kit, 5, -3.4, 0.45, false);
      S.rock(kit, -5, 2.5, 0.35, false);
      // A small oasis with palms.
      kit.patch(new THREE.CircleGeometry(1.9, 36), [7.6, 0, 1.4], '#c9a66a', 0.005);
      kit.patch(new THREE.CircleGeometry(1.7, 36), [7.6, 0, 1.4], S.waterMaterial(kit, '#2d86a8'), 0.007);
      palm(kit, 9.2, 0, -0.3);
      palm(kit, 6.2, -0.4, 0.3);
      S.flock(kit, { centre: [0, 16, -26], radius: [20, 8], count: 3, speed: 0.08, colour: '#4a3a30', wing: '#3a2c24', size: 1.4, seed: 73 });
    },
  },
  {
    id: 'moon',
    name: 'Moon (space)',
    keywords: ['moon', 'space', 'outer space', 'planet', 'rocket', 'spaceship', 'space ship', 'astronaut', 'galaxy', 'alien planet', 'mars'],
    sky: '#03040a',
    horizon: '#0b0e1c',
    ground: '#8e8e93',
    sun: 3,
    ambient: 0.75,
    grid: false,
    indoor: true,
    stars: true,
    spots: [
      spot('rocket', [-3.2, 0, -1.8], 180, ['spaceship', 'space ship', 'ship', 'ladder']),
      spot('crater', [2.8, 0, -0.6], -30, ['hole']),
      spot('flag', [0.4, 0, -3], 180),
      spot('rover', [5.2, 0, -2.6], 180, ['moon buggy', 'buggy', 'car']),
    ],
    build(kit) {
      // Craters: a darker floor inside a raised rim.
      const crater = (x: number, z: number, r: number) => {
        kit.patch(new THREE.CircleGeometry(r, 32), [x, 0, z], '#6e6e74', 0.004);
        kit.add(new THREE.TorusGeometry(r, r * 0.12, 8, 32), '#9a9aa0', [x, 0, z], [Math.PI / 2, 0, 0], [1, 1, 0.5]);
      };
      crater(2.8, 1.2, 1.4);
      crater(-6, 2.5, 0.9);
      crater(7, -6, 2.4);
      crater(-9, -8, 3);
      crater(1, -12, 2);
      for (const [x, z, s] of [
        [-1.5, 2.4, 0.3],
        [5.5, 0.5, 0.45],
        [-7, -3, 0.6],
        [9, -1, 0.35],
      ] as const) {
        S.rock(kit, x, z, s, false);
      }
      // A rocket on its fins.
      kit.within(-3.2, -3.4, () => {
        kit.cylinder(0.55, 3.6, [0, 0.4, 0], '#e9ecf0');
        kit.cone(0.55, 1.3, [0, 4.0, 0], '#d9453b', 24);
        kit.add(new THREE.CircleGeometry(0.22, 20), '#7fb6e6', [0, 3.0, 0.56]);
        for (let i = 0; i < 3; i++) {
          const a = (i / 3) * Math.PI * 2;
          const fin = kit.box([0.08, 1.1, 0.7], [Math.sin(a) * 0.6, 0, Math.cos(a) * 0.6], '#d9453b');
          fin.rotation.y = a;
        }
        kit.cylinder(0.35, 0.4, [0, 0, 0], '#555a62', 0.45);
        for (let y = 0.2; y < 1.6; y += 0.3) kit.box([0.4, 0.04, 0.04], [0.3, y, 0.6], '#b0b5bc');
      });
      // A flag and a little rover.
      kit.cylinder(0.025, 1.8, [0.4, 0, -3.6], '#d0d3d8');
      kit.box([0.8, 0.5, 0.02], [0.82, 1.25, -3.6], '#3b6fd9');
      kit.within(5.2, -3.6, () => {
        kit.box([1.3, 0.25, 0.8], [0, 0.35, 0], '#c9ccd2');
        kit.box([0.3, 0.3, 0.3], [-0.3, 0.6, 0], '#7d828a');
        kit.add(new THREE.CircleGeometry(0.35, 20), '#d9b44a', [0.3, 0.95, 0], [-0.6, 0, 0]);
        for (const dx of [-0.5, 0.5]) for (const dz of [-0.45, 0.45]) kit.add(new THREE.CylinderGeometry(0.2, 0.2, 0.12, 16), '#3a3a3e', [dx, 0.2, dz], [Math.PI / 2, 0, 0]);
      });
      // The Earth hanging in the black sky.
      kit.sphere(5, [28, 24, -90], kit.material('#3f78c8', 0.5, true));
      kit.sphere(5.05, [28, 24, -90], kit.material('#4f9a4a', 0.5, true), [0.55, 0.6, 0.4]);
      hills(kit, '#7a7a80', -60);
    },
  },
  {
    id: 'castle',
    name: 'Castle',
    keywords: ['castle', 'palace', 'kingdom', 'royal', 'fortress', 'knight', 'knights', 'medieval', 'courtyard', 'throne'],
    sky: '#7fb6ea',
    horizon: '#e4eef8',
    ground: '#8fae6a',
    fog: [35, 110],
    sun: 2.5,
    ambient: 1.1,
    grid: false,
    spots: [
      spot('gate', [0, 0, -3.6], 180, ['castle gate', 'door', 'entrance', 'drawbridge']),
      spot('tower', [-5.2, 0, -3.4], 150, ['towers', 'turret']),
      spot('well', [3.6, 0, -0.6], -60, ['fountain'], false, [3.6, 0.7, -1.4]),
      spot('steps', [-2.6, 0, -1.2], 0, ['stairs'], true),
    ],
    build(kit) {
      const stone = '#b9b2a6';
      kit.patch(new THREE.PlaneGeometry(18, 12), [0, 0, 0], S.pavingMaterial(kit, '#bdb6aa', [11, 7]), 0.003);
      // The curtain wall with battlements, and the gate.
      kit.box([22, 4.2, 1.2], [0, 0, -6.2], stone);
      for (let x = -10.6; x <= 10.6; x += 0.9) kit.box([0.5, 0.5, 1.2], [x, 4.2, -6.2], stone);
      kit.box([2.6, 3.2, 0.1], [0, 0, -5.56], '#3a2a1e');
      kit.add(new THREE.CylinderGeometry(1.3, 1.3, 0.12, 24, 1, false, 0, Math.PI), '#3a2a1e', [0, 3.2, -5.55], [Math.PI / 2, Math.PI / 2, 0]);
      for (let x = -1.1; x <= 1.1; x += 0.37) kit.box([0.06, 3.2, 0.06], [x, 0, -5.5], '#2a2a2e');
      // Round towers with pointed roofs and flags.
      for (const [x, h] of [
        [-5.6, 6.5],
        [5.6, 6.5],
        [-11, 7.5],
        [11, 7.5],
      ] as const) {
        kit.cylinder(1.4, h, [x, 0, -6.2], stone);
        kit.cone(1.7, 2.6, [x, h, -6.2], '#4f5f9a', 24);
        kit.box([0.4, 0.8, 0.08], [x, h - 2.5, -4.78], '#3a3a40');
      }
      S.flag(kit, -5.6, -6.2, ['#c8423b', '#e8c33a']);
      S.flag(kit, 5.6, -6.2, ['#c8423b', '#e8c33a']);
      // A stone well and steps.
      kit.within(3.6, -1.4, () => {
        kit.cylinder(0.75, 0.7, [0, 0, 0], '#a39c90');
        kit.patch(new THREE.CircleGeometry(0.6, 24), [0, 0.7, 0], '#24445a', 0.001);
        for (const s of [-1, 1]) kit.cylinder(0.06, 1.6, [s * 0.7, 0.7, 0], '#6b4a2e');
        kit.add(new THREE.ConeGeometry(1.1, 0.7, 4), '#8c3a2a', [0, 2.6, 0], [0, Math.PI / 4, 0]);
      });
      for (let i = 0; i < 3; i++) kit.box([2.4, 0.18, 0.45 - i * 0.12], [-2.6, i * 0.18, -2.2 - i * 0.12], '#a39c90');
      roundTree(kit, -9, -2, 1.2);
      roundTree(kit, 9.5, -1.5, 1.1);
      hills(kit, '#6c9c50', -60);
      S.grass(kit, { area: [-24, 24, -5.5, 10], count: 5000, avoid: (x, z) => Math.abs(x) < 9.2 && z > -5.6 && z < 6.2, seed: 31 });
      S.flock(kit, { centre: [0, 14, -20], radius: [22, 8], count: 5, speed: 0.11, seed: 79 });
    },
  },
  {
    id: 'library',
    name: 'Library',
    keywords: ['library', 'bookshop', 'book shop', 'bookstore', 'study', 'reading room', 'books'],
    sky: '#efe2cc',
    horizon: '#efe2cc',
    ground: '#9a6a44',
    sun: 1.5,
    ambient: 1.55,
    grid: false,
    indoor: true,
    spots: [
      spot('shelf', [-2.6, 0, -2.6], 180, ['shelves', 'bookshelf', 'bookcase', 'books']),
      spot('table', [2.2, 0, -0.45], 180, ['desk', 'reading table'], false, [2.2, 0.76, -1.35]),
      spot('armchair', [-4.6, 0, 0.6], 60, ['chair', 'seat', 'sofa'], true),
      spot('desk', [5, 0, -2.2], 180, ['front desk', 'librarian', 'counter'], false, [5, 1.0, -3]),
      spot('door', [-6.1, 0, 2.2], -90, ['exit']),
    ],
    build(kit) {
      room(kit, '#e9dcc4', '#e0d0b4');
      kit.patch(new THREE.PlaneGeometry(14, 13), [0, 0, 2.5], S.woodFloorMaterial(kit, '#9a6a44', [7, 7]), 0.002);
      kit.patch(new THREE.PlaneGeometry(3.2, 2.2), [2.2, 0, -1.05], '#7a2f3a');
      // Tall shelves of books.
      const spines = ['#8c2f2f', '#2f5f8a', '#3f7a3a', '#c99a3a', '#6b3f7a', '#3a3a40', '#b8643a'];
      const rng = random(83);
      for (const x of [-5.4, -3.6, -1.8, 0]) {
        kit.box([1.7, 2.6, 0.45], [x, 0, -3.7], '#6b4a2e');
        for (let row = 0; row < 5; row++) {
          let along = -0.75;
          while (along < 0.7) {
            const w = 0.18 + rng() * 0.2;
            const h = 0.3 + rng() * 0.12;
            kit.box([Math.min(w, 0.75 - along) - 0.01, h, 0.3], [x + along + w / 2, 0.1 + row * 0.5, -3.55], spines[Math.floor(rng() * spines.length)]);
            along += w;
          }
        }
      }
      // A reading table with chairs and a green lamp.
      kit.box([2.2, 0.05, 1.1], [2.2, 0.72, -1.35], '#7a5432');
      for (const dx of [-0.95, 0.95]) for (const dz of [-0.45, 0.45]) kit.box([0.06, 0.72, 0.06], [2.2 + dx, 0, -1.35 + dz], '#5b3e24');
      chair(kit, 1.6, -2.2, 0, '#7a2f3a');
      chair(kit, 2.8, -2.2, 0, '#7a2f3a');
      kit.cylinder(0.02, 0.35, [2.6, 0.77, -1.45], '#c9a64a');
      kit.add(new THREE.CylinderGeometry(0.06, 0.18, 0.14, 16, 1, true), '#2f6b4a', [2.6, 1.15, -1.45]);
      kit.glow([2.6, 1.05, -1.25], '#ffe2a8');
      kit.box([0.3, 0.06, 0.22], [1.8, 0.77, -1.25], '#2f5f8a');
      // An armchair, the front desk and a globe.
      kit.within(-4.6, -0.4, () => {
        kit.box([1, 0.45, 0.9], [0, 0, 0], '#8c3a2a');
        kit.box([1, 0.7, 0.2], [0, 0.45, -0.35], '#8c3a2a');
        for (const s of [-1, 1]) kit.box([0.18, 0.62, 0.9], [s * 0.5, 0, 0], '#7a3024');
      }).rotation.y = 1;
      kit.box([2, 1, 0.7], [5, 0, -3], '#7a5432');
      kit.box([2.1, 0.05, 0.8], [5, 1, -3], '#5b3e24');
      kit.cylinder(0.05, 0.7, [3.6, 0, -3.4], '#6b4a2e');
      kit.sphere(0.28, [3.6, 0.98, -3.4], '#4f8ac9');
      kit.box([1.6, 1.3, 0.05], [4.8, 1.4, -3.93], '#f4f1ea');
      kit.box([1.45, 1.15, 0.04], [4.8, 1.47, -3.9], '#a8d4f0');
      kit.box([0.08, 2.2, 1.1], [-6.95, 0, 2.2], '#5b3a24');
      kit.glow([0, 3.1, -1], '#fff0d0');
    },
  },
  {
    id: 'hospital',
    name: 'Hospital room',
    keywords: ['hospital', 'clinic', 'ward', "doctor's office", 'doctors office', 'doctor', 'nurse', 'surgery', 'vet', 'sick'],
    sky: '#eef3f4',
    horizon: '#eef3f4',
    ground: '#d7dee0',
    sun: 1.6,
    ambient: 1.7,
    grid: false,
    indoor: true,
    spots: [
      spot('bed', [-2.4, 0, -1.2], 0, ['hospital bed', 'bedside'], true, [-2.4, 0.62, -2.4]),
      spot('desk', [3.6, 0, -2.1], 180, ['doctor', "doctor's desk", 'computer'], false, [3.6, 0.76, -3]),
      spot('chair', [0.2, 0, -1.4], -90, ['seat', 'visitor chair'], true),
      spot('window', [0.6, 0, -3.1], 180),
      spot('door', [6.1, 0, 0.8], 90, ['exit']),
    ],
    build(kit) {
      room(kit, '#e3eef0', '#d9e6e8', '#bfd0d4');
      kit.patch(new THREE.PlaneGeometry(14, 13), [0, 0, 2.5], S.pavingMaterial(kit, '#d7dee0', [10, 9]), 0.002);
      // A hospital bed with rails, pillow and blanket.
      kit.within(-2.4, -2.5, () => {
        kit.box([1.1, 0.5, 2.1], [0, 0.1, 0], '#c9d0d6');
        kit.box([1.05, 0.14, 2.0], [0, 0.6, 0], '#ffffff');
        kit.box([1.08, 0.06, 1.3], [0, 0.74, 0.3], '#7fb2d9');
        kit.box([0.7, 0.12, 0.35], [0, 0.74, -0.75], '#ffffff');
        kit.box([1.1, 0.8, 0.06], [0, 0.1, -1.05], '#9aa6b0');
        for (const s of [-1, 1]) kit.box([0.03, 0.25, 1.0], [s * 0.57, 0.75, 0.1], '#b0b8c0');
        for (const dx of [-0.45, 0.45]) for (const dz of [-0.9, 0.9]) kit.cylinder(0.04, 0.1, [dx, 0, dz], '#333');
      });
      // A drip stand, a cabinet, the doctor's desk and a curtain.
      kit.cylinder(0.02, 1.9, [-1.4, 0, -3.3], '#b0b8c0');
      kit.box([0.18, 0.28, 0.06], [-1.4, 1.6, -3.3], '#d9eef7');
      kit.box([0.6, 0.7, 0.45], [-3.6, 0, -3.5], '#e9edf0');
      kit.add(new THREE.TorusGeometry(0.15, 0.03, 8, 16), '#d9453b', [-3.6, 0.45, -3.27]);
      kit.box([1.6, 0.05, 0.7], [3.6, 0.72, -3.1], '#e9edf0');
      for (const dx of [-0.72, 0.72]) kit.box([0.05, 0.72, 0.6], [3.6 + dx, 0, -3.1], '#b0b8c0');
      kit.box([0.6, 0.4, 0.05], [3.9, 0.95, -3.3], '#222');
      kit.box([0.55, 0.34, 0.02], [3.9, 0.97, -3.27], '#7fb6e6');
      chair(kit, 3.6, -2.4, Math.PI, '#5d8fb0');
      chair(kit, 0.2, -1.4, -Math.PI / 2, '#5d8fb0');
      kit.box([0.06, 2.0, 2.4], [-0.9, 0.3, -2.5], '#9fd0c4');
      kit.box([1.8, 1.3, 0.05], [0.6, 1.2, -3.93], '#f4f1ea');
      kit.box([1.6, 1.1, 0.04], [0.6, 1.3, -3.9], '#a8d4f0');
      kit.box([0.6, 0.6, 0.03], [5.4, 1.6, -3.93], '#ffffff');
      kit.box([0.12, 0.4, 0.02], [5.4, 1.6, -3.9], '#d9453b');
      kit.box([0.4, 0.12, 0.02], [5.4, 1.6, -3.9], '#d9453b');
      kit.box([0.08, 2.2, 1.1], [6.95, 0, 0.8], '#9aa6b0');
      kit.glow([0, 3.1, -1], '#f4f8ff');
    },
  },
  {
    id: 'cafe',
    name: 'Café',
    keywords: ['cafe', 'café', 'coffee shop', 'restaurant', 'diner', 'pizzeria', 'tea room', 'bistro', 'canteen', 'bakery'],
    sky: '#f0e4d2',
    horizon: '#f0e4d2',
    ground: '#c9b49a',
    sun: 1.5,
    ambient: 1.6,
    grid: false,
    indoor: true,
    spots: [
      spot('counter', [3.4, 0, -1.9], 180, ['till', 'bar', 'register', 'cashier', 'coffee machine'], false, [3.0, 1.0, -2.8]),
      spot('table', [-3.0, 0, -0.3], 180, ['tables', 'window table'], false, [-3.0, 0.76, -1.2]),
      spot('chair', [-3.85, 0, -1.2], 90, ['seat', 'stool'], true),
      spot('door', [-6.1, 0, 1.6], -90, ['exit', 'entrance']),
      spot('window', [-1.6, 0, -3.1], 180),
    ],
    build(kit) {
      room(kit, '#e8d2b8', '#dcc4a6');
      for (let x = -6.5; x < 7; x += 0.5) for (let z = -3.9; z < 9; z += 0.5) if ((Math.round(x * 2) + Math.round(z * 2)) % 2 === 0) kit.patch(new THREE.PlaneGeometry(0.5, 0.5), [x + 0.25, 0, z + 0.25], '#b39c80', 0.002);
      // The counter with a coffee machine, cakes and a menu board.
      kit.box([3.4, 1, 0.8], [3.4, 0, -2.8], '#6b4a2e');
      kit.box([3.5, 0.05, 0.9], [3.4, 1, -2.8], '#3a3a40');
      kit.box([0.6, 0.55, 0.45], [4.4, 1.05, -2.9], '#b0b5bc');
      kit.box([0.5, 0.15, 0.3], [4.4, 1.25, -2.65], '#2b2b30');
      S.steam(kit, [4.4, 1.6, -2.9]);
      kit.box([0.9, 0.35, 0.5], [2.6, 1.05, -2.8], '#d9eef7');
      for (const [dx, c] of [
        [-0.25, '#f2c6d0'],
        [0.05, '#7a4a2e'],
        [0.3, '#f2e2b8'],
      ] as const) {
        kit.cylinder(0.11, 0.1, [2.6 + dx, 1.07, -2.8], c);
      }
      kit.box([2.6, 1.1, 0.05], [3.4, 1.7, -3.93], '#2b2b2e');
      for (let i = 0; i < 4; i++) kit.box([1.6 - (i % 2) * 0.5, 0.06, 0.02], [3.2, 2.0 - i * 0.22, -3.9], '#f2f2ee');
      // Round tables with chairs.
      for (const [x, z] of [
        [-3.0, -1.2],
        [1.6, 2.4],
        [-4.4, 2.4],
      ] as const) {
        kit.cylinder(0.45, 0.04, [x, 0.72, z], '#f2efe6');
        kit.cylinder(0.05, 0.72, [x, 0, z], '#3a3a40');
        chair(kit, x - 0.85, z, Math.PI / 2, '#a05a3a');
        chair(kit, x + 0.85, z, -Math.PI / 2, '#a05a3a');
        kit.cylinder(0.05, 0.09, [x + 0.1, 0.76, z], '#ffffff');
      }
      // Big window, pendant lamps, a plant and the door.
      kit.box([3.2, 1.6, 0.05], [-1.6, 0.9, -3.93], '#f4f1ea');
      kit.box([3, 1.45, 0.04], [-1.6, 0.97, -3.9], '#a8d4f0');
      for (const [x, z] of [
        [-3.0, -1.2],
        [1.6, 2.4],
      ] as const) {
        kit.cylinder(0.01, 1.2, [x, 2.2, z], '#222');
        kit.add(new THREE.CylinderGeometry(0.08, 0.25, 0.22, 16, 1, true), '#2f4f4a', [x, 2.15, z]);
        kit.glow([x, 2.0, z], '#ffd9a0');
      }
      kit.cylinder(0.22, 0.4, [6, 0, -3.3], '#b86b46', 0.26);
      kit.sphere(0.45, [6, 0.85, -3.3], '#4c8f37');
      kit.box([0.08, 2.2, 1.1], [-6.95, 0, 1.6], '#5b3a24');
    },
  },
];

/** Builds a world: its own scenery, then more of the place behind and beside the audience. */
export function buildWorld(def: WorldDef, kit: WorldKit) {
  def.build(kit);
  buildSurround(def, kit);
}

/** The user's imported scenes, as worlds; set from the places library. */
let importedWorlds: WorldDef[] = [];

/** Every world a scene can use: the built-in ones, then the user's imported scenes. */
export const allWorlds = (): WorldDef[] => [...WORLDS, ...importedWorlds];

/** The worlds a script or story may name: all but the plain studio. */
export const placeWorlds = (): WorldDef[] => allWorlds().filter((w) => !w.grid);

/** Makes the user's imported scenes available as worlds. */
export function setImportedPlaces(places: ImportedPlace[]) {
  importedWorlds = places.map(placeWorld);
}

/** An imported scene as a world: plain sky and ground, and the model itself once it has loaded. */
export function placeWorld(place: ImportedPlace): WorldDef {
  return {
    id: place.id,
    name: place.name,
    keywords: [...new Set([place.name, ...place.keywords].map((k) => words(k).trim()).filter(Boolean))],
    sky: place.indoor ? '#8d8a84' : '#6fb3f2',
    horizon: place.indoor ? '#8d8a84' : '#dcefff',
    ground: place.indoor ? '#77706a' : '#7c8a66',
    ...(place.indoor ? {} : { fog: [60, 220] as [number, number] }),
    sun: place.indoor ? 1.6 : 2.6,
    ambient: place.indoor ? 1.4 : 1.1,
    grid: false,
    indoor: place.indoor,
    spots: place.spots,
    place,
    build(kit) {
      // A picture is hung by the stage, which also matches the camera to it.
      if (place.picture) return;
      const model = loadedPlaceModel(place.assetId);
      if (!model) return;
      const copy = model.clone(true);
      copy.scale.setScalar(place.scale);
      copy.position.set(...place.offset);
      copy.updateMatrixWorld(true);
      // Ceilings and roofs would shade everything below them from the sun: they cast no shadow.
      const box = new THREE.Box3();
      copy.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && box.setFromObject(o).min.y > 2.2) o.castShadow = false;
      });
      kit.root.add(copy);
    },
  };
}

export function getWorld(id: string | undefined): WorldDef {
  return WORLDS.find((w) => w.id === id) ?? importedWorlds.find((w) => w.id === id) ?? WORLDS[0];
}

/** Lower-case words with accents dropped, so “café” matches “cafe”. */
const words = (text: string) => ` ${text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z']+/g, ' ').trim()} `;

/** The world a script's place description refers to, e.g. "a sunny park" → park. */
export function findWorld(description: string): WorldDef | undefined {
  const w = words(description);
  // The longest matching word wins, so "school yard" is the yard rather than the classroom.
  let best: { world: WorldDef; length: number } | undefined;
  // The user's own scenes first, so on a tie "kitchen" is the kitchen they imported.
  for (const world of [...importedWorlds, ...WORLDS]) {
    for (const k of world.keywords) if (w.includes(` ${k} `) && (!best || k.length > best.length)) best = { world, length: k.length };
  }
  return best?.world;
}

/** A spot of a world named in a direction, e.g. "the bench" or "couch". */
export function findSpot(world: WorldDef, name: string): WorldSpot | undefined {
  const w = words(name);
  // The longest name wins, so "the second chair" is not the first chair.
  let best: { spot: WorldSpot; length: number } | undefined;
  for (const spot of world.spots) {
    for (const k of [spot.id, ...spot.aliases]) {
      const key = words(k).trim();
      if (key && w.includes(` ${key} `) && (!best || key.length > best.length)) best = { spot, length: key.length };
    }
  }
  return best?.spot;
}

/**
 * Solid things on the ground that characters walk round, as circles [x, z, radius] in metres:
 * furniture, trees near the action, the pond. Long things are a row of circles. Walls and far
 * scenery are left out: nobody is sent there.
 */
const BLOCKS: Record<string, [number, number, number][]> = {
  park: [[2.1, -1.8, 0.45], [3.1, -1.8, 0.45], [-1.6, -2.3, 0.2], [-6.4, 2.2, 2.2], [-5, -4.2, 0.4], [-8.5, -1.2, 0.35], [-8.6, 0.9, 0.35]],
  street: [[-2.6, 2.4, 0.2], [7.5, 2.4, 0.2], [3.6, 4.6, 0.9], [5.6, 4.6, 0.9], [-10, 4.5, 0.9], [-8, 4.5, 0.9]],
  home: [[-3.3, -3, 0.55], [-2.5, -3, 0.55], [-1.7, -3, 0.55], [-2.8, -1.25, 0.35], [-2.2, -1.25, 0.35], [3.1, -3.6, 0.5], [0.4, -3.7, 0.4], [5.6, -3.3, 0.2], [-5.6, -3.3, 0.3]],
  classroom: [
    [1.2, -2.4, 0.45], [2, -2.4, 0.45],
    ...[-0.8, 1.2].flatMap((z) => [-5, -3.4, 3.4, 5].map((x): [number, number, number] => [x, z + 0.25, 0.6])),
  ],
  beach: [[3.8, -1.3, 0.15], [-5, -3, 0.3], [6.5, -2.5, 0.3], [-9, 1, 0.3], [-1.8, 2.3, 0.5]],
  forest: [[0.4, -2, 0.75], [2.2, -1.35, 0.3], [2.8, -1.35, 0.3], [3.4, -1.35, 0.3], [-3.4, -2.4, 0.8], [-7, -1.5, 0.45], [-5, 1.2, 0.9]],
  kitchen: [[-3.6, -0.75, 0.5], [-2.8, -0.75, 0.5], [-4.25, -0.75, 0.3], [-2.15, -0.75, 0.3], [5, -3.5, 0.5]],
  bedroom: [[-3, -2.2, 0.7], [-3, -3.2, 0.7], [-1.9, -3.6, 0.3], [2.6, -3.4, 0.35], [3.4, -3.4, 0.35], [3, -2.6, 0.3], [5.6, -3.6, 0.6], [-0.9, -2.4, 0.4]],
  shop: [[-0.3, -1.8, 0.45], [0.6, -1.8, 0.45], [1.5, -1.8, 0.45], [4.8, -3.6, 0.7]],
  schoolyard: [[4.2, -3, 0.15], [-5.1, -1.85, 0.45], [-4.1, -1.85, 0.45], [2.6, -5.4, 0.15], [7.6, 0.2, 0.4]],
  playground: [[-3.2, -2.6, 0.65], [-3.2, -1.4, 0.4], [-3.2, -0.4, 0.35], [1, -2.95, 0.15], [4, -2.95, 0.15], [-1.1, 2.4, 0.6], [0, 2.4, 0.6], [1.1, 2.4, 0.6], [4.1, -1.2, 0.3], [5.4, -1.2, 0.3], [6.7, -1.2, 0.3], [-6.3, 0.1, 0.4], [-6.3, 1.1, 0.4]],
  road: [[2.6, -3.6, 0.9], [4.6, -3.6, 0.9], [-4.4, -2.2, 0.15], [-6.4, -0.6, 0.4]],
  farm: [[2.2, -2.1, 0.5], [3.3, -2.1, 0.5], [-1.1, -4.6, 0.9], [0.3, -4.6, 0.9]],
  library: [[1.5, -1.35, 0.55], [2.2, -1.35, 0.55], [2.9, -1.35, 0.55], [-4.6, -0.4, 0.65], [4.5, -3, 0.45], [5.5, -3, 0.45], [3.6, -3.4, 0.3]],
  hospital: [[-2.4, -1.9, 0.6], [-2.4, -2.9, 0.6], [-3.6, -3.5, 0.4], [3.1, -3.1, 0.4], [4.1, -3.1, 0.4]],
  cafe: [[2.2, -2.8, 0.5], [3.4, -2.8, 0.5], [4.6, -2.8, 0.5], [-3, -1.2, 0.75], [1.6, 2.4, 0.75], [-4.4, 2.4, 0.75]],
};

/** The solid things of a world that walks go round, as circles [x, z, radius]. */
export function worldBlocks(id: string | undefined): readonly [number, number, number][] {
  const world = getWorld(id);
  return world.place?.blocks ?? BLOCKS[world.id] ?? [];
}
