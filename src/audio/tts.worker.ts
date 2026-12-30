import { env } from '@huggingface/transformers';
import { KokoroTTS } from 'kokoro-js';
import { joinPieces, speakablePieces } from './ttsText';

/** Runs the Kokoro text-to-speech model off the main thread so the editor stays responsive. */

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';

/** A line to speak, or `warm` to load the model ahead of time. */
export type TtsRequest = { id: number; text: string; voice: string; speed: number } | { id: number; warm: true };
export type TtsResponse =
  /** `cached`: read from this browser's copy, not downloaded. */
  | { type: 'progress'; percent: number; cached: boolean }
  | { type: 'ready' }
  | { type: 'done'; id: number; samples: Float32Array; sampleRate: number }
  | { type: 'error'; id: number; message: string };

const scope = self as unknown as {
  postMessage(message: TtsResponse, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<TtsRequest>) => void) | null;
};

// Several CPU cores at once when the page allows it (see vite.config.ts); one otherwise.
const wasm = env.backends.onnx.wasm;
if (wasm) wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1;

/** Whether the model file is already in the browser's cache (then "progress" is reading it, not downloading). */
async function isCached(): Promise<boolean> {
  try {
    const cache = await caches.open('transformers-cache');
    const files = await cache.keys();
    return files.some((r) => r.url.includes(MODEL) && r.url.endsWith('.onnx'));
  } catch {
    return false;
  }
}

let model: Promise<KokoroTTS> | null = null;

function loadModel(): Promise<KokoroTTS> {
  model ??= isCached()
    .then((cached) =>
      KokoroTTS.from_pretrained(MODEL, {
        dtype: 'q8',
        device: 'wasm',
        progress_callback: (p: { status: string; progress?: number }) => {
          if (p.status === 'progress' && p.progress !== undefined) scope.postMessage({ type: 'progress', percent: p.progress, cached });
        },
      }),
    )
    .then((tts) => {
      scope.postMessage({ type: 'ready' });
      return tts;
    })
    .catch((error) => {
      model = null; // let the next request retry, e.g. after the connection comes back
      throw error;
    });
  return model;
}

scope.onmessage = async ({ data }) => {
  const { id } = data;
  try {
    const tts = await loadModel();
    if ('warm' in data) return;
    // A long line is spoken a sentence at a time: the model would drop whatever is past its limit.
    const pieces: Float32Array[] = [];
    let sampleRate = 24000;
    for (const piece of speakablePieces(data.text)) {
      const audio = await tts.generate(piece, { voice: data.voice as 'af_heart', speed: data.speed });
      pieces.push(audio.audio as Float32Array);
      sampleRate = audio.sampling_rate;
    }
    if (!pieces.length) throw new Error('There is nothing to say on this line.');
    const samples = joinPieces(pieces, sampleRate);
    scope.postMessage({ type: 'done', id, samples, sampleRate }, [samples.buffer]);
  } catch (error) {
    if ('warm' in data) return; // the next real request reports the problem
    scope.postMessage({ type: 'error', id, message: error instanceof Error ? error.message : String(error) });
  }
};
