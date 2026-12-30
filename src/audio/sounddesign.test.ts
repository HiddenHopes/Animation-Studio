import { describe, expect, it } from 'vitest';
import { createCamera, createCharacter, lookAtRotation } from '../engine/project';
import type { CharacterEntity, Scene, VoiceClip } from '../engine/types';
import { ambienceCues, designSamples, musicCues, placeInShot, soundDesignCues, surfaceFor, type LevelPoint } from './sounddesign';

const scene = (extra: Partial<Scene> = {}): Scene => ({
  duration: 30,
  fps: 30,
  entities: [],
  shots: [],
  narration: [],
  world: 'park',
  music: 'happy',
  ...extra,
});

const line = (start: number, duration: number): VoiceClip => ({
  id: `v${start}`,
  assetId: 'a',
  label: 'Hello',
  start,
  duration,
  volume: 1,
  lipSyncEnabled: true,
  lipSync: { rate: 30, open: [], shape: [] },
});

const levelAt = (points: LevelPoint[], t: number) => points.filter((p) => p.time <= t).at(-1)!.level;

function walker(look = 'ben', extra: Partial<CharacterEntity> = {}): CharacterEntity {
  return { ...createCharacter({ type: 'look', look }), ...extra };
}

describe('music cues', () => {
  it('establishes the scene, then bows out and stays silent under ordinary dialogue', () => {
    const lines = Array.from({ length: 8 }, (_, i) => line(3 + i * 2.5, 2));
    const cues = musicCues(scene({ narration: lines }));
    expect(levelAt(cues, 1)).toBe(1);
    // Someone speaks during the opening: the music steps back under them.
    expect(levelAt(cues, 4)).toBeCloseTo(0.3);
    // Later dialogue has no music at all.
    expect(levelAt(cues, 12)).toBe(0);
    expect(levelAt(cues, 20)).toBe(0);
    // The last seconds play the film out.
    expect(levelAt(cues, 28)).toBe(1);
  });

  it('scores silent stretches, big feelings and the cards', () => {
    const sad = createCharacter({ type: 'look', look: 'ben' });
    sad.expressions = [{ id: 'e', expression: 'sad', start: 14, duration: 2.5, weight: 1 }];
    const s = scene({
      narration: [line(7, 2), line(14, 2.5), line(20, 2)],
      entities: [sad],
      captions: [{ id: 't', kind: 'title', text: 'Hi', start: 0, duration: 3 }],
    });
    const cues = musicCues(s);
    // A pause of five seconds between lines carries music.
    expect(levelAt(cues, 11)).toBeCloseTo(0.8);
    // Under the sad line it is quiet but present, and it lingers after it.
    expect(levelAt(cues, 15)).toBeCloseTo(0.4);
    expect(levelAt(cues, 17.5)).toBeGreaterThanOrEqual(0.7);
    // Right after the lingering, ordinary dialogue is silent again.
    expect(levelAt(cues, 20.5)).toBe(0);
    // A faint listener echo is not a big moment.
    const echo = createCharacter({ type: 'look', look: 'ben' });
    echo.expressions = [{ id: 'e', expression: 'sad', start: 20, duration: 2, weight: 0.55 }];
    expect(levelAt(musicCues(scene({ narration: [line(5, 20)], entities: [echo] })), 21)).toBe(0);
  });

  it('comes in again when the scene or its mood changes, and never without music chosen', () => {
    const s = scene({
      narration: [line(4, 2), line(8, 2), line(12, 2), line(16.5, 2), line(19.5, 2)],
      changes: [{ id: 'c', start: 15, world: 'beach', light: 'day', weather: 'clear', wind: 'calm', music: 'calm' }],
    });
    const cues = musicCues(s);
    expect(levelAt(cues, 13)).toBe(0);
    expect(levelAt(cues, 15.5)).toBe(1);
    expect(levelAt(cues, 17)).toBeCloseTo(0.3);
    expect(levelAt(cues, 22)).toBe(0);
    expect(levelAt(musicCues(scene({ music: 'none', narration: [line(2, 2)] })), 1)).toBe(0);
  });

  it('dips the background sound under dialogue', () => {
    const cues = ambienceCues(scene({ narration: [line(5, 2)] }));
    expect(levelAt(cues, 1)).toBe(1);
    expect(levelAt(cues, 6)).toBeCloseTo(0.6);
    expect(levelAt(cues, 10)).toBe(1);
  });
});

