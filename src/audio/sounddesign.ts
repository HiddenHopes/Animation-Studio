import * as THREE from 'three';
import { characterLook } from '../engine/characters';
import { evaluateTransform } from '../engine/evaluate';
import { getMotion } from '../engine/motions';
import { allVoiceClips } from '../engine/project';
import { settingSpans } from '../engine/setting';
import { OUTPUT_ASPECT, activeCameraId } from '../engine/shots';
import type { CharacterEntity, Scene, Setting, TimeSpan, Vec3, VoiceClip } from '../engine/types';
import { getWorld } from '../engine/worlds';
import { Biquad, HORN, PAD, RATE, STRINGS, TAU, bellTone, midi, normalize, pluck, random, seconds, tone } from './synth';

/*
 * Sound design in the way animated films are mixed, worked out from the scene alone:
 *
 * - Music plays in cues rather than as a flat bed. It opens a scene at full level, steps back
 *   under dialogue (and further back in long conversations), swells again in the pauses between
 *   lines and at the end.
 * - Background sound dips a little under dialogue.
 * - Foley follows what the characters do: footsteps on the right surface (grass, a hard floor,
 *   snow, sand, puddles), paws, heavy stomps, jumps and landings, sitting down, claps, throws, and
 *   things picked up and put down.
 * - Short musical stingers mark surprise, sadness, anger and celebrations, and scene changes get a
 *   whoosh into a soft low hit. Title and end cards get their own sounds.
 * - Voices and foley sit where the character is on screen (left or right) and are quieter further
 *   from the camera. Rooms add a little reverb; the narrator stays dry and centred.
 * - A gentle compressor on the whole mix keeps it even and stops loud moments from clipping.
 */

// ─── Timing ───────────────────────────────────────────────────────────────────────────────

/** Stretches of dialogue: voice clips that follow each other closely are joined into one block. */
export function speechBlocks(scene: Scene, join = 1): TimeSpan[] {
  const clips = allVoiceClips(scene)
    .map((c) => ({ start: c.start, end: Math.min(c.start + c.duration, scene.duration) }))
    .filter((c) => c.end > c.start)
    .sort((a, b) => a.start - b.start);
  const blocks: TimeSpan[] = [];
  for (const clip of clips) {
    const last = blocks.at(-1);
    if (last && clip.start - last.end < join) last.end = Math.max(last.end, clip.end);
    else blocks.push({ ...clip });
  }
  return blocks;
}

/** A level that holds from `time` until the next point. */
export interface LevelPoint {
  time: number;
  level: number;
}

/** How long music plays at full level when a scene opens, and before the video ends. */
const OPENING = 4;

/** Collapses a list of times into level points, keeping only changes. */
function toPoints(times: number[], level: (t: number) => number, end: number): LevelPoint[] {
  const points: LevelPoint[] = [];
  for (const time of [...new Set(times.map((t) => Math.max(0, Math.min(end, t))))].sort((a, b) => a - b)) {
    if (time >= end && points.length) continue;
    const value = level(time + 1e-4);
    if (!points.length || Math.abs(points.at(-1)!.level - value) > 1e-6) points.push({ time, level: value });
  }
  return points;
}

/** How long music holds when a scene opens or its mood changes, before it bows out. */
const OPEN_HOLD = 6;
/** A stretch without speech at least this long is scored (walks, silent action, pauses). */
const SCORED_GAP = 3;
/** How long a feeling's music lingers after the line that carried it. */
const AFTERGLOW = 2.5;

/** The big feelings and joyful moments of the video: when the score should say something. */
function emotionalBeats(scene: Scene): TimeSpan[] {
  const beats: TimeSpan[] = [];
  for (const c of scene.entities) {
    if (c.kind !== 'character') continue;
    for (const e of c.expressions) {
      // The speaker's own strong feeling; listeners only echo it faintly.
      if ((e.expression === 'sad' || e.expression === 'surprised' || e.expression === 'angry') && e.weight >= 0.8 && e.duration >= 1.5) {
        beats.push({ start: e.start, end: e.start + e.duration });
      }
    }
    for (const m of c.motions) if (m.motion === 'celebrate' || m.motion === 'dance') beats.push({ start: m.start, end: m.start + m.duration });
  }
  return beats;
}

/**
 * How loud the music is over the video, relative to its set level (1). Music is a cue sheet, not a
 * bed: it is silent by default and comes in only where it does a job, the way a film is scored:
 *
 * - it establishes each scene (and each change of mood) for a few seconds, then bows out;
 * - it carries stretches without dialogue: walks, silent action, pauses;
 * - it rises under big feelings and celebrations and lingers a moment after them;
 * - it plays the title and end cards and the last seconds of the video.
 *
 * Under dialogue it always steps well back so every word is clear. Background sound and effects
 * are not affected: they always play.
 */
