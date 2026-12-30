/**
 * Small involuntary movements that make a character look alive: blinks and eye darts. Both are pure
 * functions of a seed (the character's id) and the time, so the preview and the exported video
 * show exactly the same blinks, and scrubbing back and forth never changes them.
 */

/** A number in [0, 1) from a seed and an index: the same inputs always give the same number. */
function random(seed: number, index: number, salt: number): number {
  let h = (seed ^ Math.imul(index + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(salt, 0xc2b2ae35)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** A seed from text, such as a character's id. */
export function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Each blink happens somewhere inside its own slot, so the gaps vary between about 1.5 and 6.5 s. */
const BLINK_SLOT = 4;
const CLOSE = 0.06;
const OPEN = 0.12;

/** How closed one blink is, `d` seconds after it starts: shuts fast, opens a little slower. */
function blinkShape(d: number): number {
  if (d < 0 || d > CLOSE + OPEN) return 0;
  return d < CLOSE ? d / CLOSE : 1 - (d - CLOSE) / OPEN;
}

/** How closed the eyes are from blinking (0 open, 1 shut) at `time`. */
export function blinkAt(seed: number, time: number): number {
  const slot = Math.floor(time / BLINK_SLOT);
  let closed = 0;
  // A blink starting late in the previous slot can still be under way.
  for (let k = slot - 1; k <= slot; k++) {
    const start = k * BLINK_SLOT + 0.3 + random(seed, k, 1) * (BLINK_SLOT - 0.8);
    closed = Math.max(closed, blinkShape(time - start));
    // Now and then a quick double blink.
    if (random(seed, k, 2) < 0.15) closed = Math.max(closed, blinkShape(time - start - 0.28));
  }
  return closed;
}

/** The eyes hold a point for a while, then dart to the next: one target per slot. */
const GAZE_SLOT = 1.7;
const DART = 0.07;

function gazeTarget(seed: number, k: number): [number, number] {
  // Mostly near the centre: half the targets look straight ahead.
  if (random(seed, k, 3) < 0.5) return [0, 0];
  return [(random(seed, k, 4) - 0.5) * 0.36, (random(seed, k, 5) - 0.5) * 0.14];
}

/** Where the eyes look at `time`, as yaw and pitch in radians (small: the head does the big turns). */
export function gazeAt(seed: number, time: number): [number, number] {
  const k = Math.floor(time / GAZE_SLOT);
  const into = time - k * GAZE_SLOT;
  const to = gazeTarget(seed, k);
  if (into >= DART) return to;
  const from = gazeTarget(seed, k - 1);
  const t = into / DART;
  const s = t * t * (3 - 2 * t);
  return [from[0] + (to[0] - from[0]) * s, from[1] + (to[1] - from[1]) * s];
}
