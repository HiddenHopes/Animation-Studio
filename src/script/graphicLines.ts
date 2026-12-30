import { findColor as baseColor } from '../engine/colors';
import { getGraphicPreset, graphicFromPreset } from '../engine/graphicPresets';
import type { Graphic, GraphicEffect, GraphicFont, GraphicLoop, GraphicPattern, GraphicTransition } from '../engine/types';

/*
 * Motion graphics in scripts: a line whose label names a kind of graphic shows it, with the words
 * after the colon as its text and options in brackets:
 *
 *   Background: dark blue to purple, rays
 *   Headline: Big News! (pop, pulse)
 *   Lower third: Mia Lopez - Head baker
 *   Counter: 0 to 1,000 happy customers
 *   Sticker: heart (over Mia)
 *   Transition: wipe
 *
 * Graphic lines just before a spoken line show while it is said; others show one after another.
 */

const mix = (hex: string, toward: number, amount: number) =>
  `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - amount) + toward * amount).toString(16).padStart(2, '0')).join('')}`;

/** A colour from words, with "dark", "deep", "light" or "pale" making it darker or lighter: "dark blue". */
export function findColor(phrase: string): string | undefined {
  const words = phrase.toLowerCase();
  const plain = words.replace(/\b(?:dark|deep|light|pale|pastel|bright)\b/g, ' ').trim();
  const colour = plain ? baseColor(plain) : undefined;
  if (!colour) return baseColor(words);
  if (/\b(?:dark|deep)\b/.test(words)) return mix(colour, 0, 0.55);
  if (/\b(?:light|pale|pastel)\b/.test(words)) return mix(colour, 255, 0.55);
  return colour;
}

