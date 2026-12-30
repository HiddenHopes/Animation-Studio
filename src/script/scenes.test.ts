import { describe, expect, it } from 'vitest';
import type { PreparedVoice } from '../audio/voice';
import { evaluateTransform } from '../engine/evaluate';
import { settingAt } from '../engine/setting';
import { activeCameraId } from '../engine/shots';
import { isOffstage } from '../engine/stage';
import type { CharacterEntity, PrimitiveEntity, Project, ScriptSettings } from '../engine/types';
import { getWorld } from '../engine/worlds';
import { parseScript, readStageDirection, resolveTarget, scriptLooks, scriptScenes, type ActionLine, type SpeechLine } from './parse';
import { planScene } from './plan';

const voice = (duration: number): PreparedVoice => ({ assetId: 'a', label: '', duration, lipSync: { rate: 30, open: [0], shape: ['aa'] } });

function build(text: string, overrides: Partial<ScriptSettings> = {}) {
  const project: Project = { version: 1, name: 'T', scene: { duration: 5, fps: 30, entities: [], shots: [], narration: [] } };
  const { lines, problems } = parseScript(text);
  const voices = new Map(lines.filter((l): l is SpeechLine => l.kind === 'speech').map((l) => [l, voice(2)]));
  const result = planScene(project, lines, voices, { text, voices: {}, autoCamera: true, gap: 'normal', ...overrides });
  const cast = result.scene.entities.filter((e): e is CharacterEntity => e.kind === 'character');
  const who = (name: string) => cast.find((c) => c.name === name)!;
  return { result, problems, cast, who };
}

const pos = (c: CharacterEntity, t: number) => evaluateTransform(c, t).position;
const yaw = (c: CharacterEntity, t: number) => ((evaluateTransform(c, t).rotation[1] % 360) + 540) % 360 - 180;
const apart = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[2] - b[2]);
/** How directly `from` faces `to` at time t: 1 is straight at them. */
function facing(from: CharacterEntity, to: number[], t: number) {
  const y = (evaluateTransform(from, t).rotation[1] * Math.PI) / 180;
  const p = pos(from, t);
  const d = [to[0] - p[0], to[2] - p[2]];
  return (Math.sin(y) * d[0] + Math.cos(y) * d[1]) / Math.hypot(d[0], d[1]);
}

describe('reading scenes, cast and directions', () => {
  it('reads directions about moving, standing, facing and the camera', () => {
    expect(readStageDirection('at the bench')).toEqual({ at: 'bench' });
    expect(readStageDirection('sits on the bench')).toEqual({ at: 'bench', motion: 'sit' });
    expect(readStageDirection('next to Mia')).toEqual({ at: 'mia' });
    expect(readStageDirection('facing Leo')).toEqual({ face: 'leo' });
    expect(readStageDirection('turn around')).toEqual({ face: 'around' });
    expect(readStageDirection('points at the board')).toEqual({ face: 'board', motion: 'point' });
    expect(readStageDirection('close-up')).toEqual({ camera: 'close' });
    expect(readStageDirection('wide shot')).toEqual({ camera: 'wide' });
    expect(readStageDirection('walk to the left')?.move).toEqual({ kind: 'to', target: 'left', run: false });
  });

  it('finds people, spots, stage places and directions to face', () => {
    const park = getWorld('park');
    expect(resolveTarget('Mia', ['Mia'], park)).toEqual({ kind: 'character', key: 'mia' });
    expect(resolveTarget('the bench', [], park)?.kind).toBe('spot');
    expect(resolveTarget('far left', [], park)).toEqual({ kind: 'point', position: [-3.6, 0, 0] });
    expect(resolveTarget('front right', [], park)).toEqual({ kind: 'point', position: [1.8, 0, 1.5] });
    expect(resolveTarget('x=2 z=-1', [], park)).toEqual({ kind: 'point', position: [2, 0, -1] });
    expect(resolveTarget('the camera', [], park, true)).toEqual({ kind: 'heading', yaw: 0 });
    expect(resolveTarget('left', [], park, true)).toEqual({ kind: 'heading', yaw: -90 });
    expect(resolveTarget('around', [], park, true)).toEqual({ kind: 'around' });
  });

  it('reads scenes with their time, weather and wind, and later changes of weather', () => {
    const { lines, problems } = parseScript(
      ['Scene 1: the park on a sunny morning', 'Mia: Hi.', 'Weather: rain', 'Scene 2: the beach at night, stormy', 'Leo: Wow.', 'Scene 3: later, snowing'].join('\n'),
    );
    expect(problems).toEqual([]);
    expect(lines[0]).toEqual({ kind: 'place', lineNo: 1, world: 'park', light: 'morning', weather: 'clear' });
    expect(lines[2]).toEqual({ kind: 'setting', lineNo: 3, weather: 'rain' });
    expect(scriptScenes(lines).map((s) => s.setting)).toEqual([
      { world: 'park', light: 'morning', weather: 'clear', wind: 'calm', music: 'none' },
      { world: 'beach', light: 'night', weather: 'storm', wind: 'strong', music: 'none' },
      { world: 'beach', light: 'night', weather: 'snow', wind: 'breeze', music: 'none' },
    ]);
    expect(parseScript('Scene: Atlantis').problems[0].message).toContain('park');
    expect(parseScript('Weather: purple').problems).toHaveLength(1);
  });

  it('reads a cast line and lines where someone acts without speaking', () => {
    const { lines, problems } = parseScript('Cast: Mia (girl), Quackers (duck), Bob the bear, Leo\nMia: (walk to the left, sad)\nLeo:');
    expect(scriptLooks(lines)).toEqual({ mia: 'zoe', quackers: 'duck', bob: 'bear' });
    expect(lines[1]).toMatchObject({ kind: 'action', speaker: 'Mia', expression: 'sad', move: { kind: 'to', target: 'left' } });
    expect(problems.map((p) => p.lineNo)).toEqual([3]);
    expect(parseScript('Narrator: (walk to the left)').problems[0].message).toContain('narrator');
  });
});

