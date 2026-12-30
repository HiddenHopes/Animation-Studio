import { afterEach, describe, expect, it, vi } from 'vitest';
import { joinPieces, speakablePieces } from '../audio/ttsText';
import type { Project } from '../engine/types';
import { AI_WAIT, AiError, chatWithFallback, providerSettings, streamChat } from '../story/llm';
import { buildFromScript } from './build';
import { parseScript, type ScriptProblem, type SpeechLine } from './parse';
import { planScene } from './plan';

// Speaking is faked: a line containing "fail" cannot be voiced; the rest come back as one-second clips.
vi.mock('../audio/voiceSource', async (original) => ({
  ...(await original<typeof import('../audio/voiceSource')>()),
  speak: vi.fn(async (text: string) => {
    if (text.includes('fail')) throw new Error('the voice model is busy');
    return new Blob(['x']);
  }),
}));
vi.mock('../audio/voice', () => ({
  prepareVoice: vi.fn(async (_file: Blob, label: string) => ({ assetId: `a-${label}`, label, duration: 1, lipSync: { rate: 30, open: [0], shape: ['aa'] } })),
}));

const empty = (): Project => ({ version: 1, name: 'T', scene: { duration: 5, fps: 30, entities: [], shots: [], narration: [] } });
const settingsFor = (text: string) => ({ text, voices: {}, autoCamera: false, gap: 'normal' as const });

describe('long lines for the voice', () => {
  it('keeps a short line whole and splits a long one at sentence ends', () => {
    expect(speakablePieces('Hello there!')).toEqual(['Hello there!']);
    const long = Array.from({ length: 12 }, (_, i) => `This is sentence number ${i + 1} of the story.`).join(' ');
    const pieces = speakablePieces(long, 120);
    expect(pieces.length).toBeGreaterThan(3);
    expect(pieces.every((p) => p.length <= 120 && /\.$/.test(p))).toBe(true);
    expect(pieces.join(' ')).toBe(long);
  });

  it('splits a long sentence at commas, then between words, never losing a word', () => {
    const sentence = `${'one, two, three, four, five, six, seven, eight'.repeat(4)} and no full stop at all`;
    const pieces = speakablePieces(sentence, 60);
    expect(pieces.every((p) => p.length <= 60)).toBe(true);
    expect(pieces.join(' ').replace(/\s+/g, ' ')).toBe(sentence);
  });

  it('joins the pieces with a short breath between them', () => {
    const joined = joinPieces([new Float32Array([1, 1]), new Float32Array([2])], 10, 0.2);
    expect([...joined]).toEqual([1, 1, 0, 0, 2]);
  });
});

describe('building when a line cannot be voiced', () => {
  it('keeps going, plays that line silently and says which line it was', async () => {
    const script = ['Mia: Hello!', 'Leo: This one will fail.', 'Mia: Bye!'].join('\n');
    const { project, problems } = await buildFromScript(empty(), settingsFor(script), () => {});
    expect(problems).toEqual([{ lineNo: 2, message: expect.stringContaining('could not be voiced (the voice model is busy)') }]);
    const clips = project.scene.entities.flatMap((e) => (e.kind === 'character' ? e.voices : []));
    expect(clips).toHaveLength(3);
    expect(clips.filter((c) => c.assetId.startsWith('a-'))).toHaveLength(2);
  });

  it('stops with the reason when no line at all can be voiced', async () => {
    await expect(buildFromScript(empty(), settingsFor('Mia: fail\nLeo: fail too'), () => {})).rejects.toThrow('the voice model is busy');
  });
});

describe('things a script asks for that cannot happen', () => {
  const plan = (text: string) => {
    const { lines } = parseScript(text);
    const voices = new Map(lines.filter((l): l is SpeechLine => l.kind === 'speech').map((l) => [l, { assetId: 'a', label: '', duration: 1, lipSync: { rate: 30, open: [0], shape: ['aa' as const] } }]));
    const problems: ScriptProblem[] = [];
    planScene(empty(), lines, voices, settingsFor(text), problems);
    return problems;
  };

  it('says so when someone walks to, or gives something to, a person who has left', () => {
    const problems = plan(['Props: apple (Mia)', 'Mia: Hi Leo!', 'Leo: Bye! (leave)', 'Mia: Wait! (walk to Leo)', 'Mia: Take it! (gives the apple to Leo)'].join('\n'));
    expect(problems.map((p) => p.lineNo)).toEqual([4, 5]);
    expect(problems[0].message).toContain('Leo is not on stage then');
  });

  it('reports nothing for a script that works', () => {
    expect(plan(['Mia: Hi Leo!', 'Leo: Hi! (walk to Mia)'].join('\n'))).toEqual([]);
  });
});

describe('AI answers that stall, drop or run out', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    AI_WAIT.first = 120_000;
    AI_WAIT.quiet = 60_000;
  });

  const encoder = new TextEncoder();
  /** A streamed answer that sends `events`, then stays open (or fails) like a stalled or dropped connection. */
  const hanging = (events: string[], then: 'hang' | 'drop') => (_url: string, init: RequestInit) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const e of events) controller.enqueue(encoder.encode(`data: ${e}\n\n`));
        if (then === 'drop') setTimeout(() => controller.error(new TypeError('network error')), 5);
        init.signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')));
      },
    });
    return Promise.resolve(new Response(body, { headers: { 'content-type': 'text/event-stream' } }));
  };
  const settings = { ...providerSettings('openrouter'), keys: { openrouter: 'k' } };
  const piece = (text: string) => JSON.stringify({ choices: [{ delta: { content: text } }] });

  it('gives up on a model that goes quiet, so the next one can be tried', async () => {
    AI_WAIT.quiet = 30;
    vi.stubGlobal('fetch', hanging([piece('Mia: ')], 'hang'));
    const error = await streamChat({ ...settings, model: 'slow' }, [], { onText() {} }).catch((e) => e);
    expect(error).toBeInstanceOf(AiError);
    expect(error).toMatchObject({ tryAnother: true, message: 'slow stopped answering.' });
  });

  it('tries the next model when the connection drops part way', async () => {
    vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
      JSON.parse(init.body as string).model === 'a'
        ? hanging([piece('Mia: ')], 'drop')(url, init)
        : Promise.resolve(new Response(`data: ${piece('Mia: Hi!')}\n\n`, { headers: { 'content-type': 'text/event-stream' } })),
    );
    const result = await chatWithFallback(settings, [], ['a', 'b'], { onText() {}, onTry() {} });
    expect(result.model).toBe('b');
  });

  it('stops at once when the user cancels, without trying another model', async () => {
    vi.stubGlobal('fetch', hanging([], 'hang'));
    const stop = new AbortController();
    const tried: string[] = [];
    const writing = chatWithFallback(settings, [], ['a', 'b'], { signal: stop.signal, onText() {}, onTry: (m) => tried.push(m) });
    setTimeout(() => stop.abort(), 10);
    await expect(writing).rejects.toThrow();
    expect(tried).toEqual(['a']);
  });

  it('marks an answer that ran out of room before its end', async () => {
    vi.stubGlobal('fetch', async () =>
      new Response(`data: ${piece('Mia: Once')}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'length' }] })}\n\n`, {
        headers: { 'content-type': 'text/event-stream' },
      }),
    );
    expect(await streamChat(settings, [], { onText() {} })).toMatchObject({ text: 'Mia: Once', cutOff: true });
  });
});
