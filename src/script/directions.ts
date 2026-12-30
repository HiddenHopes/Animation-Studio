import { DIALOGUE } from '../dialogue/library';
import { ANIMAL_ONLY } from '../engine/animalMotions';
import { MOTIONS, getMotion, type MotionDef } from '../engine/motions';
import type { Expression, VoiceTone } from '../engine/types';

/** What a stage direction like "(happy, wave, slow)" asks for. */
export interface Direction {
  motion?: string;
  expression?: Expression;
  speed?: number;
  /** Whispered or shouted. */
  tone?: VoiceTone;
}

const TONE_WORDS: Record<string, VoiceTone> = {
  whisper: 'whisper',
  whispers: 'whisper',
  whispering: 'whisper',
  quietly: 'whisper',
  mutters: 'whisper',
  muttering: 'whisper',
  mumbles: 'whisper',
  mumbling: 'whisper',
  shout: 'shout',
  shouts: 'shout',
  shouting: 'shout',
  yell: 'shout',
  yells: 'shout',
  yelling: 'shout',
  scream: 'shout',
  screams: 'shout',
  screaming: 'shout',
  loudly: 'shout',
  'calls out': 'shout',
  'cries out': 'shout',
};

/** Words for each tone of voice, for the help text. */
export const TONE_HELP: Record<Exclude<VoiceTone, 'normal'>, string[]> = { whisper: ['whispers', 'quietly', 'mutters'], shout: ['shouts', 'yells', 'screams', 'loudly'] };

const EXPRESSION_WORDS: Record<string, Expression> = {
  happy: 'happy',
  smile: 'happy',
  smiling: 'happy',
  glad: 'happy',
  joyful: 'happy',
  sad: 'sad',
  unhappy: 'sad',
  crying: 'sad',
  upset: 'sad',
  angry: 'angry',
  mad: 'angry',
  furious: 'angry',
  annoyed: 'angry',
  surprised: 'surprised',
  shocked: 'surprised',
  amazed: 'surprised',
  scared: 'surprised',
  afraid: 'surprised',
  calm: 'relaxed',
  relaxed: 'relaxed',
  // Words language models and writers often use.
  smiles: 'happy',
  happily: 'happy',
  excited: 'happy',
  cheerful: 'happy',
  laughs: 'happy',
  laughing: 'happy',
  giggles: 'happy',
  giggling: 'happy',
  grins: 'happy',
  grinning: 'happy',
  sadly: 'sad',
  sighs: 'sad',
  frowns: 'sad',
  cries: 'sad',
  worried: 'sad',
  nervous: 'sad',
  angrily: 'angry',
  frustrated: 'angry',
  gasps: 'surprised',
  surprise: 'surprised',
  confused: 'surprised',
  calmly: 'relaxed',
  gently: 'relaxed',
  softly: 'relaxed',
  // More feelings AI writers reach for, mapped to the nearest face.
  funny: 'happy',
  amused: 'happy',
  joking: 'happy',
  jokingly: 'happy',
  playful: 'happy',
  playfully: 'happy',
  teasing: 'happy',
  cheeky: 'happy',
  silly: 'happy',
  proud: 'happy',
  proudly: 'happy',
  grateful: 'happy',
  thankful: 'happy',
  hopeful: 'happy',
  friendly: 'happy',
  warmly: 'happy',
  kindly: 'happy',
  delighted: 'happy',
  pleased: 'happy',
  laugh: 'happy',
  chuckles: 'happy',
  chuckling: 'happy',
  embarrassed: 'sad',
  shy: 'sad',
  shyly: 'sad',
  lonely: 'sad',
  disappointed: 'sad',
  tired: 'sad',
  sleepy: 'sad',
  guilty: 'sad',
  sorry: 'sad',
  hungry: 'sad',
  grumpy: 'angry',
  impatient: 'angry',
  irritated: 'angry',
  stern: 'angry',
  sternly: 'angry',
  curious: 'surprised',
  puzzled: 'surprised',
  startled: 'surprised',
  astonished: 'surprised',
  'wide-eyed': 'surprised',
  relieved: 'relaxed',
  peaceful: 'relaxed',
};

