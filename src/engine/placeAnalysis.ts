import * as THREE from 'three';
import type { Vec3 } from './types';
import type { ImportedPlace, WorldSpot } from './worlds';

/**
 * Learns what a built-in world knows from an imported scene model, so scripts and stories can use it:
 * how big it is (models come in centimetres, inches or toy sizes), where the floor is, the spots
 * characters can go to (from the names of its parts: "Sofa", "Kitchen_Table", "Door.001") and the
 * solid things they walk round. The user can then rename, move, add and remove spots in the editor.
 */

interface Furniture {
  id: string;
  /** Words in a part's name that mean this. */
  words: string[];
  aliases?: string[];
  seat?: boolean;
  /** Things put down here rest on its top. */
  surface?: boolean;
  /** A character there faces it (a door, a stove) rather than turning their back to it. */
  faceIt?: boolean;
  /** Characters can walk through it (an open doorway, stairs). */
  open?: boolean;
  /** Its usual height in metres, to tell what size the model is. */
  height?: number;
}

const FURNITURE: Furniture[] = [
  { id: 'sofa', words: ['sofa', 'couch', 'settee'], aliases: ['couch'], seat: true, height: 0.85 },
  { id: 'bench', words: ['bench'], seat: true, height: 0.8 },
  { id: 'armchair', words: ['armchair'], aliases: ['chair'], seat: true, height: 0.95 },
  { id: 'chair', words: ['chair', 'stool'], aliases: ['seat'], seat: true, height: 0.9 },
  { id: 'bed', words: ['bed'], seat: true, height: 0.6 },
  { id: 'swing', words: ['swing'], seat: true },
  { id: 'toilet', words: ['toilet'], seat: true, height: 0.75 },
  { id: 'table', words: ['table'], surface: true, faceIt: true, height: 0.75 },
  { id: 'desk', words: ['desk'], aliases: ['table'], surface: true, faceIt: true, height: 0.75 },
  { id: 'counter', words: ['counter', 'worktop', 'countertop'], surface: true, faceIt: true, height: 0.9 },
  { id: 'door', words: ['door', 'doorway', 'gate', 'entrance'], faceIt: true, open: true, height: 2.05 },
  { id: 'window', words: ['window'], faceIt: true, open: true },
  { id: 'stairs', words: ['stairs', 'staircase', 'stair'], aliases: ['steps'], faceIt: true, open: true },
  { id: 'stove', words: ['stove', 'oven', 'cooker', 'hob'], faceIt: true, height: 0.9 },
  { id: 'fridge', words: ['fridge', 'refrigerator'], faceIt: true, height: 1.8 },
  { id: 'sink', words: ['sink', 'basin'], faceIt: true },
  { id: 'tv', words: ['tv', 'television'], aliases: ['television'], faceIt: true },
  { id: 'bookshelf', words: ['bookshelf', 'bookcase', 'shelf', 'shelves'], aliases: ['shelf', 'books'], faceIt: true },
  { id: 'cupboard', words: ['cupboard', 'wardrobe', 'cabinet', 'closet'], faceIt: true },
  { id: 'fireplace', words: ['fireplace', 'hearth'], faceIt: true },
  { id: 'piano', words: ['piano'], faceIt: true },
  { id: 'computer', words: ['computer', 'monitor', 'laptop'], faceIt: true },
  { id: 'mirror', words: ['mirror'], faceIt: true },
  { id: 'bath', words: ['bath', 'bathtub', 'tub'], faceIt: true },
  { id: 'tree', words: ['tree', 'oak', 'pine', 'palm', 'birch'] },
  { id: 'bush', words: ['bush', 'hedge', 'shrub'] },
  { id: 'rock', words: ['rock', 'boulder', 'stone'] },
  { id: 'fountain', words: ['fountain'] },
  { id: 'pond', words: ['pond', 'pool', 'lake'], aliases: ['water'] },
  { id: 'well', words: ['well'] },
  { id: 'campfire', words: ['campfire', 'bonfire', 'firepit'], aliases: ['fire'] },
  { id: 'tent', words: ['tent'] },
  { id: 'car', words: ['car', 'truck', 'van', 'vehicle', 'bus'] },
  { id: 'lamp', words: ['lamp', 'lamppost', 'streetlight', 'streetlamp'], aliases: ['lamp post'] },
  { id: 'statue', words: ['statue', 'sculpture'] },
  { id: 'slide', words: ['slide'] },
  { id: 'mailbox', words: ['mailbox', 'postbox'] },
  { id: 'bin', words: ['bin', 'trashcan', 'dustbin', 'trash'] },
  { id: 'house', words: ['house', 'cabin', 'hut', 'shed', 'cottage'] },
];

