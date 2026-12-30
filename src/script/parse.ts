import { SOUND_EFFECTS, findSoundEffect } from '../audio/synth';
import { matchLook } from '../engine/characters';
import { findColor } from '../engine/colors';
import { allProps, findProp, propWord } from '../engine/props';
import { readMusic, readSetting, windFor, type SettingWords } from '../engine/setting';
import type { Expression, Light, Music, Outfit, Setting, Vec3, VoiceTone, Weather, Wind } from '../engine/types';
import { findSpot, getWorld, placeWorlds, type WorldDef, type WorldSpot } from '../engine/worlds';
import { findLibraryModel, modelLookId } from '../library';
import { roleOutfit } from './context';
import { looksLikeTypo, readableRows } from './forgiving';
import { resolveDirections } from './directions';
import { GRAPHIC_TRANSITIONS, graphicLabel, readGraphicLine, readGraphicOption, type GraphicLine } from './graphicLines';
import type { GraphicTransition } from '../engine/types';

export type { GraphicLine } from './graphicLines';

/** Lines spoken by this name have a voice but no body on screen. */
export const NARRATOR = 'narrator';

/** A line starting with one of these words begins a scene, e.g. "Scene: the park at night, rain". */
const SCENE_NAMES = new Set(['place', 'scene', 'setting', 'location', 'world']);
/** Lines that change the weather or time of day from here on, e.g. "Weather: snow". */
const SETTING_NAMES = new Set(['light', 'time', 'weather', 'wind', 'sky', 'music', 'song']);
/** A line listing who is in the story and what they look like: "Cast: Mia (girl), Quackers (duck)". */
const CAST_NAMES = new Set(['cast', 'characters']);
const PROP_NAMES = new Set(['props', 'prop', 'objects', 'object', 'items', 'things']);
const TITLE_NAMES = new Set(['title']);
const CAPTION_NAMES = new Set(['caption', 'text', 'card', 'subtitle', 'chapter']);
const SOUND_NAMES = new Set(['sound', 'sounds', 'sfx', 'noise']);
const TRANSITION_NAMES = new Set(['transition', 'transitions', 'cut', 'fade']);
/** Speakers that mean everyone in the scene at once. */
const EVERYONE = new Set(['everyone', 'all', 'both', 'everybody', 'together', 'all together', 'the group', 'crowd']);
const END = /^(?:the\s+end|end|fin|the\s+end\s*[.!]*)[.!]*$/i;

export type StepDirection = 'left' | 'right' | 'forward' | 'back';

/** Moving about the stage, from stage directions like "(walk to Sam)" or "(leave)". */
export type Move =
  /** `with`: someone who walks along beside them. */
  | { kind: 'to'; target: string; run: boolean; with?: string }
  | { kind: 'enter'; run: boolean }
  | { kind: 'leave'; run: boolean; with?: string }
  | { kind: 'closer'; run: boolean }
  | { kind: 'step'; dir: StepDirection; run: boolean };

/** A shot the line asks for; otherwise the camera is chosen automatically. */
export type CameraWish = 'close' | 'wide' | 'two' | 'shoulder' | 'follow' | 'zoom-in' | 'zoom-out' | 'pan';

/** Doing something with a prop: "(picks up the ball)", "(gives the book to Leo)", "(puts the cup on the table)". */
export interface PropAction {
  action: 'pickup' | 'give' | 'putdown' | 'throw' | 'kick' | 'read';
  /** The prop as the script names it, e.g. "red ball". */
  item: string;
  /** Who it goes to (give, throw, kick). */
  to?: string;
  /** Where it is put (putdown), e.g. "table". */
  on?: string;
}

/** Something two characters do together. */
export interface Interaction {
  kind: 'hug' | 'handshake' | 'high-five';
  /** Who with; empty means whoever they are talking to. */
  target: string;
}

/** What a character does on a line, spoken or not. */
interface Acting {
  lineNo: number;
  speaker: string;
  motion?: string;
  expression?: Expression;
  speed: number;
  move?: Move;
  /** Someone or something to face, or a direction like "left" or "camera", from "(facing Sam)". */
  face?: string;
  /** Where the character stands, from "(at the bench)": its start in a scene, else a walk there. */
  at?: string;
  camera?: CameraWish;
  prop?: PropAction;
  interact?: Interaction;
  /** Someone to follow wherever they go: "(follows Mia)". */
  follow?: string;
  /** A sound effect heard as the line starts. */
  sound?: string;
  tone?: VoiceTone;
  /** Happens at the same time as the line before instead of after it. */
  meanwhile?: boolean;
  /** The words also show in a comic speech or thought bubble over the speaker. */
  bubble?: 'speech' | 'thought';
}

export interface SpeechLine extends Acting {
  kind: 'speech';
  text: string;
}

/** A character acting without speaking: "Mia: (walk to the pond, sad)". */
export interface ActionLine extends Acting {
  kind: 'action';
}

export interface PauseLine {
  kind: 'pause';
  lineNo: number;
  seconds: number;
}

/** The start of a scene: where it happens, and when and in what weather if given. */
export interface PlaceLine {
  kind: 'place';
  lineNo: number;
  world: string;
  light?: Light;
  weather?: Weather;
  wind?: Wind;
  music?: Music;
}

/** A change of time of day, weather or music in the middle of a scene, e.g. "Weather: rain". */
export interface SettingLine {
  kind: 'setting';
  lineNo: number;
  light?: Light;
  weather?: Weather;
  wind?: Wind;
  music?: Music;
}

/** What a "Cast:" line asks for, keyed by lower-case name. */
export interface CastLine {
  kind: 'cast';
  lineNo: number;
  looks: Record<string, string>;
  /** Everyone named on the line, as written. */
  names?: string[];
  /** Main colour (top, dress or fur) and other clothes. */
  outfits: Record<string, CastOutfit>;
  /** Voice pitch from "high voice" or "deep voice". */
  pitches: Record<string, number>;
}

export interface CastOutfit extends Outfit {
  color?: string;
}

/** An object on stage: "ball (at the bench)", "umbrella (Mia)". */
export interface PropItem {
  /** As the script names it, lower case: "red ball". */
  name: string;
  prop: string;
  color?: string;
  /** Where it starts: a spot, a place on stage, or a character who holds it. */
  where?: string;
}

export interface PropsLine {
  kind: 'props';
  lineNo: number;
  items: PropItem[];
}

/** A title card, a caption over the picture, or the end card. */
export interface CardLine {
  kind: 'title' | 'caption' | 'end';
  lineNo: number;
  text: string;
}

/** A sound effect on its own line: "Sound: thunder". */
export interface SoundLine {
  kind: 'sound';
  lineNo: number;
  sound: string;
}

/** How the following scenes change: a fade through black, a straight cut, or a graphic wipe, iris… */
export interface TransitionLine {
  kind: 'transition';
  lineNo: number;
  style: 'fade' | 'cut' | GraphicTransition;
}

