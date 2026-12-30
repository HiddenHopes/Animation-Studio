import { describe, expect, it } from 'vitest';
import { parseScript } from './parse';
import { replaceToken, scriptTokens, tokenAt } from './tokens';

const SCRIPT = [
  'Title: The Lost Kite',
  'Cast: Mia (girl, red dress), Leo (boy, cap)',
  'Scene: park, morning, clear, breeze, happy music',
  'Props: red kite (Mia), ball (at the bench)',
  'Mia: (at the bench, facing Leo)',
  'Mia: Hello Leo, how are you? (happy, wave)',
  'Leo: I am fine. (walk to Mia, close-up)',
  'Sound: thunder',
  'Weather: rain',
  '(pause 2)',
  'The End',
].join('\n');

const at = (text: string, phrase: string, nth = 0) => {
  let i = -1;
  for (let n = 0; n <= nth; n++) i = text.indexOf(phrase, i + 1);
  return i;
};

describe('script tokens', () => {
  const tokens = scriptTokens(SCRIPT);
  const find = (phrase: string, nth = 0) => tokenAt(tokens, at(SCRIPT, phrase, nth) + 1);

  it('finds everything picked from a list, and nothing in the dialogue or title', () => {
    const kinds = Object.fromEntries(tokens.map((t) => [t.text, t.kind]));
    expect(kinds).toMatchObject({
      girl: 'kind',
      boy: 'kind',
      park: 'place',
      morning: 'light',
      clear: 'weather',
      breeze: 'wind',
      kite: 'prop',
      ball: 'prop',
      'at the bench': 'direction',
      'facing Leo': 'direction',
      wave: 'direction',
      'walk to Mia': 'direction',
      'close-up': 'direction',
      thunder: 'sound',
      rain: 'weather',
      'pause 2': 'pause',
    });
    expect(find('happy music')?.kind).toBe('music');
    expect(find('happy, wave')?.kind).toBe('direction');
    expect(find('Hello Leo')).toBeUndefined();
    expect(find('The Lost Kite')).toBeUndefined();
    expect(find('I am fine')).toBeUndefined();
    expect(find('Mia: Hello')?.kind).toBe('speaker');
  });

  it('offers fitting choices, its own kind first', () => {
    expect(find('park')!.groups[0].choices).toContain('beach');
    expect(find('girl')!.groups.flatMap((g) => g.choices)).toContain('duck');
    expect(find('(happy, wave)')!.groups[0].title).toBe('Feelings');
    expect(find('wave)')!.groups[0].title).toBe('Actions');
    expect(find('walk to Mia')!.groups[0]).toMatchObject({ title: 'Moves' });
    expect(find('walk to Mia')!.groups[0].choices).toContain('walk to Leo');
    expect(find('walk to Mia')!.groups[0].choices).toContain('walk to the pond');
    expect(find('close-up')!.groups[0].title).toBe('Camera');
    expect(find('facing Leo')!.groups[0].title).toBe('Facing');
    expect(find('thunder')!.groups[0].choices).toContain('knock');
    // Choices for props come from the scene's own props.
    expect(find('(happy, wave)')!.groups.find((g) => g.title === 'With props')!.choices).toContain('gives the red kite to Leo');
  });

  it('changes a token and keeps the script readable', () => {
    const changed = replaceToken(SCRIPT, find('park')!, 'beach').text;
    expect(changed).toContain('Scene: beach, morning, clear, breeze, happy music');
    const kite = replaceToken(SCRIPT, find('kite')!, 'balloon').text;
    expect(kite).toContain('Props: red balloon (Mia)');
    const { problems } = parseScript(replaceToken(SCRIPT, find('(happy, wave)')!, 'surprised').text);
    expect(problems).toEqual([]);
  });

  it('takes a direction out with its comma, and the brackets when they are empty', () => {
    const one = replaceToken(SCRIPT, find('(happy, wave)')!, '');
    expect(one.text).toContain('Mia: Hello Leo, how are you? (wave)');
    const both = replaceToken(one.text, tokenAt(scriptTokens(one.text), at(one.text, '(wave)') + 1)!, '');
    expect(both.text).toContain('Mia: Hello Leo, how are you?\nLeo');
    const middle = replaceToken(SCRIPT, find('close-up')!, '');
    expect(middle.text).toContain('(walk to Mia)');
  });

  it('follows the place of each scene for its spots', () => {
    const text = 'Scene: kitchen, day, clear, calm\nMia: (at the stove)\nMia: Hi. (walk to the fridge)';
    const move = tokenAt(scriptTokens(text), at(text, 'walk to the fridge') + 1)!;
    expect(move.groups[0].choices).toContain('walk to the sink');
    expect(move.groups[0].choices).not.toContain('walk to the pond');
  });
});