/** How light a #rrggbb colour looks, 0 (black) to 1 (white). */
export function lightness(hex: string): number {
  const m = /^#([0-9a-f]{6})/i.exec(hex);
  if (!m) return 0;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** A graphic line of a script, read but not yet placed in time. */
export interface GraphicLine {
  kind: 'graphic';
  lineNo: number;
  /** The preset it starts from, or 'background'. */
  preset: string;
  /** What the line sets on top of the preset: text, look, movement, place. */
  patch: Partial<Graphic>;
  /** How long it shows, when the line says. */
  seconds?: number;
  /** Stays until the scene ends. */
  stay?: boolean;
  /** Shows with the line before instead of after it. */
  meanwhile?: boolean;
  /** Ends the background ("Background: none"). */
  clear?: boolean;
  /** Someone it stays with or points at, as the script names them (checked against the cast later). */
  who?: string;
  /** `who` was guessed from the text ("Name tag: Mia"), so it is no mistake if nobody is called that. */
  guessed?: boolean;
  /** Option words that weren't understood (maybe names, checked later). */
  unknown: string[];
}

/** The labels a graphic line can start with (lower case), and the preset each starts from. */
const LABELS: [string[], string][] = [
  [['headline', 'big text', 'heading', 'title text', 'big title'], 'headline'],
  [['typewriter', 'typed', 'typing', 'typed text'], 'typewriter'],
  [['words', 'word by word', 'kinetic', 'kinetic text', 'kinetic type'], 'kinetic'],
  [['letters', 'letter by letter', 'rising text'], 'rising'],
  [['caption box', 'text box', 'box'], 'subtitle-box'],
  [['lower third', 'lower-third', 'lowerthird', 'name card', 'name strap'], 'lower-third'],
  [['banner', 'ribbon'], 'banner'],
  [['name tag', 'nametag', 'tag'], 'name-tag'],
  [['callout', 'label', 'pointer'], 'callout'],
  [['bubble', 'speech bubble'], 'speech'],
  [['thought', 'thought bubble'], 'thought'],
  [['sticker', 'emoji', 'icon', 'stamp'], 'sticker'],
  [['burst', 'pow', 'boom', 'bang', 'wham', 'zap', 'kapow', 'crash', 'bam'], 'pow'],
  [['arrow'], 'arrow'],
  [['circle', 'ring', 'highlight'], 'circle-mark'],
  [['counter', 'number', 'stat', 'statistic', 'count up'], 'counter'],
  [['progress', 'progress bar', 'loading bar'], 'progress'],
  [['confetti', 'celebration'], 'confetti'],
  [['background', 'backdrop', 'bg'], 'background'],
];
const LABEL_OF = new Map(LABELS.flatMap(([words, preset]) => words.map((w) => [w, preset] as const)));

/** The preset a line's label names ("Lower third", "Headline"), if it is a graphic line. */
export function graphicLabel(label: string): string | undefined {
  return LABEL_OF.get(label.toLowerCase().trim().replace(/\s+/g, ' '));
}

/** Every label word, one per kind, for help texts and the script box. */
export const GRAPHIC_LABELS = LABELS.map(([words]) => words[0]);

/** Stickers by the words a script may use, and what each shows. */
const STICKER_WORDS: [RegExp, string][] = [
  [/^(?:heart|love|hearts)$/, '❤️'],
  [/^(?:star|stars)$/, '⭐'],
  [/^(?:\?|question|question mark|confused)$/, '❓'],
  [/^(?:!|exclamation|exclamation mark|surprise|surprised|alert)$/, '❗'],
  [/^(?:idea|bulb|light ?bulb|lightbulb)$/, '💡'],
  [/^(?:laugh|laughing|lol|haha|funny)$/, '😂'],
  [/^(?:wow|shock|shocked|amazed)$/, '😮'],
  [/^(?:sad|cry|crying|tear)$/, '😢'],
  [/^(?:angry|mad|rage)$/, '😡'],
  [/^(?:thumbs? ?up|like|ok|okay|good)$/, '👍'],
  [/^(?:fire|hot|lit)$/, '🔥'],
  [/^(?:sparkles?|sparkle|magic|shine|shiny)$/, '✨'],
  [/^(?:sleep|sleepy|zzz|tired)$/, '💤'],
  [/^(?:party|tada|celebrate)$/, '🎉'],
  [/^(?:music|note|notes|song)$/, '🎵'],
  [/^(?:check|tick|yes|done|correct|right)$/, '✅'],
  [/^(?:cross|no|wrong|x)$/, '❌'],
  [/^(?:money|cash|dollar|dollars)$/, '💰'],
  [/^(?:rocket|launch)$/, '🚀'],
  [/^(?:clap|applause|clapping)$/, '👏'],
  [/^(?:trophy|winner|win|prize)$/, '🏆'],
  [/^(?:sun|sunny)$/, '☀️'],
  [/^(?:clock|time)$/, '⏰'],
  [/^(?:speech|chat|talk)$/, '💬'],
];

/** Text that is only emoji (and spaces). */
const isEmoji = (text: string) => /^[\p{Extended_Pictographic}\u{FE0F}\u{200D}\s]+$/u.test(text) && /\p{Extended_Pictographic}/u.test(text);

/** What a bracketed option on a graphic line asks for. */
export interface GraphicOption {
  enter?: GraphicEffect;
  exit?: GraphicEffect;
  loop?: GraphicLoop;
  /** Where in the frame (fractions), either coordinate alone. */
  x?: number;
  y?: number;
  scale?: number;
  color?: string;
  background?: string;
  font?: GraphicFont;
  pattern?: GraphicPattern;
  seconds?: number;
  stay?: boolean;
  meanwhile?: boolean;
  /** A name, to follow or point at. */
  who?: string;
}

const SIDES: Record<string, GraphicEffect> = { left: 'slide-left', right: 'slide-right', top: 'slide-up', above: 'slide-up', bottom: 'slide-down', below: 'slide-down' };

/** How it comes in, from words like "pop", "slide in from the left", "typewriter". */
function enterEffect(p: string): GraphicEffect | undefined {
  const from = /^(?:(?:slides?|slide in|slides in|flies in|fly in|comes? in|moves? in|enters?)\s+)?from (?:the )?(left|right|top|above|bottom|below)$/.exec(p);
  if (from) return SIDES[from[1]];
  // "slides left" moves to the left, so it comes from the right.
  const toward = /^(?:slides?|slide in|slides in)\s+(?:to the\s+)?(left|right|up|down)$/.exec(p);
  if (toward) return ({ left: 'slide-right', right: 'slide-left', up: 'slide-down', down: 'slide-up' } as const)[toward[1] as 'left'];
  if (/^(?:slides?|slide in|slides in|slide on|slides on)$/.test(p)) return 'slide-left';
  if (/^(?:rises?|rise up|rises up|rising)$/.test(p)) return 'slide-down';
  if (/^(?:fade|fades|fade in|fades in|fading in|appear slowly)$/.test(p)) return 'fade';
  if (/^(?:pop|pops|pop in|pops in|pop up|pops up|popping|bounce in|bounces in)$/.test(p)) return 'pop';
  if (/^(?:zoom|zooms|zoom in|zooms in|grow|grows|grow in|scale in|punch in)$/.test(p)) return 'zoom';
  if (/^(?:spin|spins|spin in|spins in|twirl|twirls in)$/.test(p)) return 'spin';
  if (/^(?:drop|drops|drop in|drops in|fall in|falls in|falls|fall|drop down)$/.test(p)) return 'drop';
  if (/^(?:wipe|wipes|wipe in|wipes in|reveal|reveals|swipe|swipe in)$/.test(p)) return 'wipe';
  if (/^(?:blur|blurs|blur in|blurs in|focus in|focus)$/.test(p)) return 'blur';
  if (/^(?:typewriter|typed|types|typing|type on|types on|typed out|type)$/.test(p)) return 'typewriter';
  if (/^(?:word by word|words|one word at a time|each word)$/.test(p)) return 'words';
  if (/^(?:letter by letter|letters|one letter at a time|each letter)$/.test(p)) return 'letters';
  if (/^(?:no effect|just appears?|appears?|cut in|instant|instantly)$/.test(p)) return 'none';
  return undefined;
}

/** How it goes out, from words like "fade out", "slide out to the left", "exit: zoom". */
function exitEffect(p: string): GraphicEffect | undefined {
  const named = /^(?:exit|exits|out|leaves?|goes out|then)\s*:?\s+(.+)$/.exec(p);
  if (named) return exitEffect(`${named[1].replace(/\s+out$/, '')} out`) ?? enterEffect(named[1]);
  const slide = /^(?:slides?|flies|fly|moves?) (?:out|away|off)(?: (?:to )?(?:the )?(left|right|top|bottom|up|down))?$/.exec(p);
  if (slide) return ({ left: 'slide-left', right: 'slide-right', top: 'slide-up', up: 'slide-up', bottom: 'slide-down', down: 'slide-down' } as const)[(slide[1] ?? 'left') as 'left'];
  const out = /^(fade|fades|zoom|zooms|pop|pops|spin|spins|blur|blurs|wipe|wipes|drop|drops|shrink|shrinks)\s+(?:out|away)$/.exec(p);
  if (!out) return undefined;
  const w = out[1].replace(/s$/, '');
  return w === 'shrink' ? 'pop' : (w as GraphicEffect);
}

function loopOf(p: string): GraphicLoop | undefined {
  if (/^(?:pulse|pulses|pulsing|beat|beats|beating|throb|throbbing|heartbeat)$/.test(p)) return 'pulse';
  if (/^(?:float|floats|floating|hover|hovers|hovering|bob|bobs|bobbing|drift|drifting)$/.test(p)) return 'float';
  if (/^(?:wiggle|wiggles|wiggling|wobble|wobbles|wobbling|jiggle)$/.test(p)) return 'wiggle';
  if (/^(?:shake|shakes|shaking|tremble|trembles|trembling|rumble|vibrate|vibrating)$/.test(p)) return 'shake';
  if (/^(?:flash|flashes|flashing|blink|blinks|blinking|glow|glows|glowing|flicker)$/.test(p)) return 'flash';
  if (/^(?:spinning|keeps spinning|rotate|rotates|rotating|turning|turns|spin around)$/.test(p)) return 'spin';
  if (/^(?:bounce|bounces|bouncing|jump|jumps|jumping|hop|hopping)$/.test(p)) return 'bounce';
  if (/^(?:still|no loop|steady)$/.test(p)) return 'none';
  return undefined;
}

/** "top", "bottom left", "the middle": where in the frame. */
function placeOf(p: string): { x?: number; y?: number } | undefined {
  const words = p.replace(/^(?:at|in|on|to|near)\s+/, '').replace(/^the\s+/, '').replace(/\s+(?:of the (?:screen|picture|frame))$/, '').replace(/\s+corner$/, '').trim();
  if (words === 'corner') return { x: 0.82, y: 0.14 };
  const parts = words.split(/[\s-]+/);
  if (!parts.length || parts.some((w) => !/^(?:top|upper|bottom|lower|left|right|centre|center|middle)$/.test(w))) return undefined;
  const out: { x?: number; y?: number } = {};
  for (const w of parts) {
    if (w === 'top' || w === 'upper') out.y = 0.16;
    else if (w === 'bottom' || w === 'lower') out.y = 0.84;
    else if (w === 'left') out.x = 0.22;
    else if (w === 'right') out.x = 0.78;
    else {
      out.x ??= 0.5;
      out.y ??= 0.5;
    }
  }
  return out;
}

const SIZES: [RegExp, number][] = [
  [/^(?:tiny|very small)$/, 0.5],
  [/^(?:small|little|smaller)$/, 0.72],
  [/^(?:medium|normal size)$/, 1],
  [/^(?:big|large|bigger|larger)$/, 1.4],
  [/^(?:huge|giant|massive|enormous|very big|very large)$/, 1.9],
];

const FONT_WORDS: [RegExp, GraphicFont][] = [
  [/^(?:comic|comic font|cartoon|cartoon font|fun font)$/, 'comic'],
  [/^(?:serif|elegant|classic|classic font|fancy|storybook)$/, 'serif'],
  [/^(?:mono|monospace|code|typewriter font|computer)$/, 'mono'],
  [/^(?:rounded|round|friendly|bubbly|soft font)$/, 'rounded'],
  [/^(?:poster|impact|heavy|bold font|loud|strong)$/, 'impact'],
  [/^(?:clean|plain font|modern|simple font|sans|sans-serif)$/, 'sans'],
];

const PATTERN_WORDS: [RegExp, GraphicPattern][] = [
  [/^(?:plain|solid|flat|plain colou?r|one colou?r)$/, 'plain'],
  [/^(?:gradient|fade|blend|gradient background)$/, 'gradient'],
  [/^(?:rays|sun ?rays|sunburst|sun burst|burst|spinning rays)$/, 'rays'],
  [/^(?:dots|polka dots|dotted|spots|spotty)$/, 'dots'],
  [/^(?:grid|graph paper|squares|lines|tech)$/, 'grid'],
  [/^(?:stripes|striped|stripy|diagonal stripes)$/, 'stripes'],
  [/^(?:bokeh|lights|soft lights|glow|glowing lights|sparkles|bubbles)$/, 'bokeh'],
];

const MEANWHILE = /^(?:meanwhile|at the same time|same time|together|with the line before|with the previous line|with the last line|with that line|during the line before)$/;
const STAY = /^(?:stay|stays|keep|kept|stay on|stays on|until the end|till the end|to the end|whole scene|all scene|the whole time|always|for the rest of the scene)$/;
const SECONDS = /^(?:for\s+)?(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)(?:\s+long)?$/;
const WHO = /^(?:on|over|above|by|near|beside|next to|for|at|pointing at|points at|point at|pointing to|follows?|following|with|about)\s+(?:the\s+)?(.+)$/i;

/** Reads one option of a graphic line; undefined if it isn't one (it may be a name). */
export function readGraphicOption(phrase: string): GraphicOption | undefined {
  const p = phrase.toLowerCase().trim().replace(/\s+/g, ' ');
  if (!p) return undefined;
  if (MEANWHILE.test(p)) return { meanwhile: true };
  if (STAY.test(p)) return { stay: true };
  const seconds = SECONDS.exec(p);
  if (seconds) return { seconds: Math.min(Math.max(parseFloat(seconds[1]), 0.3), 600) };
  const exit = exitEffect(p);
  if (exit) return { exit };
  const enter = enterEffect(p);
  if (enter) return { enter };
  const loop = loopOf(p);
  if (loop) return { loop };
  const place = placeOf(p);
  if (place) return place;
  const size = SIZES.find(([re]) => re.test(p));
  if (size) return { scale: size[1] };
  const font = FONT_WORDS.find(([re]) => re.test(p));
  if (font) return { font: font[1] };
  const pattern = PATTERN_WORDS.find(([re]) => re.test(p));
  if (pattern) return { pattern: pattern[1] };
  // "red", "yellow text", "on dark blue", "white box".
  const back = /^(?:on\s+(?:a\s+)?(.+?)|(.+?)\s+(?:background|box|bg|behind))$/.exec(p);
  if (back) {
    const colour = findColor(back[1] ?? back[2]);
    if (colour) return { background: colour };
  }
  const text = /^(.+?)(?:\s+(?:text|letters|words|colou?r))?$/.exec(p)!;
  if (text[1].split(' ').length <= 3) {
    const colour = findColor(text[1]);
    if (colour && text[1].split(' ').every((w) => findColor(w) || w === 'light' || w === 'bright' || w === 'pale' || w === 'deep')) return { color: colour };
  }
  // Names keep the script's own spelling.
  const who = WHO.exec(phrase.trim().replace(/\s+/g, ' '));
  if (who) return { who: who[1].trim() };
  return undefined;
}

/** "0 to 1,000 happy customers", "$5,000", "99.9%": a counter's numbers and the words around them. */
function readCounter(text: string): Partial<Graphic> {
  const number = String.raw`(-?\d[\d,]*(?:\.\d+)?)`;
  const range = new RegExp(String.raw`^(.*?)${number}\s*(?:to|→|->|–|-|until)\s*([^\d-]*?)${number}(.*)$`, 'i').exec(text);
  const single = new RegExp(String.raw`^(.*?)${number}(.*)$`).exec(text);
  const value = (s: string) => parseFloat(s.replace(/,/g, ''));
  const decimals = (s: string) => (s.includes('.') ? Math.min(s.split('.')[1].length, 4) : 0);
  if (range) {
    const prefix = (range[3].trim() || range[1].trim()).replace(/\s*(?:from|counts?|counting|up)\s*$/i, '');
    return { from: value(range[2]), to: value(range[4]), decimals: decimals(range[4]), prefix, suffix: spaced(range[5]) };
  }
  if (single) return { from: 0, to: value(single[2]), decimals: decimals(single[2]), prefix: single[1].trim(), suffix: spaced(single[3]) };
  return { text };
}
/** Words after a number keep a space before them; "%", "+", "k" or "M" don't. */
const spaced = (s: string) => {
  const t = s.trim();
  return !t ? '' : /^(?:[%+°×]|[kKmMbBx](?![a-z]))/.test(t) ? t : ` ${t}`;
};

/** "Loading 75%", "75% done": how full a progress bar ends, and its label. */
function readProgress(text: string): Partial<Graphic> {
  const percent = /(\d+(?:\.\d+)?)\s*%?/.exec(text);
  const label = text.replace(/(\d+(?:\.\d+)?)\s*%?/, '').replace(/\s+/g, ' ').trim();
  return { to: percent ? Math.min(100, parseFloat(percent[1])) : 100, from: 0, ...(label && { subtext: label }) };
}

/** "Mia Lopez - Head baker", "Mia Lopez | Head baker", "Mia Lopez, head baker". */
function splitTwo(text: string): [string, string | undefined] {
  const m = /^(.+?)\s*(?:\s[-–—]\s|\||,|:|\/)\s*(.+)$/.exec(text);
  return m ? [m[1].trim(), m[2].trim()] : [text, undefined];
}

/** A background's colours and pattern: "dark blue to purple, rays", "yellow dots". */
function readBackground(text: string, line: GraphicLine) {
  const t = text.toLowerCase().trim();
  if (/^(?:none|off|clear|no background|nothing|stop|end|remove)$/.test(t)) {
    line.clear = true;
    return;
  }
  for (const part of t.split(/\s*,\s*|\s+with\s+|\s+and\s+(?=\w+\s*(?:pattern|rays|dots|grid|stripes|lights)$)/)) {
    const pattern = PATTERN_WORDS.find(([re]) => re.test(part.replace(/\s+pattern$/, '')));
    if (pattern) {
      line.patch.pattern = pattern[1];
      continue;
    }
    const two = /^(.+?)\s+(?:to|into|and|→|->)\s+(.+)$/.exec(part);
    if (two && findColor(two[1]) && findColor(two[2])) {
      line.patch.color = findColor(two[1]);
      line.patch.accent = findColor(two[2]);
      line.patch.pattern ??= 'gradient';
      continue;
    }
    // "yellow dots", "blue rays": a colour and a pattern together.
    const words = part.split(' ');
    const tail = PATTERN_WORDS.find(([re]) => re.test(words[words.length - 1]));
    if (tail && words.length > 1 && findColor(words.slice(0, -1).join(' '))) {
      line.patch.pattern = tail[1];
      line.patch.accent = findColor(words.slice(0, -1).join(' '));
      continue;
    }
    const colour = findColor(part);
    if (colour) {
      if (line.patch.color === undefined) line.patch.color = colour;
      else line.patch.accent = colour;
    } else if (part) line.unknown.push(part);
  }
  if (line.patch.color && !line.patch.accent) line.patch.pattern ??= 'plain';
}

/** Arrows point right; "left", "up", "pointing down" turn them. */
const ARROW_TURNS: Record<string, number> = { right: 0, down: 90, left: 180, up: -90 };

/**
 * Reads a graphic line: `label` is the word before the colon (already known to be a graphic label),
 * `body` the rest, with options in brackets at its end.
 */
export function readGraphicLine(label: string, body: string, lineNo: number): GraphicLine {
  const preset = graphicLabel(label)!;
  const line: GraphicLine = { kind: 'graphic', lineNo, preset, patch: {}, unknown: [] };
  let text = body.trim();
  const brackets = /\(([^()]*)\)\s*$/.exec(text);
  const options = brackets ? brackets[1].split(/[,;]/).map((w) => w.trim()).filter(Boolean) : [];
  if (brackets) text = text.slice(0, brackets.index).trim();
  text = text.replace(/^["“'](.*)["”']$/, '$1').trim();
  const { patch } = line;

  switch (preset) {
    case 'background':
      readBackground(text, line);
      line.stay = true;
      break;
    case 'counter':
      Object.assign(patch, readCounter(text));
      break;
    case 'progress':
      Object.assign(patch, readProgress(text));
      break;
    case 'lower-third': {
      const [name, role] = splitTwo(text);
      patch.text = name;
      patch.subtext = role ?? '';
      break;
    }
    case 'sticker': {
      const word = text.toLowerCase().replace(/[.!]+$/, '').trim();
      const known = STICKER_WORDS.find(([re]) => re.test(word));
      // Any sticker is the heart preset (a picture that pops in and pulses) with its own picture.
      line.preset = 'heart';
      if (!word) patch.text = '⭐';
      else if (isEmoji(text)) patch.text = text.trim();
      else if (known) patch.text = known[1];
      else if (/^(?:arrow|arrows)/.test(word)) line.preset = 'arrow';
      else if (/^(?:circle|ring|highlight)/.test(word)) line.preset = 'circle-mark';
      else if (word) {
        // Any other word is shouted in a comic burst: "Sticker: SPLASH!".
        line.preset = 'pow';
        patch.text = text.toUpperCase();
      }
      break;
    }
    case 'pow':
      patch.text = (text || label.trim()).toUpperCase().replace(/([A-Z])$/, '$1!');
      break;
    case 'arrow': {
      const dir = /\b(left|right|up|down)\b/.exec(text.toLowerCase());
      if (dir) patch.rotation = ARROW_TURNS[dir[1]];
      const at = /\b(?:at|to|towards?)\s+(?:the\s+)?(.+)$/i.exec(text);
      if (at && !dir) {
        line.who = at[1].trim();
        line.guessed = true;
      }
      break;
    }
    case 'circle-mark': {
      const at = /^(?:around\s+|round\s+)?(?:the\s+)?(.+)$/i.exec(text);
      if (at?.[1] && !/^(?:it|this|that|here)$/i.test(at[1])) {
        line.who = at[1].trim();
        line.guessed = true;
      }
      break;
    }
    case 'confetti':
      break;
    case 'name-tag':
      patch.text = text;
      // "Name tag: Mia" is Mia's own tag.
      line.who = splitTwo(text)[0];
      line.guessed = true;
      break;
    default:
      patch.text = text;
  }

  for (const word of options) {
    const option = readGraphicOption(word);
    if (!option) {
      line.unknown.push(word);
      continue;
    }
    if (option.meanwhile) line.meanwhile = true;
    if (option.stay) line.stay = true;
    if (option.seconds) line.seconds = option.seconds;
    if (option.who) {
      line.who = option.who;
      line.guessed = false;
    }
    for (const key of ['enter', 'exit', 'loop', 'x', 'y', 'scale', 'color', 'background', 'font', 'pattern'] as const) {
      if (option[key] !== undefined) (patch as Record<string, unknown>)[key] = option[key];
    }
  }
  // A word that came in letter by letter goes out simply.
  if (patch.enter && !patch.exit && ['typewriter', 'words', 'letters'].includes(patch.enter)) patch.exit = 'fade';
  return line;
}

/** How long a graphic line shows on its own, when the line doesn't say. */
export function graphicLength(line: GraphicLine): number {
  if (line.seconds) return line.seconds;
  const text = `${line.patch.text ?? ''} ${line.patch.subtext ?? ''}`.trim();
  const words = text ? text.split(/\s+/).length : 0;
  const preset = getGraphicPreset(line.preset);
  const own = preset ? (preset.make().duration ?? 3) : 3;
  switch (line.preset) {
    case 'typewriter':
      return Math.min(12, Math.max(3, 1.8 + text.length * 0.06));
    case 'kinetic':
    case 'rising':
      return Math.min(10, Math.max(2.5, 1.4 + words * 0.4));
    case 'headline':
    case 'subtitle-box':
    case 'banner':
    case 'speech':
    case 'thought':
    case 'callout':
      return Math.min(8, Math.max(2.2, 1.4 + words * 0.32));
    default:
      return own;
  }
}

/** The graphic a line makes, at `start` for `duration` seconds; `follow` is a character's id. */
export function graphicFromLine(line: GraphicLine, id: string, start: number, duration: number, follow?: string): Graphic {
  if (line.preset === 'background') {
    const background = getGraphicPreset('background')!;
    const made = graphicFromPreset(background, id, start);
    const g = { ...made, ...line.patch, name: 'Background', duration, start } as Graphic;
    // One colour given: the pattern (or gradient) is a shade of it, not the preset's own second colour.
    if (line.patch.color && !line.patch.accent) g.accent = lightness(line.patch.color) > 0.5 ? mix(line.patch.color, 0, 0.22) : mix(line.patch.color, 255, 0.3);
    return g;
  }
  const preset = getGraphicPreset(line.preset) ?? getGraphicPreset('headline')!;
  const made = graphicFromPreset(preset, id, start, follow);
  const g: Graphic = { ...made, ...line.patch, start, duration } as Graphic;
  // A preset's text says what it is ("Big News!"); a line without words keeps a sticker's picture only.
  if (line.patch.text === '' && preset.kind !== 'sticker') g.text = made.text;
  if (follow && preset.kind === 'callout') g.follow = follow;
  if (follow && !preset.followsCharacter && preset.kind !== 'callout') {
    // Shapes and stickers named "over Mia" stay with her too.
    if (preset.kind === 'shape' || preset.kind === 'sticker' || preset.kind === 'text') {
      g.follow = follow;
      g.offset = preset.kind === 'shape' && preset.id === 'circle-mark' ? [0, 0.12] : [0, -0.1];
    }
  }
  // A place given in the line wins over sitting beside someone.
  if (line.patch.x !== undefined || line.patch.y !== undefined) delete g.offset;
  g.name = (g.text && g.kind !== 'sticker' ? g.text.slice(0, 24) : preset.name) || preset.name;
  // Enter and exit together can't take more than the graphic's time.
  g.enterTime = Math.min(g.enterTime, duration * 0.45);
  g.exitTime = Math.min(g.exitTime, duration * 0.3);
  return g;
}

/** Transitions a script can ask for between parts ("Transition: wipe"), beside fade and cut. */
export const GRAPHIC_TRANSITIONS: Record<string, GraphicTransition> = {
  wipe: 'wipe',
  swipe: 'wipe',
  iris: 'iris',
  circle: 'iris',
  'circle wipe': 'iris',
  slide: 'slide',
  push: 'slide',
  flash: 'flash',
  'white flash': 'flash',
  bars: 'bars',
  stripes: 'bars',
  blinds: 'bars',
};

/** The choices offered for a graphic line's options in the script box. */
export const GRAPHIC_OPTION_GROUPS = [
  { title: 'Comes in', choices: ['fade', 'pop', 'zoom in', 'slide in from the left', 'slide in from the right', 'rise', 'drop in', 'spin in', 'wipe', 'blur in', 'typewriter', 'word by word', 'letter by letter'] },
  { title: 'Goes out', choices: ['fade out', 'zoom out', 'pop out', 'slide out to the left', 'slide out to the right', 'blur out', 'wipe out'] },
  { title: 'Keeps moving', choices: ['pulse', 'float', 'wiggle', 'shake', 'blink', 'spinning', 'bounce'] },
  { title: 'Where', choices: ['top', 'bottom', 'left', 'right', 'center', 'top left', 'top right', 'bottom left', 'bottom right'] },
  { title: 'Size', choices: ['small', 'big', 'huge'] },
  { title: 'Look', choices: ['comic', 'elegant', 'typewriter font', 'rounded', 'poster', 'clean', 'yellow', 'white', 'red', 'on dark blue'] },
  { title: 'Timing', choices: ['2 seconds', '4 seconds', '6 seconds', 'stay', 'meanwhile'] },
];