/** "Bubbles: on": from here on, what characters say also shows in comic speech bubbles. */
export interface BubblesLine {
  kind: 'bubbles';
  lineNo: number;
  on: boolean;
}

export type ScriptLine =
  | SpeechLine
  | ActionLine
  | PauseLine
  | PlaceLine
  | SettingLine
  | CastLine
  | PropsLine
  | CardLine
  | SoundLine
  | TransitionLine
  | GraphicLine
  | BubblesLine;
export type ActingLine = SpeechLine | ActionLine;

export const isActing = (l: ScriptLine): l is ActingLine => l.kind === 'speech' || l.kind === 'action';

/** Everything a bracketed direction can say besides a gesture or a face. */
export interface StageDirection {
  move?: Move;
  face?: string;
  at?: string;
  camera?: CameraWish;
  motion?: string;
  prop?: PropAction;
  interact?: Interaction;
  follow?: string;
  sound?: string;
  meanwhile?: boolean;
  bubble?: 'speech' | 'thought';
}

const MOVE_VERB = '(walk|walks|run|runs|go|goes|move|moves|step|steps|come|comes|head|heads|hurry|hurries|rush|rushes|wander|wanders|walking|running|going|moving)';
const MOVE_TO = new RegExp(`^${MOVE_VERB}\\s+(?:over\\s+|back\\s+|up\\s+|across\\s+)?(?:to|towards?|into|up to|over to|onto)\\s+(?:the\\s+|a\\s+)?(.+)$`);
const ENTER = /^(enter|enters|entering|come in|comes in|arrive|arrives|walk in|walks in|run in|runs in|rush in|rushes in)$/;
const LEAVE = /^(leave|leaves|leaving|exit|exits|walk away|walks away|walk off|walks off|run away|runs away|go away|goes away|walk out|walks out|run off|runs off|run out|runs out)$/;
const CLOSER = /^(come closer|comes closer|step closer|steps closer|move closer|moves closer|walk closer|walks closer|approach|approaches)$/;
const STEP = new RegExp(`^${MOVE_VERB}\\s+(left|right|forward|forwards|back|backward|backwards)$`);
const AT = /^(?:at|by|near|next to|beside|on|in|(?:stands?|standing|starts?|starting|is|waits?|waiting|sits?|sitting|sat)\s+(?:at|by|near|next to|beside|on|in))\s+(?:the\s+|a\s+)?(.+)$/;
const SITTING = /^(sits?|sitting|sat)\b/;
const FACE = /^(?:turns? to|turns? towards?|turning to|turns?|looks? at|looking at|looks? towards?|faces?|facing|talks? to|talking to|speaks? to|says? to|points? at|pointing at|points? to|waves? at|waves? to|waving at|to)\s+(?:the\s+)?(.+)$/;
const POINTING = /^point/;
const WAVING = /^wav/;
const CAMERAS: [RegExp, CameraWish][] = [
  [/^(?:close-?up|close up|closeup|close shot)$/, 'close'],
  [/^(?:wide|wide shot|long shot|establishing shot)$/, 'wide'],
  [/^(?:two[- ]?shot|2[- ]?shot|two shot)$/, 'two'],
  [/^(?:over[- ]the[- ]shoulder(?: shot)?|ots|shoulder shot)$/, 'shoulder'],
  [/^(?:follow shot|tracking shot|follow cam|camera follows(?: (?:her|him|them))?|tracking)$/, 'follow'],
  [/^(?:zoom in|zooms in|slow zoom|push in|zoom)$/, 'zoom-in'],
  [/^(?:zoom out|zooms out|pull back|pull out)$/, 'zoom-out'],
  [/^(?:pan|pans|pan across|camera pans|pan left|pan right|pan to (?:her|him|them))$/, 'pan'],
];
const RUNNING = /^(run|runs|running|rush|rushes|hurry|hurries)\b/;
const MEANWHILE = /^(?:meanwhile|at the same time|same time|simultaneously|together|all together|in unison)$/;
const ART = '(?:the\\s+|a\\s+|an\\s+|his\\s+|her\\s+|their\\s+|its\\s+|my\\s+|some\\s+)?';
const PICK_UP = new RegExp(`^(?:picks? up|picking up|takes?|taking|grabs?|grabbing|lifts?|lifting|collects?|gets?|holds?|holding|carries|carry|carrying|picks?)\\s+${ART}(.+?)(?:\\s+up)?$`);
const GIVE_TO = new RegExp(`^(?:gives?|giving|hands?|handing|passes?|passing|offers?|offering|shows?|showing)\\s+${ART}(.+?)\\s+to\\s+(.+)$`);
const GIVE_WHO = new RegExp(`^(?:gives?|giving|hands?|handing|passes?|passing|offers?|offering|shows?|showing)\\s+(\\S+)\\s+${ART}(.+)$`);
const PUT_DOWN = new RegExp(
  `^(?:puts?|putting|places?|placing|sets?|setting|drops?|dropping|lays?|laying)\\s+(?:down\\s+)?${ART}(.+?)(?:\\s+(?:down|away))?(?:\\s+(?:on|onto|in|into|by|near|at|under|beside)\\s+(?:the\\s+|a\\s+)?(.+))?$`,
);
const THROW = new RegExp(`^(?:throws?|throwing|tosses?|tossing)\\s+${ART}(.+?)(?:\\s+(?:to|at|towards?)\\s+(.+))?$`);
const KICK = new RegExp(`^(?:kicks?|kicking)\\s+${ART}(.+?)(?:\\s+(?:to|at|towards?)\\s+(.+))?$`);
const READ = new RegExp(`^(?:reads?|reading|looks? at|opens?|opening)\\s+${ART}(.+)$`);
const HUG = /^(?:hugs?|hugging|embraces?|embracing|cuddles?)\s+(.+)$/;
const GIVE_A = /^(?:gives?|giving)\s+(.+?)\s+(?:a|a big)\s+(hug|high five|high-five|handshake)$/;
const HANDSHAKE = /^(?:shakes? hands with|shaking hands with|shake hands with)\s+(.+)$/;
const HIGH_FIVE = /^(?:high[- ]?fives?|high[- ]?fiving)\s+(.+)$/;
const TOGETHER_ALONE = /^(hugs?|hugging|high[- ]?fives?|high five|shakes? hands|shake hands)$/;
const FOLLOW = /^(?:follows?|following)\s+(.+)$/;
const SOUND = /^(?:sound|sfx|sound effect|noise)\s*:?\s*(.+)$/;

/** The kind of interaction a word names. */
function interactionKind(word: string): Interaction['kind'] {
  return /hug/.test(word) ? 'hug' : /hand/.test(word) ? 'handshake' : 'high-five';
}

