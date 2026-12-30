/**
 * Sculpted bodies from signed distance fields: a character is a set of simple solids (spheres,
 * ellipsoids, tapered capsules) blended smoothly into one surface, which is meshed and skinned to
 * the skeleton. Each solid belongs to a bone and has a colour; skin weights blend between the bones of
 * the solids nearest each point, so joints bend smoothly.
 */

export type V3 = [number, number, number];

export interface Solid {
  /** A loft is a smooth tube from `at` to `to` whose width and depth follow `profile`. */
  kind: 'ellipsoid' | 'capsule' | 'loft';
  /** Centre (ellipsoid) or start (capsule), in model space at rest. */
  at: V3;
  /** Capsule: its end. */
  to?: V3;
  /** Ellipsoid radii; capsule: radius at start and at end (taper) in [0] and [1]; loft: its widest radius in [0]. */
  r: V3;
  /** Loft: half-width and half-depth at evenly spaced points from `at` to `to`, joined by a smooth curve. */
  profile?: [number, number][];
  /** Loft: the direction its width runs across (model space); depth is square to it and the axis. */
  across?: V3;
  /** Rotation (model → local) as a row-major 3×3 matrix; ellipsoids only. */
  basis?: number[];
  /** Non-uniform squash of a capsule's cross-section, in model axes: [x, y, z] multipliers. */
  squash?: V3;
  /** How softly it blends into what came before, in metres. */
  blend: number;
  /** Carves the solid out instead of adding it. */
  subtract?: boolean;
  /** Only colours the surface inside it (stripes, spots, a pale belly); it adds no shape. */
  paint?: boolean;
  /** Keeps only the part on the positive side of these planes: normal and a point. */
  clip?: { n: V3; p: V3 }[];
  /** Index into the colour palette, and the bone the solid moves with. */
  colour: number;
  bone: number;
  /** Meshed apart from the rest (hair, a skirt), so it neither blends into nor drags the body near it. */
  layer?: string;
}

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Polynomial smooth minimum: joins two shapes with a fillet of size k. */
function smin(a: number, b: number, k: number): number {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
function smax(a: number, b: number, k: number): number {
  return -smin(-a, -b, k);
}

interface LoftFrame {
  u: V3;
  w: V3;
  v: V3;
  length: number;
}
const loftFrames = new WeakMap<Solid, LoftFrame>();

function loftFrame(s: Solid): LoftFrame {
  let f = loftFrames.get(s);
  if (f) return f;
  const a = s.at;
  const b = s.to!;
  const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1e-6;
  const u: V3 = [(b[0] - a[0]) / length, (b[1] - a[1]) / length, (b[2] - a[2]) / length];
  // Width runs across the given direction, made square to the axis.
  let w: V3 = s.across ?? (Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1]);
  const k = dot(w, u);
  w = [w[0] - u[0] * k, w[1] - u[1] * k, w[2] - u[2] * k];
  const wl = Math.hypot(...w) || 1;
  w = [w[0] / wl, w[1] / wl, w[2] / wl];
  const v: V3 = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  f = { u, w, v, length };
  loftFrames.set(s, f);
  return f;
}

/** Catmull–Rom through evenly spaced values, at t in [0, 1]. */
function smoothAt(profile: [number, number][], t: number, i: 0 | 1): number {
  const n = profile.length - 1;
  const x = t * n;
  const k = Math.min(n - 1, Math.floor(x));
  const f = x - k;
  const p = (j: number) => profile[Math.max(0, Math.min(n, j))][i];
  const p0 = p(k - 1);
  const p1 = p(k);
  const p2 = p(k + 1);
  const p3 = p(k + 2);
  return 0.5 * (2 * p1 + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (-p0 + 3 * p1 - 3 * p2 + p3) * f * f * f);
}

