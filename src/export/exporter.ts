import * as THREE from 'three';
import {
  AudioBufferSource,
  BufferTarget,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  QUALITY_LOW,
  QUALITY_MEDIUM,
  StreamTarget,
  type StreamTargetChunk,
  type Target,
  VideoSample,
  VideoSampleSource,
  type Quality,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
} from 'mediabunny';
import { audioEngine } from '../audio/engine';
import { createMix } from '../audio/sounddesign';
import { scheduleSoundtrack } from '../audio/soundtrack';
import { drawOverlay, hasOverlay } from '../engine/overlay';
import { getAsset } from '../assets';
import { allVoiceClips } from '../engine/project';
import { RenderPipeline, type RenderQuality } from '../engine/renderPipeline';
import { Stage } from '../engine/stage';
import type { Project, VoiceClip } from '../engine/types';
import { missingParts, pageProbes } from './missingParts';

/** How hard the video is compressed: 'small' and 'smallest' give much smaller files that look a little softer. */
export type ExportCompression = 'best' | 'small' | 'smallest';

const QUALITIES: Record<ExportCompression, Quality> = { best: QUALITY_HIGH, small: QUALITY_MEDIUM, smallest: QUALITY_LOW };

export interface ExportOptions {
  width: number;
  height: number;
  /** Default 'best'. */
  compression?: ExportCompression;
  /**
   * 'high' (default) draws as the editor's High quality; 'draft' as Draft, without soft contact shadows,
   * glow and edge smoothing, in about two thirds of the time.
   */
  render?: RenderQuality;
  onProgress(fraction: number): void;
  signal: AbortSignal;
  /** Make the video even when some files could not be loaded (they are left out). Default: stop with {@link MissingFilesError}. */
  allowMissing?: boolean;
}

/** The export stopped before drawing anything because these parts of the scene could not be loaded. */
export class MissingFilesError extends Error {
  constructor(readonly parts: string[]) {
    super(`Some files could not be loaded: ${parts.join(', ')}.`);
    this.name = 'MissingFilesError';
  }
}

/** Where a streamed video is written, such as a file the user picked. */
export type VideoWritable = WritableStream<StreamTargetChunk>;

/** How long to wait for models, places and pictures before checking what is missing. */
export const LOAD_WAIT_MS = 60_000;

const cancelled = () => new DOMException('Export cancelled.', 'AbortError');

/** Waits for `promise`, but stops at once when the export is cancelled; after `ms`, resolves with `fallback`. */
function until<T>(promise: Promise<T>, signal: AbortSignal, ms?: number, fallback?: T): Promise<T> {
  if (signal.aborted) return Promise.reject(cancelled());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => finish(() => reject(cancelled()));
    const timer = ms === undefined ? undefined : setTimeout(() => finish(() => resolve(fallback as T)), ms);
    let done = false;
    function finish(settle: () => void) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      settle();
    }
    signal.addEventListener('abort', onAbort);
    promise.then(
      (value) => finish(() => resolve(value)),
      (error) => finish(() => reject(error)),
    );
  });
}

const AUDIO_RATE = 48000;

export function canExportVideo(): boolean {
  return typeof VideoEncoder !== 'undefined' && typeof AudioEncoder !== 'undefined';
}

/** Mixes the voices, background sound, effects and music into one stereo track as long as the scene. */
async function mixAudio(project: Project, clips: VoiceClip[], buffers: (AudioBuffer | undefined)[]): Promise<AudioBuffer | null> {
  const { duration } = project.scene;
  const ctx = new OfflineAudioContext(2, Math.ceil(duration * AUDIO_RATE), AUDIO_RATE);
  const mix = createMix(ctx, ctx.destination, project.scene);
  const soundtrack = scheduleSoundtrack(ctx, mix, project.scene, 0, 0);
  if (clips.length === 0 && soundtrack.length === 0) return null;
  clips.forEach((clip, i) => {
    const buffer = buffers[i];
    if (!buffer || clip.start >= duration) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = clip.volume;
    source.connect(gain).connect(mix.voice(clip, project.scene));
    source.start(clip.start);
  });
  return ctx.startRendering();
}

/**
 * Renders the scene frame by frame through its shot cameras and encodes an MP4 with the voices
 * mixed in. Frames are rendered at exact times, so the result does not depend on how fast this PC is.
 */
export async function exportVideo(project: Project, options: ExportOptions): Promise<Blob> {
  const target = new BufferTarget();
  await render(project, options, target, 'in-memory');
  return new Blob([target.buffer!], { type: 'video/mp4' });
}

/**
 * Like {@link exportVideo}, but writes the MP4 as it is made to `writable` (a file the user picked),
 * so a long video never has to fit in memory. The caller closes or aborts `writable`.
 */
export async function exportVideoTo(project: Project, options: ExportOptions, writable: VideoWritable): Promise<void> {
  // The file is written front to back, so its index goes at the end.
  await render(project, options, new StreamTarget(writable, { chunked: true }), false);
}

