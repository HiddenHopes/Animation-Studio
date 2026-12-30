import { describe, expect, it } from 'vitest';
import type { PreparedVoice } from '../audio/voice';
import { evaluateTransform } from '../engine/evaluate';
import { yawTowards } from '../engine/movement';
import { settingAt } from '../engine/setting';
import { worldBlocks } from '../engine/worlds';
import type { CharacterEntity, Project } from '../engine/types';
import { parseScript, type SpeechLine } from './parse';
import { planScene } from './plan';
import * as EXAMPLE from './example';

const EXAMPLES: Record<string, string> = Object.fromEntries(Object.entries(EXAMPLE).filter(([, v]) => typeof v === 'string' && v.includes(':')) as [string, string][]);

const voice = (duration: number): PreparedVoice => ({ assetId: 'a', label: '', duration, lipSync: { rate: 30, open: [0], shape: ['aa'] } });

const angle = (a: number, b: number) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

/** Every line spoken in the scene, and anyone on stage who is not looking where they should. */
function facingProblems(text: string): string[] {
  const project: Project = { version: 1, name: 'T', scene: { duration: 5, fps: 30, entities: [], shots: [], narration: [] } };
  const { lines } = parseScript(text);
  const voices = new Map(lines.filter((l): l is SpeechLine => l.kind === 'speech').map((l) => [l, voice(2)]));
  const { scene } = planScene(project, lines, voices, { text, voices: {}, autoCamera: true, gap: 'normal' });
  const people = scene.entities.filter((e): e is CharacterEntity => e.kind === 'character');
  const there = (c: CharacterEntity, t: number) => !(c.offstage ?? []).some((s) => s.start <= t && t < s.end);
  const problems: string[] = [];
  for (const speaker of people) {
    for (const clip of speaker.voices) {
      for (const t of [clip.start + 0.55, clip.start + clip.duration * 0.6]) {
      const others = people.filter((p) => p !== speaker && there(p, t));
      if (!others.length || !there(speaker, t)) continue;
      const busy = (c: CharacterEntity) => c.motions.some((m) => m.start <= t && t < m.start + m.duration && /walk|run|sit|lie|sleep|dance|jump|swim|read|eat|cook|pick-up|give|throw|hug|look-around/.test(m.motion));
      const me = evaluateTransform(speaker, t);
      const yawTo = (c: CharacterEntity) => yawTowards(me.position, evaluateTransform(c, t).position);
      if (!busy(speaker) && Math.min(...others.map((o) => angle(me.rotation[1], yawTo(o)))) > 50) {
        problems.push(`${speaker.name} says "${clip.label}" at ${t.toFixed(2)} facing ${me.rotation[1].toFixed(0)}°, others at ${others.map((o) => `${o.name} ${yawTo(o).toFixed(0)}°`).join(', ')}`);
      }
      for (const o of others) {
        if (busy(o)) continue;
        const them = evaluateTransform(o, t);
        const want = yawTowards(them.position, me.position);
        if (angle(them.rotation[1], want) > 60) problems.push(`${o.name} listens to "${clip.label}" at ${t.toFixed(2)} facing ${them.rotation[1].toFixed(0)}° not ${want.toFixed(0)}°`);
      }
      const named = others.find((o) => new RegExp(`\\b${o.name}\\b`).test(clip.label));
      if (named && !busy(speaker) && angle(me.rotation[1], yawTo(named)) > 50) problems.push(`${speaker.name} says "${clip.label}" at ${t.toFixed(2)} but faces ${me.rotation[1].toFixed(0)}° not ${named.name} at ${yawTo(named).toFixed(0)}°`);
      }
    }
  }
  // Nobody walks backwards or sideways.
  for (const c of people) {
    for (let t = 0; t < scene.duration; t += 0.1) {
      const a = evaluateTransform(c, t).position;
      const b = evaluateTransform(c, t + 0.1).position;
      const speed = Math.hypot(b[0] - a[0], b[2] - a[2]) / 0.1;
      // Faster than running is a jump to a new scene's place, not a walk.
      if (speed < 0.6 || speed > 6 || !there(c, t)) continue;
      const yaw = evaluateTransform(c, t + 0.05).rotation[1];
      const heading = yawTowards(a, b);
      if (angle(yaw, heading) > 45) problems.push(`${c.name} moves at ${t.toFixed(1)} heading ${heading.toFixed(0)}° but faces ${yaw.toFixed(0)}°`);
    }
  }
  return problems;
}

