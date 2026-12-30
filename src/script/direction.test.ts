import { describe, expect, it } from 'vitest';
import type { PreparedVoice } from '../audio/voice';
import { soundDesignCues } from '../audio/sounddesign';
import { evaluateTransform } from '../engine/evaluate';
import { activeCameraId } from '../engine/shots';
import type { CharacterEntity, PrimitiveEntity, Project, ScriptSettings } from '../engine/types';
import { coldWeatherOutfit, inferProps, propMentioned, roleOutfit } from './context';
import { guessDirection, performed } from './directions';
import { parseScript, scriptCast, type SpeechLine } from './parse';
import { planScene } from './plan';

const voice = (duration: number): PreparedVoice => ({ assetId: 'a', label: '', duration, lipSync: { rate: 30, open: [0], shape: ['aa'] } });

function build(text: string, lengths: Record<string, number> = {}, overrides: Partial<ScriptSettings> = {}) {
  const project: Project = { version: 1, name: 'T', scene: { duration: 5, fps: 30, entities: [], shots: [], narration: [] } };
  const { lines, problems } = parseScript(text);
  const voices = new Map(lines.filter((l): l is SpeechLine => l.kind === 'speech').map((l) => [l, voice(lengths[l.text] ?? 2)]));
  const result = planScene(project, lines, voices, { text, voices: {}, autoCamera: true, gap: 'normal', ...overrides });
  const scene = result.scene;
  const who = (name: string) => scene.entities.find((e): e is CharacterEntity => e.kind === 'character' && e.name === name)!;
  const camera = (t: number) => scene.entities.find((e) => e.id === activeCameraId(scene, t))?.name;
  const voiceStart = (text: string) => scene.entities.flatMap((e) => (e.kind === 'character' ? e.voices : [])).find((v) => v.label === text)!.start;
  return { scene, problems, who, camera, voiceStart };
}

describe('the director: camera coverage', () => {
  it('pushes in slowly on a big emotional line, and only once in a while', () => {
    const text = 'Mia: (at left)\nLeo: (at right)\nMia: Hi Leo.\nLeo: My dog ran away and I cannot find him anywhere. (sad)\nMia: Oh no, that is terrible news. (surprised)';
    const { camera, voiceStart } = build(text, { 'My dog ran away and I cannot find him anywhere.': 4, 'Oh no, that is terrible news.': 3.5 });
    expect(camera(voiceStart('My dog ran away and I cannot find him anywhere.') + 0.5)).toBe('Zoom shot');
    // A second big moment right after gets a close-up rather than another push-in.
    expect(camera(voiceStart('Oh no, that is terrible news.') + 0.5)).toBe('Close-up: Mia');
  });

  it('follows a long walk across the scene', () => {
    const { camera, who } = build('Mia: (at far left)\nLeo: (at far right)\nLeo: Come over here, Mia. (shouts)\nMia: (walk to the center)\nMia: Hello.');
    const mia = who('Mia');
    const walk = mia.motions.find((m) => m.motion === 'walk' || m.motion === 'run')!;
    expect(walk.duration).toBeGreaterThanOrEqual(3);
    expect(camera(walk.start + walk.duration / 2)).toBe('Follow shot');
  });

  it('keeps shots the script asks for', () => {
    const { camera, voiceStart } = build('Mia: (at left)\nLeo: (at right)\nMia: Hi Leo. (wide shot)\nLeo: Hi Mia. (close-up)');
    expect(camera(voiceStart('Hi Leo.') + 0.5)).toBe('Wide shot');
    expect(camera(voiceStart('Hi Mia.') + 0.5)).toBe('Close-up: Leo');
  });

  it('opens each scene with the wide camera gliding in to its place', () => {
    const { scene } = build('Mia: (at left)\nLeo: (at right)\nMia: Hello there, Leo.\nLeo: Hello, Mia.\nMia: Lovely day.');
    const wide = scene.entities.find((e) => e.name === 'Wide shot')!;
    const start = evaluateTransform(wide, 0).position;
    const settled = evaluateTransform(wide, 4.5).position;
    expect(start[2]).toBeGreaterThan(settled[2] + 0.3);
    expect(start[1]).toBeGreaterThan(settled[1]);
  });
});

