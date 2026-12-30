import type { PreparedVoice } from '../audio/voice';
import { RATE, soundEffectSamples } from '../audio/synth';
import { MANNEQUIN_LOOK, characterLook, getLook, guessLook, isAnimal, modelAssetOf } from '../engine/characters';
import { findColor } from '../engine/colors';
import { evaluateTransform } from '../engine/evaluate';
import { getMotion } from '../engine/motions';
import { BODY_RADIUS, SEAT_SPACE, TURN_TIME, WALK_SPEED, strideScale, besideTarget, clearSpot, jumpTo, nearestYaw, turnTo, walkTo, yawTowards, type Obstacle } from '../engine/movement';
import { createCamera, createCharacter, createPrimitive, lookAtRotation } from '../engine/project';
import { findProp, getProp } from '../engine/props';
import { getGraphicPreset, graphicFromPreset } from '../engine/graphicPresets';
import { openingSetting } from '../engine/setting';
import { snapToFrame } from '../engine/time';
import type {
  CameraEntity,
  Caption,
  CharacterEntity,
  CharacterSource,
  Entity,
  Expression,
  Fade,
  Graphic,
  GraphicTransition,
  HeldSpan,
  Keyframe,
  LineGap,
  PrimitiveEntity,
  Project,
  ScriptSettings,
  Setting,
  SettingChange,
  Shot,
  SoundClip,
  TimeSpan,
  Vec3,
  VoiceClip,
  VoiceTone,
} from '../engine/types';
import { findSpot, getWorld, worldBlocks, type WorldSpot } from '../engine/worlds';
import { findLibraryModel, libraryModel, modelLookId } from '../library';
import { coldWeatherOutfit, inferProps, isCold } from './context';
import { guessDirection, performed, voiceStyle } from './directions';
import { graphicFromLine, graphicLength, lightness, readGraphicLine, type GraphicLine } from './graphicLines';
import {
  NARRATOR,
  isActing,
  isNarrator,
  resolveTarget,
  sceneSetting,
  scriptAnimalsTalk,
  scriptCast,
  scriptLooks,
  settingPatch,
  speakersOf,
  type ActingLine,
  type CameraWish,
  type CardLine,
  type Interaction,
  type Move,
  type PropAction,
  type PropItem,
  type ActionLine,
  type ScriptLine,
  type ScriptProblem,
  type SpeechLine,
  type Target,
} from './parse';

export const GAP_SECONDS: Record<LineGap, number> = { short: 0.2, normal: 0.45, long: 0.8 };
const LEAD_IN = 0.5;
const TAIL = 1;
/** Silence before the cut to the next scene. */
const SCENE_GAP = 0.5;
/** Lines shorter than this stay on the current shot rather than cutting for a moment. */
const MIN_CLOSE_UP = 1;
const MIN_SHOT = 0.8;
/** Every few lines the camera pulls back to the wide shot so viewers keep their bearings. */
const WIDE_EVERY = 4;
const SPACING = 1.5;
/** How far beyond their place characters wait before they enter, and how far they go when they leave. */
const OFFSTAGE = 5;
/** Walks that would take longer than this, in seconds, are run instead, to keep the story moving. */
const LONGEST_WALK = 5;
/** Talking to someone further away than this makes the speaker walk over first. */
const FAR_TALK = 4.5;
/** How close a character comes when it walks up to someone. */
const TALKING_DISTANCE = 1.1;

/** Extra room a big body needs around it, in metres (dinosaurs). */
function bulkOf(c: CharacterEntity): number {
  return (characterLook(c).bulk ?? 0) * c.transform.scale[0];
}

/** Where the face sits along the body: a long-necked or long-snouted animal's head is ahead of its feet. */
function headAhead(c: CharacterEntity, yaw: number, scale: number): [number, number] {
  const ahead = (characterLook(c).faceForward ?? 0) * scale;
  return [Math.sin(yaw * DEG) * ahead, Math.cos(yaw * DEG) * ahead];
}
const STEP_LENGTH = 1.5;
/** How far someone sitting turns towards whoever speaks, at most. */
const SEATED_TURN = 50;
/** An "until the end" time for characters who never come back. */
const FOREVER = 1e6;

const VOICE_POOL = ['af_heart', 'am_michael', 'bf_emma', 'bm_george', 'af_bella', 'am_adam', 'bf_isabella', 'bm_lewis'];
export const NARRATOR_VOICE = 'bm_fable';
const CAST_COLORS = ['#d9b48f', '#8fb3d9', '#c99ad6', '#9fd68f', '#e0a07a', '#d6d38f'];

const DEG = Math.PI / 180;
const round = (n: number) => Math.round(n * 100) / 100;
const id = () => crypto.randomUUID();
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function findCharacter(entities: Entity[], name: string): CharacterEntity | undefined {
  const key = name.toLowerCase();
  return entities.find((e): e is CharacterEntity => e.kind === 'character' && e.name.toLowerCase() === key);
}

/**
 * The voice for each speaker (keyed by lower-case name): the one chosen in the cast list, else the
 * character's existing voice, else the look's voice, else the next from a varied pool.
 */
export function castVoices(
  speakers: string[],
  chosen: Record<string, string>,
  entities: Entity[],
  looks: Record<string, string> = {},
): Record<string, string> {
  const voices: Record<string, string> = { [NARRATOR]: chosen[NARRATOR] ?? NARRATOR_VOICE };
  speakers.forEach((name, i) => {
    const key = name.toLowerCase();
    const look = looks[key] ? getLook(looks[key]) : null;
    voices[key] = chosen[key] ?? findCharacter(entities, name)?.ttsVoice ?? look?.voice ?? VOICE_POOL[i % VOICE_POOL.length];
  });
  return voices;
}

/**
 * The look each speaker who is not yet in the scene will get: the one picked in the cast list, else
 * the one the script's "Cast:" line asks for, else one suggested by the name ("Duck", "Grandpa"),
 * else a different person for each.
 */
export function castLooks(
  speakers: string[],
  chosen: Record<string, string>,
  entities: Entity[],
  scripted: Record<string, string> = {},
): Record<string, string> {
  const looks: Record<string, string> = {};
  for (const name of speakers) {
    const key = name.toLowerCase();
    if (findCharacter(entities, name)) continue;
    // A speaker named like one of the user's imported models ("Shiba") is that model.
    const mine = findLibraryModel(name);
    looks[key] = chosen[key] ?? scripted[key] ?? (mine && modelLookId(mine.assetId)) ?? guessLook(name, [...Object.values(looks), ...Object.values(scripted)]);
  }
  return looks;
}

/** What a new character is made from: a built-in look, or one of the user's imported models. */
function sourceFor(look: string): CharacterSource {
  const assetId = modelAssetOf(look);
  if (!assetId) return { type: 'look', look };
  const model = libraryModel(assetId);
  if (!model) return { type: 'look', look: getLook(look).id };
  return { type: 'vrm', assetId, fileName: model.fileName, ...(model.like && { like: model.like }), ...(model.rig && { rig: model.rig }) };
}

/** Whether animals speak like people: the script's "Animals:" line, else the setting; they do not by default. */
export function animalsTalk(settings: Pick<ScriptSettings, 'text' | 'animalsTalk'>): boolean {
  return scriptAnimalsTalk(settings.text) ?? settings.animalsTalk ?? false;
}

/**
 * Animals that cannot talk make their own call instead of speaking: each of their spoken lines becomes
 * an action with the animal's sound (a bark, a moo), keeping its feeling, gesture, moves and camera.
 */
export function silenceAnimals(lines: ScriptLine[], looks: Record<string, string>, entities: Entity[], talk: boolean): ScriptLine[] {
  if (talk) return lines;
  return lines.map((line) => {
    if (line.kind !== 'speech') return line;
    const existing = findCharacter(entities, line.speaker);
    const id = looks[line.speaker.toLowerCase()];
    const look = existing ? characterLook(existing) : id ? getLook(id) : undefined;
    if (!look || !isAnimal(look)) return line;
    const { text: _said, ...rest } = line;
    void _said;
    const call: ActionLine = { ...rest, kind: 'action', motion: line.motion ?? 'talk' };
    if (look.sound) call.sound = line.sound ?? look.sound;
    return call;
  });
}

/** Adds a line's gesture; short one-off gestures are followed by talking gestures for the rest of the line. */
/**
 * How long a gesture done while speaking lasts before the hands go back to talking: a wave is a couple
 * of waves, a point is held for a beat. Keeping it up for the whole line looks wooden.
 */
const GESTURE_BEAT: Record<string, number> = { wave: 2, clap: 1.8, celebrate: 2.2, point: 1.8, think: 2.6, sad: 2.6, angry: 2.2, shrug: 1.6, dance: 4 };
/** Postures that last as long as they are asked to: sitting, holding, reading, talking. */
const POSTURES = new Set(['stand', 'idle', 'talk', 'sit', 'drive', 'hold', 'hold-both', 'read', 'walk', 'run', 'look-around']);

function perform(c: CharacterEntity, motionId: string, start: number, length: number, fps: number) {
  const def = getMotion(motionId) ?? getMotion('talk')!;
  const beat = GESTURE_BEAT[def.id];
  if (!POSTURES.has(def.id) && beat !== undefined && length > beat + 0.8) {
    c.motions.push({ id: id(), motion: def.id, start, duration: beat, speed: 1 });
    c.motions.push({ id: id(), motion: 'talk', start: snapToFrame(start + beat, fps), duration: length - beat, speed: 1 });
    return;
  }
  if (def.loop || def.hold || def.duration >= length - 1) {
    c.motions.push({ id: id(), motion: def.id, start, duration: Math.max(length, def.duration), speed: 1 });
    return;
  }
  c.motions.push({ id: id(), motion: def.id, start, duration: def.duration, speed: 1 });
  c.motions.push({ id: id(), motion: 'talk', start: snapToFrame(start + def.duration, fps), duration: length - def.duration, speed: 1 });
}

/** How long a gesture done without speaking takes. */
function actionLength(motionId: string): number {
  const def = getMotion(motionId);
  if (!def) return 1.5;
  return def.loop ? 2 : Math.max(def.duration, def.hold ? 1.2 : 0.8);
}

/** Where someone stands for a close-up: their face, their heading, and who they talk to. */
interface Framing {
  time: number;
  /** Start of the scene the line is in: the camera never moves there earlier. */
  from: number;
  position: Vec3;
  yaw: number;
  listener?: Vec3;
  /** Sitting: the face is lower. */
  seated?: boolean;
}

/** Eye and aim of a close-up: in front of the speaker, a little to the audience's side of whoever they face. */
function closeUpView(c: CharacterEntity, f: Pick<Framing, 'position' | 'yaw' | 'listener' | 'seated'>): { eye: Vec3; rotation: Vec3 } {
  const scale = c.transform.scale[1];
  const look = characterLook(c);
  // Sitting lowers the hips about 0.42 m on an adult; smaller bodies drop less.
  const drop = f.seated ? 0.42 * (look.faceHeight / 1.58) : 0;
  const face = (look.faceHeight - 0.05 - drop) * scale;
  const [ax, az] = headAhead(c, f.yaw, scale);
  const head: Vec3 = [f.position[0] + ax, f.position[1] + face, f.position[2] + az];
  // Smaller characters get a closer camera so they fill the frame the same way.
  let dist = 1.7 * Math.min(1, (face + 0.3) / 1.83);
  if (f.listener) dist = Math.min(dist, Math.max(0.9, distance(f.position, f.listener) * 0.95));
  // Swing 35° off the line of sight, towards the audience (+Z), so the listener does not block the view.
  const candidates = [-35, 35].map((swing) => {
    const a = (f.yaw + swing) * DEG;
    // At eye level, as close-ups are filmed: from above, a lowered head shows only hair.
    return [head[0] + Math.sin(a) * dist, head[1] - 0.01, head[2] + Math.cos(a) * dist] as Vec3;
  });
  const eye = (candidates[0][2] >= candidates[1][2] ? candidates[0] : candidates[1]).map(round) as Vec3;
  return { eye, rotation: lookAtRotation(eye, [head[0], head[1] - 0.05, head[2]]) };
}