/** "Picks up the ball", "gives the book to Leo", "puts the cup on the table": what is done with which prop. */
function readPropAction(p: string): PropAction | undefined {
  const giveTo = GIVE_TO.exec(p);
  if (giveTo && findProp(giveTo[1])) return { action: 'give', item: giveTo[1], to: giveTo[2] };
  const giveWho = GIVE_WHO.exec(p);
  if (giveWho && findProp(giveWho[2]) && !findProp(giveWho[1])) return { action: 'give', item: giveWho[2], to: giveWho[1] };
  const put = PUT_DOWN.exec(p);
  if (put && findProp(put[1])) return { action: 'putdown', item: put[1], ...(put[2] && { on: put[2] }) };
  const thrown = THROW.exec(p);
  if (thrown && findProp(thrown[1])) return { action: 'throw', item: thrown[1], ...(thrown[2] && { to: thrown[2] }) };
  const kick = KICK.exec(p);
  if (kick && findProp(kick[1])) return { action: 'kick', item: kick[1], ...(kick[2] && { to: kick[2] }) };
  const read = READ.exec(p);
  if (read && findProp(read[1])) return { action: 'read', item: read[1] };
  const pick = PICK_UP.exec(p);
  if (pick && findProp(pick[1])) return { action: 'pickup', item: pick[1] };
  return undefined;
}

/** Reads a direction about moving, standing, facing or the camera, such as "walk to the bench" or "facing Sam". */
export function readStageDirection(phrase: string): StageDirection | null {
  const p = phrase.toLowerCase().trim().replace(/\s+/g, ' ');
  const run = RUNNING.test(p);
  if (ENTER.test(p)) return { move: { kind: 'enter', run } };
  if (LEAVE.test(p)) return { move: { kind: 'leave', run } };
  const leaveWith = /^(.+?)\s+(?:with|together with)\s+(.+)$/.exec(p);
  if (leaveWith && LEAVE.test(leaveWith[1])) return { move: { kind: 'leave', run, with: leaveWith[2] } };
  if (CLOSER.test(p)) return { move: { kind: 'closer', run } };
  const step = STEP.exec(p);
  if (step) {
    const d = step[2];
    const dir: StepDirection = d.startsWith('forward') ? 'forward' : d.startsWith('back') ? 'back' : (d as StepDirection);
    return { move: { kind: 'step', dir, run } };
  }
  const withFirst = new RegExp(`^${MOVE_VERB}\\s+(?:along\\s+)?with\\s+(.+?)\\s+(?:to|towards?|into|over to|up to)\\s+(?:the\\s+|a\\s+)?(.+)$`).exec(p);
  if (withFirst) return { move: { kind: 'to', target: withFirst[3].trim(), run, with: withFirst[2].trim() } };
  const to = MOVE_TO.exec(p);
  if (to) {
    const [target, companion] = to[2].trim().split(/\s+(?:with|together with|along with)\s+/);
    return { move: { kind: 'to', target: target.trim(), run, ...(companion && { with: companion.trim() }) } };
  }
  const camera = CAMERAS.find(([pattern]) => pattern.test(p));
  if (camera) return { camera: camera[1] };
  if (MEANWHILE.test(p)) return { meanwhile: true };
  if (/^(?:in |with |as )?(?:an? )?(?:thought bubble|thought cloud|thinking bubble)$/.test(p)) return { bubble: 'thought' };
  if (/^(?:in |with |as )?(?:an? )?(?:speech |comic )?bubble$/.test(p)) return { bubble: 'speech' };
  const giveA = GIVE_A.exec(p);
  if (giveA) return { interact: { kind: interactionKind(giveA[2]), target: giveA[1] } };
  for (const [pattern, kind] of [
    [HUG, 'hug'],
    [HANDSHAKE, 'handshake'],
    [HIGH_FIVE, 'high-five'],
  ] as const) {
    const m = pattern.exec(p);
    if (m) return { interact: { kind, target: m[1].replace(/^(?:the\s+)/, '').trim() } };
  }
  if (TOGETHER_ALONE.test(p)) return { interact: { kind: interactionKind(p), target: '' } };
  const follow = FOLLOW.exec(p);
  if (follow) return { follow: follow[1].trim() };
  const prop = readPropAction(p);
  if (prop) return { prop };
  const sound = SOUND.exec(p);
  if (sound) {
    const effect = findSoundEffect(sound[1]);
    return effect ? { sound: effect.id } : null;
  }
  const at = AT.exec(p);
  if (at) return { at: at[1].trim(), ...(SITTING.test(p) && { motion: 'sit' }) };
  const face = FACE.exec(p);
  if (face) {
    return { face: face[1].trim(), ...(POINTING.test(p) && { motion: 'point' }), ...(WAVING.test(p) && { motion: 'wave' }) };
  }
  return null;
}

export type Target =
  | { kind: 'character'; key: string }
  | { kind: 'spot'; spot: WorldSpot }
  /** A place on the stage, like "left" or "the middle". */
  | { kind: 'point'; position: Vec3 }
  /** A direction to face, in degrees (0 faces the audience). */
  | { kind: 'heading'; yaw: number }
  | { kind: 'around' };

const plain = (text: string) => ` ${text.toLowerCase().replace(/'s\b/g, '').replace(/[^a-z0-9.-]+/g, ' ').trim()} `;

/** Where on the stage words like "left", "far right", "front" or "the middle" are. */
export const STAGE_POSITIONS = ['left', 'right', 'center', 'front', 'back', 'far left', 'far right', 'front left', 'back right'];

function stagePoint(words: string): Vec3 | undefined {
  const xz = /\bx\s*=?\s*(-?\d+(?:\.\d+)?)\s+z\s*=?\s*(-?\d+(?:\.\d+)?)\b/.exec(words);
  if (xz) return [parseFloat(xz[1]), 0, parseFloat(xz[2])];
  const has = (w: string) => words.includes(` ${w} `);
  let x: number | undefined;
  let z: number | undefined;
  if (has('far left')) x = -3.6;
  else if (has('left')) x = -1.8;
  else if (has('far right')) x = 3.6;
  else if (has('right')) x = 1.8;
  if (has('center') || has('centre') || has('middle')) x ??= 0;
  if (has('front') || has('forward') || has('foreground')) z = 1.5;
  else if (has('back') || has('behind') || has('rear') || has('background')) z = -1.8;
  if (x === undefined && z === undefined) return undefined;
  return [x ?? 0, 0, z ?? 0];
}

/** Directions to face, by the words a script may use. */
const HEADINGS: [string, number][] = [
  ['camera', 0],
  ['audience', 0],
  ['viewers', 0],
  ['viewer', 0],
  ['us', 0],
  ['front', 0],
  ['forward', 0],
  ['away', 180],
  ['back', 180],
  ['backwards', 180],
  ['left', -90],
  ['right', 90],
];

/**
 * Who or what a direction like "walk to the bench", "at left" or "facing Sam" points at: someone
 * in the script, a spot of the world, a place on the stage, or (for facing) a direction.
 */
