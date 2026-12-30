import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveDirections } from '../script/directions';
import { parseScript } from '../script/parse';
import { AiError, chatWithFallback, fallbackModels, forgetBusy, isTinyModel, listModels, missingSetting, providerSettings, sseReader, streamChat } from './llm';
import { cleanScript, repairMessages, scriptIssues, storyMessages, type CleanNotes } from './prompt';

describe('storyMessages', () => {
  it('asks for the format, the known directions, the length and the cast', () => {
    const alex = { name: 'Alex', kind: 'man', description: 'adult man', where: 'left' };
    const [system, user] = storyMessages({ idea: 'Two cats find a box.', length: 'short', characters: [alex], narrator: true });
    expect(system.role).toBe('system');
    expect(system.content).toContain('Name: what they say (direction, direction)');
    expect(system.content).toContain('wave');
    expect(system.content).toContain('Begin with a Narrator line');
    expect(user.content).toContain('Two cats find a box.');
    expect(user.content).toContain('8 to 12 lines in 1 scene');
    expect(user.content).toContain('Alex');
  });

  it('can leave out the narrator and the cast', () => {
    const [system, user] = storyMessages({ idea: 'x', length: 'long', characters: [], narrator: false });
    expect(system.content).toContain('Do not use a Narrator');
    expect(system.content).not.toContain('Narrator: It was the first day');
    expect(user.content).not.toContain('Main characters');
  });
});

describe('choosing by the story, then for variety', () => {
  it('names the place the idea mentions, else suggests a few at random', () => {
    const [, beach] = storyMessages({ idea: 'Two crabs race on the beach.', length: 'short', characters: [], narrator: false });
    expect(beach.content).toContain('The idea takes place in: beach.');
    const [, open] = storyMessages({ idea: 'Two friends share a secret.', length: 'short', characters: [], narrator: false });
    expect(open.content).toMatch(/Places to consider for variety, only if one suits the story/);
  });

  it('lists places in a different order each time, with no default', () => {
    const firstPlace = (seed: number) => {
      let x = seed;
      const random = () => ((x = (x * 9301 + 49297) % 233280) / 233280);
      const system = storyMessages({ idea: 'x', length: 'short', characters: [], narrator: false }, random)[0].content;
      return /### 6b\. Places[^\n]*\n- ([a-z ]+)/.exec(system)![1];
    };
    expect(new Set([1, 2, 3, 4, 5, 6, 7, 8].map(firstPlace)).size).toBeGreaterThan(2);
    const system = storyMessages({ idea: 'x', length: 'short', characters: [], narrator: false })[0].content;
    expect(system).toContain('The park is not a default place.');
  });
});

describe('words other AI apps write', () => {
  it('reads common feeling words as the nearest face', () => {
    expect(resolveDirections(['funny', 'laughing', 'curious', 'embarrassed', 'grumpy', 'relieved'])).toMatchObject({ unknown: [] });
    expect(resolveDirections(['funny']).expression).toBe('happy');
    expect(resolveDirections(['curious']).expression).toBe('surprised');
  });

  it('keeps pointing at a prop when tidying a reply', () => {
    const notes: CleanNotes = { dropped: [], commented: [] };
    const script = cleanScript(['Scene: park', 'Props: apple (at the bench)', 'Bruno: Can I have it? (happy, points at the apple)'].join('\n'), notes);
    expect(script).toContain('(happy, points at the apple)');
    expect(notes.dropped).toEqual([]);
  });

  it('tells the AI which feelings and targets it may use', () => {
    const system = storyMessages({ idea: 'x', length: 'short', characters: [], narrator: false })[0].content;
    expect(system).toContain('ONLY these 5 words: happy, sad, angry, surprised, calm');
    expect(system).toContain('COMMON MISTAKES');
    expect(system).toContain('(shrug, funny) → (shrug, happy)');
    expect(system).toContain('Only one prop action per line');
    expect(system).toContain('Sound effects, ONLY these');
    expect(system).toMatch(/ONLY these[^\n]*growl/);
  });
});