const SCRIPTS: Record<string, string> = {
  basic: 'Place: park\nMia: (at left)\nLeo: (at right)\nMia: Hi Leo.\nLeo: Hello Mia.\nMia: Nice day.',
  sameSide: 'Place: park\nMia: (at left)\nLeo: (at far left)\nMia: Hi Leo.\nLeo: Hello Mia.',
  walkUp: 'Place: park\nMia: (at far left)\nLeo: (at far right)\nMia: (walks to Leo)\nMia: Hi Leo.\nLeo: Oh, hello.',
  walkPast: 'Place: park\nMia: (at far left)\nLeo: (at right)\nMia: (walk to the far right)\nMia: Over here!\nLeo: What?',
  enter: 'Place: home\nMia: (at center)\nLeo: (enters)\nLeo: I am home.\nMia: Welcome back.',
  sit: 'Place: park\nMia: (sits on the bench)\nLeo: (at left)\nLeo: Can I sit?\nMia: Sure.\nLeo: (sits on the bench)\nLeo: Thanks.\nMia: You are welcome.',
  three: 'Place: park\nMia: (at left)\nLeo: (at right)\nSam: (at center)\nMia: Hi all.\nLeo: Hey.\nSam: Hello, both of you.\nLeo: Sam, look.',
  spot: 'Place: park\nMia: (at left)\nLeo: (at right)\nMia: (walks to the tree)\nMia: Look at this tree.\nLeo: Wow.',
  prop: 'Place: park\nMia: (at left) (holding a ball)\nLeo: (at right)\nMia: Catch! (throws the ball to Leo)\nLeo: Got it.\nMia: Nice.',
  give: 'Place: park\nMia: (at left) (holding a flower)\nLeo: (at right)\nMia: This is for you. (gives the flower to Leo)\nLeo: Thank you.',
  leave: 'Place: park\nMia: (at left)\nLeo: (at right)\nSam: (at center)\nMia: Bye. (leaves)\nLeo: Bye Mia.\nSam: See you.',
  follow: 'Place: park\nMia: (at left)\nLeo: (at right)\nLeo: (follows Mia)\nMia: (walks to the bench)\nMia: Come on.\nLeo: Coming.',
  closer: 'Place: park\nMia: (at far left)\nLeo: (at far right)\nMia: Hello there.\nLeo: Hi.',
  behind: 'Place: park\nMia: (at front)\nLeo: (at back)\nMia: Who is there?\nLeo: Me.',
  picnic: [
    'Title: The Rainy Picnic',
    'Cast: Mia (girl), Leo (boy), Grandpa (grandpa), Biscuit (dog)',
    'Animals: can talk',
    'Scene: park, morning, clear, breeze, happy music',
    'Mia: (at the bench, facing Leo)',
    'Leo: (at left, facing Mia)',
    'Biscuit: (at right, facing Leo)',
    'Props: red ball (Leo), basket (at the bench)',
    'Mia: Leo! Over here! (happy, wave)',
    'Leo: Hi Mia! What are you doing? (walk to Mia)',
    'Mia: A picnic! Catch! (throws the ball to Leo)',
    'Leo: Got it! (happy, two-shot)',
    'Biscuit: Throw it to me! (jump)',
    'Grandpa: There you two are! (enter, wave)',
    'Mia: Grandpa! (hugs Grandpa)',
    'Leo: (meanwhile, picks up the basket)',
    'Mia: Oh no, it is starting to rain! (surprised, zoom in)',
    'Scene: living room, evening, clear, calm, calm music',
    'Props: book (at the table)',
    'Grandpa: (sits on the sofa)',
    'Mia: (at the window, facing Grandpa)',
    'Leo: (at right, facing Grandpa)',
    'Grandpa: Who wants a story? (happy, picks up the book)',
    'Mia and Leo: Me! Me! (jump)',
    'Grandpa: Once upon a time... (whispers, reads the book, close-up)',
    'Mia: I love this story.',
    'Leo: Me too, Grandpa.',
  ].join('\n'),
  ...EXAMPLES,
};

describe('who faces whom while a line is spoken', () => {
  it('speakers look at their listeners and listeners at the speaker', () => {
    const report: string[] = [];
    for (const [name, text] of Object.entries(SCRIPTS)) {
      for (const p of facingProblems(text)) report.push(`${name}: ${p}`);
    }
    expect(report).toEqual([]);
  });
});

describe('nobody walks through anyone or anything', () => {
  it('keeps people and furniture apart on every walk', () => {
    for (const text of [
      'Place: park\nMia: (at far left)\nLeo: (at right)\nMia: (walk to the far right)\nMia: Over here!',
      'Place: park\nMia: (at right)\nLeo: (at center)\nMia: (walk to the pond)\nMia: Ducks!',
      'Place: living room\nMia: (at the window)\nLeo: (at left)\nMia: (walk to the door)\nMia: Bye!',
    ]) {
      const project: Project = { version: 1, name: 'T', scene: { duration: 5, fps: 30, entities: [], shots: [], narration: [] } };
      const { lines } = parseScript(text);
      const voices = new Map(lines.filter((l): l is SpeechLine => l.kind === 'speech').map((l) => [l, voice(2)]));
      const { scene } = planScene(project, lines, voices, { text, voices: {}, autoCamera: true, gap: 'normal' });
      const [mia, leo] = ['Mia', 'Leo'].map((n) => scene.entities.find((e): e is CharacterEntity => e.kind === 'character' && e.name === n)!);
      const blocks = worldBlocks(settingAt(scene, 1).world);
      for (let t = 0; t < scene.duration; t += 1 / 30) {
        const m = evaluateTransform(mia, t).position;
        const l = evaluateTransform(leo, t).position;
        expect(Math.hypot(m[0] - l[0], m[2] - l[2]), `${text} at ${t}`).toBeGreaterThan(0.55);
        for (const [x, z, r] of blocks) expect(Math.hypot(m[0] - x, m[2] - z), `${text}: Mia in [${x}, ${z}] at ${t}`).toBeGreaterThan(r - 0.05);
      }
    }
  });
});
