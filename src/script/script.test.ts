import { describe, expect, it } from 'vitest';
import type { PreparedVoice } from '../audio/voice';
import { createCharacter, createDefaultProject, createPrimitive } from '../engine/project';
import { evaluateTransform } from '../engine/evaluate';
import { activeCameraId } from '../engine/shots';
import { isOffstage } from '../engine/stage';
import { getWorld } from '../engine/worlds';
import type { CharacterEntity, Project, ScriptSettings } from '../engine/types';
import { guessDirection, resolveDirections } from './directions';
import { parseScript, speakersOf, type SpeechLine } from './parse';
import { castVoices, planScene } from './plan';

describe('parseScript', () => {
  it('reads speech, directions, pauses and comments', () => {
    const { lines, problems } = parseScript(
      ['# a comment', 'Alex: Hello there! (happy, wave)', '', '(pause 2)', 'Sam: Hi. (slow)', '[wait]'].join('\n'),
    );
    expect(problems).toEqual([]);
    expect(lines).toEqual([
      { kind: 'speech', lineNo: 2, speaker: 'Alex', text: 'Hello there!', motion: 'wave', expression: 'happy', speed: 1 },
      { kind: 'pause', lineNo: 4, seconds: 2 },
      { kind: 'speech', lineNo: 5, speaker: 'Sam', text: 'Hi.', motion: undefined, expression: undefined, speed: 0.8 },
      { kind: 'pause', lineNo: 6, seconds: 1 },
    ]);
  });

  it('reports lines it cannot read but keeps the rest', () => {
    const { lines, problems } = parseScript('Hello without a name\nAlex: Hi (wobble)\nSam:');
    expect(lines).toHaveLength(1);
    expect(problems.map((p) => p.lineNo)).toEqual([1, 2, 3]);
  });

  it('keeps colons inside the line', () => {
    const { lines } = parseScript('Alex: The time is 10:30.');
    expect((lines[0] as SpeechLine).text).toBe('The time is 10:30.');
  });

  it('lists speakers once, without the narrator', () => {
    const { lines } = parseScript('Narrator: Once.\nAlex: Hi\nsam: Yo\nALEX: Again\nSam: Bye');
    expect(speakersOf(lines)).toEqual(['Alex', 'sam']);
  });
});

describe('directions', () => {
  it('understands synonyms and motion names', () => {
    expect(resolveDirections(['smiling', 'Shake Head', 'fast'])).toEqual({
      expression: 'happy',
      motion: 'shake-head',
      speed: 1.2,
      unknown: [],
    });
    expect(resolveDirections(['constructor']).unknown).toEqual(['constructor']);
  });

  it('guesses from the dialogue library and common phrases', () => {
    expect(guessDirection('Thank you so much.')).toEqual({ motion: 'bow', expression: 'happy' });
    expect(guessDirection("I don't think so.").motion).toBe('shake-head');
    expect(guessDirection('Hello, Sam!').motion).toBe('wave');
    expect(guessDirection('The report is due next week.')).toEqual({ motion: 'talk' });
  });
});

const voice = (duration: number): PreparedVoice => ({
  assetId: 'asset',
  label: '',
  duration,
  lipSync: { rate: 30, open: [0], shape: ['aa'] },
});

function build(project: Project, text: string, overrides: Partial<ScriptSettings> = {}) {
  const settings: ScriptSettings = { text, voices: {}, autoCamera: true, gap: 'normal', ...overrides };
  const { lines } = parseScript(text);
  const voices = new Map(lines.filter((l): l is SpeechLine => l.kind === 'speech').map((l) => [l, voice(2)]));
  return planScene(project, lines, voices, settings);
}

const emptyProject = (): Project => ({
  version: 1,
  name: 'Test',
  scene: { duration: 5, fps: 30, entities: [], shots: [], narration: [] },
});

const characters = (p: Project) => p.scene.entities.filter((e): e is CharacterEntity => e.kind === 'character');