const MOTION_WORDS: Record<string, string> = {
  waving: 'wave',
  nodding: 'nod',
  yes: 'nod',
  no: 'shake-head',
  shake: 'shake-head',
  'shake head': 'shake-head',
  'shaking head': 'shake-head',
  bowing: 'bow',
  clapping: 'clap',
  pointing: 'point',
  shrugging: 'shrug',
  thinking: 'think',
  cheer: 'celebrate',
  cheering: 'celebrate',
  dancing: 'dance',
  jumping: 'jump',
  'sit down': 'sit',
  sitting: 'sit',
  walking: 'walk',
  running: 'run',
  talking: 'talk',
  look: 'look-around',
  'look around': 'look-around',
  driving: 'drive',
  holding: 'hold',
  slump: 'sad',
  waves: 'wave',
  nods: 'nod',
  bows: 'bow',
  claps: 'clap',
  points: 'point',
  shrugs: 'shrug',
  thinks: 'think',
  ponders: 'think',
  wonders: 'think',
  celebrates: 'celebrate',
  dances: 'dance',
  jumps: 'jump',
  sits: 'sit',
  walks: 'walk',
  runs: 'run',
  'looks around': 'look-around',
  'shakes head': 'shake-head',
  'shakes his head': 'shake-head',
  'shakes her head': 'shake-head',
  'shakes their head': 'shake-head',
  'hold both': 'hold-both',
  'hands on hips': 'angry',
  hugs: 'hug',
  hugging: 'hug',
  'shake hands': 'handshake',
  'shakes hands': 'handshake',
  'shaking hands': 'handshake',
  'high five': 'high-five',
  'high fives': 'high-five',
  'high-fives': 'high-five',
  kicks: 'kick',
  kicking: 'kick',
  throws: 'throw',
  throwing: 'throw',
  reads: 'read',
  reading: 'read',
  'pick up': 'pick-up',
  'picks up': 'pick-up',
  'bend down': 'pick-up',
  'bends down': 'pick-up',
  gives: 'give',
  'reach out': 'give',
  'reaches out': 'give',
  // Animal actions (a person does the nearest thing).
  sniffs: 'sniff',
  sniffing: 'sniff',
  'sniffs the ground': 'sniff',
  'lie down': 'lie-down',
  'lies down': 'lie-down',
  'lying down': 'lie-down',
  'lays down': 'lie-down',
  begs: 'beg',
  begging: 'beg',
  'sits up': 'beg',
  howls: 'howl',
  howling: 'howl',
  grazes: 'graze',
  grazing: 'graze',
  'eats grass': 'graze',
  eats: 'graze',
  eating: 'graze',
  wag: 'wave',
  wags: 'wave',
  'wags tail': 'wave',
  'wags its tail': 'wave',
  'wags his tail': 'wave',
  'wags her tail': 'wave',
  'wagging tail': 'wave',
  'gives a paw': 'handshake',
  'offers a paw': 'handshake',
  'play bow': 'bow',
};

const SPEED_WORDS: Record<string, number> = { slow: 0.8, slowly: 0.8, fast: 1.2, quick: 1.2, quickly: 1.2 };

/** The word a script uses for a motion whose id is awkward or means something else (sad and angry are also feelings). */
const SCRIPT_WORD: Record<string, string> = {
  'shake-head': 'shake head',
  'look-around': 'look around',
  sad: 'slump',
  angry: 'hands on hips',
  'hold-both': 'hold both',
  'high-five': 'high five',
  'pick-up': 'pick up',
};

/** Every motion of the library a script can ask for, with the word that asks for it; idle plays by itself. */
export const SCRIPT_MOTIONS: { word: string; motion: MotionDef }[] = MOTIONS.filter((m) => m.id !== 'idle').map((motion) => ({
  word: SCRIPT_WORD[motion.id] ?? motion.id,
  motion,
}));

/** What only animals do, by the word a script uses (a person given one does the nearest motion). */
export const ANIMAL_ACTIONS = ANIMAL_ONLY.map((m) => ({ word: m.id === 'lie-down' ? 'lie down' : m.id, name: m.name }));

/** The feelings a face can show, by the word a script uses (relaxed is written calm). */
export const SCRIPT_EXPRESSIONS: { word: string; expression: Expression }[] = (['happy', 'sad', 'angry', 'surprised', 'relaxed'] as const).map(
  (expression) => ({ word: expression === 'relaxed' ? 'calm' : expression, expression }),
);

/** Every word a script may use in brackets, for the help text. */
export const DIRECTION_HELP = {
  expressions: SCRIPT_EXPRESSIONS.map((e) => e.word),
  actions: SCRIPT_MOTIONS.map((m) => m.word),
  speed: ['slow', 'fast'],
  tone: [...TONE_HELP.whisper, ...TONE_HELP.shout],
};

const lookup = <T,>(table: Record<string, T>, word: string): T | undefined =>
  Object.hasOwn(table, word) ? table[word] : undefined;

function motionFor(word: string): string | undefined {
  return lookup(MOTION_WORDS, word) ?? getMotion(word)?.id ?? MOTIONS.find((m) => m.name.toLowerCase() === word)?.id;
}

/** Resolves bracketed directions; words it does not recognise are returned so they can be reported. */
export function resolveDirections(words: string[]): Direction & { unknown: string[] } {
  const result: Direction & { unknown: string[] } = { unknown: [] };
  for (const word of words) {
    const w = word.toLowerCase().trim();
    const expression = lookup(EXPRESSION_WORDS, w);
    const speed = lookup(SPEED_WORDS, w);
    const tone = lookup(TONE_WORDS, w);
    const motion = motionFor(w);
    if (tone) result.tone ??= tone;
    else if (expression) result.expression ??= expression;
    else if (speed) result.speed ??= speed;
    else if (motion) result.motion ??= motion;
    else result.unknown.push(word);
  }
  return result;
}

const normalise = (text: string) => text.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();