describe('the director: blocking and acting', () => {
  it('walks someone over before they chat across the whole stage, but not when they shout', () => {
    const far = build('Mia: (at far left)\nLeo: (at far right)\nMia: How are you today?');
    const mia = far.who('Mia');
    const leo = far.who('Leo');
    const t = far.voiceStart('How are you today?');
    const gap = Math.hypot(evaluateTransform(mia, t).position[0] - evaluateTransform(leo, t).position[0], 0);
    expect(gap).toBeLessThan(3);
    const shout = build('Mia: (at far left)\nLeo: (at far right)\nMia: Leo, over here! (shouts)');
    expect(evaluateTransform(shout.who('Mia'), shout.voiceStart('Leo, over here!') + 0.5).position[0]).toBeCloseTo(-3.6, 1);
  });

  it('reads gestures and feelings from what is said, and lets the feeling colour the voice', () => {
    expect(guessDirection('Watch out!')).toMatchObject({ motion: 'point', expression: 'surprised' });
    expect(guessDirection('Shh, they will hear us.')).toMatchObject({ tone: 'whisper' });
    expect(guessDirection('Haha, that is so funny!').expression).toBe('happy');
    expect(guessDirection('I have an idea!')).toMatchObject({ motion: 'think' });
    expect(guessDirection('Why is the sky blue?')).toMatchObject({ motion: 'shrug' });
    expect(performed({ text: 'Oh no!', speed: 1 })).toMatchObject({ expression: 'surprised' });
    // What the script says wins.
    expect(performed({ text: 'Oh no!', speed: 1, expression: 'happy' as const }).expression).toBe('happy');
  });
});

describe('costume and props department', () => {
  it('dresses people for their role, under what the cast line says', () => {
    expect(roleOutfit('Max the magician')).toMatchObject({ hatStyle: 'tophat', cape: expect.any(String) });
    expect(roleOutfit('Bob, a builder')).toMatchObject({ hatStyle: 'hardhat' });
    expect(roleOutfit('Mia (girl, yellow dress)')).toEqual({});
    const { lines } = parseScript('Cast: Max (man, magician), Bob (man, builder, red cap), Ann (woman, explorer)');
    const { outfits } = scriptCast(lines);
    expect(outfits.max).toMatchObject({ hatStyle: 'tophat' });
    // "red cap" replaces the hard hat.
    expect(outfits.bob.hatStyle).toBeUndefined();
    expect(outfits.bob.hat).toBeDefined();
    expect(outfits.ann).toMatchObject({ hatStyle: 'sunhat', backpack: expect.any(String) });
  });

  it('wraps people up warm when they are only ever in the cold', () => {
    expect(coldWeatherOutfit({}, 0)).toMatchObject({ hatStyle: 'beanie', scarf: expect.any(String), gloves: expect.any(String) });
    expect(coldWeatherOutfit({ hat: '#000', hatStyle: 'tophat' }, 0).hat).toBeUndefined();
    const snow = build('Scene: snowy mountain, day, snow, calm\nMia: (at left)\nLeo: (at right)\nMia: Brr, it is cold!');
    expect(snow.who('Mia').outfit).toMatchObject({ hatStyle: 'beanie' });
    const both = build('Scene: snowy mountain, day, snow, calm\nMia: (at left)\nMia: Brr!\nScene: park, day, clear, calm\nMia: (at left)\nMia: Warm again.');
    expect(both.who('Mia').outfit?.hatStyle).toBeUndefined();
  });

  it('puts a prop in the hands of someone whose words say they have it', () => {
    expect(propMentioned('Look at my new kite!')).toEqual({ word: 'kite', prop: 'kite' });
    expect(propMentioned("Here's a red balloon for you.")).toEqual({ word: 'balloon', prop: 'balloon' });
    expect(propMentioned('That is my card.')).toBeUndefined();
    expect(propMentioned('I like kites.')).toBeUndefined();
    expect(propMentioned('Look at the sky!')).toBeUndefined();
    const { lines } = parseScript('Scene: park, day, clear, calm\nMia: (at left)\nMia: Look at my new kite!\nLeo: Wow.');
    const added = inferProps(lines, () => true).filter((l) => l.kind === 'props');
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ items: [{ prop: 'kite', where: 'Mia' }] });
    // Not twice, and not when the script already placed one.
    const placed = parseScript('Scene: park, day, clear, calm\nProps: kite (at the bench)\nMia: Look at my kite!').lines;
    expect(inferProps(placed, () => true).filter((l) => l.kind === 'props')).toHaveLength(1);
    const { scene, voiceStart } = build('Mia: (at left)\nLeo: (at right)\nMia: Look at my new kite!');
    const kite = scene.entities.find((e): e is PrimitiveEntity => e.kind === 'primitive' && e.prop === 'kite')!;
    expect(kite.held?.[0]).toMatchObject({ start: 0 });
    expect(voiceStart('Look at my new kite!')).toBeGreaterThan(0);
  });
});

describe('sound department', () => {
  it('opens and shuts the door as people come and go indoors, and rustles paper', () => {
    const { scene } = build('Scene: living room, day, clear, calm\nMia: (at left)\nMia: Is anyone home?\nLeo: I am! (enter)\nLeo: Here is a letter for you. (gives the letter to Mia)\nMia: Thanks!\nLeo: Bye! (leave)\nMia: (reads the letter)');
    const sounds = soundDesignCues(scene).map((c) => c.sound);
    expect(sounds).toContain('door:open');
    expect(sounds).toContain('door:close');
    expect(sounds).toContain('paper');
    // Outdoors there is no door.
    const park = build('Mia: (at left)\nMia: Hello?\nLeo: Hi! (enter)').scene;
    expect(soundDesignCues(park).map((c) => c.sound)).not.toContain('door:open');
  });
});
