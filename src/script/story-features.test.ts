import { describe, expect, it } from 'vitest';
import { soundtrackPlan } from '../audio/soundtrack';
import { RATE, SOUND_EFFECTS, ambienceLoop, findSoundEffect, musicLoop, soundEffectSamples } from '../audio/synth';
import { shiftPitch } from '../audio/tts';
import type { PreparedVoice } from '../audio/voice';
import { evaluateTransform } from '../engine/evaluate';
import { fadeAt, subtitleAt } from '../engine/overlay';
import { evaluatePose } from '../engine/pose';
import { findProp } from '../engine/props';
import { activeCameraId } from '../engine/shots';
import { heldAt, isOffstage } from '../engine/stage';
import type { CharacterEntity, PrimitiveEntity, Project, ScriptSettings } from '../engine/types';
import { voiceStyle } from './directions';
import { parseScript, scriptCast, type SpeechLine } from './parse';
import { planScene } from './plan';
import { createDefaultProject, normalizeProject } from '../engine/project';

const voice = (duration: number): PreparedVoice => ({ assetId: 'asset', label: '', duration, lipSync: { rate: 30, open: [0], shape: ['aa'] } });

function build(text: string, overrides: Partial<ScriptSettings> = {}) {
  const project: Project = { version: 1, name: 'Test', scene: { duration: 5, fps: 30, entities: [], shots: [], narration: [] } };
  const settings: ScriptSettings = { text, voices: {}, autoCamera: true, gap: 'normal', ...overrides };
  const { lines, problems } = parseScript(text);
  const voices = new Map(lines.filter((l): l is SpeechLine => l.kind === 'speech').map((l) => [l, voice(2)]));
  return { project: planScene(project, lines, voices, settings), problems };
}

const people = (p: Project) => p.scene.entities.filter((e): e is CharacterEntity => e.kind === 'character');
const props = (p: Project) => p.scene.entities.filter((e): e is PrimitiveEntity => e.kind === 'primitive' && !!e.prop);
const byName = (p: Project, name: string) => people(p).find((c) => c.name === name)!;

