import type { Graphic, GraphicEffect, GraphicFont, GraphicKey, GraphicKind, GraphicLoop, GraphicPattern } from './types';

/*
 * Motion graphics: text, bubbles, stickers, counters, transitions... drawn on a 2D canvas over the
 * picture, the same way in the editor's shot view and in the exported video. Every graphic is a pure
 * function of time, so scrubbing, playing and exporting always agree.
 */

export const GRAPHIC_KINDS: GraphicKind[] = ['text', 'lowerThird', 'banner', 'bubble', 'thought', 'callout', 'shape', 'sticker', 'counter', 'progress', 'confetti', 'transition', 'backdrop'];
export const GRAPHIC_PATTERNS: GraphicPattern[] = ['plain', 'gradient', 'rays', 'dots', 'grid', 'stripes', 'bokeh'];
/** Kinds that fill the whole frame rather than sitting somewhere in it. */
export const isFullFrame = (g: Pick<Graphic, 'kind'>) => g.kind === 'transition' || g.kind === 'backdrop';
export const GRAPHIC_EFFECTS: GraphicEffect[] = ['none', 'fade', 'pop', 'zoom', 'slide-left', 'slide-right', 'slide-up', 'slide-down', 'spin', 'drop', 'wipe', 'blur', 'typewriter', 'words', 'letters'];
export const GRAPHIC_LOOPS: GraphicLoop[] = ['none', 'pulse', 'float', 'wiggle', 'shake', 'flash', 'spin', 'bounce'];

/** Kinds whose words can be revealed bit by bit. */
const TEXT_KINDS = new Set<GraphicKind>(['text', 'lowerThird', 'banner', 'bubble', 'thought', 'callout', 'counter']);
export const revealsText = (kind: GraphicKind) => TEXT_KINDS.has(kind);

export const FONTS: Record<GraphicFont, string> = {
  sans: '"Segoe UI", system-ui, -apple-system, sans-serif',
  rounded: '"Arial Rounded MT Bold", "Nunito", "Segoe UI", sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  mono: '"Cascadia Code", Consolas, "Courier New", monospace',
  comic: '"Comic Sans MS", "Chalkboard SE", "Segoe Print", cursive',
  impact: 'Impact, "Arial Black", "Segoe UI Black", sans-serif',
};
const EMOJI = '"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';

/** Where a character's head is in the picture (fractions of the frame), or null when it can't be seen. */
export type Locate = (entityId: string) => [number, number] | null;

const clamp01 = (x: number) => Math.min(Math.max(x, 0), 1);
const smooth = (x: number) => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};
const easeOut = (x: number) => 1 - (1 - clamp01(x)) ** 3;
const backOut = (x: number) => {
  const t = clamp01(x) - 1;
  const s = 1.9;
  return 1 + t * t * ((s + 1) * t + s);
};
const bounceOut = (x: number) => {
  let t = clamp01(x);
  if (t < 1 / 2.75) return 7.5625 * t * t;
  if (t < 2 / 2.75) return 7.5625 * (t -= 1.5 / 2.75) * t + 0.75;
  if (t < 2.5 / 2.75) return 7.5625 * (t -= 2.25 / 2.75) * t + 0.9375;
  return 7.5625 * (t -= 2.625 / 2.75) * t + 0.984375;
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/* ------------------------------------------------------------------------------------------------ */
/* Defaults, and tidying graphics read from files. */

const BASE: Omit<Graphic, 'id' | 'name' | 'kind'> = {
  start: 0,
  duration: 3,
  x: 0.5,
  y: 0.5,
  scale: 1,
  rotation: 0,
  opacity: 1,
  text: '',
  font: 'sans',
  size: 0.08,
  bold: true,
  color: '#ffffff',
  accent: '#f3a712',
  width: 0.5,
  height: 0.3,
  enter: 'fade',
  exit: 'fade',
  enterTime: 0.5,
  exitTime: 0.4,
  loop: 'none',
};

/** A graphic of a kind with every field filled in, before a preset or the user changes it. */
export function graphicDefaults(kind: GraphicKind): Omit<Graphic, 'id' | 'name'> {
  return { ...BASE, kind };
}

const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const oneOf = <T extends string>(list: readonly T[], v: unknown, fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);

/** Whether data can be read as a graphic at all (an id, a known kind and a time on the timeline). */
export function isGraphicLike(data: unknown): boolean {
  if (typeof data !== 'object' || data === null) return false;
  const g = data as Record<string, unknown>;
  return typeof g.id === 'string' && GRAPHIC_KINDS.includes(g.kind as GraphicKind) && isNum(g.start) && isNum(g.duration) && g.duration > 0;
}

/** A graphic from a file (or an older version) with anything missing or out of range set sensibly. */
export function normalizeGraphic(data: Partial<Graphic> & Pick<Graphic, 'id' | 'kind'>): Graphic {
  const d = graphicDefaults(data.kind);
  const num = (v: unknown, fallback: number, lo = -Infinity, hi = Infinity) => (isNum(v) ? Math.min(Math.max(v, lo), hi) : fallback);
  const pair = (v: unknown): [number, number] | undefined => (Array.isArray(v) && v.length === 2 && v.every(isNum) ? [v[0], v[1]] : undefined);
  const keys = Array.isArray(data.keys)
    ? data.keys
        .filter((k): k is GraphicKey => !!k && isNum(k.time) && isNum(k.x) && isNum(k.y))
        .map((k) => ({ time: Math.max(0, k.time), x: k.x, y: k.y, scale: num(k.scale, 1, 0.01, 50), rotation: num(k.rotation, 0), opacity: num(k.opacity, 1, 0, 1) }))
        .sort((a, b) => a.time - b.time)
    : undefined;
  const g: Graphic = {
    ...d,
    ...data,
    name: typeof data.name === 'string' && data.name ? data.name : 'Graphic',
    start: num(data.start, 0, 0),
    duration: num(data.duration, d.duration, 0.05),
    x: num(data.x, d.x),
    y: num(data.y, d.y),
    scale: num(data.scale, 1, 0.01, 50),
    rotation: num(data.rotation, 0),
    opacity: num(data.opacity, 1, 0, 1),
    text: typeof data.text === 'string' ? data.text : '',
    font: oneOf(Object.keys(FONTS) as GraphicFont[], data.font, d.font),
    size: num(data.size, d.size, 0.005, 1),
    bold: typeof data.bold === 'boolean' ? data.bold : d.bold,
    color: typeof data.color === 'string' ? data.color : d.color,
    accent: typeof data.accent === 'string' ? data.accent : d.accent,
    width: num(data.width, d.width, 0.01, 5),
    height: num(data.height, d.height, 0.005, 5),
    enter: oneOf(GRAPHIC_EFFECTS, data.enter, d.enter),
    exit: oneOf(GRAPHIC_EFFECTS, data.exit, d.exit),
    enterTime: num(data.enterTime, d.enterTime, 0, 30),
    exitTime: num(data.exitTime, d.exitTime, 0, 30),
    loop: oneOf(GRAPHIC_LOOPS, data.loop, d.loop),
    offset: pair(data.offset),
    target: pair(data.target),
    keys: keys?.length ? keys : undefined,
  };
  if (g.kind === 'backdrop') g.pattern = oneOf(GRAPHIC_PATTERNS, data.pattern, 'plain');
  else delete g.pattern;
  if (!g.offset) delete g.offset;
  if (!g.target) delete g.target;
  if (!g.keys) delete g.keys;
  if (typeof g.follow !== 'string' || !g.follow) delete g.follow;
  return g;
}

/* ------------------------------------------------------------------------------------------------ */
/* Where a graphic is, and how it looks, at a moment. */

/** The place, size, turn and opacity set by keys (eased between them), or the graphic's own. */
export function keyedPose(g: Graphic, local: number): Pick<GraphicKey, 'x' | 'y' | 'scale' | 'rotation' | 'opacity'> {
  const keys = g.keys;
  if (!keys?.length) return { x: g.x, y: g.y, scale: g.scale, rotation: g.rotation, opacity: g.opacity };
  const poseOf = ({ x, y, scale, rotation, opacity }: GraphicKey) => ({ x, y, scale, rotation, opacity });
  if (local <= keys[0].time) return poseOf(keys[0]);
  const last = keys[keys.length - 1];
  if (local >= last.time) return poseOf(last);
  let i = 0;
  while (keys[i + 1].time < local) i++;
  const a = keys[i];
  const b = keys[i + 1];
  const t = smooth((local - a.time) / (b.time - a.time || 1));
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), scale: lerp(a.scale, b.scale, t), rotation: lerp(a.rotation, b.rotation, t), opacity: lerp(a.opacity, b.opacity, t) };
}

