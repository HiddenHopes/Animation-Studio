import type { LipSync, SpokenWith, Viseme } from '../engine/types';
import { audioEngine } from './engine';
import { shiftPitch, synthesize, warmUpTts } from './tts';
import type { PreparedVoice } from './voice';
import { encodeWav } from './wav';

/**
 * Where the voices of a script come from:
 * - local: the voice model running in this browser (free, private, works offline once loaded);
 * - online: a speech service with the OpenAI "audio/speech" interface: OpenAI itself, a Kokoro server
 *   on this PC (fast, free), or any compatible service;
 * - draft: no voices yet. The scene is built at once with estimated timing and mouths moving from the
 *   text; the voices are recorded later from the warning the editor shows.
 */
export type VoiceSourceId = 'local' | 'online' | 'draft';

export const VOICE_SOURCES: { id: VoiceSourceId; label: string; note: string }[] = [
  {
    id: 'local',
    label: 'On this PC (free, private)',
    note: 'The voice model runs in this browser. It is fetched once (about 90 MB) and kept; each line takes a few seconds.',
  },
  {
    id: 'online',
    label: 'Online voice service',
    note: 'A speech service records the lines: quick, and the voices depend on the service. OpenAI needs a key and charges per line.',
  },
  {
    id: 'draft',
    label: 'Draft: no voices yet (instant)',
    note: 'Builds at once so you can check the story, moves and cameras; mouths move to the words. Record the voices when you are happy.',
  },
];

export type OnlinePresetId = 'openai' | 'kokoro-server' | 'custom';

export const ONLINE_PRESETS: { id: OnlinePresetId; label: string; baseUrl: string; model: string; appVoices: boolean; note: string }[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini-tts',
    appVoices: false,
    note: 'Needs an OpenAI API key (platform.openai.com). Each character gets a similar OpenAI voice.',
  },
  {
    id: 'kokoro-server',
    label: 'Kokoro server on this PC',
    baseUrl: 'http://localhost:8880/v1',
    model: 'kokoro',
    appVoices: true,
    note: 'The same voices as "On this PC", but many times faster, especially with a graphics card. Run it with Docker: docker run -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu (or kokoro-fastapi-gpu). No key needed.',
  },
  {
    id: 'custom',
    label: 'Other (OpenAI-compatible)',
    baseUrl: '',
    model: '',
    appVoices: false,
    note: 'Any service with an OpenAI-style /audio/speech address.',
  },
];

export interface OnlineVoiceSettings {
  preset: OnlinePresetId;
  baseUrl: string;
  key: string;
  model: string;
  /** Send the app's voice names (af_heart, bm_george…) as they are; otherwise pick a similar OpenAI voice. */
  appVoices: boolean;
}

export interface VoiceSettings {
  source: VoiceSourceId;
  online: OnlineVoiceSettings;
}

const STORAGE_KEY = 'animation-studio-voice-source';

export function onlinePreset(id: OnlinePresetId, key = ''): OnlineVoiceSettings {
  const preset = ONLINE_PRESETS.find((p) => p.id === id) ?? ONLINE_PRESETS[0];
  return { preset: preset.id, baseUrl: preset.baseUrl, model: preset.model, appVoices: preset.appVoices, key };
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = { source: 'local', online: onlinePreset('openai') };

/** Kept in this browser only (with any key typed), like the AI settings. */
export function loadVoiceSettings(): VoiceSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<VoiceSettings> | null;
    if (!saved) return DEFAULT_VOICE_SETTINGS;
    return {
      source: VOICE_SOURCES.some((s) => s.id === saved.source) ? saved.source! : 'local',
      online: { ...DEFAULT_VOICE_SETTINGS.online, ...saved.online },
    };
  } catch {
    return DEFAULT_VOICE_SETTINGS;
  }
}

export function saveVoiceSettings(settings: VoiceSettings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage full or blocked: the choice lasts for this visit only.
  }
}

/** What is still missing before the online service can be used, or null. */
export function missingOnlineSetting(online: OnlineVoiceSettings): string | null {
  if (!online.baseUrl.trim()) return 'Type the address of the voice service.';
  if (!online.model.trim()) return 'Type the voice model name.';
  if (online.preset === 'openai' && !online.key.trim()) return 'Paste an OpenAI API key, or pick another voice source.';
  return null;
}

const OPENAI_FEMALE = ['nova', 'shimmer', 'coral', 'sage', 'alloy'];
const OPENAI_MALE = ['onyx', 'echo', 'ash', 'fable', 'verse'];

/** A similar OpenAI voice for one of the app's voices: same gender, and different app voices stay different. */
export function openAiVoiceFor(voice: string): string {
  const list = voice[1] === 'm' ? OPENAI_MALE : OPENAI_FEMALE;
  let hash = 0;
  for (const ch of voice) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return list[hash % list.length];
}

async function errorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: { message?: string } | string; detail?: unknown; message?: string };
    const error = typeof body.error === 'string' ? body.error : body.error?.message;
    return error ?? body.message ?? (typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail ?? ''));
  } catch {
    return response.statusText;
  }
}

