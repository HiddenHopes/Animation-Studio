import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Vec3 } from './types';
import type { WorldKit } from './worlds';

/**
 * Detailed scenery for the worlds: trees with leaves, grass, rocks, water, cars and buildings,
 * and things that move by themselves (birds, ducks, butterflies, traffic, fire, flags, clocks).
 * Everything is made in code, so worlds also build in tests, and everything that moves is a
 * function of the scene time, so the preview and the exported video agree frame for frame.
 */

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const TAU = Math.PI * 2;

/** Repeatable pseudo-random numbers in [0, 1). */
export function seeded(seed: number) {
  let s = (Math.floor(Math.abs(seed) * 9973) % 2147483646) + 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function hash(x: number, y: number, z: number) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

/** Smooth value noise in [0, 1]. */
export function noise(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const w = fz * fz * (3 - 2 * fz);
  const c = (dx: number, dy: number, dz: number) => hash(ix + dx, iy + dy, iz + dz);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  return l(l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), v), l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), v), w);
}

const fbm = (x: number, y: number, z: number) => noise(x, y, z) * 0.6 + noise(x * 2.3 + 3.1, y * 2.3 + 1.7, z * 2.3 + 4.2) * 0.3 + noise(x * 5.1, y * 5.1, z * 5.1) * 0.1;

/** Gives a geometry per-vertex colours from its positions and normals. */
function colourise(geometry: THREE.BufferGeometry, colour: (p: THREE.Vector3, n: THREE.Vector3, out: THREE.Color) => void) {
  const pos = geometry.getAttribute('position');
  const nor = geometry.getAttribute('normal');
  const data = new Float32Array(pos.count * 3);
  const p = V();
  const n = V();
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    n.fromBufferAttribute(nor, i);
    colour(p, n, c);
    data.set([c.r, c.g, c.b], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(data, 3));
  return geometry;
}

/** A lumpy ball: the core of a clump of leaves, a bush or a rock. */
function blob(radius: number, seed: number, rough = 0.25, detail = 5, squash: Vec3 = [1, 1, 1]): THREE.BufferGeometry {
  const ico = new THREE.IcosahedronGeometry(1, detail);
  ico.deleteAttribute('normal');
  ico.deleteAttribute('uv');
  const g = mergeVertices(ico);
  ico.dispose();
  const pos = g.getAttribute('position');
  const v = V();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const d = 1 + rough * (fbm(v.x * 1.6 + seed, v.y * 1.6 + seed * 0.3, v.z * 1.6) - 0.5) * 2;
    pos.setXYZ(i, v.x * radius * d * squash[0], v.y * radius * d * squash[1], v.z * radius * d * squash[2]);
  }
  g.computeVertexNormals();
  return g;
}

/** A bent, tapering tube along `points`: a trunk or a branch, with bark-like colour streaks. */
function tube(points: THREE.Vector3[], r0: number, r1: number, bark: THREE.Color, seed: number, radial = 8): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const segments = Math.max(4, points.length * 3);
  const frames = curve.computeFrenetFrames(segments, false);
  const position: number[] = [];
  const normal: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  const c = new THREE.Color();
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const centre = curve.getPointAt(t);
    // A flared root where it meets the ground.
    const r = (r0 + (r1 - r0) * t) * (1 + 0.35 * Math.max(0, 1 - t * 6));
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * TAU;
      const n = frames.normals[i].clone().multiplyScalar(Math.cos(a)).addScaledVector(frames.binormals[i], Math.sin(a));
      const bump = 1 + 0.12 * (noise(j * 0.9 + seed, t * 6, seed) - 0.5);
      const p = centre.clone().addScaledVector(n, r * bump);
      position.push(p.x, p.y, p.z);
      normal.push(n.x, n.y, n.z);
      c.copy(bark).multiplyScalar(0.72 + 0.4 * noise(Math.cos(a) * 2 + seed, t * 14, Math.sin(a) * 2));
      color.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * radial + j;
      const b = i * radial + ((j + 1) % radial);
      const d = (i + 1) * radial + ((j + 1) % radial);
      const e = (i + 1) * radial + j;
      index.push(a, b, e, b, d, e);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  g.setIndex(index);
  return g;
}

// ─── Textures made in code ───────────────────────────────────────────────────────────────────

let leafTex: THREE.DataTexture | null = null;

/** A square of overlapping leaves on transparency, in grey so vertex colours tint it. */
function leafTexture(): THREE.DataTexture {
  if (leafTex) return leafTex;
  const N = 128;
  const data = new Uint8Array(N * N * 4);
  const rng = seeded(3.7);
  for (let k = 0; k < 38; k++) {
    const cx = 10 + rng() * (N - 20);
    const cy = 10 + rng() * (N - 20);
    const a = rng() * TAU;
    const len = 12 + rng() * 9;
    const wid = len * (0.36 + rng() * 0.12);
    const shade = 0.72 + rng() * 0.28;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    for (let y = Math.max(0, Math.floor(cy - len)); y <= Math.min(N - 1, Math.ceil(cy + len)); y++) {
      for (let x = Math.max(0, Math.floor(cx - len)); x <= Math.min(N - 1, Math.ceil(cx + len)); x++) {
        const u = ((x - cx) * ca + (y - cy) * sa) / len;
        const v = (-(x - cx) * sa + (y - cy) * ca) / wid;
        if (u < -1 || u > 1) continue;
        // Pointed at the tip, rounder at the stalk.
        const half = Math.sqrt(1 - u * u) * (1 - 0.25 * u);
        if (Math.abs(v) > half) continue;
        const vein = Math.abs(v) < 0.07 ? 0.8 : 1;
        const edge = 0.82 + 0.18 * (1 - Math.abs(v) / half);
        const l = Math.round(255 * shade * vein * edge);
        const i = (y * N + x) * 4;
        data[i] = l;
        data[i + 1] = l;
        data[i + 2] = l;
        data[i + 3] = 255;
      }
    }
  }
  leafTex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  leafTex.colorSpace = THREE.SRGBColorSpace;
  leafTex.generateMipmaps = true;
  leafTex.minFilter = THREE.LinearMipmapLinearFilter;
  leafTex.magFilter = THREE.LinearFilter;
  leafTex.needsUpdate = true;
  return leafTex;
}

let plankTex: THREE.DataTexture | null = null;

/** Wooden floorboards: staggered planks with grain, in grey to be tinted by the material colour. */
function plankTexture(): THREE.DataTexture {
  if (plankTex) return plankTex;
  const N = 256;
  const data = new Uint8Array(N * N * 4);
  const rows = 8;
  for (let y = 0; y < N; y++) {
    const row = Math.floor((y / N) * rows);
    const inRow = ((y / N) * rows) % 1;
    for (let x = 0; x < N; x++) {
      const shift = (row * 0.37) % 1;
      const along = (x / N + shift) % 1;
      const plank = Math.floor(along * 2);
      const seam = inRow < 0.025 || Math.abs((along * 2) % 1) < 0.005;
      const tone = 0.84 + 0.16 * hash(row, plank, 1);
      const grain = 0.94 + 0.06 * Math.sin((inRow * 14 + noise(x / 30, row * 3 + plank, 0) * 2.5) * TAU) * noise(x / 6, y / 3, row);
      const l = seam ? 150 : Math.round(235 * tone * grain);
      const i = (y * N + x) * 4;
      data[i] = l;
      data[i + 1] = l;
      data[i + 2] = l;
      data[i + 3] = 255;
    }
  }
  plankTex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  plankTex.colorSpace = THREE.SRGBColorSpace;
  plankTex.wrapS = plankTex.wrapT = THREE.RepeatWrapping;
  plankTex.generateMipmaps = true;
  plankTex.minFilter = THREE.LinearMipmapLinearFilter;
  plankTex.anisotropy = 4;
  plankTex.needsUpdate = true;
  return plankTex;
}

let paveTex: THREE.DataTexture | null = null;