const INDOOR_WORDS = ['ceiling', 'interior', 'room', 'kitchen', 'bedroom', 'bathroom', 'living', 'office', 'classroom', 'hallway', 'corridor', 'indoor'];
/** Words in a file name that say nothing about the place. */
const NOISE = new Set(['glb', 'gltf', 'scene', 'model', 'free', 'low', 'poly', 'lowpoly', 'final', 'new', 'untitled', 'export', 'the', 'and', 'with', 'for', 'sketchfab']);

/** Lower-case words of a part's name: "SM_KitchenTable.001" → sm, kitchen, table. */
export function nameWords(name: string): string[] {
  return name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
}

/** The kind of furniture a part's name says it is, if any. */
export function furnitureOf(name: string): Furniture | undefined {
  const parts = nameWords(name).flatMap((w) => (w.endsWith('s') && w.length > 3 ? [w, w.slice(0, -1)] : [w]));
  // "armchair" before "chair", "bookshelf" before "shelf": the earlier entry wins, and specific ones come first.
  return FURNITURE.find((f) => f.words.some((w) => parts.includes(w)));
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : NaN;
};

/** Circles [x, z, r] that cover a box's footprint: one for a squarish box, a row for a long one. */
export function circlesFor(box: THREE.Box3, cap = 8): [number, number, number][] {
  const w = box.max.x - box.min.x;
  const d = box.max.z - box.min.z;
  const cx = (box.min.x + box.max.x) / 2;
  const cz = (box.min.z + box.max.z) / 2;
  const long = Math.max(w, d);
  const short = Math.max(Math.min(w, d), 0.1);
  if (long / short <= 1.6) return [[cx, cz, Math.hypot(w, d) * 0.42]];
  const count = Math.min(cap, Math.ceil(long / short));
  const r = (short / 2) * 1.15;
  const step = count > 1 ? (long - short) / (count - 1) : 0;
  return Array.from({ length: count }, (_, i) => {
    const along = -long / 2 + short / 2 + i * step;
    return (w >= d ? [cx + along, cz, r] : [cx, cz + along, r]) as [number, number, number];
  });
}

const round = (n: number, places = 2) => Math.round(n * 10 ** places) / 10 ** places;
const ORDINALS = ['', 'second ', 'third '];

type Learnt = Omit<ImportedPlace, 'id' | 'assetId' | 'fileName'>;