describe('foley', () => {
  it('puts a footstep on every footfall of a walk, on the ground of the world', () => {
    const ben = walker('ben', { motions: [{ id: 'm', motion: 'walk', start: 2, duration: 3, speed: 1 }] });
    const steps = soundDesignCues(scene({ entities: [ben] })).filter((c) => c.sound.startsWith('step:'));
    expect(steps).toHaveLength(6);
    expect(steps[1].time - steps[0].time).toBeCloseTo(0.5);
    expect(steps.every((s) => s.sound.startsWith('step:grass:'))).toBe(true);
    // Running is faster and louder.
    const runner = walker('ben', { motions: [{ id: 'm', motion: 'run', start: 2, duration: 3, speed: 1 }] });
    const running = soundDesignCues(scene({ entities: [runner] })).filter((c) => c.sound.startsWith('step:'));
    expect(running.length).toBeGreaterThan(steps.length);
  });

  it('changes footsteps with the ground and the weather, and keeps quiet offstage', () => {
    expect(surfaceFor({ world: 'home', light: 'day', weather: 'clear', wind: 'calm' })).toBe('wood');
    expect(surfaceFor({ world: 'street', light: 'day', weather: 'rain', wind: 'calm' })).toBe('wet');
    expect(surfaceFor({ world: 'snow', light: 'day', weather: 'clear', wind: 'calm' })).toBe('snow');
    expect(surfaceFor({ world: 'beach', light: 'day', weather: 'rain', wind: 'calm' })).toBe('sand');
    const away = walker('ben', { motions: [{ id: 'm', motion: 'walk', start: 0, duration: 4, speed: 1 }], offstage: [{ start: 0, end: 30 }] });
    expect(soundDesignCues(scene({ entities: [away] }))).toHaveLength(0);
  });

  it('gives animals paws and big creatures heavy stomps', () => {
    const walk = [{ id: 'm', motion: 'walk', start: 0, duration: 2, speed: 1 }];
    const dog = soundDesignCues(scene({ entities: [walker('dog', { motions: walk })] }));
    expect(dog.length).toBeGreaterThan(0);
    expect(dog.every((c) => c.sound.startsWith('paw:'))).toBe(true);
    const rex = soundDesignCues(scene({ entities: [walker('trex', { motions: walk })] }));
    expect(rex.every((c) => c.sound.startsWith('stomp:'))).toBe(true);
  });

  it('hears jumps, sitting down, claps and things picked up and put down', () => {
    const ben = walker('ben', {
      motions: [
        { id: 'j', motion: 'jump', start: 1, duration: 1.3, speed: 1 },
        { id: 's', motion: 'sit', start: 4, duration: 3, speed: 1 },
        { id: 'c', motion: 'clap', start: 8, duration: 1.2, speed: 1 },
      ],
    });
    const cup = {
      id: 'cup',
      kind: 'primitive' as const,
      name: 'Cup',
      color: '#fff',
      shape: 'box' as const,
      transform: { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] },
      tracks: {},
      held: [{ start: 10, end: 12, characterId: ben.id, hand: 'right' as const }],
    };
    const sounds = soundDesignCues(scene({ entities: [ben, cup] })).map((c) => c.sound);
    expect(sounds).toContain('swish');
    expect(sounds).toContain('land:grass');
    expect(sounds).toContain('sit');
    expect(sounds.filter((s) => s.startsWith('clap:'))).toHaveLength(2);
    expect(sounds).toContain('grab');
    expect(sounds).toContain('place');
  });
});

