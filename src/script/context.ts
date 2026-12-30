import { findProp, getProp } from '../engine/props';
import type { Outfit, Setting } from '../engine/types';
import { getWorld } from '../engine/worlds';
import type { PropsLine, ScriptLine } from './parse';

/*
 * What the story itself implies, filled in the way a costume and props department would: a
 * magician gets a top hat and cape, a builder a hard hat, everyone wraps up warm in the snow, and
 * someone who says "here's my kite" is holding one. The script's own words always win.
 */

/** Clothes that go with a role or job, by words in a cast entry's name or description. */
const ROLES: [RegExp, Outfit][] = [
  [/\b(magician|wizard|sorcerer|conjurer|illusionist)\b/, { hat: '#1d1d22', hatStyle: 'tophat', cape: '#4b2a7a' }],
  [/\b(king|emperor)\b/, { hat: '#e1b84a', hatStyle: 'crown', cape: '#a3192e' }],
  [/\b(queen|empress)\b/, { hat: '#e1b84a', hatStyle: 'crown', cape: '#6a2a8a' }],
  [/\b(prince|princess)\b/, { hat: '#e1b84a', hatStyle: 'crown' }],
  [/\b(super ?hero|superhero|hero)\b/, { cape: '#c0262d', boots: true }],
  [/\b(builder|construction worker|engineer on site|worker|plumber|mechanic)\b/, { hat: '#f2c21b', hatStyle: 'hardhat', gloves: '#c8a25a', boots: true }],
  [/\b(cowboy|cowgirl|rancher|sheriff)\b/, { hat: '#8a5a2b', hatStyle: 'cowboy', boots: true, belt: '#5a3a1e' }],
  [/\b(farmer)\b/, { hat: '#c9a66b', hatStyle: 'sunhat', boots: true }],
  [/\b(gardener)\b/, { hat: '#c9a66b', hatStyle: 'sunhat', gloves: '#6b8e23' }],
  [/\b(explorer|adventurer|hiker|tourist|traveller|traveler|camper)\b/, { hat: '#b89b6a', hatStyle: 'sunhat', backpack: '#5d6b3a', boots: true }],
  [/\b(student|pupil|schoolgirl|schoolboy|schoolkid)\b/, { backpack: '#2f6fd6' }],
  [/\b(businessman|businesswoman|boss|manager|lawyer|mayor|banker|president|ceo|director)\b/, { jacket: '#2b2f3a', tie: '#8b1e2b', collar: true }],
  [/\b(groom|butler|waiter)\b/, { jacket: '#1b1c22', tie: '#111111', tieStyle: 'bowtie', collar: true }],
  [/\b(detective|inspector|spy)\b/, { jacket: '#7a6a52', collar: true }],
  [/\b(doctor|scientist|professor|vet|dentist|chemist)\b/, { jacket: '#f1f1ee', collar: true }],
  [/\b(teacher|librarian)\b/, { glasses: true }],
  [/\b(artist|painter)\b/, { hat: '#7a1f2b', hatStyle: 'beret' }],
  [/\b(sailor|captain|pilot|bus driver|driver)\b/, { hat: '#1f2f5a', hatStyle: 'cap' }],
  [/\b(skier|snowboarder|climber)\b/, { hat: '#c0392b', hatStyle: 'beanie', scarf: '#f2f2f2', gloves: '#222222' }],
  [/\b(runner|athlete|player|footballer|tennis player|coach)\b/, { hat: '#ffffff', hatStyle: 'headband', sleeves: 'short' }],
  [/\b(rock ?star|rocker|punk)\b/, { jacket: '#151515', hairStyle: 'spiky' }],
];

/** The clothes a role suggests ("Max the magician", "Bob (man, builder)"); empty when nothing fits. */
export function roleOutfit(text: string): Outfit {
  const words = ` ${text.toLowerCase().replace(/[^a-z ]+/g, ' ')} `;
  const outfit: Outfit = {};
  for (const [pattern, clothes] of ROLES) {
    if (!pattern.test(words)) continue;
    for (const [k, v] of Object.entries(clothes) as [keyof Outfit, Outfit[keyof Outfit]][]) {
      if (outfit[k] === undefined) (outfit as Record<string, unknown>)[k] = v;
    }
  }
  return outfit;
}

/** Whether a setting is cold enough for hats and scarves: the snow world, or snow falling outdoors. */
export function isCold(setting: Pick<Setting, 'world' | 'weather'>): boolean {
  const world = getWorld(setting.world);
  return world.id === 'snow' || (!world.indoor && setting.weather === 'snow');
}

const WOOLLENS = ['#c0392b', '#2f6fd6', '#2e8b57', '#8e44ad', '#e67e22', '#16a085'];

