import { characterLook } from './characters';
import { evaluateTransform } from './evaluate';
import { snapToFrame } from './time';
import { settingAt } from './setting';
import type { CharacterEntity, Interpolation, Keyframe, Scene, Vec3 } from './types';
import { getWorld, worldBlocks } from './worlds';

/** How far apart two characters stand at least, in metres; people on a bench sit a little closer. */
export const PERSONAL_SPACE = 0.8;
export const SEAT_SPACE = 0.65;

/** Metres per second for an adult; smaller characters take shorter steps. */
export const WALK_SPEED = 1.2;
export const RUN_SPEED = 3;
/** How long a character takes to turn round, in seconds. */
export const TURN_TIME = 0.35;
const ADULT_FACE = 1.58;
const EPSILON = 1e-4;

const DEG = 180 / Math.PI;

/** The heading (rotation about Y, in degrees) that makes a character at `from` face `to`. Characters face +Z at 0. */
export function yawTowards(from: Vec3, to: Vec3): number {
  return Math.atan2(to[0] - from[0], to[2] - from[2]) * DEG;
}

/** `target` turned by whole circles so it is as close as possible to `current`: characters turn the short way. */
export function nearestYaw(current: number, target: number): number {
  return target + 360 * Math.round((current - target) / 360);
}

/** A point `gap` metres short of `target`, on the side `from` approaches it from. */
export function approach(from: Vec3, target: Vec3, gap: number): Vec3 {
  const dx = from[0] - target[0];
  const dz = from[2] - target[2];
  const d = Math.hypot(dx, dz);
  if (d <= gap) return from;
  return [round(target[0] + (dx / d) * gap), 0, round(target[2] + (dz / d) * gap)];
}

const round = (n: number) => Math.round(n * 1000) / 1000;
const gap = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[2] - b[2]);

/**
 * The free place nearest `want`: `want` itself if nobody stands within `space` of it, else the
 * first free place found by stepping sideways (across `facing`, so people at a bench sit side by
 * side), and then further round.
 */
export function clearSpot(want: Vec3, others: Vec3[], space = PERSONAL_SPACE, facing = 0): Vec3 {
  const free = (p: Vec3) => others.every((o) => gap(p, o) >= space - 1e-3);
  if (free(want)) return want;
  const a = (facing * Math.PI) / 180;
  const side = [Math.cos(a), -Math.sin(a)];
  for (let k = 1; k <= 6; k++) {
    for (const s of [1, -1]) {
      const p: Vec3 = [round(want[0] + side[0] * space * k * s), want[1], round(want[2] + side[1] * space * k * s)];
      if (free(p)) return p;
    }
  }
  for (let k = 1; k <= 8; k++) {
    const b = a + (k * Math.PI) / 4;
    const p: Vec3 = [round(want[0] + Math.sin(b) * space * 1.5), want[1], round(want[2] + Math.cos(b) * space * 1.5)];
    if (free(p)) return p;
  }
  return want;
}

/**
 * Where to stand to talk to someone at `target`: `distance` short of them on the side `from`
 * comes from, or round them a little if somebody already stands there.
 */
export function besideTarget(from: Vec3, target: Vec3, others: Vec3[], distance: number): Vec3 {
  const near = approach(from, target, distance);
  const base = Math.atan2(near[0] - target[0], near[2] - target[2]);
  const free = (p: Vec3) => others.every((o) => gap(p, o) >= PERSONAL_SPACE - 1e-3);
  if (free(near) && gap(near, target) >= distance * 0.6) return near;
  for (const turn of [40, -40, 80, -80, 120, -120, 180]) {
    const b = base + (turn * Math.PI) / 180;
    const p: Vec3 = [round(target[0] + Math.sin(b) * distance), 0, round(target[2] + Math.cos(b) * distance)];
    if (free(p)) return p;
  }
  return near;
}

/**
 * Puts a character somewhere instantly at `time` (a cut to a new scene), facing `yaw`: the keys
 * before it hold still, so it does not slide there.
 */
export function jumpTo(c: CharacterEntity, time: number, position: Vec3, yaw: number, fps: number): CharacterEntity {
  const before = Math.max(0, snapToFrame(time - 1 / fps, fps));
  const now = evaluateTransform(c, before);
  let pos = setKey(c.tracks.position, before, now.position, 'step');
  pos = setKey(pos, time, position, 'linear', before);
  let rot = setKey(c.tracks.rotation, before, now.rotation, 'step');
  rot = setKey(rot, time, [now.rotation[0], round(yaw), now.rotation[2]], 'linear', before);
  return { ...c, tracks: { ...c.tracks, position: pos, rotation: rot } };
}

/** How much shorter this character's steps are than an adult's. */
export function strideScale(c: CharacterEntity): number {
  return Math.max(0.55, Math.min(1, characterLook(c).faceHeight / ADULT_FACE));
}