describe('cleanScript', () => {
  it('turns typical model output into a script that parses without problems', () => {
    const raw = [
      '<think>The user wants a story about cats…</think>',
      '```',
      'Title: The Box',
      '**NARRATOR:** It was a rainy day.',
      '- **Mia** (excited): "Look, a box!" ',
      'Leo: (waves happily) Hi Mia! (smiles)',
      '*(Mia jumps into the box)*',
      '(Beat)',
      '(pause for 2 seconds)',
      'Mia: Come in, there is room for two. (point, giggling, slow)',
      'Leo: (laughs)',
      '```',
    ].join('\n');
    const script = cleanScript(raw);
    expect(script).toBe(
      [
        'Title: The Box',
        'Narrator: It was a rainy day.',
        'Mia: Look, a box! (excited)',
        'Leo: Hi Mia! (waves, happily, smiles)',
        '# (Mia jumps into the box)',
        '(pause 1)',
        '(pause 2)',
        'Mia: Come in, there is room for two. (point, giggling, slow)',
        'Leo: (laughs)',
      ].join('\n'),
    );
    expect(parseScript(script).problems).toEqual([]);
  });

  it('keeps the place and stage moves, in the app’s words', () => {
    const script = cleanScript(
      ['**Setting:** A sunny park', 'Mia: Hi Leo! (walks over to Leo, waves)', 'Leo: Bye! (exits)', 'Mia: Wait! (runs to the bench)'].join('\n'),
    );
    expect(script).toBe(
      ['Scene: A sunny park', 'Mia: Hi Leo! (walks over to leo, waves)', 'Leo: Bye! (exits)', 'Mia: Wait! (runs to the bench)'].join('\n'),
    );
    const { lines, problems } = parseScript(script);
    expect(problems).toEqual([]);
    expect(lines.map((l) => l.kind === 'speech' && l.move?.kind)).toEqual([false, 'to', 'leave', 'to']);
  });

  it('keeps cast, scenes, weather, positions and silent actions, and drops moves to places that do not exist', () => {
    const script = cleanScript(
      [
        '**Characters:** Mia (girl), Pip (duck)',
        'EXT. BEACH - NIGHT',
        'Weather: light rain',
        'Mia: (stands at the umbrella, facing Pip)',
        'Pip: (at far left)',
        'Mia: Look at the stars! (looks at the stars, points at the sea)',
        'Pip: (walks to the kitchen, sad)',
        'Pip: (shrugs)',
        'Scene 2 (living room, morning):',
        'Mia: Home again. (sits on the sofa, close-up)',
      ].join('\n'),
    );
    expect(script).toBe(
      [
        'Cast: Mia (girl), Pip (duck)',
        'Scene: BEACH, NIGHT',
        'Weather: light rain',
        'Mia: (stands at the umbrella, facing pip)',
        'Pip: (at far left)',
        'Mia: Look at the stars! (points at the sea)',
        'Pip: (sad)',
        'Pip: (shrugs)',
        'Scene: living room, morning',
        'Mia: Home again. (sits on the sofa, close-up)',
      ].join('\n'),
    );
    const { lines, problems } = parseScript(script);
    expect(problems).toEqual([]);
    expect(lines.filter((l) => l.kind === 'place').map((l) => l.kind === 'place' && [l.world, l.light])).toEqual([
      ['beach', 'night'],
      ['home', 'morning'],
    ]);
  });

  it('tells the AI about places, spots and moves', () => {
    const [system] = storyMessages({ idea: 'x', length: 'short', characters: [], narrator: true });
    expect(system.content).toContain('Scene: <place>, <time of day>, <weather>, <wind>');
    expect(system.content).toContain('- park (outdoors)');
    expect(system.content).toContain('bench (seat)');
    expect(system.content).toContain('living room (indoors');
    expect(system.content).toContain('walk to <name>');
    expect(system.content).toContain('Cast: Name (kind, clothes)');
    expect(system.content).toContain('morning, day, evening, night');
    expect(system.content).toContain('clear, cloudy, rain, storm, snow, fog');
    expect(system.content).toContain('facing');
    expect(system.content).toContain('close-up');
    expect(system.content).toContain('duck');
  });

  it('gives the AI an example that uses props, sounds, cards and cameras and parses cleanly', () => {
    const [system] = storyMessages({ idea: 'x', length: 'short', characters: [], narrator: true });
    const example = system.content.split(/## 8\. EXAMPLE[^\n]*\n/)[1];
    const cleaned = cleanScript(example);
    expect(cleaned.toLowerCase().split('\n')).toEqual(example.toLowerCase().split('\n'));
    const { lines, problems } = parseScript(cleaned);
    expect(problems).toEqual([]);
    const kinds = new Set(lines.map((l) => l.kind));
    for (const kind of ['title', 'cast', 'props', 'sound', 'caption', 'end', 'setting']) expect(kinds).toContain(kind);
    const acting = lines.filter((l) => l.kind === 'speech' || l.kind === 'action');
    expect(acting.some((l) => 'prop' in l && l.prop?.action === 'throw')).toBe(true);
    expect(acting.some((l) => 'interact' in l && l.interact?.kind === 'hug')).toBe(true);
    expect(acting.some((l) => 'tone' in l && l.tone === 'whisper')).toBe(true);
    expect(acting.some((l) => 'camera' in l && l.camera === 'two')).toBe(true);
  });

  it('keeps the new kinds of line and turns screenplay transitions into script lines', () => {
    const cleaned = cleanScript(
      ['Title: "The Lost Key"', 'Props: key (at the bench)', 'Mia: Look! (picks up the key, door knock)', 'FADE OUT.', 'Music: sad', 'THE END'].join('\n'),
    );
    expect(cleaned.split('\n')).toEqual([
      'Title: The Lost Key',
      'Props: key (at the bench)',
      'Mia: Look! (picks up the key, door knock)',
      'Transition: fade',
      'Music: sad',
      'The End',
    ]);
  });

  it('hides unfinished reasoning while the answer is still streaming', () => {
    expect(cleanScript('<think>Let me plan the')).toBe('');
  });
});

describe('sseReader', () => {
  it('joins events split across chunks and skips comments and [DONE]', () => {
    const seen: unknown[] = [];
    const feed = sseReader((d) => seen.push(d));
    feed(': OPENROUTER PROCESSING\n\ndata: {"a"');
    feed(':1}\n\ndata: {"a":2}\r\ndata: [DONE]\n');
    expect(seen).toEqual([{ a: 1 }, { a: 2 }]);
  });
});

describe('AI settings', () => {
  it('says what is missing', () => {
    const s = providerSettings('openrouter');
    expect(missingSetting(s)).toMatch(/model/);
    expect(missingSetting({ ...s, model: 'qwen/x:free' })).toMatch(/API key/);
    expect(missingSetting({ ...s, model: 'qwen/x:free', keys: { openrouter: 'k' } })).toBeNull();
    expect(missingSetting(providerSettings('custom'))).toBeNull();
  });
});

describe('choosing models', () => {
  it('spots models too small to write a script', () => {
    expect(isTinyModel('liquid/lfm-3-1.7b:free')).toBe(true);
    expect(isTinyModel('google/gemma-4-26b-a4b-it:free')).toBe(false);
    expect(isTinyModel('nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free')).toBe(false);
    expect(isTinyModel('z-ai/glm-5.3:free')).toBe(false);
  });

  const LISTED = ['google/gemma-4-26b-a4b-it:free', 'liquid/lfm-3-1.7b:free', 'openrouter/free', 'z-ai/glm-5.3:free', 'qwen/qwen-max', 'nvidia/x-70b:free', 'meta/y:free'].map(
    (id) => ({ id, free: id.endsWith(':free') || id === 'openrouter/free' }),
  );

  it('lines up good free models after the chosen one, and the free router last', () => {
    forgetBusy();
    expect(fallbackModels('google/gemma-4-31b-it:free', LISTED)).toEqual([
      'google/gemma-4-31b-it:free',
      'google/gemma-4-26b-a4b-it:free',
      'z-ai/glm-5.3:free',
      'nvidia/x-70b:free',
      'meta/y:free',
      'openrouter/free',
    ]);
    expect(fallbackModels('google/gemma-4-31b-it:free', LISTED, 2)).toEqual([
      'google/gemma-4-31b-it:free',
      'google/gemma-4-26b-a4b-it:free',
      'z-ai/glm-5.3:free',
      'openrouter/free',
    ]);
  });

  it('tries models that were busy a moment ago last, and moves past a model that rejects the request', async () => {
    forgetBusy();
    const sse = (events: string[]) =>
      new Response(events.map((e) => `data: ${e}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
    const answers: Record<string, () => Response> = {
      'google/gemma-4-31b-it:free': () => Response.json({ error: { message: 'Provider returned error' } }, { status: 429 }),
      'google/gemma-4-26b-a4b-it:free': () => Response.json({ error: { message: 'Provider returned error' } }, { status: 429 }),
      'z-ai/glm-5.3:free': () => Response.json({ error: { message: 'requires a tools array' } }, { status: 400 }),
      'nvidia/x-70b:free': () => sse(['{"choices":[{"delta":{"content":"Mia: Hi!"}}]}']),
    };
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => answers[JSON.parse(init.body as string).model]());
    const settings = { ...providerSettings('openrouter'), keys: { openrouter: 'k' } };
    const result = await chatWithFallback(settings, [], fallbackModels('google/gemma-4-31b-it:free', LISTED), { onText() {}, onTry() {} });
    expect(result.model).toBe('nvidia/x-70b:free');
    expect(fallbackModels('meta/y:free', LISTED)).toEqual(['meta/y:free', 'z-ai/glm-5.3:free', 'nvidia/x-70b:free', 'google/gemma-4-26b-a4b-it:free', 'openrouter/free']);
    forgetBusy();
    vi.unstubAllGlobals();
  });
});

describe('listModels', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('puts free models first, preferring Qwen, then other good families', async () => {
    const ids = ['liquid/lfm-3-1.7b:free', 'qwen/qwen-max', 'openrouter/free', 'google/gemma-4-26b-a4b-it:free', 'google/gemma-4-31b-it:free', '~z-ai/glm-latest:free'];
    const data = [
      ...ids.map((id) => ({ id })),
      { id: 'google/lyria-3-pro-preview', pricing: { prompt: '0', completion: '0' }, architecture: { output_modalities: ['text', 'audio'] } },
    ];
    vi.stubGlobal('fetch', async () => Response.json({ data }));
    const models = await listModels(providerSettings('openrouter'));
    expect(models.map((m) => m.id)).toEqual([
      'google/gemma-4-31b-it:free',
      'google/gemma-4-26b-a4b-it:free',
      'liquid/lfm-3-1.7b:free',
      'openrouter/free',
      'qwen/qwen-max',
    ]);
    expect(models.map((m) => m.free)).toEqual([true, true, true, false, false]);
  });
});

describe('streamChat', () => {
  afterEach(() => vi.unstubAllGlobals());

  const sse = (events: string[]) =>
    new Response(events.map((e) => `data: ${e}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });

  it('streams the answer and sends the key', async () => {
    const fetchMock = vi.fn(async () =>
      sse(['{"choices":[{"delta":{"content":"Mia: "}}]}', '{"choices":[{"delta":{"content":"Hi!"}}]}', '[DONE]']),
    );
    vi.stubGlobal('fetch', fetchMock);
    const chunks: string[] = [];
    const settings = { ...providerSettings('dashscope'), keys: { dashscope: 'secret' } };
    const result = await streamChat(settings, [{ role: 'user', content: 'hi' }], { onText: (c) => chunks.push(c) });
    expect(result).toEqual({ text: 'Mia: Hi!', model: 'qwen-plus' });
    expect(chunks).toEqual(['Mia: ', 'Hi!']);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer secret');
    expect(JSON.parse(init.body as string)).toMatchObject({ model: 'qwen-plus', stream: true });
  });

  it('on OpenRouter, keeps thinking short and asks only for the chosen model', async () => {
    const fetchMock = vi.fn(async () => sse(['{"choices":[{"delta":{"content":"Mia: Hi!"}}]}']));
    vi.stubGlobal('fetch', fetchMock);
    const settings = { ...providerSettings('openrouter'), model: 'google/gemma-4-31b-it:free', keys: { openrouter: 'k' } };
    await streamChat(settings, [], { onText() {} });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ model: 'google/gemma-4-31b-it:free', reasoning: { effort: 'low', exclude: true } });
    expect(body.models).toBeUndefined();
  });

  it('falls back to the next model when one is busy or only thinks, but not on a bad key', async () => {
    const answers: Record<string, () => Response> = {
      a: () => Response.json({ error: { message: 'Provider returned error' } }, { status: 429 }),
      b: () => sse(['{"choices":[{"delta":{},"finish_reason":"length"}]}']),
      c: () => sse(['{"choices":[{"delta":{"content":"Mia: Hi!"}}]}']),
    };
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => answers[JSON.parse(init.body as string).model]());
    const tried: string[] = [];
    const settings = { ...providerSettings('openrouter'), keys: { openrouter: 'k' } };
    const result = await chatWithFallback(settings, [], ['a', 'b', 'c'], { onText() {}, onTry: (m) => tried.push(m) });
    expect(tried).toEqual(['a', 'b', 'c']);
    expect(result).toEqual({ text: 'Mia: Hi!', model: 'c' });

    await expect(chatWithFallback(settings, [], ['a', 'b'], { onText() {}, onTry() {} })).rejects.toThrow(/None of the 2 models/);

    vi.stubGlobal('fetch', async () => Response.json({}, { status: 401 }));
    tried.length = 0;
    await expect(chatWithFallback(settings, [], ['a', 'c'], { onText() {}, onTry: (m) => tried.push(m) })).rejects.toThrow(/API key/);
    expect(tried).toEqual(['a']);
  });

  it('says when a model only thought and wrote nothing', async () => {
    vi.stubGlobal('fetch', async () =>
      sse(['{"choices":[{"delta":{"content":"","reasoning":"Let me plan…"}}]}', '{"choices":[{"delta":{},"finish_reason":"length"}]}']),
    );
    await expect(streamChat(providerSettings('custom'), [], { onText() {} })).rejects.toThrow(/used its whole answer on thinking/);
  });

  it('explains errors in plain words', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ error: { message: 'Invalid key' } }, { status: 401 }));
    await expect(streamChat(providerSettings('custom'), [], { onText() {} })).rejects.toThrow(
      new AiError('The API key was not accepted (Invalid key).'),
    );
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(streamChat(providerSettings('custom'), [], { onText() {} })).rejects.toThrow(/Could not reach localhost:11434/);
  });
});

