import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SCRIPT, allVoiceClips, createDefaultProject } from '../engine/project';
import { buildFromScript } from '../script/build';
import { DEFAULT_VOICE_SETTINGS, estimateSpeech, isDraftVoice, onlinePreset, openAiVoiceFor, speakOnline, textLipSync } from './voiceSource';

afterEach(() => vi.unstubAllGlobals());

describe('voice sources', () => {
  it('estimates how long a line takes close to the recorded voices', () => {
    // Recorded with the local voices: 2.33 s and 2.13 s.
    expect(estimateSpeech('Hello there, how are you?')).toBeCloseTo(2.33, 0);
    expect(estimateSpeech('I am fine, thanks!')).toBeCloseTo(2.13, 0);
    expect(estimateSpeech('Hello there, how are you?', 2)).toBeLessThan(estimateSpeech('Hello there, how are you?'));
  });

  it('moves the mouth once per syllable and closes it at pauses', () => {
    const sync = textLipSync('Hello, Mia!', 1.5);
    expect(sync.open).toHaveLength(45);
    expect(Math.max(...sync.open)).toBeGreaterThan(0.5);
    // "Hel-lo" , "Mi-a": open and close several times, with a shut mouth at the comma.
    const peaks = sync.open.filter((v, i, a) => i > 0 && i < a.length - 1 && v > a[i - 1] && v >= a[i + 1]).length;
    expect(peaks).toBeGreaterThanOrEqual(3);
    expect(sync.open.some((v, i) => i > 3 && i < 40 && v === 0)).toBe(true);
    expect(sync.open.at(-1)).toBe(0);
    expect(sync.shape).toContain('oh');
  });

  it('gives each app voice a similar OpenAI voice of the same gender', () => {
    expect(['onyx', 'echo', 'ash', 'fable', 'verse']).toContain(openAiVoiceFor('am_michael'));
    expect(['nova', 'shimmer', 'coral', 'sage', 'alloy']).toContain(openAiVoiceFor('af_heart'));
    expect(openAiVoiceFor('af_heart')).toBe(openAiVoiceFor('af_heart'));
  });

  it('asks an OpenAI-style service for each line', async () => {
    const fetch = vi.fn(async () => new Response(new Blob(['RIFF']), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    await speakOnline('Hi!', 'bm_george', 1.2, 1, { ...onlinePreset('openai'), key: 'k' });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.openai.com/v1/audio/speech');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer k');
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ model: 'gpt-4o-mini-tts', input: 'Hi!', speed: 1.2, response_format: 'wav' });
    expect(['onyx', 'echo', 'ash', 'fable', 'verse']).toContain(body.voice);

    await speakOnline('Hi!', 'bm_george', 1, 1, onlinePreset('kokoro-server'));
    const [kokoroUrl, kokoroInit] = fetch.mock.calls[1] as unknown as [string, RequestInit];
    expect(kokoroUrl).toBe('http://localhost:8880/v1/audio/speech');
    expect(JSON.parse(kokoroInit.body as string).voice).toBe('bm_george');
    expect((kokoroInit.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it('explains what the service said when it refuses', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: 'Invalid key' } }), { status: 401 })));
    await expect(speakOnline('Hi', 'af_heart', 1, 1, onlinePreset('openai', 'x'))).rejects.toThrow('Invalid key');
  });

  it('builds a draft at once, with timing and mouth movement but no recordings', async () => {
    const settings = { ...DEFAULT_SCRIPT, text: 'Mia: Hello there, how are you?\nSam: I am fine, thanks!' };
    const { project } = await buildFromScript(createDefaultProject(), settings, () => {}, { ...DEFAULT_VOICE_SETTINGS, source: 'draft' });
    const clips = allVoiceClips(project.scene);
    expect(clips).toHaveLength(2);
    expect(clips.every((c) => isDraftVoice(c.assetId) && c.tts && c.lipSync.open.length > 10)).toBe(true);
    expect(clips[1].start).toBeGreaterThan(clips[0].start + clips[0].duration);
  });
});