/** Sets a key, replacing one at the same time, and removes keys strictly between `clearFrom` and `time`. */
function setKey(keys: Keyframe[] | undefined, time: number, value: Vec3, interp: Interpolation, clearFrom = time): Keyframe[] {
  const kept = (keys ?? []).filter((k) => Math.abs(k.time - time) > EPSILON && !(k.time > clearFrom + EPSILON && k.time < time));
  return [...kept, { time, value, interp }].sort((a, b) => a.time - b.time);
}

/** Turns a character to face `yaw` degrees, finishing at `time`. */
export function turnTo(c: CharacterEntity, time: number, yaw: number): CharacterEntity {
  const begin = Math.max(0, time - TURN_TIME);
  const now = evaluateTransform(c, begin).rotation;
  const target = nearestYaw(now[1], yaw);
  if (Math.abs(target - now[1]) < 3) return c;
  let keys = setKey(c.tracks.rotation, begin, now, 'ease');
  keys = setKey(keys, time, [now[0], round(target), now[2]], 'ease', begin);
  return { ...c, tracks: { ...c.tracks, rotation: keys } };
}

/** Something in the scene to walk to: another character or object, or a named spot of the world. */
export type WalkTarget = { kind: 'entity'; id: string } | { kind: 'spot'; id: string };

/**
 * A walk for the editor's "Walk to" button: from where the character is at `time` up to the target,
 * stopping a step short of people and objects, then turning to face it (or the spot's direction).
 */
export function planWalk(c: CharacterEntity, scene: Scene, target: WalkTarget, time: number, run: boolean) {
  const from = evaluateTransform(c, time).position;
  // Others where they will be once this walk is done, so nobody ends up inside someone else.
  const others = scene.entities
    .filter((e): e is CharacterEntity => e.kind === 'character' && e.id !== c.id && (target.kind !== 'entity' || e.id !== target.id))
    .map((e) => evaluateTransform(e, time + 30).position);
  let to: Vec3;
  let facing: number;
  if (target.kind === 'entity') {
    const other = scene.entities.find((e) => e.id === target.id);
    if (!other || other.id === c.id) return null;
    const there = evaluateTransform(other, time).position;
    const flat: Vec3 = [there[0], from[1], there[2]];
    to = other.kind === 'character' ? besideTarget(from, flat, others, 1.1) : clearSpot(approach(from, flat, 0.9), others);
    facing = yawTowards(to, there);
  } else {
    const spot = getWorld(settingAt(scene, time).world).spots.find((s) => s.id === target.id);
    if (!spot) return null;
    to = clearSpot(spot.position, others, SEAT_SPACE, spot.facing);
    facing = spot.facing;
  }
  const avoid: Obstacle[] = [
    ...scene.entities
      .filter((e) => e.id !== c.id && (e.kind === 'character' || e.kind === 'primitive'))
      .filter((e) => ![...('offstage' in e ? (e.offstage ?? []) : []), ...(e.kind === 'primitive' ? (e.held ?? []) : [])].some((s) => s.start <= time && time < s.end))
      .filter((e) => e.kind === 'character' || evaluateTransform(e, time).position[1] < 0.3)
      .map((e) => ({ at: evaluateTransform(e, time).position, radius: e.kind === 'character' ? BODY_RADIUS : 0.25 })),
    ...worldBlocks(settingAt(scene, time).world).map(([x, z, radius]): Obstacle => ({ at: [x, 0, z], radius })),
  ];
  const walk = walkTo(c, snapToFrame(time, scene.fps), to, { run, fps: scene.fps, avoid });
  if (walk.end === snapToFrame(time, scene.fps) && Math.hypot(to[0] - from[0], to[2] - from[2]) < 0.05) {
    return { character: turnTo(c, time + TURN_TIME, facing), end: time + TURN_TIME };
  }
  return { character: turnTo(walk.character, walk.end + TURN_TIME, facing), end: walk.end };
}

/** Something a walk goes round: a person, a thing on the ground, a piece of furniture. */
export interface Obstacle {
  at: Vec3;
  radius: number;
}

export interface WalkOptions {
  run?: boolean;
  fps: number;
  /** Things to go round on the way, rather than through. */
  avoid?: Obstacle[];
}

/** Half the width of a walking body: how far its middle keeps from anything it passes. */
export const BODY_RADIUS = 0.3;
const MARGIN = 0.12;

/** How near the line a-b comes to c, and where along it (0..1). */
function nearestOnLeg(a: Vec3, b: Vec3, c: Vec3): { distance: number; along: number; point: Vec3 } {
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  const length2 = dx * dx + dz * dz;
  const along = length2 < 1e-9 ? 0 : Math.max(0, Math.min(1, ((c[0] - a[0]) * dx + (c[2] - a[2]) * dz) / length2));
  const point: Vec3 = [a[0] + dx * along, 0, a[2] + dz * along];
  return { distance: gap(point, c), along, point };
}