export function musicCues(scene: Scene): LevelPoint[] {
  const end = scene.duration;
  const blocks = speechBlocks(scene).map((b) => ({ start: b.start - 0.15, end: b.end + 0.25 }));
  const openings = settingSpans(scene)
    .filter((span, i, spans) => span.setting.music && span.setting.music !== 'none' && (i === 0 || span.setting.music !== spans[i - 1].setting.music || span.setting.world !== spans[i - 1].setting.world))
    .map((s) => s.start);
  const beats = emotionalBeats(scene);
  const cards = (scene.captions ?? []).filter((c) => c.kind !== 'caption').map((c) => ({ start: c.start, end: c.start + c.duration }));
  // Silent stretches long enough to score, from the end of one line to the start of the next.
  const gaps: TimeSpan[] = [];
  let last = 0;
  for (const b of [...blocks, { start: end, end }]) {
    if (b.start - last >= SCORED_GAP) gaps.push({ start: last + 0.3, end: b.start - 0.2 });
    last = Math.max(last, b.end);
  }
  const inside = (spans: TimeSpan[], t: number) => spans.some((s) => t >= s.start && t < s.end);

  const level = (t: number) => {
    let l = 0;
    if (openings.some((o) => t >= o && t < o + OPEN_HOLD) || inside(cards, t) || t >= end - OPENING) l = 1;
    else if (inside(gaps, t)) l = 0.8;
    const moved = inside(beats.map((b) => ({ start: b.start, end: b.end + AFTERGLOW })), t);
    if (moved) l = Math.max(l, 0.7);
    // Dialogue always wins: the score steps well back while anyone speaks.
    if (inside(blocks, t)) l = Math.min(l, moved ? 0.4 : 0.3);
    return l;
  };
  const times = [
    0,
    end - OPENING,
    ...openings.flatMap((o) => [o, o + OPEN_HOLD]),
    ...cards.flatMap((c) => [c.start, c.end]),
    ...gaps.flatMap((g) => [g.start, g.end]),
    ...beats.flatMap((b) => [b.start, b.end + AFTERGLOW]),
    ...blocks.flatMap((b) => [b.start, b.end]),
  ];
  return toPoints(times, level, end);
}

/** How loud the background sound is over the video: it dips a little under dialogue. */
export function ambienceCues(scene: Scene): LevelPoint[] {
  const blocks = speechBlocks(scene, 1.5).map((b) => ({ start: b.start - 0.2, end: b.end + 0.3 }));
  const level = (t: number) => (blocks.some((b) => t >= b.start && t < b.end) ? 0.6 : 1);
  return toPoints([0, ...blocks.flatMap((b) => [b.start, b.end])], level, scene.duration);
}

/** Moves a gain along level points: quickly down (so the first word is clear), slowly back up. */
export function automate(param: AudioParam, points: LevelPoint[], from: number, origin: number, scale = 1) {
  const now = points.filter((p) => p.time <= from).at(-1) ?? points[0];
  param.setValueAtTime((now?.level ?? 1) * scale, origin + from);
  let previous = now?.level ?? 1;
  for (const point of points) {
    if (point.time <= from) continue;
    const down = point.level < previous;
    // A drop deep into a conversation fades slowly, so nobody notices the music leaving.
    const tau = down ? (point.level < 0.2 ? 1.2 : 0.08) : 0.5;
    param.setTargetAtTime(point.level * scale, origin + Math.max(from, point.time - (down ? 0.05 : 0)), tau);
    previous = point.level;
  }
}

// ─── Where things are on screen ───────────────────────────────────────────────────────────

const euler = new THREE.Euler();
const toCamera = new THREE.Vector3();
const right = new THREE.Vector3();
const forward = new THREE.Vector3();
const DEG = Math.PI / 180;

/**
 * Where a point is heard from at `time`, as the filming camera sees it: `pan` from -1 (left) to 1
 * (right), and `near`, a volume from 1 (close) down to 0.3 (far away or behind the camera).
 */
export function placeInShot(scene: Scene, point: Vec3, time: number): { pan: number; near: number } {
  const id = activeCameraId(scene, time);
  const camera = id ? scene.entities.find((e) => e.id === id) : undefined;
  let fov = 45;
  if (camera?.kind === 'camera') {
    const { position, rotation } = evaluateTransform(camera, time);
    euler.set(rotation[0] * DEG, rotation[1] * DEG, rotation[2] * DEG, 'XYZ');
    right.set(1, 0, 0).applyEuler(euler);
    forward.set(0, 0, -1).applyEuler(euler);
    toCamera.set(point[0] - position[0], point[1] - position[1], point[2] - position[2]);
    fov = camera.fov;
  } else {
    // The stage's own camera, used when the scene has none.
    toCamera.set(point[0] - 5, point[1] - 3.5, point[2] - 9);
    forward.set(-5, -2.5, -9).normalize();
    right.set(9, 0, -5).normalize();
  }
  const depth = toCamera.dot(forward);
  const across = toCamera.dot(right);
  const distance = toCamera.length();
  const near = Math.max(0.3, Math.min(1, 3.5 / Math.max(distance, 0.01)));
  if (depth < 0.2) return { pan: Math.sign(across) * 0.5, near: near * 0.6 };
  const half = depth * Math.tan((fov * DEG) / 2) * OUTPUT_ASPECT;
  return { pan: Math.max(-1, Math.min(1, across / half)), near };
}