/**
 * Warm clothes for someone who only appears in the cold: a woolly hat, a scarf and gloves, each in
 * one of a few cheerful colours so a group does not look uniform. Nothing they already wear is changed.
 */
export function coldWeatherOutfit(current: Outfit, index: number): Outfit {
  const colour = WOOLLENS[index % WOOLLENS.length];
  const second = WOOLLENS[(index + 3) % WOOLLENS.length];
  const warm: Outfit = {};
  if (current.hat === undefined) {
    warm.hat = colour;
    warm.hatStyle = 'beanie';
  }
  if (current.scarf === undefined) warm.scarf = second;
  if (current.gloves === undefined) warm.gloves = colour;
  if (current.sleeves === undefined && current.jacket === undefined) warm.sleeves = 'long';
  return warm;
}

/** Words that make a spoken mention of a prop mean the speaker has it with them. */
const HAVING =
  /\b(?:my|this|here's|here is|i brought|i've brought|i have brought|i got|i've got|i have|look at|check out|i made|i bought)\s+(?:(?:a|an|my|this|our|some)\s+)?(?:(?:new|little|old|big|lovely|favourite|favorite|shiny|special|magic|lucky|red|blue|green|yellow|orange|purple|pink|brown|black|white|grey|gray|gold|golden)\s+){0,2}([a-z]+(?:\s[a-z]+)?)/g;

/** Prop words too common in speech to mean the object ("my card" maybe, "my note"…). */
const AMBIGUOUS = new Set(['card', 'note', 'tea', 'coffee', 'glass', 'drink', 'lunch', 'toy', 'tool', 'tools', 'box', 'present', 'prize', 'slice', 'paper', 'snack', 'fruit', 'orange', 'brush', 'spring', 'branch', 'lamp', 'torch', 'mobile', 'mike', 'mic', 'bread', 'award', 'medal', 'keys']);

/** The prop a spoken line says the speaker has with them ("Look at my new kite!"), if any. */
export function propMentioned(text: string): { word: string; prop: string } | undefined {
  const lower = text.toLowerCase().replace(/[’']/g, "'");
  for (const m of lower.matchAll(HAVING)) {
    const words = m[1].split(' ');
    // Two-word names first ("ice cream"), then the single word.
    for (const candidate of [words.join(' '), words[0]]) {
      if (AMBIGUOUS.has(candidate)) continue;
      const def = findProp(candidate);
      if (def && def.words.includes(candidate)) return { word: candidate, prop: def.id };
    }
  }
  return undefined;
}

/**
 * Adds a "Props:" entry for each prop a character's own words say they have, so it is in their
 * hands from the start of the scene. Only for people, at most one per character per scene, and
 * never for a prop the scene already places or uses.
 */
export function inferProps(lines: ScriptLine[], isPerson: (speaker: string) => boolean): ScriptLine[] {
  const out = [...lines];
  // Scene boundaries: index of each scene's first line.
  const starts = [0, ...lines.flatMap((l, i) => (l.kind === 'place' ? [i] : []))].filter((v, i, a) => a.indexOf(v) === i);
  const inserts: { at: number; line: PropsLine }[] = [];
  starts.forEach((start, s) => {
    const end = starts[s + 1] ?? lines.length;
    const scene = lines.slice(start, end);
    const known = new Set<string>();
    for (const l of scene) {
      if (l.kind === 'props') for (const item of l.items) known.add(item.prop);
      if ((l.kind === 'speech' || l.kind === 'action') && l.prop) {
        const def = findProp(l.prop.item);
        if (def) known.add(def.id);
      }
    }
    // Props held from earlier scenes travel with their holder: never add a second one.
    for (const l of lines.slice(0, start)) if (l.kind === 'props') for (const item of l.items) known.add(item.prop);
    const given = new Set<string>();
    const items: PropsLine['items'] = [];
    for (const l of scene) {
      if (l.kind !== 'speech' || given.has(l.speaker.toLowerCase()) || !isPerson(l.speaker)) continue;
      const found = propMentioned(l.text);
      if (!found || known.has(found.prop)) continue;
      // Big two-handed things would tie up the speaker for the whole scene.
      if (getProp(found.prop)?.twoHands) continue;
      known.add(found.prop);
      given.add(l.speaker.toLowerCase());
      items.push({ name: found.word, prop: found.prop, where: l.speaker });
    }
    if (items.length) {
      const place = lines[start]?.kind === 'place' ? start + 1 : start;
      inserts.push({ at: place, line: { kind: 'props', lineNo: lines[start]?.lineNo ?? 0, items } });
    }
  });
  for (const { at, line } of inserts.reverse()) out.splice(at, 0, line);
  return out;
}
