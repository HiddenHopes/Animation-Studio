import { getAsset } from '../assets';
import { allVoiceClips } from '../engine/project';
import type { Project } from '../engine/types';
import { createMix, type Mix } from './sounddesign';
import { prepareSoundtrack, scheduleSoundtrack } from './soundtrack';

/** Plays voice clips in time with the scene. Its clock is the playback clock, so lips stay in sync. */
class AudioEngine {
  private ctx: AudioContext | null = null;
  private readonly buffers = new Map<string, Promise<AudioBuffer | undefined>>();
  private sources: AudioScheduledSourceNode[] = [];
  private mix: Mix | null = null;
  /** Counts calls to play(), so a slow, older call does not undo a newer one. */
  private generation = 0;

  context(): AudioContext {
    return (this.ctx ??= new AudioContext());
  }

  now(): number {
    return this.ctx?.currentTime ?? 0;
  }

  async decode(file: Blob): Promise<AudioBuffer> {
    return this.context().decodeAudioData(await file.arrayBuffer());
  }

  remember(assetId: string, buffer: AudioBuffer) {
    this.buffers.set(assetId, Promise.resolve(buffer));
  }

  /**
   * Starts every voice clip that is still to be heard from scene time `from`. Returns the audio
   * clock time that corresponds to scene time 0.
   */
  async play(project: Project, from: number): Promise<number | null> {
    const generation = ++this.generation;
    const ctx = this.context();
    await ctx.resume();
    const clips = allVoiceClips(project.scene);
    const buffers = await Promise.all(clips.map((clip) => this.loadBuffer(clip.assetId)));
    // play() was called again while the audio was loading: that call is the one that counts.
    if (generation !== this.generation) return null;

    this.stop();
    // Made before the clock is read: the first time, synthesizing the sounds takes a moment.
    prepareSoundtrack(ctx, project.scene);
    const origin = ctx.currentTime - from;
    const mix = (this.mix = createMix(ctx, ctx.destination, project.scene, from, origin));
    this.sources.push(...scheduleSoundtrack(ctx, mix, project.scene, from, origin));
    clips.forEach((clip, i) => {
      const buffer = buffers[i];
      if (!buffer || clip.start + buffer.duration <= from) return;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.value = clip.volume;
      source.connect(gain).connect(mix.voice(clip, project.scene));
      source.start(origin + Math.max(clip.start, from), Math.max(0, from - clip.start));
      this.sources.push(source);
    });
    return origin;
  }

  /** Plays one file on its own, e.g. to preview a line before adding it. */
  async preview(file: Blob) {
    const ctx = this.context();
    await ctx.resume();
    const buffer = await this.decode(file);
    this.stop();
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start();
    this.sources.push(source);
  }

  stop() {
    this.generation++;
    for (const source of this.sources) {
      try {
        source.stop();
      } catch {
        // Already stopped.
      }
    }
    this.sources = [];
    this.mix?.dispose();
    this.mix = null;
  }

  /** Decoded audio for a stored file, cached. Undefined if the file is missing or unreadable. */
  loadBuffer(assetId: string): Promise<AudioBuffer | undefined> {
    let buffer = this.buffers.get(assetId);
    if (!buffer) {
      buffer = getAsset(assetId)
        .then((file) => (file ? this.decode(file) : undefined))
        .catch((error) => {
          console.warn('Could not load a voice clip.', error);
          return undefined;
        })
        .then((decoded) => {
          // A missing file may be stored later (opened from a project file, or re-recorded): try again then.
          if (!decoded) this.buffers.delete(assetId);
          return decoded;
        });
      this.buffers.set(assetId, buffer);
    }
    return buffer;
  }
}

export const audioEngine = new AudioEngine();