// ─── Rooms ────────────────────────────────────────────────────────────────────────────────

/** How much reverb a setting has: rooms ring a little, a castle hall more, the open air hardly at all. */
export function roomFor(setting: Setting): number {
  const world = getWorld(setting.world);
  if (world.id === 'moon') return 0;
  if (world.id === 'castle') return 0.32;
  if (world.id === 'library' || world.id === 'hospital' || world.id === 'classroom') return 0.22;
  if (world.indoor) return 0.16;
  if (world.id === 'forest' || world.id === 'street') return 0.07;
  return 0.04;
}

/** A synthetic room: stereo noise that dies away, darker as it goes. */
function impulseResponse(ctx: BaseAudioContext): AudioBuffer {
  const length = Math.round(ctx.sampleRate * 1.3);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const rng = random(71 + ch * 12);
    const data = buffer.getChannelData(ch);
    let low = 0;
    for (let i = 0; i < length; i++) {
      const t = i / ctx.sampleRate;
      // Highs die faster than lows: blend from bright noise to smoothed noise.
      const noise = rng() * 2 - 1;
      low += (noise - low) * 0.12;
      const bright = Math.exp(-t / 0.12);
      data[i] = (noise * bright + low * (1 - bright) * 2) * Math.exp(-t / 0.32) * (t < 0.008 ? t / 0.008 : 1);
    }
  }
  return buffer;
}

/** The mix every sound goes through: a reverb for rooms, and a gentle compressor on the whole. */
export interface Mix {
  /** Sounds heard as they are (music, stingers, ambience). */
  output: AudioNode;
  /** Sends into the room's reverb; its level follows the setting. */
  room: AudioNode;
  /** An input for a sound placed in the scene: panned, with a reverb send. */
  place(pan: number, wet?: boolean): AudioNode;
  /** An input for a voice clip: panned towards its speaker (the narrator stays centred and dry). */
  voice(clip: VoiceClip, scene: Scene): AudioNode;
  /** Disconnects the mix from its destination (playback stopped). */
  dispose(): void;
}

/** Where the character speaking a voice clip is on screen while it plays; undefined for the narrator. */
export function voicePan(scene: Scene, clip: VoiceClip): number | undefined {
  const owner = scene.entities.find((e): e is CharacterEntity => e.kind === 'character' && e.voices.some((v) => v.id === clip.id));
  if (!owner) return undefined;
  const middle = clip.start + clip.duration / 2;
  const at = evaluateTransform(owner, middle).position;
  return placeInShot(scene, [at[0], at[1] + 1.4, at[2]], middle).pan;
}

export function createMix(ctx: BaseAudioContext, destination: AudioNode, scene: Scene, from = 0, origin = 0): Mix {
  const master = ctx.createDynamicsCompressor();
  master.threshold.value = -12;
  master.knee.value = 10;
  master.ratio.value = 3;
  master.attack.value = 0.01;
  master.release.value = 0.25;
  master.connect(destination);

  const reverb = ctx.createConvolver();
  reverb.buffer = impulseResponse(ctx);
  reverb.connect(master);
  const room = ctx.createGain();
  room.connect(reverb);
  const spans = settingSpans(scene);
  const roomLevels = spans.map((s) => ({ time: s.start, level: roomFor(s.setting) }));
  if (roomLevels.length) {
    const now = roomLevels.filter((p) => p.time <= from).at(-1) ?? roomLevels[0];
    room.gain.setValueAtTime(now.level, origin + from);
    for (const p of roomLevels) if (p.time > from) room.gain.setValueAtTime(p.level, origin + p.time);
  } else {
    room.gain.value = 0;
  }

  const place = (pan: number, wet = true): AudioNode => {
    const input = ctx.createGain();
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    input.connect(panner).connect(master);
    if (wet) input.connect(room);
    return input;
  };
  return {
    output: master,
    room,
    place,
    voice(clip, s) {
      const pan = voicePan(s, clip);
      // Dialogue stays near the centre, as in films; it only leans towards the speaker.
      return pan === undefined ? place(0, false) : place(pan * 0.35, true);
    },
    dispose() {
      master.disconnect();
    },
  };
}

// ─── Foley and stingers ───────────────────────────────────────────────────────────────────

export type Surface = 'grass' | 'hard' | 'wood' | 'snow' | 'sand' | 'wet' | 'dust';