/** What a scene model holds, fitted to the stage. `root` is not changed. */
export function analysePlace(root: THREE.Object3D, name: string): Learnt {
  root.updateMatrixWorld(true);
  const full = new THREE.Box3().setFromObject(root);
  if (full.isEmpty()) return { name, keywords: placeKeywords(name), indoor: false, scale: 1, offset: [0, 0, 0], spots: [], blocks: [] };
  const size = full.getSize(new THREE.Vector3());
  const centre = full.getCenter(new THREE.Vector3());

  // Named furniture: the outermost part whose name says what it is, unless it is most of the scene.
  const found: { def: Furniture; object: THREE.Object3D; box: THREE.Box3 }[] = [];
  const inFurniture = new Set<THREE.Object3D>();
  const footArea = Math.max(size.x * size.z, 1e-6);
  const visit = (o: THREE.Object3D) => {
    const def = o !== root ? furnitureOf(o.name) : undefined;
    if (def) {
      const box = new THREE.Box3().setFromObject(o);
      if (!box.isEmpty() && ((box.max.x - box.min.x) * (box.max.z - box.min.z)) / footArea < 0.5) {
        found.push({ def, object: o, box });
        o.traverse((c) => inFurniture.add(c));
        return;
      }
    }
    for (const c of o.children) visit(c);
  };
  visit(root);

  // Size: from furniture of known height, else from how big the whole thing is.
  const ratios = found.filter((f) => f.def.height).map((f) => f.def.height! / Math.max(f.box.max.y - f.box.min.y, 1e-6));
  let scale = 1;
  const byFurniture = median(ratios);
  if (ratios.length && (byFurniture < 0.6 || byFurniture > 1.6)) scale = byFurniture;
  else if (!ratios.length) {
    const foot = Math.max(size.x, size.z);
    if (foot > 400) scale = foot * 0.01 > 400 ? 100 / foot : 0.01;
    else if (foot < 2) scale = 12 / Math.max(foot, 1e-6);
  }
  scale = Number(scale.toPrecision(3));

  const floor = floorHeight(root, full, scale);
  const offset: Vec3 = [round(-centre.x * scale, 3), round(-floor * scale, 3), round(-centre.z * scale, 3)];
  const fit = (box: THREE.Box3) =>
    new THREE.Box3(
      box.min.clone().multiplyScalar(scale).add(new THREE.Vector3(...offset)),
      box.max.clone().multiplyScalar(scale).add(new THREE.Vector3(...offset)),
    );

  // Spots: in front of each piece of furniture near the middle, at most three of a kind.
  const pieces = found
    .map((f) => ({ ...f, box: fit(f.box) }))
    .filter((f) => f.box.min.y < 2.5 && Math.hypot(...centreXZ(f.box)) < 25)
    .sort((a, b) => Math.hypot(...centreXZ(a.box)) - Math.hypot(...centreXZ(b.box)));
  const spots: WorldSpot[] = [];
  const counts = new Map<string, number>();
  for (const { def, box } of pieces) {
    const n = counts.get(def.id) ?? 0;
    if (n >= ORDINALS.length || spots.length >= 16) continue;
    counts.set(def.id, n + 1);
    spots.push(spotFor(def, box, `${ORDINALS[n]}${def.id}`, n === 0 ? def.aliases ?? [] : []));
  }

  // Obstacles: the furniture, then other solid parts standing on the floor near the action.
  const blocks: [number, number, number][] = [];
  for (const { def, box } of pieces) if (!def.open) blocks.push(...circlesFor(box));
  const fittedArea = footArea * scale * scale;
  let ceiling = false;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || inFurniture.has(mesh)) return;
    const box = fit(new THREE.Box3().setFromObject(mesh));
    if (box.isEmpty()) return;
    const w = box.max.x - box.min.x;
    const d = box.max.z - box.min.z;
    if ((w * d) / fittedArea > 0.3 && box.min.y > 2.2) ceiling = true;
    if (box.max.y - box.min.y < 0.3 || box.min.y > 0.6 || (w * d) / fittedArea > 0.2 || Math.max(w, d) > 14) return;
    if (Math.hypot(...centreXZ(box)) > 20) return;
    blocks.push(...circlesFor(box));
  });

  const allWords = new Set<string>();
  root.traverse((o) => nameWords(o.name).forEach((w) => allWords.add(w)));
  const indoor = ceiling || INDOOR_WORDS.some((w) => allWords.has(w) || nameWords(name).includes(w));

  return {
    name,
    keywords: placeKeywords(name),
    indoor,
    scale,
    offset,
    spots,
    blocks: blocks.slice(0, 120).map(([x, z, r]) => [round(x), round(z), round(r)]),
  };
}

const centreXZ = (box: THREE.Box3): [number, number] => [(box.min.x + box.max.x) / 2, (box.min.z + box.max.z) / 2];