describe('script lines for props, cards, sounds and casts', () => {
  it('reads props, prop actions and who holds what', () => {
    const { lines, problems } = parseScript(
      ['Scene: park', 'Props: red ball (Leo), book (at the bench)', 'Leo: Catch! (throws the ball to Mia)', 'Mia: (picks up the book)', 'Mia: Here. (gives the book to Leo)'].join('\n'),
    );
    expect(problems).toEqual([]);
    const propsLine = lines.find((l) => l.kind === 'props');
    expect(propsLine?.kind === 'props' && propsLine.items).toEqual([
      { name: 'red ball', prop: 'ball', color: expect.any(String), where: 'Leo' },
      { name: 'book', prop: 'book', where: 'bench' },
    ]);
    const acting = lines.filter((l): l is SpeechLine => l.kind === 'speech' || l.kind === 'action');
    expect(acting.map((l) => l.prop?.action)).toEqual(['throw', 'pickup', 'give']);
    expect(acting[2].prop?.to?.toLowerCase()).toBe('leo');
  });

  it('reads groups, meanwhile, interactions, sounds and tone', () => {
    const { lines, problems } = parseScript(
      ['Mia: Hi Leo! (hugs Leo)', 'Leo: (meanwhile, follows Mia)', 'Mia and Leo: Hooray! (jump)', 'Mia: Shh. (whispers, knocks on the door)', 'Sound: doorbell'].join('\n'),
    );
    expect(problems).toEqual([]);
    const acting = lines.filter((l): l is SpeechLine => l.kind === 'speech' || l.kind === 'action');
    expect(acting[0].interact).toEqual({ kind: 'hug', target: 'leo' });
    expect(acting[1]).toMatchObject({ meanwhile: true, follow: 'mia' });
    expect(acting.slice(2, 4).map((l) => [l.speaker, l.meanwhile ?? false])).toEqual([
      ['Mia', false],
      ['Leo', true],
    ]);
    expect(acting[4]).toMatchObject({ tone: 'whisper', sound: 'knock' });
    expect(lines.at(-1)).toMatchObject({ kind: 'sound', sound: 'doorbell' });
  });

  it('reads titles, captions, the end, transitions and music', () => {
    const { lines, problems } = parseScript(
      ['Title: The Lost Key', 'Scene: park, happy music', 'Mia: Hi.', 'Caption: Later...', 'Transition: cut', 'Music: sad', 'The End'].join('\n'),
    );
    expect(problems).toEqual([]);
    expect(lines.map((l) => l.kind)).toEqual(['title', 'place', 'speech', 'caption', 'transition', 'setting', 'end']);
    expect(lines[1]).toMatchObject({ music: 'happy' });
    expect(lines[5]).toMatchObject({ music: 'sad' });
  });

  it('reads costumes and voices from the cast line', () => {
    const { lines } = parseScript('Cast: Mia (girl, yellow dress, pigtails, high voice), Sam (man, blue shirt, jeans, glasses, beard, deep voice)\nMia: Hi.');
    const { outfits, pitches } = scriptCast(lines);
    expect(outfits.mia).toMatchObject({ skirt: true, hairStyle: 'pigtails' });
    expect(outfits.mia.color).toBeTruthy();
    expect(outfits.sam).toMatchObject({ glasses: true, bottom: '#3d5a8a' });
    expect(outfits.sam.beard).toBeTruthy();
    expect(pitches).toEqual({ mia: 1.1, sam: 0.9 });
  });

  it('reads hats, jackets, ties, scarves, capes and other things worn from the cast line', () => {
    const { lines } = parseScript(
      'Cast: Ben (man, black top hat, grey suit, red bow tie, handlebar moustache, boots), Ana (woman, blue scarf, purple cape, gold crown, backpack), Joe (man, mohawk, goatee, gloves)\nBen: Hi.',
    );
    const { outfits } = scriptCast(lines);
    expect(outfits.ben).toMatchObject({ hatStyle: 'tophat', tieStyle: 'bowtie', mustacheStyle: 'handlebar', boots: true });
    expect(outfits.ben.jacket).toBeTruthy();
    expect(outfits.ben.hat).toBeTruthy();
    expect(outfits.ana).toMatchObject({ hatStyle: 'crown' });
    expect(outfits.ana.scarf).toBeTruthy();
    expect(outfits.ana.cape).toBeTruthy();
    expect(outfits.ana.backpack).toBeTruthy();
    expect(outfits.joe).toMatchObject({ hairStyle: 'mohawk', beardStyle: 'goatee' });
    expect(outfits.joe.gloves).toBeTruthy();
  });

  it('reads the named camera shots', () => {
    const { lines } = parseScript(['Mia: A (two-shot)', 'Mia: B (over the shoulder)', 'Mia: C (zoom in)', 'Mia: D (zoom out)', 'Mia: E (pan)', 'Mia: F (follow shot)'].join('\n'));
    expect(lines.map((l) => (l.kind === 'speech' ? l.camera : null))).toEqual(['two', 'shoulder', 'zoom-in', 'zoom-out', 'pan', 'follow']);
  });
});