const SURFACES: Record<string, Surface> = {
  park: 'grass',
  playground: 'grass',
  schoolyard: 'hard',
  forest: 'grass',
  farm: 'grass',
  beach: 'sand',
  desert: 'sand',
  snow: 'snow',
  moon: 'dust',
  street: 'hard',
  road: 'hard',
  castle: 'hard',
  home: 'wood',
  bedroom: 'wood',
  library: 'wood',
  classroom: 'hard',
  kitchen: 'hard',
  shop: 'hard',
  hospital: 'hard',
  cafe: 'wood',
};

/** What feet land on in a setting; puddles outdoors in the rain. */
export function surfaceFor(setting: Setting): Surface {
  const world = getWorld(setting.world);
  const own = SURFACES[world.id] ?? (world.indoor ? 'hard' : 'grass');
  if (!world.indoor && (setting.weather === 'rain' || setting.weather === 'storm') && own !== 'sand') return 'wet';
  return own;
}

/** One sound to play: an id for {@link designSamples}, at a time, volume and place. */
export interface Cue {
  time: number;
  sound: string;
  gain: number;
  pan: number;
  /** Heard in the room (foley) rather than over the picture (stingers). */
  wet: boolean;
}

const offstage = (c: { offstage?: TimeSpan[] }, t: number) => (c.offstage ?? []).some((s) => t >= s.start - 1e-6 && t < s.end - 1e-6);

/** Props that rustle like paper. */
const PAPER = new Set(['book', 'letter', 'newspaper']);

/** Stingers mark big moments only: never closer together than this. */
const STING_GAP = 3;
const MAX_STEPS = 600;