/** The offset from a followed character's head that a bubble or tag sits at, unless set: just above it. */
export const followOffset = (g: Graphic): [number, number] => g.offset ?? (g.kind === 'callout' ? [0, 0] : [0, -0.13]);

/** Where the graphic's centre is (fractions of the frame) before any coming in or going out. */
export function restingPlace(g: Graphic, local: number, locate?: Locate): { x: number; y: number; anchor: [number, number] | null } | null {
  const pose = keyedPose(g, local);
  if (!g.follow || g.kind === 'callout') {
    const anchor = g.kind === 'callout' ? ((g.follow && locate?.(g.follow)) || g.target || null) : null;
    if (g.kind === 'callout' && g.follow && !anchor) return null;
    return { x: pose.x, y: pose.y, anchor };
  }
  const head = locate?.(g.follow);
  if (!head) return null;
  const [ox, oy] = followOffset(g);
  return { x: head[0] + ox + (pose.x - g.x), y: head[1] + oy + (pose.y - g.y), anchor: head };
}

/** What coming in, going out and looping do to a graphic at a moment. */
export interface Motion {
  /** Moves, in frame heights. */
  dx: number;
  dy: number;
  scale: number;
  /** Radians. */
  rotation: number;
  alpha: number;
  /** How much of the text is shown, 0 to 1, and how (letters may each rise into place). */
  reveal: number;
  revealBy: 'all' | 'typewriter' | 'words' | 'letters';
  /** How much of the graphic is uncovered from the left, 0 to 1. */
  wipe: number;
  /** Blur, in frame heights. */
  blur: number;
}

/** One effect at progress `q` (0 = not yet in, 1 = fully in). */
function applyEffect(m: Motion, effect: GraphicEffect, q: number, kind: GraphicKind) {
  const e = easeOut(q);
  switch (effect) {
    case 'none':
      return;
    case 'fade':
      m.alpha *= smooth(q);
      return;
    case 'pop':
      m.scale *= Math.max(0, backOut(q));
      m.alpha *= clamp01(q * 3);
      return;
    case 'zoom':
      m.scale *= lerp(2.4, 1, e);
      m.alpha *= smooth(q);
      return;
    case 'slide-left':
      m.dx -= (1 - e) * 0.9;
      m.alpha *= clamp01(q * 2);
      return;
    case 'slide-right':
      m.dx += (1 - e) * 0.9;
      m.alpha *= clamp01(q * 2);
      return;
    case 'slide-up':
      m.dy -= (1 - e) * 0.6;
      m.alpha *= clamp01(q * 2);
      return;
    case 'slide-down':
      m.dy += (1 - e) * 0.6;
      m.alpha *= clamp01(q * 2);
      return;
    case 'spin':
      m.rotation -= (1 - e) * Math.PI * 1.5;
      m.scale *= e;
      return;
    case 'drop':
      m.dy -= (1 - bounceOut(q)) * 0.7;
      m.alpha *= clamp01(q * 4);
      return;
    case 'wipe':
      m.wipe = Math.min(m.wipe, e);
      return;
    case 'blur':
      m.blur += (1 - e) * 0.04;
      m.alpha *= smooth(q);
      return;
    case 'typewriter':
    case 'words':
    case 'letters':
      if (!revealsText(kind)) {
        m.alpha *= smooth(q);
        return;
      }
      m.reveal = Math.min(m.reveal, q);
      m.revealBy = effect;
      return;
  }
}