const LIBRARY = new Map<string, Direction>();
for (const category of DIALOGUE) {
  for (const line of category.lines) {
    LIBRARY.set(normalise(line), { motion: category.motion, expression: category.expression });
  }
}

/**
 * How a line's voice is made: speed and pitch for the speech model, and the clip's volume. Feelings
 * colour the voice a little (sad is slower and lower, excited quicker and brighter); whispering is
 * quiet and shouting loud.
 */
export function voiceStyle(line: { speed: number; expression?: Expression; tone?: VoiceTone }, pitch = 1): { speed: number; pitch: number; volume: number } {
  let speed = line.speed;
  let p = pitch;
  let volume = 1;
  switch (line.expression) {
    case 'sad':
      speed *= 0.92;
      p *= 0.97;
      break;
    case 'happy':
      speed *= 1.04;
      p *= 1.03;
      break;
    case 'angry':
      speed *= 1.04;
      p *= 0.98;
      volume = 1.1;
      break;
    case 'surprised':
      p *= 1.06;
      break;
    case 'relaxed':
      speed *= 0.96;
      break;
  }
  if (line.tone === 'whisper') {
    speed *= 0.92;
    volume = 0.45;
  } else if (line.tone === 'shout') {
    speed *= 1.06;
    p *= 1.05;
    volume = 1.3;
  }
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return { speed: r(speed), pitch: r(p), volume };
}

/**
 * How a spoken line is performed: what the script says, filled in from the words themselves where
 * it says nothing (an "Oh no!" sounds surprised, a "Shh" is whispered).
 */
export function performed<T extends { text: string; expression?: Expression; tone?: VoiceTone }>(line: T): T {
  if (line.expression && line.tone) return line;
  const guess = guessDirection(line.text);
  return { ...line, expression: line.expression ?? guess.expression, tone: line.tone ?? guess.tone };
}

const RULES: [RegExp, Direction][] = [
  [/^(hello|hi|hey|good (morning|afternoon|evening)|welcome)\b/, { motion: 'wave', expression: 'happy' }],
  [/\b(goodbye|bye|see you|good night|farewell)\b/, { motion: 'wave', expression: 'happy' }],
  [/\b(thank you|thanks)\b/, { motion: 'bow', expression: 'happy' }],
  [/\b(sorry|apologi[sz]e|forgive me)\b/, { motion: 'talk', expression: 'sad' }],
  [/\b(hooray|yay|we did it|we won|woo-?hoo|congratulations)\b/, { motion: 'celebrate', expression: 'happy' }],
  [/^(wow|whoa|oh my|no way)\b/, { motion: 'stand', expression: 'surprised' }],
  [/^(yes|yeah|sure|of course|okay|ok|absolutely|exactly|right)\b/, { motion: 'nod' }],
  [/^(no|nope|never|not really)\b/, { motion: 'shake-head' }],
  [/\b(look|over there|this way|follow me|go that way)\b/, { motion: 'point' }],
  [/\b(i don't know|i'm not sure|maybe|hmm|let me think)\b/, { motion: 'think' }],
  [/\b(stop it|leave me alone|how could you|that's enough)\b/, { motion: 'angry', expression: 'angry' }],
  // More of what people do with their hands and faces as they speak.
  [/\b(watch out|look out|be careful|careful)\b/, { motion: 'point', expression: 'surprised' }],
  [/^(oh no|help|uh oh|oh dear)\b/, { motion: 'stand', expression: 'surprised' }],
  [/\b(ta-?da|surprise)\b/, { motion: 'celebrate', expression: 'happy' }],
  [/^(shh+|hush|quiet)\b/, { motion: 'talk', tone: 'whisper' }],
  [/\b(ha ?ha|haha|hehe|that's (so )?funny|you're funny)\b/, { motion: 'clap', expression: 'happy' }],
  [/\b(come on|let's go|hurry|quick|this way)\b/, { motion: 'wave', expression: 'happy' }],
  [/\b(yummy|delicious|tasty|smells (so )?good)\b/, { motion: 'nod', expression: 'happy' }],
  [/\b(i('m| am) (so )?(scared|afraid|frightened)|what was that)\b/, { motion: 'look-around', expression: 'surprised' }],
  [/\b(i('m| am) (so )?(sad|lonely)|i miss)\b/, { motion: 'sad', expression: 'sad' }],
  [/\b(i wonder|what if|i have an idea|i've got an idea|i know what)\b/, { motion: 'think', expression: 'happy' }],
  [/^(why|how come|what happened)\b.*\?$/, { motion: 'shrug' }],
  [/\b(i love it|i love you|best day ever|amazing|wonderful|fantastic)\b/, { motion: 'celebrate', expression: 'happy' }],
];

/**
 * Picks a gesture and face for a line nobody gave directions for: lines from the dialogue library
 * use their category's, other lines are matched against a few common patterns, and everything
 * else gets ordinary talking gestures.
 */
export function guessDirection(text: string): Direction {
  const line = normalise(text);
  const known = LIBRARY.get(line);
  if (known) return known;
  for (const [pattern, direction] of RULES) if (pattern.test(line)) return direction;
  return { motion: 'talk' };
}
