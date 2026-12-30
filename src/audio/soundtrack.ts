import { settingSpans } from '../engine/setting';
import type { Light, Music, Scene, Setting, SoundLevels } from '../engine/types';
import { lightningTimes } from '../engine/weather';
import { getWorld } from '../engine/worlds';
import { ambienceCues, automate, designSamples, musicCues, soundDesignCues, type Mix } from './sounddesign';
import { RATE, ambienceLoop, musicLoop, soundEffectSamples, thunder, type LoopId } from './synth';

/*
 * The scene's soundtrack besides voices: background sound that fits each setting (birds in a
 * sunny park, rain, wind, waves, traffic), thunder after lightning, sound effects and music.
 * Scheduled on any audio context, so playback and export share it.
 */

export const DEFAULT_LEVELS: SoundLevels = { ambience: 0.7, music: 0.5, effects: 0.9 };

export interface AmbienceLayer {
  loop: LoopId;
  gain: number;
}

const DAYLIGHT: Light[] = ['morning', 'day', 'evening'];

/** Background sound of each world, before weather. */
const WORLD_SOUND: Record<string, (light: Light) => AmbienceLayer[]> = {
  park: (l) => (DAYLIGHT.includes(l) ? [{ loop: 'birds', gain: l === 'evening' ? 0.18 : 0.3 }] : [{ loop: 'crickets', gain: 0.25 }]),
  playground: (l) =>
    DAYLIGHT.includes(l)
      ? [
          { loop: 'birds', gain: 0.22 },
          { loop: 'kids', gain: 0.16 },
        ]
      : [{ loop: 'crickets', gain: 0.25 }],
  schoolyard: (l) =>
    DAYLIGHT.includes(l)
      ? [
          { loop: 'kids', gain: 0.2 },
          { loop: 'birds', gain: 0.12 },
        ]
      : [{ loop: 'crickets', gain: 0.2 }],
  forest: (l) => [
    DAYLIGHT.includes(l) ? { loop: 'birds', gain: 0.28 } : { loop: 'crickets', gain: 0.32 },
    { loop: 'fire', gain: l === 'night' || l === 'evening' ? 0.25 : 0.12 },
  ],
  beach: () => [{ loop: 'waves', gain: 0.55 }],
  street: (l) => [
    { loop: 'traffic', gain: l === 'night' ? 0.22 : 0.35 },
    ...(l === 'night' ? [] : [{ loop: 'chatter' as const, gain: 0.1 }]),
  ],
  road: (l) => [{ loop: 'traffic', gain: l === 'night' ? 0.3 : 0.45 }],
  shop: () => [
    { loop: 'room', gain: 0.12 },
    { loop: 'chatter', gain: 0.14 },
  ],
  home: () => [{ loop: 'room', gain: 0.1 }],
  kitchen: () => [{ loop: 'room', gain: 0.14 }],
  bedroom: (l) => [{ loop: 'room', gain: 0.08 }, ...(l === 'night' ? [{ loop: 'crickets' as const, gain: 0.06 }] : [])],
  classroom: () => [{ loop: 'room', gain: 0.12 }],
  farm: (l) => (DAYLIGHT.includes(l) ? [{ loop: 'birds', gain: 0.26 }] : [{ loop: 'crickets', gain: 0.3 }]),
  snow: () => [{ loop: 'wind', gain: 0.14 }],
  desert: (l) => [{ loop: 'wind', gain: 0.18 }, ...(l === 'night' ? [{ loop: 'crickets' as const, gain: 0.15 }] : [])],
  moon: () => [],
  castle: (l) => (DAYLIGHT.includes(l) ? [{ loop: 'birds', gain: 0.16 }] : [{ loop: 'crickets', gain: 0.2 }]),
  library: () => [{ loop: 'room', gain: 0.06 }],
  hospital: () => [{ loop: 'room', gain: 0.1 }],
  cafe: () => [
    { loop: 'room', gain: 0.12 },
    { loop: 'chatter', gain: 0.18 },
  ],
};