describe('planning a story with props', () => {
  it('hands a prop from one character to another', () => {
    const { project, problems } = build(['Scene: park', 'Props: book (Mia)', 'Mia: (at left)', 'Leo: (at right)', 'Mia: This is for you. (gives the book to Leo)', 'Leo: Thank you!'].join('\n'));
    expect(problems).toEqual([]);
    const [book] = props(project);
    expect(book.prop).toBe('book');
    const mia = byName(project, 'Mia');
    const leo = byName(project, 'Leo');
    expect(heldAt(book, 0.1)?.characterId).toBe(mia.id);
    expect(heldAt(book, project.scene.duration - 0.1)?.characterId).toBe(leo.id);
    expect(mia.motions.some((m) => m.motion === 'give')).toBe(true);
    expect(leo.motions.some((m) => m.motion === 'give')).toBe(true);
    // Mia walked over to hand it.
    expect(Math.abs(evaluateTransform(mia, project.scene.duration).position[0] - evaluateTransform(leo, project.scene.duration).position[0])).toBeLessThan(1.2);
  });

  it('picks up a prop and puts it down somewhere', () => {
    const { project } = build(['Scene: home', 'Props: cup (at left)', 'Mia: (at right)', 'Mia: Tea time. (picks up the cup)', 'Mia: (puts the cup on the table)'].join('\n'));
    const [cup] = props(project);
    const mia = byName(project, 'Mia');
    expect(cup.held).toHaveLength(1);
    expect(cup.held![0].characterId).toBe(mia.id);
    const end = cup.held![0].end;
    // After it is put down it rests on the table, off the ground.
    const rest = evaluateTransform(cup, end + 0.5).position;
    expect(rest[1]).toBeGreaterThan(0.3);
    expect(heldAt(cup, end + 0.5)).toBeUndefined();
  });

  it('throws a ball in an arc to someone who catches it', () => {
    const { project } = build(['Scene: park', 'Props: ball (Leo)', 'Leo: (at left)', 'Mia: (at right)', 'Leo: Catch! (throws the ball to Mia)', 'Mia: Got it!'].join('\n'));
    const [ball] = props(project);
    const [leoHold, miaHold] = ball.held!;
    expect(miaHold.characterId).toBe(byName(project, 'Mia').id);
    const mid = (leoHold.end + miaHold.start) / 2;
    const y = evaluateTransform(ball, mid).position[1];
    expect(y).toBeGreaterThan(1.4);
  });

  it('holds the arm while carrying, but lets a give take it', () => {
    const { project } = build(['Props: ball (Mia)', 'Mia: (at left)', 'Leo: (at right)', 'Mia: Look!', 'Mia: Yours. (gives the ball to Leo)'].join('\n'));
    const mia = byName(project, 'Mia');
    const said = mia.voices[0];
    expect(mia.motions.some((m) => m.motion === 'hold' && m.start <= said.start)).toBe(true);
    // While she talks holding the ball, her gestures leave the right arm in the holding pose.
    const gestures = mia.motions.filter((m) => m.start >= said.start - 0.01 && m.start < said.start + said.duration && m.motion !== 'hold');
    expect(gestures.length).toBeGreaterThan(0);
    const pose = evaluatePose(mia, said.start + 1);
    const still = evaluatePose({ ...mia, motions: mia.motions.filter((m) => !gestures.includes(m)) }, said.start + 1);
    expect(pose.rotations.get('rightUpperArm')!.angleTo(still.rotations.get('rightUpperArm')!)).toBeLessThan(0.01);
  });

  it('hugs, high-fives and follows', () => {
    const { project } = build(['Scene: park', 'Mia: (at left)', 'Leo: (at right)', 'Mia: Leo! (hugs Leo)', 'Leo: (follows Mia)', 'Mia: Come on. (walk to the pond)'].join('\n'));
    const mia = byName(project, 'Mia');
    const leo = byName(project, 'Leo');
    expect(mia.motions.some((m) => m.motion === 'hug')).toBe(true);
    expect(leo.motions.some((m) => m.motion === 'hug')).toBe(true);
    const end = project.scene.duration;
    const gap = Math.hypot(...[0, 2].map((i) => evaluateTransform(mia, end).position[i] - evaluateTransform(leo, end).position[i]));
    expect(gap).toBeLessThan(1.6);
  });

  it('lets listeners nod and echo feelings', () => {
    const { project } = build(['Mia: (at left)', 'Leo: (at right)', 'Mia: I am so happy today! (happy)', 'Leo: Me too.', 'Mia: Really?', 'Leo: Yes, really.'].join('\n'));
    const leo = byName(project, 'Leo');
    expect(leo.motions.some((m) => m.motion === 'nod')).toBe(true);
    expect(leo.expressions.some((e) => e.expression === 'happy' && e.weight < 0.8)).toBe(true);
  });

  it('runs "meanwhile" lines at the same time as the line before', () => {
    const { project } = build(['Mia: (at left)', 'Leo: (at right)', 'Mia: Hello there!', 'Leo: (meanwhile, wave)'].join('\n'));
    const hello = byName(project, 'Mia').voices[0].start;
    const wave = byName(project, 'Leo').motions.find((m) => m.motion === 'wave')!;
    expect(Math.abs(wave.start - hello)).toBeLessThan(0.1);
  });
});