async function render(project: Project, options: ExportOptions, target: Target, fastStart: 'in-memory' | false): Promise<void> {
  const { width, height, onProgress, signal } = options;
  const quality = QUALITIES[options.compression ?? 'best'];
  // Voices stay clear even in small files: the sound track is a tiny part of the size.
  const audioQuality = options.compression === 'smallest' ? QUALITY_MEDIUM : QUALITY_HIGH;
  const { scene } = project;
  const frameCount = Math.max(1, Math.round(scene.duration * scene.fps));

  const videoCodec = await until(getFirstEncodableVideoCodec(['avc', 'vp9', 'av1'], { width, height, quality }), signal);
  if (!videoCodec) throw new Error(`This browser cannot encode ${width}×${height} video. Try a smaller size.`);

  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  // The graphics card can be reset (a driver update, sleep, too many pages using it): every frame
  // after that would come out blank, so the export stops and says why.
  let lost = false;
  const onLost = (event: Event) => {
    event.preventDefault();
    lost = true;
  };
  renderer.domElement.addEventListener('webglcontextlost', onLost);
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  // The video is rendered at the quality asked for, however the editor is set.
  const pipeline = new RenderPipeline(renderer, options.render ?? 'high');
  pipeline.setInk(scene.style === '2d');
  pipeline.setSize(width, height);
  const stage = new Stage(getAsset);
  const output = new Output({ format: new Mp4OutputFormat({ fastStart }), target });
  let encoding: Promise<void> | null = null;

  try {
    stage.show(scene, 0);
    stage.update(scene.entities, 0);
    // A file that never finishes loading should not hold the export forever: after a while,
    // whatever has not loaded is reported as missing.
    await until(stage.whenReady(scene), signal, LOAD_WAIT_MS);
    stage.setEditorMarkings(false);
    const clips = allVoiceClips(scene);
    const buffers = await until(Promise.all(clips.map((c) => audioEngine.loadBuffer(c.assetId))), signal);
    const voices = new Map(clips.map((c, i) => [c.assetId, !!buffers[i]]));
    const missing = missingParts(scene, pageProbes(voices));
    if (missing.length > 0 && !options.allowMissing) throw new MissingFilesError(missing);

    // Titles, captions, subtitles and fades are drawn over each rendered frame on a second canvas.
    const overlay = hasOverlay(scene) ? document.createElement('canvas') : null;
    if (overlay) Object.assign(overlay, { width, height });
    const video = new VideoSampleSource({ codec: videoCodec, quality });
    output.addVideoTrack(video, { frameRate: scene.fps });
    const gl = renderer.getContext();
    const pixel = new Uint8Array(4);

    const mix = await until(mixAudio(project, clips, buffers), signal);
    let audio: AudioBufferSource | null = null;
    if (mix) {
      const audioCodec = await until(
        getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: 2, sampleRate: AUDIO_RATE, quality: audioQuality }),
        signal,
      );
      if (!audioCodec) throw new Error('This browser cannot encode audio for MP4.');
      audio = new AudioBufferSource({ codec: audioCodec, quality: audioQuality });
      output.addAudioTrack(audio);
    }

    await output.start();
    if (audio && mix) await audio.add(mix);

    const frameTime = 1 / scene.fps;
    // One frame is encoded while the next is drawn.
    for (let i = 0; i < frameCount; i++) {
      if (signal.aborted) throw cancelled();
      if (lost) throw new Error('The graphics card was reset while the video was being made. Please export again.');
      const time = i * frameTime;
      stage.show(scene, time);
      stage.update(scene.entities, time);
      stage.tick(frameTime);
      const camera = stage.shotCamera(scene, time);
      pipeline.render(stage.scene, camera);
      // Waiting here for the graphics card to finish the frame (by reading one pixel) is much quicker than
      // letting the frame capture below find out it is unfinished: that stalls far longer, every frame.
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      if (overlay) {
        const ctx = overlay.getContext('2d')!;
        ctx.drawImage(renderer.domElement, 0, 0, width, height);
        drawOverlay(ctx, scene, time, width, height, stage.locator(camera));
      }
      const sample = new VideoSample(new VideoFrame(overlay ?? renderer.domElement, {
        timestamp: Math.round(time * 1e6),
        duration: Math.round(frameTime * 1e6),
      }));
      if (encoding) await encoding;
      encoding = video.add(sample).finally(() => sample.close());
      onProgress((i + 1) / frameCount);
    }
    if (encoding) await encoding;
    if (lost) throw new Error('The graphics card was reset while the video was being made. Please export again.');

    await output.finalize();
  } catch (error) {
    // A frame still being encoded when the export stopped: its failure is part of this one.
    await encoding?.catch(() => {});
    if (output.state !== 'finalized' && output.state !== 'canceled') await output.cancel();
    throw error;
  } finally {
    stage.dispose();
    pipeline.dispose();
    renderer.dispose();
    // Give the graphics context back now: browsers allow only a few at once and, past that, take
    // away the oldest, which is the editor's view.
    renderer.domElement.removeEventListener('webglcontextlost', onLost);
    renderer.forceContextLoss();
  }
}