/** Every foley sound, stinger and transition in the video, in time order. */
export function soundDesignCues(scene: Scene): Cue[] {
  const spans = settingSpans(scene);
  const settingAt = (t: number) => (spans.find((s) => t >= s.start && t < s.end) ?? spans.at(-1))?.setting;
  const cues: Cue[] = [];
  const stingers: Cue[] = [];
  const end = scene.duration;

  const at = (c: CharacterEntity, t: number, sound: string, gain: number) => {
    if (t < 0 || t >= end || offstage(c, t)) return;
    const position = evaluateTransform(c, t).position;
    const { pan, near } = placeInShot(scene, [position[0], position[1] + 0.4, position[2]], t);
    cues.push({ time: t, sound, gain: gain * near, pan: pan * 0.8, wet: true });
  };
  const sting = (c: CharacterEntity | undefined, t: number, sound: string, gain: number) => {
    if (t < 0 || t >= end || (c && offstage(c, t))) return;
    stingers.push({ time: t, sound, gain, pan: 0, wet: false });
  };

  for (const c of scene.entities) {
    if (c.kind !== 'character') continue;
    const look = characterLook(c);
    const body = look.body === 'quadruped' ? 'quadruped' : 'person';
    const heavy = look.group === 'Dinosaurs' || (look.bulk ?? 0) >= 0.7;
    const small = !heavy && (body === 'quadruped' || look.group === 'Animals');
    let steps = 0;
    for (const clip of c.motions) {
      const def = getMotion(clip.motion, body);
      if (!def) continue;
      const speed = clip.speed || 1;
      const clipEnd = Math.min(clip.start + clip.duration, end);
      const local = (k: number) => clip.start + k / speed;
      if (clip.motion === 'walk' || clip.motion === 'run') {
        const run = clip.motion === 'run';
        // Two footfalls per cycle; four-footed animals patter twice as often, more softly.
        const interval = def.duration / 2 / speed / (small && body === 'quadruped' ? 2 : 1);
        for (let t = clip.start, i = 0; t < clipEnd - 0.02 && steps < MAX_STEPS; t += interval, i++, steps++) {
          const surface = settingAt(t) ? surfaceFor(settingAt(t)!) : 'hard';
          const variant = (i + c.id.length) % 4;
          // Footsteps vary a little in weight, as real ones do.
          const accent = 0.85 + 0.3 * (((i * 7919 + c.id.length * 31) % 100) / 100);
          if (heavy) at(c, t, `stomp:${variant}`, (run ? 0.75 : 0.6) * accent);
          else if (small) at(c, t, `paw:${surface}:${variant}`, (run ? 0.3 : 0.22) * accent);
          else at(c, t, `step:${surface}:${variant}`, (run ? 0.5 : 0.36) * accent);
        }
      } else if (clip.motion === 'jump') {
        at(c, local(0.4), 'swish', 0.3);
        const surface = settingAt(local(0.95)) ? surfaceFor(settingAt(local(0.95))!) : 'hard';
        at(c, local(0.95), heavy ? 'stomp:0' : `land:${surface}`, heavy ? 0.9 : 0.6);
      } else if (clip.motion === 'sit' || clip.motion === 'lie-down') {
        at(c, local(def.duration * 0.85), 'sit', 0.45);
        at(c, clip.start + 0.05, 'rustle', 0.25);
      } else if (clip.motion === 'clap') {
        const interval = def.duration / speed;
        for (let t = clip.start + interval / 2, i = 0; t < clipEnd && i < 40; t += interval, i++) at(c, t, `clap:${i % 3}`, 0.4);
      } else if (clip.motion === 'throw' || clip.motion === 'kick') {
        at(c, local(clip.motion === 'throw' ? 0.45 : 0.38), 'swish', 0.45);
      } else if (clip.motion === 'hug' || clip.motion === 'bow' || clip.motion === 'pick-up' || clip.motion === 'give' || clip.motion === 'dance') {
        at(c, clip.start + 0.1, 'rustle', 0.3);
      } else if (clip.motion === 'celebrate') {
        at(c, clip.start + 0.1, 'rustle', 0.3);
        sting(c, clip.start + 0.15, 'sting:happy', 0.5);
      } else if (clip.motion === 'think') {
        sting(c, clip.start + 0.3, 'sting:think', 0.35);
      }
    }
    for (const clip of c.expressions) {
      if (clip.expression === 'surprised' && clip.weight >= 0.5) sting(c, clip.start, 'sting:surprise', 0.55);
      else if (clip.expression === 'sad' && clip.weight >= 0.6 && clip.duration >= 1.5) sting(c, clip.start, 'sting:sad', 0.5);
      else if (clip.expression === 'angry' && clip.weight >= 0.6 && clip.duration >= 1.2) sting(c, clip.start, 'sting:angry', 0.5);
    }
  }

  // Things picked up and put down; paper rustles.
  for (const prop of scene.entities) {
    if (prop.kind !== 'primitive') continue;
    const papery = prop.prop !== undefined && PAPER.has(prop.prop);
    for (const span of prop.held ?? []) {
      const holder = scene.entities.find((e) => e.id === span.characterId);
      if (holder?.kind !== 'character') continue;
      // Already in hand as the video starts: nothing was picked up.
      if (span.start > 0.05) at(holder, span.start, papery ? 'paper' : 'grab', 0.45);
      if (span.end < end - 0.05) at(holder, span.end, papery ? 'paper' : 'place', 0.4);
    }
  }

  // Doors as people come and go indoors, where the room has one.
  const cuts = spans.map((s) => s.start);
  const nearCut = (t: number) => cuts.some((c) => Math.abs(c - t) < 0.3) || t >= end - 0.3;
  for (const c of scene.entities) {
    if (c.kind !== 'character') continue;
    for (const span of c.offstage ?? []) {
      for (const [t, sound] of [
        [span.end - 0.35, 'door:open'],
        [span.start + 0.1, 'door:close'],
      ] as const) {
        const setting = settingAt(t);
        const world = setting ? getWorld(setting.world) : undefined;
        if (t <= 0.05 || nearCut(t) || !world?.indoor || !world.spots.some((s) => s.id === 'door')) continue;
        cues.push({ time: t, sound, gain: 0.4, pan: 0, wet: true });
      }
    }
  }
  for (const c of scene.entities) {
    if (c.kind !== 'character') continue;
    for (const clip of c.motions) if (clip.motion === 'read') at(c, clip.start + 0.4, 'paper', 0.3);
  }

  // A whoosh into each new scene, landing on a soft low hit at the cut.
  spans.forEach((span, i) => {
    if (i === 0 || span.setting.world === spans[i - 1].setting.world) return;
    stingers.push({ time: Math.max(0, span.start - 0.9), sound: 'riser', gain: 0.45, pan: 0, wet: false });
    stingers.push({ time: span.start, sound: 'boom', gain: 0.5, pan: 0, wet: false });
  });
  for (const caption of scene.captions ?? []) {
    if (caption.kind === 'title') stingers.push({ time: caption.start, sound: 'shimmer', gain: 0.45, pan: 0, wet: false });
    if (caption.kind === 'end') stingers.push({ time: caption.start, sound: 'finale', gain: 0.5, pan: 0, wet: false });
  }

  // Too many stingers make a film feel like a cartoon soundboard: keep them apart.
  const kept: Cue[] = [];
  for (const s of stingers.sort((a, b) => a.time - b.time)) {
    const important = s.sound === 'riser' || s.sound === 'boom' || s.sound === 'shimmer' || s.sound === 'finale';
    if (important || !kept.some((k) => Math.abs(k.time - s.time) < STING_GAP)) kept.push(s);
  }
  return [...cues, ...kept].sort((a, b) => a.time - b.time);
}

// ─── The sounds themselves ────────────────────────────────────────────────────────────────

/** A short burst of filtered noise shaped by an envelope. */
function noise(out: Float32Array, at: number, length: number, rng: () => number, filter: Biquad, shape: (k: number) => number, gain = 1) {
  const n = Math.min(seconds(length), out.length - at);
  for (let i = 0; i < n; i++) out[at + i] += filter.run(rng() * 2 - 1) * shape(i / n) * gain;
}

/** A low sine thump whose pitch drops. */
function thump(out: Float32Array, at: number, f: number, length: number, gain: number, drop = 0.4) {
  const n = Math.min(seconds(length), out.length - at);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    phase += (TAU * f * (1 - drop * Math.min(1, t / length))) / RATE;
    out[at + i] += Math.sin(phase) * Math.exp(-t / (length / 4)) * Math.min(1, t / 0.002) * gain;
  }
}

