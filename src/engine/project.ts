import * as THREE from 'three';
import { MANNEQUIN_LOOK, getLook } from './characters';
import { isRigFix } from './rigFix';
import { isGraphicLike, normalizeGraphic } from './motionGraphics';
import type {
  CameraEntity,
  CharacterEntity,
  CharacterSource,
  Entity,
  PrimitiveEntity,
  PrimitiveShape,
  Project,
  Scene,
  ScriptSettings,
  Vec3,
  VoiceClip,
} from './types';

const SHAPE_COLORS: Record<PrimitiveShape, string> = {
  box: '#4c8bf5',
  sphere: '#e4572e',
  cylinder: '#29bf12',
  cone: '#f3a712',
};

const SHAPE_NAMES: Record<PrimitiveShape, string> = {
  box: 'Box',
  sphere: 'Sphere',
  cylinder: 'Cylinder',
  cone: 'Cone',
};

export function createPrimitive(shape: PrimitiveShape, name = SHAPE_NAMES[shape]): PrimitiveEntity {
  return {
    id: crypto.randomUUID(),
    kind: 'primitive',
    name,
    shape,
    color: SHAPE_COLORS[shape],
    transform: { position: [0, 0.5, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    tracks: {},
  };
}

/** A ready-made object from the prop library, standing on the ground in the middle. */
export function createProp(def: { id: string; name: string; color: string }): PrimitiveEntity {
  return { ...createPrimitive('box', def.name), prop: def.id, color: def.color, transform: { position: [0, 0, 0.6], rotation: [0, 0, 0], scale: [1, 1, 1] } };
}

export function createCharacter(source: CharacterSource, name?: string): CharacterEntity {
  const look = source.type === 'look' ? getLook(source.look) : null;
  return {
    id: crypto.randomUUID(),
    kind: 'character',
    name: name ?? look?.name ?? 'Character',
    color: look?.color ?? '#d9b48f',
    ...(look && { ttsVoice: look.voice }),
    source,
    transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    tracks: {},
    motions: [],
    expressions: [],
    voices: [],
  };
}

/**
 * Gives a character another built-in look. Its name, colour and voice follow the new look unless
 * they were changed by hand; its animation is kept.
 */
export function changeLook(c: CharacterEntity, lookId: string): CharacterEntity {
  const before = c.source.type === 'look' ? getLook(c.source.look) : c.source.type === 'mannequin' ? getLook(MANNEQUIN_LOOK) : null;
  const after = getLook(lookId);
  const untouched = <T,>(value: T, old: T | undefined) => before !== null && value === old;
  return {
    ...c,
    source: { type: 'look', look: after.id },
    name: untouched(c.name, before?.name) || c.name === 'Character' ? after.name : c.name,
    color: untouched(c.color, before?.color) ? after.color : c.color,
    ttsVoice: c.ttsVoice === undefined || untouched(c.ttsVoice, before?.voice) ? after.voice : c.ttsVoice,
  };
}

/** Euler XYZ rotation in degrees that points a camera (looking down -Z) from `from` towards `to`. */
export function lookAtRotation(from: Vec3, to: Vec3): Vec3 {
  const m = new THREE.Matrix4().lookAt(new THREE.Vector3(...from), new THREE.Vector3(...to), new THREE.Vector3(0, 1, 0));
  const e = new THREE.Euler().setFromRotationMatrix(m);
  return [e.x, e.y, e.z].map((r) => Math.round(THREE.MathUtils.radToDeg(r) * 100) / 100) as Vec3;
}

export function createCamera(name: string, position: Vec3, rotation: Vec3): CameraEntity {
  return {
    id: crypto.randomUUID(),
    kind: 'camera',
    name,
    color: '#ffffff',
    fov: 45,
    transform: { position, rotation, scale: [1, 1, 1] },
    tracks: {},
  };
}

export const DEFAULT_SCRIPT: ScriptSettings = { text: '', voices: {}, autoCamera: true, gap: 'normal' };

/** Fills in fields added after a project was saved, so older projects keep opening. */
export function normalizeProject(project: Project): Project {
  const entities = project.scene.entities.map((e) => {
    const full = e.kind === 'character' ? { ...e, motions: e.motions ?? [], expressions: e.expressions ?? [], voices: e.voices ?? [] } : e;
    return !full.example && looksLikeExample(full) ? { ...full, example: true } : full;
  });
  const { scene } = project;
  const graphics = scene.graphics?.map((g) => normalizeGraphic(g));
  return { ...project, scene: { ...scene, entities, shots: scene.shots ?? [], narration: scene.narration ?? [], ...(graphics && { graphics }) } };
}

/** Every voice clip in the scene: characters' lines and narration. */
export function allVoiceClips(scene: Scene): VoiceClip[] {
  return [...scene.entities.flatMap((e) => (e.kind === 'character' ? e.voices : [])), ...scene.narration];
}

const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-6);

/**
 * Whether an entity is an untouched piece of the starter example, for projects saved before
 * examples were marked: same name, kind and placement as the starter made it.
 */
function looksLikeExample(e: Entity): boolean {
  const p = e.transform.position;
  const keys = e.tracks.position ?? [];
  switch (e.name) {
    case 'Ball':
      return e.kind === 'primitive' && e.shape === 'sphere' && keys.length === 3 && same(keys[0].value, [-3, 0.5, -1]) && same(keys[2].value, [3, 0.5, -1]);
    case 'Crate':
      return e.kind === 'primitive' && e.shape === 'box' && !keys.length && same(p, [0, 0.5, -3]);
    case 'Wide':
      return e.kind === 'camera' && !keys.length && same(p, [5, 3.5, 9]);
    case 'Alex':
      return e.kind === 'character' && e.source.type === 'look' && e.source.look === 'ben' && !keys.length && same(p, [0, 0, 1.5]) && e.motions.some((m) => m.motion === 'wave' && m.start === 2);
    case 'Close-up':
      return e.kind === 'camera' && !keys.length && same(p, [0.8, 1.6, 4]);
    default:
      return false;
  }
}

/** The starter example a new project opens with; building a script replaces it. */
export function createDefaultProject(): Project {
  const ball = createPrimitive('sphere', 'Ball');
  ball.tracks.position = [
    { time: 0, value: [-3, 0.5, -1], interp: 'ease' },
    { time: 1, value: [0, 3, -1], interp: 'ease' },
    { time: 2, value: [3, 0.5, -1], interp: 'ease' },
  ];
  const crate = createPrimitive('box', 'Crate');
  crate.transform.position = [0, 0.5, -3];

  const alex = createCharacter({ type: 'look', look: 'ben' }, 'Alex');
  alex.transform.position = [0, 0, 1.5];
  alex.motions = [
    { id: crypto.randomUUID(), motion: 'idle', start: 0, duration: 2, speed: 1 },
    { id: crypto.randomUUID(), motion: 'wave', start: 2, duration: 2, speed: 1 },
    { id: crypto.randomUUID(), motion: 'idle', start: 4, duration: 4, speed: 1 },
  ];
  alex.expressions = [{ id: crypto.randomUUID(), expression: 'happy', start: 1.8, duration: 2.6, weight: 1 }];

  const wide = createCamera('Wide', [5, 3.5, 9], lookAtRotation([5, 3.5, 9], [0, 1, 0]));
  const closeUp = createCamera('Close-up', [0.8, 1.6, 4], lookAtRotation([0.8, 1.6, 4], [0, 1.45, 1.5]));
  const shots = [
    { id: crypto.randomUUID(), cameraId: wide.id, start: 0 },
    { id: crypto.randomUUID(), cameraId: closeUp.id, start: 2 },
    { id: crypto.randomUUID(), cameraId: wide.id, start: 4 },
  ];

  return {
    version: 1,
    name: 'Untitled',
    scene: { duration: 6, fps: 30, entities: [ball, crate, alex, wide, closeUp].map((e) => ({ ...e, example: true })), shots, narration: [] },
  };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isVec3 = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every(isNumber);
const optionalList = (v: unknown) => v === undefined || Array.isArray(v);

/** What is wrong with one voice clip, if anything: where it is in the scene, then why. */
function clipProblem(c: unknown): string | null {
  if (!isObject(c)) return 'a voice line is not readable';
  if (typeof c.id !== 'string' || typeof c.assetId !== 'string') return 'a voice line has no recording';
  if (!isNumber(c.start) || !isNumber(c.duration)) return 'a voice line has no time';
  return null;
}

/** What is wrong with one thing in the scene, if anything. */
function entityProblem(e: unknown): string | null {
  if (!isObject(e)) return 'something in the scene is not readable';
  const name = typeof e.name === 'string' ? `“${e.name}”` : 'something in the scene';
  if (typeof e.id !== 'string' || typeof e.name !== 'string') return 'something in the scene has no name';
  if (e.kind !== 'character' && e.kind !== 'primitive' && e.kind !== 'camera') return `${name} is of an unknown kind`;
  const t = e.transform;
  if (!isObject(t) || !isVec3(t.position) || !isVec3(t.rotation) || !isVec3(t.scale)) return `${name} has no position`;
  if (!isObject(e.tracks)) return `${name} has no animation tracks`;
  for (const keys of Object.values(e.tracks)) {
    if (keys === undefined) continue;
    if (!Array.isArray(keys) || !keys.every((k) => isObject(k) && isNumber(k.time) && isVec3(k.value))) return `${name} has unreadable keyframes`;
  }
  if (e.kind === 'camera' && !isNumber(e.fov)) return `${name} has no lens`;
  if (e.kind === 'primitive' && typeof e.shape !== 'string') return `${name} has no shape`;
  if (e.kind === 'character') {
    const s = e.source;
    const known = isObject(s) && (s.type === 'mannequin' || (s.type === 'look' && typeof s.look === 'string') || (s.type === 'vrm' && typeof s.assetId === 'string'));
    if (!known) return `${name} has no look`;
    if (s.type === 'vrm' && s.rig !== undefined && !isRigFix(s.rig)) return `${name} has an unreadable skeleton fix`;
    if (!optionalList(e.motions) || !optionalList(e.expressions) || !optionalList(e.voices)) return `${name} has unreadable clips`;
    for (const list of [e.motions, e.expressions] as unknown[])
      if (Array.isArray(list) && !list.every((c) => isObject(c) && typeof c.id === 'string' && isNumber(c.start) && isNumber(c.duration))) return `${name} has unreadable clips`;
    for (const c of (e.voices as unknown[] | undefined) ?? []) {
      const problem = clipProblem(c);
      if (problem) return `${name}: ${problem}`;
    }
  }
  return null;
}

/**
 * What stops some data being used as a project, in words, or null if it can be: everything the editor
 * and the video rely on is checked, so a damaged or foreign file is turned away rather than breaking
 * the view.
 */
export function projectProblem(data: unknown): string | null {
  if (!isObject(data) || data.version !== 1 || !isObject(data.scene) || !Array.isArray(data.scene.entities)) return 'This file is not an Animation Studio project.';
  const { scene } = data;
  if (!isNumber(scene.duration) || scene.duration <= 0 || !isNumber(scene.fps) || scene.fps <= 0) return 'The project has no length or frame rate.';
  if (!optionalList(scene.shots) || !optionalList(scene.narration)) return 'The project’s shots or narration are not readable.';
  if (Array.isArray(scene.shots) && !scene.shots.every((s) => isObject(s) && typeof s.cameraId === 'string' && isNumber(s.start))) return 'The project’s shots are not readable.';
  for (const c of (scene.narration as unknown[] | undefined) ?? []) {
    const problem = clipProblem(c);
    if (problem) return `The project is damaged: in the narration, ${problem}.`;
  }
  if (!optionalList(scene.graphics) || !((scene.graphics as unknown[] | undefined) ?? []).every(isGraphicLike)) return 'The project’s motion graphics are not readable.';
  const ids = new Set<string>();
  for (const e of scene.entities as unknown[]) {
    const problem = entityProblem(e);
    if (problem) return `The project is damaged: ${problem}.`;
    const id = (e as { id: string }).id;
    if (ids.has(id)) return 'The project is damaged: two things in it have the same id.';
    ids.add(id);
  }
  return null;
}

export function parseProject(text: string): Project {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This file is not an Animation Studio project.');
  }
  const problem = projectProblem(data);
  if (problem) throw new Error(problem);
  return normalizeProject(data as Project);
}
