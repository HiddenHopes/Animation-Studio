import * as THREE from 'three';
import * as S from './scenery';
import type { WorldDef, WorldKit } from './worlds';

/*
 * Each world is built facing the audience: the action happens around the middle and its scenery stands
 * behind it. Cameras can also look the other way (an over-the-shoulder shot, a reverse angle, a follow
 * shot that swings round), so every world also gets a surround: more of the same place behind and to
 * the sides of the audience, and a fourth wall and ceiling for rooms. The surround stays clear of the
 * acting area, so spots and walking paths are untouched.
 */

type Surround =
  | { kind: 'woods'; leaves?: string; grass?: boolean }
  | { kind: 'forest' }
  | { kind: 'city' }
  | { kind: 'town' }
  | { kind: 'country' }
  | { kind: 'beach' }
  | { kind: 'snow' }
  | { kind: 'desert' }
  | { kind: 'moon' }
  | { kind: 'castle' }
  | { kind: 'room'; wall: string; door?: string; trim?: string };

const SURROUNDS: Record<string, Surround> = {
  park: { kind: 'woods', grass: true },
  playground: { kind: 'woods', grass: true },
  schoolyard: { kind: 'town' },
  forest: { kind: 'forest' },
  street: { kind: 'city' },
  road: { kind: 'country' },
  farm: { kind: 'country' },
  beach: { kind: 'beach' },
  snow: { kind: 'snow' },
  desert: { kind: 'desert' },
  moon: { kind: 'moon' },
  castle: { kind: 'castle' },
  home: { kind: 'room', wall: '#efe3cf', trim: '#d9c6a6' },
  classroom: { kind: 'room', wall: '#f1ece0', door: '#7a4f2c' },
  kitchen: { kind: 'room', wall: '#f4ead8' },
  bedroom: { kind: 'room', wall: '#d9e4f2', trim: '#c9d4e2' },
  shop: { kind: 'room', wall: '#f2efe4' },
  library: { kind: 'room', wall: '#e9dcc4' },
  hospital: { kind: 'room', wall: '#e3eef0', door: '#9fb7bd', trim: '#bfd0d4' },
  cafe: { kind: 'room', wall: '#e8d2b8' },
};

/** Builds the part of a world behind and beside the audience. */
export function buildSurround(def: WorldDef, kit: WorldKit) {
  const s = SURROUNDS[def.id];
  if (!s) return;
  switch (s.kind) {
    case 'room':
      return room(kit, s.wall, s.door ?? '#8a5a34', s.trim ?? '#d9c6a6');
    case 'woods':
      return woods(kit, def, s.grass ?? false);
    case 'forest':
      return forest(kit);
    case 'city':
      return city(kit);
    case 'town':
      return town(kit);
    case 'country':
      return country(kit, def);
    case 'beach':
      return beach(kit);
    case 'snow':
      return snow(kit);
    case 'desert':
      return desert(kit);
    case 'moon':
      return moon(kit);
    case 'castle':
      return castle(kit);
  }
}

// ─── Where things may go ───────────────────────────────────────────────────────────────────

/** Scatter points behind the audience and out to the sides, never in the acting area. */
function scatter(seed: number, count: number, options: { near?: number; far?: number; side?: number; minZ?: number } = {}): [number, number][] {
  const near = options.near ?? 12;
  const far = options.far ?? 34;
  const side = options.side ?? 15;
  const minZ = options.minZ ?? -2;
  const rng = S.seeded(seed);
  const out: [number, number][] = [];
  for (let tries = 0; out.length < count && tries < count * 30; tries++) {
    const x = (rng() * 2 - 1) * far;
    const z = minZ + rng() * (far - minZ);
    const behind = z > near;
    const beside = Math.abs(x) > side;
    if (!behind && !beside) continue;
    if (out.some(([ox, oz]) => Math.hypot(ox - x, oz - z) < 3)) continue;
    out.push([x, z]);
  }
  return out;
}