function applyLoop(m: Motion, loop: GraphicLoop, t: number, seed: number) {
  const tau = Math.PI * 2;
  switch (loop) {
    case 'none':
      return;
    case 'pulse':
      m.scale *= 1 + 0.07 * Math.sin(tau * t * 1.3);
      return;
    case 'float':
      m.dy += 0.015 * Math.sin(tau * t * 0.45);
      return;
    case 'wiggle':
      m.rotation += 0.09 * Math.sin(tau * t * 2.2);
      return;
    case 'shake':
      m.dx += 0.008 * Math.sin(t * 61 + seed) * Math.sin(t * 17);
      m.dy += 0.008 * Math.sin(t * 53 + seed * 2) * Math.sin(t * 13);
      return;
    case 'flash':
      m.alpha *= 0.6 + 0.4 * (0.5 + 0.5 * Math.cos(tau * t * 1.6));
      return;
    case 'spin':
      m.rotation += t * Math.PI * 0.8;
      return;
    case 'bounce':
      m.dy -= 0.035 * Math.abs(Math.sin(Math.PI * t * 1.7));
      return;
  }
}

/** Coming in, going out and looping, `local` seconds after the graphic starts. */
export function graphicMotion(g: Graphic, local: number): Motion {
  const m: Motion = { dx: 0, dy: 0, scale: 1, rotation: 0, alpha: 1, reveal: 1, revealBy: 'all', wipe: 1, blur: 0 };
  // Coming in and going out may not overlap: on a short graphic each gets half.
  const enterTime = Math.min(g.enterTime, g.duration / 2);
  const exitTime = Math.min(g.exitTime, g.duration / 2);
  if (enterTime > 0 && local < enterTime) applyEffect(m, g.enter, local / enterTime, g.kind);
  const left = g.duration - local;
  if (exitTime > 0 && left < exitTime) applyEffect(m, g.exit, left / exitTime, g.kind);
  applyLoop(m, g.loop, local, seedOf(g.id));
  return m;
}

function seedOf(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967295;
}

export const isShowing = (g: Graphic, time: number) => time >= g.start && time <= g.start + g.duration;

/* ------------------------------------------------------------------------------------------------ */
/* Laying out text. */

function fontOf(g: Graphic, px: number, weight?: number) {
  return `${weight ?? (g.bold ? 700 : 400)} ${Math.max(1, px)}px ${FONTS[g.font]}`;
}

/** Breaks text into lines no wider than `max` (and at its own line breaks). */
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > max) {
        out.push(line);
        line = word;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

interface TextBlock {
  lines: string[];
  width: number;
  height: number;
  lineHeight: number;
}

function layoutText(ctx: CanvasRenderingContext2D, g: Graphic, text: string, px: number, max = Infinity, weight?: number): TextBlock {
  ctx.font = fontOf(g, px, weight);
  const lines = Number.isFinite(max) ? wrap(ctx, text, max) : text.split('\n');
  const width = Math.max(0, ...lines.map((l) => ctx.measureText(l).width));
  const lineHeight = px * 1.22;
  return { lines, width, height: lines.length * lineHeight, lineHeight };
}

/**
 * Draws a text block centred on (cx, cy), revealing it as the motion says. `align` lines up the lines
 * inside the block. The current font must be the block's.
 */
function paintText(ctx: CanvasRenderingContext2D, block: TextBlock, cx: number, cy: number, m: Motion, align: 'center' | 'left', stroke?: { color: string; width: number }) {
  const total = block.lines.reduce((n, l) => n + [...l].length, 0);
  const words = block.lines.reduce((n, l) => n + l.split(/\s+/).filter(Boolean).length, 0);
  let seenChars = 0;
  let seenWords = 0;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const top = cy - block.height / 2 + block.lineHeight / 2;
  block.lines.forEach((line, row) => {
    const width = ctx.measureText(line).width;
    const x0 = align === 'center' ? cx - width / 2 : cx - block.width / 2;
    const y = top + row * block.lineHeight;
    const chars = [...line];
    if (m.revealBy === 'all' || m.reveal >= 1) {
      if (stroke) {
        ctx.lineWidth = stroke.width;
        ctx.strokeStyle = stroke.color;
        ctx.lineJoin = 'round';
        ctx.strokeText(line, x0, y);
      }
      ctx.fillText(line, x0, y);
      seenChars += chars.length;
      return;
    }
    let prefix = '';
    let wordIndex = seenWords - 1;
    let inWord = false;
    chars.forEach((ch, i) => {
      const at = x0 + ctx.measureText(prefix).width;
      prefix += ch;
      const isSpace = /\s/.test(ch);
      if (!isSpace && !inWord) wordIndex++;
      inWord = !isSpace;
      const n = seenChars + i;
      let alpha = 1;
      let lift = 0;
      let grow = 1;
      if (m.revealBy === 'typewriter') {
        if (n >= Math.floor(m.reveal * total + 1e-6)) return;
      } else if (m.revealBy === 'words') {
        const k = clamp01(m.reveal * Math.max(words, 1) - wordIndex);
        if (k <= 0) return;
        grow = Math.max(0, backOut(k));
        alpha = clamp01(k * 3);
      } else {
        // Letters: each rises into place a little after the one before.
        const k = clamp01((m.reveal * (total + 6) - n) / 6);
        if (k <= 0) return;
        lift = (1 - easeOut(k)) * block.lineHeight * 0.8;
        alpha = k;
      }
      if (isSpace) return;
      ctx.save();
      ctx.globalAlpha *= alpha;
      if (grow !== 1) {
        const w = ctx.measureText(ch).width;
        ctx.translate(at + w / 2, y);
        ctx.scale(grow, grow);
        ctx.translate(-(at + w / 2), -y);
      }
      if (stroke) {
        ctx.lineWidth = stroke.width;
        ctx.strokeStyle = stroke.color;
        ctx.lineJoin = 'round';
        ctx.strokeText(ch, at, y + lift);
      }
      ctx.fillText(ch, at, y + lift);
      ctx.restore();
    });
    seenChars += chars.length;
    seenWords = wordIndex + 1;
  });
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, rr);
}