/** Signed distance to a loft: an elliptical cross-section that changes smoothly, with rounded ends. */
function loftDistance(s: Solid, x: number, y: number, z: number): number {
  const { u, w, v, length } = loftFrame(s);
  const px = x - s.at[0];
  const py = y - s.at[1];
  const pz = z - s.at[2];
  const along = px * u[0] + py * u[1] + pz * u[2];
  const t = Math.max(0, Math.min(1, along / length));
  const rw = Math.max(1e-4, smoothAt(s.profile!, t, 0));
  const rd = Math.max(1e-4, smoothAt(s.profile!, t, 1));
  const cx = px * w[0] + py * w[1] + pz * w[2];
  const cy = px * v[0] + py * v[1] + pz * v[2];
  // Inigo Quilez's ellipse bound, as for ellipsoids.
  const ax = cx / rw;
  const ay = cy / rd;
  const k0 = Math.sqrt(ax * ax + ay * ay);
  const k1 = Math.sqrt((ax / rw) ** 2 + (ay / rd) ** 2);
  const m = Math.min(rw, rd);
  const radial = k1 > 1e-9 ? (k0 * (k0 - 1)) / k1 : -m;
  const beyond = along < 0 ? -along : along > length ? along - length : 0;
  if (beyond <= 0) return radial;
  // Past an end: a rounded cap as deep as the narrower radius.
  const out = Math.max(0, radial + m);
  return Math.sqrt(beyond * beyond + out * out) - m;
}

/** Signed distance from a point to one solid (exact for spheres and capsules, close for ellipsoids). */
export function solidDistance(s: Solid, x: number, y: number, z: number): number {
  let d: number;
  if (s.kind === 'loft') {
    d = loftDistance(s, x, y, z);
  } else if (s.kind === 'ellipsoid') {
    let px = x - s.at[0];
    let py = y - s.at[1];
    let pz = z - s.at[2];
    if (s.basis) {
      const b = s.basis;
      const lx = b[0] * px + b[1] * py + b[2] * pz;
      const ly = b[3] * px + b[4] * py + b[5] * pz;
      const lz = b[6] * px + b[7] * py + b[8] * pz;
      px = lx;
      py = ly;
      pz = lz;
    }
    const [rx, ry, rz] = s.r;
    // Inigo Quilez's ellipsoid bound: good near the surface, which is all the mesher needs.
    const ax = px / rx;
    const ay = py / ry;
    const az = pz / rz;
    const bx = ax / rx;
    const by = ay / ry;
    const bz = az / rz;
    const k0 = Math.sqrt(ax * ax + ay * ay + az * az);
    const k1 = Math.sqrt(bx * bx + by * by + bz * bz);
    d = k1 > 1e-9 ? (k0 * (k0 - 1)) / k1 : -Math.min(rx, ry, rz);
  } else {
    const a = s.at;
    const b = s.to!;
    const q = s.squash;
    // A squashed capsule is a round one in stretched space.
    const sx = q ? 1 / q[0] : 1;
    const sy = q ? 1 / q[1] : 1;
    const sz = q ? 1 / q[2] : 1;
    const px = (x - a[0]) * sx;
    const py = (y - a[1]) * sy;
    const pz = (z - a[2]) * sz;
    const bx = (b[0] - a[0]) * sx;
    const by = (b[1] - a[1]) * sy;
    const bz = (b[2] - a[2]) * sz;
    const len2 = bx * bx + by * by + bz * bz;
    const t = len2 > 0 ? Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / len2)) : 0;
    const qx = px - bx * t;
    const qy = py - by * t;
    const qz = pz - bz * t;
    const dist = Math.sqrt(qx * qx + qy * qy + qz * qz);
    d = dist - (s.r[0] + (s.r[1] - s.r[0]) * t);
    if (q) d *= Math.min(q[0], q[1], q[2]);
  }
  if (s.clip) for (const c of s.clip) d = Math.max(d, -((x - c.p[0]) * c.n[0] + (y - c.p[1]) * c.n[1] + (z - c.p[2]) * c.n[2]));
  return d;
}

/** The whole field: every solid blended in order. */
export function fieldAt(solids: Solid[], x: number, y: number, z: number): number {
  let d = 1e9;
  for (const s of solids) {
    if (s.paint) continue;
    const ds = solidDistance(s, x, y, z);
    d = s.subtract ? smax(d, -ds, s.blend) : smin(d, ds, s.blend);
  }
  return d;
}

/** The box the shape-making solids of a body fill, and its volume in cubic metres. */
export function extent(solids: Solid[]): { lo: V3; hi: V3; volume: number } {
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const s of solids) {
    if (s.subtract || s.paint) continue;
    const [a, b] = bounds(s, 0);
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i], a[i]);
      hi[i] = Math.max(hi[i], b[i]);
    }
  }
  const volume = lo[0] === Infinity ? 0 : (hi[0] - lo[0]) * (hi[1] - lo[1]) * (hi[2] - lo[2]);
  return { lo, hi, volume };
}