/** A close-up camera that jumps (between shots) to wherever its character is each time they speak. */
function closeUpCamera(c: CharacterEntity, framings: Framing[], fps: number): CameraEntity {
  const views = framings.map((f) => ({ time: Math.max(f.from, f.time - 0.25), ...closeUpView(c, f) }));
  const first = views[0] ?? closeUpView(c, { position: c.transform.position, yaw: c.transform.rotation[1] });
  const camera = createCamera(`Close-up: ${c.name}`, first.eye, first.rotation);
  if (views.length > 1) {
    const key = (time: number, value: Vec3): Keyframe => ({ time: snapToFrame(time, fps), value, interp: 'step' });
    camera.tracks = {
      position: views.map((v) => key(v.time, v.eye)),
      rotation: views.map((v) => key(v.time, v.rotation)),
    };
  }
  return { ...camera, fov: 35, generated: true };
}

function wideView(points: Vec3[]): { eye: Vec3; rotation: Vec3; aim: Vec3 } {
  const spots = points.length ? points : [[0, 0, 0] as Vec3];
  const xs = spots.map((p) => p[0]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cz = spots.reduce((s, p) => s + p[2], 0) / spots.length;
  const spread = Math.max(0, ...spots.map((p) => Math.hypot(p[0] - cx, p[2] - cz)));
  // Far enough back that everyone fits across a 16:9 frame (45° tall is about 73° wide).
  const eye: Vec3 = [round(cx), round(1.6 + spread * 0.12), round(cz + Math.max(3.8, spread * 1.35 + 1.4))];
  const aim: Vec3 = [cx, 1, cz];
  return { eye, rotation: lookAtRotation(eye, aim), aim };
}

/** How long the establishing shot takes to settle as each scene opens, in seconds. */
const ESTABLISH = 4;

/**
 * The wide shot: one view per scene, jumping at each cut, framing everyone who is there. Each scene
 * opens a little further back and higher, and the camera glides in to its place: an establishing move.
 */
function wideCamera(parts: { start: number; points: Vec3[] }[], fps: number): CameraEntity {
  const keys: { time: number; eye: Vec3; rotation: Vec3; interp: Keyframe['interp'] }[] = [];
  parts.forEach((p, i) => {
    const { eye, rotation, aim } = wideView(p.points);
    const start = snapToFrame(p.start, fps);
    const next = parts[i + 1]?.start ?? Infinity;
    const settle = snapToFrame(start + ESTABLISH, fps);
    if (settle < next - 0.5) {
      const back: Vec3 = [round(eye[0] + (eye[0] - aim[0]) * 0.22), round(eye[1] + 0.45), round(eye[2] + (eye[2] - aim[2]) * 0.22)];
      keys.push({ time: start, eye: back, rotation: lookAtRotation(back, aim), interp: 'ease' });
      keys.push({ time: settle, eye, rotation, interp: 'step' });
    } else keys.push({ time: start, eye, rotation, interp: 'step' });
  });
  const camera = createCamera('Wide shot', keys[0].eye, keys[0].rotation);
  if (keys.length > 1) {
    camera.tracks = {
      position: keys.map((k) => ({ time: k.time, value: k.eye, interp: k.interp })),
      rotation: keys.map((k) => ({ time: k.time, value: k.rotation, interp: k.interp })),
    };
  }
  return { ...camera, fov: 45, generated: true };
}

interface Segment {
  start: number;
  end: number;
  speaker: string | null;
  camera?: CameraWish;
  /** The first moment of a new scene: always the wide shot. */
  cut?: boolean;
  /** Whoever walks during the segment, for a follow shot. */
  mover?: string;
  /** Whoever the speaker talks to, for two-shots and over-the-shoulder shots. */
  listener?: string;
  /** Start of the scene the segment is in. */
  from?: number;
  /** The speaker's feeling and tone of voice, so strong moments get closer shots. */
  feeling?: Expression;
  tone?: VoiceTone;
}

/** Feelings strong enough for a close-up of their own. */
const STRONG_FEELINGS = new Set<Expression>(['sad', 'surprised', 'angry']);
/** A slow push-in is saved for big moments: at most one this often, in seconds. */
const PUSH_IN_EVERY = 20;
/** People further apart than this are not framed together (two-shot, over the shoulder). */
const TOGETHER_FRAME = 3.6;

/**
 * Picks a shot for every moment the script left to the camera, the way a film is covered: a
 * two-shot as two people start talking, shot / reverse-shot over the shoulder while they go back
 * and forth (with a close-up every third line), a close-up or a slow push-in on strong feelings,
 * whispers and shouts, and a follow shot for a long walk. Shots the script asks for are kept.
 */
function chooseCoverage(segments: Segment[], apart: (a: string, b: string, t: number) => number) {
  let previous: Segment | undefined;
  let exchange = 0;
  let lastPush = -Infinity;
  for (const s of segments) {
    if (s.cut) {
      previous = undefined;
      exchange = 0;
      continue;
    }
    const length = s.end - s.start;
    if (s.camera) {
      if (s.speaker) previous = s;
      if (s.camera === 'zoom-in' || s.camera === 'zoom-out') lastPush = s.start;
      continue;
    }
    if (!s.speaker) {
      if (s.mover && length >= 2.5) s.camera = 'follow';
      continue;
    }
    const strong = (s.feeling !== undefined && STRONG_FEELINGS.has(s.feeling)) || s.tone === 'whisper' || s.tone === 'shout';
    const near = s.listener !== undefined && apart(s.speaker, s.listener, s.start) <= TOGETHER_FRAME;
    const backAndForth = !!previous && previous.speaker === s.listener && previous.listener === s.speaker;
    if (strong && length >= 1.2) {
      // A big moment: push in slowly if there is time and it has not just been done.
      if (length >= 3 && s.start - lastPush > PUSH_IN_EVERY && s.feeling !== 'angry') {
        s.camera = 'zoom-in';
        lastPush = s.start;
      } else s.camera = 'close';
    } else if (backAndForth && near) {
      exchange++;
      s.camera = exchange % 3 === 0 ? 'close' : 'shoulder';
    } else if (near && previous?.speaker !== s.speaker && length >= 1.5) {
      // A new pair starts talking: show them together first.
      exchange = 0;
      s.camera = 'two';
    }
    previous = s;
  }
}

/**
 * Wide shot to open each scene, then cut to whoever speaks, pulling back now and then and for narration
 * and walking. Segments with a special camera (two-shot, zoom, ...) always get it.
 */
function planShots(segments: Segment[], wideId: string, closeUps: Map<string, string>, special: Map<Segment, string>, fps: number): Shot[] {
  const cuts: { start: number; cameraId: string }[] = [{ start: 0, cameraId: wideId }];
  let index = 0;
  for (const segment of segments) {
    if (segment.cut) index = 0;
    const closeUp = segment.speaker ? closeUps.get(segment.speaker) : undefined;
    const own = special.get(segment);
    let cameraId: string;
    if (segment.cut || segment.camera === 'wide') cameraId = wideId;
    else if (own) cameraId = own;
    else if (!closeUp) cameraId = wideId;
    else if (segment.camera) cameraId = closeUp;
    else cameraId = index > 0 && index % WIDE_EVERY !== 0 && segment.end - segment.start >= MIN_CLOSE_UP ? closeUp : wideId;
    index++;

    const last = cuts[cuts.length - 1];
    if (last.cameraId === cameraId) continue;
    const start = snapToFrame(segment.cut ? segment.start : Math.max(0, segment.start - 0.15), fps);
    if (start - last.start < MIN_SHOT) {
      // Asked-for shots and scene openings win over a moment-long shot before them.
      if ((segment.cut || segment.camera) && cuts.length > 1) {
        last.cameraId = cameraId;
        if (cuts[cuts.length - 2].cameraId === cameraId) cuts.pop();
      }
      continue;
    }
    cuts.push({ start, cameraId });
  }
  return cuts.map((c) => ({ id: id(), ...c }));
}

const SPECIAL_NAMES: Record<string, string> = {
  two: 'Two-shot',
  shoulder: 'Over the shoulder',
  follow: 'Follow shot',
  zoom: 'Zoom shot',
  pan: 'Pan shot',
};
const SPECIAL_FOV: Record<string, number> = { two: 40, shoulder: 38, follow: 45, zoom: 35, pan: 45 };

/** Where someone's face is at a time. */
function faceOf(c: CharacterEntity, t: number): Vec3 {
  const p = evaluateTransform(c, t).position;
  const sitting = c.motions.some((m) => m.motion === 'sit' && m.start <= t && m.start + m.duration > t);
  const look = characterLook(c);
  const drop = sitting ? 0.42 * (look.faceHeight / 1.58) : 0;
  const [ax, az] = headAhead(c, evaluateTransform(c, t).rotation[1], c.transform.scale[1]);
  return [p[0] + ax, p[1] + (look.faceHeight - 0.05 - drop) * c.transform.scale[1], p[2] + az];
}

/**
 * Cameras for the shots a script asks for by name: a two-shot of speaker and listener, a shot over the
 * listener's shoulder, one following a walker, a zoom in or out on a face, and a pan from the whole
 * scene to a face. One camera per kind, jumping between the segments that use it.
 */
function specialCameras(
  segments: Segment[],
  cast: Map<string, { c: CharacterEntity }>,
  parts: { start: number; points: Vec3[] }[],
  fps: number,
): { cameras: CameraEntity[]; bySegment: Map<Segment, string> } {
  const keys = new Map<string, { position: Keyframe[]; rotation: Keyframe[] }>();
  const bySegment = new Map<Segment, string>();
  const cameraIds = new Map<string, string>();
  const frame = 1 / fps;

  for (const s of segments) {
    if (!s.camera || s.camera === 'wide' || s.camera === 'close' || s.cut) continue;
    const kind = s.camera === 'zoom-in' || s.camera === 'zoom-out' ? 'zoom' : s.camera;
    const subjectKey = s.camera === 'follow' ? (s.mover ?? s.speaker) : (s.speaker ?? s.mover);
    const subject = subjectKey ? cast.get(subjectKey)?.c : undefined;
    if (!subject) continue;
    const listener = s.listener ? cast.get(s.listener)?.c : undefined;
    const track = keys.get(kind) ?? { position: [], rotation: [] };
    const lastTime = track.position.length ? track.position[track.position.length - 1].time : -1;
    const begin = snapToFrame(Math.max(lastTime + frame, s.from ?? 0, s.start - 0.2), fps);
    const end = Math.max(begin + frame, s.end);
    const views: { time: number; eye: Vec3; aim: Vec3; interp: Keyframe['interp'] }[] = [];

    const mid = (s.start + s.end) / 2;
    if (kind === 'two' || kind === 'shoulder') {
      if (!listener) continue;
      const a = faceOf(subject, mid);
      const b = faceOf(listener, mid);
      if (kind === 'two') {
        const m: Vec3 = [(a[0] + b[0]) / 2, 0, (a[2] + b[2]) / 2];
        const dx = b[0] - a[0];
        const dz = b[2] - a[2];
        const len = Math.hypot(dx, dz) || 1;
        // Perpendicular to the line between them, on the audience's side.
        let px = -dz / len;
        let pz = dx / len;
        if (pz < 0) [px, pz] = [-px, -pz];
        const dist = Math.max(2.2, (len + 1.2) * 0.8);
        const height = (a[1] + b[1]) / 2;
        views.push({ time: begin, eye: [m[0] + px * dist, height + 0.1, m[2] + pz * dist], aim: [m[0], height - 0.25, m[2]], interp: 'step' });
      } else {
        // Behind the listener, a little to one side, looking past their head at the speaker.
        const dx = b[0] - a[0];
        const dz = b[2] - a[2];
        const len = Math.hypot(dx, dz) || 1;
        const ux = dx / len;
        const uz = dz / len;
        // The side of the listener nearer the audience.
        const flip = ux < 0 ? -1 : 1;
        const sx = -uz * 0.38 * flip;
        const sz = ux * 0.38 * flip;
        views.push({
          time: begin,
          eye: [b[0] + ux * 0.85 + sx, b[1] + 0.12, b[2] + uz * 0.85 + sz],
          aim: [a[0], a[1] - 0.05, a[2]],
          interp: 'step',
        });
      }
    } else if (kind === 'follow') {
      const steps = Math.max(1, Math.ceil((end - begin) / 0.4));
      for (let i = 0; i <= steps; i++) {
        const time = snapToFrame(begin + ((end - begin) * i) / steps, fps);
        const p = evaluateTransform(subject, time).position;
        views.push({ time, eye: [p[0] + 0.8, p[1] + 1.7, p[2] + 3.6], aim: [p[0], p[1] + 1, p[2]], interp: i === steps ? 'step' : 'linear' });
      }
    } else if (kind === 'zoom') {
      const face = faceOf(subject, s.start + TURN_TIME);
      const yaw = evaluateTransform(subject, s.start + TURN_TIME).rotation[1];
      // Off to the audience's side of where they face, as a close-up is.
      const swings = [-25, 25].map((w) => (yaw + w) * DEG);
      const swing = Math.cos(swings[0]) >= Math.cos(swings[1]) ? swings[0] : swings[1];
      const at = (d: number): Vec3 => [face[0] + Math.sin(swing) * d, face[1] + 0.05 + (d - 1.4) * 0.08, face[2] + Math.cos(swing) * d];
      const [from, to] = s.camera === 'zoom-in' ? [3.4, 1.4] : [1.4, 3.4];
      const aim: Vec3 = [face[0], face[1] - 0.04, face[2]];
      views.push({ time: begin, eye: at(from), aim, interp: 'ease' });
      views.push({ time: snapToFrame(Math.max(begin + 2 * frame, Math.min(end, begin + 2.5)), fps), eye: at(to), aim, interp: 'step' });
    } else if (kind === 'pan') {
      const part = [...parts].reverse().find((p) => p.start <= s.start + 1e-6) ?? parts[0];
      const { eye } = wideView(part.points);
      const spots = part.points.length ? part.points : [[0, 0, 0] as Vec3];
      const centre: Vec3 = [spots.reduce((n, p) => n + p[0], 0) / spots.length, 1, spots.reduce((n, p) => n + p[2], 0) / spots.length];
      const face = faceOf(subject, s.start + TURN_TIME);
      // Push in a little towards the face while turning to it.
      const closer: Vec3 = [eye[0] + (face[0] - eye[0]) * 0.35, eye[1] + (face[1] - eye[1]) * 0.35, eye[2] + (face[2] - eye[2]) * 0.35];
      views.push({ time: begin, eye, aim: centre, interp: 'ease' });
      views.push({ time: snapToFrame(Math.max(begin + 2 * frame, Math.min(end, begin + 2.2)), fps), eye: closer, aim: face, interp: 'step' });
    }
    if (!views.length) continue;

    for (const v of views) {
      const eye = v.eye.map(round) as Vec3;
      track.position.push({ time: v.time, value: eye, interp: v.interp });
      track.rotation.push({ time: v.time, value: lookAtRotation(eye, v.aim), interp: v.interp });
    }
    keys.set(kind, track);
    if (!cameraIds.has(kind)) cameraIds.set(kind, id());
    bySegment.set(s, cameraIds.get(kind)!);
  }

  const cameras = [...keys].map(([kind, track]): CameraEntity => {
    const camera = createCamera(SPECIAL_NAMES[kind], track.position[0].value, track.rotation[0].value);
    return {
      ...camera,
      id: cameraIds.get(kind)!,
      fov: SPECIAL_FOV[kind],
      generated: true,
      tracks: track.position.length > 1 ? { position: track.position, rotation: track.rotation } : {},
    };
  });
  return { cameras, bySegment };
}


/** Where each speaker starts: their place in the scene, or in a row facing the middle for new ones. */
function homePosition(c: CharacterEntity): Vec3 | undefined {
  const keys = c.tracks.position;
  // Someone who entered last time starts out of the picture: give them a fresh place.
  if (c.offstage?.some((span) => span.start <= 0)) return undefined;
  // A build from an earlier script leaves keys; the first one is where they stood.
  return keys?.length ? keys[0].value : c.transform.position;
}

/** Everything the planner tracks for one cast member as the script plays out. */
interface Actor {
  c: CharacterEntity;
  /** Where they stand in the current scene when nothing moved them. */
  home: Vec3;
  /** Where they stand in the first scene if they were already in the project. */
  kept?: Vec3;
  onStage: boolean;
  framings: Framing[];
  hiddenFrom: number | null;
  offstage: TimeSpan[];
  /** While sitting: which way the seat faces and the sitting clip, which lasts until they get up. */
  seat?: { yaw: number; clipId: string };
}

/** One scene of the script: its setting, its lines and who takes part. */
interface Part {
  setting: Setting;
  lines: ScriptLine[];
  members: string[];
  start: number;
  /** Where people stand during the scene, for the wide shot. */
  points: Vec3[];
}

/** Splits a script into scenes at its "Scene:" lines; a "Weather:" line before anyone acts changes its scene's setting. */
function splitScenes(lines: ScriptLine[], opening: Setting): Part[] {
  const parts: Part[] = [];
  let latest: Setting | undefined;
  let current: Part | undefined;
  let acted = false;
  const open = (setting: Setting) => {
    current = { setting, lines: [], members: [], start: 0, points: [] };
    parts.push(current);
    acted = false;
  };
  for (const line of lines) {
    if (line.kind === 'place') {
      latest = sceneSetting(line, latest);
      if (current && !acted) current.setting = latest;
      else open(latest);
      continue;
    }
    if (!current) open((latest = opening));
    const part = current!;
    if (line.kind === 'setting' && !acted) {
      part.setting = latest = { ...part.setting, ...settingPatch(line) };
      continue;
    }
    if (line.kind === 'setting') latest = { ...latest!, ...settingPatch(line) };
    if (isActing(line)) {
      acted = true;
      const key = line.speaker.toLowerCase();
      if (!isNarrator(line.speaker) && !part.members.includes(key)) part.members.push(key);
    }
    part.lines.push(line);
  }
  return parts;
}

/** Bodies' default pitch, and the pitch a script's cast line asks for, keyed by lower-case name. */
export function castPitches(
  speakers: string[],
  entities: Entity[],
  looks: Record<string, string>,
  scripted: Record<string, number> = {},
): Record<string, number> {
  const pitches: Record<string, number> = {};
  for (const name of speakers) {
    const key = name.toLowerCase();
    const existing = findCharacter(entities, name);
    const look = existing ? characterLook(existing) : looks[key] ? getLook(looks[key]) : undefined;
    pitches[key] = scripted[key] ?? existing?.voicePitch ?? look?.pitch ?? 1;
  }
  return pitches;
}

/** One prop of the script as it is passed around, put down and carried from scene to scene. */
interface PropState {
  item: PropItem;
  e: PrimitiveEntity;
  holder?: string;
  hand: HeldSpan['hand'];
  heldFrom: number;
  /** The holding clip in the holder's motions, which lasts until they let go. */
  holdClip?: string;
  /** Where it rests when nobody holds it. */
  position: Vec3;
  keys: Keyframe[];
  held: HeldSpan[];
  hiddenFrom: number | null;
  offstage: TimeSpan[];
}

/** Motions that are a body's resting state rather than something it does. */
/** Graphics that sit in the middle of the frame, so several shown at once are stacked. */
const CENTRED_GRAPHICS = new Set(['headline', 'kinetic', 'rising', 'counter', 'sticker', 'pow', 'heart', 'star']);
const BASE_MOTIONS = new Set(['idle', 'sit', 'hold', 'hold-both', 'read', 'walk', 'run']);
/** How long a title card, an end card and a fade last. */
const TITLE_TIME = 3.5;
const END_TIME = 3.5;
const FADE_TIME = 0.45;
/** How close people stand to hug, shake hands or high-five. */
const TOGETHER_DISTANCE: Record<Interaction['kind'], number> = { hug: 0.42, handshake: 0.8, 'high-five': 0.75 };
/** A listener's face echoes the speaker's feeling a little. */
const ECHO: Partial<Record<Expression, Expression>> = { happy: 'happy', sad: 'sad', surprised: 'surprised', angry: 'sad' };
const ARTICLE = /^(?:the|a|an|his|her|their|my|some)\s+/;

/**
 * Builds the scene a script describes. Characters named in it are reused (or created and lined up)
 * and their voices, gestures, expressions, moves and turns are replaced; everything else is kept.
 * Each "Scene:" line starts a new part with its own world, light and weather, cut to on the wide shot.
 * Props are placed and passed around, sound effects, captions and fades are added, and the cameras
 * the script asks for are set up.
 */
export function planScene(
  project: Project,
  lines: ScriptLine[],
  voices: Map<SpeechLine, PreparedVoice>,
  settings: ScriptSettings,
  /** Where to report directions that could not be carried out (e.g. walking to someone off stage). */
  problems?: ScriptProblem[],
): Project {
  const { scene } = project;
  const { fps } = scene;
  const note = (lineNo: number, message: string) => {
    if (!problems?.some((p) => p.lineNo === lineNo && p.message === message)) problems?.push({ lineNo, message });
  };
  const nameOf = (k: string) => cast.get(k)?.c.name ?? k;
  const speakers = speakersOf(lines);
  const lookOf = castLooks(speakers, settings.looks ?? {}, scene.entities, scriptLooks(lines));
  lines = silenceAnimals(lines, lookOf, scene.entities, animalsTalk(settings));
  // People hold the things their own words say they have ("Look at my new kite!").
  const isPerson = (name: string) => {
    const existing = findCharacter(scene.entities, name);
    const look = existing ? characterLook(existing) : lookOf[name.toLowerCase()] ? getLook(lookOf[name.toLowerCase()]) : undefined;
    return look?.group === 'People';
  };
  lines = inferProps(lines, isPerson);
  const voiceOf = castVoices(speakers, settings.voices, scene.entities, lookOf);
  const castInfo = scriptCast(lines);
  const pitchOf = castPitches(speakers, scene.entities, lookOf, castInfo.pitches);
  // The starter example (ball, crate, its cameras and Alex) makes way for the script's own scene,
  // except a character the script speaks for and, without automatic cameras, the example's cameras.
  const speaking = new Set(speakers.map((n) => n.toLowerCase()));
  const keepExample = (e: Entity) => (e.kind === 'character' && speaking.has(e.name.toLowerCase())) || (e.kind === 'camera' && !settings.autoCamera);
  let entities = scene.entities
    .filter((e) => (!e.example || keepExample(e)) && !((e.kind === 'camera' || e.kind === 'primitive') && e.generated))
    .map((e) => (e.example && e.kind === 'character' ? ({ ...e, example: undefined } as Entity) : e));
  const scriptSetsScene = lines.some((l) => l.kind === 'place' || l.kind === 'setting');
  const parts = splitScenes(lines, openingSetting(scene));

  const cast = new Map<string, Actor>();
  speakers.forEach((name, i) => {
    const key = name.toLowerCase();
    const existing = findCharacter(entities, name);
    let c: CharacterEntity;
    let kept: Vec3 | undefined;
    if (existing) {
      kept = homePosition(existing);
      c = { ...existing, voices: [], motions: [], expressions: [] };
    } else {
      const look = lookOf[key];
      c = createCharacter(sourceFor(look), name);
      if (look === MANNEQUIN_LOOK) c.color = CAST_COLORS[i % CAST_COLORS.length];
    }
    const outfit = castInfo.outfits[key];
    if (outfit) {
      const { color, ...clothes } = outfit;
      if (color) c = { ...c, color };
      if (Object.keys(clothes).length) c = { ...c, outfit: { ...c.outfit, ...clothes } };
    }
    const { position: _p, rotation: _r, ...otherTracks } = c.tracks;
    c = { ...c, ttsVoice: voiceOf[key], tracks: otherTracks, offstage: undefined };
    if (pitchOf[key] !== 1) c.voicePitch = pitchOf[key];
    else delete c.voicePitch;
    cast.set(key, { c, home: kept ?? [0, 0, 0], kept, onStage: false, framings: [], hiddenFrom: null, offstage: [] });
  });

  // Everyone who is only ever seen in the cold wraps up warm, unless the script dressed them itself.
  [...cast.entries()].forEach(([key, a], i) => {
    const scenes = parts.filter((p) => p.members.includes(key));
    if (!scenes.length || !scenes.every((p) => isCold(p.setting)) || !isPerson(a.c.name)) return;
    const warm = coldWeatherOutfit({ ...a.c.outfit, ...castInfo.outfits[key] }, i);
    if (Object.keys(warm).length) a.c = { ...a.c, outfit: { ...warm, ...a.c.outfit } };
  });

  const at = (a: Actor, t: number) => evaluateTransform(a.c, t).position;
  const yawAt = (a: Actor, t: number) => evaluateTransform(a.c, t).rotation[1];
  const onStage = () => [...cast.entries()].filter(([, a]) => a.onStage);
  const othersOf = (key: string, t: number, except?: string) =>
    onStage()
      .filter(([k]) => k !== key && k !== except)
      .map(([, o]) => at(o, t));
  const addMotion = (a: Actor, motion: string, start: number, duration: number): string => {
    const clipId = id();
    a.c = { ...a.c, motions: [...a.c.motions, { id: clipId, motion, start: snapToFrame(start, fps), duration, speed: 1 }] };
    return clipId;
  };
  const addExpression = (a: Actor, expression: Expression, start: number, duration: number, weight = 1) => {
    a.c = { ...a.c, expressions: [...a.c.expressions, { id: id(), expression, start: Math.max(0, start), duration, weight }] };
  };
  /** Ends a clip that was meant to last until something else happened. */
  const endClip = (a: Actor, clipId: string, t: number, least = 0.5) => {
    a.c = { ...a.c, motions: a.c.motions.map((m) => (m.id === clipId ? { ...m, duration: Math.max(least, t - m.start) } : m)) };
  };

  const hide = (a: { hiddenFrom: number | null }, t: number) => {
    if (a.hiddenFrom === null) a.hiddenFrom = t;
  };
  const show = (a: { hiddenFrom: number | null; offstage: TimeSpan[] }, t: number) => {
    if (a.hiddenFrom === null) return;
    if (t > a.hiddenFrom + 1e-6) a.offstage.push({ start: a.hiddenFrom, end: t });
    a.hiddenFrom = null;
  };

  /** Sitting lasts until the character gets up to move, or the scene ends. */
  const sitDown = (a: Actor, t: number, yaw: number) => {
    a.seat = { yaw, clipId: addMotion(a, 'sit', t, FOREVER) };
  };
  const standUp = (a: Actor, t: number) => {
    const seat = a.seat;
    if (!seat) return;
    a.seat = undefined;
    endClip(a, seat.clipId, t, getMotion('sit')!.duration);
  };
  /** Someone sitting only twists so far towards what they look at. */
  const seated = (a: Actor, yaw: number) => (a.seat ? clamp(nearestYaw(a.seat.yaw, yaw), a.seat.yaw - SEATED_TURN, a.seat.yaw + SEATED_TURN) : yaw);

  let part = parts[0];
  let world = getWorld(part.setting.world);

  /** Who a line is said to: someone it names, else the last or next other speaker, else whoever is nearest. */
  const listenerOf = (line: ActingLine, speaker: string, t: number): string | undefined => {
    const others = onStage().filter(([k]) => k !== speaker);
    if (!others.length) return undefined;
    if (line.kind === 'speech') {
      const said = line.text.toLowerCase();
      const named = others.find(([k]) => {
        const name = cast.get(k)!.c.name.toLowerCase();
        return new RegExp(`(^|[^a-z])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`).test(said);
      });
      if (named) return named[0];
    }
    const index = part.lines.indexOf(line);
    const otherSpeaker = (from: number, step: number) => {
      for (let i = from; i >= 0 && i < part.lines.length; i += step) {
        const l = part.lines[i];
        if (l.kind === 'speech' && !isNarrator(l.speaker)) {
          const k = l.speaker.toLowerCase();
          if (k !== speaker && others.some(([o]) => o === k)) return k;
        }
      }
      return undefined;
    };
    const me = at(cast.get(speaker)!, t);
    const chosen =
      otherSpeaker(index - 1, -1) ??
      otherSpeaker(index + 1, 1) ??
      others.sort(([, a], [, b]) => distance(at(a, t), me) - distance(at(b, t), me))[0][0];
    // Someone sitting, who would have to twist right round, talks to whoever is easiest to see instead.
    const seat = cast.get(speaker)!.seat;
    if (!seat) return chosen;
    const twist = (k: string) => Math.abs(nearestYaw(seat.yaw, yawTowards(me, at(cast.get(k)!, t))) - seat.yaw);
    if (twist(chosen) <= SEATED_TURN) return chosen;
    return others.map(([k]) => k).sort((x, y) => twist(x) - twist(y))[0];
  };

  // ─── Props ─────────────────────────────────────────────────────────────────────────────
  const props: PropState[] = [];
  const handFor = (item: PropItem): HeldSpan['hand'] => (getProp(item.prop)?.twoHands ? 'both' : 'right');

  /** The prop a direction means: one already in the script with that name, else one of that kind. */
  const findPropState = (name: string): PropState | undefined => {
    const def = findProp(name);
    if (!def) return undefined;
    const colour = findColor(name);
    const words = name.toLowerCase().replace(ARTICLE, '');
    return (
      props.find((p) => p.item.name === words) ??
      props.find((p) => p.item.prop === def.id && (!colour || p.item.color === colour)) ??
      props.find((p) => p.item.prop === def.id)
    );
  };

  const grab = (state: PropState, key: string, t: number, hand = handFor(state.item)) => {
    const a = cast.get(key)!;
    state.holder = key;
    state.hand = hand;
    state.heldFrom = snapToFrame(t, fps);
    state.holdClip = addMotion(a, hand === 'both' ? 'hold-both' : 'hold', t, FOREVER);
  };
  const restAt = (state: PropState, t: number, position: Vec3) => {
    state.position = position;
    state.keys.push({ time: snapToFrame(t, fps), value: position, interp: 'step' });
  };
  /** Lets go of a prop at `t`; the arm is free from `armFree` (when a give or throw starts). */
  const release = (state: PropState, t: number, rest?: Vec3, armFree = t) => {
    const key = state.holder;
    if (!key) return;
    const a = cast.get(key)!;
    const end = snapToFrame(t, fps);
    if (end > state.heldFrom + 1e-6) state.held.push({ start: state.heldFrom, end, characterId: a.c.id, hand: state.hand });
    if (state.holdClip) endClip(a, state.holdClip, armFree, 0.3);
    state.holder = undefined;
    state.holdClip = undefined;
    if (rest) restAt(state, t, rest);
  };

  /** Where a prop put at a spot rests: on its surface, else on the ground just in front of it. */
  const spotPlace = (spot: WorldSpot): Vec3 => {
    if (spot.surface) return spot.surface;
    const a = spot.facing * DEG;
    return [round(spot.position[0] + Math.sin(a) * 0.55), 0, round(spot.position[2] + Math.cos(a) * 0.55)];
  };

  /** Brings a prop into the scene at `t`, where its "Props:" line (or first use) puts it. */
  const declareProp = (item: PropItem, t: number, near?: string): PropState => {
    let state = props.find((p) => p.item.name === item.name);
    if (!state) {
      const def = getProp(item.prop)!;
      const e: PrimitiveEntity = {
        ...createPrimitive('box', item.name.replace(/\b\w/g, (c) => c.toUpperCase())),
        prop: item.prop,
        color: item.color ?? def.color,
        generated: true,
      };
      state = { item, e, hand: handFor(item), heldFrom: 0, position: [0, 0, 0], keys: [], held: [], hiddenFrom: t > 0 ? 0 : null, offstage: [] };
      props.push(state);
    }
    show(state, t);
    if (state.holder) release(state, t);
    const target = item.where ? resolveTarget(item.where, speakers, world) : undefined;
    if (target?.kind === 'character' && cast.has(target.key)) {
      grab(state, target.key, t);
      return state;
    }
    let place: Vec3;
    if (target?.kind === 'spot') place = spotPlace(target.spot);
    else if (target?.kind === 'point') place = target.position;
    else if (near && cast.get(near)) {
      // Not said where: just in front of whoever first uses it.
      const a = cast.get(near)!;
      const here = at(a, t);
      const yaw = yawAt(a, t) * DEG;
      place = [round(here[0] + Math.sin(yaw) * 0.6), 0, round(here[2] + Math.cos(yaw) * 0.6)];
    } else {
      const count = props.filter((p) => p.hiddenFrom === null && !p.holder && p !== state).length;
      place = [round(-0.9 + count * 0.9), 0, 1.2];
    }
    restAt(state, t, place);
    return state;
  };

  /** Faces two people towards each other from time t. */
  const faceEachOther = (k1: string, k2: string, t: number) => {
    const a = cast.get(k1)!;
    const b = cast.get(k2)!;
    const pa = at(a, t);
    const pb = at(b, t);
    a.c = turnTo(a.c, t + TURN_TIME, seated(a, yawTowards(pa, pb)));
    b.c = turnTo(b.c, t + TURN_TIME, seated(b, yawTowards(pb, pa)));
  };

  /** Which way to turn to face a target, from `here`; undefined if it cannot be faced now. */
  /** What a facing direction means: someone, a spot, a direction, or a prop (whoever holds it, if it is not their own). */
  const faceTargetOf = (name: string, key: string): Target | undefined => {
    const target = resolveTarget(name, speakers, world, true);
    if (target) return target;
    const prop = findPropState(name);
    if (!prop || prop.holder === key) return undefined;
    return prop.holder ? { kind: 'character', key: prop.holder } : { kind: 'point', position: prop.position };
  };

  const yawFor = (target: Target, here: Vec3, current: number, t: number): number | undefined => {
    switch (target.kind) {
      case 'character': {
        const other = cast.get(target.key);
        return other?.onStage ? yawTowards(here, at(other, t)) : undefined;
      }
      case 'spot':
        return distance(here, target.spot.position) < 0.4 ? target.spot.facing : yawTowards(here, target.spot.position);
      case 'point':
        return distance(here, target.position) < 0.2 ? undefined : yawTowards(here, target.position);
      case 'heading':
        return target.yaw;
      case 'around':
        return current + 180;
    }
  };

  /** Where a move takes a character, and which way it faces on arrival. */
  const destination = (key: string, move: Move, line: ActingLine, t: number): { to: Vec3; facing?: number } | null => {
    const a = cast.get(key)!;
    const here = at(a, t);
    const others = othersOf(key, t);
    switch (move.kind) {
      case 'enter':
        return { to: clearSpot(a.home, others) };
      case 'leave':
        return { to: [round(here[0] + Math.sign(here[0] || a.home[0] || 1) * OFFSTAGE), here[1], here[2]] };
      case 'step': {
        const d: Record<typeof move.dir, Vec3> = { left: [-1, 0, 0], right: [1, 0, 0], forward: [0, 0, 1], back: [0, 0, -1] };
        const v = d[move.dir];
        return { to: clearSpot([round(here[0] + v[0] * STEP_LENGTH), here[1], round(here[2] + v[2] * STEP_LENGTH * 0.7)], others) };
      }
      case 'closer': {
        const other = listenerOf(line, key, t);
        if (!other) return null;
        const there = at(cast.get(other)!, t);
        const to = besideTarget(here, there, othersOf(key, t, other), TALKING_DISTANCE * 0.8 + bulkOf(a.c) + bulkOf(cast.get(other)!.c));
        return { to, facing: yawTowards(to, there) };
      }
      case 'to': {
        const prop = findSpot(world, move.target) ? undefined : findPropState(move.target);
        if (prop && !prop.holder) {
          const to = besideTarget(here, prop.position, others, 0.5);
          return { to, facing: yawTowards(to, prop.position) };
        }
        const target = resolveTarget(move.target, speakers, world);
        if (!target) return null;
        if (target.kind === 'spot') return { to: clearSpot(target.spot.position, others, SEAT_SPACE, target.spot.facing), facing: target.spot.facing };
        if (target.kind === 'point') return { to: clearSpot(target.position, others) };
        if (target.kind !== 'character') return null;
        if (target.key === key) {
          note(line.lineNo, `${line.speaker} cannot walk to themselves, so that walk was left out.`);
          return null;
        }
        if (!cast.get(target.key)?.onStage) {
          note(line.lineNo, `${nameOf(target.key)} is not on stage then, so ${line.speaker} did not walk to them. Bring ${nameOf(target.key)} in first (“${nameOf(target.key)}: (enter)”).`);
          return null;
        }
        const there = at(cast.get(target.key)!, t);
        const to = besideTarget(here, there, othersOf(key, t, target.key), TALKING_DISTANCE + bulkOf(a.c) + bulkOf(cast.get(target.key)!.c));
        return { to, facing: yawTowards(to, there) };
      }
    }
  };

  /**
   * What a walk starting at t goes round: everyone else on stage (where they stand then, and where
   * they will be, as they may be walking too), things lying on the ground, and the world's furniture.
   */
  const obstaclesFor = (key: string, t: number): Obstacle[] => {
    const people = onStage()
      .filter(([k]) => k !== key)
      .flatMap(([, o]) => {
        const radius = BODY_RADIUS + bulkOf(o.c);
        const now = at(o, t);
        const later = at(o, t + 30);
        return distance(now, later) > 0.3 ? [{ at: now, radius }, { at: later, radius }] : [{ at: now, radius }];
      });
    const things = props
      .filter((s) => !s.holder && s.hiddenFrom === null && s.position[1] < 0.3)
      .map((s) => ({ at: s.position, radius: 0.25 }));
    const furniture = worldBlocks(world.id).map(([x, z, radius]) => ({ at: [x, 0, z] as Vec3, radius }));
    return [...people, ...things, ...furniture];
  };

  /** Who follows whom: "(follows Mia)" makes them walk after her whenever she moves, until they move on their own. */
  const following = new Map<string, string>();

  /** Walks a character somewhere from time t (followers trail after them); returns when it arrives. */
  const travel = (key: string, to: Vec3, t: number, run: boolean, facing?: number, leaving = false): number => {
    const a = cast.get(key)!;
    standUp(a, t);
    const from = at(a, t);
    const slow = distance(from, to) / (WALK_SPEED * strideScale(a.c)) > LONGEST_WALK;
    const walk = walkTo(a.c, t, to, { run: run || slow, fps, avoid: obstaclesFor(key, t) });
    a.c = walk.character;
    if (facing !== undefined) a.c = turnTo(a.c, walk.end + TURN_TIME, facing);
    if (!leaving) part.points.push(to);
    let end = walk.end;
    for (const [follower, leader] of [...following]) {
      const f = cast.get(follower)!;
      if (leader !== key || !f.onStage) continue;
      const begin = snapToFrame(t + 0.5, fps);
      if (leaving) {
        following.delete(follower);
        const away: Vec3 = [round(to[0] + Math.sign(to[0] || 1) * 1.2), 0, at(f, begin)[2]];
        const gone = travel(follower, away, begin, run, undefined, true);
        f.onStage = false;
        hide(f, gone);
        end = Math.max(end, gone);
        continue;
      }
      const spot = besideTarget(at(f, begin), to, [...othersOf(follower, begin, key), to], 1);
      end = Math.max(end, travel(follower, spot, begin, run, yawTowards(spot, to)));
    }
    return end;
  };

  /** When the line's speaker last arrived somewhere they walked up to: the line starts then. */
  let arrived = 0;
  /** Walks someone up to a place unless they are close already, ending facing it; returns when they are there. */
  const approach = (key: string, target: Vec3, t: number, reach: number, segs: Segment[]): number => {
    const a = cast.get(key)!;
    const here = at(a, t);
    if (distance(here, target) <= reach + 0.3) {
      if (distance(here, target) > 0.15) a.c = turnTo(a.c, t + TURN_TIME, seated(a, yawTowards(here, target)));
      return t;
    }
    const to = besideTarget(here, target, othersOf(key, t), reach);
    const begin = snapToFrame(t, fps);
    const end = travel(key, to, begin, false, yawTowards(to, target));
    segs.push({ start: begin, end, speaker: null, mover: key });
    arrived = Math.max(arrived, end + TURN_TIME);
    return end + TURN_TIME;
  };

  /**
   * Does what a line says to do with a prop. Walks happen first; returns when the hands get busy
   * (`start`) and for how long (`length`).
   */
  const usePropAction = (key: string, action: PropAction, t: number, segs: Segment[], lineNo: number): { start: number; length: number } => {
    const a = cast.get(key)!;
    const def = findProp(action.item)!;
    let state = findPropState(action.item);
    // A prop left behind in an earlier scene turns up again here, as if it were a new one.
    if (!state || state.hiddenFrom !== null) {
      const colour = findColor(action.item);
      const item: PropItem = { name: action.item.toLowerCase().replace(ARTICLE, ''), prop: def.id, ...(colour && { color: colour }) };
      // Something they give, throw or read was in their hands all along; something they pick up or kick was nearby.
      const inHand = action.action !== 'pickup' && action.action !== 'kick';
      const known = state?.item ?? item;
      state = declareProp(inHand ? { ...known, where: a.c.name } : { ...known, where: undefined }, state ? snapToFrame(t, fps) : part.start, inHand ? undefined : key);
    }
    const s = state;
    const give = getMotion('give')!.duration;
    const pickUp = (from: number): number => {
      if (s.holder === key) return from;
      if (s.holder) {
        // Taking it from someone: they hand it over.
        const giver = cast.get(s.holder)!;
        const begin = approach(key, at(giver, from), from, 0.85, segs);
        faceEachOther(key, s.holder, begin);
        addMotion(giver, 'give', begin, give);
        addMotion(a, 'give', begin + 0.2, give);
        release(s, begin + 0.7, undefined, begin);
        grab(s, key, begin + 0.7);
        return begin + 1.2;
      }
      const low = s.position[1] < 0.3;
      const begin = approach(key, s.position, from, low ? 0.42 : 0.55, segs);
      standUp(a, begin);
      addMotion(a, low ? 'pick-up' : 'give', begin, low ? getMotion('pick-up')!.duration : 1.2);
      grab(s, key, begin + (low ? 0.6 : 0.5));
      return begin + (low ? 1.3 : 1);
    };

    switch (action.action) {
      case 'pickup':
        return { start: t, length: pickUp(t) - t };
      case 'read': {
        const ready = pickUp(t);
        if (s.holder === key) {
          // Both hands on the book while reading.
          release(s, ready);
          s.holder = key;
          s.hand = 'both';
          s.heldFrom = snapToFrame(ready, fps);
          s.holdClip = addMotion(a, 'read', ready, FOREVER);
        }
        return { start: t, length: ready - t + 1.5 };
      }
      case 'give': {
        const to = action.to ? resolveTarget(action.to, speakers, world) : undefined;
        const taker = to?.kind === 'character' ? to.key : undefined;
        if (taker === key) note(lineNo, `${nameOf(key)} cannot give the ${action.item} to themselves, so that was left out.`);
        else if (taker && !cast.get(taker)?.onStage) note(lineNo, `${nameOf(taker)} is not on stage then, so the ${action.item} was not given. Bring ${nameOf(taker)} in first.`);
        if (!taker || taker === key || !cast.get(taker)?.onStage) return { start: t, length: 0 };
        let begin = pickUp(t);
        if (s.holder !== key) return { start: t, length: begin - t };
        const b = cast.get(taker)!;
        begin = approach(key, at(b, begin), begin, 0.85, segs);
        faceEachOther(key, taker, begin);
        addMotion(a, 'give', begin, give);
        addMotion(b, 'give', begin + 0.25, give);
        release(s, begin + 0.75, undefined, begin);
        grab(s, taker, begin + 0.75);
        addExpression(b, 'happy', begin + 0.6, 1.6, 0.6);
        return { start: t, length: begin - t + give };
      }
      case 'putdown': {
        if (s.holder !== key) return { start: t, length: 0 };
        let place: Vec3 | undefined;
        let begin = t;
        const target = action.on ? resolveTarget(action.on, speakers, world) : undefined;
        if (target?.kind === 'spot') place = spotPlace(target.spot);
        else if (target?.kind === 'point') place = target.position;
        if (place) {
          begin = approach(key, place, t, place[1] > 0.3 ? 0.55 : 0.45, segs);
        } else {
          const here = at(a, t);
          const yaw = yawAt(a, t) * DEG;
          place = [round(here[0] + Math.sin(yaw) * 0.45), 0, round(here[2] + Math.cos(yaw) * 0.45)];
        }
        const low = place[1] < 0.3;
        addMotion(a, low ? 'pick-up' : 'give', begin, low ? getMotion('pick-up')!.duration : 1.2);
        release(s, begin + 0.6, place, begin);
        return { start: t, length: begin - t + (low ? 1.3 : 1) };
      }
      case 'throw': {
        let begin = pickUp(t);
        if (s.holder !== key) return { start: t, length: begin - t };
        const to = action.to ? resolveTarget(action.to, speakers, world) : undefined;
        const catcher = to?.kind === 'character' && to.key !== key && cast.get(to.key)?.onStage ? to.key : undefined;
        const here = at(a, begin);
        let yaw = yawAt(a, begin);
        if (catcher) {
          yaw = yawTowards(here, at(cast.get(catcher)!, begin));
          a.c = turnTo(a.c, begin + TURN_TIME, yaw);
          begin += TURN_TIME;
        }
        const rad = yaw * DEG;
        const from: Vec3 = [here[0] + Math.sin(rad) * 0.35, 1.4 * a.c.transform.scale[1], here[2] + Math.cos(rad) * 0.35];
        const there = catcher ? at(cast.get(catcher)!, begin) : ([here[0] + Math.sin(rad) * 4, 0, here[2] + Math.cos(rad) * 4] as Vec3);
        const land: Vec3 = catcher ? [round(there[0] - Math.sin(rad) * 0.35), 1.05, round(there[2] - Math.cos(rad) * 0.35)] : [round(there[0]), 0, round(there[2])];
        addMotion(a, 'throw', begin, getMotion('throw')!.duration);
        const letGo = snapToFrame(begin + 0.5, fps);
        const flight = clamp(distance(from, land) / 7, 0.5, 1.4);
        release(s, letGo, undefined, begin);
        const top = Math.max(from[1], land[1]) + 0.6 + distance(from, land) * 0.12;
        for (let i = 0; i <= 8; i++) {
          const k = i / 8;
          // A parabola from hand to hand (or ground) that rises to `top` in the middle.
          const line = from[1] + (land[1] - from[1]) * k;
          const y = line + 4 * (top - (from[1] + land[1]) / 2) * k * (1 - k);
          s.keys.push({
            time: snapToFrame(letGo + flight * k, fps),
            value: [round(from[0] + (land[0] - from[0]) * k), round(Math.max(0, y)), round(from[2] + (land[2] - from[2]) * k)],
            interp: i === 8 ? 'step' : 'linear',
          });
        }
        s.position = land;
        if (catcher) {
          addMotion(cast.get(catcher)!, 'give', letGo + flight - 0.45, give);
          grab(s, catcher, letGo + flight);
        }
        return { start: t, length: letGo + flight - t + 0.3 };
      }
      case 'kick': {
        if (s.holder === key) {
          const here = at(a, t);
          const yaw = yawAt(a, t) * DEG;
          release(s, t, [round(here[0] + Math.sin(yaw) * 0.4), 0, round(here[2] + Math.cos(yaw) * 0.4)]);
        }
        if (s.holder) return { start: t, length: 0 };
        const to = action.to ? resolveTarget(action.to, speakers, world) : undefined;
        const begin = approach(key, s.position, t, 0.38, segs);
        const here = at(a, begin);
        const target = to?.kind === 'character' && cast.get(to.key)?.onStage ? at(cast.get(to.key)!, begin) : undefined;
        const dir = target ? Math.atan2(target[0] - s.position[0], target[2] - s.position[2]) : Math.atan2(s.position[0] - here[0], s.position[2] - here[2]);
        const reach = target ? Math.max(0.5, distance(s.position, target) - 0.5) : 4;
        const land: Vec3 = [round(s.position[0] + Math.sin(dir) * reach), 0, round(s.position[2] + Math.cos(dir) * reach)];
        addMotion(a, 'kick', begin, getMotion('kick')!.duration);
        const hit = snapToFrame(begin + 0.42, fps);
        s.keys.push({ time: hit, value: s.position, interp: 'ease' });
        s.keys.push({ time: snapToFrame(hit + 0.4 + reach / 5, fps), value: land, interp: 'step' });
        s.position = land;
        return { start: t, length: begin - t + 0.9 };
      }
    }
  };

  const gap = GAP_SECONDS[settings.gap];
  const narration: VoiceClip[] = [];
  const segments: Segment[] = [];
  const changes: SettingChange[] = [];
  const sounds: SoundClip[] = [];
  const captions: Caption[] = [];
  const fades: Fade[] = [];
  let transition: 'fade' | 'cut' = 'fade';
  let endText: string | undefined;
  // Motion graphics: those waiting for the spoken line they show with, ones that last to the end of
  // their scene (and where each was told to stop), a wipe or iris over the next cut, and comic bubbles.
  const graphics: Graphic[] = [];
  let waiting: GraphicLine[] = [];
  const lasting: { g: Graphic; part: number; until?: number }[] = [];
  let background: { g: Graphic; part: number; until?: number } | undefined;
  let wipeNext: GraphicTransition | undefined;
  /** When a wipe in the middle of a scene covers the picture: a background just after it changes then. */
  let coveredAt: number | undefined;
  let bubbles = false;
  let setting = part.setting;
  let t = 0;
  let reactions = 0;

  // A title before anything happens is a card the video opens on.
  const firstActing = lines.findIndex(isActing);
  const opening = lines.findIndex((l) => l.kind === 'title');
  const titleCard = opening >= 0 && (firstActing < 0 || opening < firstActing) ? lines[opening] : undefined;
  // A graphics video (graphic lines, no places; maybe presenters in front of its backgrounds) opens on its
  // title in rising letters rather than a black card.
  const graphicsVideo = lines.some((l) => l.kind === 'graphic') && !lines.some((l) => l.kind === 'place');
  if (titleCard?.kind === 'title' && graphicsVideo) {
    const title = graphicFromLine(readGraphicLine('letters', `${titleCard.text} (big)`, titleCard.lineNo), id(), 0.2, TITLE_TIME - 0.2);
    graphics.push({ ...title, y: 0.45, fromScript: true });
  } else if (titleCard?.kind === 'title') captions.push({ id: id(), kind: 'title', text: titleCard.text, start: 0, duration: TITLE_TIME });
  else fades.push({ id: id(), start: 0, duration: 0.8, from: 1, to: 0 });

  /** Opens a scene at `start`: everyone not in it leaves the picture, the others take their places. */
  const setUpScene = (p: Part, first: boolean) => {
    const start = p.start;
    following.clear();
    for (const [key, a] of cast) {
      standUp(a, start);
      if (!p.members.includes(key)) {
        hide(a, start);
        a.onStage = false;
      }
    }
    if (!first) {
      // Props left lying in the last scene stay there; ones in hand are put away unless this scene uses them.
      const used = (s: PropState) =>
        p.lines.some(
          (l) =>
            (l.kind === 'props' && l.items.some((i) => i.name === s.item.name)) ||
            (isActing(l) && l.prop && findProp(l.prop.item)?.id === s.item.prop),
        );
      for (const s of props) {
        if (s.holder && p.members.includes(s.holder) && used(s)) continue;
        if (s.holder) release(s, start);
        hide(s, start);
      }
    }

    // A member's first line can place them: "Mia: (at the bench, facing Leo)".
    const setup = new Map<string, ActingLine>();
    for (const key of p.members) {
      const firstLine = p.lines.find((l): l is ActingLine => isActing(l) && l.speaker.toLowerCase() === key);
      if (firstLine?.at) setup.set(key, firstLine);
    }
    // Someone whose first move is "enter" walks in, even if a line placed them first ("at right", then "enter"):
    // the place is where they walk to. Saying or doing anything before that means they were there all along.
    const placementOnly = (l: ActingLine) =>
      l.kind === 'action' && !l.move && !l.motion && !l.expression && !l.prop && !l.interact && !l.follow && !l.sound;
    const entersLater = new Set(
      p.members.filter((key) => {
        const own = p.lines.filter((l): l is ActingLine => isActing(l) && l.speaker.toLowerCase() === key);
        const first = own.findIndex((l) => !placementOnly(l));
        return first >= 0 && own[first].move?.kind === 'enter';
      }),
    );

    const placed = new Map<string, Vec3>();
    const facingOf = new Map<string, number>();
    const taken = () => [...placed.values()];
    // Places named in the script come first, then the rest line up, then "next to Mia" placements.
    const targets = new Map<string, Target | undefined>([...setup].map(([k, l]) => [k, resolveTarget(l.at!, speakers, world)]));
    for (const [key, target] of targets) {
      if (target?.kind === 'spot') {
        placed.set(key, clearSpot(target.spot.position, taken(), SEAT_SPACE, target.spot.facing));
        facingOf.set(key, target.spot.facing);
      } else if (target?.kind === 'point') {
        placed.set(key, clearSpot(target.position, taken()));
      }
    }
    const lineup = p.members.filter((k) => !targets.get(k));
    // Side by side, SPACING apart, plus room for big bodies on either side of each gap.
    const bulks = lineup.map((k) => bulkOf(cast.get(k)!.c));
    const slots = bulks.reduce<number[]>((xs, b, i) => [...xs, i ? xs[i - 1] + SPACING + bulks[i - 1] + b : 0], []);
    const middle = slots.length ? slots[slots.length - 1] / 2 : 0;
    lineup.forEach((key, i) => {
      const a = cast.get(key)!;
      const want: Vec3 = first && a.kept ? a.kept : [round(slots[i] - middle), 0, 0];
      placed.set(key, clearSpot(want, taken()));
    });
    for (const key of p.members) {
      const target = targets.get(key);
      if (target?.kind !== 'character') continue;
      const there = placed.get(target.key);
      const side = p.members.indexOf(key) < p.members.indexOf(target.key) ? -1 : 1;
      const room = TALKING_DISTANCE + bulkOf(cast.get(key)!.c) + bulkOf(cast.get(target.key)!.c);
      placed.set(key, there ? besideTarget([there[0] + side * (2 + room - TALKING_DISTANCE), 0, there[2] + 0.6], there, taken(), room) : clearSpot([0, 0, 0], taken()));
    }

    for (const key of p.members) {
      const a = cast.get(key)!;
      const home = placed.get(key)!;
      const line = setup.get(key);
      const others = p.members.filter((k) => k !== key).map((k) => placed.get(k)!);
      let yaw = facingOf.get(key);
      const face = line?.face ? faceTargetOf(line.face, key) : undefined;
      if (face?.kind === 'character' && placed.has(face.key)) yaw = yawTowards(home, placed.get(face.key)!);
      else if (face && face.kind !== 'character') yaw = yawFor(face, home, yaw ?? 0, start) ?? yaw;
      if (yaw === undefined && others.length) {
        const centre: Vec3 = [others.reduce((s, o) => s + o[0], 0) / others.length, 0, others.reduce((s, o) => s + o[2], 0) / others.length];
        yaw = clamp(yawTowards(home, centre), -55, 55);
      }
      yaw = round(yaw ?? 0);

      a.home = home;
      const enters = entersLater.has(key);
      const startAt: Vec3 = enters ? [round(home[0] + Math.sign(home[0] || 1) * OFFSTAGE), home[1], home[2]] : home;
      if (first) a.c = { ...a.c, transform: { ...a.c.transform, position: startAt, rotation: [0, yaw, 0] } };
      else a.c = jumpTo(a.c, start, startAt, yaw, fps);
      a.onStage = !enters;
      if (enters) hide(a, start);
      else show(a, start);
      p.points.push(home);

      if (line) {
        if (line.motion === 'sit') sitDown(a, start, yaw);
        else if (line.motion) perform((a.c = { ...a.c, motions: [...a.c.motions] }), line.motion, start, actionLength(line.motion), fps);
        if (line.expression) addExpression(a, line.expression, start, 2.5);
      }
    }
    return new Set(setup.values());
  };

  /** Listeners react: their faces echo the speaker's feeling, and the one spoken to nods now and then. */
  const react = (speaker: string, listener: string | undefined, start: number, length: number, expression?: Expression) => {
    const echo = expression ? ECHO[expression] : undefined;
    reactions++;
    for (const [k, o] of onStage()) {
      if (k === speaker) continue;
      const busy = o.c.motions.some((m) => !BASE_MOTIONS.has(m.motion) && m.start < start + length && m.start + m.duration > start);
      if (echo) addExpression(o, echo, start + 0.4, Math.max(0.8, length - 0.2), 0.55);
      if (k === listener && !busy && length >= 2 && reactions % 2 === 1) {
        addMotion(o, 'nod', start + Math.min(length * 0.45, length - 1.3), getMotion('nod')!.duration);
      }
    }
  };

  let lastStart = 0;
  const pendingCards: CardLine[] = [];
  parts.forEach((p, index) => {
    part = p;
    world = getWorld(p.setting.world);
    if (index === 0) {
      p.start = 0;
      t = (titleCard ? TITLE_TIME : 0) + LEAD_IN;
    } else {
      p.start = snapToFrame(t - gap + SCENE_GAP, fps);
      t = p.start + LEAD_IN;
      segments.push({ start: p.start, end: t, speaker: null, cut: true });
      changes.push({ id: id(), start: p.start, ...p.setting });
      if (wipeNext) {
        // A wipe, iris… covers the cut itself: it is at its fullest just as the scene changes.
        const made = graphicFromPreset(getGraphicPreset(wipeNext)!, id(), p.start);
        graphics.push({ ...made, start: Math.max(0, p.start - made.duration / 2), fromScript: true });
        wipeNext = undefined;
      } else if (transition === 'fade') {
        fades.push({ id: id(), start: Math.max(0, p.start - FADE_TIME), duration: FADE_TIME, from: 0, to: 1 });
        fades.push({ id: id(), start: p.start, duration: FADE_TIME + 0.1, from: 1, to: 0 });
      }
      for (const card of pendingCards.splice(0)) {
        const start = snapToFrame(Math.max(t - LEAD_IN + 0.3, p.start + 0.3), fps);
        const length = card.kind === 'title' ? TITLE_TIME : clamp(1.6 + card.text.split(/\s+/).length * 0.28, 2.5, 5);
        captions.push({ id: id(), kind: card.kind, text: card.text, start, duration: length });
        t = Math.max(t, start + length + 0.2);
      }
    }
    setting = p.setting;
    const setupLines = setUpScene(p, index === 0);
    let acted = false;

    /** Puts a graphic line on the timeline; several shown together are stacked rather than piled up. */
    const showGraphics = (group: GraphicLine[], start: number, length: number | null) => {
      const centred = group.filter((l) => CENTRED_GRAPHICS.has(l.preset) && l.patch.x === undefined && l.patch.y === undefined && !l.who);
      group.forEach((l, i) => {
        const begin = snapToFrame(start + i * 0.25, fps);
        const own = graphicLength(l);
        const lasts = l.seconds ?? (length === null ? own : Math.max(own, length + 0.4 - i * 0.25));
        const g = graphicFromLine(l, id(), begin, lasts, l.who ? cast.get(l.who.toLowerCase())?.c.id : undefined);
        // White words on a light background can't be read: they turn dark unless the line chose a colour.
        const behind = background?.g;
        if (behind && !l.patch.color && !g.background && (g.kind === 'text' || g.kind === 'counter') && lightness(g.color) > 0.8) {
          const light = behind.pattern === 'plain' || behind.pattern === 'dots' || behind.pattern === 'grid' ? lightness(behind.color) : (lightness(behind.color) + lightness(behind.accent)) / 2;
          if (light > 0.6) g.color = '#1d1d24';
        }
        const stack = centred.indexOf(l);
        if (stack >= 0 && centred.length > 1) g.y = clamp(0.5 + (stack - (centred.length - 1) / 2) * 0.24, 0.14, 0.86);
        g.fromScript = true;
        graphics.push(g);
        if (l.stay) lasting.push({ g, part: index });
      });
    };
    /** Graphic lines waiting for a spoken line that never came show one after another instead. */
    const showWaiting = () => {
      for (const l of waiting.splice(0)) {
        const start = snapToFrame(t, fps);
        showGraphics([l], start, null);
        lastStart = start;
        t = start + graphicLength(l) + 0.15;
      }
    };
    /** Graphic lines just before a spoken line show while it is said. */
    const showWithLine = (start: number, length: number) => {
      if (waiting.length) showGraphics(waiting.splice(0), start, length);
    };
    /** Whether the next line that takes time (past other graphics) is spoken. */
    const spokenNext = (from: number) => {
      for (let j = from + 1; j < p.lines.length; j++) {
        const l = p.lines[j];
        if ((l.kind === 'graphic' && !l.meanwhile && l.preset !== 'background') || l.kind === 'setting' || l.kind === 'props' || l.kind === 'bubbles') continue;
        return l.kind === 'speech';
      }
      return false;
    };

    for (const line of p.lines) {
      if (line.kind === 'graphic') {
        if (line.preset === 'background') {
          // A background starts with its scene if nothing has happened yet, and lasts until another
          // replaces it, "Background: none", or the scene ends.
          const start = coveredAt ?? (acted ? snapToFrame(t, fps) : p.start);
          if (background) background.until = coveredAt ?? start + 0.6;
          background = undefined;
          if (line.clear) continue;
          const g = graphicFromLine(line, id(), start, 1);
          g.fromScript = true;
          // The video opens on it, or a wipe reveals it, rather than fading it in.
          if (start === 0 || coveredAt !== undefined) g.enter = 'none';
          graphics.push(g);
          background = { g, part: index };
          lasting.push(background);
          continue;
        }
        coveredAt = undefined;
        if (line.meanwhile) {
          showGraphics([line], lastStart, null);
          continue;
        }
        if (spokenNext(p.lines.indexOf(line))) waiting.push(line);
        else {
          showWaiting();
          const start = snapToFrame(t, fps);
          showGraphics([line], start, null);
          lastStart = start;
          t = start + graphicLength(line) + 0.15;
          acted = true;
        }
        continue;
      }
      if (line.kind === 'bubbles') {
        bubbles = line.on;
        continue;
      }
      if (waiting.length && line.kind !== 'speech' && line.kind !== 'setting' && line.kind !== 'props') showWaiting();
      if (line.kind !== 'sound' && line.kind !== 'setting' && line.kind !== 'props') coveredAt = undefined;
      if (line.kind === 'pause') {
        t += line.seconds;
        continue;
      }
      if (line.kind === 'setting') {
        setting = { ...setting, ...settingPatch(line) };
        changes.push({ id: id(), start: snapToFrame(t, fps), ...setting });
        continue;
      }
      if (line.kind === 'props') {
        // Props listed before anyone acts are there when the scene opens.
        for (const item of line.items) declareProp(item, acted ? snapToFrame(t, fps) : p.start);
        continue;
      }
      if (line.kind === 'transition') {
        if (line.style === 'fade' || line.style === 'cut') {
          transition = line.style;
          continue;
        }
        const rest = p.lines.slice(p.lines.indexOf(line) + 1);
        if (index < parts.length - 1 && !rest.some((l) => isActing(l) || l.kind === 'graphic' || l.kind === 'caption' || l.kind === 'title')) {
          wipeNext = line.style;
          continue;
        }
        // Between two moments of the same scene: at its fullest now, then what comes next shows as it opens.
        const made = graphicFromPreset(getGraphicPreset(line.style)!, id(), t);
        const middle = snapToFrame(t + 0.1, fps);
        graphics.push({ ...made, start: Math.max(0, middle - made.duration / 2), fromScript: true });
        t = middle + made.duration * 0.2;
        coveredAt = middle;
        continue;
      }
      if (line.kind === 'end') {
        endText = line.text;
        continue;
      }
      if (line.kind === 'title' || line.kind === 'caption') {
        if (line === titleCard) continue;
        // "Caption: That evening..." just before a new scene is shown over that scene's opening.
        const rest = p.lines.slice(p.lines.indexOf(line) + 1);
        if (index < parts.length - 1 && !rest.some(isActing)) {
          pendingCards.push(line);
          continue;
        }
        const start = snapToFrame(Math.max(t - gap * 0.5, p.start + 0.2), fps);
        const words = line.text.split(/\s+/).length;
        const length = line.kind === 'title' ? TITLE_TIME : clamp(1.6 + words * 0.28, 2.5, 5);
        captions.push({ id: id(), kind: line.kind, text: line.text, start, duration: length });
        t = start + length + (line.kind === 'title' ? LEAD_IN : 0.2);
        continue;
      }
      if (line.kind === 'sound') {
        const start = snapToFrame(t, fps);
        sounds.push({ id: id(), sound: line.sound, start, volume: 1 });
        t = start + Math.min(soundLength(line.sound) * 0.75, 1.8);
        continue;
      }
      if (!isActing(line)) continue;
      // A line that only placed someone at the start of the scene has done its job.
      if (setupLines.has(line) && line.kind === 'action') continue;
      acted = true;

      // "(meanwhile)": this line starts with the one before instead of after it.
      const after = t;
      if (line.meanwhile) t = lastStart;
      const segs: Segment[] = line.meanwhile ? [] : segments;

      if (isNarrator(line.speaker)) {
        const voice = line.kind === 'speech' ? voices.get(line) : undefined;
        const start = snapToFrame(t, fps);
        if (line.sound) sounds.push({ id: id(), sound: line.sound, start, volume: 1 });
        if (!voice || line.kind !== 'speech') continue;
        narration.push(voiceClip(voice, line, start, false));
        showWithLine(start, voice.duration);
        segs.push({ start, end: start + voice.duration, speaker: null, camera: line.camera });
        lastStart = start;
        t = Math.max(line.meanwhile ? after : 0, start + voice.duration + gap);
        continue;
      }
      const voice = line.kind === 'speech' ? voices.get(line) : undefined;
      if (line.kind === 'speech' && !voice) continue;

      const key = line.speaker.toLowerCase();
      const a = cast.get(key)!;
      let move: Move | undefined = line.move ?? (line.at && !setupLines.has(line) ? { kind: 'to', target: line.at, run: false } : undefined);
      // Someone off stage who acts walks on first, even without "(enter)".
      if (!a.onStage) {
        show(a, snapToFrame(t, fps));
        a.onStage = true;
        if (!move || move.kind === 'leave') move = { kind: 'enter', run: move?.run ?? false };
      }
      // Nobody chats across the whole stage: someone far from whoever they talk to walks over first,
      // unless they are shouting across on purpose, sitting, or busy with something else.
      if (!move && line.kind === 'speech' && line.tone !== 'shout' && !line.interact && !line.prop && !line.follow && !line.meanwhile && !a.seat) {
        const other = listenerOf(line, key, t);
        const b = other ? cast.get(other) : undefined;
        if (b?.onStage && !following.has(key) && distance(at(a, t), at(b, t)) > FAR_TALK + bulkOf(a.c) + bulkOf(b.c)) move = { kind: 'closer', run: false };
      }
      // Moving on their own (or following someone new) ends following.
      if (line.move || line.follow) following.delete(key);
      if (move && move.kind !== 'leave') {
        const dest = destination(key, move, line, t);
        if (dest) {
          const begin = snapToFrame(t, fps);
          let end = travel(key, dest.to, begin, move.run, dest.facing);
          // "(walks with Leo to the pond)": the companion walks alongside.
          const companion = move.kind === 'to' && move.with ? resolveTarget(move.with, speakers, world) : undefined;
          if (companion?.kind === 'character' && companion.key !== key && cast.get(companion.key)?.onStage) {
            const c = cast.get(companion.key)!;
            following.delete(companion.key);
            const beside = besideTarget(at(c, begin), dest.to, [...othersOf(companion.key, begin, key), dest.to], 0.85);
            end = Math.max(end, travel(companion.key, beside, begin, move.run, dest.facing ?? yawTowards(beside, dest.to)));
          }
          segs.push({
            start: begin,
            end,
            speaker: null,
            mover: key,
            camera: line.camera === 'wide' || line.camera === 'follow' ? line.camera : undefined,
          });
          t = end + (dest.facing !== undefined ? TURN_TIME : 0.15);
        }
      }
      if (line.follow) {
        const leader = resolveTarget(line.follow, speakers, world);
        if (leader?.kind === 'character' && leader.key !== key && cast.get(leader.key)?.onStage) {
          following.set(key, leader.key);
          t = approach(key, at(cast.get(leader.key)!, t), t, 1, segs);
        }
      }

      // Hugs and handshakes, and things done with props, keep the hands busy for a while.
      let busyEnd = t;
      let busy = false;
      let partner: string | undefined;
      if (line.interact) {
        const target = line.interact.target ? resolveTarget(line.interact.target, speakers, world) : undefined;
        const other = target?.kind === 'character' ? target.key : listenerOf(line, key, t);
        if (other && other !== key && cast.get(other)?.onStage) {
          const kind = line.interact.kind;
          const begin = approach(key, at(cast.get(other)!, t), t, TOGETHER_DISTANCE[kind], segs);
          // The line is said once they are together.
          t = Math.max(t, begin);
          const b = cast.get(other)!;
          standUp(a, begin);
          if (kind === 'hug') standUp(b, begin);
          faceEachOther(key, other, begin);
          const length = getMotion(kind)!.duration;
          addMotion(a, kind, begin + TURN_TIME, length);
          addMotion(b, kind, begin + TURN_TIME + 0.1, length);
          if (kind !== 'handshake') {
            addExpression(a, 'happy', begin, length + 0.6, 0.6);
            addExpression(b, 'happy', begin, length + 0.6, 0.6);
          }
          busyEnd = begin + TURN_TIME + length;
          busy = true;
          partner = other;
        }
      } else if (line.prop) {
        arrived = t;
        const used = usePropAction(key, line.prop, t, segs, line.lineNo);
        busyEnd = used.start + used.length;
        busy = used.length > 0;
        // Walking over to the prop (or to whoever gets it) comes before the line.
        t = Math.min(arrived, Math.max(t, busyEnd - 0.5));
      }

      const start = snapToFrame(t, fps);
      lastStart = start;
      if (line.sound) sounds.push({ id: id(), sound: line.sound, start, volume: 1 });
      const here = at(a, start);
      const faceTarget = line.face ? faceTargetOf(line.face, key) : undefined;
      const spoken = line.kind === 'speech';
      const guess = spoken ? guessDirection(line.text) : {};
      // Busy hands: no talking gestures on top, unless the script asks for one.
      const motion = line.motion ?? (busy ? undefined : (guess.motion ?? (spoken ? 'talk' : undefined)));
      // Sitting down comes first, facing the way the seat does; then they only twist towards others.
      if (motion === 'sit' && !a.seat) sitDown(a, start, yawAt(a, start));
      // The speaker turns to whoever they talk to (or what they were told to face); the others turn to the speaker.
      const listener = partner ?? (faceTarget?.kind === 'character' ? faceTarget.key : spoken ? listenerOf(line, key, start) : undefined);
      let yaw = faceTarget ? yawFor(faceTarget, here, yawAt(a, start), start) : undefined;
      if (!busy && yaw === undefined && spoken && listener && cast.get(listener)?.onStage) yaw = yawTowards(here, at(cast.get(listener)!, start));
      // A presenter in a graphics video with nobody to talk to speaks to the viewer.
      if (!busy && yaw === undefined && spoken && graphicsVideo && !(listener && cast.get(listener)?.onStage)) yaw = 0;
      if (yaw !== undefined) {
        yaw = seated(a, yaw);
        a.c = turnTo(a.c, start + TURN_TIME, yaw);
      }
      // Done with the prop part-way through the line: they look up at whoever they are talking to.
      if (busy && !partner && spoken && !faceTarget && listener && cast.get(listener)?.onStage && busyEnd + TURN_TIME < start + voice!.duration - 0.3) {
        const from = at(a, busyEnd);
        a.c = turnTo(a.c, busyEnd + TURN_TIME, seated(a, yawTowards(from, at(cast.get(listener)!, busyEnd))));
      }
      if (spoken) {
        for (const [otherKey, other] of onStage()) {
          if (otherKey === key || otherKey === partner) continue;
          other.c = turnTo(other.c, start + TURN_TIME + 0.15, seated(other, yawTowards(at(other, start), here)));
        }
      }

      const ownLength = spoken ? voice!.duration : line.motion ? actionLength(line.motion) : line.expression || faceTarget ? 1 : 0;
      const length = Math.max(ownLength, busyEnd - start);
      a.framings.push({
        time: start,
        from: p.start,
        position: here,
        yaw: yaw ?? yawAt(a, start + TURN_TIME),
        seated: !!a.seat,
        listener: listener && cast.get(listener)?.onStage ? at(cast.get(listener)!, start) : undefined,
      });

      if (spoken) {
        a.c = { ...a.c, voices: [...a.c.voices, voiceClip(voice!, line, start, true)] };
        showWithLine(start, ownLength);
        const bubble = line.bubble ?? (bubbles ? 'speech' : undefined);
        if (bubble) {
          const made = graphicFromPreset(getGraphicPreset(bubble)!, id(), start, a.c.id);
          graphics.push({ ...made, text: line.text, name: `${a.c.name}: ${line.text.slice(0, 20)}`, duration: ownLength + 0.4, enterTime: 0.3, fromScript: true });
        }
      }
      a.c = { ...a.c, motions: [...a.c.motions], expressions: [...a.c.expressions] };
      if (motion === 'sit') {
        if (spoken) a.c.motions.push({ id: id(), motion: 'talk', start, duration: ownLength, speed: 1 });
      } else if (motion) {
        if (motion === 'stand') standUp(a, start);
        perform(a.c, motion, start, ownLength || actionLength(motion), fps);
      }
      const expression = line.expression ?? guess.expression;
      if (expression) addExpression(a, expression, start - 0.1, length + 0.4);
      if (spoken) react(key, listener, start, ownLength, expression);
      if (length > 0) {
        segs.push({
          start,
          end: start + length,
          speaker: spoken || (line.camera && line.camera !== 'wide') ? key : null,
          camera: line.camera,
          listener: listener && cast.get(listener)?.onStage ? listener : undefined,
          mover: line.camera === 'follow' ? key : undefined,
          from: p.start,
          ...(spoken && { feeling: expression, tone: line.tone ?? guess.tone }),
        });
        t = start + length + (spoken ? gap : gap * 0.5);
      }

      if (move?.kind === 'leave') {
        const dest = destination(key, move, line, t);
        if (dest) {
          // The others carry on while the leaver walks off.
          const begin = snapToFrame(Math.max(start, t - gap * 0.5), fps);
          let end = travel(key, dest.to, begin, move.run, undefined, true);
          a.onStage = false;
          hide(a, end);
          const companion = move.with ? resolveTarget(move.with, speakers, world) : undefined;
          if (companion?.kind === 'character' && companion.key !== key && cast.get(companion.key)?.onStage) {
            const c = cast.get(companion.key)!;
            const away: Vec3 = [round(dest.to[0] + Math.sign(dest.to[0] || 1) * 1.2), 0, at(c, begin)[2]];
            const gone = travel(companion.key, away, begin + 0.3, move.run, undefined, true);
            c.onStage = false;
            hide(c, gone);
            end = Math.max(end, gone);
          }
          if (!spoken) t = Math.max(t, end - 1);
        }
      }
      if (line.meanwhile) t = Math.max(t, after);
    }
    showWaiting();
    background = undefined;
  });

  const lastMove = Math.max(
    0,
    ...[...cast.values()].flatMap((a) => (a.c.tracks.position ?? []).map((k) => k.time)),
    ...props.flatMap((s) => s.keys.map((k) => k.time)),
  );
  let duration = Math.max(1, snapToFrame(Math.max(t - gap, lastMove) + TAIL, fps));
  // Graphics that stay last until their scene ends (or until they were told to stop).
  for (const { g, part: k, until } of lasting) {
    const end = until ?? (k + 1 < parts.length ? parts[k + 1].start : duration);
    g.duration = Math.max(0.3, end - g.start);
    g.exitTime = Math.min(g.exitTime, g.duration * 0.3);
  }
  // A video made only of graphics (no characters, no place named) gets a background of its own.
  const onlyGraphics = graphicsVideo && !speakers.length && !lines.some((l) => l.kind === 'graphic' && l.preset === 'background');
  if (onlyGraphics) {
    const made = graphicFromPreset(getGraphicPreset('background')!, id(), 0);
    graphics.unshift({ ...made, duration, enter: 'none', fromScript: true });
  }
  // The picture fades out at the end, then the end card if the script has one.
  fades.push({ id: id(), start: Math.max(0, duration - 1), duration: 1, from: 0, to: 1 });
  // A graphics video ends on its last graphic; only an end text of its own gets a card.
  if (graphicsVideo && endText === 'The End') endText = undefined;
  if (endText) {
    captions.push({ id: id(), kind: 'end', text: endText, start: duration, duration: END_TIME });
    duration = snapToFrame(duration + END_TIME, fps);
  }

  for (const a of cast.values()) {
    standUp(a, duration);
    if (a.hiddenFrom !== null) a.offstage.push({ start: a.hiddenFrom, end: FOREVER });
    // Everyone breathes and shifts while waiting; each line's gestures blend in on top.
    a.c = {
      ...a.c,
      motions: [{ id: id(), motion: 'idle', start: 0, duration, speed: 1 }, ...a.c.motions],
      ...(a.offstage.length ? { offstage: a.offstage } : {}),
    };
  }
  const propEntities = props.map((s): PrimitiveEntity => {
    if (s.holder) s.held.push({ start: s.heldFrom, end: FOREVER, characterId: cast.get(s.holder)!.c.id, hand: s.hand });
    if (s.hiddenFrom !== null) s.offstage.push({ start: s.hiddenFrom, end: FOREVER });
    const keys = [...s.keys].sort((x, y) => x.time - y.time);
    const first = keys[0]?.value ?? s.position;
    return {
      ...s.e,
      transform: { ...s.e.transform, position: first },
      tracks: keys.length > 1 ? { position: keys } : {},
      ...(s.held.length ? { held: s.held } : {}),
      ...(s.offstage.length ? { offstage: s.offstage } : {}),
    };
  });

  const people = [...cast.values()].map((a) => a.c);
  const castById = new Map(people.map((c) => [c.id, c]));
  entities = entities.map((e) => castById.get(e.id) ?? e);
  for (const c of people) if (!entities.includes(c)) entities.push(c);
  entities.push(...propEntities);

  let shots = scene.shots.filter((s) => entities.some((e) => e.id === s.cameraId));
  if (settings.autoCamera) {
    const wide = wideCamera(parts, fps);
    const closeUps = new Map([...cast].map(([k, a]) => [k, closeUpCamera(a.c, a.framings, fps)]));
    chooseCoverage(segments, (a, b, t) => distance(at(cast.get(a)!, t), at(cast.get(b)!, t)));
    const special = specialCameras(segments, cast, parts, fps);
    entities.push(wide, ...closeUps.values(), ...special.cameras);
    shots = planShots(segments, wide.id, new Map([...closeUps].map(([k, cam]) => [k, cam.id])), special.bySegment, fps);
  }

  const first = parts[0].setting;
  const settingFields = scriptSetsScene
    ? { world: first.world, light: first.light, weather: first.weather, wind: first.wind, music: first.music ?? 'none', changes }
    : { world: getWorld(scene.world).id };
  return {
    ...project,
    script: settings,
    scene: {
      ...scene,
      ...settingFields,
      entities,
      shots,
      narration,
      duration,
      sounds,
      captions,
      fades,
      subtitles: !!settings.subtitles,
      // Graphics added by hand stay; the script's own are made again.
      graphics: [...(scene.graphics ?? []).filter((g) => !g.fromScript), ...graphics],
    },
  };
}

/** How long a sound effect lasts, in seconds. */
function soundLength(sound: string): number {
  const samples = soundEffectSamples(sound);
  return samples ? samples.length / RATE : 1;
}

function voiceClip(voice: PreparedVoice, line: SpeechLine, start: number, lipSync: boolean): VoiceClip {
  return {
    id: id(),
    assetId: voice.assetId,
    label: line.text,
    start,
    duration: voice.duration,
    volume: voiceStyle(performed(line)).volume,
    lipSync: voice.lipSync,
    lipSyncEnabled: lipSync,
    ...(voice.tts && { tts: voice.tts }),
  };
}