/** Low hills all round on the horizon behind the audience. */
function farHills(kit: WorldKit, color: string, z = 70) {
  for (const [x, r, h] of [
    [-36, 18, 6],
    [-10, 22, 8],
    [16, 19, 7],
    [42, 16, 6],
  ] as const) {
    kit.sphere(r, [x, -r + h, z], color, [1.6, 1, 1]);
  }
}

// ─── Outdoors ──────────────────────────────────────────────────────────────────────────────

function woods(kit: WorldKit, def: WorldDef, lawn: boolean) {
  const spots = scatter(101, 26);
  spots.forEach(([x, z], i) => {
    if (i % 5 === 4) S.bush(kit, x, z, 1 + (i % 3) * 0.2);
    else if (i % 7 === 3) S.pine(kit, x, z, 1 + (i % 4) * 0.12);
    else S.leafyTree(kit, x, z, 1 + (i % 4) * 0.12);
  });
  // A path running away behind the audience, with benches and lamps along it.
  kit.patch(new THREE.PlaneGeometry(2.4, 26), [0, 0, 22], '#d8c49a', 0.003);
  for (const z of [14, 22, 30]) {
    S.bench(kit, -2.2, z, Math.PI / 2);
    S.lampPost(kit, 2, z - 2);
  }
  if (lawn) {
    S.grass(kit, { area: [-30, 30, 10, 34], count: 4000, avoid: (x) => Math.abs(x) < 1.4, seed: 211 });
    S.flowers(kit, { area: [-12, 12, 11, 20], count: 120, avoid: (x) => Math.abs(x) < 1.6, seed: 212 });
  }
  farHills(kit, new THREE.Color(def.ground).multiplyScalar(0.85).getStyle());
}

function forest(kit: WorldKit) {
  scatter(131, 40, { near: 10, side: 13 }).forEach(([x, z], i) => {
    if (i % 3 === 0) S.leafyTree(kit, x, z, 1.1 + (i % 4) * 0.1, '#3f7f34');
    else S.pine(kit, x, z, 1.1 + (i % 5) * 0.12);
  });
  scatter(137, 14, { near: 9, side: 11, far: 24 }).forEach(([x, z], i) => (i % 2 ? S.rock(kit, x, z, 0.4 + (i % 3) * 0.15) : S.bush(kit, x, z, 0.9, '#3f7a32')));
  S.grass(kit, { area: [-28, 28, 10, 30], count: 3000, seed: 139 });
}

/** A row of buildings facing back across the street at the audience's side. */
function buildingsFacing(kit: WorldKit, z: number, seed: number, colours: string[], from = -24, to = 24, tall = 6) {
  const rng = S.seeded(seed);
  let x = from;
  let i = 0;
  while (x < to) {
    const width = 3 + Math.floor(rng() * 3);
    const height = 4 + rng() * tall;
    const colour = colours[i++ % colours.length];
    const group = kit.within(x + width / 2, z, () => S.building(kit, 0, 0, width - 0.1, height, colour, rng));
    group.rotation.y = Math.PI;
    x += width;
  }
}

function city(kit: WorldKit) {
  // The far pavement across the road, then shops and flats facing back at the audience.
  kit.box([60, 0.12, 0.3], [0, 0, 7.5], '#9a9890');
  kit.patch(new THREE.PlaneGeometry(60, 5), [0, 0, 10.1], S.pavingMaterial(kit, '#bdbab2', [40, 3.4]), 0.002);
  buildingsFacing(kit, 12.6, 61, ['#b7a28d', '#8fa3b8', '#d9c39a', '#c9806a', '#9db59a', '#d4a373'], -28, 28, 8);
  for (const x of [-10, 10]) S.lampPost(kit, x, 8.2);
  for (const x of [-13.5, 4.5, 14]) {
    kit.box([1, 0.45, 1], [x, 0, 8.8], '#8d8a82');
    S.leafyTree(kit, x, 8.8, 0.75);
  }
  // Side streets: the city goes on to the left and right.
  for (const side of [-1, 1]) {
    const group = kit.within(side * 30, 0, () => S.building(kit, 0, 0, 6, 12, side < 0 ? '#a99a8a' : '#8f9cab', S.seeded(70 + side)));
    group.rotation.y = -side * Math.PI / 2;
  }
}

