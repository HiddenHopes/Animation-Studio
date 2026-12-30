import { putAsset } from '../assets';
import type { LipSync, SpokenWith } from '../engine/types';
import { audioEngine } from './engine';
import { analyzeLipSync } from './lipsync';

export interface PreparedVoice {
  assetId: string;
  label: string;
  duration: number;
  lipSync: LipSync;
  /** Set for lines spoken by the voice model. */
  tts?: SpokenWith;
}

function mixToMono(buffer: AudioBuffer): Float32Array {
  const mono = new Float32Array(buffer.length);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const channel = buffer.getChannelData(c);
    for (let i = 0; i < mono.length; i++) mono[i] += channel[i] / buffer.numberOfChannels;
  }
  return mono;
}

/** Decodes an audio file, works out its lip-sync, and stores it on this PC. */
export async function prepareVoice(file: Blob, label: string): Promise<PreparedVoice> {
  let buffer: AudioBuffer;
  try {
    buffer = await audioEngine.decode(file);
  } catch {
    throw new Error('This audio format could not be read. Try WAV, MP3, OGG or M4A.');
  }
  const lipSync = analyzeLipSync(mixToMono(buffer), buffer.sampleRate);
  const assetId = await putAsset(file);
  audioEngine.remember(assetId, buffer);
  return { assetId, label, duration: buffer.duration, lipSync };
}