/** Sparse crackles (grass, snow, gravel): random clicks through a filter. */
function crackle(out: Float32Array, at: number, length: number, rng: () => number, density: number, filter: Biquad, shape: (k: number) => number, gain = 1) {
  const n = Math.min(seconds(length), out.length - at);
  for (let i = 0; i < n; i++) {
    const click = rng() < density ? (rng() * 2 - 1) * 3 : 0;
    out[at + i] += filter.run(click + (rng() * 2 - 1) * 0.15) * shape(i / n) * gain;
  }
}

const hump = (k: number) => Math.sin(Math.PI * Math.min(1, k)) ** 0.7;
const decay = (rate: number) => (k: number) => Math.exp(-k * rate) * Math.min(1, k * 60);

function step(surface: Surface, variant: number, scale = 1): Float32Array {
  const rng = random(101 + variant * 17 + surface.length * 5);
  const out = new Float32Array(seconds(0.32));
  const tune = 0.9 + variant * 0.07;
  // Heel, then the ball of the foot a moment later.
  const toe = seconds(0.045 + variant * 0.008);
  switch (surface) {
    case 'hard':
      thump(out, 0, 105 * tune, 0.06, 0.7 * scale);
      noise(out, 0, 0.03, rng, new Biquad('bandpass', 2600 * tune, 1.6), decay(9), 0.9 * scale);
      noise(out, toe, 0.025, rng, new Biquad('bandpass', 3400 * tune, 1.8), decay(10), 0.45 * scale);
      break;
    case 'wood':
      thump(out, 0, 140 * tune, 0.09, 0.8 * scale);
      tone(out, 0, 190 * tune, 0.02, 0.18 * scale, [1, 0.3], 0.002, 0.05, 0.03);
      noise(out, 0, 0.03, rng, new Biquad('bandpass', 1500 * tune, 1.2), decay(8), 0.5 * scale);
      noise(out, toe, 0.025, rng, new Biquad('bandpass', 2200 * tune, 1.4), decay(10), 0.25 * scale);
      break;
    case 'grass':
      thump(out, 0, 80 * tune, 0.05, 0.35 * scale);
      crackle(out, 0, 0.16, rng, 0.05, new Biquad('highpass', 1800 * tune), hump, 0.5 * scale);
      noise(out, 0, 0.14, rng, new Biquad('bandpass', 4200, 0.8), hump, 0.18 * scale);
      break;
    case 'snow':
      thump(out, 0, 70 * tune, 0.06, 0.3 * scale);
      crackle(out, 0, 0.22, rng, 0.12, new Biquad('lowpass', 3200 * tune), (k) => hump(k * 1.1), 0.55 * scale);
      break;
    case 'sand':
      thump(out, 0, 70 * tune, 0.05, 0.25 * scale);
      noise(out, 0, 0.2, rng, new Biquad('bandpass', 1700 * tune, 0.7), hump, 0.5 * scale);
      crackle(out, 0, 0.18, rng, 0.02, new Biquad('bandpass', 3000, 1), hump, 0.25 * scale);
      break;
    case 'wet': {
      thump(out, 0, 95 * tune, 0.05, 0.5 * scale);
      const band = new Biquad('bandpass', 1200, 2);
      const n = seconds(0.2);
      for (let i = 0; i < n; i++) {
        const k = i / n;
        if (i % 32 === 0) band.set((1200 + 2400 * k) * tune, 2.5);
        out[i] += band.run(rng() * 2 - 1) * Math.exp(-k * 5) * Math.min(1, k * 40) * 0.8 * scale;
      }
      break;
    }
    case 'dust':
      thump(out, 0, 60 * tune, 0.08, 0.35 * scale);
      noise(out, 0, 0.1, rng, new Biquad('lowpass', 500), decay(6), 0.3 * scale);
      break;
  }
  return out;
}

function paw(surface: Surface, variant: number): Float32Array {
  const rng = random(301 + variant * 11);
  const out = new Float32Array(seconds(0.12));
  thump(out, 0, 120 + variant * 15, 0.03, 0.4);
  const soft = surface === 'hard' || surface === 'wood' ? new Biquad('bandpass', 2800, 2) : new Biquad('bandpass', 1500, 0.8);
  noise(out, 0, surface === 'snow' || surface === 'sand' || surface === 'grass' ? 0.08 : 0.02, rng, soft, decay(7), 0.35);
  return out;
}

function stomp(variant: number): Float32Array {
  const rng = random(401 + variant * 13);
  const out = new Float32Array(seconds(0.9));
  thump(out, 0, 52 + variant * 4, 0.5, 1, 0.45);
  noise(out, 0, 0.35, rng, new Biquad('lowpass', 350), decay(5), 0.6);
  // Loose debris settling after the impact.
  crackle(out, seconds(0.03), 0.4, rng, 0.01, new Biquad('bandpass', 2200, 1.2), decay(4), 0.25);
  return out;
}