function town(kit: WorldKit) {
  // Houses across a quiet road behind the audience, with front gardens.
  kit.patch(new THREE.PlaneGeometry(80, 4), [0, 0, 12], '#3a3b40', 0.003);
  kit.patch(new THREE.PlaneGeometry(80, 12), [0, 0, 20], '#7cb35a', 0.002);
  buildingsFacing(kit, 17.5, 83, ['#d9b48f', '#c9d6df', '#e3c9a8', '#b9c7a3'], -24, 24, 3);
  scatter(89, 12, { near: 9, side: 16, far: 26 }).forEach(([x, z], i) => (z < 15 && Math.abs(x) < 16 ? null : i % 2 ? S.leafyTree(kit, x, z, 1) : S.bush(kit, x, z, 1)));
  for (const x of [-12, 12]) S.lampPost(kit, x, 10.2);
}

function country(kit: WorldKit, def: WorldDef) {
  // Fields in stripes, hedges and scattered trees.
  for (let i = 0; i < 8; i++) kit.patch(new THREE.PlaneGeometry(120, 3), [0, 0, 14 + i * 3], i % 2 ? '#9fcc6a' : '#86b552', 0.003);
  for (let x = -30; x <= 30; x += 2.4) S.bush(kit, x, 12.2, 0.8, '#4f8a3a');
  scatter(151, 14, { near: 16, side: 18 }).forEach(([x, z], i) => (i % 4 === 0 ? S.pine(kit, x, z, 1.1) : S.leafyTree(kit, x, z, 1.1 + (i % 3) * 0.15)));
  // A red barn far off behind the audience.
  const barn = kit.within(-14, 30, () => {
    kit.box([7, 4, 5], [0, 0, 0], '#a8432f');
    kit.add(new THREE.CylinderGeometry(0.01, 4.4, 2.4, 4, 1), '#6b3a2a', [0, 5.2, 0], [0, Math.PI / 4, 0], [1.14, 1, 0.82]);
    kit.box([2.2, 2.6, 0.1], [0, 0, -2.52], '#f1e9da');
  });
  barn.rotation.y = Math.PI;
  S.grass(kit, { area: [-28, 28, 9, 26], count: 2500, seed: 157 });
  farHills(kit, new THREE.Color(def.ground).multiplyScalar(0.82).getStyle());
}

function beach(kit: WorldKit) {
  // Dunes with sea grass, palms and beach huts behind the audience.
  for (const [x, z, r] of [
    [-20, 24, 7],
    [-6, 28, 8],
    [10, 25, 7],
    [24, 29, 9],
  ] as const) {
    kit.sphere(r, [x, -r + 2.2, z], '#e3cd94', [1.8, 1, 1]);
  }
  scatter(171, 12, { near: 13, side: 16, far: 30 }).forEach(([x, z], i) => S.palmTree(kit, x, z, 0.15 + (i % 3) * 0.1));
  const huts = ['#e86a5a', '#4aa3d9', '#f2c14e', '#6cc28f', '#f2f2ee'];
  huts.forEach((c, i) => {
    const x = -12 + i * 6;
    const hut = kit.within(x, 15.5, () => {
      kit.box([2.2, 2.2, 2], [0, 0, 0], c);
      kit.add(new THREE.CylinderGeometry(0.01, 1.8, 1, 4, 1), '#f4efe4', [0, 2.7, 0], [0, Math.PI / 4, 0], [1, 1, 0.8]);
      kit.box([0.8, 1.6, 0.06], [0, 0, -1.02], '#7a5a3a');
    });
    hut.rotation.y = Math.PI;
  });
  S.grass(kit, { area: [-30, 30, 13, 30], count: 1200, height: 0.4, seed: 173 });
}