describe('building scenes', () => {
  it('places characters where the script says, facing who it says', () => {
    const { who, problems } = build(
      ['Scene: park', 'Mia: (at the bench, facing Leo)', 'Leo: (at left, facing Mia)', 'Duck: (next to Leo)', 'Mia: Hello Leo!', 'Leo: Hi Mia.'].join('\n'),
    );
    expect(problems).toEqual([]);
    const bench = getWorld('park').spots.find((s) => s.id === 'bench')!.position;
    expect(pos(who('Mia'), 0)).toEqual(bench);
    expect(pos(who('Leo'), 0)).toEqual([-1.8, 0, 0]);
    expect(apart(pos(who('Duck'), 0), pos(who('Leo'), 0))).toBeCloseTo(1.1, 1);
    expect(facing(who('Mia'), pos(who('Leo'), 0), 0)).toBeGreaterThan(0.99);
    expect(facing(who('Leo'), pos(who('Mia'), 0), 0)).toBeGreaterThan(0.99);
  });

  it('never puts two characters on the same place', () => {
    const { who, result } = build(
      ['Scene: park', 'Mia: Let us sit. (walk to the bench, sit)', 'Leo: Me too! (walk to the bench, sit)', 'Duck: And me! (run to the bench)', 'Zoe: Wait. (walk to Mia)'].join('\n'),
    );
    const end = result.scene.duration;
    const spots = ['Mia', 'Leo', 'Duck', 'Zoe'].map((n) => pos(who(n), end));
    for (let i = 0; i < spots.length; i++) {
      for (let j = i + 1; j < spots.length; j++) expect(apart(spots[i], spots[j])).toBeGreaterThanOrEqual(0.64);
    }
    // The two who sat share the bench, side by side.
    const bench = getWorld('park').spots.find((s) => s.id === 'bench')!.position;
    expect(apart(spots[0], bench)).toBeLessThan(0.01);
    expect(Math.abs(spots[1][2] - bench[2])).toBeLessThan(0.01);
  });

  it('keeps people seated until they get up, twisting towards whoever speaks', () => {
    const { who } = build(['Scene: park', 'Mia: (sits on the bench)', 'Leo: Hi Mia! (at right)', 'Mia: Hi!', 'Leo: Come here.', 'Mia: Okay. (walk to Leo)'].join('\n'));
    const mia = who('Mia');
    const sit = mia.motions.find((m) => m.motion === 'sit')!;
    expect(sit.start).toBe(0);
    const walk = mia.motions.find((m) => m.motion === 'walk')!;
    expect(sit.start + sit.duration).toBeCloseTo(walk.start, 3);
    // While seated she turns towards Leo, but no more than 50° from the bench's way.
    const t = who('Leo').voices[1].start + 0.6;
    expect(Math.abs(yaw(mia, t))).toBeLessThanOrEqual(50.01);
    expect(Math.abs(yaw(mia, t))).toBeGreaterThan(20);
  });

  it('turns to things and directions it is told to face', () => {
    const { who } = build(['Scene: classroom', 'Mia: Look at this! (points at the board)', 'Mia: Hello everyone. (facing the camera)', 'Mia: Hmm. (turn around)'].join('\n'));
    const mia = who('Mia');
    const board = getWorld('classroom').spots.find((s) => s.id === 'board')!.position;
    expect(facing(mia, board, mia.voices[0].start + 0.5)).toBeGreaterThan(0.99);
    expect(mia.motions.some((m) => m.motion === 'point')).toBe(true);
    expect(Math.abs(yaw(mia, mia.voices[1].start + 0.5))).toBeLessThan(1);
    expect(Math.abs(yaw(mia, mia.voices[2].start + 0.5))).toBeCloseTo(180, 0);
  });

  it('points at a prop, and picks it up and hands it over in one line', () => {
    // From a script another AI app wrote.
    const { who, problems, result } = build(
      [
        'Animals: can talk',
        'Cast: Alex (man, blue shirt), Bruno (bear, red scarf)',
        'Scene: park, day, clear, breeze, funny music',
        'Alex: (at front, facing the camera)',
        'Bruno: (at right, facing Alex)',
        'Props: red apple (at the bench)',
        'Bruno: Can I eat your apple, please? (happy, points at the apple)',
        'Alex: Of course! Here you go! (walk to the bench, picks up the apple, gives the apple to Bruno)',
        'Bruno: Then I owe you one dollar! (shrug, funny)',
      ].join('\n'),
    );
    expect(problems).toEqual([]);
    const bruno = who('Bruno');
    const apple = result.scene.entities.find((e): e is PrimitiveEntity => e.name === 'Red Apple')!;
    expect(facing(bruno, evaluateTransform(apple, 0).position, bruno.voices[0].start + 0.5)).toBeGreaterThan(0.99);
    expect(bruno.motions.some((m) => m.motion === 'point')).toBe(true);
    // Alex fetches the apple and gives it to Bruno, who ends up holding it.
    expect(who('Alex').motions.some((m) => m.motion === 'give')).toBe(true);
    expect(apple.held!.map((h) => h.characterId)).toEqual([who('Alex').id, bruno.id]);
    expect(apple.held![1].start).toBeLessThan(bruno.voices[1].start);
  });

  it('walks in someone who was placed but enters later, and plays a growl', () => {
    // From a script another AI app wrote: Bruno is placed, then enters on his first line.
    const { who, problems, result } = build(
      [
        'Animals: can talk',
        'Cast: Alex (man), Bruno (bear)',
        'Scene: park, day',
        'Alex: (at front, facing Bruno)',
        'Bruno: (at right, facing Alex)',
        'Sound: growl',
        'Alex: Who is making that noise? (surprised, look around)',
        'Bruno: It is me! (enter, happy, wave)',
      ].join('\n'),
    );
    expect(problems).toEqual([]);
    const bruno = who('Bruno');
    expect(isOffstage(bruno, 0)).toBe(true);
    expect(apart(pos(bruno, bruno.voices[0].start + 0.1), [1.8, 0, 0])).toBeLessThan(0.3);
    expect(result.scene.sounds?.map((s) => s.sound)).toContain('growl');
  });

  it('lets animals only make their calls unless the script says they can talk', () => {
    const lines = ['Cast: Alex (man), Rex (dog), Moo (cow)', 'Scene: park', 'Alex: Good boy! (happy)', 'Rex: Thank you! (happy, wave)', 'Moo: Hello there.'];
    const silent = build(lines.join('\n'));
    expect(silent.problems).toEqual([]);
    expect(silent.who('Rex').voices).toEqual([]);
    expect(silent.who('Rex').motions.some((m) => m.motion === 'wave')).toBe(true);
    expect(silent.who('Rex').expressions.some((e) => e.expression === 'happy')).toBe(true);
    expect(silent.result.scene.sounds?.map((s) => s.sound)).toEqual(expect.arrayContaining(['bark', 'moo']));
    expect(silent.who('Alex').voices).toHaveLength(1);
    const talking = build(['Animals: can talk', ...lines].join('\n'));
    expect(talking.who('Rex').voices).toHaveLength(1);
    expect(build(lines.join('\n'), { animalsTalk: true }).who('Moo').voices).toHaveLength(1);
  });

  it('says when a line has more than one prop action', () => {
    const { problems } = build(['Scene: park', 'Props: ball (at the bench), book (at the bench)', 'Mia: (picks up the ball, reads the book)'].join('\n'));
    expect(problems.map((p) => p.message)).toEqual(['Only one prop action fits on a line, so “reads the book” was ignored. Put it on its own line.']);
  });

  it('plays scenes one after another, with their own world, cast and wide shot', () => {
    const text = [
      'Cast: Mia (girl), Quackers (duck)',
      'Scene: park, morning',
      'Mia: What a nice day.',
      'Quackers: Quack!',
      'Weather: rain',
      'Mia: Oh no, rain!',
      'Scene: home, night',
      'Mia: Home at last. (sits on the sofa)',
      'Narrator: Quackers stayed by the pond.',
    ].join('\n');
    const { result, who } = build(text);
    const { scene } = result;
    const mia = who('Mia');
    const duck = who('Quackers');
    expect(duck.source).toEqual({ type: 'look', look: 'duck' });
    expect(mia.source).toEqual({ type: 'look', look: 'zoe' });

    expect(scene.world).toBe('park');
    expect(scene.light).toBe('morning');
    const homeStart = scene.changes!.find((c) => c.world === 'home')!.start;
    const rainStart = scene.changes!.find((c) => c.weather === 'rain')!.start;
    expect(rainStart).toBeLessThan(mia.voices[1].start + 0.01);
    expect(settingAt(scene, rainStart - 0.1).weather).toBe('clear');
    expect(settingAt(scene, rainStart + 0.1)).toMatchObject({ world: 'park', weather: 'rain' });
    expect(settingAt(scene, homeStart + 0.1)).toMatchObject({ world: 'home', light: 'night' });

    // Mia jumps to the sofa at the cut, and the duck is not in the living room.
    const sofa = getWorld('home').spots.find((s) => s.id === 'sofa')!.position;
    expect(pos(mia, homeStart + 0.05)).toEqual(sofa);
    expect(apart(pos(mia, homeStart - 0.1), sofa)).toBeGreaterThan(1);
    expect(isOffstage(duck, homeStart - 0.1)).toBe(false);
    expect(isOffstage(duck, homeStart + 0.1)).toBe(true);
    expect(isOffstage(mia, homeStart + 0.1)).toBe(false);

    // Each scene opens on the wide shot, which moves to frame the new place.
    const camera = (t: number) => scene.entities.find((e) => e.id === activeCameraId(scene, t))!;
    expect(camera(homeStart + 0.05).name).toBe('Wide shot');
    const wide = camera(homeStart + 0.05);
    expect(evaluateTransform(wide, homeStart + 0.05).position).not.toEqual(evaluateTransform(wide, 0.1).position);
  });

  it('keeps the setting it had when the script names no place', () => {
    const project: Project = {
      version: 1,
      name: 'T',
      scene: { duration: 5, fps: 30, entities: [], shots: [], narration: [], world: 'beach', weather: 'snow', light: 'night' },
    };
    const { lines } = parseScript('Mia: Hi.');
    const result = planScene(project, lines, new Map([[lines[0] as SpeechLine, voice(1)]]), { text: '', voices: {}, autoCamera: false, gap: 'normal' });
    expect(result.scene).toMatchObject({ world: 'beach', weather: 'snow', light: 'night' });
  });

  it('times lines where someone only acts, and shows them on the wide shot', () => {
    const { who, result } = build(['Mia: Watch this.', 'Mia: (jump, happy)', 'Mia: Ta-da!'].join('\n'));
    const mia = who('Mia');
    const jump = mia.motions.find((m) => m.motion === 'jump')!;
    expect(jump.start).toBeGreaterThan(mia.voices[0].start + 2);
    expect(mia.voices[1].start).toBeGreaterThan(jump.start + 0.7);
    expect(mia.expressions.some((x) => x.expression === 'happy' && x.start <= jump.start)).toBe(true);
    expect(result.scene.entities.find((e) => e.id === activeCameraId(result.scene, jump.start + 0.3))!.name).toBe('Wide shot');
    const action = parseScript('Mia: (jump, close-up)').lines[0] as ActionLine;
    expect(action.camera).toBe('close');
  });
});

describe('the example script', () => {
  it('reads without problems and builds two scenes', async () => {
    const { EXAMPLE_SCRIPT } = await import('./example');
    const { lines, problems } = parseScript(EXAMPLE_SCRIPT);
    expect(problems).toEqual([]);
    expect(scriptScenes(lines).map((s) => s.setting.world)).toEqual(['park', 'home']);
    const { result } = build(EXAMPLE_SCRIPT);
    expect(result.scene.changes!.map((c) => [c.world, c.weather, c.music])).toEqual([
      ['park', 'rain', 'happy'],
      ['park', 'rain', 'tense'],
      ['home', 'rain', 'calm'],
    ]);
    expect(result.scene.captions!.map((c) => c.kind)).toEqual(['title', 'caption', 'end']);
    expect(result.scene.entities.filter((e) => e.kind === 'primitive' && e.prop).length).toBe(2);
  });
});