describe('planning titles, sounds, music and cameras', () => {
  const story = [
    'Title: The Storm',
    'Scene: park, morning, happy music',
    'Mia: (at left)',
    'Leo: (at right)',
    'Mia: Hello! (two-shot)',
    'Leo: Hi! (knocks)',
    'Music: tense',
    'Caption: Later...',
    'Scene: beach, night',
    'Mia: Look at the sea. (zoom in)',
    'The End',
  ].join('\n');

  it('adds the title card, captions, the end card and fades', () => {
    const { project, problems } = build(story);
    expect(problems).toEqual([]);
    const { captions = [], duration } = project.scene;
    expect(captions.map((c) => c.kind)).toEqual(['title', 'caption', 'end']);
    expect(captions[0].start).toBe(0);
    // Nobody speaks over the title.
    expect(byName(project, 'Mia').voices[0].start).toBeGreaterThanOrEqual(captions[0].duration);
    const end = captions[2];
    expect(end.start + end.duration).toBeCloseTo(duration, 1);
    // Faded to black at the cut between scenes, and at the end.
    const cut = project.scene.changes!.find((c) => c.world === 'beach')!.start;
    expect(fadeAt(project.scene, cut)).toBeGreaterThan(0.9);
    expect(fadeAt(project.scene, cut + 1)).toBe(0);
    expect(fadeAt(project.scene, end.start)).toBeGreaterThan(0.9);
  });

  it('adds sound effects and music that changes with the story', () => {
    const { project } = build(story);
    expect(project.scene.sounds?.map((s) => s.sound)).toEqual(['knock']);
    expect(project.scene.music).toBe('happy');
    const plan = soundtrackPlan(project.scene);
    expect(plan.music.map((m) => m.mood).sort()).toEqual(['happy', 'tense']);
    expect(plan.effects).toHaveLength(1);
    expect(plan.loops.length).toBeGreaterThan(0);
  });

  it('cuts to a two-shot and a zoom when asked', () => {
    const { project } = build(story);
    const names = (time: number) => project.scene.entities.find((e) => e.id === activeCameraId(project.scene, time))?.name;
    const hello = byName(project, 'Mia').voices[0];
    expect(names(hello.start + 1)).toBe('Two-shot');
    const sea = byName(project, 'Mia').voices[1];
    expect(names(sea.start + 1)).toBe('Zoom shot');
    const zoom = project.scene.entities.find((e) => e.name === 'Zoom shot')!;
    const near = evaluateTransform(zoom, sea.start + 2.5).position;
    const far = evaluateTransform(zoom, sea.start).position;
    const mia = evaluateTransform(byName(project, 'Mia'), sea.start + 1).position;
    expect(Math.hypot(near[0] - mia[0], near[2] - mia[2])).toBeLessThan(Math.hypot(far[0] - mia[0], far[2] - mia[2]));
  });

  it('shows subtitles when asked', () => {
    const { project } = build(story, { subtitles: true });
    expect(project.scene.subtitles).toBe(true);
    const hello = byName(project, 'Mia').voices[0];
    expect(subtitleAt(project.scene, hello.start + 0.5)).toEqual({ speaker: 'Mia', text: 'Hello!' });
  });

  it('dresses the cast and gives them their voices', () => {
    const { project } = build('Cast: Mia (girl, red dress, glasses, high voice)\nMia: Hi.');
    const mia = byName(project, 'Mia');
    expect(mia.outfit).toMatchObject({ skirt: true, glasses: true });
    expect(mia.voicePitch).toBe(1.1);
    expect(isOffstage(mia, 0)).toBe(false);
  });
});

describe('voices', () => {
  it('changes speed, pitch and loudness with feeling and tone', () => {
    expect(voiceStyle({ speed: 1, tone: 'whisper' }).volume).toBeLessThan(0.6);
    expect(voiceStyle({ speed: 1, tone: 'shout' }).volume).toBeGreaterThan(1);
    expect(voiceStyle({ speed: 1, expression: 'sad' }).speed).toBeLessThan(1);
    expect(voiceStyle({ speed: 1 }, 1.2).pitch).toBe(1.2);
  });

  it('shifts pitch by resampling', () => {
    const tone = new Float32Array(1000).map((_, i) => Math.sin(i / 10));
    expect(shiftPitch(tone, 1)).toBe(tone);
    expect(shiftPitch(tone, 2).length).toBe(500);
    expect(shiftPitch(tone, 0.5).length).toBe(2000);
    expect(shiftPitch(tone, 2)[10]).toBeCloseTo(tone[20], 5);
  });
});