/**
 * The corners of a path from `from` to `to` that goes round the obstacles, keeping `body` metres
 * clear of each; empty when the straight line is clear. Something the walker starts or ends next
 * to (a bench it sits on, a friend it walks up to) only keeps it from passing through its middle.
 */
export function detour(from: Vec3, to: Vec3, obstacles: Obstacle[], body = BODY_RADIUS): Vec3[] {
  const circles = obstacles
    .map((o) => ({ at: o.at, radius: Math.min(o.radius + body, gap(from, o.at) - 0.05, gap(to, o.at) - 0.05) }))
    .filter((o) => o.radius > 0.2);
  if (!circles.length) return [];
  const inside = (p: Vec3) => circles.some((o) => gap(p, o.at) < o.radius - 1e-3);
  const path: Vec3[] = [from, to];
  for (let step = 0; step < 12; step++) {
    let worst: { leg: number; circle: (typeof circles)[number]; point: Vec3; depth: number } | undefined;
    for (let leg = 0; leg + 1 < path.length; leg++) {
      for (const circle of circles) {
        const near = nearestOnLeg(path[leg], path[leg + 1], circle.at);
        const depth = circle.radius - near.distance;
        if (depth > 0.02 && near.along > 0 && near.along < 1 && (!worst || depth > worst.depth)) worst = { leg, circle, point: near.point, depth };
      }
    }
    if (!worst) break;
    const { leg, circle, point } = worst;
    const a = path[leg];
    const b = path[leg + 1];
    // Step out from the obstacle's middle on the side the line already passes, or to the left if it goes dead centre.
    let ox = point[0] - circle.at[0];
    let oz = point[2] - circle.at[2];
    let length = Math.hypot(ox, oz);
    if (length < 1e-3) {
      const d = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
      ox = -(b[2] - a[2]) / d;
      oz = (b[0] - a[0]) / d;
      length = 1;
    }
    const out = circle.radius + MARGIN;
    const corner = (s: number): Vec3 => [round(circle.at[0] + (s * ox * out) / length), 0, round(circle.at[2] + (s * oz * out) / length)];
    let waypoint = corner(1);
    if (inside(waypoint) && !inside(corner(-1))) waypoint = corner(-1);
    path.splice(leg + 1, 0, waypoint);
  }
  return path.slice(1, -1);
}

/**
 * Walks (or runs) a character from where it is at `start` to `to`: it turns to the way it is
 * going, plays the walk cycle and slides along at walking pace. Returns the character and the
 * time it arrives.
 */
export function walkTo(c: CharacterEntity, start: number, to: Vec3, { run = false, fps, avoid = [] }: WalkOptions): { character: CharacterEntity; end: number } {
  const from = evaluateTransform(c, start).position;
  if (Math.hypot(to[0] - from[0], to[2] - from[2]) < 0.05) return { character: c, end: start };
  const target: Vec3 = [to[0], from[1], to[2]];
  const corners = detour(from, target, avoid, BODY_RADIUS * Math.max(1, c.transform.scale[0])).map((p): Vec3 => [p[0], from[1], p[2]]);
  const points = [from, ...corners, target];
  const legs = points.slice(1).map((p, i) => gap(points[i], p));
  const distance = legs.reduce((sum, l) => sum + l, 0);
  const speed = (run ? RUN_SPEED : WALK_SPEED) * strideScale(c);
  // Someone setting off the other way turns on the spot first rather than sliding off sideways.
  const heading = yawTowards(from, points[1]);
  const facing = evaluateTransform(c, start).rotation[1];
  const pivot = Math.abs(nearestYaw(facing, heading) - facing) > 45 ? snapToFrame(TURN_TIME * 0.7, fps) : 0;
  const go = start + pivot;
  const end = snapToFrame(go + Math.max(distance / speed, 0.5), fps);

  let character = turnTo(c, start + TURN_TIME, heading);
  let position = setKey(character.tracks.position, start, from, 'linear');
  if (pivot > 0) position = setKey(position, go, from, 'linear', start);
  // Round the corners at walking pace, turning into each new leg as it begins.
  let walked = 0;
  let previous = go;
  for (let i = 0; i < corners.length; i++) {
    walked += legs[i];
    const time = snapToFrame(go + (end - go) * (walked / distance), fps);
    if (time <= previous || time >= end) continue;
    position = setKey(position, time, corners[i], 'linear', previous);
    previous = time;
    character = { ...character, tracks: { ...character.tracks, position } };
    character = turnTo(character, Math.min(time + TURN_TIME / 2, end), yawTowards(corners[i], points[i + 2]));
    position = character.tracks.position!;
  }
  position = setKey(position, end, target, 'ease', previous);
  character = {
    ...character,
    tracks: { ...character.tracks, position },
    motions: [...character.motions, { id: crypto.randomUUID(), motion: run ? 'run' : 'walk', start, duration: end - start, speed: 1 }],
  };
  return { character, end };
}
