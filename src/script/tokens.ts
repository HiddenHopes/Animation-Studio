import { SOUND_EFFECTS, findSoundEffect } from '../audio/synth';
import { CHARACTER_LOOKS, matchLook, type CharacterLook } from '../engine/characters';
import { allProps, findProp, propWord } from '../engine/props';
import { LIGHTS, MUSICS, WEATHERS, WINDS, readMusic, readSetting } from '../engine/setting';
import { getWorld, placeWorlds, type WorldDef } from '../engine/worlds';
import { ANIMAL_ACTIONS, SCRIPT_EXPRESSIONS, SCRIPT_MOTIONS, TONE_HELP, resolveDirections } from './directions';
import { GRAPHIC_LABELS, GRAPHIC_OPTION_GROUPS, graphicLabel, readGraphicOption } from './graphicLines';
import { STAGE_POSITIONS, isNarrator, readStageDirection } from './parse';

/*
 * The parts of a script that are picked from a list rather than written freely: who speaks, the
 * place, time, weather and music of a scene, each character's kind, props, sounds and every
 * direction in brackets. The script window lets each be changed by clicking it and choosing from a
 * dropdown. Dialogue, titles and captions are the writer's own words and are left alone.
 */

export type TokenKind =
  | 'speaker'
  | 'place'
  | 'light'
  | 'weather'
  | 'wind'
  | 'music'
  | 'kind'
  | 'prop'
  | 'where'
  | 'sound'
  | 'transition'
  | 'animals'
  | 'pause'
  | 'direction'
  /** The label of a motion graphic line ("Headline"), and an option in its brackets. */
  | 'graphic'
  | 'graphicOption'
  | 'bubbles';

export interface ChoiceGroup {
  title: string;
  choices: string[];
}

export interface ScriptToken {
  /** Offsets of the token in the whole script text. */
  start: number;
  end: number;
  text: string;
  kind: TokenKind;
  /** What it can be changed to, most fitting first. */
  groups: ChoiceGroup[];
  /** A direction in brackets can also be taken out. */
  removable: boolean;
}

const kindOf = (look: CharacterLook) => (look.group === 'Basic' ? 'robot' : look.keywords[0]);
const LOOK_GROUPS = ['People', 'Animals', 'Fantasy', 'Dinosaurs', 'Basic'];
const CAMERA_WORDS = ['close-up', 'wide shot', 'two-shot', 'over the shoulder', 'follow shot', 'zoom in', 'zoom out', 'pan'];
const SCENE_LABELS = new Set(['place', 'scene', 'setting', 'location', 'world']);
const LIGHT_LABELS = new Set(['light', 'time']);
const WEATHER_LABELS = new Set(['weather', 'sky']);
const MUSIC_LABELS = new Set(['music', 'song']);
const CAST_LABELS = new Set(['cast', 'characters']);
const PROP_LABELS = new Set(['props', 'prop', 'objects', 'object', 'items', 'things']);
const FREE_TEXT = new Set(['title', 'caption', 'text', 'card', 'subtitle', 'chapter', 'end']);
const SOUND_LABELS = new Set(['sound', 'sounds', 'sfx', 'noise']);
const TRANSITION_LABELS = new Set(['transition', 'transitions']);

const feelings = (): ChoiceGroup => ({ title: 'Feelings', choices: SCRIPT_EXPRESSIONS.map((e) => e.word) });
const actions = (): ChoiceGroup => ({ title: 'Actions', choices: [...SCRIPT_MOTIONS.map((m) => m.word), ...ANIMAL_ACTIONS.map((a) => a.word)] });
const voice = (): ChoiceGroup => ({ title: 'Voice', choices: [TONE_HELP.whisper[0], TONE_HELP.shout[0], 'slow', 'fast'] });
const cameras = (): ChoiceGroup => ({ title: 'Camera', choices: CAMERA_WORDS });
const sounds = (): ChoiceGroup => ({ title: 'Sounds', choices: SOUND_EFFECTS.map((s) => s.id) });

/** Everything a scene offers to go to, stand at and face. */
interface Context {
  world: WorldDef;
  speakers: string[];
  props: string[];
}

function moves(c: Context): ChoiceGroup {
  return {
    title: 'Moves',
    choices: [
      ...c.speakers.flatMap((n) => [`walk to ${n}`, `run to ${n}`]),
      ...c.world.spots.map((s) => `walk to the ${s.id}`),
      ...c.props.map((p) => `walk to the ${p}`),
      'enter',
      'leave',
      'come closer',
      'step back',
      'step left',
      'step right',
      ...c.speakers.map((n) => `follows ${n}`),
    ],
  };
}