function snow(kit: WorldKit) {
  scatter(181, 30, { near: 11, side: 14 }).forEach(([x, z], i) => (i % 6 === 5 ? S.rock(kit, x, z, 0.6, false) : S.pine(kit, x, z, 1 + (i % 4) * 0.15)));
  for (const [x, z, r] of [
    [-30, 60, 22],
    [0, 70, 26],
    [32, 62, 20],
  ] as const) {
    kit.sphere(r, [x, -r + 9, z], '#e8eef4', [1.4, 1, 1]);
  }
  // A log cabin with a lit window behind the audience.
  const cabin = kit.within(9, 18, () => {
    kit.box([5, 2.6, 4], [0, 0, 0], '#7a5234');
    kit.add(new THREE.CylinderGeometry(0.01, 3.4, 1.6, 4, 1), '#f4f7fa', [0, 3.4, 0], [0, Math.PI / 4, 0], [1.05, 1, 0.85]);
    kit.box([0.9, 0.7, 0.06], [-1.2, 1.1, -2.02], kit.material('#ffd27a', 0.5, true));
    kit.box([1, 1.9, 0.06], [0.9, 0, -2.02], '#4a3020');
  });
  cabin.rotation.y = Math.PI;
  kit.glow([9, 1.6, 15.5], '#ffcf8a');
}

function desert(kit: WorldKit) {
  for (const [x, z, r, h] of [
    [-22, 22, 9, 3],
    [-4, 30, 11, 4],
    [16, 24, 8, 3],
    [30, 34, 12, 5],
    [-34, 6, 9, 3],
    [34, 2, 9, 3],
  ] as const) {
    kit.sphere(r, [x, -r + h, z], '#dcb77c', [1.9, 1, 1.2]);
  }
  scatter(191, 14, { near: 11, side: 13, far: 28 }).forEach(([x, z], i) => (i % 2 ? cactus(kit, x, z, 0.8 + (i % 3) * 0.25) : S.rock(kit, x, z, 0.5 + (i % 3) * 0.3, false)));
}

function cactus(kit: WorldKit, x: number, z: number, size: number) {
  kit.within(x, z, () => {
    const green = '#4f8a46';
    kit.cylinder(0.22 * size, 2.2 * size, [0, 0, 0], green, 0.2 * size);
    kit.sphere(0.2 * size, [0, 2.2 * size, 0], green);
    for (const [side, y] of [
      [1, 0.9],
      [-1, 1.3],
    ] as const) {
      kit.add(new THREE.CapsuleGeometry(0.14 * size, 0.45 * size, 4, 10), green, [side * 0.42 * size, (y + 0.05) * size, 0], [0, 0, side * Math.PI / 2]);
      kit.add(new THREE.CapsuleGeometry(0.14 * size, 0.6 * size, 4, 10), green, [side * 0.62 * size, (y + 0.4) * size, 0]);
    }
  });
}

function moon(kit: WorldKit) {
  scatter(201, 16, { near: 10, side: 12, far: 30 }).forEach(([x, z], i) => {
    if (i % 2) S.rock(kit, x, z, 0.4 + (i % 4) * 0.25, false);
    else crater(kit, x, z, 1.2 + (i % 3) * 0.8);
  });
}

function crater(kit: WorldKit, x: number, z: number, r: number) {
  const rim = kit.add(new THREE.TorusGeometry(r, r * 0.18, 8, 28), '#9a9aa0', [x, 0, z], [-Math.PI / 2, 0, 0], [1, 1, 0.55]);
  rim.castShadow = false;
  kit.patch(new THREE.CircleGeometry(r * 0.95, 28), [x, 0, z], '#6f6f75', 0.006);
}