/* ------------------------------------------------------------------------------------------------ */
/* Each kind: how big it is (at scale 1, in pixels) and how it is drawn, centred on the origin. */

/** The number a counter shows at a moment: counting while it is fully on screen. */
export function counterValue(g: Graphic, local: number): number {
  const from = g.from ?? 0;
  const to = g.to ?? 100;
  const enter = Math.min(g.enterTime, g.duration / 2);
  const exit = Math.min(g.exitTime, g.duration / 2);
  const span = Math.max(0.05, g.duration - enter - exit);
  return lerp(from, to, easeOut((local - enter) / span));
}

function counterText(g: Graphic, local: number): string {
  const value = counterValue(g, local);
  const decimals = Math.min(Math.max(Math.round(g.decimals ?? 0), 0), 4);
  const number = value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return `${g.prefix ?? ''}${number}${g.suffix ?? ''}`;
}

/** The text a graphic is measured by: a counter's final number, so its box does not jump while counting. */
const shownText = (g: Graphic) => (g.kind === 'counter' ? counterText(g, g.duration) : g.text);

interface Measured {
  w: number;
  h: number;
}

/** Its size at scale 1, in pixels of a frame `H` pixels high (`W` wide). */
function measure(ctx: CanvasRenderingContext2D, g: Graphic, W: number, H: number): Measured {
  const px = g.size * H;
  switch (g.kind) {
    case 'text':
    case 'counter': {
      const b = layoutText(ctx, g, shownText(g), px);
      const pad = g.background ? px * 0.45 : 0;
      return { w: b.width + pad * 2, h: b.height + pad * 1.2 };
    }
    case 'lowerThird': {
      const a = layoutText(ctx, g, g.text, px);
      const b = layoutText(ctx, g, g.subtext ?? '', px * 0.58, Infinity, 500);
      return { w: Math.max(a.width, b.width) + px * 1.3, h: a.height + (g.subtext ? b.height : 0) + px * 0.6 };
    }
    case 'banner':
      return { w: g.width * H, h: g.height * H };
    case 'bubble':
    case 'thought': {
      const b = layoutText(ctx, g, g.text, px, g.width * H);
      return { w: b.width + px * 1.4, h: b.height + px * 1.0 };
    }
    case 'callout': {
      const b = layoutText(ctx, g, g.text, px, g.width * H);
      return { w: b.width + px * 1.0, h: b.height + px * 0.6 };
    }
    case 'shape':
    case 'progress':
      return { w: g.width * H, h: g.height * H };
    case 'sticker':
      return { w: px * 1.25, h: px * 1.25 };
    case 'confetti':
      return { w: g.width * H, h: g.height * H };
    case 'transition':
    case 'backdrop':
      return { w: W, h: H };
  }
}