function places(c: Context): ChoiceGroup {
  return {
    title: 'Stand at',
    choices: [
      ...c.world.spots.map((s) => (s.seat ? `sits on the ${s.id}` : `at the ${s.id}`)),
      ...c.world.spots.filter((s) => s.seat).map((s) => `at the ${s.id}`),
      ...STAGE_POSITIONS.map((p) => `at ${p}`),
      ...c.speakers.map((n) => `next to ${n}`),
    ],
  };
}

function facings(c: Context): ChoiceGroup {
  return {
    title: 'Facing',
    choices: [...c.speakers.map((n) => `facing ${n}`), 'facing the camera', ...c.world.spots.map((s) => `facing the ${s.id}`), 'turn around', ...c.speakers.map((n) => `points at ${n}`)],
  };
}

function together(c: Context): ChoiceGroup {
  return { title: 'Together', choices: c.speakers.flatMap((n) => [`hugs ${n}`, `shakes hands with ${n}`, `high-fives ${n}`]) };
}

function propActions(c: Context): ChoiceGroup {
  const reads = (p: string) => ['book', 'letter', 'newspaper'].includes(findProp(p)?.id ?? '');
  return {
    title: 'With props',
    choices: c.props.flatMap((p) => [
      `picks up the ${p}`,
      `puts down the ${p}`,
      ...c.speakers.flatMap((n) => [`gives the ${p} to ${n}`, `throws the ${p} to ${n}`]),
      ...c.world.spots.map((s) => `puts the ${p} on the ${s.id}`),
      ...(reads(p) ? [`reads the ${p}`] : []),
    ]),
  };
}

/** What a direction in brackets is, and the choices for it: its own kind first, then everything else. */
function directionGroups(phrase: string, c: Context): ChoiceGroup[] {
  const p = phrase.toLowerCase().trim();
  const all = [feelings(), actions(), moves(c), places(c), facings(c), together(c), propActions(c), voice(), cameras(), sounds()];
  const pick = (title: string) => [all.find((g) => g.title === title)!, ...all.filter((g) => g.title !== title)];
  const resolved = resolveDirections([p]);
  if (!resolved.unknown.length) {
    if (resolved.expression) return pick('Feelings');
    if (resolved.motion) return pick('Actions');
    if (resolved.tone || resolved.speed !== undefined) return pick('Voice');
  }
  const stage = readStageDirection(p);
  if (stage?.camera) return pick('Camera');
  if (stage?.sound || findSoundEffect(p)) return pick('Sounds');
  if (stage?.prop) return pick('With props');
  if (stage?.interact) return pick('Together');
  if (stage?.move || stage?.follow) return pick('Moves');
  if (stage?.at) return pick('Stand at');
  if (stage?.face) return pick('Facing');
  return all;
}

/** Splits "a, b, c" (starting at `offset` in the script) into trimmed parts with their own offsets. */
function parts(body: string, offset: number): { text: string; start: number; end: number }[] {
  const out: { text: string; start: number; end: number }[] = [];
  let at = 0;
  for (const piece of body.split(',')) {
    const lead = piece.length - piece.trimStart().length;
    const text = piece.trim();
    if (text) out.push({ text, start: offset + at + lead, end: offset + at + lead + text.length });
    at += piece.length + 1;
  }
  return out;
}

const LABELLED = /^([^:()[\]]{1,40}?)\s*:\s?/;
const PAUSE = /^([([])\s*((?:pause|wait)\b[^)\]]*)[)\]]\s*$/i;