describe('what the AI is told about the app and the project', () => {
  it('lists every character look, place, spot, animation and expression the app has', async () => {
    const { CHARACTER_LOOKS } = await import('../engine/characters');
    const { WORLDS } = await import('../engine/worlds');
    const { assetCatalogue } = await import('./prompt');
    const { SCRIPT_MOTIONS } = await import('../script/directions');
    const text = assetCatalogue().join('\n');
    for (const look of CHARACTER_LOOKS) expect(text).toContain(look.description);
    for (const world of WORLDS.filter((w) => !w.grid)) {
      expect(text).toContain(`- ${world.name.toLowerCase()} (`);
      for (const spot of world.spots) expect(text).toContain(spot.id);
    }
    for (const { word } of SCRIPT_MOTIONS) expect(text).toContain(word);
    // Only the word to write: synonym lists are left out to keep the prompt short.
    expect(text).not.toContain('also:');
    for (const word of ['happy', 'sad', 'angry', 'surprised', 'calm', 'morning', 'night', 'storm', 'snow', 'windy', 'far left']) expect(text).toContain(word);
    // Every animation word the AI is given really plays that animation.
    for (const { word, motion } of SCRIPT_MOTIONS) expect(resolveDirections([word]).motion, word).toBe(motion.id);
  });

  it('describes the project’s characters, imported ones included, and where it takes place', async () => {
    const { createCharacter } = await import('../engine/project');
    const { projectForStory } = await import('./prompt');
    const mia = createCharacter({ type: 'look', look: 'zoe' }, 'Mia');
    mia.transform.position = [2.5, 0, -1.3];
    const robo = createCharacter({ type: 'vrm', assetId: 'x', fileName: 'robo.vrm' }, 'Robo');
    robo.transform.position = [-2, 0, 0];
    const scene = { duration: 5, fps: 30, entities: [mia, robo], shots: [], narration: [], world: 'park', light: 'evening' as const };
    const project = projectForStory(scene);
    expect(project.characters).toEqual([
      { name: 'Mia', kind: 'girl', description: expect.stringContaining('pigtails'), where: 'near the bench' },
      { name: 'Robo', kind: 'imported 3D model', description: expect.stringContaining('robo.vrm'), where: 'left' },
    ]);
    const [, user] = storyMessages({ idea: 'x', length: 'short', narrator: false, ...project });
    expect(user.content).toContain('- Mia: girl');
    expect(user.content).toContain('- Robo: imported 3D model');
    expect(user.content).toContain('park, evening');
  });
});

