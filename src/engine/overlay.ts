import { drawGraphics, type Locate } from './motionGraphics';
import type { Caption, Scene } from './types';

/*
 * Things drawn over the picture: title and end cards, captions such as "Later that night…",
 * subtitles and fades to black. Drawn on a 2D canvas, the same way in the editor's shot view and in
 * the exported video.
 */

const smooth = (x: number) => {
  const t = Math.min(Math.max(x, 0), 1);
  return t * t * (3 - 2 * t);
};

/** How black the picture is at `time`, 0 (clear) to 1 (black). */
export function fadeAt(scene: Pick<Scene, 'fades'>, time: number): number {
  let value = 0;
  for (const fade of [...(scene.fades ?? [])].sort((a, b) => a.start - b.start)) {
    if (time < fade.start) break;
    const k = fade.duration > 0 ? (time - fade.start) / fade.duration : 1;
    value = k >= 1 ? fade.to : fade.from + (fade.to - fade.from) * smooth(k);
  }
  return value;
}

/** How visible a card or caption is at `time`: it fades in and out at its ends. */
export function captionOpacity(caption: Caption, time: number): number {
  const end = caption.start + caption.duration;
  if (time < caption.start || time > end) return 0;
  const edge = caption.kind === 'caption' ? 0.3 : 0.6;
  const fadeIn = caption.start <= 0 && caption.kind !== 'caption' ? 1 : smooth((time - caption.start) / edge);
  return Math.min(fadeIn, smooth((end - time) / edge));
}

/** The words being said at `time`, for subtitles; the latest line wins when two overlap. */
export function subtitleAt(scene: Scene, time: number): { speaker?: string; text: string } | null {
  let best: { start: number; speaker?: string; text: string } | null = null;
  const consider = (start: number, duration: number, text: string, speaker?: string) => {
    if (time >= start && time <= start + duration + 0.2 && (!best || start > best.start)) best = { start, speaker, text };
  };
  for (const e of scene.entities) if (e.kind === 'character') for (const v of e.voices) consider(v.start, v.duration, v.label, e.name);
  for (const v of scene.narration) consider(v.start, v.duration, v.label);
  if (!best) return null;
  const { speaker, text } = best;
  return { speaker, text };
}

/** Breaks text into lines that fit `width`. */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > width) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

const FONT = '"Segoe UI", system-ui, -apple-system, sans-serif';

function card(ctx: CanvasRenderingContext2D, c: Caption, alpha: number, w: number, h: number) {
  ctx.save();
  ctx.globalAlpha = alpha;
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, c.kind === 'end' ? '#1b1530' : '#14223f');
  g.addColorStop(1, c.kind === 'end' ? '#3b2148' : '#2d1f4a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const size = Math.round(h * (c.kind === 'end' ? 0.1 : 0.085));
  ctx.font = `700 ${size}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff6dc';
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = size * 0.25;
  const lines = wrap(ctx, c.text, w * 0.8);
  lines.forEach((line, i) => ctx.fillText(line, w / 2, h / 2 + (i - (lines.length - 1) / 2) * size * 1.2));
  ctx.restore();
}

function caption(ctx: CanvasRenderingContext2D, text: string, alpha: number, w: number, h: number) {
  ctx.save();
  ctx.globalAlpha = alpha;
  const size = Math.round(h * 0.045);
  ctx.font = `italic 600 ${size}px ${FONT}`;
  const lines = wrap(ctx, text, w * 0.7);
  const width = Math.max(...lines.map((l) => ctx.measureText(l).width)) + size * 1.4;
  const height = lines.length * size * 1.3 + size * 0.7;
  const x = (w - width) / 2;
  const y = h * 0.07;
  ctx.fillStyle = 'rgba(10, 12, 20, 0.6)';
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, size * 0.4);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  lines.forEach((line, i) => ctx.fillText(line, w / 2, y + size * 0.4 + i * size * 1.3));
  ctx.restore();
}

function subtitle(ctx: CanvasRenderingContext2D, line: { speaker?: string; text: string }, w: number, h: number) {
  ctx.save();
  const size = Math.round(h * 0.042);
  ctx.font = `600 ${size}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.lineJoin = 'round';
  ctx.lineWidth = size * 0.18;
  ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  const lines = wrap(ctx, line.text, w * 0.8).slice(-3);
  lines.forEach((text, i) => {
    const y = h * 0.93 - (lines.length - 1 - i) * size * 1.25;
    ctx.strokeText(text, w / 2, y);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, w / 2, y);
  });
  ctx.restore();
}

/**
 * Draws everything over the picture for `time` into a w×h area at the canvas origin. `locate` finds
 * characters' heads in the picture, for graphics that follow them.
 */
export function drawOverlay(ctx: CanvasRenderingContext2D, scene: Scene, time: number, w: number, h: number, locate?: Locate) {
  const captions = scene.captions ?? [];
  // Motion graphics sit on the picture, under subtitles and title cards; transitions cover everything.
  drawGraphics(ctx, scene.graphics, time, w, h, locate, false);
  if (scene.subtitles) {
    const line = subtitleAt(scene, time);
    if (line) subtitle(ctx, line, w, h);
  }
  for (const c of captions) {
    const alpha = captionOpacity(c, time);
    if (alpha > 0 && c.kind === 'caption') caption(ctx, c.text, alpha, w, h);
  }
  const black = fadeAt(scene, time);
  if (black > 0) {
    ctx.save();
    ctx.fillStyle = `rgba(0,0,0,${black})`;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }
  for (const c of captions) {
    const alpha = captionOpacity(c, time);
    if (alpha > 0 && c.kind !== 'caption') card(ctx, c, alpha, w, h);
  }
  drawGraphics(ctx, scene.graphics, time, w, h, locate, true);
}

/** Whether anything is ever drawn over the picture, so the exporter can skip the extra copy. */
export function hasOverlay(scene: Scene): boolean {
  return !!(scene.subtitles || scene.captions?.length || scene.fades?.length || scene.graphics?.length);
}