/** Axis-aligned box a solid fills, grown by `margin`. */
function bounds(s: Solid, margin: number): [V3, V3] {
  const reach = Math.max(...s.r) * (s.squash ? Math.max(...s.squash) : 1) + margin + s.blend;
  const ends = s.kind === 'ellipsoid' ? [s.at] : [s.at, s.to!];
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const e of ends) {
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i], e[i] - reach);
      hi[i] = Math.max(hi[i], e[i] + reach);
    }
  }
  return [lo, hi];
}

export interface SurfaceMesh {
  positions: Float32Array;
  normals: Float32Array;
  index: Uint32Array;
  /** The colour of the solid nearest each vertex. */
  colour: Uint16Array;
  /** The nearest differently coloured solid, and how much of it to mix in (0 to 0.5), so seams blend. */
  colour2: Uint16Array;
  mix: Float32Array;
  /** Four bones and weights per vertex. */
  skinIndex: Uint16Array;
  skinWeight: Float32Array;
}

/**
 * Meshes the field with surface nets (one vertex per cell the surface crosses, quads across each
 * crossing edge), with normals from the field's gradient so the surface shades smoothly.
 */
export function meshSolids(solids: Solid[], cell: number, boneCount: number): SurfaceMesh {
  const adders = solids.filter((s) => !s.subtract && !s.paint);
  const paints = solids.filter((s) => s.paint);
  const shapers = solids.filter((s) => !s.paint);
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const s of adders) {
    const [a, b] = bounds(s, 2 * cell);
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i], a[i]);
      hi[i] = Math.max(hi[i], b[i]);
    }
  }
  const nx = Math.ceil((hi[0] - lo[0]) / cell) + 1;
  const ny = Math.ceil((hi[1] - lo[1]) / cell) + 1;
  const nz = Math.ceil((hi[2] - lo[2]) / cell) + 1;
  const field = new Float32Array(nx * ny * nz).fill(1);
  const at = (i: number, j: number, k: number) => i + nx * (j + ny * k);

  // Blend each solid into the grid only inside its own box: far cheaper than evaluating everything everywhere.
  const near = new Float32Array(nx * ny * nz).fill(1e9);
  for (const s of shapers) {
    const [a, b] = bounds(s, 2 * cell);
    const i0 = Math.max(0, Math.floor((a[0] - lo[0]) / cell));
    const i1 = Math.min(nx - 1, Math.ceil((b[0] - lo[0]) / cell));
    const j0 = Math.max(0, Math.floor((a[1] - lo[1]) / cell));
    const j1 = Math.min(ny - 1, Math.ceil((b[1] - lo[1]) / cell));
    const k0 = Math.max(0, Math.floor((a[2] - lo[2]) / cell));
    const k1 = Math.min(nz - 1, Math.ceil((b[2] - lo[2]) / cell));
    for (let k = k0; k <= k1; k++) {
      const z = lo[2] + k * cell;
      for (let j = j0; j <= j1; j++) {
        const y = lo[1] + j * cell;
        for (let i = i0; i <= i1; i++) {
          const x = lo[0] + i * cell;
          const n = at(i, j, k);
          const d = solidDistance(s, x, y, z);
          near[n] = s.subtract ? smax(near[n], -d, s.blend) : smin(near[n], d, s.blend);
        }
      }
    }
  }
  for (let n = 0; n < field.length; n++) field[n] = Math.min(near[n], 1);

  // One vertex per cell the surface passes through, at the average of its edge crossings.
  const cellVertex = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const cellAt = (i: number, j: number, k: number) => i + (nx - 1) * (j + (ny - 1) * k);
  const points: number[] = [];
  const CORNERS: V3[] = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [1, 1, 0],
    [0, 0, 1],
    [1, 0, 1],
    [0, 1, 1],
    [1, 1, 1],
  ];
  const EDGES = [
    [0, 1],
    [2, 3],
    [4, 5],
    [6, 7],
    [0, 2],
    [1, 3],
    [4, 6],
    [5, 7],
    [0, 4],
    [1, 5],
    [2, 6],
    [3, 7],
  ];
  const v = new Float32Array(8);
  const offsets = CORNERS.map(([di, dj, dk]) => di + nx * (dj + ny * dk));
  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const origin = at(i, j, k);
        let inside = 0;
        for (let c = 0; c < 8; c++) {
          v[c] = field[origin + offsets[c]];
          if (v[c] < 0) inside++;
        }
        if (inside === 0 || inside === 8) continue;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let count = 0;
        for (const [a, b] of EDGES) {
          if (v[a] < 0 === v[b] < 0) continue;
          const t = v[a] / (v[a] - v[b]);
          const A = CORNERS[a];
          const B = CORNERS[b];
          sx += A[0] + (B[0] - A[0]) * t;
          sy += A[1] + (B[1] - A[1]) * t;
          sz += A[2] + (B[2] - A[2]) * t;
          count++;
        }
        cellVertex[cellAt(i, j, k)] = points.length / 3;
        points.push(lo[0] + (i + sx / count) * cell, lo[1] + (j + sy / count) * cell, lo[2] + (k + sz / count) * cell);
      }
    }
  }

  // A quad joins the four cells around every grid edge the surface crosses.
  const quads: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) quads.push(a, b, c, a, c, d);
    else quads.push(a, c, b, a, d, c);
  };
  for (let k = 1; k < nz - 1; k++) {
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const here = field[at(i, j, k)] < 0;
        if (i < nx - 1 && here !== field[at(i + 1, j, k)] < 0) {
          quad(cellVertex[cellAt(i, j - 1, k - 1)], cellVertex[cellAt(i, j, k - 1)], cellVertex[cellAt(i, j, k)], cellVertex[cellAt(i, j - 1, k)], here);
        }
        if (j < ny - 1 && here !== field[at(i, j + 1, k)] < 0) {
          quad(cellVertex[cellAt(i - 1, j, k - 1)], cellVertex[cellAt(i - 1, j, k)], cellVertex[cellAt(i, j, k)], cellVertex[cellAt(i, j, k - 1)], here);
        }
        if (k < nz - 1 && here !== field[at(i, j, k + 1)] < 0) {
          quad(cellVertex[cellAt(i - 1, j - 1, k)], cellVertex[cellAt(i, j - 1, k)], cellVertex[cellAt(i, j, k)], cellVertex[cellAt(i - 1, j, k)], here);
        }
      }
    }
  }

  const count = points.length / 3;
  const positions = new Float32Array(points);
  const normals = new Float32Array(count * 3);
  const colour = new Uint16Array(count);
  const colour2 = new Uint16Array(count);
  const mix = new Float32Array(count);
  const seam = cell * 1.25;
  const skinIndex = new Uint16Array(count * 4);
  const skinWeight = new Float32Array(count * 4);
  // The field between grid points, for smooth normals without re-evaluating every solid.
  const sample = (x: number, y: number, z: number) => {
    const fx = Math.max(0, Math.min(nx - 1.001, (x - lo[0]) / cell));
    const fy = Math.max(0, Math.min(ny - 1.001, (y - lo[1]) / cell));
    const fz = Math.max(0, Math.min(nz - 1.001, (z - lo[2]) / cell));
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    const k = Math.floor(fz);
    const u = fx - i;
    const v = fy - j;
    const w = fz - k;
    const f = (di: number, dj: number, dk: number) => field[at(i + di, j + dj, k + dk)];
    const x00 = f(0, 0, 0) * (1 - u) + f(1, 0, 0) * u;
    const x10 = f(0, 1, 0) * (1 - u) + f(1, 1, 0) * u;
    const x01 = f(0, 0, 1) * (1 - u) + f(1, 0, 1) * u;
    const x11 = f(0, 1, 1) * (1 - u) + f(1, 1, 1) * u;
    return (x00 * (1 - v) + x10 * v) * (1 - w) + (x01 * (1 - v) + x11 * v) * w;
  };
  const boxes = adders.map((s) => bounds(s, 0.03));
  const paintBoxes = paints.map((s) => bounds(s, seam));
  // Within this distance of the nearest solid, other solids' bones share the vertex.
  const SPREAD = 0.012;
  const boneWeight = new Float32Array(boneCount);
  const e = cell;
  for (let n = 0; n < count; n++) {
    const x = positions[3 * n];
    const y = positions[3 * n + 1];
    const z = positions[3 * n + 2];
    const gx = sample(x + e, y, z) - sample(x - e, y, z);
    const gy = sample(x, y + e, z) - sample(x, y - e, z);
    const gz = sample(x, y, z + e) - sample(x, y, z - e);
    const len = Math.hypot(gx, gy, gz) || 1;
    normals[3 * n] = gx / len;
    normals[3 * n + 1] = gy / len;
    normals[3 * n + 2] = gz / len;

    boneWeight.fill(0);
    let best = Infinity;
    let bestColour = 0;
    const distances: number[] = [];
    for (let i = 0; i < adders.length; i++) {
      const s = adders[i];
      const [a, b] = boxes[i];
      const inBox = x >= a[0] && x <= b[0] && y >= a[1] && y <= b[1] && z >= a[2] && z <= b[2];
      const d = inBox ? solidDistance(s, x, y, z) : Infinity;
      distances.push(d);
      if (d < best) {
        best = d;
        bestColour = s.colour;
      }
    }
    adders.forEach((s, i) => {
      if (distances[i] === Infinity) return;
      const w = Math.exp(-(distances[i] - best) / SPREAD);
      if (w > 1e-3) boneWeight[s.bone] += w;
    });
    colour[n] = bestColour;
    let other = Infinity;
    for (let i = 0; i < adders.length; i++) {
      if (adders[i].colour !== bestColour && distances[i] < other) {
        other = distances[i];
        colour2[n] = adders[i].colour;
      }
    }
    if (other === Infinity) colour2[n] = bestColour;
    else mix[n] = 0.5 * Math.max(0, 1 - (other - best) / seam);
    // Paint wins over the body's own colour, fading in across its edge; the last paint on top.
    for (let i = 0; i < paints.length; i++) {
      const [a, b] = paintBoxes[i];
      if (x < a[0] || x > b[0] || y < a[1] || y > b[1] || z < a[2] || z > b[2]) continue;
      const amount = Math.max(0, Math.min(1, 0.5 - solidDistance(paints[i], x, y, z) / Math.max(seam, paints[i].blend)));
      if (amount <= 0) continue;
      const under = colour[n];
      if (amount >= 0.5) {
        colour[n] = paints[i].colour;
        colour2[n] = under;
        mix[n] = 1 - amount;
      } else {
        colour2[n] = paints[i].colour;
        mix[n] = amount;
      }
    }
    const top = [...boneWeight.keys()].filter((b) => boneWeight[b] > 0).sort((a, b) => boneWeight[b] - boneWeight[a]).slice(0, 4);
    const total = top.reduce((t, b) => t + boneWeight[b], 0);
    top.forEach((b, i) => {
      skinIndex[4 * n + i] = b;
      skinWeight[4 * n + i] = boneWeight[b] / total;
    });
  }

  return { positions, normals, index: new Uint32Array(quads), colour, colour2, mix, skinIndex, skinWeight };
}

