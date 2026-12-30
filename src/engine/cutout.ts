/**
 * Makes the plain background of a drawing see-through, as for a drawing on white paper or one saved
 * from a paint program without transparency. Only the background touching the picture's edges goes:
 * white inside a closed outline (a face, a shirt) stays. Soft edges become partly see-through, so
 * lines keep their smooth edges on any background.
 */

const TOLERANCE = 60;
const SOLID_FROM = 14;

const distance = (data: Uint8ClampedArray, i: number, bg: [number, number, number]) =>
  Math.hypot(data[i] - bg[0], data[i + 1] - bg[1], data[i + 2] - bg[2]);

/**
 * Clears the background of an RGBA picture in place. Returns false, changing nothing, when the
 * picture already has see-through parts or its edges are not one plain colour.
 */
export function clearBackground(data: Uint8ClampedArray, w: number, h: number): boolean {
  if (w < 3 || h < 3) return false;
  const border: number[] = [];
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y++) border.push(y * w, y * w + w - 1);
  // Already cut out.
  if (border.filter((p) => data[p * 4 + 3] < 250).length > border.length * 0.02) return false;
  // The commonest edge colour, in steps of 16.
  const counts = new Map<number, number>();
  for (const p of border) {
    const key = ((data[p * 4] >> 4) << 8) | ((data[p * 4 + 1] >> 4) << 4) | (data[p * 4 + 2] >> 4);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const [key] = [...counts].sort((a, b) => b[1] - a[1])[0];
  const near = border.filter((p) => {
    const q = ((data[p * 4] >> 4) << 8) | ((data[p * 4 + 1] >> 4) << 4) | (data[p * 4 + 2] >> 4);
    return q === key;
  });
  const bg: [number, number, number] = [0, 1, 2].map((c) => Math.round(near.reduce((s, p) => s + data[p * 4 + c], 0) / near.length)) as [number, number, number];
  // A photo or a picture that fills the frame: its edges are not one plain colour.
  if (border.filter((p) => distance(data, p * 4, bg) < 48).length < border.length * 0.85) return false;

  const seen = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  const push = (p: number) => {
    if (!seen[p] && distance(data, p * 4, bg) <= TOLERANCE) {
      seen[p] = 1;
      queue[tail++] = p;
    }
  };
  for (const p of border) push(p);
  while (head < tail) {
    const p = queue[head++];
    const x = p % w;
    if (x > 0) push(p - 1);
    if (x < w - 1) push(p + 1);
    if (p >= w) push(p - w);
    if (p < w * (h - 1)) push(p + w);
  }
  for (let p = 0; p < w * h; p++) {
    if (!seen[p]) continue;
    const i = p * 4;
    const a = Math.min(1, Math.max(0, (distance(data, i, bg) - SOLID_FROM) / (TOLERANCE - SOLID_FROM)));
    if (a > 0) {
      // Take the background's share out of the colour, so a grey edge of a black line stays black.
      for (let c = 0; c < 3; c++) data[i + c] = Math.min(255, Math.max(0, Math.round((data[i + c] - bg[c] * (1 - a)) / a)));
    }
    data[i + 3] = Math.round(a * 255);
  }
  return true;
}