describe('self-repair', () => {
  it('lists what the app could not use and asks for a corrected script', () => {
    const notes: CleanNotes = { dropped: [], commented: [] };
    const raw = ['Here is your story!', 'Scene: park', 'Mia: Hi! (juggles flaming torches, happy)', 'Leo: (walk to the fridge)', 'Mia: Bye.'].join('\n');
    const script = cleanScript(raw, notes);
    const issues = scriptIssues(script, notes, 'studio');
    expect(issues.some((i) => i.includes('"juggles flaming torches"'))).toBe(true);
    expect(issues.some((i) => i.includes('"walk to the fridge"'))).toBe(true);
    expect(issues.some((i) => i.includes('Here is your story!'))).toBe(true);

    const messages = repairMessages([{ role: 'user', content: 'idea' }], raw, issues);
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(messages[2].content).toContain('juggles flaming torches');
    expect(messages[2].content).toContain('Output ONLY the script');
  });

  it('finds nothing to fix in a good script', () => {
    const notes: CleanNotes = { dropped: [], commented: [] };
    const script = cleanScript(['Scene: park', 'Mia: Hi! (wave, happy)', 'Leo: Hello. (walk to Mia)'].join('\n'), notes);
    expect(scriptIssues(script, notes)).toEqual([]);
  });
});