/** What can be heard in a setting: the world's own sounds, then rain and wind outdoors. */
export function ambienceFor(setting: Setting): AmbienceLayer[] {
  const world = getWorld(setting.world);
  if (world.id === 'studio') return [];
  const layers = (WORLD_SOUND[world.id] ?? (() => (world.indoor ? [{ loop: 'room', gain: 0.1 }] : [{ loop: 'birds', gain: 0.2 }])))(
    setting.light,
  );
  if (world.indoor) return layers;
  const wet = setting.weather === 'rain' || setting.weather === 'storm';
  // Birds keep quiet in the rain.
  const out = wet ? layers.filter((l) => l.loop !== 'birds') : layers;
  if (wet) out.push({ loop: 'rain', gain: setting.weather === 'storm' ? 0.6 : 0.42 });
  const wind = setting.wind === 'strong' ? 0.5 : setting.wind === 'breeze' ? 0.2 : 0;
  if (wind) out.push({ loop: 'wind', gain: wind });
  return out;
}

/** A stretch of the video where something plays at a steady volume. */
interface Run {
  start: number;
  end: number;
  gain: number;
}

/** Joins stretches that follow on from each other, so a loop carries on through a change of weather. */
function joinRuns(runs: Run[]): Run[][] {
  const groups: Run[][] = [];
  for (const run of runs) {
    const last = groups.at(-1);
    if (last && Math.abs(last.at(-1)!.end - run.start) < 1e-6) last.push(run);
    else groups.push([run]);
  }
  return groups;
}

/** Everything the soundtrack plays, worked out from the scene without any audio context (testable). */
export function soundtrackPlan(scene: Scene) {
  const spans = settingSpans(scene);
  const loops = new Map<LoopId, Run[]>();
  const music = new Map<Exclude<Music, 'none'>, Run[]>();
  const thunders: number[] = [];
  for (const span of spans) {
    for (const layer of ambienceFor(span.setting)) {
      const runs = loops.get(layer.loop) ?? [];
      runs.push({ start: span.start, end: span.end, gain: layer.gain });
      loops.set(layer.loop, runs);
    }
    const mood = span.setting.music;
    if (mood && mood !== 'none') {
      const runs = music.get(mood) ?? [];
      runs.push({ start: span.start, end: span.end, gain: 1 });
      music.set(mood, runs);
    }
    if (span.setting.weather === 'storm' && !getWorld(span.setting.world).indoor) {
      // Thunder follows each flash after a moment, as if the storm were a little way off.
      for (const flash of lightningTimes(span.start, span.end)) thunders.push(flash + 0.4 + ((flash * 7.3) % 1));
    }
  }
  return {
    loops: [...loops].map(([id, runs]) => ({ id, groups: joinRuns(runs) })),
    music: [...music].map(([mood, runs]) => ({ mood, groups: joinRuns(runs) })),
    thunders,
    effects: (scene.sounds ?? []).filter((s) => soundEffectSamples(s.sound)),
  };
}

const buffers = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();

function toBuffer(ctx: BaseAudioContext, key: string, make: () => Float32Array | undefined): AudioBuffer | undefined {
  let cache = buffers.get(ctx);
  if (!cache) buffers.set(ctx, (cache = new Map()));
  let buffer = cache.get(key);
  if (!buffer) {
    const samples = make();
    if (!samples) return undefined;
    buffer = ctx.createBuffer(1, samples.length, RATE);
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
    cache.set(key, buffer);
  }
  return buffer;
}

/** Synthesizes (once) every sound the scene needs, so scheduling afterwards is instant. */
export function prepareSoundtrack(ctx: BaseAudioContext, scene: Scene) {
  const plan = soundtrackPlan(scene);
  for (const { id } of plan.loops) toBuffer(ctx, `loop:${id}`, () => ambienceLoop(id));
  for (const { mood } of plan.music) toBuffer(ctx, `music:${mood}`, () => musicLoop(mood));
  plan.thunders.slice(0, 3).forEach((_, i) => toBuffer(ctx, `thunder:${i % 3}`, () => thunder(43 + (i % 3))));
  for (const sound of plan.effects) toBuffer(ctx, `effect:${sound.sound}`, () => soundEffectSamples(sound.sound));
  for (const cue of soundDesignCues(scene)) toBuffer(ctx, `design:${cue.sound}`, () => designSamples(cue.sound));
}

const LOOP_FADE = 0.6;
const MUSIC_FADE = 1.5;

/**
 * Schedules the soundtrack on `ctx` for scene time `from` onwards, where scene time 0 is the
 * context's time `origin`, into `mix` (see createMix). Returns the sources, so playback can stop them.
 */