function castle(kit: WorldKit) {
  // The castle walls close in around the courtyard behind the audience, with towers at the corners.
  const stone = '#a39a8c';
  const dark = '#8a8174';
  const wall = (x1: number, z1: number, x2: number, z2: number) => {
    kit.wall([x1, z1], [x2, z2], 6, stone, 1.2);
    const len = Math.hypot(x2 - x1, z2 - z1);
    const steps = Math.floor(len / 1.2);
    for (let i = 0; i <= steps; i += 2) {
      const t = i / steps;
      kit.box([0.6, 0.6, 1.25], [x1 + (x2 - x1) * t, 6, z1 + (z2 - z1) * t], dark, -Math.atan2(z2 - z1, x2 - x1));
    }
  };
  wall(-20, 18, 20, 18);
  wall(-20, -6, -20, 18);
  wall(20, -6, 20, 18);
  for (const [x, z] of [
    [-20, 18],
    [20, 18],
    [-20, -6],
    [20, -6],
  ] as const) {
    kit.cylinder(2, 9, [x, 0, z], stone);
    kit.cone(2.4, 2.6, [x, 9, z], '#5a6e9a', 16);
  }
  // A gatehouse with a wooden gate in the middle of the far wall.
  kit.box([5, 8, 2], [0, 0, 18.6], dark);
  kit.box([2.6, 3.6, 0.2], [0, 0, 17.5], '#5b3a24');
  kit.patch(new THREE.PlaneGeometry(36, 22), [0, 0, 7], S.pavingMaterial(kit, '#9a948a', [18, 11]), 0.001);
  for (const x of [-12, 12]) {
    kit.box([0.4, 1.2, 0.4], [x, 0, 12], '#6b5a48');
    S.flag(kit, x, 16.5, ['#8a2e3a', '#e8c24a']);
  }
}

// ─── Indoors ───────────────────────────────────────────────────────────────────────────────

/**
 * The fourth wall and the ceiling, both seen only from inside: from outside (the default camera, if it
 * is beyond the room) they disappear, so the usual view is never blocked.
 */
function room(kit: WorldKit, wallColour: string, door: string, trim: string) {
  const z = 9;
  const inward = (geometry: THREE.BufferGeometry, colour: string | THREE.Material, position: [number, number, number]) => {
    const mesh = kit.add(geometry, colour, position, [0, Math.PI, 0]);
    mesh.castShadow = false;
    return mesh;
  };
  inward(new THREE.PlaneGeometry(14, 3.4), wallColour, [0, 1.7, z]);
  inward(new THREE.PlaneGeometry(14, 0.2), trim, [0, 0.1, z - 0.01]);
  // A door with its frame, a window and a picture on the fourth wall.
  inward(new THREE.PlaneGeometry(1.3, 2.3), new THREE.Color(door).multiplyScalar(0.75).getStyle(), [-3.5, 1.15, z - 0.015]);
  inward(new THREE.PlaneGeometry(1.1, 2.2), door, [-3.5, 1.1, z - 0.02]);
  inward(new THREE.PlaneGeometry(0.08, 0.08), '#d9b450', [-3.1, 1.05, z - 0.025]);
  inward(new THREE.PlaneGeometry(2.4, 1.6), '#f4f1ea', [2.4, 1.75, z - 0.015]);
  inward(new THREE.PlaneGeometry(2.2, 1.4), '#a8d4f0', [2.4, 1.75, z - 0.02]);
  inward(new THREE.PlaneGeometry(0.05, 1.4), '#f4f1ea', [2.4, 1.75, z - 0.025]);
  inward(new THREE.PlaneGeometry(0.9, 0.7), '#c98a3a', [5.4, 1.8, z - 0.015]);
  inward(new THREE.PlaneGeometry(0.75, 0.55), '#7bb07a', [5.4, 1.8, z - 0.02]);
  // The ceiling, with two round lights.
  // Nothing lights a ceiling from above, so it glows a little on its own, as bounced light would.
  const pale = new THREE.Color(wallColour).lerp(new THREE.Color('#ffffff'), 0.5);
  const ceilingPaint = kit.own(new THREE.MeshStandardMaterial({ color: pale, emissive: pale, emissiveIntensity: 0.6, roughness: 0.95 }));
  const ceiling = kit.add(new THREE.PlaneGeometry(14, 13), ceilingPaint, [0, 3.4, 2.5], [Math.PI / 2, 0, 0]);
  ceiling.castShadow = false;
  for (const lz of [-0.5, 5]) {
    const light = kit.add(new THREE.CircleGeometry(0.35, 24), kit.material('#fff6e0', 0.5, true), [0, 3.39, lz], [Math.PI / 2, 0, 0]);
    light.castShadow = false;
  }
  kit.glow([0, 3.1, 5], '#fff0d8');
}