/** Speaks a line with the online service and returns it as audio, at the pitch asked for. */
export async function speakOnline(text: string, voice: string, speed: number, pitch: number, online: OnlineVoiceSettings): Promise<Blob> {
  const address = `${online.baseUrl.trim().replace(/\/+$/, '')}/audio/speech`;
  let response: Response;
  try {
    response = await fetch(address, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(online.key.trim() && { Authorization: `Bearer ${online.key.trim()}` }) },
      body: JSON.stringify({
        model: online.model.trim(),
        input: text,
        voice: online.appVoices ? voice : openAiVoiceFor(voice),
        // Spoken at speed / pitch, then resampled, as the local voices are (see shiftPitch).
        speed: Math.min(Math.max(speed / pitch, 0.25), 4),
        response_format: 'wav',
      }),
    });
  } catch {
    throw new Error(`Could not reach the voice service at ${online.baseUrl}. Is the address right, and is it running?`);
  }
  if (!response.ok) throw new Error(`The voice service said: ${await errorMessage(response)} (${response.status})`);
  const audio = await response.blob();
  if (Math.abs(pitch - 1) < 1e-3) return audio;
  const buffer = await audioEngine.decode(audio);
  const mono = new Float32Array(buffer.length);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const channel = buffer.getChannelData(c);
    for (let i = 0; i < mono.length; i++) mono[i] += channel[i] / buffer.numberOfChannels;
  }
  return encodeWav(shiftPitch(mono, pitch), buffer.sampleRate);
}

/** Speaks a line with the chosen source (draft has no audio: see draftVoice). */
export function speak(text: string, spoken: SpokenWith, settings: VoiceSettings): Promise<Blob> {
  const { voice, speed, pitch } = spoken;
  return settings.source === 'online' ? speakOnline(text, voice, speed, pitch, settings.online) : synthesize(text, voice, speed, pitch);
}

/** Loads whatever the chosen source needs ahead of time. */
export function warmUpVoices(settings: VoiceSettings) {
  if (settings.source === 'local') warmUpTts();
}

/** Asset ids of draft lines start with this: no recording is stored for them. */
export const DRAFT_PREFIX = 'draft:';
export const isDraftVoice = (assetId: string) => assetId.startsWith(DRAFT_PREFIX);

const PAUSE = /[,;:.!?…—]/;

/** How long a line takes to say, in seconds, measured against the local voices. */
export function estimateSpeech(text: string, speed = 1): number {
  const words = text.split(/\s+/).filter((w) => /\p{L}|\p{N}/u.test(w)).length;
  const pauses = [...text].filter((c) => PAUSE.test(c)).length;
  return Math.max(0.6, (0.25 + words * 0.36 + pauses * 0.18) / Math.max(speed, 0.1));
}

const VOWEL_SHAPES: Record<string, Viseme> = { a: 'aa', e: 'ee', i: 'ih', y: 'ih', o: 'oh', u: 'ou' };

/**
 * Mouth movement for a line that has no recording yet: one opening per syllable, shaped by its vowel,
 * closed at commas and full stops. Not as exact as listening to a voice, but it reads as speech.
 */
export function textLipSync(text: string, duration: number, rate = 30): LipSync {
  type Unit = { shape: Viseme | null; weight: number };
  const units: Unit[] = [];
  for (const token of text.toLowerCase().split(/(\s+|[,;:.!?…—])/)) {
    if (!token.trim()) continue;
    if (PAUSE.test(token)) {
      units.push({ shape: null, weight: 0.6 });
      continue;
    }
    const groups = token.match(/[aeiouy]+/g) ?? (/\p{L}|\p{N}/u.test(token) ? ['a'] : []);
    for (const g of groups) units.push({ shape: VOWEL_SHAPES[g[0]] ?? 'aa', weight: 1 });
  }
  const frames = Math.max(1, Math.ceil(duration * rate));
  const total = units.reduce((n, u) => n + u.weight, 0) || 1;
  const open: number[] = [];
  const shape: Viseme[] = [];
  let unit = 0;
  let unitStart = 0;
  let lastShape: Viseme = 'aa';
  for (let f = 0; f < frames; f++) {
    const at = (f / frames) * total;
    while (unit < units.length - 1 && at >= unitStart + units[unit].weight) unitStart += units[unit++].weight;
    const u = units[unit];
    if (!u || !u.shape) {
      open.push(0);
      shape.push(lastShape);
      continue;
    }
    const phase = Math.min(Math.max((at - unitStart) / u.weight, 0), 1);
    // Open and close once per syllable, never quite shut inside a word, with a little variety.
    const wide = u.shape === 'aa' || u.shape === 'oh' ? 0.85 : 0.6;
    open.push(Math.round((0.12 + (wide - 0.12) * Math.sin(Math.PI * phase)) * 100) / 100);
    shape.push((lastShape = u.shape));
  }
  open[open.length - 1] = 0;
  return { rate, open, shape };
}

/** A line of a draft: estimated length and mouth movement, no audio yet. */
export function draftVoice(text: string, spoken: SpokenWith): PreparedVoice & { tts: SpokenWith } {
  const duration = Math.round(estimateSpeech(text, spoken.speed) * 1000) / 1000;
  return { assetId: `${DRAFT_PREFIX}${crypto.randomUUID()}`, label: text, duration, lipSync: textLipSync(text, duration), tts: spoken };
}