function paintKind(ctx: CanvasRenderingContext2D, g: Graphic, size: Measured, H: number, local: number, m: Motion, tail: [number, number] | null) {
  const px = g.size * H;
  const { w, h } = size;
  ctx.fillStyle = g.color;
  switch (g.kind) {
    case 'text':
    case 'counter': {
      if (g.background) {
        ctx.save();
        ctx.fillStyle = g.background;
        roundRect(ctx, -w / 2, -h / 2, w, h, px * 0.3);
        ctx.fill();
        ctx.restore();
      }
      const block = layoutText(ctx, g, g.kind === 'counter' ? counterText(g, local) : g.text, px);
      ctx.fillStyle = g.color;
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = g.background ? 0 : px * 0.18;
      ctx.shadowOffsetY = g.background ? 0 : px * 0.05;
      paintText(ctx, block, 0, 0, m, 'center', g.background ? undefined : { color: 'rgba(0,0,0,0.55)', width: px * 0.08 });
      return;
    }
    case 'lowerThird': {
      const bar = px * 0.18;
      ctx.fillStyle = g.background ?? 'rgba(14, 20, 34, 0.86)';
      roundRect(ctx, -w / 2, -h / 2, w, h, px * 0.12);
      ctx.fill();
      ctx.fillStyle = g.accent;
      ctx.fillRect(-w / 2, -h / 2, bar, h);
      const a = layoutText(ctx, g, g.text, px);
      const b = layoutText(ctx, g, g.subtext ?? '', px * 0.58, Infinity, 500);
      const left = -w / 2 + px * 0.65;
      const topY = -h / 2 + px * 0.3;
      ctx.font = fontOf(g, px);
      ctx.fillStyle = g.color;
      paintText(ctx, a, left + a.width / 2, topY + a.height / 2, m, 'left');
      if (g.subtext) {
        ctx.font = fontOf(g, px * 0.58, 500);
        ctx.fillStyle = g.accent;
        paintText(ctx, b, left + b.width / 2, topY + a.height + b.height / 2, m, 'left');
      }
      return;
    }
    case 'banner': {
      const notch = h * 0.35;
      ctx.fillStyle = g.background ?? g.accent;
      ctx.beginPath();
      ctx.moveTo(-w / 2, -h / 2);
      ctx.lineTo(w / 2, -h / 2);
      ctx.lineTo(w / 2 - notch, 0);
      ctx.lineTo(w / 2, h / 2);
      ctx.lineTo(-w / 2, h / 2);
      ctx.lineTo(-w / 2 + notch, 0);
      ctx.closePath();
      ctx.fill();
      const block = layoutText(ctx, g, g.text, px, w - notch * 2.5);
      ctx.fillStyle = g.color;
      paintText(ctx, block, 0, 0, m, 'center');
      return;
    }
    case 'bubble':
    case 'thought': {
      const fill = g.background ?? '#ffffff';
      ctx.fillStyle = fill;
      ctx.strokeStyle = g.accent;
      ctx.lineWidth = Math.max(1.5, px * 0.08);
      // The tail points at the speaker (or down and to the left).
      const tip = tail ?? [-w * 0.25, h / 2 + px * 1.1];
      if (g.kind === 'bubble') {
        roundRect(ctx, -w / 2, -h / 2, w, h, Math.min(h / 2, px * 0.9));
        const baseX = Math.max(-w / 2 + px, Math.min(w / 2 - px, tip[0] * 0.35));
        const baseY = tip[1] >= 0 ? h / 2 : -h / 2;
        ctx.moveTo(baseX - px * 0.4, baseY);
        ctx.lineTo(tip[0], tip[1]);
        ctx.lineTo(baseX + px * 0.4, baseY);
        ctx.fill();
        ctx.stroke();
        // Hide the outline where the tail joins the bubble.
        ctx.beginPath();
        ctx.moveTo(baseX - px * 0.4 + ctx.lineWidth, baseY);
        ctx.lineTo(baseX + px * 0.4 - ctx.lineWidth, baseY);
        ctx.strokeStyle = fill;
        ctx.stroke();
      } else {
        // A cloud of overlapping circles, and a trail of little ones towards the thinker.
        ctx.beginPath();
        const bumps = 10;
        for (let i = 0; i < bumps; i++) {
          const a = (i / bumps) * Math.PI * 2;
          const r = Math.min(w, h) * 0.32;
          ctx.moveTo(Math.cos(a) * w * 0.42 + r, Math.sin(a) * h * 0.4);
          ctx.arc(Math.cos(a) * w * 0.42, Math.sin(a) * h * 0.4, r, 0, Math.PI * 2);
        }
        ctx.stroke();
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(0, 0, w * 0.46, h * 0.44, 0, 0, Math.PI * 2);
        ctx.fill();
        for (let i = 1; i <= 3; i++) {
          const k = i / 4;
          ctx.beginPath();
          ctx.arc(lerp(0, tip[0], 0.45 + k * 0.5), lerp(h * 0.45, tip[1], k), px * (0.32 - i * 0.07), 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
      const block = layoutText(ctx, g, g.text, px, g.width * H);
      ctx.fillStyle = g.color;
      paintText(ctx, block, 0, 0, m, 'center');
      return;
    }
    case 'callout': {
      if (tail) {
        ctx.strokeStyle = g.accent;
        ctx.lineWidth = Math.max(2, px * 0.1);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(tail[0], tail[1]);
        ctx.stroke();
        ctx.fillStyle = g.accent;
        ctx.beginPath();
        ctx.arc(tail[0], tail[1], px * 0.22, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = g.background ?? 'rgba(14, 20, 34, 0.9)';
      ctx.strokeStyle = g.accent;
      ctx.lineWidth = Math.max(1.5, px * 0.08);
      roundRect(ctx, -w / 2, -h / 2, w, h, px * 0.25);
      ctx.fill();
      ctx.stroke();
      const block = layoutText(ctx, g, g.text, px, g.width * H);
      ctx.fillStyle = g.color;
      paintText(ctx, block, 0, 0, m, 'center');
      return;
    }
    case 'shape':
      paintShape(ctx, g, w, h, px);
      return;
    case 'sticker': {
      ctx.font = `${px}px ${EMOJI}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = px * 0.12;
      ctx.shadowOffsetY = px * 0.04;
      ctx.fillText(g.text || '⭐', 0, px * 0.05);
      return;
    }
    case 'progress': {
      const share = clamp01(lerp(g.from ?? 0, g.to ?? 100, counterProgress(g, local)) / 100);
      const r = h / 2;
      ctx.fillStyle = g.background ?? 'rgba(255,255,255,0.18)';
      roundRect(ctx, -w / 2, -h / 2, w, h, r);
      ctx.fill();
      if (share > 0) {
        ctx.fillStyle = g.accent;
        roundRect(ctx, -w / 2, -h / 2, Math.max(h, w * share), h, r);
        ctx.fill();
      }
      const label = g.subtext ?? g.text;
      if (label) {
        ctx.font = fontOf(g, px);
        ctx.fillStyle = g.color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(label, -w / 2, -h / 2 - px * 0.3);
        ctx.textAlign = 'right';
        ctx.fillText(`${Math.round(share * 100)}%`, w / 2, -h / 2 - px * 0.3);
      }
      return;
    }
    case 'confetti':
      paintConfetti(ctx, g, w, h, local);
      return;
    case 'transition':
      return;
  }
}

function counterProgress(g: Graphic, local: number) {
  const enter = Math.min(g.enterTime, g.duration / 2);
  const exit = Math.min(g.exitTime, g.duration / 2);
  return easeOut((local - enter) / Math.max(0.05, g.duration - enter - exit));
}

function starPath(ctx: CanvasRenderingContext2D, points: number, outer: number, inner: number, sx = 1, sy = 1) {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 ? inner : outer;
    const a = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2;
    ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r * sx, Math.sin(a) * r * sy);
  }
  ctx.closePath();
}

function paintShape(ctx: CanvasRenderingContext2D, g: Graphic, w: number, h: number, px: number) {
  ctx.fillStyle = g.color;
  ctx.strokeStyle = g.accent;
  ctx.lineWidth = Math.max(2, Math.min(w, h) * 0.05);
  ctx.lineJoin = 'round';
  const fillAndStroke = () => {
    ctx.fill();
    ctx.stroke();
  };
  switch (g.shape ?? 'round') {
    case 'rect':
      ctx.beginPath();
      ctx.rect(-w / 2, -h / 2, w, h);
      fillAndStroke();
      break;
    case 'round':
      roundRect(ctx, -w / 2, -h / 2, w, h, Math.min(w, h) * 0.2);
      fillAndStroke();
      break;
    case 'circle':
      ctx.beginPath();
      ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
      fillAndStroke();
      break;
    case 'star':
      starPath(ctx, 5, 0.5, 0.21, w, h);
      fillAndStroke();
      break;
    case 'burst':
      starPath(ctx, 12, 0.5, 0.33, w, h);
      fillAndStroke();
      break;
    case 'heart': {
      ctx.beginPath();
      ctx.moveTo(0, h * 0.42);
      ctx.bezierCurveTo(-w * 0.55, h * 0.02, -w * 0.48, -h * 0.5, 0, -h * 0.2);
      ctx.bezierCurveTo(w * 0.48, -h * 0.5, w * 0.55, h * 0.02, 0, h * 0.42);
      fillAndStroke();
      break;
    }
    case 'arrow': {
      const shaft = h * 0.36;
      const head = w * 0.38;
      ctx.beginPath();
      ctx.moveTo(-w / 2, -shaft / 2);
      ctx.lineTo(w / 2 - head, -shaft / 2);
      ctx.lineTo(w / 2 - head, -h / 2);
      ctx.lineTo(w / 2, 0);
      ctx.lineTo(w / 2 - head, h / 2);
      ctx.lineTo(w / 2 - head, shaft / 2);
      ctx.lineTo(-w / 2, shaft / 2);
      ctx.closePath();
      fillAndStroke();
      break;
    }
    case 'line':
      ctx.strokeStyle = g.color;
      ctx.lineWidth = Math.max(2, h);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-w / 2, 0);
      ctx.lineTo(w / 2, 0);
      ctx.stroke();
      break;
  }
  if (g.text) {
    ctx.shadowColor = 'transparent';
    const block = layoutText(ctx, g, g.text, px, w * 0.85);
    ctx.fillStyle = g.accent;
    ctx.lineWidth = px * 0.12;
    paintText(ctx, block, 0, 0, { dx: 0, dy: 0, scale: 1, rotation: 0, alpha: 1, reveal: 1, revealBy: 'all', wipe: 1, blur: 0 }, 'center', { color: '#16181d', width: px * 0.14 });
  }
}

const CONFETTI = ['#ff4d6d', '#ffd166', '#06d6a0', '#4c8bf5', '#c77dff', '#ff9f1c'];

/** A burst of paper pieces from the centre, falling and fluttering: the same every time it plays. */
function paintConfetti(ctx: CanvasRenderingContext2D, g: Graphic, w: number, h: number, local: number) {
  let seed = Math.floor(seedOf(g.id) * 1e9) || 1;
  const random = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const pieces = 90;
  const t = local;
  const gravity = h * 1.6;
  for (let i = 0; i < pieces; i++) {
    const angle = -Math.PI / 2 + (random() - 0.5) * Math.PI * 1.3;
    const speed = (0.6 + random() * 0.9) * h * 1.1;
    const spin = (random() - 0.5) * 14;
    const size = (0.012 + random() * 0.014) * h * 2.2;
    const color = CONFETTI[Math.floor(random() * CONFETTI.length)];
    const drag = 1 - Math.exp(-2.2 * t);
    const x = (Math.cos(angle) * speed * drag) / 2.2 + Math.sin(t * 3 + i) * size;
    const y = (Math.sin(angle) * speed * drag) / 2.2 + 0.5 * gravity * t * t * 0.35;
    const fade = clamp01((g.duration - t) / 0.6);
    ctx.save();
    ctx.globalAlpha *= fade;
    ctx.translate(x * (w / h) * 0.6, y);
    ctx.rotate(t * spin);
    ctx.scale(1, Math.cos(t * spin * 0.7 + i));
    ctx.fillStyle = color;
    ctx.fillRect(-size / 2, -size / 4, size, size / 2);
    ctx.restore();
  }
}

/** A full-frame transition: covers the picture by its middle and uncovers it again. */
function paintTransition(ctx: CanvasRenderingContext2D, g: Graphic, local: number, W: number, H: number) {
  const p = clamp01(local / g.duration);
  const cover = p < 0.5 ? smooth(p * 2) : smooth((1 - p) * 2);
  ctx.save();
  ctx.fillStyle = g.color;
  switch (g.transition ?? 'wipe') {
    case 'wipe':
      if (p < 0.5) ctx.fillRect(0, 0, W * cover, H);
      else ctx.fillRect(W * (1 - cover), 0, W * cover, H);
      break;
    case 'slide': {
      const x = p < 0.5 ? W * (1 - cover) : -W * (1 - cover);
      ctx.fillRect(x, 0, W, H);
      ctx.fillStyle = g.accent;
      ctx.fillRect(p < 0.5 ? x - W * 0.04 : x + W, 0, W * 0.04, H);
      break;
    }
    case 'iris': {
      const r = Math.hypot(W, H) * 0.52 * (1 - cover);
      ctx.beginPath();
      ctx.rect(0, 0, W, H);
      ctx.arc(W / 2, H / 2, Math.max(0, r), 0, Math.PI * 2, true);
      ctx.fill('evenodd');
      break;
    }
    case 'flash':
      ctx.globalAlpha *= cover;
      ctx.fillRect(0, 0, W, H);
      break;
    case 'bars': {
      const bars = 6;
      for (let i = 0; i < bars; i++) {
        const k = clamp01((p < 0.5 ? p * 2 : (1 - p) * 2) * 1.6 - (i / bars) * 0.6);
        const width = W * smooth(k);
        const y = (i * H) / bars;
        if (i % 2) ctx.fillRect(W - width, y, width, H / bars + 1);
        else ctx.fillRect(0, y, width, H / bars + 1);
      }
      break;
    }
  }
  ctx.restore();
}

/** A much lighter tint of a #rrggbb colour (other colours are left as they are). */
function lighter(css: string): string {
  const m = /^#([0-9a-f]{6})/i.exec(css);
  if (!m) return css;
  return `#${[0, 2, 4].map((i) => Math.round(parseInt(m[1].slice(i, i + 2), 16) * 0.35 + 255 * 0.65).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * A background filling the frame: a colour, a gradient to `accent`, or a pattern in `accent` over
 * `color` that drifts slowly (a function of time, like everything else), with a soft vignette.
 */
function paintBackdrop(ctx: CanvasRenderingContext2D, g: Graphic, local: number, W: number, H: number) {
  const pattern = g.pattern ?? 'plain';
  ctx.fillStyle = g.color;
  ctx.fillRect(0, 0, W, H);
  if (pattern === 'plain') return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();
  const diagonal = Math.hypot(W, H);
  switch (pattern) {
    case 'gradient': {
      // The light slowly swings round, so a still background still feels alive.
      const a = Math.PI / 4 + Math.sin(local * 0.25) * 0.5;
      const dx = (Math.cos(a) * diagonal) / 2;
      const dy = (Math.sin(a) * diagonal) / 2;
      const gradient = ctx.createLinearGradient(W / 2 - dx, H / 2 - dy, W / 2 + dx, H / 2 + dy);
      gradient.addColorStop(0, g.color);
      gradient.addColorStop(1, g.accent);
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, W, H);
      break;
    }
    case 'rays': {
      const rays = 16;
      ctx.translate(W / 2, H / 2);
      ctx.rotate(local * 0.12);
      ctx.fillStyle = g.accent;
      ctx.globalAlpha *= 0.32;
      for (let i = 0; i < rays; i++) {
        const a = (i / rays) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, diagonal, a, a + Math.PI / rays);
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
    case 'dots': {
      const step = H / 9;
      const shift = (local * step * 0.35) % step;
      ctx.fillStyle = g.accent;
      ctx.globalAlpha *= 0.35;
      for (let y = -step; y < H + step; y += step) {
        const row = Math.round(y / step);
        for (let x = -step; x < W + step; x += step) {
          ctx.beginPath();
          ctx.arc(x + shift + (row % 2) * (step / 2), y + shift, step * 0.12, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    }
    case 'grid': {
      const step = H / 8;
      const shift = (local * step * 0.25) % step;
      ctx.strokeStyle = g.accent;
      ctx.globalAlpha *= 0.3;
      ctx.lineWidth = Math.max(1, H / 360);
      ctx.beginPath();
      for (let x = shift - step; x < W + step; x += step) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, H);
      }
      for (let y = shift - step; y < H + step; y += step) {
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
      }
      ctx.stroke();
      break;
    }
    case 'stripes': {
      const step = H / 6;
      const shift = (local * step * 0.4) % (step * 2);
      ctx.translate(W / 2, H / 2);
      ctx.rotate(-Math.PI / 6);
      ctx.fillStyle = g.accent;
      ctx.globalAlpha *= 0.28;
      for (let x = -diagonal - step * 2 + shift; x < diagonal; x += step * 2) ctx.fillRect(x, -diagonal, step, diagonal * 2);
      break;
    }
    case 'bokeh': {
      // Soft out-of-focus lights drifting upwards over a gradient of the two colours, the same every time.
      const shade = ctx.createLinearGradient(0, 0, 0, H);
      shade.addColorStop(0, g.color);
      shade.addColorStop(1, g.accent);
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, W, H);
      const glow = lighter(g.color);
      let seed = Math.floor(seedOf(g.id) * 1e9) || 1;
      const random = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
      const base = ctx.globalAlpha;
      for (let i = 0; i < 26; i++) {
        const r = H * (0.03 + random() * 0.09);
        const x = random() * W + Math.sin(local * 0.3 + i) * H * 0.03;
        const y = ((random() * (H + 2 * r) - local * H * (0.02 + random() * 0.04)) % (H + 2 * r) + H + 2 * r) % (H + 2 * r) - r;
        const light = ctx.createRadialGradient(x, y, 0, x, y, r);
        light.addColorStop(0, glow);
        light.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalAlpha = base * (0.18 + random() * 0.3);
        ctx.fillStyle = light;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
      }
      break;
    }
  }
  ctx.restore();
  // A soft vignette draws the eye to the middle.
  const vignette = ctx.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, diagonal * 0.62);
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, 'rgba(0,0,0,0.35)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, W, H);
}

/* ------------------------------------------------------------------------------------------------ */
/* Drawing every graphic, and finding them again for the editor. */

/** Where a graphic is drawn in a W×H frame at a moment: its box at rest (without coming in or going out). */
export interface GraphicBox {
  id: string;
  /** Centre and size in pixels, turn in radians. */
  cx: number;
  cy: number;
  w: number;
  h: number;
  rotation: number;
}

/** A graphic's box at `time`, for picking and dragging it; null when it isn't showing. */
export function graphicBox(ctx: CanvasRenderingContext2D, g: Graphic, time: number, W: number, H: number, locate?: Locate): GraphicBox | null {
  if (!isShowing(g, time)) return null;
  const local = time - g.start;
  if (isFullFrame(g)) return { id: g.id, cx: W / 2, cy: H / 2, w: W, h: H, rotation: 0 };
  const place = restingPlace(g, local, locate);
  if (!place) return null;
  const pose = keyedPose(g, local);
  const size = measure(ctx, g, W, H);
  return { id: g.id, cx: place.x * W, cy: place.y * H, w: size.w * pose.scale, h: size.h * pose.scale, rotation: (pose.rotation * Math.PI) / 180 };
}

/** Draws one graphic as it is `time` seconds into the video. */
export function drawGraphic(ctx: CanvasRenderingContext2D, g: Graphic, time: number, W: number, H: number, locate?: Locate) {
  if (!isShowing(g, time)) return;
  const local = time - g.start;
  if (g.kind === 'transition') {
    ctx.save();
    ctx.globalAlpha = keyedPose(g, local).opacity;
    paintTransition(ctx, g, local, W, H);
    ctx.restore();
    return;
  }
  if (g.kind === 'backdrop') {
    // Only fading suits a background; any other way in or out is read as a fade.
    const enter = Math.min(g.enterTime, g.duration / 2);
    const exit = Math.min(g.exitTime, g.duration / 2);
    const fadeIn = g.enter === 'none' || enter <= 0 ? 1 : smooth(local / enter);
    const fadeOut = g.exit === 'none' || exit <= 0 ? 1 : smooth((g.duration - local) / exit);
    ctx.save();
    ctx.globalAlpha *= keyedPose(g, local).opacity * Math.min(fadeIn, fadeOut);
    if (ctx.globalAlpha > 0.002) paintBackdrop(ctx, g, local, W, H);
    ctx.restore();
    return;
  }
  const place = restingPlace(g, local, locate);
  if (!place) return;
  const pose = keyedPose(g, local);
  const m = graphicMotion(g, local);
  const alpha = pose.opacity * m.alpha;
  if (alpha <= 0.002 || m.scale * pose.scale <= 0.001 || m.wipe <= 0) return;
  const size = measure(ctx, g, W, H);
  const cx = place.x * W + m.dx * H;
  const cy = place.y * H + m.dy * H;
  const scale = pose.scale * m.scale;
  const rotation = (pose.rotation * Math.PI) / 180 + m.rotation;
  // The tail or pointer aims at the anchor, in the graphic's own (unturned, unscaled) space.
  let tail: [number, number] | null = null;
  if (place.anchor) {
    const ax = place.anchor[0] * W - cx;
    const ay = place.anchor[1] * H - cy;
    const c = Math.cos(-rotation);
    const s = Math.sin(-rotation);
    tail = [(ax * c - ay * s) / scale, (ax * s + ay * c) / scale];
    if (g.kind === 'bubble' || g.kind === 'thought') {
      // A bubble's tail stops a little short of the head.
      const len = Math.hypot(tail[0], tail[1]);
      const keep = Math.max(0, len - g.size * H * 0.6) / (len || 1);
      tail = [tail[0] * keep, tail[1] * keep];
    }
  }
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(cx, cy);
  ctx.rotate(rotation);
  ctx.scale(scale, scale);
  if (m.blur > 0) ctx.filter = `blur(${(m.blur * H) / Math.max(scale, 0.1)}px)`;
  if (m.wipe < 1) {
    // Uncovered from the left edge (a pointer's line included).
    const left = -size.w / 2 - (tail ? Math.max(0, -tail[0]) : 0) - 2;
    const right = size.w / 2 + (tail ? Math.max(0, tail[0]) : 0) + 2;
    const reach = Math.max(size.h, tail ? Math.abs(tail[1]) * 2 : 0) + H;
    ctx.beginPath();
    ctx.rect(left, -reach, (right - left) * m.wipe, reach * 2);
    ctx.clip();
  }
  paintKind(ctx, g, size, H, local, m, tail);
  ctx.restore();
}

/** Draws the graphics showing at `time`, back to front. `transitions` picks the full-frame ones, which go over everything. */
export function drawGraphics(ctx: CanvasRenderingContext2D, graphics: Graphic[] | undefined, time: number, W: number, H: number, locate: Locate | undefined, transitions: boolean) {
  if (transitions) {
    for (const g of graphics ?? []) if (g.kind === 'transition') drawGraphic(ctx, g, time, W, H, locate);
    return;
  }
  // Backgrounds are not drawn here: the stage paints them behind the characters (drawBackdrops).
  for (const g of graphics ?? []) if (g.kind !== 'transition' && g.kind !== 'backdrop') drawGraphic(ctx, g, time, W, H, locate);
}

/** Whether a background graphic shows at `time`. */
export const hasBackdrop = (graphics: Graphic[] | undefined, time: number) => !!graphics?.some((g) => g.kind === 'backdrop' && isShowing(g, time));

/** Paints the background graphics showing at `time`, for the stage to put behind the characters. */
export function drawBackdrops(ctx: CanvasRenderingContext2D, graphics: Graphic[] | undefined, time: number, W: number, H: number) {
  for (const g of graphics ?? []) if (g.kind === 'backdrop') drawGraphic(ctx, g, time, W, H);
}
