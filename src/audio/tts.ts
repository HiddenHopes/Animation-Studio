import type { TtsRequest, TtsResponse } from './tts.worker';
import { encodeWav } from './wav';

const VOICE_IDS = [
  'af_heart', 'af_bella', 'af_nicole', 'af_sarah', 'af_sky', 'af_nova', 'af_alloy', 'af_aoede', 'af_jessica', 'af_kore', 'af_river',
  'am_michael', 'am_adam', 'am_echo', 'am_eric', 'am_fenrir', 'am_liam', 'am_onyx', 'am_puck', 'am_santa',
  'bf_emma', 'bf_isabella', 'bf_alice', 'bf_lily',
  'bm_george', 'bm_lewis', 'bm_daniel', 'bm_fable',
];

/** 'bm_george' → 'George (British, male)' */
export const TTS_VOICES = VOICE_IDS.map((id) => {
  const name = id.slice(3);
  const accent = id[0] === 'a' ? 'American' : 'British';
  const gender = id[1] === 'f' ? 'female' : 'male';
  return { id, label: `${name[0].toUpperCase()}${name.slice(1)} (${accent}, ${gender})` };
});

export const DEFAULT_VOICE = 'af_heart';

export const SPEEDS = [
  { value: 0.8, label: 'Slow' },
  { value: 1, label: 'Normal' },
  { value: 1.2, label: 'Fast' },
];

export type TtsStatus =
  | { state: 'idle' }
  /** Fetching the model from the internet: only the first time in this browser. */
  | { state: 'downloading'; percent: number }
  /** Reading the model from this browser's own copy, once per visit. */
  | { state: 'loading'; percent: number }
  | { state: 'speaking' }
  | { state: 'error'; message: string };

let worker: Worker | null = null;
let askedToKeep = false;
let warmed = false;
let nextId = 1;
let status: TtsStatus = { state: 'idle' };
const pending = new Map<number, { pitch: number; resolve(file: Blob): void; reject(error: Error): void }>();
const listeners = new Set<(s: TtsStatus) => void>();

function setStatus(next: TtsStatus) {
  status = next;
  listeners.forEach((l) => l(status));
}

export function subscribeTts(listener: (s: TtsStatus) => void): () => void {
  listeners.add(listener);
  listener(status);
  return () => listeners.delete(listener);
}

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./tts.worker.ts', import.meta.url), { type: 'module' });
  // The worker itself failed (it ran out of memory, or the voice model could not load): every line
  // waiting for it fails with the reason, rather than waiting for ever, and the next line starts a new one.
  const fail = (message: string) => {
    worker?.terminate();
    worker = null;
    warmed = false;
    const waiting = [...pending.values()];
    pending.clear();
    for (const request of waiting) request.reject(new Error(message));
    setStatus({ state: 'error', message });
  };
  worker.onerror = (event) => {
    event.preventDefault();
    fail(`The voice generator stopped working${event.message ? ` (${event.message})` : ''}. Try again; closing other tabs can help.`);
  };
  worker.onmessageerror = () => fail('The voice generator sent something that could not be read. Try again.');
  worker.onmessage = ({ data }: MessageEvent<TtsResponse>) => {
    if (data.type === 'progress') {
      const percent = Math.round(data.percent);
      if (!data.cached && !askedToKeep) {
        // Ask the browser to keep the 90 MB model even when disk space runs low, so it is not fetched again.
        askedToKeep = true;
        void navigator.storage?.persist?.().catch(() => false);
      }
      setStatus(data.cached ? { state: 'loading', percent } : { state: 'downloading', percent });
      return;
    }
    if (data.type === 'ready') {
      setStatus(pending.size > 0 ? { state: 'speaking' } : { state: 'idle' });
      return;
    }
    const request = pending.get(data.id);
    pending.delete(data.id);
    if (data.type === 'done') {
      request?.resolve(encodeWav(shiftPitch(data.samples, request.pitch), data.sampleRate));
      setStatus(pending.size > 0 ? { state: 'speaking' } : { state: 'idle' });
    } else {
      request?.reject(new Error(data.message));
      setStatus({ state: 'error', message: data.message });
    }
  };
  return worker;
}

/**
 * Starts loading the voice model in the background (e.g. when the script window opens), so the first
 * line is spoken without the wait. Does nothing after the first call.
 */
export function warmUpTts() {
  if (warmed) return;
  warmed = true;
  getWorker().postMessage({ id: nextId++, warm: true } satisfies TtsRequest);
}

/**
 * Raises (pitch > 1) or lowers a voice by resampling it. That also shortens or stretches it by the same
 * factor, so the voice is spoken at speed / pitch first and comes out at the speed asked for.
 */
export function shiftPitch(samples: Float32Array, pitch: number): Float32Array {
  if (Math.abs(pitch - 1) < 1e-3) return samples;
  const out = new Float32Array(Math.max(1, Math.floor(samples.length / pitch)));
  for (let i = 0; i < out.length; i++) {
    const x = i * pitch;
    const j = Math.floor(x);
    const a = samples[j] ?? 0;
    const b = samples[j + 1] ?? a;
    out[i] = a + (b - a) * (x - j);
  }
  return out;
}

/**
 * Speaks a line with a local voice model and returns it as a WAV file. The first call downloads
 * the model (about 90 MB) and keeps it in the browser cache; after that it works offline.
 * `pitch` makes the voice higher (above 1) or deeper (below 1) without changing its speed.
 */
export function synthesize(text: string, voice: string, speed: number, pitch = 1): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { pitch, resolve, reject });
    if (status.state !== 'downloading' && status.state !== 'loading') setStatus({ state: 'speaking' });
    const request: TtsRequest = { id, text, voice, speed: speed / pitch };
    getWorker().postMessage(request);
  });
}

/** What the voice model is busy with, in words; null when there is nothing to say. */
export function ttsStatusText(status: TtsStatus): string | null {
  switch (status.state) {
    case 'downloading':
      return `Downloading the voice model (first time in this browser only, about 90 MB)… ${status.percent}%`;
    case 'loading':
      return `Getting the voices ready… ${status.percent}%`;
    case 'speaking':
      return 'Generating speech…';
    case 'error':
    case 'idle':
      return null;
  }
}