export function resolveTarget(target: string, speakers: string[], world: WorldDef, facing = false): Target | undefined {
  const words = plain(target);
  const who = speakers.find((s) => words.includes(plain(s)));
  if (who) return { kind: 'character', key: who.toLowerCase() };
  const spot = findSpot(world, target);
  if (spot) return { kind: 'spot', spot };
  if (facing) {
    if (words.includes(' around ')) return { kind: 'around' };
    const heading = HEADINGS.find(([w]) => words.includes(` ${w} `));
    if (heading) return { kind: 'heading', yaw: heading[1] };
  }
  const point = stagePoint(words);
  return point ? { kind: 'point', position: point } : undefined;
}

/** The world a script opens in: its first "Scene:" line, else the scene's current world. */
export function scriptWorld(lines: ScriptLine[], fallback?: string): WorldDef {
  const place = lines.find((l): l is PlaceLine => l.kind === 'place');
  return getWorld(place?.world ?? fallback);
}

/** Each scene of a script with its setting, in order; empty if the script names no place. */
export function scriptScenes(lines: ScriptLine[]): { lineNo: number; setting: Setting }[] {
  const scenes: { lineNo: number; setting: Setting }[] = [];
  let current: Setting | undefined;
  let acted = false;
  for (const line of lines) {
    if (line.kind === 'place') {
      current = sceneSetting(line, current);
      scenes.push({ lineNo: line.lineNo, setting: current });
      acted = false;
    } else if (line.kind === 'setting' && current && !acted) {
      current = { ...current, ...settingPatch(line) };
      scenes[scenes.length - 1].setting = current;
    } else if (isActing(line)) {
      acted = true;
    }
  }
  return scenes;
}

/** The setting a "Scene:" line starts: what it says, else the previous scene's light and weather. */
export function sceneSetting(line: PlaceLine, previous?: Setting): Setting {
  const weather = line.weather ?? previous?.weather ?? 'clear';
  return {
    world: line.world,
    light: line.light ?? previous?.light ?? 'day',
    weather,
    wind: line.wind ?? (line.weather ? windFor(weather) : (previous?.wind ?? windFor(weather))),
    music: line.music ?? previous?.music ?? 'none',
  };
}

/** What a "Weather:" or "Light:" line changes. */
export function settingPatch(line: SettingLine): Partial<Setting> {
  return {
    ...(line.light && { light: line.light }),
    ...(line.weather && { weather: line.weather, wind: line.wind ?? windFor(line.weather) }),
    ...(line.wind && { wind: line.wind }),
    ...(line.music && { music: line.music }),
  };
}

/** Looks named on the script's "Cast:" lines, keyed by lower-case name. */
export function scriptLooks(lines: ScriptLine[]): Record<string, string> {
  return Object.assign({}, ...lines.filter((l): l is CastLine => l.kind === 'cast').map((l) => l.looks));
}

/** Clothes and voices from the script's "Cast:" lines, keyed by lower-case name. */
export function scriptCast(lines: ScriptLine[]): { outfits: Record<string, CastOutfit>; pitches: Record<string, number> } {
  const cast = lines.filter((l): l is CastLine => l.kind === 'cast');
  return {
    outfits: Object.assign({}, ...cast.map((l) => l.outfits)),
    pitches: Object.assign({}, ...cast.map((l) => l.pitches)),
  };
}

export interface ScriptProblem {
  lineNo: number;
  message: string;
}