describe('stingers and transitions', () => {
  it('marks surprise and big feelings, but never crowds them together', () => {
    const ben = walker('ben', {
      expressions: [
        { id: 'a', expression: 'surprised', start: 2, duration: 1, weight: 1 },
        { id: 'b', expression: 'surprised', start: 3, duration: 1, weight: 1 },
        { id: 'c', expression: 'sad', start: 10, duration: 3, weight: 0.8 },
        // A passing smile or a quick frown is not a moment.
        { id: 'd', expression: 'happy', start: 15, duration: 3, weight: 1 },
        { id: 'e', expression: 'angry', start: 20, duration: 0.5, weight: 1 },
      ],
    });
    const stings = soundDesignCues(scene({ entities: [ben] })).filter((c) => c.sound.startsWith('sting:'));
    expect(stings.map((s) => [s.time, s.sound])).toEqual([
      [2, 'sting:surprise'],
      [10, 'sting:sad'],
    ]);
  });

  it('whooshes into a new scene, but not into a change of weather', () => {
    const s = scene({
      changes: [
        { id: 'w', start: 8, world: 'park', light: 'day', weather: 'rain', wind: 'calm' },
        { id: 'c', start: 15, world: 'home', light: 'day', weather: 'clear', wind: 'calm' },
      ],
      captions: [
        { id: 't', kind: 'title', text: 'Hi', start: 0, duration: 3 },
        { id: 'e', kind: 'end', text: 'The end', start: 27, duration: 3 },
      ],
    });
    const cues = soundDesignCues(s).map((c) => [Math.round(c.time * 10) / 10, c.sound]);
    expect(cues).toEqual([
      [0, 'shimmer'],
      [14.1, 'riser'],
      [15, 'boom'],
      [27, 'finale'],
    ]);
  });
});

describe('placement and sounds', () => {
  it('hears a character on the right of the picture on the right, and quieter far away', () => {
    const camera = createCamera('Front', [0, 1.5, 6], lookAtRotation([0, 1.5, 6], [0, 1, 0]));
    const s = scene({ entities: [camera], shots: [{ id: 's', cameraId: camera.id, start: 0 }] });
    expect(placeInShot(s, [2, 1, 0], 0).pan).toBeGreaterThan(0.3);
    expect(placeInShot(s, [-2, 1, 0], 0).pan).toBeLessThan(-0.3);
    expect(Math.abs(placeInShot(s, [0, 1, 0], 0).pan)).toBeLessThan(0.05);
    expect(placeInShot(s, [0, 1, -20], 0).near).toBeLessThan(placeInShot(s, [0, 1, 3], 0).near);
  });

  it('makes every sound it can ask for', () => {
    const ids = [
      ...['grass', 'hard', 'wood', 'snow', 'sand', 'wet', 'dust'].flatMap((s) => [`step:${s}:0`, `step:${s}:3`, `paw:${s}:1`, `land:${s}`]),
      'stomp:2',
      'clap:1',
      'swish',
      'rustle',
      'grab',
      'place',
      'sit',
      'riser',
      'boom',
      'shimmer',
      'finale',
      ...['surprise', 'happy', 'sad', 'angry', 'think'].map((k) => `sting:${k}`),
    ];
    for (const id of ids) {
      const samples = designSamples(id);
      expect(samples, id).toBeDefined();
      let peak = 0;
      for (const v of samples!) peak = Math.max(peak, Math.abs(v));
      expect(Number.isFinite(peak), id).toBe(true);
      expect(peak, id).toBeGreaterThan(0.1);
      expect(peak, id).toBeLessThanOrEqual(1);
    }
    expect(designSamples('nothing')).toBeUndefined();
  });
});