/** Square paving slabs with thin joints and slight variation, in grey to be tinted. */
function pavingTexture(): THREE.DataTexture {
  if (paveTex) return paveTex;
  const N = 128;
  const data = new Uint8Array(N * N * 4);
  const slabs = 2;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = (x / N) * slabs;
      const v = (y / N) * slabs;
      const joint = u % 1 < 0.03 || v % 1 < 0.03;
      const tone = 0.88 + 0.12 * hash(Math.floor(u), Math.floor(v), 2);
      const grit = 0.94 + 0.06 * noise(x / 3, y / 3, 1);
      const l = joint ? 150 : Math.round(240 * tone * grit);
      const i = (y * N + x) * 4;
      data[i] = l;
      data[i + 1] = l;
      data[i + 2] = l;
      data[i + 3] = 255;
    }
  }
  paveTex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  paveTex.colorSpace = THREE.SRGBColorSpace;
  paveTex.wrapS = paveTex.wrapT = THREE.RepeatWrapping;
  paveTex.generateMipmaps = true;
  paveTex.minFilter = THREE.LinearMipmapLinearFilter;
  paveTex.anisotropy = 4;
  paveTex.needsUpdate = true;
  return paveTex;
}

export function pavingMaterial(kit: WorldKit, color: string, repeat: [number, number]) {
  const map = kit.cached(`pave-map|${repeat}`, () => {
    const texture = pavingTexture().clone();
    texture.repeat.set(...repeat);
    texture.needsUpdate = true;
    return texture;
  });
  return kit.cached(`pave|${color}|${repeat}`, () => new THREE.MeshStandardMaterial({ color, map, roughness: 0.85 }));
}

// ─── Materials ───────────────────────────────────────────────────────────────────────────────

/** Lets both sides of a leaf card take the light from its outward normal, like a soft volume. */
function noBackFlip(shader: { fragmentShader: string }) {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <normal_fragment_begin>',
    THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', '').replace('normal = normal * faceDirection;', ''),
  );
}

function vertexMaterial(kit: WorldKit, roughness = 0.9, options: { flat?: boolean; double?: boolean } = {}) {
  return kit.cached(`vc|${roughness}|${options.flat}|${options.double}`, () => {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness, flatShading: !!options.flat, side: options.double ? THREE.DoubleSide : THREE.FrontSide });
    if (options.double) {
      m.onBeforeCompile = noBackFlip;
      m.customProgramCacheKey = () => 'double-lit';
    }
    return m;
  });
}

/** Leaf cards: alpha-cut leaves that flutter a little, more in the wind. */
function leafMaterial(kit: WorldKit) {
  return kit.cached('leaves', () => {
    const m = new THREE.MeshStandardMaterial({ map: leafTexture(), alphaTest: 0.5, side: THREE.DoubleSide, vertexColors: true, roughness: 0.82 });
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = kit.uniforms.uTime;
      shader.uniforms.uWind = kit.uniforms.uWind;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWind;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float flutter = sin(uTime * 3.1 + position.x * 4.0 + position.y * 3.3 + position.z * 5.7);
          transformed += vec3(flutter, flutter * 0.6, -flutter) * (0.006 + 0.03 * uWind);`,
        );
      noBackFlip(shader);
    };
    m.customProgramCacheKey = () => 'leaves';
    return m;
  });
}

function leafDepth(kit: WorldKit) {
  return kit.cached('leaf-depth', () => new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: leafTexture(), alphaTest: 0.5 }));
}

/** Water with moving ripples; it mirrors the sky through the environment light. */
export function waterMaterial(kit: WorldKit, color: string, waves = 1) {
  return kit.cached(`water|${color}|${waves}`, () => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.05, metalness: 0.1 });
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = kit.uniforms.uTime;
      shader.uniforms.uWind = kit.uniforms.uWind;
      shader.uniforms.uWaves = { value: waves };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWaterPos;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvWaterPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWaterPos;\nuniform float uTime;\nuniform float uWind;\nuniform float uWaves;')
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          {
            vec2 p = vWaterPos.xz;
            float t = uTime;
            vec2 g = vec2(0.0);
            vec2 d1 = vec2(0.8, 0.6); g += d1 * cos(dot(p, d1) * 1.7 + t * 1.4) * 0.5;
            vec2 d2 = vec2(-0.5, 0.9); g += d2 * cos(dot(p, d2) * 2.9 + t * 1.9) * 0.3;
            vec2 d3 = vec2(0.95, -0.3); g += d3 * cos(dot(p, d3) * 5.3 + t * 2.7) * 0.18;
            vec2 d4 = vec2(-0.2, -1.0); g += d4 * cos(dot(p, d4) * 9.1 + t * 3.6) * 0.1;
            g *= (0.07 + 0.12 * uWind) * uWaves;
            normal = normalize((viewMatrix * vec4(-g.x, 1.0, -g.y, 0.0)).xyz);
          }`,
        );
    };
    m.customProgramCacheKey = () => 'water';
    return m;
  });
}

/** Car paint: a glossy clear coat over the colour. */
function paintMaterial(kit: WorldKit, color: string) {
  return kit.cached(`paint|${color}`, () => new THREE.MeshPhysicalMaterial({ color, metalness: 0.3, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.08 }));
}

function glassMaterial(kit: WorldKit, color = '#22313f') {
  return kit.cached(`glass|${color}`, () => new THREE.MeshPhysicalMaterial({ color, metalness: 0.4, roughness: 0.04, clearcoat: 1 }));
}

function metalMaterial(kit: WorldKit, color: string, roughness = 0.35) {
  return kit.cached(`metal|${color}|${roughness}`, () => new THREE.MeshStandardMaterial({ color, metalness: 0.85, roughness }));
}

export function woodFloorMaterial(kit: WorldKit, color: string, repeat: [number, number]) {
  const map = kit.cached(`floor-map|${repeat}`, () => {
    const texture = plankTexture().clone();
    texture.repeat.set(...repeat);
    texture.needsUpdate = true;
    return texture;
  });
  return kit.cached(`floor|${color}|${repeat}`, () => new THREE.MeshStandardMaterial({ color, map, roughness: 0.55 }));
}

/** Merges geometries (all must have the same attributes) and frees the parts. */
function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  return merged;
}

// ─── Plants ──────────────────────────────────────────────────────────────────────────────────

interface Clump {
  centre: THREE.Vector3;
  radius: number;
}

/**
 * Foliage for a set of clumps: a dark lumpy core so the crown is never see-through, wrapped in
 * leaf cards whose normals point out of their clump, so the crown is lit like one soft volume.
 */