export function scheduleSoundtrack(ctx: BaseAudioContext, mix: Mix, scene: Scene, from: number, origin: number): AudioScheduledSourceNode[] {
  const destination = mix.output;
  const levels = { ...DEFAULT_LEVELS, ...scene.levels };
  const plan = soundtrackPlan(scene);
  const sources: AudioScheduledSourceNode[] = [];
  const at = (t: number) => origin + t;
  const end = scene.duration;

  /** Plays a loop through one stretch of joined runs, fading at its ends and between volumes. */
  const loop = (buffer: AudioBuffer, runs: Run[], level: number, fade: number, output: AudioNode, seed: number) => {
    const start = runs[0].start;
    const stop = Math.min(runs.at(-1)!.end, end);
    if (stop <= from || level <= 0) return;
    const gain = ctx.createGain();
    gain.connect(output);
    // The gain at scene time t: fades in and out at the ends, and glides where the volume changes.
    const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
    const runGain = (t: number) => {
      const found = runs.findIndex((r) => t < r.end);
      const k = found < 0 ? runs.length - 1 : found;
      const run = runs[k];
      if (k > 0 && t < run.start + fade) return runs[k - 1].gain + (run.gain - runs[k - 1].gain) * clamp01((t - run.start) / fade);
      return run.gain;
    };
    const volume = (t: number) =>
      runGain(t) * level * (start <= 0 ? 1 : clamp01((t - start) / fade)) * (stop >= end - 1e-6 ? 1 : clamp01((stop - t) / fade));
    const begin = Math.max(start, from);
    gain.gain.setValueAtTime(volume(begin), at(begin));
    const points = [start + fade, ...runs.slice(1).flatMap((r) => [r.start, r.start + fade]), stop - fade, stop];
    for (const t of [...new Set(points)].filter((p) => p > begin && p <= stop).sort((a, b) => a - b)) {
      gain.gain.linearRampToValueAtTime(volume(t), at(t));
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.connect(gain);
    // Different layers start at different points of their loops, so they never line up.
    source.start(at(begin), (begin - start + seed) % buffer.duration);
    source.stop(at(stop));
    sources.push(source);
  };

  // Background sound dips a little under dialogue.
  const air = ctx.createGain();
  air.connect(destination);
  automate(air.gain, ambienceCues(scene), from, origin);
  for (const { id, groups } of plan.loops) {
    const buffer = toBuffer(ctx, `loop:${id}`, () => ambienceLoop(id));
    if (buffer) groups.forEach((runs, i) => loop(buffer, runs, levels.ambience, LOOP_FADE, air, id.length * 1.37 + i));
  }

  // Music plays in cues: full as a scene opens, back under dialogue, swelling in the pauses.
  const duck = ctx.createGain();
  duck.connect(destination);
  automate(duck.gain, musicCues(scene), from, origin);
  for (const { mood, groups } of plan.music) {
    const buffer = toBuffer(ctx, `music:${mood}`, () => musicLoop(mood));
    if (buffer) groups.forEach((runs) => loop(buffer, runs, levels.music * 0.32, MUSIC_FADE, duck, 0));
  }

  const oneShot = (buffer: AudioBuffer, start: number, gain: number, output: AudioNode = destination) => {
    if (start + buffer.duration <= from || start >= end || gain <= 0) return;
    const g = ctx.createGain();
    g.gain.value = gain;
    g.connect(output);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(g);
    source.start(at(Math.max(start, from)), Math.max(0, from - start));
    sources.push(source);
  };
  plan.thunders.forEach((t, i) => {
    const buffer = toBuffer(ctx, `thunder:${i % 3}`, () => thunder(43 + (i % 3)));
    if (buffer) oneShot(buffer, t, levels.ambience * 0.75);
  });
  for (const sound of plan.effects) {
    const buffer = toBuffer(ctx, `effect:${sound.sound}`, () => soundEffectSamples(sound.sound));
    if (buffer) oneShot(buffer, sound.start, levels.effects * sound.volume * 0.8, mix.place(0));
  }
  // Foley follows the action; stingers and transitions ride with the music level.
  for (const cue of soundDesignCues(scene)) {
    const buffer = toBuffer(ctx, `design:${cue.sound}`, () => designSamples(cue.sound));
    if (!buffer) continue;
    const level = cue.wet ? levels.effects : Math.max(levels.music, levels.effects * 0.5);
    oneShot(buffer, cue.time, level * cue.gain, cue.wet ? mix.place(cue.pan) : destination);
  }
  return sources;
}
