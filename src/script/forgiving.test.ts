import { describe, expect, it } from 'vitest';
import { editDistance, looksLikeTypo } from './forgiving';
import { parseScript, type ActionLine, type SpeechLine } from './parse';

const speech = (text: string) => parseScript(text).lines.filter((l): l is SpeechLine => l.kind === 'speech');

describe('scripts typed in other ways', () => {
  it('reads a feeling written before the colon, and screenplay marks', () => {
    const { lines, problems } = parseScript(['Mia (sad): I miss him.', 'NARRATOR (V.O.): Years passed.', "LEO (CONT'D): Me too."].join('\n'));
    expect(problems).toEqual([]);
    const [mia, narrator, leo] = lines as SpeechLine[];
    expect(mia).toMatchObject({ speaker: 'Mia', text: 'I miss him.', expression: 'sad' });
    expect(narrator).toMatchObject({ speaker: 'Narrator', text: 'Years passed.' });
    expect(leo).toMatchObject({ speaker: 'Leo', text: 'Me too.' });
  });

  it('never speaks directions that come first or in the middle of a line', () => {
    const [a, b] = speech(['Mia: (happy) Hello there!', 'Leo: Hi! (waves) How are you?'].join('\n'));
    expect(a).toMatchObject({ text: 'Hello there!', expression: 'happy' });
    expect(b.text).toBe('Hi! How are you?');
    expect(b.motion).toBeDefined();
  });

  it('reads bold names, list markers, chat-style actions and screenplay headings', () => {
    const { lines, problems } = parseScript(['INT. LIVING ROOM - NIGHT', '- **Mia:** Hello!', '2. Leo: *waves* Hi!'].join('\n'));
    expect(problems).toEqual([]);
    expect(lines[0]).toMatchObject({ kind: 'place', world: 'home', light: 'night' });
    expect(lines[1]).toMatchObject({ kind: 'speech', speaker: 'Mia', text: 'Hello!' });
    expect(lines[2]).toMatchObject({ kind: 'speech', speaker: 'Leo', text: 'Hi!' });
    expect((lines[2] as SpeechLine).motion).toBeDefined();
  });

  it('joins a line that runs on to the next one, keeping its first line number', () => {
    const { lines, problems } = parseScript(['Mia: Once upon a time there was a duck', 'who could not swim. (sad)', '', 'Leo: Oh no!'].join('\n'));
    expect(problems).toEqual([]);
    expect(lines[0]).toMatchObject({ lineNo: 1, text: 'Once upon a time there was a duck who could not swim.', expression: 'sad' });
    expect(lines[1]).toMatchObject({ lineNo: 4, speaker: 'Leo' });
  });

  it('still reports a stray line after a blank line', () => {
    const { problems } = parseScript(['Mia: Hello!', '', 'this is not a line'].join('\n'));
    expect(problems).toEqual([{ lineNo: 3, message: expect.stringContaining('name and a colon') }]);
  });

  it('reads a direction of several words by the words it knows', () => {
    const { lines, problems } = parseScript('Mia: Yes! (waves happily)');
    expect(problems).toEqual([]);
    expect(lines[0]).toMatchObject({ expression: 'happy' });
    expect((lines[0] as SpeechLine).motion).toBeDefined();
    const only = parseScript('Mia: (smiling and waving)');
    expect(only.problems).toEqual([]);
    expect((only.lines[0] as ActionLine).motion).toBeDefined();
  });

  it('leaves Cast and Props lines and their brackets as they are', () => {
    const { lines } = parseScript(['Cast: Mia (girl), Leo (boy)', 'Props: ball (at the bench)', 'Scene: park'].join('\n'));
    expect(lines[0]).toMatchObject({ kind: 'cast', looks: { mia: expect.any(String), leo: expect.any(String) } });
    expect(lines[1]).toMatchObject({ kind: 'props', items: [{ prop: 'ball', where: 'bench' }] });
  });
});

describe('names that are probably typos', () => {
  it('measures how far apart two names are', () => {
    expect(editDistance('mia', 'maia')).toBe(1);
    expect(looksLikeTypo('Maia', 'Mia')).toBe(true);
    expect(looksLikeTypo('Max', 'Mia')).toBe(false);
    expect(looksLikeTypo('Grandpa', 'Grandma')).toBe(true);
  });

  it('warns about a speaker who is not in the cast but nearly is', () => {
    const { problems } = parseScript(['Cast: Mia (girl), Leo (boy)', 'Mia: Hi Leo!', 'Maia: Where are you going?'].join('\n'));
    expect(problems).toEqual([{ lineNo: 3, message: expect.stringContaining('did you mean “Mia”') }]);
  });

  it('without a cast, takes the name used more often as the right one', () => {
    const { problems } = parseScript(['Mia: Hi!', 'Mia: Come here.', 'Mai: Coming!'].join('\n'));
    expect(problems.map((p) => p.lineNo)).toEqual([3]);
    expect(parseScript(['Mia: Hi!', 'Max: Hello!'].join('\n')).problems).toEqual([]);
  });
});