/** Every part of the script that can be changed from a list, in order. */
export function scriptTokens(text: string, sceneWorld?: string): ScriptToken[] {
  const tokens: ScriptToken[] = [];
  const rows = text.split('\n');
  // Who speaks anywhere in the script, for speaker and "walk to <name>" choices.
  const speakers: string[] = [];
  for (const row of rows) {
    const m = LABELLED.exec(row.trim());
    if (!m) continue;
    const name = m[1].trim();
    const label = name.toLowerCase().split(/\s+/)[0];
    if (SCENE_LABELS.has(label) || LIGHT_LABELS.has(label) || WEATHER_LABELS.has(label) || MUSIC_LABELS.has(label) || label === 'wind') continue;
    if (CAST_LABELS.has(label)) {
      for (const e of row.slice(row.indexOf(':') + 1).matchAll(/([^,(;]+?)\s*(?:\([^)]*\))?\s*(?:[,;]|$)/g)) {
        const n = e[1].trim().split(/\s+/)[0];
        if (n && !speakers.some((s) => s.toLowerCase() === n.toLowerCase())) speakers.push(n);
      }
      continue;
    }
    if (PROP_LABELS.has(label) || FREE_TEXT.has(label) || SOUND_LABELS.has(label) || TRANSITION_LABELS.has(label) || label === 'animals' || label === 'bubbles' || graphicLabel(name)) continue;
    for (const n of name.split(/\s*(?:,|&|\band\b)\s*/i)) {
      if (n && !isNarrator(n) && n.toLowerCase() !== 'everyone' && !speakers.some((s) => s.toLowerCase() === n.toLowerCase())) speakers.push(n);
    }
  }

  const context: Context = { world: getWorld(sceneWorld), speakers, props: [] };
  let offset = 0;
  for (const row of rows) {
    const rowStart = offset;
    offset += row.length + 1;
    const trimmed = row.trim();
    if (!trimmed || /^(#|\/\/)/.test(trimmed)) continue;
    const indent = row.length - row.trimStart().length;
    const lineStart = rowStart + indent;
    const add = (start: number, end: number, kind: TokenKind, groups: ChoiceGroup[], removable = false) =>
      tokens.push({ start, end, text: text.slice(start, end), kind, groups, removable });

    const pause = PAUSE.exec(trimmed);
    if (pause) {
      const start = lineStart + 1 + (trimmed.slice(1).length - trimmed.slice(1).trimStart().length);
      add(start, start + pause[2].trim().length, 'pause', [{ title: 'Pause', choices: ['pause 0.5', 'pause 1', 'pause 2', 'pause 3', 'pause 5'] }]);
      continue;
    }
    const labelled = LABELLED.exec(trimmed);
    if (!labelled) continue;
    const name = labelled[1].trim();
    const label = name.toLowerCase().split(/\s+/)[0];
    const bodyStart = lineStart + labelled[0].length;
    const body = row.slice(bodyStart - rowStart);

    if (SCENE_LABELS.has(label)) {
      const setting = readSetting(body.toLowerCase());
      context.world = setting.world ?? context.world;
      context.props = [];
      for (const part of parts(body, bodyStart)) {
        const p = part.text.toLowerCase();
        const music = /^(.*?)\s+music$/.exec(p);
        if (music && readMusic(music[1])) {
          add(part.start, part.start + music[1].length, 'music', [{ title: 'Music', choices: MUSICS.map((m) => m.id) }]);
        } else if (LIGHTS.some((l) => l.words.includes(p))) add(part.start, part.end, 'light', [{ title: 'Time of day', choices: LIGHTS.map((l) => l.id) }]);
        else if (WEATHERS.some((w) => w.words.includes(p))) add(part.start, part.end, 'weather', [{ title: 'Weather', choices: WEATHERS.map((w) => w.id) }]);
        else if (WINDS.some((w) => w.words.includes(p))) add(part.start, part.end, 'wind', [{ title: 'Wind', choices: WINDS.map((w) => w.words[0]) }]);
        else if (readSetting(p).world) add(part.start, part.end, 'place', [{ title: 'Places', choices: placeWorlds().map((w) => w.name.toLowerCase()) }]);
      }
      continue;
    }
    const whole = (kind: TokenKind, groups: ChoiceGroup[]) => {
      const lead = body.length - body.trimStart().length;
      const value = body.trim();
      if (value) add(bodyStart + lead, bodyStart + lead + value.length, kind, groups);
    };
    if (LIGHT_LABELS.has(label)) whole('light', [{ title: 'Time of day', choices: LIGHTS.map((l) => l.id) }]);
    else if (WEATHER_LABELS.has(label)) whole('weather', [{ title: 'Weather', choices: WEATHERS.map((w) => w.id) }]);
    else if (label === 'wind') whole('wind', [{ title: 'Wind', choices: WINDS.map((w) => w.words[0]) }]);
    else if (MUSIC_LABELS.has(label)) whole('music', [{ title: 'Music', choices: MUSICS.map((m) => m.id) }]);
    else if (SOUND_LABELS.has(label)) whole('sound', [sounds()]);
    else if (TRANSITION_LABELS.has(label)) whole('transition', [{ title: 'Between scenes', choices: ['fade', 'cut', 'wipe', 'iris', 'slide', 'flash', 'bars'] }]);
    else if (label === 'bubbles' && !body.trim().startsWith('(')) whole('bubbles', [{ title: 'Speech bubbles', choices: ['on', 'off'] }]);
    else if (graphicLabel(name)) {
      // A graphic: its kind can be swapped, and each option in brackets changed or taken out.
      const capital = (w: string) => w[0].toUpperCase() + w.slice(1);
      add(lineStart, lineStart + name.length, 'graphic', [{ title: 'Graphics', choices: GRAPHIC_LABELS.map(capital) }]);
      const close = /\(([^()]*)\)\s*$/.exec(body);
      if (close) {
        for (const part of parts(close[1], bodyStart + close.index + 1)) {
          const option = readGraphicOption(part.text);
          const first = option?.enter ? 'Comes in' : option?.exit ? 'Goes out' : option?.loop ? 'Keeps moving' : option?.x !== undefined || option?.y !== undefined ? 'Where' : option?.scale ? 'Size' : option?.seconds || option?.stay || option?.meanwhile ? 'Timing' : 'Look';
          const groups = [
            ...GRAPHIC_OPTION_GROUPS.filter((g) => g.title === first),
            ...GRAPHIC_OPTION_GROUPS.filter((g) => g.title !== first),
            ...(speakers.length ? [{ title: 'Stays with', choices: speakers.map((n) => `over ${n}`) }] : []),
          ];
          add(part.start, part.end, 'graphicOption', groups, true);
        }
      }
    }
    else if (label === 'animals' && !body.trim().startsWith('(')) whole('animals', [{ title: 'Animals', choices: ['can talk', 'cannot talk'] }]);
    else if (CAST_LABELS.has(label)) {
      // The kind is the first word or two inside each entry's brackets: "Mia (girl, yellow dress)".
      for (const m of body.matchAll(/\(([^)]*)\)/g)) {
        const inner = m[1];
        const first = inner.split(',')[0];
        const lead = first.length - first.trimStart().length;
        const kind = first.trim();
        if (!kind || !matchLook(kind)) continue;
        const start = bodyStart + m.index! + 1 + lead;
        add(start, start + kind.length, 'kind', LOOK_GROUPS.map((g) => ({ title: g === 'Basic' ? 'Other' : g, choices: CHARACTER_LOOKS.filter((l) => l.group === g).map(kindOf) })).filter((g) => g.choices.length));
      }
    } else if (PROP_LABELS.has(label)) {
      for (const m of body.matchAll(/([^,(;]+?)\s*(?:\(([^)]*)\))?\s*(?:[,;]|$)/g)) {
        const item = m[1];
        const def = findProp(item);
        if (!def) continue;
        const itemStart = bodyStart + m.index! + (item.length - item.trimStart().length);
        const lower = item.trim().toLowerCase();
        // Just the prop's word, so a colour in front of it is kept: "red ball".
        const word = [...def.words, def.id].filter((w) => new RegExp(`\\b${w}\\b`).test(lower)).sort((a, b) => b.length - a.length)[0];
        if (word) {
          const at = lower.search(new RegExp(`\\b${word}\\b`));
          add(itemStart + at, itemStart + at + word.length, 'prop', [{ title: 'Props', choices: allProps().map(propWord) }]);
          context.props.push(lower);
        }
        if (m[2] !== undefined) {
          const where = m[2];
          const lead = where.length - where.trimStart().length;
          const open = body.indexOf('(', m.index!);
          const start = bodyStart + open + 1 + lead;
          if (where.trim())
            add(start, start + where.trim().length, 'where', [
              { title: 'Held by', choices: speakers },
              { title: 'Placed at', choices: [...context.world.spots.map((s) => `at the ${s.id}`), ...STAGE_POSITIONS.map((p) => `at ${p}`)] },
            ]);
        }
      }
    } else if (!FREE_TEXT.has(label)) {
      // Someone acting: the speaker, then each direction in brackets (the dialogue itself is theirs).
      add(lineStart, lineStart + name.length, 'speaker', [{ title: 'Who', choices: [...speakers, 'Narrator', ...(speakers.length > 1 ? [`${speakers[0]} and ${speakers[1]}`, 'Everyone'] : [])] }]);
      for (const m of body.matchAll(/\(([^)]*)\)/g)) {
        const inner = m[1];
        if (/^\s*(?:pause|wait)\b/i.test(inner)) continue;
        for (const part of parts(inner, bodyStart + m.index! + 1)) add(part.start, part.end, 'direction', directionGroups(part.text, context), true);
      }
    }
  }
  return tokens;
}

/** The token at a place in the text (a click there), if any. */
export function tokenAt(tokens: ScriptToken[], position: number): ScriptToken | undefined {
  return tokens.find((t) => position >= t.start && position <= t.end);
}

/**
 * The script with a token changed to `value`, and where the caret goes after it. An empty value
 * takes a direction out, with its comma, and the brackets too if nothing is left in them.
 */
export function replaceToken(text: string, token: ScriptToken, value: string): { text: string; caret: number } {
  if (value || !token.removable) {
    return { text: text.slice(0, token.start) + value + text.slice(token.end), caret: token.start + value.length };
  }
  const open = text.lastIndexOf('(', token.start);
  const close = text.indexOf(')', token.end);
  const inside = text.slice(open + 1, close);
  const rest = parts(inside, open + 1).filter((p) => p.start !== token.start);
  if (!rest.length) {
    // Nothing left in the brackets: take them out, and the space before them.
    let from = open;
    while (from > 0 && text[from - 1] === ' ') from--;
    return { text: text.slice(0, from) + text.slice(close + 1), caret: from };
  }
  const joined = rest.map((p) => text.slice(p.start, p.end)).join(', ');
  return { text: text.slice(0, open + 1) + joined + text.slice(close), caret: open + 1 };
}