/** Where a ray from `from` along `dir` first meets the field, by sphere tracing; null if it misses. */
export function traceSurface(solids: Solid[], from: V3, dir: V3, far = 1): { point: V3; normal: V3 } | null {
  const len = Math.hypot(...dir);
  const d: V3 = [dir[0] / len, dir[1] / len, dir[2] / len];
  // Start outside and march back in, so a ray from inside a head finds its outer surface.
  const start: V3 = [from[0] + d[0] * far, from[1] + d[1] * far, from[2] + d[2] * far];
  let t = 0;
  for (let i = 0; i < 200 && t < far; i++) {
    const p: V3 = [start[0] - d[0] * t, start[1] - d[1] * t, start[2] - d[2] * t];
    const dist = fieldAt(solids, ...p);
    if (dist < 1e-4) {
      const e = 1e-3;
      const n: V3 = [
        fieldAt(solids, p[0] + e, p[1], p[2]) - fieldAt(solids, p[0] - e, p[1], p[2]),
        fieldAt(solids, p[0], p[1] + e, p[2]) - fieldAt(solids, p[0], p[1] - e, p[2]),
        fieldAt(solids, p[0], p[1], p[2] + e) - fieldAt(solids, p[0], p[1], p[2] - e),
      ];
      const nl = Math.hypot(...n) || 1;
      return { point: p, normal: [n[0] / nl, n[1] / nl, n[2] / nl] };
    }
    t += Math.max(dist * 0.8, 2e-4);
  }
  return null;
}

export { dot };