describe('planScene', () => {
  const script = 'Narrator: Long ago.\nAlex: Hi Sam! (wave)\nSam: Hello Alex.\n(pause 1)\nAlex: Bye!';

  it('creates the cast and lays out the lines one after another', () => {
    const result = build(emptyProject(), script);
    const [alex, sam] = characters(result);
    expect([alex.name, sam.name]).toEqual(['Alex', 'Sam']);
    expect(alex.transform.position[0]).toBeLessThan(sam.transform.position[0]);

    // Lead-in 0.5, each line 2 s, 0.45 s between lines, a 1 s pause, all snapped to 30 fps frames.
    const starts = (clips: { start: number }[]) => clips.map((c) => Math.round(c.start * 30));
    expect(starts(result.scene.narration)).toEqual([15]);
    expect(starts(alex.voices)).toEqual([89, 267]);
    expect(starts(sam.voices)).toEqual([163]);
    expect(result.scene.duration).toBeCloseTo(11.9);
  });

  it('gives each line a gesture on top of a scene-long idle', () => {
    const [alex] = characters(build(emptyProject(), script));
    expect(alex.motions[0]).toMatchObject({ motion: 'idle', start: 0 });
    expect(alex.motions.some((m) => m.motion === 'wave' && m.start === alex.voices[0].start)).toBe(true);
    expect(alex.expressions.some((x) => x.expression === 'happy')).toBe(true);
  });

  it('opens wide, shows a new pair together, then cuts back and forth over the shoulder', () => {
    const result = build(emptyProject(), script);
    const scene = result.scene;
    const name = (t: number) => scene.entities.find((e) => e.id === activeCameraId(scene, t))?.name;
    expect(name(0.1)).toBe('Wide shot');
    expect(name(4)).toBe('Two-shot');
    expect(name(6)).toBe('Over the shoulder');
  });

  it('cuts to a plain close-up when the camera is left to cut by speaker only', () => {
    const result = build(emptyProject(), 'Alex: Hi.\nSam: Oh no, I lost my keys! (sad)');
    const scene = result.scene;
    const name = (t: number) => scene.entities.find((e) => e.id === activeCameraId(scene, t))?.name;
    expect(name(3.5)).toBe('Close-up: Sam');
  });

  it('reuses characters already in the scene and keeps other objects', () => {
    const project = createDefaultProject();
    const box = createPrimitive('box', 'Alex'); // same name as a character, but not one
    project.scene.entities.push(box);
    const before = characters(project).find((c) => c.name === 'Alex')!;
    const result = build(project, 'alex: Hello.', { autoCamera: false });
    const after = characters(result).filter((c) => c.name.toLowerCase() === 'alex');
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(before.id);
    expect(after[0].transform).toEqual(before.transform);
    expect(result.scene.entities).toContain(box);
    expect(result.scene.shots).toEqual(project.scene.shots);
  });

  it('gives new speakers fitting looks and voices, and frames short ones lower', () => {
    const result = build(emptyProject(), 'Duck: Quack! Hello.\nAlex: Hi Duck.\nSam: Hi both.');
    const [duck, alex, sam] = characters(result);
    expect([duck.source, alex.source, sam.source]).toEqual([
      { type: 'look', look: 'duck' },
      { type: 'look', look: 'ben' },
      { type: 'look', look: 'maya' },
    ]);
    expect(duck.ttsVoice).toBe('af_nicole');
    const cam = (name: string) => result.scene.entities.find((e) => e.name === `Close-up: ${name}`)!.transform.position[1];
    expect(cam('Duck')).toBeLessThan(cam('Alex') - 0.4);

    const picked = build(emptyProject(), 'Alex: Hi.', { looks: { alex: 'pelican' } });
    expect(characters(picked)[0].source).toEqual({ type: 'look', look: 'pelican' });
  });

  it('replaces the cameras it placed on an earlier build', () => {
    const once = build(emptyProject(), script);
    const twice = build(once, script);
    const cameras = twice.scene.entities.filter((e) => e.kind === 'camera');
    expect(cameras.map((c) => c.name).sort()).toEqual(['Close-up: Alex', 'Close-up: Sam', 'Over the shoulder', 'Two-shot', 'Wide shot']);
  });
});