function swish(seed: number, length: number, low: number, high: number): Float32Array {
  const rng = random(seed);
  const n = seconds(length);
  const out = new Float32Array(n);
  const band = new Biquad('bandpass', low, 1.4);
  for (let i = 0; i < n; i++) {
    const k = i / n;
    if (i % 32 === 0) band.set(low + (high - low) * Math.sin(k * Math.PI), 1.4);
    out[i] = band.run(rng() * 2 - 1) * Math.sin(k * Math.PI) ** 2;
  }
  return out;
}

function rustle(): Float32Array {
  const rng = random(503);
  const n = seconds(0.5);
  const out = new Float32Array(n);
  const band = new Biquad('bandpass', 2200, 0.6);
  let wobble = 0;
  for (let i = 0; i < n; i++) {
    const k = i / n;
    // Cloth moves in little uneven bursts.
    if (i % 400 === 0) wobble = 0.3 + rng() * 0.7;
    out[i] = band.run(rng() * 2 - 1) * hump(k) * wobble;
  }
  return out;
}

function clap(variant: number): Float32Array {
  const rng = random(601 + variant * 7);
  const out = new Float32Array(seconds(0.15));
  // A clap is a few quick slaps of air, close together.
  for (let b = 0; b < 3; b++) noise(out, seconds(b * 0.008), 0.05, rng, new Biquad('bandpass', 1100 + variant * 150, 1.1), decay(14), 1 - b * 0.25);
  return out;
}

function grab(): Float32Array {
  const rng = random(701);
  const out = new Float32Array(seconds(0.3));
  noise(out, 0, 0.12, rng, new Biquad('bandpass', 1800, 0.8), hump, 0.35);
  noise(out, seconds(0.07), 0.03, rng, new Biquad('bandpass', 3000, 1.6), decay(10), 0.6);
  thump(out, seconds(0.07), 180, 0.04, 0.3);
  return out;
}

function place(): Float32Array {
  const rng = random(801);
  const out = new Float32Array(seconds(0.35));
  thump(out, 0, 150, 0.08, 0.8);
  tone(out, 0, 320, 0.01, 0.2, [1, 0, 0.4], 0.001, 0.08, 0.04);
  noise(out, 0, 0.03, rng, new Biquad('bandpass', 2500, 1.4), decay(10), 0.5);
  return out;
}

function paper(): Float32Array {
  const rng = random(1401);
  const out = new Float32Array(seconds(0.45));
  // Crisp crackles over a soft swish of air.
  crackle(out, 0, 0.4, rng, 0.06, new Biquad('highpass', 2500), hump, 0.6);
  noise(out, 0, 0.35, rng, new Biquad('bandpass', 3500, 0.7), hump, 0.25);
  return out;
}

/** A door: the latch clicks, the hinge creaks a little, and (closing) it bumps shut. */
function door(closing: boolean): Float32Array {
  const rng = random(closing ? 1503 : 1501);
  const out = new Float32Array(seconds(0.9));
  noise(out, 0, 0.03, rng, new Biquad('bandpass', 3200, 2), decay(12), 0.6);
  tone(out, seconds(0.02), 1900, 0.01, 0.15, [1, 0.3], 0.001, 0.04, 0.02);
  // Creak: a slow, rough squeak that bends in pitch.
  const n = seconds(0.4);
  const at0 = seconds(closing ? 0.05 : 0.1);
  let phase = 0;
  for (let i = 0; i < n && at0 + i < out.length; i++) {
    const t = i / RATE;
    phase += (TAU * (420 + 160 * Math.sin(t * 9) + (rng() - 0.5) * 120)) / RATE;
    out[at0 + i] += Math.sin(phase) * Math.sin((Math.PI * i) / n) * 0.12;
  }
  if (closing) {
    thump(out, seconds(0.45), 95, 0.25, 0.9, 0.3);
    noise(out, seconds(0.45), 0.04, rng, new Biquad('bandpass', 2600, 1.5), decay(10), 0.5);
  }
  return out;
}

function sit(): Float32Array {
  const rng = random(901);
  const out = new Float32Array(seconds(0.45));
  thump(out, 0, 85, 0.15, 0.8, 0.3);
  noise(out, 0, 0.25, rng, new Biquad('lowpass', 600), decay(5), 0.6);
  return out;
}

function land(surface: Surface): Float32Array {
  const out = step(surface, 1, 1.4);
  thump(out, 0, 65, 0.18, 0.6, 0.4);
  return out;
}