describe('story length and other AI apps', () => {
  it('plans lines and scenes for a custom length', async () => {
    const { storyLengthPlan, describeSeconds } = await import('./prompt');
    expect(storyLengthPlan('short').seconds).toBe(30);
    const five = storyLengthPlan({ seconds: 300 });
    const [low, high] = five.lines.split(' to ').map(Number);
    expect(low).toBeGreaterThan(55);
    expect(high).toBeLessThan(95);
    expect(five.scenes).toBe('5 or 6 scenes');
    expect(storyLengthPlan({ seconds: 3 }).seconds).toBe(15);
    expect(storyLengthPlan({ seconds: 5000 }).seconds).toBe(600);
    expect(describeSeconds(90)).toBe('1 min 30 s');
    const [, user] = storyMessages({ idea: 'x', length: { seconds: 90 }, characters: [], narrator: false });
    expect(user.content).toContain('about 1 min 30 s');
  });

  it('turns the AI instructions into one prompt for another app', async () => {
    const { externalPrompt, externalFixPrompt } = await import('./prompt');
    const prompt = externalPrompt(storyMessages({ idea: 'Two cats find a box.', length: 'short', characters: [], narrator: true }));
    expect(prompt).toContain('SCRIPT FORMAT');
    // Organised in numbered sections, in the order a writer needs them.
    const order = ['YOUR JOB', 'WRITE A GOOD STORY', 'DIRECT IT', 'SCRIPT FORMAT', 'RULES', 'CATALOGUE', 'COMMON MISTAKES', 'EXAMPLE', 'MY STORY', 'BEFORE YOU REPLY'];
    const at = order.map((h) => prompt.indexOf(h));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(prompt).toContain('Story idea: Two cats find a box.');
    expect(prompt).toContain('Reply with ONLY the script');
    expect(externalFixPrompt(['"Moon" is not a place.'])).toContain('- "Moon" is not a place.');
  });
});