function foliage(kit: WorldKit, clumps: Clump[], leaves: THREE.Color, seed: number, cardSize = 0.34) {
  const rng = seeded(seed);
  const cores: THREE.BufferGeometry[] = [];
  const position: number[] = [];
  const normal: number[] = [];
  const color: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  let lo = Infinity;
  let hi = -Infinity;
  for (const k of clumps) {
    lo = Math.min(lo, k.centre.y - k.radius);
    hi = Math.max(hi, k.centre.y + k.radius);
  }
  const c = new THREE.Color();
  clumps.forEach((k, ci) => {
    const core = blob(k.radius * 0.78, seed + ci * 3.1, 0.3, 4);
    core.translate(k.centre.x, k.centre.y, k.centre.z);
    colourise(core, (p, n, out) => {
      const up = (p.y - lo) / Math.max(0.01, hi - lo);
      out.copy(leaves).multiplyScalar(0.42 + 0.3 * up + 0.08 * n.y);
    });
    cores.push(core);

    const tint = leaves.clone().offsetHSL((rng() - 0.5) * 0.04, (rng() - 0.5) * 0.1, (rng() - 0.5) * 0.06);
    const count = Math.round(60 * (k.radius / 0.8) ** 2);
    for (let i = 0; i < count; i++) {
      const dir = V(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1);
      if (dir.lengthSq() > 1 || dir.lengthSq() < 0.01) {
        i--;
        continue;
      }
      dir.normalize();
      const centre = k.centre.clone().addScaledVector(dir, k.radius * (0.55 + 0.5 * Math.sqrt(rng())));
      // A card facing roughly outwards, turned at random about its own axis.
      const facing = dir.clone().add(V(rng() - 0.5, rng() - 0.5, rng() - 0.5).multiplyScalar(1.4)).normalize();
      const side = V(0, 1, 0).cross(facing);
      if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
      side.normalize();
      const upv = facing.clone().cross(side).normalize();
      const spin = rng() * TAU;
      const a = side.clone().multiplyScalar(Math.cos(spin)).addScaledVector(upv, Math.sin(spin));
      const b = facing.clone().cross(a).normalize();
      const size = cardSize * (0.75 + rng() * 0.5);
      const base = position.length / 3;
      const up = (centre.y - lo) / Math.max(0.01, hi - lo);
      c.copy(tint).multiplyScalar((0.62 + 0.55 * up) * (0.85 + rng() * 0.3));
      for (const [su, sv] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        const p = centre.clone().addScaledVector(a, su * size).addScaledVector(b, sv * size);
        const n = p.clone().sub(k.centre).normalize().lerp(V(0, 1, 0), 0.2).normalize();
        position.push(p.x, p.y, p.z);
        normal.push(n.x, n.y, n.z);
        color.push(c.r, c.g, c.b);
        uv.push((su + 1) / 2, (sv + 1) / 2);
      }
      index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  });
  kit.add(merge(cores), vertexMaterial(kit, 0.9), [0, 0, 0]);
  const cards = new THREE.BufferGeometry();
  cards.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  cards.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  cards.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  cards.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  cards.setIndex(index);
  const mesh = kit.add(cards, leafMaterial(kit), [0, 0, 0]);
  mesh.customDepthMaterial = leafDepth(kit);
}

/** A broadleaf tree: a bark trunk that forks into branches, each ending in a clump of leaves. */
export function leafyTree(kit: WorldKit, x: number, z: number, size = 1, leaves = '#4f9a3a') {
  const seed = Math.abs(x * 13.1 + z * 7.7) + 1;
  const rng = seeded(seed);
  kit.within(
    x,
    z,
    () => {
      const bark = new THREE.Color('#6e4c30');
      const h = 1.75 * size;
      const top = V((rng() - 0.5) * 0.25 * size, h, (rng() - 0.5) * 0.25 * size);
      const wood = [tube([V(0, -0.1, 0), V(0.04 * size, h * 0.45, 0), top], 0.19 * size, 0.1 * size, bark, seed)];
      const clumps: Clump[] = [{ centre: top.clone().add(V(0, 0.85 * size, 0)), radius: 0.95 * size }];
      const forks = 5;
      for (let i = 0; i < forks; i++) {
        const a = (i / forks) * TAU + rng() * 0.7;
        const reach = (0.6 + rng() * 0.3) * size;
        const lift = (0.25 + rng() * 0.55) * size;
        const from = V(top.x * 0.8, h * (0.72 + rng() * 0.25), top.z * 0.8);
        const end = V(top.x + Math.cos(a) * reach, h + lift, top.z + Math.sin(a) * reach);
        const mid = from.clone().lerp(end, 0.5).add(V(0, 0.12 * size, 0));
        wood.push(tube([from, mid, end], 0.075 * size, 0.03 * size, bark, seed + i, 6));
        clumps.push({ centre: end.clone().add(V(0, 0.18 * size, 0)), radius: (0.58 + rng() * 0.22) * size });
      }
      kit.add(merge(wood), vertexMaterial(kit, 0.95), [0, 0, 0]);
      foliage(kit, clumps, new THREE.Color(leaves), seed, 0.3 * size);
    },
    0.05,
  );
}

/** A conifer: a straight trunk and drooping, ragged tiers of needles. */
export function pine(kit: WorldKit, x: number, z: number, size = 1) {
  const seed = Math.abs(x * 5.3 + z * 11.9) + 2;
  kit.within(
    x,
    z,
    () => {
      kit.add(tube([V(0, -0.1, 0), V(0, 1.6 * size, 0), V(0, 3.2 * size, 0)], 0.15 * size, 0.04 * size, new THREE.Color('#5c3f26'), seed, 7), vertexMaterial(kit, 0.95), [0, 0, 0]);
      const tiers: THREE.BufferGeometry[] = [];
      const needles = new THREE.Color('#2f6b3a');
      const levels = 5;
      for (let k = 0; k < levels; k++) {
        const t = k / (levels - 1);
        const radius = (1.25 - 0.85 * t) * size;
        const height = (1.15 - 0.3 * t) * size;
        const base = (0.75 + t * 2.3) * size;
        const cone = new THREE.ConeGeometry(radius, height, 26, 3, true);
        cone.deleteAttribute('uv');
        cone.deleteAttribute('normal');
        const g = mergeVertices(cone);
        cone.dispose();
        const pos = g.getAttribute('position');
        const p = V();
        for (let i = 0; i < pos.count; i++) {
          p.fromBufferAttribute(pos, i);
          const r = Math.hypot(p.x, p.z);
          const a = Math.atan2(p.z, p.x);
          const rim = r / radius;
          // Ragged branch tips that droop at the edge.
          const tips = Math.abs(Math.sin(a * (5.5 + (k % 3)) + k * 1.7 + seed)) ** 3;
          const ragged = 1 + 0.3 * rim * (noise(Math.cos(a) * 3 + seed + k, Math.sin(a) * 3, k) - 0.5) * 2 + 0.22 * rim * tips - 0.08 * rim;
          const droop = -0.18 * size * rim * rim - 0.12 * size * rim * (1 - tips);
          pos.setXYZ(i, p.x * ragged, p.y + height / 2 + base + droop, p.z * ragged);
        }
        g.computeVertexNormals();
        colourise(g, (q, _n, out) => {
          const rim = Math.hypot(q.x, q.z) / radius;
          out.copy(needles).multiplyScalar((0.55 + 0.5 * rim + 0.15 * t) * (0.85 + 0.3 * noise(q.x * 5, q.y * 5, q.z * 5)));
        });
        tiers.push(g);
      }
      kit.add(merge(tiers), vertexMaterial(kit, 0.88, { double: true }), [0, 0, 0]);
    },
    0.04,
  );
}

/** A leafy bush. */
export function bush(kit: WorldKit, x: number, z: number, size = 1, leaves = '#4c8f37') {
  const seed = Math.abs(x * 3.7 + z * 9.1) + 4;
  const rng = seeded(seed);
  kit.within(x, z, () => {
    const clumps: Clump[] = [];
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + rng();
      clumps.push({ centre: V(Math.cos(a) * 0.35 * size, (0.35 + rng() * 0.2) * size, Math.sin(a) * 0.25 * size), radius: (0.38 + rng() * 0.14) * size });
    }
    foliage(kit, clumps, new THREE.Color(leaves), seed, 0.2 * size);
  });
}

/** A weathered rock, mossy on top. */
export function rock(kit: WorldKit, x: number, z: number, size = 1, moss = true) {
  const seed = Math.abs(x * 2.9 + z * 4.3) + 5;
  const g = blob(size, seed, 0.4, 2, [1.15, 0.7, 0.95]);
  const stone = new THREE.Color('#8b8a86');
  const green = new THREE.Color('#5d7d3a');
  colourise(g, (p, n, out) => {
    out.copy(stone).multiplyScalar(0.7 + 0.45 * noise(p.x * 3 + seed, p.y * 3, p.z * 3));
    if (moss && n.y > 0.55) out.lerp(green, Math.min(1, (n.y - 0.55) * 2.2) * 0.75);
  });
  return kit.add(g, vertexMaterial(kit, 0.95, { flat: true }), [x, size * 0.35, z], [0, seed % TAU, 0]);
}