describe('places, moves and facing', () => {
  const at = (c: CharacterEntity, t: number) => evaluateTransform(c, t);

  it('reads the place, moves and turns, and reports what it cannot follow', () => {
    const { lines, problems } = parseScript(
      [
        'Place: a sunny park',
        'Alex: Hi! (walk to Sam, wave)',
        'Sam: Hey. (run to the bench)',
        'Sam: Look. (turn to Alex)',
        'Alex: Bye! (leave)',
        'Alex: Back again. (walk to the fridge)',
        'Place: beach',
      ].join('\n'),
    );
    expect(lines[0]).toEqual({ kind: 'place', lineNo: 1, world: 'park', weather: 'clear' });
    expect(lines[1]).toMatchObject({ motion: 'wave', move: { kind: 'to', target: 'sam', run: false } });
    expect(lines[2]).toMatchObject({ move: { kind: 'to', target: 'bench', run: true } });
    expect(lines[3]).toMatchObject({ face: 'alex' });
    expect(lines[4]).toMatchObject({ move: { kind: 'leave' } });
    expect((lines[5] as SpeechLine).move).toBeUndefined();
    expect(lines[6]).toEqual({ kind: 'place', lineNo: 7, world: 'beach' });
    expect(problems.map((p) => p.lineNo)).toEqual([6]);
    expect(problems[0].message).toContain('bench');
  });

  it('walks to people and spots before speaking, and everyone faces the speaker', () => {
    const result = build(emptyProject(), 'Place: park\nAlex: Hi Sam!\nSam: Hello! (walk to Alex)\nAlex: Let us sit. (walk to bench, sit)');
    expect(result.scene.world).toBe('park');
    const [alex, sam] = characters(result);
    const samLine = sam.voices[0].start;
    // Sam walked up to Alex before speaking…
    const samThere = at(sam, samLine).position;
    expect(Math.hypot(samThere[0] - at(alex, samLine).position[0], samThere[2] - at(alex, samLine).position[2])).toBeCloseTo(1.1, 1);
    expect(sam.motions.some((m) => m.motion === 'walk' && m.start < samLine)).toBe(true);
    // …and while Sam talks, both face each other.
    const facing = (from: CharacterEntity, to: CharacterEntity, t: number) => {
      const yaw = (at(from, t).rotation[1] * Math.PI) / 180;
      const d = [at(to, t).position[0] - at(from, t).position[0], at(to, t).position[2] - at(from, t).position[2]];
      return (Math.sin(yaw) * d[0] + Math.cos(yaw) * d[1]) / Math.hypot(d[0], d[1]);
    };
    expect(facing(sam, alex, samLine + 1)).toBeGreaterThan(0.95);
    expect(facing(alex, sam, samLine + 1)).toBeGreaterThan(0.95);
    // Alex sits on the bench, facing the bench's way and only twisting towards Sam.
    const end = at(alex, result.scene.duration);
    expect(end.position).toEqual(getWorld('park').spots.find((s) => s.id === 'bench')!.position);
    expect(Math.abs(end.rotation[1] % 360)).toBeLessThanOrEqual(50.01);
    expect(alex.motions.find((m) => m.motion === 'sit')!.start + alex.motions.find((m) => m.motion === 'sit')!.duration).toBeCloseTo(result.scene.duration);
  });

  it('keeps late arrivals off stage until they enter, and walks leavers off', () => {
    const result = build(emptyProject(), 'Animals: can talk\nAlex: Where is Duck?\nDuck: Here I am! (enter)\nDuck: Bye now. (leave)\nAlex: Bye!');
    const [, duck] = characters(result);
    // Out of the picture, a few metres off, until the entrance starts…
    expect(isOffstage(duck, 0.1)).toBe(true);
    expect(Math.abs(at(duck, 0).position[0])).toBeGreaterThan(4.5);
    expect(Math.abs(at(duck, duck.voices[0].start).position[0])).toBeLessThan(2);
    expect(isOffstage(duck, duck.voices[0].start)).toBe(false);
    // …and gone again once it has walked off.
    expect(Math.abs(at(duck, result.scene.duration).position[0])).toBeGreaterThan(4.5);
    expect(isOffstage(duck, result.scene.duration - 0.01)).toBe(true);
    // The wide shot frames the stage, not the wings.
    const wide = result.scene.entities.find((e) => e.name === 'Wide shot')!;
    expect(Math.abs(wide.transform.position[0])).toBeLessThan(2);
  });

  it('moves a close-up camera to wherever its character is when they speak', () => {
    const result = build(emptyProject(), 'Alex: One.\nSam: Two.\nAlex: Three. (walk to bench)\nSam: Four.', { autoCamera: true });
    expect(result.scene.world).toBe('studio');
    const moved = build(emptyProject(), 'Place: park\nAlex: One.\nSam: Two.\nAlex: Three. (walk to bench)\nSam: Four.');
    const alex = characters(moved)[0];
    const cam = moved.scene.entities.find((e) => e.name === 'Close-up: Alex')!;
    const [first, second] = alex.voices.map((v) => evaluateTransform(cam, v.start).position);
    expect(Math.hypot(second[0] - first[0], second[2] - first[2])).toBeGreaterThan(1);
    expect(result.scene.entities.find((e) => e.name === 'Close-up: Alex')).toBeDefined();
  });
});

describe('castVoices', () => {
  it('prefers the chosen voice, then the character’s, then a varied pool', () => {
    const sam = { ...createCharacter({ type: 'mannequin' }, 'Sam'), ttsVoice: 'bm_lewis' };
    const voices = castVoices(['Alex', 'Sam', 'Kim'], { kim: 'af_sky' }, [sam]);
    expect(voices.sam).toBe('bm_lewis');
    expect(voices.kim).toBe('af_sky');
    expect(voices.alex).toBeDefined();
    expect(voices.narrator).toBeDefined();
  });
});
