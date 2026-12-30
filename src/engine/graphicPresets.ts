import { graphicDefaults } from './motionGraphics';
import type { Graphic, GraphicKind } from './types';

/** A ready-made graphic for the Add panel: a kind with its text, look and movement chosen. */
export interface GraphicPreset {
  id: string;
  name: string;
  group: 'Text' | 'Labels' | 'Bubbles' | 'Shapes & stickers' | 'Data' | 'Effects' | 'Transitions';
  /** What it is for, in a tooltip. */
  hint: string;
  kind: GraphicKind;
  /** Follows the selected character, when one is selected. */
  followsCharacter?: boolean;
  /** Placed across the playhead (half before, half after), as a transition over a cut. */
  centred?: boolean;
  make(): Partial<Graphic>;
}

export const GRAPHIC_PRESETS: GraphicPreset[] = [
  // ── Text
  {
    id: 'headline',
    name: 'Headline',
    group: 'Text',
    hint: 'Big words that pop in, for a title or a key moment',
    kind: 'text',
    make: () => ({ text: 'Big News!', size: 0.12, font: 'impact', bold: false, enter: 'pop', exit: 'zoom', enterTime: 0.6, exitTime: 0.4, y: 0.42 }),
  },
  {
    id: 'typewriter',
    name: 'Typewriter',
    group: 'Text',
    hint: 'Text typed letter by letter',
    kind: 'text',
    make: () => ({ text: 'Once upon a time…', font: 'mono', size: 0.065, bold: false, enter: 'typewriter', exit: 'fade', enterTime: 1.6, duration: 4, y: 0.82, background: 'rgba(0,0,0,0.55)' }),
  },
  {
    id: 'kinetic',
    name: 'Word by word',
    group: 'Text',
    hint: 'Each word pops in after the one before (kinetic type)',
    kind: 'text',
    make: () => ({ text: 'Ready, set, GO!', size: 0.1, font: 'rounded', enter: 'words', exit: 'slide-up', enterTime: 1.2, duration: 3.5, color: '#ffd166' }),
  },
  {
    id: 'rising',
    name: 'Rising letters',
    group: 'Text',
    hint: 'Letters rise into place one after another',
    kind: 'text',
    make: () => ({ text: 'The Adventure Begins', size: 0.085, font: 'serif', enter: 'letters', exit: 'blur', enterTime: 1.4, duration: 4, y: 0.35 }),
  },
  {
    id: 'subtitle-box',
    name: 'Caption box',
    group: 'Text',
    hint: 'A short line on a dark box, slid in from the side',
    kind: 'text',
    make: () => ({ text: 'Meanwhile, in the forest…', size: 0.055, font: 'sans', enter: 'slide-left', exit: 'slide-left', enterTime: 0.6, x: 0.3, y: 0.12, background: 'rgba(14,20,34,0.85)', bold: false }),
  },
  // ── Labels
  {
    id: 'lower-third',
    name: 'Lower third',
    group: 'Labels',
    hint: 'A name and a role at the bottom left, as on the news',
    kind: 'lowerThird',
    make: () => ({ text: 'Mia Lopez', subtext: 'Head baker', size: 0.065, x: 0.27, y: 0.8, enter: 'wipe', exit: 'slide-left', enterTime: 0.7, duration: 4 }),
  },
  {
    id: 'lower-third-bright',
    name: 'Lower third (bright)',
    group: 'Labels',
    hint: 'A friendlier lower third in light colours',
    kind: 'lowerThird',
    make: () => ({ text: 'Sam', subtext: 'The new kid', size: 0.065, x: 0.24, y: 0.8, color: '#16181d', accent: '#ff4d6d', background: 'rgba(255,255,255,0.92)', font: 'rounded', enter: 'slide-right', exit: 'fade', enterTime: 0.6, duration: 4 }),
  },
  {
    id: 'banner',
    name: 'Ribbon banner',
    group: 'Labels',
    hint: 'A ribbon across the picture for a chapter or announcement',
    kind: 'banner',
    make: () => ({ text: 'Chapter One', size: 0.07, width: 1.2, height: 0.16, y: 0.2, font: 'serif', accent: '#c1121f', enter: 'wipe', exit: 'fade', enterTime: 0.8, duration: 3.5 }),
  },
  {
    id: 'name-tag',
    name: 'Name tag',
    group: 'Labels',
    hint: 'A small tag that stays above a character’s head as they move',
    kind: 'text',
    followsCharacter: true,
    make: () => ({ text: 'Alex', size: 0.045, font: 'rounded', background: 'rgba(76,139,245,0.92)', enter: 'pop', exit: 'fade', enterTime: 0.4, duration: 4, offset: [0, -0.09] }),
  },
  {
    id: 'callout',
    name: 'Callout',
    group: 'Labels',
    hint: 'A label with a line pointing at a character or a spot',
    kind: 'callout',
    followsCharacter: true,
    make: () => ({ text: 'This is Max!', size: 0.05, width: 0.6, x: 0.75, y: 0.22, target: [0.55, 0.45], enter: 'wipe', exit: 'fade', enterTime: 0.6, duration: 4 }),
  },
  // ── Bubbles
  {
    id: 'speech',
    name: 'Speech bubble',
    group: 'Bubbles',
    hint: 'A comic speech bubble; with a character selected, it follows them',
    kind: 'bubble',
    followsCharacter: true,
    make: () => ({ text: 'Hello there!', size: 0.055, width: 0.55, color: '#16181d', accent: '#16181d', font: 'comic', bold: true, enter: 'pop', exit: 'fade', enterTime: 0.35, duration: 3, x: 0.6, y: 0.25, offset: [0.12, -0.16] }),
  },
  {
    id: 'thought',
    name: 'Thought bubble',
    group: 'Bubbles',
    hint: 'A cloud for what a character is thinking',
    kind: 'thought',
    followsCharacter: true,
    make: () => ({ text: 'I wonder…', size: 0.05, width: 0.45, color: '#16181d', accent: '#9aa3b2', font: 'comic', bold: false, enter: 'zoom', exit: 'fade', enterTime: 0.5, duration: 3, x: 0.62, y: 0.22, loop: 'float', offset: [0.14, -0.2] }),
  },
  // ── Shapes & stickers
  {
    id: 'pow',
    name: 'Comic burst',
    group: 'Shapes & stickers',
    hint: 'A spiky burst with a sound word, for hits and surprises',
    kind: 'shape',
    make: () => ({ shape: 'burst', text: 'POW!', font: 'impact', size: 0.09, width: 0.42, height: 0.36, color: '#ffd166', accent: '#e63946', bold: false, enter: 'pop', exit: 'zoom', enterTime: 0.3, exitTime: 0.3, duration: 1.6, loop: 'shake', rotation: -8 }),
  },
  {
    id: 'arrow',
    name: 'Arrow',
    group: 'Shapes & stickers',
    hint: 'An arrow that points at something; turn it with the handle',
    kind: 'shape',
    make: () => ({ shape: 'arrow', width: 0.3, height: 0.13, color: '#ffd166', accent: '#16181d', enter: 'slide-left', exit: 'fade', enterTime: 0.5, loop: 'bounce', duration: 3 }),
  },
  {
    id: 'circle-mark',
    name: 'Highlight ring',
    group: 'Shapes & stickers',
    hint: 'A ring to circle something on screen',
    kind: 'shape',
    make: () => ({ shape: 'circle', width: 0.3, height: 0.3, color: 'rgba(0,0,0,0)', accent: '#ff4d6d', enter: 'zoom', exit: 'fade', enterTime: 0.4, loop: 'pulse', duration: 3 }),
  },
  { id: 'heart', name: 'Heart', group: 'Shapes & stickers', hint: 'A beating heart', kind: 'sticker', make: () => ({ text: '❤️', size: 0.16, enter: 'pop', exit: 'fade', loop: 'pulse', enterTime: 0.4, duration: 2.5, x: 0.7, y: 0.3 }) },
  { id: 'star', name: 'Star', group: 'Shapes & stickers', hint: 'A star that spins in', kind: 'sticker', make: () => ({ text: '⭐', size: 0.16, enter: 'spin', exit: 'zoom', loop: 'float', enterTime: 0.6, duration: 2.5, x: 0.7, y: 0.3 }) },
  { id: 'surprise', name: 'Surprise !', group: 'Shapes & stickers', hint: 'An exclamation mark over a character’s head', kind: 'sticker', followsCharacter: true, make: () => ({ text: '❗', size: 0.12, enter: 'drop', exit: 'fade', enterTime: 0.5, duration: 1.8, loop: 'wiggle', offset: [0, -0.1] }) },
  { id: 'question', name: 'Question ?', group: 'Shapes & stickers', hint: 'A question mark over a character’s head', kind: 'sticker', followsCharacter: true, make: () => ({ text: '❓', size: 0.12, enter: 'pop', exit: 'fade', enterTime: 0.4, duration: 2, loop: 'wiggle', offset: [0, -0.1] }) },
  { id: 'idea', name: 'Idea bulb', group: 'Shapes & stickers', hint: 'A light bulb for a bright idea', kind: 'sticker', followsCharacter: true, make: () => ({ text: '💡', size: 0.12, enter: 'zoom', exit: 'fade', enterTime: 0.4, duration: 2, loop: 'flash', offset: [0, -0.1] }) },
  { id: 'laugh', name: 'Laughing', group: 'Shapes & stickers', hint: 'A laughing face', kind: 'sticker', followsCharacter: true, make: () => ({ text: '😂', size: 0.12, enter: 'pop', exit: 'fade', enterTime: 0.35, duration: 2, loop: 'bounce', offset: [0.06, -0.1] }) },
  // ── Data
  {
    id: 'counter',
    name: 'Counter',
    group: 'Data',
    hint: 'A number that counts up, e.g. a score or a price',
    kind: 'counter',
    make: () => ({ from: 0, to: 1000, prefix: '', suffix: ' points', size: 0.1, font: 'rounded', color: '#ffd166', enter: 'pop', exit: 'fade', enterTime: 0.4, duration: 3.5 }),
  },
  {
    id: 'progress',
    name: 'Progress bar',
    group: 'Data',
    hint: 'A bar that fills up, with a label and percentage',
    kind: 'progress',
    make: () => ({ from: 0, to: 100, subtext: 'Loading…', size: 0.045, width: 0.9, height: 0.05, y: 0.82, accent: '#06d6a0', enter: 'fade', exit: 'fade', enterTime: 0.3, duration: 4, bold: false }),
  },
  // ── Effects
  { id: 'background', name: 'Background', group: 'Effects', hint: 'A coloured background over the whole picture, for a video made of graphics', kind: 'backdrop', make: () => ({ pattern: 'gradient', color: '#14213d', accent: '#3a0ca3', duration: 6, enter: 'fade', exit: 'fade', enterTime: 0.6, exitTime: 0.6 }) },
  { id: 'background-rays', name: 'Sun-ray background', group: 'Effects', hint: 'Slowly turning rays behind your graphics', kind: 'backdrop', make: () => ({ pattern: 'rays', color: '#ff7b00', accent: '#ffd166', duration: 6, enter: 'fade', exit: 'fade', enterTime: 0.6, exitTime: 0.6 }) },
  { id: 'confetti', name: 'Confetti', group: 'Effects', hint: 'A burst of confetti to celebrate', kind: 'confetti', make: () => ({ width: 1, height: 0.8, y: 0.45, enter: 'none', exit: 'none', duration: 3 }) },
  // ── Transitions
  { id: 'wipe', name: 'Wipe', group: 'Transitions', hint: 'A colour sweeps across and away, to cover a cut', kind: 'transition', centred: true, make: () => ({ transition: 'wipe', color: '#101218', duration: 1, enter: 'none', exit: 'none' }) },
  { id: 'iris', name: 'Iris', group: 'Transitions', hint: 'A closing and opening circle, like an old cartoon', kind: 'transition', centred: true, make: () => ({ transition: 'iris', color: '#000000', duration: 1.4, enter: 'none', exit: 'none' }) },
  { id: 'slide', name: 'Slide', group: 'Transitions', hint: 'A panel slides over the picture and off again', kind: 'transition', centred: true, make: () => ({ transition: 'slide', color: '#14223f', accent: '#f3a712', duration: 1, enter: 'none', exit: 'none' }) },
  { id: 'flash', name: 'Flash', group: 'Transitions', hint: 'A quick white flash', kind: 'transition', centred: true, make: () => ({ transition: 'flash', color: '#ffffff', duration: 0.5, enter: 'none', exit: 'none' }) },
  { id: 'bars', name: 'Bars', group: 'Transitions', hint: 'Stripes close in from both sides', kind: 'transition', centred: true, make: () => ({ transition: 'bars', color: '#f3a712', duration: 1.2, enter: 'none', exit: 'none' }) },
];

export const getGraphicPreset = (id: string) => GRAPHIC_PRESETS.find((p) => p.id === id);

/** A new graphic from a preset, starting at `start` (or centred on it for a transition), lasting at most `room`. */
export function graphicFromPreset(preset: GraphicPreset, id: string, start: number, follow?: string): Graphic {
  const made = { ...graphicDefaults(preset.kind), ...preset.make() };
  const begin = preset.centred ? Math.max(0, start - made.duration / 2) : start;
  const graphic: Graphic = { ...made, id, name: preset.name, start: begin };
  if (follow && preset.followsCharacter) graphic.follow = follow;
  else delete graphic.offset;
  return graphic;
}