/** Tufts of grass that sway in the wind, coloured like the ground (so they follow light and snow). */
export function grass(kit: WorldKit, options: { area: [number, number, number, number]; count: number; avoid?: (x: number, z: number) => boolean; height?: number; seed?: number }) {
  const { area, count, avoid, height = 0.2, seed = 9 } = options;
  const rng = seeded(seed);
  // One tuft of seven curved blades, one unit tall.
  const position: number[] = [];
  const normal: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  const blades = 7;
  for (let b = 0; b < blades; b++) {
    const a = (b / blades) * TAU + rng();
    const lean = rng() * TAU;
    const tall = 0.6 + rng() * 0.4;
    const ox = Math.cos(a) * 0.04;
    const oz = Math.sin(a) * 0.04;
    const sx = Math.cos(a + Math.PI / 2) * 0.022;
    const sz = Math.sin(a + Math.PI / 2) * 0.022;
    const base = position.length / 3;
    const rows = 4;
    for (let r = 0; r < rows; r++) {
      const t = r / (rows - 1);
      const bend = t * t * 0.35 * tall;
      const cx = ox + Math.cos(lean) * bend;
      const cz = oz + Math.sin(lean) * bend;
      const w = 1 - t * 0.92;
      for (const s of [-1, 1]) {
        position.push(cx + sx * w * s, t * tall, cz + sz * w * s);
        const n = V(Math.cos(lean), 2.2, Math.sin(lean)).normalize();
        normal.push(n.x, n.y, n.z);
        const shade = 0.62 + 0.62 * t;
        color.push(shade, shade, shade * 0.92);
      }
    }
    for (let r = 0; r < rows - 1; r++) {
      const i = base + r * 2;
      index.push(i, i + 1, i + 3, i, i + 3, i + 2);
    }
  }
  const tuft = kit.keep(new THREE.BufferGeometry());
  tuft.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  tuft.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  tuft.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  tuft.setIndex(index);

  const material = kit.cached('grass', () => {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.95 });
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = kit.uniforms.uTime;
      shader.uniforms.uWind = kit.uniforms.uWind;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWind;').replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec2 ip = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
        #else
          vec2 ip = vec2(0.0);
        #endif
        float h = position.y;
        float sway = sin(uTime * 1.9 + ip.x * 0.35 + ip.y * 0.27) * 0.6 + sin(uTime * 3.3 + ip.x * 0.9 - ip.y * 0.4) * 0.25;
        float amp = (0.05 + 0.4 * uWind) * h * h;
        transformed.x += sway * amp;
        transformed.z += sway * amp * 0.4;`,
      );
      noBackFlip(shader);
    };
    m.customProgramCacheKey = () => 'grass';
    kit.groundTinted.push(m);
    return m;
  });

  const mesh = new THREE.InstancedMesh(tuft, material, count);
  // A drawn 2D ground is plain colour: blades would be scribbles of ink.
  mesh.userData.flatHidden = true;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const tint = new THREE.Color();
  let n = 0;
  for (let tries = 0; n < count && tries < count * 4; tries++) {
    const x = area[0] + rng() * (area[1] - area[0]);
    const z = area[2] + rng() * (area[3] - area[2]);
    if (avoid?.(x, z)) continue;
    // Shorter where people act in the middle, so feet stay in view.
    const middle = Math.min(1, Math.hypot(x, z * 1.3) / 6);
    const s = (0.6 + rng() * 0.8) * (0.45 + 0.55 * middle);
    q.setFromAxisAngle(V(0, 1, 0), rng() * TAU);
    m.compose(V(x, 0, z), q, V(s * 1.1, s * height * (0.7 + rng() * 0.6), s * 1.1));
    mesh.setMatrixAt(n, m);
    tint.setScalar(0.85 + rng() * 0.3);
    tint.g *= 1 + (rng() - 0.5) * 0.1;
    mesh.setColorAt(n, tint);
    n++;
  }
  mesh.count = n;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  kit.place(mesh);
}

/** Small flowers on stems, scattered over an area. */
export function flowers(kit: WorldKit, options: { area: [number, number, number, number]; count: number; avoid?: (x: number, z: number) => boolean; colours?: string[]; seed?: number }) {
  const { area, count, avoid, colours = ['#f25c78', '#f6d54a', '#ffffff', '#b07cf0', '#ff9b3d'], seed = 21 } = options;
  const rng = seeded(seed);
  const stem = kit.keep(new THREE.CylinderGeometry(0.006, 0.008, 1, 4).translate(0, 0.5, 0));
  const head = kit.keep(new THREE.IcosahedronGeometry(1, 0));
  const stems = new THREE.InstancedMesh(stem, kit.material('#4e8a34'), count);
  const heads = new THREE.InstancedMesh(head, kit.cached('petals', () => new THREE.MeshStandardMaterial({ roughness: 0.6 })), count);
  stems.userData.flatHidden = true;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const c = new THREE.Color();
  let n = 0;
  for (let tries = 0; n < count && tries < count * 4; tries++) {
    const x = area[0] + rng() * (area[1] - area[0]);
    const z = area[2] + rng() * (area[3] - area[2]);
    if (avoid?.(x, z)) continue;
    const h = 0.12 + rng() * 0.14;
    m.compose(V(x, 0, z), q.identity(), V(1, h, 1));
    stems.setMatrixAt(n, m);
    q.setFromEuler(new THREE.Euler(rng(), rng() * TAU, 0));
    const r = 0.025 + rng() * 0.02;
    m.compose(V(x, h, z), q, V(r, r * 0.6, r));
    heads.setMatrixAt(n, m);
    heads.setColorAt(n, c.set(colours[Math.floor(rng() * colours.length)]));
    n++;
  }
  for (const mesh of [stems, heads]) {
    mesh.count = n;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    kit.place(mesh);
  }
}

// ─── Street furniture, cars and buildings ───────────────────────────────────────────────────

/** A park bench: wooden slats on cast-iron sides with arm rests. */
export function bench(kit: WorldKit, x: number, z: number, rotationY = 0) {
  const group = kit.within(x, z, () => {
    const wood = kit.material('#9b6a3c', 0.7);
    const iron = metalMaterial(kit, '#2f3034', 0.5);
    for (let i = 0; i < 4; i++) kit.box([1.62, 0.035, 0.095], [0, 0.43, 0.17 - i * 0.115], wood);
    for (let i = 0; i < 3; i++) kit.add(new THREE.BoxGeometry(1.62, 0.09, 0.03), wood, [0, 0.58 + i * 0.12, -0.24 - i * 0.012], [-0.12, 0, 0]);
    for (const sx of [-0.74, 0.74]) {
      kit.box([0.05, 0.45, 0.05], [sx, 0, 0.17], iron);
      kit.box([0.05, 0.45, 0.05], [sx, 0, -0.2], iron);
      kit.add(new THREE.BoxGeometry(0.05, 0.5, 0.05), iron, [sx, 0.68, -0.25], [-0.12, 0, 0]);
      kit.box([0.06, 0.04, 0.5], [sx, 0.62, -0.03], iron);
      kit.box([0.05, 0.04, 0.42], [sx, 0.38, -0.02], iron);
    }
  });
  group.rotation.y = rotationY;
}

/** A street lamp: a base, a tall pole and a lantern that lights up at dusk. */
export function lampPost(kit: WorldKit, x: number, z: number) {
  const iron = metalMaterial(kit, '#2c2e33', 0.45);
  kit.cylinder(0.12, 0.4, [x, 0, z], iron, 0.08);
  kit.cylinder(0.055, 2.75, [x, 0.35, z], iron, 0.04);
  kit.cylinder(0.07, 0.06, [x, 1.2, z], iron);
  kit.cylinder(0.13, 0.05, [x, 2.95, z], iron, 0.1);
  kit.sphere(0.15, [x, 3.12, z], kit.material('#fff3c4', 0.5, true));
  kit.cone(0.2, 0.16, [x, 3.24, z], iron, 16);
  kit.glow([x, 2.9, z], '#ffe2a8');
}

/** A car's side outline (front towards +X), extruded into a body with softly rounded edges. */
function carBody(): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(-1.82, 0.32);
  s.lineTo(1.72, 0.32);
  s.quadraticCurveTo(1.9, 0.32, 1.9, 0.52);
  s.lineTo(1.88, 0.72);
  s.quadraticCurveTo(1.82, 0.86, 1.5, 0.9);
  s.lineTo(0.75, 0.97);
  s.lineTo(0.2, 1.4);
  s.quadraticCurveTo(0.05, 1.48, -0.25, 1.48);
  s.lineTo(-1.02, 1.46);
  s.lineTo(-1.58, 0.98);
  s.lineTo(-1.84, 0.92);
  s.quadraticCurveTo(-1.92, 0.88, -1.92, 0.6);
  s.lineTo(-1.82, 0.32);
  return s;
}

function carGlass(): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(0.77, 0.99);
  s.lineTo(0.27, 1.39);
  s.lineTo(-1.04, 1.39);
  s.lineTo(-1.57, 1.01);
  s.lineTo(0.77, 0.99);
  return s;
}

/** A car with glossy paint, windows, lights and wheels; returns its wheels so they can turn. */
export function car(kit: WorldKit, x: number, z: number, color: string, rotationY = 0): { group: THREE.Group; wheels: THREE.Object3D[] } {
  const wheels: THREE.Object3D[] = [];
  const group = kit.within(x, z, () => {
    const body = kit.keep(new THREE.ExtrudeGeometry(carBody(), { depth: 1.5, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.06, bevelSegments: 3, curveSegments: 8 }));
    body.translate(0, 0, -0.75);
    kit.add(body, paintMaterial(kit, color), [0, 0, 0]);
    const glass = kit.keep(new THREE.ExtrudeGeometry(carGlass(), { depth: 1.52, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.06, bevelSegments: 2 }));
    glass.translate(0, 0, -0.76);
    kit.add(glass, glassMaterial(kit), [0, 0, 0]);
    kit.box([0.08, 0.4, 1.66], [-0.42, 1.0, 0], paintMaterial(kit, color));
    const trim = kit.material('#1e1f22', 0.6);
    kit.box([0.16, 0.18, 1.5], [1.93, 0.3, 0], trim);
    kit.box([0.16, 0.18, 1.5], [-1.95, 0.3, 0], trim);
    kit.box([0.05, 0.16, 0.7], [1.97, 0.5, 0], trim);
    for (const side of [-1, 1]) {
      kit.box([0.05, 0.12, 0.3], [1.96, 0.66, side * 0.55], kit.material('#fff8e0', 0.3, true));
      kit.box([0.05, 0.12, 0.26], [-1.97, 0.7, side * 0.58], kit.material('#e8322c', 0.3, true));
      kit.box([0.14, 0.05, 0.04], [0.55, 0.98, side * 0.84], trim);
    }
    const tyre = kit.keep(new THREE.CylinderGeometry(0.33, 0.33, 0.24, 24));
    const hub = kit.keep(new THREE.CylinderGeometry(0.19, 0.19, 0.25, 16));
    for (const dx of [-1.22, 1.2]) {
      for (const dz of [-0.7, 0.7]) {
        const wheel = new THREE.Group();
        wheel.position.set(dx, 0.33, dz);
        kit.into(wheel, () => {
          kit.add(tyre, kit.material('#1b1b1e', 0.9), [0, 0, 0], [Math.PI / 2, 0, 0]);
          kit.add(hub, metalMaterial(kit, '#c9ccd1', 0.25), [0, 0, 0], [Math.PI / 2, 0, 0]);
          kit.box([0.3, 0.04, 0.26], [0, -0.02, 0], metalMaterial(kit, '#8d9096', 0.3));
        });
        wheels.push(wheel);
      }
    }
  });
  group.rotation.y = rotationY;
  return { group, wheels };
}

/** Cars driving along a lane, wrapping round off screen. `x` is the far end of the stretch either way. */
export function traffic(kit: WorldKit, lane: { z: number; direction: 1 | -1; speed: number; colours: string[]; span: number; gap?: number }) {
  const { z, direction, speed, colours, span } = lane;
  const cars = colours.map((c) => car(kit, 0, z, c, direction > 0 ? 0 : Math.PI));
  const length = span * 2;
  kit.animate((time) => {
    cars.forEach(({ group, wheels }, i) => {
      const travelled = time * speed + (i * length) / cars.length + (lane.gap ?? 0) * i;
      const x = (((travelled % length) + length) % length) - span;
      group.position.x = direction * x;
      for (const w of wheels) w.rotation.z = -travelled / 0.33;
    });
  });
}

/** A town building: walls with a plinth and cornice, framed windows with sills, some lit. */
export function building(kit: WorldKit, x: number, z: number, width: number, height: number, color: string, rng: () => number) {
  kit.box([width, height, 4], [x, 0, z - 2], color);
  const trim = new THREE.Color(color).lerp(new THREE.Color('#f3efe6'), 0.55).getStyle();
  kit.box([width + 0.04, 0.55, 4.04], [x, 0, z - 2], new THREE.Color(color).multiplyScalar(0.72).getStyle());
  kit.box([width + 0.2, 0.28, 4.2], [x, height - 0.05, z - 2], trim);
  const frames: THREE.BufferGeometry[] = [];
  const panes: THREE.BufferGeometry[] = [];
  const lit: THREE.BufferGeometry[] = [];
  const box = (w: number, h: number, d: number, px: number, py: number, pz: number) => new THREE.BoxGeometry(w, h, d).translate(px, py, pz);
  for (let floor = 1; floor * 1.4 + 0.6 < height - 0.4; floor++) {
    for (let col = 0; col < Math.floor(width / 1.1); col++) {
      const wx = x - width / 2 + 0.75 + col * 1.1;
      if (wx > x + width / 2 - 0.5) continue;
      const wy = floor * 1.4 + 0.4;
      frames.push(box(0.74, 0.94, 0.06, wx, wy, z + 0.02));
      frames.push(box(0.86, 0.06, 0.16, wx, wy - 0.5, z + 0.06));
      frames.push(box(0.04, 0.8, 0.075, wx, wy, z + 0.03));
      (rng() > 0.82 ? lit : panes).push(box(0.6, 0.8, 0.06, wx, wy, z + 0.035));
    }
  }
  if (frames.length) kit.add(merge(frames), trim, [0, 0, 0]).castShadow = false;
  if (panes.length) kit.add(merge(panes), glassMaterial(kit, '#3d566b'), [0, 0, 0]).castShadow = false;
  if (lit.length) kit.add(merge(lit), kit.material('#f6e7a6', 0.5, true), [0, 0, 0]).castShadow = false;
}

// ─── Animals and moving things ──────────────────────────────────────────────────────────────

interface Flier {
  group: THREE.Group;
  left: THREE.Object3D;
  right: THREE.Object3D;
}

function wingGeometry(kit: WorldKit, span: number, chord: number, side: 1 | -1) {
  const key = `wing|${span}|${chord}|${side}`;
  return kit.cached(key, () => {
    const g = new THREE.BufferGeometry();
    const s = side;
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, chord * 0.5, s * span * 0.55, 0, chord * 0.35, s * span, 0, -chord * 0.25, 0, 0, -chord * 0.5], 3));
    g.setIndex(s > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]);
    g.computeVertexNormals();
    return g;
  });
}

/** A bird with a body, head, beak, tail and two flapping wings; it faces +Z. */
function bird(kit: WorldKit, colour: string, wing: string, size: number): Flier {
  const group = new THREE.Group();
  const left = new THREE.Group();
  const right = new THREE.Group();
  const wingMat = kit.cached(`bird-wing|${wing}`, () => new THREE.MeshStandardMaterial({ color: wing, roughness: 0.8, side: THREE.DoubleSide }));
  kit.into(group, () => {
    kit.sphere(1, [0, 0, 0], colour, [0.06 * size, 0.055 * size, 0.16 * size]);
    kit.sphere(0.045 * size, [0, 0.03 * size, 0.14 * size], colour);
    kit.add(new THREE.ConeGeometry(0.014 * size, 0.05 * size, 6), '#e8a33a', [0, 0.025 * size, 0.2 * size], [Math.PI / 2, 0, 0]);
    kit.add(new THREE.BoxGeometry(0.08 * size, 0.01 * size, 0.1 * size), wing, [0, 0, -0.17 * size]);
    for (const [pivot, side] of [
      [left, 1],
      [right, -1],
    ] as const) {
      pivot.position.set(side * 0.04 * size, 0.02 * size, 0.01 * size);
      kit.into(pivot, () => kit.add(wingGeometry(kit, 0.32 * size, 0.16 * size, side), wingMat, [0, 0, 0]));
    }
  });
  return { group, left, right };
}

/** A flock circling high over the scene, flapping and gliding in turns. */
export function flock(kit: WorldKit, options: { centre: Vec3; radius: [number, number]; count: number; speed: number; colour?: string; wing?: string; size?: number; seed?: number }) {
  const { centre, radius, count, speed, colour = '#3a3a40', wing = '#2c2c31', size = 1.4, seed = 31 } = options;
  const rng = seeded(seed);
  const birds = Array.from({ length: count }, () => ({
    ...bird(kit, colour, wing, size),
    offset: V((rng() - 0.5) * 3, (rng() - 0.5) * 1.2, (rng() - 0.5) * 3),
    lag: rng() * 0.35,
    phase: rng() * TAU,
  }));
  kit.animate((time) => {
    for (const b of birds) {
      const a = time * speed - b.lag;
      const x = centre[0] + Math.cos(a) * radius[0] + b.offset.x;
      const z = centre[2] + Math.sin(a) * radius[1] + b.offset.z;
      const y = centre[1] + b.offset.y + 0.5 * Math.sin(time * 0.6 + b.phase);
      const vx = -Math.sin(a) * radius[0] * Math.sign(speed);
      const vz = Math.cos(a) * radius[1] * Math.sign(speed);
      b.group.position.set(x, y, z);
      b.group.rotation.set(0, Math.atan2(vx, vz), 0);
      b.group.rotateZ(-0.25 * Math.sign(speed));
      const gliding = Math.sin(time * 0.7 + b.phase) > 0.35;
      const flap = gliding ? 0.12 + 0.04 * Math.sin(time * 2 + b.phase) : Math.sin(time * 11 + b.phase) * 0.8;
      b.left.rotation.z = flap;
      b.right.rotation.z = -flap;
    }
  });
}

/** Pigeons on the ground, walking a little and pecking. */
export function pigeons(kit: WorldKit, spots: [number, number][], seed = 41) {
  const rng = seeded(seed);
  const birds = spots.map(([x, z]) => {
    const b = bird(kit, '#8d93a0', '#6f7480', 1.3);
    b.left.rotation.z = -0.15;
    b.right.rotation.z = 0.15;
    return { ...b, x, z, phase: rng() * TAU, heading: rng() * TAU };
  });
  kit.animate((time) => {
    for (const b of birds) {
      const wander = Math.sin(time * 0.3 + b.phase) * 0.6;
      const yaw = b.heading + Math.sin(time * 0.21 + b.phase) * 1.4;
      b.group.position.set(b.x + Math.sin(b.heading) * wander, 0.1 + Math.abs(Math.sin(time * 6 + b.phase)) * 0.008, b.z + Math.cos(b.heading) * wander);
      const peck = Math.max(0, Math.sin(time * 1.7 + b.phase * 3)) ** 8;
      b.group.rotation.set(0.15 + peck * 0.6, yaw, 0);
    }
  });
}

/** Butterflies fluttering over flowers. */
export function butterflies(kit: WorldKit, area: [number, number, number, number], count: number, seed = 51) {
  const rng = seeded(seed);
  const colours = ['#f2a93b', '#f5f1e8', '#8ec7ff', '#f26d9b'];
  const wing = kit.cached('butterfly-wing', () => new THREE.PlaneGeometry(0.07, 0.06).translate(0.035, 0, 0));
  const flies = Array.from({ length: count }, (_, i) => {
    const group = new THREE.Group();
    const left = new THREE.Group();
    const right = new THREE.Group();
    const mat = kit.cached(`butterfly|${colours[i % colours.length]}`, () => new THREE.MeshStandardMaterial({ color: colours[i % colours.length], side: THREE.DoubleSide, roughness: 0.7 }));
    kit.into(group, () => {
      kit.sphere(1, [0, 0, 0], '#2b2b2b', [0.006, 0.006, 0.03]);
      kit.into(left, () => kit.add(wing, mat, [0, 0, 0], [-Math.PI / 2, 0, 0]));
      kit.into(right, () => kit.add(wing, mat, [0, 0, 0], [-Math.PI / 2, Math.PI, 0]));
    });
    group.castShadow = false;
    return { group, left, right, x: area[0] + rng() * (area[1] - area[0]), z: area[2] + rng() * (area[3] - area[2]), phase: rng() * TAU };
  });
  kit.animate((time) => {
    for (const f of flies) {
      const t = time + f.phase * 3;
      const x = f.x + Math.sin(t * 0.41) * 1.3 + Math.sin(t * 1.13) * 0.3;
      const z = f.z + Math.cos(t * 0.37) * 1.0 + Math.sin(t * 0.91) * 0.25;
      const y = 0.45 + 0.25 * Math.sin(t * 0.83) + 0.06 * Math.sin(t * 7.1);
      const vx = Math.cos(t * 0.41) * 0.53 + Math.cos(t * 1.13) * 0.34;
      const vz = -Math.sin(t * 0.37) * 0.37 + Math.cos(t * 0.91) * 0.23;
      f.group.position.set(x, y, z);
      f.group.rotation.set(0, Math.atan2(vx, vz), 0);
      const flap = 0.15 + Math.abs(Math.sin(t * 19)) * 1.2;
      f.left.rotation.z = flap;
      f.right.rotation.z = -flap;
    }
  });
}

/** Ducks paddling round a pond, bobbing and dipping their heads now and then. */
export function ducks(kit: WorldKit, pond: [number, number], radius: number, count = 2) {
  const ducks = Array.from({ length: count }, (_, i) => {
    const group = new THREE.Group();
    const head = new THREE.Group();
    const drake = i % 2 === 0;
    kit.into(group, () => {
      kit.sphere(1, [0, 0.07, 0], drake ? '#d8d2c4' : '#9a7a55', [0.13, 0.09, 0.2]);
      kit.sphere(1, [0, 0.13, -0.15], drake ? '#3b3b40' : '#7d6244', [0.07, 0.06, 0.08]);
      head.position.set(0, 0.17, 0.13);
      kit.into(head, () => {
        kit.sphere(1, [0, 0.07, 0], drake ? '#2f7a4a' : '#8a6a48', [0.06, 0.065, 0.07]);
        kit.sphere(1, [0, 0.05, 0.08], '#e8a33a', [0.03, 0.012, 0.05]);
        for (const s of [-1, 1]) kit.sphere(0.009, [s * 0.05, 0.09, 0.04], '#111');
        if (drake) kit.cylinder(0.05, 0.02, [0, -0.03, 0], '#f4f1ea');
      });
    });
    return { group, head, phase: (i / count) * TAU };
  });
  kit.animate((time) => {
    for (const d of ducks) {
      const a = time * 0.18 + d.phase;
      const r = radius * (0.85 + 0.15 * Math.sin(time * 0.3 + d.phase));
      d.group.position.set(pond[0] + Math.cos(a) * r, 0.005 + 0.012 * Math.sin(time * 2.1 + d.phase), pond[1] + Math.sin(a) * r);
      d.group.rotation.set(0, Math.atan2(-Math.sin(a), Math.cos(a)), 0.03 * Math.sin(time * 1.7 + d.phase));
      d.head.rotation.x = Math.max(0, Math.sin(time * 0.5 + d.phase * 2)) ** 12 * 1.3;
    }
  });
}

/** Lily pads and reeds round a pond's edge. */
export function pondEdge(kit: WorldKit, pond: [number, number], radius: number) {
  const rng = seeded(pond[0] * 7 + pond[1]);
  const pad = kit.cached('lily-pad', () => new THREE.CircleGeometry(0.16, 14, 0.25, TAU - 0.5));
  for (let i = 0; i < 7; i++) {
    const a = rng() * TAU;
    const r = radius * (0.45 + rng() * 0.4);
    kit.patch(pad, [pond[0] + Math.cos(a) * r, 0.01, pond[1] + Math.sin(a) * r], '#4f8f3a', 0.012).rotation.z = rng() * TAU;
  }
  const reed = kit.cached('reed', () => new THREE.CylinderGeometry(0.008, 0.014, 1, 4).translate(0, 0.5, 0));
  for (let i = 0; i < 40; i++) {
    const a = -0.3 + rng() * 2.2;
    const r = radius * (0.95 + rng() * 0.15);
    const h = 0.4 + rng() * 0.5;
    const x = pond[0] + Math.cos(a) * r;
    const z = pond[1] - Math.sin(a) * r;
    kit.add(reed, '#6f8f3e', [x, 0, z], [(rng() - 0.5) * 0.3, 0, (rng() - 0.5) * 0.3], [1, h, 1]).castShadow = false;
    if (rng() > 0.6) kit.add(reed, '#6b4a2c', [x, h * 0.85, z], undefined, [3, 0.14, 3]).castShadow = false;
  }
}

/** A campfire with flickering flames, rising embers and smoke drifting with the wind. */
export function campfire(kit: WorldKit, x: number, z: number) {
  const rng = seeded(x * 3 + z);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU;
    rock(kit, x + Math.cos(a) * 0.48, z + Math.sin(a) * 0.48, 0.13, false);
  }
  const bark = new THREE.Color('#5a3c24');
  const logs: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + 0.4;
    logs.push(tube([V(x + Math.cos(a) * 0.38, 0.04, z + Math.sin(a) * 0.38), V(x + Math.cos(a) * 0.05, 0.22, z + Math.sin(a) * 0.05)], 0.06, 0.05, bark, i, 7));
  }
  kit.add(merge(logs), vertexMaterial(kit, 0.95), [0, 0, 0]);
  const flame = kit.cached('flame', () =>
    new THREE.LatheGeometry(
      [V(0, 0), V(0.2, 0.08), V(0.24, 0.22), V(0.17, 0.45), V(0.07, 0.72), V(0, 0.9)].map((p) => new THREE.Vector2(p.x, p.y)),
      14,
    ),
  );
  const fire = (colour: string) =>
    kit.cached(`fire|${colour}`, () => new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  const flames = [
    { colour: '#ff4a10', scale: 0.85, dx: 0, dz: 0 },
    { colour: '#ff6a1a', scale: 0.62, dx: 0.12, dz: 0.06 },
    { colour: '#ff6a1a', scale: 0.58, dx: -0.11, dz: -0.07 },
    { colour: '#ff8a20', scale: 0.5, dx: 0.04, dz: -0.12 },
    { colour: '#ffb030', scale: 0.48, dx: -0.03, dz: 0.1 },
    { colour: '#ffe07a', scale: 0.35, dx: 0, dz: 0 },
  ].map((f) => {
    const mesh = kit.add(flame, fire(f.colour), [x + f.dx, 0.1, z + f.dz]);
    mesh.castShadow = false;
    mesh.renderOrder = 2;
    return { mesh, ...f };
  });
  kit.glow([x, 0.7, z], '#ff9a40');
  const ember = kit.cached('ember', () => new THREE.IcosahedronGeometry(0.018, 0));
  const embers = Array.from({ length: 12 }, (_, i) => ({ mesh: kit.add(ember, kit.material('#ffb347', 0.5, true), [x, 0, z]), phase: i / 12, swirl: rng() * TAU }));
  const puff = kit.cached('smoke', () => blob(0.2, 7, 0.35, 2));
  const smoke = Array.from({ length: 16 }, (_, i) => {
    const material = kit.own(new THREE.MeshStandardMaterial({ color: '#9a9da2', transparent: true, depthWrite: false, roughness: 1 }));
    const mesh = kit.add(puff, material, [x, 1, z]);
    mesh.castShadow = false;
    return { mesh, material, phase: i / 16, drift: rng() - 0.5 };
  });
  kit.animate((time, wind) => {
    flames.forEach((f, i) => {
      const flick = 1 + 0.25 * Math.sin(time * 13 + i * 2.1) + 0.15 * Math.sin(time * 23.7 + i * 1.3) + 0.1 * Math.sin(time * 31 + i * 0.7);
      const thin = 0.75 - 0.12 * Math.sin(time * 17 + i);
      f.mesh.scale.set(f.scale * thin, f.scale * flick * 1.15, f.scale * thin);
      f.mesh.rotation.set(0.08 * Math.sin(time * 5 + i) + wind * 0.25, time * 0.7 + i, 0.08 * Math.cos(time * 6 + i));
    });
    for (const e of embers) {
      const life = (time * 0.45 + e.phase) % 1;
      e.mesh.position.set(x + Math.sin(life * 9 + e.swirl) * 0.15 + life * wind * 0.8, 0.3 + life * 1.8, z + Math.cos(life * 7 + e.swirl) * 0.15);
      e.mesh.scale.setScalar(1 - life);
    }
    for (const s of smoke) {
      const life = (time * 0.1 + s.phase) % 1;
      s.mesh.position.set(x + life * (0.6 + wind * 3) + s.drift * life * 1.2 + Math.sin(time * 0.5 + s.phase * 9) * 0.12, 0.75 + life * 3.4, z + s.drift * 0.4 + Math.sin(life * 5 + s.phase * 7) * 0.25);
      s.mesh.scale.setScalar(0.35 + life * 2.6);
      s.material.opacity = 0.16 * Math.sin(life * Math.PI) ** 1.5;
    }
  });
}

/** Steam curling up from a pot. */
export function steam(kit: WorldKit, at: Vec3) {
  const puff = kit.cached('steam', () => blob(0.05, 11, 0.35, 2));
  const puffs = Array.from({ length: 12 }, (_, i) => {
    const material = kit.own(new THREE.MeshStandardMaterial({ color: '#f4f6f8', transparent: true, depthWrite: false, roughness: 1 }));
    const mesh = kit.add(puff, material, at);
    mesh.castShadow = false;
    return { mesh, material, phase: i / 12 };
  });
  kit.animate((time) => {
    for (const p of puffs) {
      const life = (time * 0.3 + p.phase) % 1;
      p.mesh.position.set(at[0] + Math.sin(life * 6 + p.phase * 9) * 0.08 * life, at[1] + life * 0.8, at[2] + Math.cos(life * 5 + p.phase * 4) * 0.06 * life);
      p.mesh.scale.setScalar(0.5 + life * 2.6);
      p.material.opacity = 0.16 * Math.sin(life * Math.PI) ** 1.5;
    }
  });
}

/** A wall clock facing +Z whose hands move with the scene time. */
export function wallClock(kit: WorldKit, at: Vec3, radius = 0.22, startHour = 10.1) {
  const group = new THREE.Group();
  group.position.set(...at);
  const hands: { pivot: THREE.Object3D; perSecond: number; start: number }[] = [];
  kit.into(group, () => {
    kit.add(new THREE.CylinderGeometry(radius, radius, 0.04, 40), '#f7f5ef', [0, 0, 0], [Math.PI / 2, 0, 0]);
    kit.add(new THREE.TorusGeometry(radius, 0.022, 10, 40), metalMaterial(kit, '#3a3b40', 0.4), [0, 0, 0.02]);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU;
      kit.add(new THREE.BoxGeometry(0.012, i % 3 ? 0.03 : 0.05, 0.01), '#222', [Math.sin(a) * radius * 0.82, Math.cos(a) * radius * 0.82, 0.025], [0, 0, -a]);
    }
    const hand = (length: number, width: number, colour: string, perSecond: number, start: number, depth: number) => {
      const pivot = new THREE.Group();
      pivot.position.z = depth;
      kit.into(pivot, () => kit.add(new THREE.BoxGeometry(width, length, 0.006), colour, [0, length / 2 - 0.02, 0]));
      hands.push({ pivot, perSecond, start });
    };
    hand(radius * 0.55, 0.018, '#222', TAU / 43200, (startHour / 12) * TAU, 0.03);
    hand(radius * 0.8, 0.012, '#222', TAU / 3600, (startHour % 1) * TAU, 0.035);
    hand(radius * 0.85, 0.005, '#d33', TAU / 60, 0, 0.04);
  });
  kit.animate((time) => {
    // The second hand ticks; the others creep.
    for (const h of hands) h.pivot.rotation.z = -(h.start + (h.perSecond === TAU / 60 ? Math.floor(time) : time) * h.perSecond);
  });
}

/** A flag on a pole, rippling in the breeze. */
export function flag(kit: WorldKit, x: number, z: number, colours: [string, string] = ['#2f5f8a', '#f2f2ee']) {
  kit.cylinder(0.04, 4.6, [x, 0, z], metalMaterial(kit, '#cfd3d8', 0.3), 0.03);
  kit.sphere(0.06, [x, 4.62, z], metalMaterial(kit, '#d9b44a', 0.3));
  const cloth = kit.keep(new THREE.PlaneGeometry(1.3, 0.85, 18, 6).translate(0.65, 0, 0));
  const pos = cloth.getAttribute('position') as THREE.BufferAttribute;
  const rest = Float32Array.from(pos.array);
  const c = new THREE.Color();
  const colour = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    c.set(colours[Math.floor(((rest[i * 3 + 1] + 0.425) / 0.85) * 3) % 2 ? 1 : 0]);
    colour.set([c.r, c.g, c.b], i * 3);
  }
  cloth.setAttribute('color', new THREE.BufferAttribute(colour, 3));
  const mesh = kit.add(cloth, vertexMaterial(kit, 0.8, { double: true }), [x + 0.04, 4.1, z]);
  kit.animate((time, wind) => {
    const strength = 0.35 + wind * 1.3;
    for (let i = 0; i < pos.count; i++) {
      const u = rest[i * 3];
      const v = rest[i * 3 + 1];
      const along = u / 1.3;
      const wave = Math.sin(u * 4.2 - time * (4 + wind * 4) + v * 0.8) * 0.09 * along * strength;
      const sag = (1 - Math.min(1, strength)) * along * along * 0.35;
      pos.setXYZ(i, u * (1 - sag * 0.4), v - sag, wave);
    }
    pos.needsUpdate = true;
    cloth.computeVertexNormals();
    mesh.rotation.y = -0.3 + 0.15 * Math.sin(time * 0.4);
  });
}

/** Sea foam that washes up and back, with a wet band of sand behind it. */
export function surf(kit: WorldKit, z: number) {
  const foam = kit.patch(new THREE.PlaneGeometry(200, 0.9, 1, 1), [0, 0, z], kit.own(new THREE.MeshStandardMaterial({ color: '#f6fbff', transparent: true, roughness: 0.6 })), 0.014);
  const wet = kit.patch(new THREE.PlaneGeometry(200, 1.6), [0, 0, z + 0.3], kit.own(new THREE.MeshStandardMaterial({ color: '#cbb889', transparent: true, opacity: 0.55, roughness: 0.25 })), 0.005);
  const foamMaterial = foam.material as THREE.MeshStandardMaterial;
  kit.animate((time) => {
    const wash = Math.sin(time * 0.55);
    foam.position.z = z + 0.55 * wash;
    foam.scale.y = 0.8 + 0.4 * Math.max(0, wash);
    foamMaterial.opacity = 0.55 + 0.4 * Math.max(0, -Math.cos(time * 0.55));
    wet.position.z = z + 0.35 + 0.25 * Math.max(0, wash);
  });
}

/** A small sailing boat far out, bobbing on the swell. */
export function sailboat(kit: WorldKit, x: number, z: number) {
  const group = kit.within(x, z, () => {
    kit.box([3.2, 0.5, 1.1], [0, -0.1, 0], '#f4f1ea');
    kit.box([3.3, 0.1, 1.15], [0, 0.35, 0], '#a04232');
    kit.cylinder(0.05, 4.2, [0.2, 0.35, 0], '#d9d2c2');
    const sail = new THREE.BufferGeometry();
    sail.setAttribute('position', new THREE.Float32BufferAttribute([0.25, 0.6, 0, 0.25, 4.4, 0, 1.9, 0.6, 0, 0.15, 0.6, 0, 0.15, 3.6, 0, -1.1, 0.6, 0], 3));
    sail.computeVertexNormals();
    kit.add(sail, kit.cached('sail', () => new THREE.MeshStandardMaterial({ color: '#fbfaf5', side: THREE.DoubleSide, roughness: 0.8 })), [0, 0, 0]);
  });
  kit.animate((time) => {
    group.position.set(x + time * 0.35 - 20 * Math.floor((time * 0.35 + 10) / 20), 0.05 * Math.sin(time * 0.9), z);
    group.rotation.set(0.06 * Math.sin(time * 0.9 + 1), 0.3, 0.05 * Math.sin(time * 0.7));
  });
}

/** A fish tank with gravel, plants and fish swimming back and forth. */
export function aquarium(kit: WorldKit, at: Vec3, size: Vec3 = [0.9, 0.5, 0.35]) {
  const [x, y, z] = at;
  const [w, h, d] = size;
  kit.box([w, 0.06, d], [x, y + 0.02, z], '#cdb68a');
  kit.box([w - 0.02, h - 0.06, d - 0.02], [x, y + 0.02, z], kit.cached('tank-water', () => new THREE.MeshPhysicalMaterial({ color: '#7fc6d9', transparent: true, opacity: 0.35, roughness: 0.05, depthWrite: false })));
  kit.box([w, 0.04, d], [x, y + h, z], '#2a2b2f');
  const weed = kit.cached('weed', () => new THREE.ConeGeometry(0.03, 1, 5).translate(0, 0.5, 0));
  const plants: THREE.Mesh[] = [];
  for (let i = 0; i < 5; i++) {
    const p = kit.add(weed, '#3f8f4a', [x - w * 0.4 + i * w * 0.2, y + 0.07, z - d * 0.2 + (i % 2) * 0.08], undefined, [1, h * (0.5 + (i % 3) * 0.15), 1]);
    p.castShadow = false;
    plants.push(p);
  }
  const fish = ['#ff8a2a', '#ffb02a', '#e8473c', '#5ab0ff'].map((colour, i) => {
    const group = new THREE.Group();
    const tail = new THREE.Group();
    kit.into(group, () => {
      kit.sphere(1, [0, 0, 0], colour, [0.012, 0.022, 0.04]);
      tail.position.z = -0.038;
      kit.into(tail, () => kit.add(new THREE.ConeGeometry(0.02, 0.03, 3), colour, [0, 0, -0.012], [-Math.PI / 2, 0, 0]));
    });
    return { group, tail, phase: i * 1.7, depth: (i % 2 ? 0.25 : -0.2) * d, level: 0.15 + 0.17 * i };
  });
  kit.animate((time) => {
    plants.forEach((p, i) => (p.rotation.z = 0.12 * Math.sin(time * 1.1 + i)));
    for (const f of fish) {
      const s = Math.sin(time * 0.45 + f.phase);
      const fx = x + s * (w / 2 - 0.08);
      f.group.position.set(fx, y + f.level * h + 0.02 * Math.sin(time * 1.3 + f.phase), z + f.depth);
      f.group.rotation.y = Math.cos(time * 0.45 + f.phase) >= 0 ? Math.PI / 2 : -Math.PI / 2;
      f.tail.rotation.y = 0.5 * Math.sin(time * 9 + f.phase);
    }
  });
}

/** A palm: a ringed, leaning trunk and drooping feathery fronds, with coconuts. */
export function palmTree(kit: WorldKit, x: number, z: number, lean = 0.25) {
  const seed = Math.abs(x * 4.1 + z * 6.3) + 6;
  const rng = seeded(seed);
  kit.within(
    x,
    z,
    () => {
      const h = 3.6;
      const top = V(Math.sin(lean) * 1.3, h, 0);
      const trunk = tube([V(0, -0.1, 0), V(Math.sin(lean) * 0.2, h * 0.4, 0), V(Math.sin(lean) * 0.7, h * 0.75, 0), top], 0.17, 0.12, new THREE.Color('#9a7449'), seed, 9);
      // Rings where old fronds fell.
      const pos = trunk.getAttribute('position');
      const col = trunk.getAttribute('color');
      for (let i = 0; i < pos.count; i++) {
        const ring = 0.75 + 0.25 * Math.abs(Math.sin(pos.getY(i) * 11));
        col.setXYZ(i, col.getX(i) * ring, col.getY(i) * ring, col.getZ(i) * ring);
      }
      kit.add(trunk, vertexMaterial(kit, 0.95), [0, 0, 0]);

      const position: number[] = [];
      const normal: number[] = [];
      const color: number[] = [];
      const index: number[] = [];
      const green = new THREE.Color('#3f8f3a');
      const fronds = 9;
      for (let f = 0; f < fronds; f++) {
        const a = (f / fronds) * TAU + rng() * 0.4;
        const length = 1.9 + rng() * 0.5;
        const rise = 0.5 + rng() * 0.35;
        const dir = V(Math.cos(a), 0, Math.sin(a));
        const side = V(-Math.sin(a), 0, Math.cos(a));
        const steps = 12;
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          // Up and out, then drooping towards the tip.
          const p = top.clone().addScaledVector(dir, t * length).add(V(0, rise * Math.sin(t * Math.PI * 0.8) - t * t * 1.1, 0));
          // Leaflets: the edge alternates between long and short.
          const w = 0.42 * Math.sin(Math.PI * Math.min(1, t * 1.15)) * (i % 2 ? 1 : 0.55);
          const droop = 0.12 * w;
          for (const s of [-1, 0, 1]) {
            const q = p.clone().addScaledVector(side, s * w).add(V(0, -Math.abs(s) * droop, 0));
            position.push(q.x, q.y, q.z);
            normal.push(0, 1, 0);
            const shade = (0.7 + 0.45 * t) * (s ? 1 : 0.8);
            color.push(green.r * shade, green.g * shade, green.b * shade);
          }
        }
        const base = (position.length / 3) - (steps + 1) * 3;
        for (let i = 0; i < steps; i++) {
          const r = base + i * 3;
          index.push(r, r + 1, r + 4, r, r + 4, r + 3, r + 1, r + 2, r + 5, r + 1, r + 5, r + 4);
        }
      }
      const leaves = new THREE.BufferGeometry();
      leaves.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
      leaves.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
      leaves.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
      leaves.setIndex(index);
      leaves.computeVertexNormals();
      kit.add(leaves, vertexMaterial(kit, 0.8, { double: true }), [0, 0, 0]);
      for (let i = 0; i < 3; i++) kit.sphere(0.1, [top.x + Math.cos(i * 2.1) * 0.13, top.y - 0.12, Math.sin(i * 2.1) * 0.13], '#5b3f22');
    },
    0.07,
  );
}