/** Where a character stands (or sits) for a piece of furniture: on the side facing the middle and the camera. */
function spotFor(def: Furniture, box: THREE.Box3, id: string, aliases: string[]): WorldSpot {
  const [cx, cz] = centreXZ(box);
  const hx = (box.max.x - box.min.x) / 2;
  const hz = (box.max.z - box.min.z) / 2;
  // Towards a point a little in front of the middle of the stage, where the camera looks from.
  let dx = 0 - cx;
  let dz = 3 - cz;
  const len = Math.hypot(dx, dz) || 1;
  dx /= len;
  dz /= len;
  const edge = Math.min(Math.abs(dx) > 1e-6 ? hx / Math.abs(dx) : Infinity, Math.abs(dz) > 1e-6 ? hz / Math.abs(dz) : Infinity);
  const gap = def.seat ? 0.2 : 0.45;
  const at: Vec3 = [round(cx + dx * (edge + gap)), 0, round(cz + dz * (edge + gap))];
  const away = (Math.atan2(dx, dz) * 180) / Math.PI;
  const facing = Math.round(def.faceIt ? (away > 0 ? away - 180 : away + 180) : away);
  return {
    id,
    aliases,
    position: at,
    facing,
    ...(def.seat && { seat: true }),
    ...(def.surface && { surface: [round(cx), round(box.max.y), round(cz)] as Vec3 }),
  };
}

/**
 * The height of the floor in the model's own units: the lowest upward-facing surface under a grid of
 * points round the middle (a room's floor, not its tables; the ground, not a dip), else its bottom.
 */
function floorHeight(root: THREE.Object3D, full: THREE.Box3, scale: number): number {
  const meshes: THREE.Object3D[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o);
  });
  const size = full.getSize(new THREE.Vector3());
  const centre = full.getCenter(new THREE.Vector3());
  const spanX = Math.min(size.x / 3, 4 / scale);
  const spanZ = Math.min(size.z / 3, 4 / scale);
  const ray = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  const normal = new THREE.Vector3();
  const heights: number[] = [];
  for (let i = 0; i < 5; i++) {
    for (let j = 0; j < 5; j++) {
      const from = new THREE.Vector3(centre.x + ((i - 2) / 2) * spanX, full.max.y + 1, centre.z + ((j - 2) / 2) * spanZ);
      ray.set(from, down);
      let lowest: number | undefined;
      for (const hit of ray.intersectObjects(meshes, false)) {
        if (!hit.face) continue;
        normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
        if (normal.y > 0.7) lowest = Math.min(lowest ?? Infinity, hit.point.y);
      }
      if (lowest !== undefined) heights.push(lowest);
    }
  }
  return heights.length ? median(heights) : full.min.y;
}

/** Words that pick a place from its name: the whole name and its telling words ("Cosy Living Room" → living room…). */
export function placeKeywords(name: string): string[] {
  const all = nameWords(name).filter((w) => w.length > 2 && !NOISE.has(w));
  return [...new Set([all.join(' '), ...all])].filter(Boolean);
}

/** A place scaled to a new size: its spots and obstacles move with the model. */
export function resizePlace(place: ImportedPlace, scale: number): ImportedPlace {
  const k = scale / place.scale;
  if (!Number.isFinite(k) || k <= 0) return place;
  const s = (v: Vec3): Vec3 => [round(v[0] * k), round(v[1] * k), round(v[2] * k)];
  return {
    ...place,
    scale,
    offset: [round(place.offset[0] * k, 3), round(place.offset[1] * k, 3), round(place.offset[2] * k, 3)],
    spots: place.spots.map((spot) => ({ ...spot, position: [round(spot.position[0] * k), 0, round(spot.position[2] * k)], ...(spot.surface && { surface: s(spot.surface) }) })),
    blocks: place.blocks.map(([x, z, r]) => [round(x * k), round(z * k), round(r * k)]),
  };
}
