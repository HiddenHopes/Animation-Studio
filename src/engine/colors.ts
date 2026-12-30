/** Colours a script may name, e.g. "red dress" or "a blue ball". */
export const COLOR_WORDS: Record<string, string> = {
  red: '#d9342b',
  crimson: '#b0202e',
  orange: '#ef8a2c',
  yellow: '#f2cf3a',
  gold: '#d9b441',
  golden: '#d9b441',
  green: '#3f9a44',
  lime: '#8fd14f',
  olive: '#7a7f3a',
  teal: '#2a9d8f',
  turquoise: '#3cc7c0',
  blue: '#3b6fd9',
  navy: '#24345e',
  purple: '#8a4fc0',
  violet: '#9b6ad6',
  pink: '#ef7fae',
  white: '#f2f2ee',
  black: '#26262b',
  grey: '#8a8d93',
  gray: '#8a8d93',
  silver: '#c0c4cc',
  brown: '#7a5434',
  beige: '#d9c39a',
  cream: '#f1e6c8',
  tan: '#c9a26e',
  blonde: '#e8cf7a',
  blond: '#e8cf7a',
  ginger: '#c9622b',
  dark: '#2e2520',
};

/** The colour a phrase names ("dark blue" → blue), or undefined. The last colour word wins. */
export function findColor(phrase: string): string | undefined {
  const words = phrase.toLowerCase().split(/[^a-z]+/);
  let found: string | undefined;
  for (const w of words) if (Object.hasOwn(COLOR_WORDS, w) && w !== 'dark') found = COLOR_WORDS[w];
  return found ?? (words.includes('dark') ? COLOR_WORDS.dark : undefined);
}