const COMMENT = /^(#|\/\/)/;
const PAUSE = /^[([]\s*(?:pause|wait)\s*(\d+(?:\.\d+)?)?\s*(?:s|sec|seconds?)?\s*[)\]]$/i;
const SPEECH = /^([^:()[\]]{1,40}):\s*(.*)$/;
const DIRECTIONS = /\(([^()]*)\)\s*$/;

/** Words before a colon that start a label line (Scene:, Cast:…), not a character's line. */
const isLabelWord = (word: string) =>
  SCENE_NAMES.has(word) || SETTING_NAMES.has(word) || CAST_NAMES.has(word) || PROP_NAMES.has(word) || TITLE_NAMES.has(word) ||
  CAPTION_NAMES.has(word) || SOUND_NAMES.has(word) || TRANSITION_NAMES.has(word) || word === 'animals' || word === 'end';

export const isNarrator = (speaker: string) => speaker.trim().toLowerCase() === NARRATOR;

const placeList = () => placeWorlds().map((w) => w.name.toLowerCase()).join(', ');
const settingWords = (s: SettingWords) => ({
  ...(s.light && { light: s.light }),
  ...(s.weather && { weather: s.weather }),
  ...(s.wind && { wind: s.wind }),
});

/** "Mia (girl), Leo (boy), Quackers the duck" → name and description of each, in order. */
function castEntries(text: string): { name: string; description: string }[] {
  const entries: { name: string; description: string }[] = [];
  for (const m of text.matchAll(/([^,(;]+?)\s*(?:\(([^)]*)\))?\s*(?:[,;]|$)/g)) {
    let name = m[1].trim();
    let description = m[2] ?? '';
    const split = /^(.+?)\s+(?:the|a|an|-|–|—|is a|is an)\s+(.+)$/i.exec(name);
    if (!description && split) {
      name = split[1].trim();
      description = split[2];
    }
    if (name) entries.push({ name, description });
  }
  return entries;
}

const TOPS = 'dress|skirt|gown|shirt|t-shirt|tshirt|top|sweater|jumper|hoodie|blouse|uniform|cardigan|vest|fur|feathers|onesie|robe|apron';
const BOTTOMS = 'trousers|pants|jeans|shorts|leggings';
const HAIR_STYLES: [RegExp, NonNullable<Outfit['hairStyle']>][] = [
  [/\b(ponytail|pony tail)\b/, 'ponytail'],
  [/\b(bob|bobbed hair|bob cut)\b/, 'bob'],
  [/\b(long hair)\b/, 'long'],
  [/\b(short hair)\b/, 'short'],
  [/\b(afro)\b/, 'afro'],
  [/\b(mohawk|mohican)\b/, 'mohawk'],
  [/\b(spiky|spiked) hair\b|\bspiky\b/, 'spiky'],
  [/\b(buzz ?cut|crew ?cut|shaved head|buzzed)\b/, 'buzz'],
  [/\b(a braid|one braid|single braid|long braid|plait)\b/, 'braid'],
  [/\b(curly)\b/, 'curly'],
  [/\b(bun)\b/, 'bun'],
  [/\b(pigtails|braids|plaits)\b/, 'pigtails'],
  [/\b(bald)\b/, 'balding'],
];

/** The clothes a cast description asks for: "red dress, short curly hair, glasses" and so on. */
export function readOutfit(description: string): CastOutfit {
  const d = description.toLowerCase();
  const outfit: CastOutfit = {};
  const colourBefore = (words: string) => {
    const m = new RegExp(`((?:[a-z]+\\s+){1,2})(?:${words})\\b`).exec(d);
    return m ? findColor(m[1]) : undefined;
  };
  const top = new RegExp(`\\b(${TOPS})\\b`).exec(d);
  if (top) {
    outfit.color = colourBefore(top[1].replace('-', '\\-'));
    if (/dress|skirt|gown/.test(top[1])) outfit.skirt = true;
  }
  const bottom = new RegExp(`\\b(${BOTTOMS})\\b`).exec(d);
  if (bottom) {
    outfit.bottom = colourBefore(bottom[1]) ?? (bottom[1] === 'jeans' ? '#3d5a8a' : undefined);
    if (bottom[1] === 'shorts') outfit.shorts = true;
    else outfit.skirt = false;
    if (!outfit.bottom) delete outfit.bottom;
  }
  const shoes = colourBefore('shoes|boots|sneakers|trainers|sandals');
  if (shoes) outfit.shoes = shoes;
  // Hats, from the most particular words to the plain ones.
  const HATS: [RegExp, NonNullable<Outfit['hatStyle']>, string][] = [
    [/\b(top hat)\b/, 'tophat', '#222226'],
    [/\b(cowboy hat|stetson)\b/, 'cowboy', '#8a5a34'],
    [/\b(sun ?hat|straw hat)\b/, 'sunhat', '#e9d49a'],
    [/\b(beanie|woolly hat|wooly hat|bobble hat)\b/, 'beanie', '#c8423b'],
    [/\b(beret)\b/, 'beret', '#2b2b30'],
    [/\b(crown|tiara)\b/, 'crown', '#e6c75a'],
    [/\b(hard ?hat|helmet)\b/, 'hardhat', '#f2c94c'],
    [/\b(headband)\b/, 'headband', '#e8556b'],
    [/\b(hair ?bow|bow in (?:her|his|their) hair)\b/, 'bow', '#f06a9b'],
    [/\b(cap|baseball cap|hat)\b/, 'cap', '#c8423b'],
  ];
  for (const [pattern, style, colour] of HATS) {
    const m = pattern.exec(d);
    if (!m) continue;
    outfit.hat = colourBefore(m[1]) ?? colour;
    if (style !== 'cap') outfit.hatStyle = style;
    break;
  }
  const jacket = /\b(jacket|coat|blazer|suit|raincoat|overcoat)\b/.exec(d);
  if (jacket) outfit.jacket = colourBefore(jacket[1]) ?? (jacket[1] === 'raincoat' ? '#e8c22e' : '#2b2f45');
  const tie = /\b(bow ?tie|tie|necktie)\b/.exec(d);
  if (tie) {
    outfit.tie = colourBefore(tie[1]) ?? '#b3263a';
    if (tie[1].startsWith('bow')) outfit.tieStyle = 'bowtie';
  }
  const worn: [RegExp, 'scarf' | 'cape' | 'gloves' | 'necklace' | 'earrings' | 'backpack' | 'belt', string][] = [
    [/\b(scarf|muffler)\b/, 'scarf', '#c8423b'],
    [/\b(cape|cloak)\b/, 'cape', '#8a2be2'],
    [/\b(gloves|mittens)\b/, 'gloves', '#3a3a40'],
    [/\b(necklace|pendant|chain)\b/, 'necklace', '#e3b341'],
    [/\b(earrings)\b/, 'earrings', '#e3b341'],
    [/\b(backpack|rucksack|school ?bag)\b/, 'backpack', '#e8a33a'],
    [/\b(belt)\b/, 'belt', '#3a2a20'],
  ];
  for (const [pattern, key, colour] of worn) {
    const m = pattern.exec(d);
    if (m) outfit[key] = colourBefore(m[1]) ?? colour;
  }
  if (/\bboots\b/.test(d)) outfit.boots = true;
  if (/\blong sleeves?\b|\blong-sleeved\b/.test(d)) outfit.sleeves = 'long';
  else if (/\bshort sleeves?\b|\bshort-sleeved\b/.test(d)) outfit.sleeves = 'short';
  if (/\bcollar\b/.test(d)) outfit.collar = true;
  const stache = /\b(handlebar|pencil)?\s*(moustache|mustache)\b/.exec(d);
  if (stache) {
    outfit.mustache = colourBefore(stache[2]) ?? '#4a3626';
    if (stache[1]) outfit.mustacheStyle = stache[1] as 'handlebar' | 'pencil';
  }
  const hair = /((?:[a-z]+\s+){1,3})hair\b/.exec(d);
  if (hair) {
    const colour = findColor(hair[1]);
    if (colour) outfit.hair = colour;
  }
  for (const [pattern, style] of HAIR_STYLES) if (pattern.test(d)) outfit.hairStyle ??= style;
  if (/\b(glasses|spectacles)\b/.test(d)) outfit.glasses = true;
  if (/\bbeard\b/.test(d)) outfit.beard = colourBefore('beard') ?? '#8a8d93';
  if (/\bgoatee\b/.test(d)) {
    outfit.beard = colourBefore('goatee') ?? '#4a3626';
    outfit.beardStyle = 'goatee';
  } else if (/\bstubble\b/.test(d)) {
    outfit.beard = '#3a2a20';
    outfit.beardStyle = 'stubble';
  }
  // An animal or a plain colour word: "black cat", "a white duck".
  if (!outfit.color && !top) {
    const plain = findColor(d.replace(/(?:[a-z]+\s+){0,2}(?:hair|shoes|boots|cap|hat|beanie|beret|crown|beard|goatee|moustache|mustache|trousers|pants|jeans|shorts|jacket|coat|blazer|suit|raincoat|tie|scarf|muffler|cape|cloak|gloves|mittens|necklace|earrings|backpack|rucksack|belt|headband|bow)\b/g, ''));
    if (plain) outfit.color = plain;
  }
  return outfit;
}

/** "high voice", "deep voice": how much higher or lower someone speaks. */
export function readPitch(description: string): number | undefined {
  const d = description.toLowerCase();
  if (/\b(squeaky|very high|tiny) voice\b/.test(d)) return 1.2;
  if (/\b(high|high-pitched|light) voice\b/.test(d)) return 1.1;
  if (/\b(very deep|booming|very low) voice\b/.test(d)) return 0.84;
  if (/\b(deep|low|gruff|rough) voice\b/.test(d)) return 0.9;
  return undefined;
}

/** A role's clothes under what the cast line says: a hat, tie or hair it names replaces the role's own. */
function dressForRole(role: Outfit, said: CastOutfit): CastOutfit {
  const out: CastOutfit = { ...role, ...said };
  if (said.hat !== undefined && said.hatStyle === undefined) delete out.hatStyle;
  if (said.tie !== undefined && said.tieStyle === undefined) delete out.tieStyle;
  return out;
}

function readCast(text: string): Omit<CastLine, 'kind' | 'lineNo'> {
  const line: Omit<CastLine, 'kind' | 'lineNo'> = { looks: {}, names: [], outfits: {}, pitches: {} };
  for (const { name, description } of castEntries(text)) {
    const key = name.toLowerCase();
    line.names!.push(name);
    // The user's own imported models first: "Buddy (Shiba)" is the Shiba they imported.
    const mine = findLibraryModel(description) ?? findLibraryModel(name);
    const look = mine ? modelLookId(mine.assetId) : matchLook(description) ?? matchLook(name, false);
    if (look) line.looks[key] = look;
    const outfit = dressForRole(roleOutfit(`${name} ${description}`), readOutfit(description));
    if (Object.keys(outfit).length) line.outfits[key] = outfit;
    const pitch = readPitch(description);
    if (pitch) line.pitches[key] = pitch;
  }
  return line;
}

/** "ball (at the bench), red umbrella (Mia)" → the props, what they are and where they start. */
function readProps(text: string): { items: PropItem[]; unknown: string[] } {
  const items: PropItem[] = [];
  const unknown: string[] = [];
  for (const { name, description } of castEntries(text)) {
    const def = findProp(name);
    if (!def) {
      unknown.push(name);
      continue;
    }
    const color = findColor(name);
    const where = description
      .replace(/^(?:held by|in|carried by|with|at|on|by|near|next to|beside|under)\s+/i, '')
      .replace(/^(?:the|a)\s+/i, '')
      .replace(/'s hands?$/i, '')
      .trim();
    items.push({ name: name.toLowerCase().replace(/^(?:a|an|the|some)\s+/, ''), prop: def.id, ...(color && { color }), ...(where && { where }) });
  }
  return { items, unknown };
}

/** Names in "Mia and Leo", "Mia, Leo & Sam"; one name if it is not a group. */
function groupNames(speaker: string): string[] {
  return speaker
    .split(/\s*(?:,|&|\+|\band\b)\s*/i)
    .map((n) => n.trim())
    .filter(Boolean);
}

/**
 * Reads a play-style script:
 *
 *   Title: The Lost Duck
 *   Cast: Alex (boy, red shirt), Duck (duck)
 *   Props: ball (at the bench)
 *   Scene: park, morning, sunny, happy music
 *   Alex: (at the bench, facing Duck)
 *   Alex: Hello everyone! (happy, wave)
 *   Alex: (picks up the ball)
 *   Sound: thunder
 *   (pause 2)
 *   Caption: Later that day...
 *   Narrator: The sun came out again.
 *   The End
 *
 * Lines that cannot be read are reported and skipped, so one typo does not stop a build.
 */
export function parseScript(text: string, sceneWorld?: string): { lines: ScriptLine[]; problems: ScriptProblem[] } {
  const lines: ScriptLine[] = [];
  const problems: ScriptProblem[] = [];
  let world = sceneWorld;
  /** Who has acted in the current scene, for "Everyone:" lines. */
  let inScene: string[] = [];

  // Typed in many ways (screenplay, chat, document); each line is first put in the one form read below.
  readableRows(text, isLabelWord).forEach(({ lineNo, line }) => {
    if (!line || COMMENT.test(line)) return;

    const pause = PAUSE.exec(line);
    if (pause) {
      lines.push({ kind: 'pause', lineNo, seconds: pause[1] ? parseFloat(pause[1]) : 1 });
      return;
    }
    if (END.test(line.replace(/[*_]/g, ''))) {
      lines.push({ kind: 'end', lineNo, text: 'The End' });
      return;
    }

    const speech = SPEECH.exec(line);
    if (!speech) {
      problems.push({ lineNo, message: 'Start the line with a name and a colon, like “Alex: Hello!”' });
      return;
    }
    const speaker = speech[1].trim();
    let body = speech[2].trim();
    const lower = speaker.toLowerCase();
    const label = lower.split(/\s+/)[0];

    if (SCENE_NAMES.has(label)) {
      const found = readSetting(body);
      const music = /\bmusic\b/i.test(body) ? readMusic(body.replace(/^.*?([^,]*\bmusic\b[^,]*).*$/i, '$1')) : undefined;
      const sameAsBefore = !found.world && (found.light || found.weather || found.wind || music) && world;
      if (!found.world && !sameAsBefore) {
        problems.push({ lineNo, message: `I don’t have a place like “${body}”. Places: ${placeList()}.` });
        return;
      }
      world = found.world?.id ?? world!;
      inScene = [];
      lines.push({ kind: 'place', lineNo, world, ...settingWords(found), ...(music && { music }) });
      return;
    }
    if (SETTING_NAMES.has(label)) {
      const found =
        label === 'music' || label === 'song'
          ? { ...(readMusic(body) && { music: readMusic(body) }) }
          : { ...settingWords(readSetting(body)), ...(/\bmusic\b/i.test(body) && readMusic(body) ? { music: readMusic(body) } : {}) };
      if (!Object.keys(found).length) {
        problems.push({
          lineNo,
          message:
            label === 'music' || label === 'song'
              ? `“${body}” is not a kind of music I know. Try happy, calm, sad, tense, mysterious, adventure, funny or none.`
              : `“${body}” is not a time of day or weather I know. Try morning, day, evening, night; clear, cloudy, rain, storm, snow, fog; calm, breeze, windy.`,
        });
        return;
      }
      lines.push({ kind: 'setting', lineNo, ...found });
      return;
    }
    // "Animals: can talk" or "Animals: cannot talk" (read by scriptAnimalsTalk).
    if (label === 'animals' && !body.startsWith('(')) return;
    if (CAST_NAMES.has(label)) {
      lines.push({ kind: 'cast', lineNo, ...readCast(body) });
      return;
    }
    if (PROP_NAMES.has(label)) {
      const { items, unknown } = readProps(body);
      for (const name of unknown) problems.push({ lineNo, message: `I don’t have a prop like “${name}”, so it was left out. Props: ${PROP_LIST()}.` });
      if (items.length) lines.push({ kind: 'props', lineNo, items });
      return;
    }
    // "Headline: Big News! (pop)", "Lower third: Mia - Baker", "Background: blue": motion graphics.
    // (Before captions, so "Caption box:" is the graphic, while "Caption:" stays a caption.)
    if (graphicLabel(lower)) {
      lines.push(readGraphicLine(lower, body, lineNo));
      return;
    }
    // "Caption: Later (bottom, fade)": options a graphic would take make it a caption box graphic.
    const captionOptions = CAPTION_NAMES.has(label) ? /\(([^()]*)\)\s*$/.exec(body) : null;
    if (captionOptions && captionOptions[1].split(/[,;]/).every((w) => !w.trim() || readGraphicOption(w))) {
      lines.push(readGraphicLine('caption box', body, lineNo));
      return;
    }
    if (TITLE_NAMES.has(label) || CAPTION_NAMES.has(label)) {
      const text = body.replace(/^["“](.*)["”]$/, '$1').trim();
      if (text) lines.push({ kind: TITLE_NAMES.has(label) ? 'title' : 'caption', lineNo, text });
      return;
    }
    if (label === 'end' && !body.startsWith('(')) {
      lines.push({ kind: 'end', lineNo, text: body || 'The End' });
      return;
    }
    if (SOUND_NAMES.has(label)) {
      const effect = findSoundEffect(body);
      if (effect) lines.push({ kind: 'sound', lineNo, sound: effect.id });
      else problems.push({ lineNo, message: `I don’t have a sound like “${body}”. Sounds: ${SOUND_LIST()}.` });
      return;
    }
    if (TRANSITION_NAMES.has(label)) {
      const style = body.toLowerCase().replace(/[.!]+$/, '').replace(/\s+(?:transition|wipe)$/, (m) => (m.includes('wipe') ? ' wipe' : '')).trim();
      const graphic = GRAPHIC_TRANSITIONS[style] ?? GRAPHIC_TRANSITIONS[style.split(' ')[0]];
      if (graphic) {
        lines.push({ kind: 'transition', lineNo, style: graphic });
        return;
      }
      if (/^(fade|fades|fade out|fade in|fade to black|dissolve|cut|cuts|hard cut|cut to)\b/i.test(body)) {
        lines.push({ kind: 'transition', lineNo, style: /cut/i.test(body) ? 'cut' : 'fade' });
        return;
      }
    }
    // "Bubbles: on": what everyone says also shows in speech bubbles.
    if (/^(?:speech |comic )?bubbles$/.test(lower) && !body.startsWith('(')) {
      lines.push({ kind: 'bubbles', lineNo, on: !/\b(?:off|no|none|stop|never|without)\b/i.test(body) });
      return;
    }


    let words: string[] = [];
    const directions = DIRECTIONS.exec(body);
    if (directions) {
      words = directions[1].split(/[,;]/).map((w) => w.trim()).filter(Boolean);
      body = body.slice(0, directions.index).trim();
    }

    const acting: Omit<Acting, 'lineNo' | 'speaker' | 'speed'> = {};
    const gestures: string[] = [];
    for (const word of words) {
      const stage = readStageDirection(word);
      if (!stage) {
        gestures.push(word);
        continue;
      }
      if (stage.move) acting.move = stage.move;
      if (stage.face) acting.face = stage.face;
      if (stage.at) acting.at = stage.at;
      if (stage.camera) acting.camera = stage.camera;
      if (stage.motion) acting.motion ??= stage.motion;
      if (stage.prop) {
        // "picks up the apple, gives the apple to Bruno": giving (throwing, reading…) picks it up first anyway.
        const same = acting.prop && findProp(acting.prop.item)?.id === findProp(stage.prop.item)?.id;
        if (!acting.prop || (same && acting.prop.action === 'pickup')) acting.prop = stage.prop;
        else if (!(same && stage.prop.action === 'pickup')) {
          problems.push({ lineNo, message: `Only one prop action fits on a line, so “${word}” was ignored. Put it on its own line.` });
        }
      }
      if (stage.interact) acting.interact ??= stage.interact;
      if (stage.follow) acting.follow = stage.follow;
      if (stage.sound) acting.sound ??= stage.sound;
      if (stage.meanwhile) acting.meanwhile = true;
      if (stage.bubble) acting.bubble = stage.bubble;
    }
    // "waves happily", "smiling and waving": a phrase the app does not know is read word by word,
    // keeping the words it does know.
    const readable = gestures.flatMap((g) => {
      if (!resolveDirections([g]).unknown.length || findSoundEffect(g)) return [g];
      const known = g
        .toLowerCase()
        .split(/[\s-]+/)
        .map((w) => w.replace(/[^a-z']/g, ''))
        .filter((w) => w.length > 2 && !resolveDirections([w]).unknown.length);
      return known.length ? known : [g];
    });
    const resolved = resolveDirections(readable);
    for (const word of resolved.unknown) {
      // "(knocks on the door)", "(phone rings)": a sound effect.
      const effect = findSoundEffect(word);
      if (effect) acting.sound ??= effect.id;
      else problems.push({ lineNo, message: `“${word}” is not a direction I know, so it was ignored.` });
    }
    const common = {
      lineNo,
      speaker,
      ...acting,
      motion: resolved.motion ?? acting.motion,
      expression: resolved.expression,
      speed: resolved.speed ?? 1,
      ...(resolved.tone && { tone: resolved.tone }),
    };
    if (!common.motion) delete common.motion;
    if (!common.expression) delete common.expression;

    let made: ActingLine | undefined;
    if (body) {
      made = { kind: 'speech', text: body, ...common };
    } else if (common.motion || common.expression || common.move || common.face || common.at || common.prop || common.interact || common.follow || common.sound) {
      made = { kind: 'action', ...common };
    } else {
      problems.push({ lineNo, message: `${speaker} has nothing to say or do on this line.` });
      return;
    }

    // "Mia and Leo: Hooray!" or "Everyone: (cheer)": each says or does it, all at the same time.
    const everyone = EVERYONE.has(lower);
    const names = everyone ? inScene : groupNames(speaker);
    if (everyone && !names.length) {
      problems.push({ lineNo, message: `Nobody is in the scene yet for “${speaker}” to mean.` });
      return;
    }
    if (names.length > 1 || everyone) {
      names.forEach((name, k) => {
        const copy = { ...made!, speaker: name, ...(k > 0 && { meanwhile: true }) };
        // Only the first walks anyone else along, and only one of them makes the sound.
        if (k > 0) delete copy.sound;
        lines.push(copy);
        if (!isNarrator(name) && !inScene.some((n) => n.toLowerCase() === name.toLowerCase())) inScene.push(name);
      });
      return;
    }
    lines.push(made);
    if (!isNarrator(speaker) && !inScene.some((n) => n.toLowerCase() === lower)) inScene.push(speaker);
  });

  checkTargets(lines, problems, sceneWorld);
  checkGraphics(lines, problems);
  checkNames(lines, problems);
  problems.sort((a, b) => a.lineNo - b.lineNo);
  return { lines, problems };
}

/**
 * Warns about a speaker whose name is probably a typo of another ("Maia" for "Mia"): it would quietly
 * become a new character with its own look and voice. Compared with the Cast line's names, or with
 * the other speakers when there is no Cast line (the one who speaks more is taken as the right one).
 */
function checkNames(lines: ScriptLine[], problems: ScriptProblem[]) {
  const cast = new Map<string, string>();
  for (const l of lines) if (l.kind === 'cast') for (const name of l.names ?? []) cast.set(name.toLowerCase(), name);
  const count = new Map<string, { name: string; lines: number; first: number }>();
  for (const l of lines) {
    if (!isActing(l) || isNarrator(l.speaker)) continue;
    const key = l.speaker.toLowerCase();
    const seen = count.get(key);
    if (seen) seen.lines++;
    else count.set(key, { name: l.speaker, lines: 1, first: l.lineNo });
  }
  for (const [key, { name, lines: n, first }] of count) {
    if (cast.has(key)) continue;
    const others = cast.size ? [...cast.values()] : [...count.values()].filter((o) => o.lines > n).map((o) => o.name);
    const like = others.find((o) => looksLikeTypo(name, o));
    if (like) problems.push({ lineNo: first, message: `“${name}” is not ${cast.size ? 'in the cast' : 'anyone else in the script'}: did you mean “${like}”? As written, ${name} is a new character.` });
  }
}

/**
 * Graphic lines: an option word that isn't one may name someone to stay with ("over Mia"); anything
 * else is reported. Someone named who isn't in the script is reported too (unless only guessed).
 */
function checkGraphics(lines: ScriptLine[], problems: ScriptProblem[]) {
  const speakers = speakersOf(lines);
  const someone = (words: string) => {
    const w = plain(words.replace(/^(?:on|over|above|by|near|beside|next to|for|at|pointing at|points at|follows?|following|with)\s+/i, ''));
    return speakers.find((s) => w.includes(plain(s)));
  };
  for (const line of lines) {
    if (line.kind !== 'graphic') continue;
    for (const word of line.unknown) {
      const who = someone(word);
      if (who) {
        line.who = who;
        line.guessed = false;
      } else problems.push({ lineNo: line.lineNo, message: `“${word}” is not something I know for a graphic, so it was ignored.` });
    }
    line.unknown = [];
    if (line.who) {
      const who = someone(line.who);
      if (who) line.who = who;
      else {
        if (!line.guessed) problems.push({ lineNo: line.lineNo, message: `“${line.who}” is not someone in this script, so the graphic stays in one place.` });
        delete line.who;
      }
    }
  }
}

const PROP_LIST = () => allProps().map(propWord).join(', ');
const SOUND_LIST = () => SOUND_EFFECTS.map((s) => s.id).join(', ');

/** Props named in the script, from its "Props:" lines. */
export function scriptProps(lines: ScriptLine[]): PropItem[] {
  return lines.flatMap((l) => (l.kind === 'props' ? l.items : []));
}

/** Drops (and reports) moves and turns towards someone or something that is not in the scene. */
function checkTargets(lines: ScriptLine[], problems: ScriptProblem[], sceneWorld?: string) {
  const speakers = speakersOf(lines);
  let world = getWorld(sceneWorld);
  const unknown = (lineNo: number, target: string, what: string) => {
    const places = world.spots.map((s) => s.id).join(', ');
    problems.push({
      lineNo,
      message: places
        ? `“${target}” is not someone in this script, a spot in the ${world.name.toLowerCase()} (${places}) or a place on stage (left, right, center, front, back), so the ${what} was ignored.`
        : `“${target}” is not someone in this script or a place on stage (left, right, center, front, back), so the ${what} was ignored. Add a scene (e.g. “Scene: park”) to use things like a bench.`,
    });
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.kind === 'place') world = getWorld(line.world);
    if (!isActing(line)) continue;
    if (isNarrator(line.speaker)) {
      if (line.move || line.face || line.at || line.kind === 'action') {
        problems.push({ lineNo: line.lineNo, message: 'The narrator is only a voice, so it cannot move or act.' });
      }
      if (line.kind === 'action') {
        lines.splice(i--, 1);
        continue;
      }
      delete line.move;
      delete line.face;
      delete line.at;
      delete line.prop;
      delete line.interact;
      delete line.follow;
      continue;
    }
    // Walking up to a prop ("walk to the ball") is fine too.
    if (line.move?.kind === 'to' && !resolveTarget(line.move.target, speakers, world) && !findProp(line.move.target)) {
      unknown(line.lineNo, line.move.target, 'move');
      delete line.move;
    }
    if (line.at && !resolveTarget(line.at, speakers, world)) {
      unknown(line.lineNo, line.at, 'position');
      delete line.at;
    }
    // Pointing at or looking at a prop ("points at the apple") turns towards it.
    if (line.face && !resolveTarget(line.face, speakers, world, true) && !findProp(line.face)) {
      unknown(line.lineNo, line.face, 'turn');
      delete line.face;
    }
    const isSomeone = (name: string) => resolveTarget(name, speakers, world)?.kind === 'character';
    if (line.move && 'with' in line.move && line.move.with && !isSomeone(line.move.with)) {
      problems.push({ lineNo: line.lineNo, message: `“${line.move.with}” is not someone in this script, so ${line.speaker} goes alone.` });
      delete line.move.with;
    }
    if (line.follow && !isSomeone(line.follow)) {
      problems.push({ lineNo: line.lineNo, message: `“${line.follow}” is not someone in this script, so there is no one to follow.` });
      delete line.follow;
    }
    if (line.interact?.target && !isSomeone(line.interact.target)) {
      problems.push({ lineNo: line.lineNo, message: `“${line.interact.target}” is not someone in this script, so the ${line.interact.kind.replace('-', ' ')} was ignored.` });
      delete line.interact;
    }
    if (line.prop?.to && !isSomeone(line.prop.to)) {
      if (line.prop.action === 'give') {
        problems.push({ lineNo: line.lineNo, message: `“${line.prop.to}” is not someone in this script, so ${line.speaker} keeps the ${line.prop.item}.` });
        delete line.prop;
      } else {
        delete line.prop.to;
      }
    }
    if (line.kind === 'action' && !(line.motion || line.expression || line.move || line.face || line.at || line.prop || line.interact || line.follow || line.sound)) {
      lines.splice(i--, 1);
    }
  }
}

/**
 * Whether the script lets animals speak like people: "Animals: can talk" or "Animals: cannot talk"
 * (also "talking", "silent", "only make sounds"). Undefined when the script does not say.
 */
export function scriptAnimalsTalk(text: string): boolean | undefined {
  const line = /^\s*animals\s*:\s*([^(\r\n][^\r\n]*)$/im.exec(text);
  if (!line) return undefined;
  const says = line[1].toLowerCase();
  if (/\b(not|cannot|can't|cant|don't|do not|no|never|silent|only)\b/.test(says)) return false;
  return /\b(talk|talks|talking|speak|speaks|speaking|yes|can)\b/.test(says) ? true : undefined;
}

/** Characters in order of first appearance (narrator excluded), with their original spelling. */
export function speakersOf(lines: ScriptLine[]): string[] {
  const seen = new Map<string, string>();
  for (const line of lines) {
    if (isActing(line) && !isNarrator(line.speaker) && !seen.has(line.speaker.toLowerCase())) {
      seen.set(line.speaker.toLowerCase(), line.speaker);
    }
  }
  return [...seen.values()];
}