/** A reversed-cymbal style rise that ends sharply on the cut. */
function riser(): Float32Array {
  const rng = random(1001);
  const n = seconds(0.9);
  const out = new Float32Array(n);
  const band = new Biquad('bandpass', 400, 0.9);
  for (let i = 0; i < n; i++) {
    const k = i / n;
    if (i % 32 === 0) band.set(400 + 5200 * k * k, 0.9);
    out[i] = band.run(rng() * 2 - 1) * k ** 2.5 * Math.min(1, (1 - k) * 80);
  }
  return out;
}

function boom(): Float32Array {
  const rng = random(1101);
  const out = new Float32Array(seconds(1.6));
  thump(out, 0, 62, 1.2, 1, 0.35);
  noise(out, 0, 0.6, rng, new Biquad('lowpass', 260), decay(5), 0.4);
  return out;
}

function shimmer(): Float32Array {
  const out = new Float32Array(seconds(2.8));
  // A soft rising arpeggio with a pad underneath, for the title.
  [72, 76, 79, 83, 86, 91].forEach((n, i) => bellTone(out, seconds(i * 0.11), midi(n), 1.6, 0.35));
  tone(out, 0, midi(60), 1.8, 0.25, PAD, 0.5, 0.8);
  tone(out, 0, midi(67), 1.8, 0.18, PAD, 0.6, 0.8);
  return out;
}

function finale(): Float32Array {
  const out = new Float32Array(seconds(4));
  // A warm resolving chord: the story is over.
  for (const [n, g] of [
    [48, 0.3],
    [55, 0.22],
    [60, 0.22],
    [64, 0.2],
    [67, 0.18],
    [72, 0.12],
  ] as const)
    tone(out, 0, midi(n), 2.4, g, STRINGS, 0.35, 1.4);
  bellTone(out, seconds(0.1), midi(84), 2.2, 0.25);
  return out;
}

function stinger(kind: string): Float32Array {
  const rng = random(1201 + kind.length);
  const out = new Float32Array(seconds(2.2));
  switch (kind) {
    case 'surprise':
      // A quick rising run of plucked notes, topped with a bell.
      [67, 71, 74, 79].forEach((n, i) => pluck(out, seconds(i * 0.035), midi(n), 0.5, 0.45, rng, 0.8));
      bellTone(out, seconds(0.15), midi(86), 1.2, 0.4);
      break;
    case 'happy':
      bellTone(out, 0, midi(79), 1.2, 0.5);
      bellTone(out, seconds(0.14), midi(84), 1.6, 0.55);
      pluck(out, 0, midi(60), 0.8, 0.3, rng, 0.6);
      break;
    case 'sad':
      // A low falling minor phrase on strings.
      tone(out, 0, midi(62), 0.6, 0.35, STRINGS, 0.15, 0.4);
      tone(out, seconds(0.55), midi(58), 0.9, 0.35, STRINGS, 0.15, 0.6);
      tone(out, 0, midi(46), 1.4, 0.25, PAD, 0.3, 0.6);
      break;
    case 'angry':
      // A low brass stab with a timpani hit.
      for (const n of [41, 48, 53]) tone(out, 0, midi(n), 0.35, 0.3, HORN, 0.02, 0.35);
      thump(out, 0, 70, 0.6, 0.7, 0.2);
      break;
    case 'think':
      pluck(out, 0, midi(76), 0.4, 0.4, rng, 0.7);
      pluck(out, seconds(0.22), midi(79), 0.5, 0.4, rng, 0.7);
      break;
  }
  return out;
}

const cache = new Map<string, Float32Array>();

/** The samples for a sound design cue (see {@link soundDesignCues}), made once. */
export function designSamples(id: string): Float32Array | undefined {
  const cached = cache.get(id);
  if (cached) return cached;
  const [kind, a, b] = id.split(':');
  let samples: Float32Array | undefined;
  if (kind === 'step') samples = normalize(step(a as Surface, Number(b) || 0), 0.8);
  else if (kind === 'paw') samples = normalize(paw(a as Surface, Number(b) || 0), 0.6);
  else if (kind === 'stomp') samples = normalize(stomp(Number(a) || 0), 0.9);
  else if (kind === 'land') samples = normalize(land(a as Surface), 0.85);
  else if (kind === 'clap') samples = normalize(clap(Number(a) || 0), 0.8);
  else if (kind === 'sting') samples = normalize(stinger(a), 0.7);
  else if (kind === 'door') samples = normalize(door(a === 'close'), 0.7);
  else
    samples = (
      {
        swish: () => normalize(swish(1301, 0.35, 500, 2600), 0.6),
        rustle: () => normalize(rustle(), 0.5),
        grab: () => normalize(grab(), 0.7),
        paper: () => normalize(paper(), 0.6),
        place: () => normalize(place(), 0.75),
        sit: () => normalize(sit(), 0.75),
        riser: () => normalize(riser(), 0.7),
        boom: () => normalize(boom(), 0.85),
        shimmer: () => normalize(shimmer(), 0.6),
        finale: () => normalize(finale(), 0.65),
      } as Record<string, () => Float32Array>
    )[kind]?.();
  if (samples) cache.set(id, samples);
  return samples;
}