describe('sounds', () => {
  const finite = (a: Float32Array) => a.length > 0 && a.every(Number.isFinite) && a.some((v) => v !== 0);

  it('makes every sound effect', () => {
    for (const effect of SOUND_EFFECTS) {
      const samples = soundEffectSamples(effect.id)!;
      expect(finite(samples), effect.id).toBe(true);
      expect(samples.length / RATE, effect.id).toBeLessThan(6);
    }
    expect(findSoundEffect('the phone rings')?.id).toBe('phone');
    expect(findSoundEffect('knocks on the door')?.id).toBe('knock');
  });

  it('makes seamless ambience and music loops', () => {
    for (const id of ['rain', 'birds', 'traffic'] as const) expect(finite(ambienceLoop(id)), id).toBe(true);
    const happy = musicLoop('happy');
    expect(finite(happy)).toBe(true);
    expect(happy.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBeLessThanOrEqual(1);
  });

  it('knows its props', () => {
    expect(findProp('a big red balloon')?.id).toBe('balloon');
    expect(findProp('birthday cake')?.twoHands).toBe(true);
  });
});

describe('dinosaurs in a scene', () => {
  it('stand further apart than people, so big bodies do not overlap', () => {
    const dinos = build('Rex: Hi.\nTrike: Hello.', { looks: { rex: 'trex', trike: 'triceratops' } }).project;
    const kids = build('Mia: Hi.\nLeo: Hello.', { looks: { mia: 'zoe', leo: 'leo' } }).project;
    const gap = (p: Project, a: string, b: string) => Math.abs(byName(p, a).transform.position[0] - byName(p, b).transform.position[0]);
    expect(gap(kids, 'Mia', 'Leo')).toBeCloseTo(1.5, 1);
    expect(gap(dinos, 'Rex', 'Trike')).toBeGreaterThanOrEqual(1.5 + 0.9 + 0.7 - 0.01);
  });

  it('aim close-ups at the head, which is ahead of the feet', () => {
    const p = build('Rex: Hi there, everyone.', { looks: { rex: 'trex' } }).project;
    const rex = byName(p, 'Rex');
    const close = p.scene.entities.find((e) => e.kind === 'camera' && e.name === 'Close-up: Rex');
    expect(close).toBeTruthy();
    // The camera stands well in front of the body, where the snout is, not beside the hips.
    expect(close!.transform.position[2]).toBeGreaterThan(rex.transform.position[2] + 1.6);
  });
});

describe('the starter example', () => {
  it('makes way for the script: no leftover ball, crate or demo cameras', () => {
    const { project } = (() => {
      const start = createDefaultProject();
      const settings: ScriptSettings = { text: 'Mia: Hello!', voices: {}, autoCamera: true, gap: 'normal' };
      const { lines } = parseScript(settings.text);
      const voices = new Map(lines.filter((l): l is SpeechLine => l.kind === 'speech').map((l) => [l, voice(2)]));
      return { project: planScene(start, lines, voices, settings) };
    })();
    const names = project.scene.entities.map((e) => e.name);
    expect(names).not.toContain('Ball');
    expect(names).not.toContain('Crate');
    expect(names).not.toContain('Alex');
    expect(project.scene.entities.some((e) => e.example)).toBe(false);
  });

  it('recognises the example in projects saved before it was marked, and keeps edited pieces', () => {
    const old = createDefaultProject();
    old.scene.entities = old.scene.entities.map(({ example: _e, ...e }) => e as typeof e);
    const marked = normalizeProject(old).scene.entities.filter((e) => e.example).map((e) => e.name);
    expect(marked.sort()).toEqual(['Alex', 'Ball', 'Close-up', 'Crate', 'Wide']);
    const moved = createDefaultProject();
    const crate = moved.scene.entities.find((e) => e.name === 'Crate')!;
    delete crate.example;
    crate.transform.position = [2, 0.5, -3];
    expect(normalizeProject(moved).scene.entities.find((e) => e.name === 'Crate')!.example).toBeUndefined();
  });
});
